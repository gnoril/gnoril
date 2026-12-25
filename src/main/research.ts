import OpenAI from 'openai';
import {
  buildToolCallSignature,
  getLLMConfig,
  parseToolArguments,
  selectAndOrderContextChunks,
  type ChunkSourceKind,
  type TrackedRetrievedChunk,
} from './agent';
import { getCachedChapterSummaries, getOrCreateChapterSummary } from './chapterSummaries';
import { getDb } from './db';
import { embedQuery } from './embeddings';
import {
  getChunksByRange,
  getEnrichedTOC,
  getPassageByProgress,
  hybridSearch,
  searchExactText,
  searchLibrary,
  type LibraryChunkHit,
  type RetrievedChunk,
} from './search';

const MAX_SUB_AGENT_TURNS = 4;
const MAX_SUB_AGENT_PASSAGES = 10;
const MAX_RESEARCH_REFERENCES = 25;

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
  coordinates?: Record<string, any>;
  metadata_json?: string;
}

export interface ResearchSubTaskPlan {
  question: string;
  target_book_ids?: string[];
}

export interface ResearchSubTaskResult {
  id: number;
  question: string;
  finding: string;
  source_indices: number[];
  steps?: string[];
}

export interface ResearchStreamEvent {
  type:
    | 'phase'
    | 'plan'
    | 'sub_task_start'
    | 'sub_task_step'
    | 'sub_task_done'
    | 'references'
    | 'delta'
    | 'citation_check'
    | 'done';
  phase?: 'planning' | 'searching' | 'checking_gaps' | 'synthesizing';
  plan?: string[];
  task_id?: number;
  question?: string;
  step?: string;
  finding?: string;
  source_indices?: number[];
  references?: ResearchReference[];
  delta?: string;
  valid_citations?: number;
  invalid_citations?: number[];
}

interface CatalogBookInfo {
  id: string;
  title: string;
  author: string;
  file_type: string;
  progress_percent: number;
  max_chunk_id: number;
  toc_preview: string[];
}

function makeClient(role: 'main' | 'sub_agent') {
  const cfg = getLLMConfig(role);
  if (!cfg.apiKey) {
    throw new Error(`No API key configured for LLM role "${role}". Please add one in Settings.`);
  }
  return {
    client: new OpenAI({ apiKey: cfg.apiKey, baseURL: cfg.baseUrl }),
    model: cfg.model,
    baseUrl: cfg.baseUrl,
  };
}

/**
 * Adaptive concurrency: serialize calls (1) on local single-GPU servers (Ollama/LM Studio/llama.cpp),
 * and run 2 concurrent workers on hosted APIs to balance latency against 429 rate limits.
 */
export function detectSubAgentConcurrency(baseUrl: string): number {
  const lower = (baseUrl || '').toLowerCase();
  if (
    lower.includes('localhost') ||
    lower.includes('127.0.0.1') ||
    lower.includes('0.0.0.0') ||
    lower.includes('.local')
  ) {
    return 1;
  }
  return 2;
}

/**
 * Executes async tasks with a fixed worker concurrency cap, preserving input order.
 */
export async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  let cursor = 0;

  const runners = Array.from({ length: limit }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  });

  await Promise.all(runners);
  return results;
}

async function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function withRateLimitRetry<T>(
  fn: () => Promise<T>,
  signal?: AbortSignal,
  maxRetries = 3
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err: any) {
      if (signal?.aborted || err?.name === 'AbortError') throw err;
      const status = Number(err?.status || err?.statusCode || 0);
      const msg = String(err?.message || '').toLowerCase();
      const isRetryable =
        status === 429 ||
        status === 503 ||
        msg.includes('rate limit') ||
        msg.includes('too many requests');
      if (!isRetryable || attempt >= maxRetries) {
        throw err;
      }
      const delayMs = Math.min(8000, 900 * Math.pow(2, attempt) + Math.floor(Math.random() * 250));
      attempt += 1;
      await sleepWithSignal(delayMs, signal);
    }
  }
}

/**
 * Extracts 1-based `[P1]`, `[P2]` local passage indices cited in a sub-agent finding.
 */
export function extractCitedLocalIndices(finding: string, maxLocal: number): number[] {
  const seen = new Set<number>();
  const re = /\[P(\d+)\]/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(finding)) !== null) {
    const n = Number(m[1]);
    if (Number.isInteger(n) && n >= 1 && n <= maxLocal) {
      seen.add(n);
    }
  }
  return Array.from(seen).sort((a, b) => a - b);
}

/**
 * Remaps local sub-agent `[Pk]` passage tags in `finding` to global `[index]` source tags
 * so the Stage 3 Synthesizer sees consistent citation numbers across findings and sources.
 */
export function remapLocalCitations(
  finding: string,
  localToGlobal: Map<number, number>
): string {
  return finding.replace(/\[P(\d+)\]/gi, (_full, rawNum) => {
    const localIdx = Number(rawNum);
    const globalIdx = localToGlobal.get(localIdx);
    return globalIdx !== undefined ? `[${globalIdx}]` : '';
  });
}

