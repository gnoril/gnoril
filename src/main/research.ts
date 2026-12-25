import OpenAI from 'openai';
import { getLLMConfig } from './agent';
import { embedQuery } from './embeddings';
import { searchLibrary, type LibraryChunkHit } from './search';

export interface ResearchReference {
  index: number;
  id: string;
  book_id: string;
  book_title: string;
  book_author: string;
  chapter_name: string;
  chunk_id: number;
  text: string;
  score: number;
}

export interface ResearchSubTaskResult {
  id: number;
  question: string;
  finding: string;
  source_indices: number[];
}

export interface ResearchStreamEvent {
  type:
    | 'phase'
    | 'plan'
    | 'sub_task_start'
    | 'sub_task_done'
    | 'references'
    | 'delta'
    | 'done';
  phase?: 'planning' | 'searching' | 'synthesizing';
  plan?: string[];
  task_id?: number;
  question?: string;
  finding?: string;
  source_indices?: number[];
  references?: ResearchReference[];
  delta?: string;
}

function makeClient(role: 'main' | 'sub_agent') {
  const cfg = getLLMConfig(role);
  if (!cfg.apiKey) {
    throw new Error(`No API key configured for LLM role "${role}". Please add one in Settings.`);
  }
  return {
    client: new OpenAI({ apiKey: cfg.apiKey, baseURL: cfg.baseUrl }),
    model: cfg.model,
  };
}

/**
 * Stage 1: Break a complex research query into 2–4 focused, non-overlapping sub-questions.
 */
async function planSubQuestions(
  query: string,
  bookTitles: string[],
  signal?: AbortSignal
): Promise<string[]> {
  const { client, model } = makeClient('main');
  const scopeNote =
    bookTitles.length > 0
      ? `Scope: the user's local library (${bookTitles.slice(0, 12).join(', ')}).`
      : 'Scope: all books in the user\'s local library.';

  const resp = await client.chat.completions.create(
    {
      model,
      messages: [
        {
          role: 'system',
          content:
            'You are a local-first research planner. Break the user\'s question into 2 to 4 concrete, focused sub-questions that can be answered by searching their book library. Respond ONLY with a valid JSON object: {"sub_questions": ["...", "..."]}. No markdown, no extra prose.',
        },
        {
          role: 'user',
          content: `${scopeNote}\n\nQuestion: ${query}`,
        },
      ],
      temperature: 0.2,
    },
    { signal }
  );

  const raw = (resp.choices?.[0]?.message?.content || '').trim();
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (Array.isArray(parsed?.sub_questions)) {
      const list = parsed.sub_questions
        .map((q: any) => String(q || '').trim())
        .filter(Boolean)
        .slice(0, 4);
      if (list.length > 0) return list;
    }
  } catch {
    // Fall back to the original query if the model didn't return strict JSON
  }
  return [query];
}

/**
 * Stage 2: Execute a single sub-question using local hybrid search + sub-agent synthesis.
 */
async function runSubAgent(params: {
  id: number;
  question: string;
  bookIds?: string[];
  signal?: AbortSignal;
}): Promise<{ chunks: LibraryChunkHit[]; finding: string }> {
  const queryVector = await embedQuery(params.question).catch(() => new Float32Array());
  if (params.signal?.aborted) {
    return { chunks: [], finding: '' };
  }

  const searchRes = searchLibrary({
    queryText: params.question,
    queryVector,
    bookIds: params.bookIds,
    topK: 6,
    maxPerBook: 4,
    includeAnnotations: true,
    includeNotes: true,
  });

  const chunks = searchRes.chunks || [];
  if (chunks.length === 0) {
    return { chunks: [], finding: 'No directly relevant passages were found in the library.' };
  }

  const { client, model } = makeClient('sub_agent');
  const passageBlock = chunks
    .map(
      (c, i) =>
        `[P${i + 1}] (${c.book_title} — ${c.chapter_name || `Chunk ${c.chunk_id}`})\n${c.text.trim()}`
    )
    .join('\n\n');

  const resp = await client.chat.completions.create(
    {
      model,
      messages: [
        {
          role: 'system',
          content:
            'You are a focused research sub-agent. Answer the sub-question concisely (3–5 sentences) using ONLY the provided library passages. Include short verbatim quotes where helpful and cite passage labels like [P1], [P2]. Never invent facts not present in the passages.',
        },
        {
          role: 'user',
          content: `Sub-question: ${params.question}\n\nPassages:\n${passageBlock}`,
        },
      ],
      temperature: 0.2,
    },
    { signal: params.signal }
  );

  const finding = (resp.choices?.[0]?.message?.content || '').trim();
  return { chunks, finding };
}