function loadResearchCatalog(bookIds?: string[], spoilerFree?: boolean): CatalogBookInfo[] {
  const db = getDb();
  const scopedIds = (bookIds || []).filter(Boolean);
  const rows = scopedIds.length > 0
    ? (db
        .prepare(
          `SELECT id, title, author, file_type FROM books WHERE id != '__library__' AND id IN (${scopedIds
            .map(() => '?')
            .join(',')}) ORDER BY last_opened_at DESC`
        )
        .all(...scopedIds) as { id: string; title: string; author: string; file_type: string }[])
    : (db
        .prepare(
          `SELECT id, title, author, file_type FROM books WHERE id != '__library__' ORDER BY last_opened_at DESC LIMIT 25`
        )
        .all() as { id: string; title: string; author: string; file_type: string }[]);

  return rows.map((b) => {
    const prog = db
      .prepare(`SELECT current_cfi, progress_percent FROM reading_progress WHERE book_id = ?`)
      .get(b.id) as { current_cfi?: string; progress_percent?: number } | undefined;
    const pct = Number(prog?.progress_percent || 0);
    let maxChunkId = 0;
    if (spoilerFree && prog) {
      const passage = getPassageByProgress(b.id, prog.current_cfi || '', pct, 0);
      maxChunkId = passage.matchedChunkId;
    }
    const toc = getEnrichedTOC(b.id);
    const tocPreview = toc.slice(0, 10).map((item: any) => {
      const label = String(item.title || item.label || '').trim();
      const range =
        item.chunk_start !== undefined && item.chunk_end !== undefined
          ? ` [${item.chunk_start}–${item.chunk_end}]`
          : '';
      return `${label}${range}`;
    });
    return {
      id: b.id,
      title: b.title || 'Untitled',
      author: b.author || 'Unknown',
      file_type: b.file_type || 'epub',
      progress_percent: pct,
      max_chunk_id: maxChunkId,
      toc_preview: tocPreview,
    };
  });
}

function formatCatalogForPrompt(catalog: CatalogBookInfo[], fallbackTitles: string[]): string {
  if (catalog.length === 0) {
    return fallbackTitles.length > 0
      ? `Books in scope: ${fallbackTitles.slice(0, 12).join(', ')}`
      : 'Books in scope: all books in the local library.';
  }
  return catalog
    .map((b) => {
      const tocNote =
        b.toc_preview.length > 0 ? ` | Chapters: ${b.toc_preview.join('; ')}` : '';
      const spoilerNote =
        b.max_chunk_id > 0 ? ` | Spoiler ceiling: chunk ${b.max_chunk_id} (${b.progress_percent}%)` : '';
      return `- "${b.title}" by ${b.author} [book_id: ${b.id}]${spoilerNote}${tocNote}`;
    })
    .join('\n');
}

const SUB_AGENT_TOOLS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'search_library',
      description: 'Hybrid semantic + BM25 search across books, highlights, and notes in scope.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Focused search query' },
          book_ids: {
            type: ['array', 'null'],
            items: { type: 'string' },
            description: 'Optional book_ids to restrict search',
          },
          top_k: { type: ['integer', 'null'], description: 'Max chunks (default 6, max 12)' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_book_content',
      description: 'Hybrid semantic + keyword search inside a specific book (optionally filtered to a chapter).',
      parameters: {
        type: 'object',
        properties: {
          book_id: { type: 'string', description: 'Target book_id' },
          query: { type: 'string', description: 'Search query' },
          chapter_name: { type: ['string', 'null'], description: 'Optional chapter title filter' },
          top_k: { type: ['integer', 'null'], description: 'Max chunks (default 6)' },
        },
        required: ['book_id', 'query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_exact_text',
      description: 'Exact substring search for character names, terms, or quotes inside a book or across scope.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Exact name or phrase' },
          book_id: { type: ['string', 'null'], description: 'Optional book_id' },
          chapter_name: { type: ['string', 'null'], description: 'Optional chapter filter' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_book_toc',
      description: 'Inspect full Table of Contents of a book with exact chunk ranges per chapter.',
      parameters: {
        type: 'object',
        properties: {
          book_id: { type: 'string', description: 'Target book_id' },
        },
        required: ['book_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_chunks_by_range',
      description: 'Read contiguous chunks [start_chunk_id..end_chunk_id] in a book to expand a truncated scene or argument.',
      parameters: {
        type: 'object',
        properties: {
          book_id: { type: 'string', description: 'Target book_id' },
          start_chunk_id: { type: 'integer' },
          end_chunk_id: { type: 'integer' },
        },
        required: ['book_id', 'start_chunk_id', 'end_chunk_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_chapter_summaries',
      description: 'Fetch cached chapter summaries for a book, or generate one for a specific chapter_name.',
      parameters: {
        type: 'object',
        properties: {
          book_id: { type: 'string', description: 'Target book_id' },
          chapter_name: { type: ['string', 'null'], description: 'Optional chapter title to summarize' },
        },
        required: ['book_id'],
      },
    },
  },
];

/**
 * Stage 1: Break a complex research query into 2–4 focused, non-overlapping sub-tasks
 * informed by the user's actual library catalog and chapter structure.
 */
async function planSubQuestions(
  query: string,
  catalog: CatalogBookInfo[],
  fallbackTitles: string[],
  signal?: AbortSignal
): Promise<ResearchSubTaskPlan[]> {
  const { client, model } = makeClient('main');
  const catalogBlock = formatCatalogForPrompt(catalog, fallbackTitles);
  const validBookIds = new Set(catalog.map((b) => b.id));

  const resp = await withRateLimitRetry(
    () =>
      client.chat.completions.create(
        {
          model,
          messages: [
            {
              role: 'system',
              content: `You are a local-first book research planner. Given the user's library catalog (with book_ids and chapter ranges), break their research question into 2 to 4 concrete, non-overlapping sub-questions.
- When a sub-question targets specific book(s) in the catalog, include their exact book_ids in "target_book_ids".
- Make sub-questions orthogonal (e.g. different books, chapters, characters, or thematic angles).
Respond ONLY with valid JSON:
{"sub_tasks": [{"question": "...", "target_book_ids": ["..."]}]}`,
            },
            {
              role: 'user',
              content: `Library Catalog:\n${catalogBlock}\n\nResearch Question: ${query}`,
            },
          ],
          temperature: 0.2,
        },
        { signal }
      ),
    signal
  );

  const raw = (resp.choices?.[0]?.message?.content || '').trim();
  const parsed = parseToolArguments(raw).args;
  const rawList = Array.isArray(parsed?.sub_tasks)
    ? parsed.sub_tasks
    : Array.isArray(parsed?.sub_questions)
      ? parsed.sub_questions
      : [];

  const plans: ResearchSubTaskPlan[] = [];
  for (const item of rawList) {
    if (typeof item === 'string' && item.trim()) {
      plans.push({ question: item.trim() });
    } else if (item && typeof item === 'object' && String(item.question || '').trim()) {
      const targetIds = Array.isArray(item.target_book_ids)
        ? item.target_book_ids
            .map((id: any) => String(id || '').trim())
            .filter((id: string) => validBookIds.size === 0 || validBookIds.has(id))
        : undefined;
      plans.push({
        question: String(item.question).trim(),
        target_book_ids: targetIds && targetIds.length > 0 ? targetIds : undefined,
      });
    }
    if (plans.length >= 4) break;
  }

  return plans.length > 0 ? plans : [{ question: query }];
}

function toLibraryChunkHit(
  c: RetrievedChunk,
  bookId: string,
  catalogById: Map<string, CatalogBookInfo>
): LibraryChunkHit {
  const info = catalogById.get(bookId);
  let metaObj: Record<string, any> = {};
  try {
    metaObj = JSON.parse(c.metadata_json || '{}');
  } catch {
    metaObj = {};
  }
  const bookTitle = metaObj.book_title || info?.title || 'Untitled';
  const bookAuthor = info?.author || 'Unknown';
  const enrichedMeta = {
    ...metaObj,
    book_id: bookId,
    book_title: bookTitle,
    chunk_id: c.chunk_id,
    chapter_name: c.chapter_name || null,
    text: c.text,
  };
  return {
    ...c,
    id: `${bookId}_chunk_${c.chunk_id}`,
    book_id: bookId,
    book_title: bookTitle,
    book_author: bookAuthor,
    metadata_json: JSON.stringify(enrichedMeta),
  };
}

/**
 * Stage 2: Execute a single sub-task using a bounded multi-turn tool-calling sub-agent
 * (with automatic fallback to direct hybrid retrieval if the sub-agent model doesn't support tools).
 */
async function runSubAgent(params: {
  id: number;
  plan: ResearchSubTaskPlan;
  catalog: CatalogBookInfo[];
  scopedBookIds?: string[];
  spoilerFree?: boolean;
  signal?: AbortSignal;
  onStep?: (step: string) => void;
}): Promise<{ curatedChunks: LibraryChunkHit[]; localCitedOrder: number[]; finding: string; steps: string[] }> {
  const { client, model } = makeClient('sub_agent');
  const catalogById = new Map(params.catalog.map((b) => [b.id, b]));
  const bookOrderById = new Map(params.catalog.map((b, idx) => [b.id, idx]));

  const maxChunkIdByBook: Record<string, number> = {};
  if (params.spoilerFree) {
    for (const b of params.catalog) {
      if (b.max_chunk_id > 0) maxChunkIdByBook[b.id] = b.max_chunk_id;
    }
  }

  const effectiveBookIds =
    params.plan.target_book_ids && params.plan.target_book_ids.length > 0
      ? params.plan.target_book_ids
      : params.scopedBookIds;

  const resolveBookId = (raw?: string | null): string | null => {
    const val = (raw || '').trim();
    if (!val) return effectiveBookIds?.length === 1 ? effectiveBookIds[0] : null;
    if (catalogById.has(val)) return val;
    const lower = val.toLowerCase();
    const byTitle = params.catalog.find((b) => {
      const t = b.title.toLowerCase();
      return t === lower || t.includes(lower) || (t.length >= 4 && lower.includes(t));
    });
    return byTitle ? byTitle.id : null;
  };

  const trackedMap = new Map<string, { hit: LibraryChunkHit; tracked: TrackedRetrievedChunk }>();
  const recordHits = (hits: LibraryChunkHit[], kind: ChunkSourceKind) => {
    for (const h of hits) {
      const existing = trackedMap.get(h.id);
      if (!existing) {
        trackedMap.set(h.id, {
          hit: h,
          tracked: {
            chunk: h,
            hitCount: 1,
            sourceKind: kind,
            bookOrder: bookOrderById.get(h.book_id) ?? 999,
          },
        });
      } else {
        existing.tracked.hitCount += 1;
        if (h.score > existing.hit.score) {
          existing.hit = h;
          existing.tracked.chunk = h;
        }
        if ((kind === 'search' || kind === 'exact') && existing.tracked.sourceKind === 'range') {
          existing.tracked.sourceKind = kind;
        }
      }
    }
  };

  const auxNotes: string[] = [];
  const steps: string[] = [];
  const emitStep = (label: string) => {
    steps.push(label);
    params.onStep?.(label);
  };

  const catalogBlock = formatCatalogForPrompt(
    effectiveBookIds && effectiveBookIds.length > 0
      ? params.catalog.filter((b) => effectiveBookIds.includes(b.id))
      : params.catalog,
    []
  );

  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    {
      role: 'system',
      content: `You are a focused book-research sub-agent investigating one sub-question against a local book library.
Available books in your scope:
${catalogBlock}

WORKFLOW (up to ${MAX_SUB_AGENT_TURNS} tool turns):
1. Start with search_book_content (if targeting one book) or search_library (if cross-book), or inspect get_book_toc / get_chapter_summaries for chapter-level questions.
2. For character names or exact terms, use search_exact_text.
3. When a promising passage cuts off mid-scene or lacks surrounding context, call get_chunks_by_range(book_id, chunk_id - 2, chunk_id + 3) to inspect the full passage.
4. If your first query returns weak or empty results, try an alternate phrasing once. Do NOT repeat identical tool calls.
5. Once you have gathered solid evidence, reply ONLY with READY.`,
    },
    {
      role: 'user',
      content: `Sub-question: ${params.plan.question}`,
    },
  ];

  const seenCalls = new Set<string>();
  let toolLoopUnsupported = false;

  for (let turn = 0; turn < MAX_SUB_AGENT_TURNS; turn++) {
    if (params.signal?.aborted) {
      return { curatedChunks: [], localCitedOrder: [], finding: '', steps };
    }

    let resp: OpenAI.Chat.Completions.ChatCompletion;
    try {
      resp = await withRateLimitRetry(
        () =>
          client.chat.completions.create(
            {
              model,
              messages,
              tools: SUB_AGENT_TOOLS,
              tool_choice: 'auto',
              temperature: 0.1,
            },
            { signal: params.signal }
          ),
        params.signal
      );
    } catch (err: any) {
      if (params.signal?.aborted || err?.name === 'AbortError') throw err;
      // Graceful fallback if sub_agent model does not support OpenAI tool calling
      toolLoopUnsupported = true;
      break;
    }

    const msg = resp.choices?.[0]?.message;
    if (!msg?.tool_calls || msg.tool_calls.length === 0) {
      break;
    }

    messages.push({
      role: 'assistant',
      content: msg.content || '',
      tool_calls: msg.tool_calls,
    });

    for (const tc of msg.tool_calls) {
      if (params.signal?.aborted) break;
      const parsed = parseToolArguments(tc.function.arguments);
      if (parsed.error) {
        messages.push({ role: 'tool', tool_call_id: tc.id, content: parsed.error });
        continue;
      }
      const args = parsed.args;
      const sig = buildToolCallSignature(tc.function.name, args);
      if (seenCalls.has(sig)) {
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: `Duplicate call skipped (${tc.function.name}). Try another query/range or reply READY.`,
        });
        continue;
      }
      seenCalls.add(sig);

      let toolOutput = 'No results.';
      try {
        switch (tc.function.name) {
          case 'search_library': {
            const q = String(args.query || params.plan.question).trim();
            emitStep(`Searching library: "${q.slice(0, 48)}"`);
            const vec = await embedQuery(q).catch(() => new Float32Array());
            const reqBookIds = Array.isArray(args.book_ids)
              ? args.book_ids.map((id: string) => resolveBookId(id)).filter((x): x is string => Boolean(x))
              : undefined;
            const res = searchLibrary({
              queryText: q,
              queryVector: vec,
              bookIds: reqBookIds && reqBookIds.length > 0 ? reqBookIds : effectiveBookIds,
              maxChunkIdByBook,
              topK: Math.min(12, Math.max(2, Number(args.top_k || 6))),
              maxPerBook: 4,
              includeAnnotations: true,
              includeNotes: true,
            });
            recordHits(res.chunks, 'search');
            const lines: string[] = [];
            if (res.chunks.length > 0) {
              lines.push(
                res.chunks
                  .map(
                    (c) =>
                      `[${c.book_title} | book_id: ${c.book_id} | Chunk ${c.chunk_id} | ${c.chapter_name} | Score ${c.score.toFixed(2)}]\n${c.text}`
                  )
                  .join('\n\n')
              );
            }
            if (res.annotations.length > 0) {
              const hl = res.annotations
                .slice(0, 4)
                .map((a) => `- Highlight (${a.book_title}): "${a.text}"${a.note ? ` [Note: ${a.note}]` : ''}`)
                .join('\n');
              auxNotes.push(hl);
              lines.push(`Matching Highlights:\n${hl}`);
            }
            if (res.notes.length > 0) {
              const nt = res.notes
                .slice(0, 3)
                .map((n) => `- Note (${n.book_title} — ${n.title}): ${n.content}`)
                .join('\n');
              auxNotes.push(nt);
              lines.push(`Matching Notes:\n${nt}`);
            }
            toolOutput =
              lines.length > 0
                ? lines.join('\n\n')
                : `No matches for "${q}". Try broader terms or search_exact_text.`;
            break;
          }
          case 'search_book_content': {
            const bid = resolveBookId(args.book_id);
            const q = String(args.query || params.plan.question).trim();
            if (!bid) {
              toolOutput = `Unknown book_id "${args.book_id}". Choose one from the catalog or call search_library.`;
              break;
            }
            const bTitle = catalogById.get(bid)?.title || bid;
            emitStep(`Searching "${bTitle.slice(0, 28)}": "${q.slice(0, 36)}"`);
            const vec = await embedQuery(q).catch(() => new Float32Array());
            const hits = hybridSearch({
              bookId: bid,
              queryVector: vec,
              queryText: q,
              chapterName: args.chapter_name ? String(args.chapter_name) : '',
              topK: Math.min(10, Math.max(2, Number(args.top_k || 6))),
              maxChunkId: maxChunkIdByBook[bid] || 0,
            }).map((c) => toLibraryChunkHit(c, bid, catalogById));
            recordHits(hits, 'search');
            toolOutput =
              hits.length > 0
                ? hits
                    .map(
                      (c) =>
                        `[Chunk ${c.chunk_id} | ${c.chapter_name} | Score ${c.score.toFixed(2)}]\n${c.text}`
                    )
                    .join('\n\n')
                : `No matches in "${bTitle}" for "${q}".`;
            break;
          }
          case 'search_exact_text': {
            const q = String(args.query || '').trim();
            const bid = resolveBookId(args.book_id);
            emitStep(`Exact match: "${q.slice(0, 40)}"`);
            const targetIds = bid
              ? [bid]
              : effectiveBookIds && effectiveBookIds.length > 0
                ? effectiveBookIds
                : params.catalog.map((b) => b.id);
            const collected: LibraryChunkHit[] = [];
            for (const id of targetIds) {
              const hits = searchExactText({
                bookId: id,
                queryText: q,
                chapterName: args.chapter_name ? String(args.chapter_name) : '',
                topK: 4,
                maxChunkId: maxChunkIdByBook[id] || 0,
              }).map((c) => toLibraryChunkHit(c, id, catalogById));
              collected.push(...hits);
            }
            const topHits = collected.sort((a, b) => b.score - a.score).slice(0, 6);
            recordHits(topHits, 'exact');
            toolOutput =
              topHits.length > 0
                ? topHits
                    .map(
                      (c) =>
                        `[${c.book_title} | book_id: ${c.book_id} | Chunk ${c.chunk_id} | ${c.chapter_name}]\n${c.text}`
                    )
                    .join('\n\n')
                : `No exact matches for "${q}".`;
            break;
          }
          case 'get_book_toc': {
            const bid = resolveBookId(args.book_id);
            if (!bid) {
              toolOutput = `Unknown book_id "${args.book_id}".`;
              break;
            }
            emitStep(`Reading TOC of "${(catalogById.get(bid)?.title || bid).slice(0, 32)}"`);
            const toc = getEnrichedTOC(bid);
            toolOutput =
              toc.length > 0
                ? toc
                    .map((item: any) => {
                      const range =
                        item.chunk_start !== undefined
                          ? ` [chunks ${item.chunk_start}–${item.chunk_end}]`
                          : '';
                      return `- ${item.title || item.label}${range}`;
                    })
                    .join('\n')
                : 'No TOC available.';
            break;
          }
          case 'get_chunks_by_range': {
            const bid = resolveBookId(args.book_id);
            if (!bid) {
              toolOutput = `Unknown book_id "${args.book_id}".`;
              break;
            }
            const start = Math.max(0, Number(args.start_chunk_id || 0));
            const rawEnd = Math.min(start + 8, Math.max(start, Number(args.end_chunk_id ?? start)));
            const maxCid = maxChunkIdByBook[bid] || 0;
            if (maxCid > 0 && start > maxCid) {
              toolOutput = `Chunks ${start}–${rawEnd} exceed spoiler-free limit (chunk ${maxCid}).`;
              break;
            }
            const end = maxCid > 0 ? Math.min(rawEnd, maxCid) : rawEnd;
            emitStep(
              `Expanding chunks ${start}–${end} in "${(catalogById.get(bid)?.title || bid).slice(0, 26)}"`
            );
            const res = getChunksByRange(bid, start, end);
            const hits = res.chunks.map((c) => toLibraryChunkHit(c, bid, catalogById));
            recordHits(hits, 'range');
            toolOutput =
              hits.length > 0
                ? hits.map((c) => `[Chunk ${c.chunk_id} | ${c.chapter_name}]\n${c.text}`).join('\n\n')
                : `No chunks in range ${start}–${end}.`;
            break;
          }
          case 'get_chapter_summaries': {
            const bid = resolveBookId(args.book_id);
            if (!bid) {
              toolOutput = `Unknown book_id "${args.book_id}".`;
              break;
            }
            const maxCid = maxChunkIdByBook[bid] || 0;
            emitStep(`Checking chapter summaries for "${(catalogById.get(bid)?.title || bid).slice(0, 28)}"`);
            if (args.chapter_name && String(args.chapter_name).trim()) {
              const row = await getOrCreateChapterSummary(bid, String(args.chapter_name).trim());
              if (row && (maxCid === 0 || row.end_chunk_id <= maxCid)) {
                const text = `${row.chapter_name} [chunks ${row.start_chunk_id}–${row.end_chunk_id}]: ${row.summary}`;
                auxNotes.push(text);
                toolOutput = text;
              } else {
                toolOutput = `No spoiler-safe summary available for "${args.chapter_name}".`;
              }
            } else {
              const rows = getCachedChapterSummaries(bid, maxCid > 0 ? maxCid : undefined);
              toolOutput =
                rows.length > 0
                  ? rows
                      .map((r) => `- ${r.chapter_name} [chunks ${r.start_chunk_id}–${r.end_chunk_id}]: ${r.summary}`)
                      .join('\n')
                  : 'No cached chapter summaries yet.';
            }
            break;
          }
        }
      } catch (err: any) {
        toolOutput = `Tool error (${tc.function.name}): ${err?.message || String(err)}`;
      }

      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: toolOutput,
      });
    }
  }

  // Fallback retrieval if the sub-agent model did not invoke any search tools
  if (trackedMap.size === 0 && !params.signal?.aborted) {
    emitStep(
      toolLoopUnsupported
        ? `Fallback hybrid search: "${params.plan.question.slice(0, 44)}"`
        : `Direct hybrid search: "${params.plan.question.slice(0, 44)}"`
    );
    const queryVector = await embedQuery(params.plan.question).catch(() => new Float32Array());
    if (params.signal?.aborted) {
      return { curatedChunks: [], localCitedOrder: [], finding: '', steps };
    }
    const searchRes = searchLibrary({
      queryText: params.plan.question,
      queryVector,
      bookIds: effectiveBookIds,
      maxChunkIdByBook,
      topK: 6,
      maxPerBook: 4,
      includeAnnotations: true,
      includeNotes: true,
    });
    recordHits(searchRes.chunks || [], 'search');
  }

  if (trackedMap.size === 0) {
    return {
      curatedChunks: [],
      localCitedOrder: [],
      finding: 'No directly relevant passages were found in the library for this sub-question.',
      steps,
    };
  }

  // Rank top MAX_SUB_AGENT_PASSAGES and sort chronologically per book
  const orderedRetrieved = selectAndOrderContextChunks(
    Array.from(trackedMap.values()).map((v) => v.tracked),
    MAX_SUB_AGENT_PASSAGES
  );
  const candidateChunks = orderedRetrieved
    .map((c) => trackedMap.get(c.id)?.hit)
    .filter((h): h is LibraryChunkHit => Boolean(h));

  const passageBlock = candidateChunks
    .map(
      (c, i) =>
        `[P${i + 1}] (${c.book_title} — ${c.chapter_name || `Chunk ${c.chunk_id}`}, Chunk ${c.chunk_id})\n${c.text.trim()}`
    )
    .join('\n\n');

  const auxBlock = auxNotes.length > 0 ? `\n\nUser Highlights/Summaries:\n${auxNotes.join('\n')}` : '';

  const synthResp = await withRateLimitRetry(
    () =>
      client.chat.completions.create(
        {
          model,
          messages: [
            {
              role: 'system',
              content:
                'You are a focused research sub-agent. Answer the sub-question thoroughly and concisely (4–6 sentences) using ONLY the provided library passages. Include short verbatim quotes where helpful and cite ONLY the exact passage labels [P1], [P2], etc. that directly support your claims. Never invent facts not present in the passages.',
            },
            {
              role: 'user',
              content: `Sub-question: ${params.plan.question}\n\nPassages:\n${passageBlock}${auxBlock}`,
            },
          ],
          temperature: 0.2,
        },
        { signal: params.signal }
      ),
    params.signal
  );

  const rawFinding = (synthResp.choices?.[0]?.message?.content || '').trim();
  const citedLocal = extractCitedLocalIndices(rawFinding, candidateChunks.length);

  // Curate only passages the sub-agent actually cited (or top 3 highest-scoring candidates if none tagged)
  let selectedLocalIndices = citedLocal;
  if (selectedLocalIndices.length === 0) {
    const topByScore = candidateChunks
      .map((c, idx) => ({ localIdx: idx + 1, score: c.score }))
      .sort((a, b) => b.score - a.score)
      .slice(0, Math.min(3, candidateChunks.length))
      .map((x) => x.localIdx)
      .sort((a, b) => a - b);
    selectedLocalIndices = topByScore;
  }

  const curatedChunks = selectedLocalIndices.map((idx) => candidateChunks[idx - 1]);
  return {
    curatedChunks,
    localCitedOrder: selectedLocalIndices,
    finding: rawFinding,
    steps,
  };
}