/**
 * Full 3-stage local-first Deep Research Mode pipeline:
 * 1. Plan sub-questions (`main` role)
 * 2. Search & synthesize each sub-question in parallel (`sub_agent` role + local hybrid search)
 * 3. Deduplicate sources and stream a structured research brief (`main` role)
 */
export async function streamDeepResearch(params: {
  query: string;
  bookIds?: string[];
  bookTitles?: string[];
  signal?: AbortSignal;
  onEvent: (event: ResearchStreamEvent) => void;
}): Promise<void> {
  if (params.signal?.aborted) return;

  // Stage 1: Planning
  params.onEvent({ type: 'phase', phase: 'planning' });
  const subQuestions = await planSubQuestions(params.query, params.bookTitles || [], params.signal);
  if (params.signal?.aborted) return;
  params.onEvent({ type: 'plan', plan: subQuestions });

  // Stage 2: Parallel sub-agents
  params.onEvent({ type: 'phase', phase: 'searching' });

  const refByKey = new Map<string, ResearchReference>();
  const registerChunk = (c: LibraryChunkHit): number => {
    const key = `${c.book_id}::${c.chunk_id}`;
    const existing = refByKey.get(key);
    if (existing) return existing.index;
    const index = refByKey.size + 1;
    refByKey.set(key, {
      index,
      id: c.id,
      book_id: c.book_id,
      book_title: c.book_title,
      book_author: c.book_author,
      chapter_name: c.chapter_name || '',
      chunk_id: c.chunk_id,
      text: c.text,
      score: c.score,
    });
    return index;
  };

  const taskResults: ResearchSubTaskResult[] = await Promise.all(
    subQuestions.map(async (question, idx) => {
      const id = idx + 1;
      params.onEvent({ type: 'sub_task_start', task_id: id, question });
      const { chunks, finding } = await runSubAgent({
        id,
        question,
        bookIds: params.bookIds,
        signal: params.signal,
      });
      const sourceIndices = chunks.map(registerChunk);
      const result: ResearchSubTaskResult = {
        id,
        question,
        finding,
        source_indices: sourceIndices,
      };
      params.onEvent({
        type: 'sub_task_done',
        task_id: id,
        question,
        finding,
        source_indices: sourceIndices,
      });
      return result;
    })
  );

  if (params.signal?.aborted) return;

  const references = Array.from(refByKey.values()).sort((a, b) => a.index - b.index);
  params.onEvent({ type: 'references', references });

  // Stage 3: Stream final synthesized research brief
  params.onEvent({ type: 'phase', phase: 'synthesizing' });

  const sourceContext = references
    .map(
      (r) =>
        `[${r.index}] ${r.book_title} (${r.book_author}) — ${r.chapter_name || `Chunk ${r.chunk_id}`}\n${r.text.trim()}`
    )
    .join('\n\n');

  const findingsContext = taskResults
    .map(
      (t) =>
        `Sub-question ${t.id}: ${t.question}\nSources: ${t.source_indices.map((i) => `[${i}]`).join(', ') || 'none'}\nFinding: ${t.finding}`
    )
    .join('\n\n');

  const { client, model } = makeClient('main');
  const stream = await client.chat.completions.create(
    {
      model,
      messages: [
        {
          role: 'system',
          content:
            'You are Gnoril Research Mode. Synthesize a crisp, rigorously grounded research brief strictly from the provided local library sources and sub-agent findings. Use inline numeric citations like [1], [2] matching the provided source numbers. Structure your brief clearly with:\n- **Executive Summary**\n- **Key Findings** (organized clearly by theme or sub-question)\n- **Cross-Book Connections & Tensions**\n- **Open Questions**\nNever invent facts or citations not supported by the provided sources.',
        },
        {
          role: 'user',
          content: `Research Question: ${params.query}\n\nSub-agent Findings:\n${findingsContext}\n\nSources:\n${sourceContext}`,
        },
      ],
      stream: true,
    },
    { signal: params.signal }
  );

  for await (const chunk of stream) {
    if (params.signal?.aborted) break;
    const delta = chunk.choices?.[0]?.delta?.content;
    if (delta) {
      params.onEvent({ type: 'delta', delta });
    }
  }

  if (!params.signal?.aborted) {
    params.onEvent({ type: 'done' });
  }
}