/**
 * Gap-checking step: inspects Wave 1 sub-agent findings against the library catalog and returns
 * 0–2 targeted follow-up plans if an important book or angle is still uncovered.
 */
async function checkResearchGaps(
  query: string,
  catalog: CatalogBookInfo[],
  findings: ResearchSubTaskResult[],
  signal?: AbortSignal
): Promise<ResearchSubTaskPlan[]> {
  if (signal?.aborted || findings.length === 0) return [];
  const { client, model } = makeClient('main');
  const validBookIds = new Set(catalog.map((b) => b.id));
  const catalogBlock = formatCatalogForPrompt(catalog, []);
  const summary = findings
    .map((f) => `- Q: ${f.question}\n  Sources found: ${f.source_indices.length}\n  A: ${f.finding}`)
    .join('\n');

  const resp = await withRateLimitRetry(
    () =>
      client.chat.completions.create(
        {
          model,
          messages: [
            {
              role: 'system',
              content:
                'You check for evidence gaps in a book-library research pass. If the Wave 1 findings already cover the question well, return {"follow_ups": []}. Otherwise return 1 to 2 targeted follow-up sub-tasks (optionally specifying target_book_ids from the catalog) to fill the biggest missing evidence gaps. Respond ONLY with valid JSON: {"follow_ups": [{"question": "...", "target_book_ids": ["..."]}]}',
            },
            {
              role: 'user',
              content: `Library Catalog:\n${catalogBlock}\n\nOriginal Question: ${query}\n\nWave 1 Findings:\n${summary}`,
            },
          ],
          temperature: 0.1,
        },
        { signal }
      ),
    signal
  );

  const raw = (resp.choices?.[0]?.message?.content || '').trim();
  const parsed = parseToolArguments(raw).args;
  if (!Array.isArray(parsed?.follow_ups)) return [];

  const plans: ResearchSubTaskPlan[] = [];
  for (const item of parsed.follow_ups) {
    if (typeof item === 'string' && item.trim()) {
      plans.push({ question: item.trim() });
    } else if (item && typeof item === 'object' && String(item.question || '').trim()) {
      const targetIds = Array.isArray(item.target_book_ids)
        ? item.target_book_ids
            .map((id: any) => String(id || '').trim())
            .filter((id: string) => validBookIds.size === 0 || validBookIds.has(id))
        : undefined;
      plans.push({
        question: String(item.question).trim(),
        target_book_ids: targetIds && targetIds.length > 0 ? targetIds : undefined,
      });
    }
    if (plans.length >= 2) break;
  }
  return plans;
}

/**
 * Post-write citation verifier: checks every numeric [n] reference in the brief
 * against the retrieved source set (1..maxIndex).
 */
export function verifyBriefCitations(
  briefText: string,
  maxIndex: number
): { valid: number; invalid: number[] } {
  const seenValid = new Set<number>();
  const seenInvalid = new Set<number>();
  const re = /\[(\d+)\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(briefText)) !== null) {
    const n = Number(m[1]);
    if (!Number.isFinite(n)) continue;
    if (n >= 1 && n <= maxIndex) {
      seenValid.add(n);
    } else {
      seenInvalid.add(n);
    }
  }
  return {
    valid: seenValid.size,
    invalid: Array.from(seenInvalid).sort((a, b) => a - b),
  };
}

/**
 * Full 3-stage local-first Deep Research Mode pipeline:
 * 1. Catalog-aware planning (`main` role)
 * 2. Multi-turn tool-calling sub-agents with adaptive concurrency, evidence curation, and `[Pk] -> [n]` remapping (`sub_agent` role)
 * 3. Gap-check Wave 2 + grounded streaming research brief (`main` role)
 */
export async function streamDeepResearch(params: {
  query: string;
  bookIds?: string[];
  bookTitles?: string[];
  spoilerFree?: boolean;
  previousBrief?: string;
  signal?: AbortSignal;
  onEvent: (event: ResearchStreamEvent) => void;
}): Promise<void> {
  if (params.signal?.aborted) return;

  const catalog = loadResearchCatalog(params.bookIds, params.spoilerFree);

  // Stage 1: Planning
  params.onEvent({ type: 'phase', phase: 'planning' });
  const planningQuery = params.previousBrief
    ? `Follow-up refinement request: ${params.query}\n\nExisting brief context (focus new searches only on what is needed to refine/expand it):\n${params.previousBrief.slice(0, 2000)}`
    : params.query;
  const subPlans = await planSubQuestions(
    planningQuery,
    catalog,
    params.bookTitles || [],
    params.signal
  );
  if (params.signal?.aborted) return;
  params.onEvent({ type: 'plan', plan: subPlans.map((p) => p.question) });

  // Stage 2: Adaptive-concurrency multi-turn sub-agents
  params.onEvent({ type: 'phase', phase: 'searching' });

  const subCfg = getLLMConfig('sub_agent');
  const concurrency = detectSubAgentConcurrency(subCfg.baseUrl);

  const refByKey = new Map<string, ResearchReference>();
  const registerChunk = (c: LibraryChunkHit): number | null => {
    const key = `${c.book_id}::${c.chunk_id}`;
    const existing = refByKey.get(key);
    if (existing) {
      if (c.score > existing.score) existing.score = c.score;
      return existing.index;
    }
    if (refByKey.size >= MAX_RESEARCH_REFERENCES) {
      return null;
    }
    const index = refByKey.size + 1;
    let coords: Record<string, any> = {};
    try {
      coords = JSON.parse(c.metadata_json || '{}')?.coordinates || {};
    } catch {
      coords = {};
    }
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
      coordinates: coords,
      metadata_json: c.metadata_json,
    });
    return index;
  };

  const executeSubPlan = async (plan: ResearchSubTaskPlan, id: number): Promise<ResearchSubTaskResult> => {
    params.onEvent({ type: 'sub_task_start', task_id: id, question: plan.question });
    try {
      const { curatedChunks, localCitedOrder, finding, steps } = await runSubAgent({
        id,
        plan,
        catalog,
        scopedBookIds: params.bookIds,
        spoilerFree: params.spoilerFree,
        signal: params.signal,
        onStep: (step) => {
          params.onEvent({ type: 'sub_task_step', task_id: id, question: plan.question, step });
        },
      });

      const localToGlobal = new Map<number, number>();
      const sourceIndices: number[] = [];
      curatedChunks.forEach((chunk, idx) => {
        const globalIdx = registerChunk(chunk);
        const localIdx = localCitedOrder[idx];
        if (globalIdx !== null) {
          sourceIndices.push(globalIdx);
          if (localIdx !== undefined) {
            localToGlobal.set(localIdx, globalIdx);
          }
        }
      });

      const remappedFinding = remapLocalCitations(finding, localToGlobal);
      const uniqueSources = Array.from(new Set(sourceIndices));
      const result: ResearchSubTaskResult = {
        id,
        question: plan.question,
        finding: remappedFinding,
        source_indices: uniqueSources,
        steps,
      };
      params.onEvent({
        type: 'sub_task_done',
        task_id: id,
        question: plan.question,
        finding: remappedFinding,
        source_indices: uniqueSources,
      });
      return result;
    } catch (err: any) {
      if (params.signal?.aborted || err?.name === 'AbortError') throw err;
      const fallbackMsg = `Sub-agent encountered an error (${err?.message || 'failed'}); continuing with remaining evidence.`;
      const result: ResearchSubTaskResult = {
        id,
        question: plan.question,
        finding: fallbackMsg,
        source_indices: [],
      };
      params.onEvent({
        type: 'sub_task_done',
        task_id: id,
        question: plan.question,
        finding: fallbackMsg,
        source_indices: [],
      });
      return result;
    }
  };

  const taskResults = await runWithConcurrency(subPlans, concurrency, (plan, idx) =>
    executeSubPlan(plan, idx + 1)
  );

  if (params.signal?.aborted) return;

  // Stage 2b: Gap-checking follow-up wave (0–2 targeted sub-tasks)
  params.onEvent({ type: 'phase', phase: 'checking_gaps' });
  const followUpPlans = await checkResearchGaps(
    params.query,
    catalog,
    taskResults,
    params.signal
  ).catch(() => []);

  if (followUpPlans.length > 0 && !params.signal?.aborted) {
    const nextBaseId = taskResults.length + 1;
    const wave2 = await runWithConcurrency(followUpPlans, concurrency, (plan, idx) =>
      executeSubPlan(plan, nextBaseId + idx)
    );
    taskResults.push(...wave2);
  }

  if (params.signal?.aborted) return;

  const references = Array.from(refByKey.values()).sort((a, b) => a.index - b.index);
  params.onEvent({ type: 'references', references });

  // Stage 3: Stream final synthesized research brief
  params.onEvent({ type: 'phase', phase: 'synthesizing' });

  const sourceContext =
    references.length > 0
      ? references
          .map(
            (r) =>
              `[${r.index}] ${r.book_title} (${r.book_author}) — ${r.chapter_name || `Chunk ${r.chunk_id}`} (Chunk ${r.chunk_id})\n${r.text.trim()}`
          )
          .join('\n\n')
      : '(No matching passages retrieved from the local library.)';

  const findingsContext = taskResults
    .map(
      (t) =>
        `Sub-question ${t.id}: ${t.question}\nVerified Sources: ${t.source_indices.map((i) => `[${i}]`).join(', ') || 'none'}\nFinding: ${t.finding}`
    )
    .join('\n\n');

  const spoilerInstruction = params.spoilerFree
    ? '\n- SPOILER-FREE MODE IS ON: Strictly limit discussion to the retrieved passages up to the user\'s current reading position. Never hint at or reveal later events.'
    : '';

  const { client, model } = makeClient('main');
  const previousBriefBlock = params.previousBrief
    ? `\n\nExisting Research Brief to refine/expand (keep accurate points and citations, and integrate the new findings seamlessly):\n${params.previousBrief.slice(0, 6000)}`
    : '';
  const stream = await withRateLimitRetry(
    () =>
      client.chat.completions.create(
        {
          model,
          messages: [
            {
              role: 'system',
              content: `You are Gnoril Research Mode. Synthesize a crisp, rigorously grounded research brief strictly from the provided local library sources and sub-agent findings. If an existing research brief is provided, revise and expand it to incorporate the user's follow-up instruction rather than discarding valid findings. Use inline numeric citations like [1], [2] matching ONLY the provided source numbers (1..${references.length}). Structure your brief clearly with:
- **Executive Summary**
- **Key Findings** (organized clearly by theme or sub-question)
- **Cross-Book Connections & Tensions**
- **Open Questions**
Never invent facts or citations not supported by the provided sources.${spoilerInstruction}`,
            },
            {
              role: 'user',
              content: `Research Question: ${params.query}${previousBriefBlock}\n\nSub-agent Findings (citations already remapped to global source numbers):\n${findingsContext}\n\nSources:\n${sourceContext}`,
            },
          ],
          stream: true,
        },
        { signal: params.signal }
      ),
    params.signal
  );

  let fullBrief = '';
  for await (const chunk of stream) {
    if (params.signal?.aborted) break;
    const delta = chunk.choices?.[0]?.delta?.content;
    if (delta) {
      fullBrief += delta;
      params.onEvent({ type: 'delta', delta });
    }
  }

  if (!params.signal?.aborted) {
    const check = verifyBriefCitations(fullBrief, references.length);
    params.onEvent({
      type: 'citation_check',
      valid_citations: check.valid,
      invalid_citations: check.invalid,
    });
    params.onEvent({ type: 'done' });
  }
}
