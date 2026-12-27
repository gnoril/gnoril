import OpenAI from 'openai';
import crypto from 'crypto';
import { getDb } from './db';
import { embedQuery } from './embeddings';
import { getCachedChapterSummaries, getOrCreateChapterSummary } from './chapterSummaries';
import {
  hybridSearch,
  searchExactText,
  searchLibrary,
  getChapterChunks,
  getChunksByRange,
  getPassageByProgress,
  getEnrichedTOC,
  RetrievedChunk,
} from './search';

const MAX_TOOL_TURNS = 12;
const MAX_CONTEXT_CHUNKS = 24;

export type ChunkSourceKind = 'search' | 'exact' | 'range' | 'current';

export interface TrackedRetrievedChunk {
  chunk: RetrievedChunk;
  hitCount: number;
  sourceKind: ChunkSourceKind;
  bookOrder: number;
}

/**
 * Repairs common malformed JSON tool call arguments emitted by OSS/local models
 * (markdown code fences, trailing commas, surrounding prose).
 */
export function parseToolArguments(raw?: string | null): {
  args: Record<string, any>;
  error?: string;
} {
  const trimmed = (raw || '').trim();
  if (!trimmed) return { args: {} };

  try {
    const parsed = JSON.parse(trimmed);
    return { args: parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {} };
  } catch {
    // Attempt light repair: strip code fences, isolate outermost {...}, strip trailing commas
  }

  let cleaned = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }

  cleaned = cleaned.replace(/,\s*([}\]])/g, '$1');

  try {
    const parsed = JSON.parse(cleaned);
    return { args: parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {} };
  } catch (err: any) {
    return {
      args: {},
      error: `Invalid JSON tool arguments (${err?.message || 'parse error'}). Please re-issue the tool call with valid double-quoted JSON.`,
    };
  }
}

export function buildToolCallSignature(name: string, args: Record<string, any>): string {
  const sortedKeys = Object.keys(args).sort();
  const normalized: Record<string, any> = {};
  for (const k of sortedKeys) {
    const v = args[k];
    if (v === undefined || v === null || v === '') continue;
    normalized[k] = typeof v === 'string' ? v.trim() : v;
  }
  return `${name}:${JSON.stringify(normalized)}`;
}

/**
 * Selects up to `maxChunks` using normalized cross-tool relevance + multi-hit confirmation,
 * then sorts the selected passages in chronological book reading order `(bookOrder, chunk_id ASC)`
 * so narrative sequence is preserved during synthesis.
 */
export function selectAndOrderContextChunks(
  entries: TrackedRetrievedChunk[],
  maxChunks = MAX_CONTEXT_CHUNKS
): RetrievedChunk[] {
  if (entries.length === 0) return [];

  const effectiveScore = (e: TrackedRetrievedChunk): number => {
    // Range fetches assign a placeholder score of 1.0; give them a 0.55 baseline so direct search/exact hits always take priority.
    const clampedBase =
      e.sourceKind === 'range' ? 0.55 : Math.min(1.0, Math.max(0, e.chunk.score || 0));
    const kindBoost =
      e.sourceKind === 'current'
        ? 0.25
        : e.sourceKind === 'search' || e.sourceKind === 'exact'
          ? 0.15
          : 0;
    const hitBoost = Math.min(0.36, 0.12 * Math.max(0, e.hitCount - 1));
    return clampedBase + kindBoost + hitBoost;
  };

  const selected =
    entries.length > maxChunks
      ? [...entries].sort((a, b) => effectiveScore(b) - effectiveScore(a)).slice(0, maxChunks)
      : [...entries];

  selected.sort((a, b) => {
    if (a.bookOrder !== b.bookOrder) return a.bookOrder - b.bookOrder;
    return a.chunk.chunk_id - b.chunk.chunk_id;
  });

  return selected.map((s) => s.chunk);
}

const SYSTEM_PROMPT = `You are a smart reading assistant helping a user understand and explore a book they are reading.

You have access to tools for navigating the book, reading chapters progressively by chunk index, searching semantically or by exact text, checking the user's current reading position, and reading/saving the user's highlights and notes.

STRATEGY:
1. For chapter-level requests (e.g. "summarize Introduction", "what happens in Chapter 3", "Part Two, Chapter 1"):
   - Call get_book_toc if unsure of the exact chapter name or size.
   - If chapter names repeat across parts (e.g. "1." in Part One and Part Two), use get_chunks_by_range(start_chunk_id, end_chunk_id) with the exact range from get_book_toc instead of get_chapter_chunks.
   - Otherwise call get_chapter_chunks(chapter_name, offset=0, limit=8) to start reading.
   - Pull additional chunks via offset or get_chunks_by_range if needed.
2. For specific questions about events, themes, or characters:
   - Use search_book_content(query) (optionally scoped by chapter_name or spoiler_free=true).
   - For exact names or quotes, use search_exact_text(query).
   - Expand surrounding context with get_chunks_by_range(start_chunk_id, end_chunk_id).
3. For "what am I reading right now?" / "explain this passage":
   - Call get_current_reading_passage(window=3).
4. For "what has happened so far?" / high-level chapter recaps:
   - Call get_chapter_summaries(spoiler_free=true) to read cached chapter summaries, or generate a specific chapter's summary via chapter_name.
5. For cross-book questions (e.g. "where else in my library...", "compare with my other books"):
   - Call search_library(query) to search across all indexed books, highlights, and notes.
6. Do NOT repeat an identical tool call. If a search returns weak or empty hits, reformulate with broader keywords, character names via search_exact_text, or check get_book_toc.
7. If a topic or entity does not appear after 2–3 distinct searches, STOP calling tools.
8. When you have gathered enough evidence from tools and need no more tool calls, reply ONLY with the single word READY (do not draft the full answer yet — a dedicated cited-synthesis pass will stream the final answer). For casual greetings that required zero tool calls, reply normally and briefly.`;

const BOOK_ID_PROP = {
  type: ['string', 'null'],
  description: 'Optional book_id (or book title) to target a specific book; defaults to the currently open book.',
};

const OPENAI_TOOLS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'search_book_content',
      description: 'Semantic + keyword search across a book text. Returns chunks with chunk_id and chapter_name.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query' },
          book_id: BOOK_ID_PROP,
          chapter_name: { type: ['string', 'null'], description: 'Optional chapter title filter' },
          spoiler_free: { type: ['boolean', 'null'], description: 'Only search up to current reading position' },
          top_k: { type: ['integer', 'null'], description: 'Number of chunks (default 5, max 12)' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_exact_text',
      description: 'Exact substring search for character names, quotes, or specific phrases in a book.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Exact phrase or name' },
          book_id: BOOK_ID_PROP,
          chapter_name: { type: ['string', 'null'], description: 'Optional chapter filter' },
          spoiler_free: { type: ['boolean', 'null'], description: 'Only search up to current reading position' },
          top_k: { type: ['integer', 'null'], description: 'Max hits (default 5)' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_book_toc',
      description: 'Get the Table of Contents of a book with each chapter chunk range and count.',
      parameters: {
        type: 'object',
        properties: {
          book_id: BOOK_ID_PROP,
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_chapter_chunks',
      description: 'Fetch sequential chunks belonging to a chapter (paginated).',
      parameters: {
        type: 'object',
        properties: {
          chapter_name: { type: 'string', description: 'Chapter title' },
          book_id: BOOK_ID_PROP,
          offset: { type: ['integer', 'null'], description: '0-based offset within chapter (default 0)' },
          limit: { type: ['integer', 'null'], description: 'Chunks to fetch (default 8, max 20)' },
        },
        required: ['chapter_name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_chunks_by_range',
      description: 'Fetch sequential chunks by chunk_id range [start_chunk_id, end_chunk_id] (max 20 per call).',
      parameters: {
        type: 'object',
        properties: {
          start_chunk_id: { type: 'integer' },
          end_chunk_id: { type: 'integer' },
          book_id: BOOK_ID_PROP,
        },
        required: ['start_chunk_id', 'end_chunk_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_current_reading_passage',
      description: 'Fetch the passage at the user current reading position with surrounding chunks.',
      parameters: {
        type: 'object',
        properties: {
          book_id: BOOK_ID_PROP,
          window: { type: ['integer', 'null'], description: 'Chunks before/after (default 3, max 8)' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_user_annotations',
      description: 'Get user highlights and inline notes for a book (or across all books in Library Chat).',
      parameters: {
        type: 'object',
        properties: {
          book_id: BOOK_ID_PROP,
          type: { type: ['string', 'null'], description: 'Optional filter: highlight or note' },
          chapter_title: { type: ['string', 'null'], description: 'Optional chapter filter' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_user_notes',
      description: 'Get user standalone notes for a book (or across all books in Library Chat).',
      parameters: {
        type: 'object',
        properties: {
          book_id: BOOK_ID_PROP,
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_note',
      description: 'Save a standalone note for the user when explicitly asked.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          content: { type: 'string' },
          book_id: BOOK_ID_PROP,
        },
        required: ['title', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_user_books',
      description: 'List all books in the local library with their book_ids.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_chapter_summaries',
      description:
        'Retrieve cached chapter-by-chapter summaries for a book (or generate and cache a summary for a specific chapter_name). Ideal for recaps, story arcs, and quick structural orientation.',
      parameters: {
        type: 'object',
        properties: {
          book_id: BOOK_ID_PROP,
          chapter_name: {
            type: ['string', 'null'],
            description: 'Optional specific chapter title to summarize if not yet cached',
          },
          spoiler_free: {
            type: ['boolean', 'null'],
            description: 'Only include chapters at or before the user current reading position',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_library',
      description: 'Cross-book hybrid search across all books, highlights, and notes in the user local library.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query across the entire library' },
          book_ids: {
            type: ['array', 'null'],
            items: { type: 'string' },
            description: 'Optional list of book_ids to restrict search to',
          },
          spoiler_free: {
            type: ['boolean', 'null'],
            description: 'Restrict results in each book to the user current reading position',
          },
          top_k: { type: ['integer', 'null'], description: 'Max book chunks to return (default 10, max 30)' },
          include_annotations: { type: ['boolean', 'null'], description: 'Include matching highlights (default true)' },
          include_notes: { type: ['boolean', 'null'], description: 'Include matching notes (default true)' },
        },
        required: ['query'],
      },
    },
  },
];

export type LLMRole = 'main' | 'sub_agent' | 'indexing';

export interface ResolvedLLMConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export function getLLMConfig(role: LLMRole = 'main'): ResolvedLLMConfig {
  const db = getDb();
  const row = db.prepare(`SELECT reader_config_json FROM user_settings WHERE user_id = 'local-user'`).get() as
    | { reader_config_json: string }
    | undefined;
  let llm: any = {};
  if (row?.reader_config_json) {
    try {
      const parsed = JSON.parse(row.reader_config_json);
      if (parsed?.llm) llm = parsed.llm;
    } catch {
      // ignore
    }
  }
  const mainCfg: ResolvedLLMConfig = {
    baseUrl: (llm.baseUrl || llm.base_url || 'https://api.groq.com/openai/v1').trim(),
    apiKey: (llm.apiKey || llm.api_key || '').trim(),
    model: (llm.model || 'openai/gpt-oss-120b').trim(),
  };

  if (role === 'main') return mainCfg;

  const roleCfg = llm.roles?.[role];
  if (!roleCfg || typeof roleCfg !== 'object') return mainCfg;

  return {
    baseUrl: (roleCfg.baseUrl || '').trim() || mainCfg.baseUrl,
    apiKey: (roleCfg.apiKey || '').trim() || mainCfg.apiKey,
    model: (roleCfg.model || '').trim() || mainCfg.model,
  };
}

function formatChunk(c: RetrievedChunk): string {
  return `[Chunk ${c.chunk_id} | Chapter: ${c.chapter_name} | Score: ${c.score.toFixed(2)}]\n${c.text}`;
}

export async function streamChatAgent(params: {
  sessionId: string;
  bookId: string;
  userQuery: string;
  spoilerFree?: boolean;
  /** Client-generated ids so the renderer and DB agree on message identity (prevents duplicates on refetch). */
  userMessageId?: string;
  userMessageText?: string;
  userRefsJson?: string;
  signal?: AbortSignal;
  assistantMessageId?: string;
  onDelta: (delta: string) => void;
  onReferences: (refs: { id: string; score: number; metadata_json: string }[]) => void;
}): Promise<void> {
  const { baseUrl, apiKey, model } = getLLMConfig();
  if (!apiKey) {
    params.onDelta(
      'Please configure your AI **API Key**, **Base URL**, and **Model** in **Settings** (left sidebar) to start chatting.'
    );
    return;
  }

  const client = new OpenAI({ apiKey, baseURL: baseUrl });
  const db = getDb();

  const book = db.prepare(`SELECT * FROM books WHERE id = ?`).get(params.bookId) as any;
  const progress = db.prepare(`SELECT * FROM reading_progress WHERE book_id = ?`).get(params.bookId) as any;
  const historyRows = params.sessionId
    ? (db
        .prepare(`SELECT role, content FROM chat_messages WHERE session_id = ? ORDER BY created_at ASC, rowid ASC LIMIT 20`)
        .all(params.sessionId) as { role: string; content: string }[])
    : [];

  // Persist the user's message (after reading history so it isn't duplicated in the prompt)
  if (params.sessionId && params.userMessageId) {
    db.prepare(
      `INSERT OR IGNORE INTO chat_messages (id, session_id, role, content, refs_json) VALUES (?, ?, 'user', ?, ?)`
    ).run(
      params.userMessageId,
      params.sessionId,
      params.userMessageText ?? params.userQuery,
      params.userRefsJson || '[]'
    );
  }

  const isGlobalLibrary = params.bookId === '__library__';
  const libraryBooks = db
    .prepare(`SELECT id, title, author, file_type FROM books WHERE id != '__library__' ORDER BY last_opened_at DESC`)
    .all() as { id: string; title: string; author: string; file_type: string }[];

  const resolveTargetBookId = (argBookId?: string | null): string | null => {
    const raw = (argBookId || '').trim();
    if (raw) {
      const exact = libraryBooks.find((b) => b.id === raw);
      if (exact) return exact.id;
      const lower = raw.toLowerCase();
      const byTitle = libraryBooks.find((b) => {
        const t = (b.title || '').trim().toLowerCase();
        if (!t) return false;
        return t === lower || t.includes(lower) || (t.length >= 4 && lower.includes(t));
      });
      if (byTitle) return byTitle.id;

      // Word-overlap fallback for slightly paraphrased titles/authors
      const qWords = new Set(lower.match(/[\p{L}\p{N}]{3,}/gu) || []);
      if (qWords.size > 0) {
        let bestId: string | null = null;
        let bestOverlap = 0;
        for (const b of libraryBooks) {
          const hayWords = `${b.title || ''} ${b.author || ''}`.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
          let overlap = 0;
          for (const w of hayWords) if (qWords.has(w)) overlap++;
          if (overlap > bestOverlap) {
            bestOverlap = overlap;
            bestId = b.id;
          }
        }
        if (bestOverlap >= Math.min(2, qWords.size)) return bestId;
      }

      return isGlobalLibrary ? null : params.bookId;
    }
    return isGlobalLibrary ? null : params.bookId;
  };

  let systemPrompt = SYSTEM_PROMPT;
  if (isGlobalLibrary) {
    const booksSummary =
      libraryBooks.length > 0
        ? libraryBooks
            .map((b) => `- "${b.title}" by ${b.author || 'Unknown'} (${b.file_type}) [book_id: ${b.id}]`)
            .join('\n')
        : '(No books in library yet.)';
    systemPrompt = `You are a thorough, accurate reading research assistant helping the user explore their local book library (Library Chat).
You are NOT currently inside a single book.
Books currently in the user's library:
${booksSummary}

RESEARCH STRATEGY (follow carefully — make multiple tool calls whenever needed):
1. When the user asks about a SPECIFIC book, chapter, scene, or character (e.g. "what happened to Keating in chapter 1", "list chapters of The Fountainhead"):
   - Identify the book's book_id from the list above (or infer it if obvious, e.g. Keating/Roark -> The Fountainhead).
   - FIRST call get_book_toc(book_id) to see the exact chapter titles and [chunks start–end] ranges.
   - THEN read the actual chapter sequentially using get_chunks_by_range(book_id, start_chunk_id, end_chunk_id) (fetch up to 20 chunks per call, and make a follow-up call if the chapter is longer) rather than relying on a single search snippet.
   - For character/event questions, combine search_exact_text(book_id, query) or search_book_content(book_id, query) with get_chunks_by_range(book_id, chunk_id - 2, chunk_id + 4) to read the full scene in context.
   - Do NOT stop after one shallow search_library() call when the question asks for a detailed account of a specific chapter or book.
2. When the user asks a CROSS-BOOK question or does not specify a book:
   - Call search_library(query) to search across all books, highlights, and notes, then use get_chunks_by_range(book_id, ...) on the most relevant hits if more context is needed.
3. Use get_chapter_summaries(book_id) when you need a fast overview or recap of chapters before diving into specific chunk ranges.
4. Do NOT repeat identical tool calls. If a search misses, reformulate with synonyms, character names via search_exact_text, or check get_book_toc.
5. For casual greetings (like "hi" or "hello"), reply naturally and briefly without calling tools.
6. Once you have gathered thorough, directly verified passages from tools, reply ONLY with READY (no prose) so the cited answer synthesizer can stream the final response.`;
  }

  const agentMessages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: 'system', content: systemPrompt },
    ...historyRows.slice(-6).map((m) => ({
      role: (m.role === 'assistant' ? 'assistant' : 'user') as 'assistant' | 'user',
      content: m.content,
    })),
    { role: 'user', content: params.userQuery },
  ];

  const retrievedMap = new Map<string, TrackedRetrievedChunk>();
  const bookOrderMap = new Map<string, number>();
  let nextBookOrder = 0;
  const getBookOrder = (bookId?: string | null): number => {
    const key = bookId || params.bookId || '__default__';
    const existing = bookOrderMap.get(key);
    if (existing !== undefined) return existing;
    const assigned = nextBookOrder++;
    bookOrderMap.set(key, assigned);
    return assigned;
  };

  const addChunks = (chunks: RetrievedChunk[], sourceKind: ChunkSourceKind = 'search') => {
    for (const c of chunks) {
      let chunkBookId: string | null = null;
      try {
        chunkBookId = JSON.parse(c.metadata_json || '{}')?.book_id || null;
      } catch {
        chunkBookId = null;
      }
      const existing = retrievedMap.get(c.id);
      if (!existing) {
        retrievedMap.set(c.id, {
          chunk: c,
          hitCount: 1,
          sourceKind,
          bookOrder: getBookOrder(chunkBookId),
        });
      } else {
        existing.hitCount += 1;
        if (c.score > existing.chunk.score) {
          existing.chunk = c;
        }
        if ((sourceKind === 'search' || sourceKind === 'exact' || sourceKind === 'current') && existing.sourceKind === 'range') {
          existing.sourceKind = sourceKind;
        }
      }
    }
  };
  const toolNotes: string[] = [];
  const seenToolCalls = new Set<string>();
  let directNoToolReply: string | null = null;
  const bookTitleById = new Map(libraryBooks.map((b) => [b.id, b.title]));

  let spoilerFreeActive = Boolean(params.spoilerFree);
  const resolveMaxChunkId = (targetBookId: string): number => {
    const targetProgress =
      targetBookId === params.bookId
        ? progress
        : (db.prepare(`SELECT * FROM reading_progress WHERE book_id = ?`).get(targetBookId) as any);
    if (!targetProgress) return 0;
    const res = getPassageByProgress(
      targetBookId,
      targetProgress.current_cfi || '',
      targetProgress.progress_percent || 0,
      0
    );
    return res.matchedChunkId;
  };

  // Multi-turn tool-calling loop (up to MAX_TOOL_TURNS)
  for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
    if (params.signal?.aborted) return;
    const resp = await client.chat.completions.create(
      {
        model,
        messages: agentMessages,
        tools: OPENAI_TOOLS,
        tool_choice: 'auto',
      },
      { signal: params.signal }
    );

    const msg = resp.choices?.[0]?.message;
    if (!msg?.tool_calls || msg.tool_calls.length === 0) {
      const text = (msg?.content || '').trim();
      if (turn === 0 && retrievedMap.size === 0 && toolNotes.length === 0 && text && text.toUpperCase() !== 'READY') {
        directNoToolReply = text;
      }
      break;
    }

    agentMessages.push({
      role: 'assistant',
      content: msg.content || '',
      tool_calls: msg.tool_calls,
    });

    for (const tc of msg.tool_calls) {
      const parsedArgs = parseToolArguments(tc.function.arguments);
      if (parsedArgs.error) {
        agentMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: parsedArgs.error,
        });
        continue;
      }
      const args = parsedArgs.args;

      const callSig = buildToolCallSignature(tc.function.name, args);
      if (seenToolCalls.has(callSig) && tc.function.name !== 'create_note') {
        agentMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: `Duplicate tool call skipped: ${tc.function.name} was already called with these exact arguments. Try a different query, expand neighboring chunks with get_chunks_by_range, or reply READY if you have enough evidence.`,
        });
        continue;
      }
      seenToolCalls.add(callSig);

      let result = 'Tool not found';
      if (args.spoiler_free) spoilerFreeActive = true;
      console.log(`[Agent] Turn ${turn + 1} tool:`, tc.function.name, JSON.stringify(args));
      try {
        switch (tc.function.name) {
          case 'get_book_toc': {
            const targetBookId = resolveTargetBookId(args.book_id);
            if (!targetBookId) {
              result = `Unknown or missing book_id. Valid books:\n${libraryBooks
                .map((b) => `- "${b.title}" [book_id: ${b.id}]`)
                .join('\n')}`;
              break;
            }
            const toc = getEnrichedTOC(targetBookId);
            if (toc.length === 0) {
              result = 'No Table of Contents available.';
            } else {
              result =
                'Table of Contents:\n' +
                toc
                  .map((item: any) => {
                    const range =
                      item.chunk_count !== undefined
                        ? ` [chunks ${item.chunk_start}–${item.chunk_end}, ${item.chunk_count} chunks]`
                        : '';
                    return `- ${item.title || item.label}${range}`;
                  })
                  .join('\n');
            }
            break;
          }
          case 'get_chapter_summaries': {
            const targetBookId = resolveTargetBookId(args.book_id);
            if (!targetBookId) {
              result = `Please specify a valid book_id for get_chapter_summaries. Valid books:\n${libraryBooks
                .map((b) => `- "${b.title}" [book_id: ${b.id}]`)
                .join('\n')}`;
              break;
            }
            const maxCid = spoilerFreeActive || args.spoiler_free ? resolveMaxChunkId(targetBookId) : 0;
            if (args.chapter_name && String(args.chapter_name).trim()) {
              const requested = String(args.chapter_name).trim();
              const toc = getEnrichedTOC(targetBookId);
              const matchedToc = toc.find((item: any) => {
                const label = String(item.title || item.label || '').toLowerCase();
                return label === requested.toLowerCase() || label.includes(requested.toLowerCase());
              });
              const resolvedName = matchedToc ? String(matchedToc.title || matchedToc.label) : requested;
              if (maxCid > 0 && matchedToc?.chunk_start !== undefined && matchedToc.chunk_start > maxCid) {
                result = `Chapter "${resolvedName}" starts beyond the user's current reading position (spoiler-free limit: chunk ${maxCid}).`;
                break;
              }
              const summaryRow = await getOrCreateChapterSummary(targetBookId, resolvedName);
              result = summaryRow
                ? `Chapter Summary — ${summaryRow.chapter_name} [chunks ${summaryRow.start_chunk_id}–${summaryRow.end_chunk_id}]:\n${summaryRow.summary}`
                : `No summary or matching chunks found for chapter "${requested}". Call get_book_toc(book_id="${targetBookId}") to see exact chapter titles.`;
              break;
            }

            const summaries = getCachedChapterSummaries(targetBookId, maxCid > 0 ? maxCid : undefined);
            if (summaries.length === 0) {
              result =
                'No cached chapter summaries yet for this book. Pass chapter_name to get_chapter_summaries to summarize a specific chapter, or inspect get_book_toc.';
            } else {
              result =
                'Cached Chapter Summaries:\n' +
                summaries
                  .map(
                    (s) =>
                      `- ${s.chapter_name} [chunks ${s.start_chunk_id}–${s.end_chunk_id}]: ${s.summary}`
                  )
                  .join('\n\n');
            }
            break;
          }
          case 'get_chapter_chunks': {
            const targetBookId = resolveTargetBookId(args.book_id);
            if (!targetBookId) {
              result = 'Please specify a valid book_id when calling get_chapter_chunks in Library Chat.';
              break;
            }
            const res = getChapterChunks(
              targetBookId,
              args.chapter_name || '',
              Number(args.offset || 0),
              Number(args.limit || 8)
            );
            const maxCid = spoilerFreeActive ? resolveMaxChunkId(targetBookId) : 0;
            const visibleChunks = maxCid > 0 ? res.chunks.filter((c) => c.chunk_id <= maxCid) : res.chunks;
            if (!res.matchedChapter || visibleChunks.length === 0) {
              result =
                maxCid > 0 && res.matchedChapter
                  ? `Chapter "${res.matchedChapter}" is beyond the user's current reading position (spoiler-free limit: chunk ${maxCid}).`
                  : `No chunks matched chapter "${args.chapter_name}". Call get_book_toc(book_id="${targetBookId}") to see exact titles.`;
            } else {
              addChunks(visibleChunks, 'range');
              result =
                `Chapter "${res.matchedChapter}" (chunks ${res.startChunkId}–${res.endChunkId}, total ${res.totalChunks}):\n\n` +
                visibleChunks.map(formatChunk).join('\n\n');
            }
            break;
          }
          case 'get_chunks_by_range': {
            const targetBookId = resolveTargetBookId(args.book_id);
            if (!targetBookId) {
              result = 'Please specify a valid book_id when calling get_chunks_by_range in Library Chat.';
              break;
            }
            const start = Number(args.start_chunk_id || 0);
            const rawEnd = Number(args.end_chunk_id ?? start);
            const maxCid = spoilerFreeActive ? resolveMaxChunkId(targetBookId) : 0;
            const end = maxCid > 0 ? Math.min(rawEnd, maxCid) : rawEnd;
            if (maxCid > 0 && start > maxCid) {
              result = `Requested range ${start}–${rawEnd} is beyond the user's current reading position (spoiler-free limit: chunk ${maxCid}).`;
              break;
            }
            const res = getChunksByRange(targetBookId, start, end);
            addChunks(res.chunks, 'range');
            result =
              res.chunks.length > 0
                ? `Chunks ${start}–${end} (of ${res.totalBookChunks}):\n\n` + res.chunks.map(formatChunk).join('\n\n')
                : `No chunks found in range ${start}–${end}.`;
            break;
          }
          case 'search_book_content': {
            const targetBookId = resolveTargetBookId(args.book_id);
            if (!targetBookId) {
              if (args.book_id) {
                result = `Could not match book_id "${args.book_id}". Available books:\n${libraryBooks
                  .map((b) => `- "${b.title}" [book_id: ${b.id}]`)
                  .join('\n')}`;
                break;
              }
              // Automatically fall back to cross-book search_library when no book_id specified in Library Chat
              const q = args.query || params.userQuery;
              const vec = await embedQuery(q);
              const maxChunkIdByBook: Record<string, number> = {};
              if (spoilerFreeActive || args.spoiler_free) {
                for (const b of libraryBooks) {
                  const m = resolveMaxChunkId(b.id);
                  if (m > 0) maxChunkIdByBook[b.id] = m;
                }
              }
              const libRes = searchLibrary({
                queryText: q,
                queryVector: vec,
                topK: Number(args.top_k || 8),
                maxChunkIdByBook,
              });
              addChunks(libRes.chunks, 'search');
              result =
                libRes.chunks.length > 0
                  ? libRes.chunks
                      .map(
                        (c) =>
                          `[${c.book_title} (${c.book_author}) | book_id: ${c.book_id} | Chunk ${c.chunk_id} | Chapter: ${c.chapter_name} | Score: ${c.score.toFixed(2)}]\n${c.text}`
                      )
                      .join('\n\n')
                  : `No matching passages found for "${q}". Tip: Try broader keywords, synonyms, or search_exact_text for character/place names.`;
              break;
            }
            const q = args.query || params.userQuery;
            const vec = await embedQuery(q);
            const hits = hybridSearch({
              bookId: targetBookId,
              queryVector: vec,
              queryText: q,
              topK: Number(args.top_k || 6),
              chapterName: args.chapter_name || '',
              maxChunkId: spoilerFreeActive || args.spoiler_free ? resolveMaxChunkId(targetBookId) : 0,
            });
            addChunks(hits, 'search');
            if (hits.length === 0) {
              result = `No matching passages found for "${q}". Tip: Try broader keywords, check get_book_toc(book_id="${targetBookId}"), or use search_exact_text for specific names.`;
            } else {
              const topScore = hits[0]?.score ?? 0;
              const hint =
                topScore < 0.28
                  ? `\n\n[Low similarity (${topScore.toFixed(2)}): consider reformulating with alternate keywords or checking get_book_toc.]`
                  : `\n\n[Tip: To read surrounding scene context around a hit, call get_chunks_by_range(book_id="${targetBookId}", start_chunk_id=chunk_id-2, end_chunk_id=chunk_id+3).]`;
              result = hits.map(formatChunk).join('\n\n') + hint;
            }
            break;
          }
          case 'search_exact_text': {
            const targetBookId = resolveTargetBookId(args.book_id);
            const q = args.query || params.userQuery;
            if (!targetBookId) {
              if (args.book_id) {
                result = `Could not match book_id "${args.book_id}". Available books:\n${libraryBooks
                  .map((b) => `- "${b.title}" [book_id: ${b.id}]`)
                  .join('\n')}`;
                break;
              }
              // Search exact text across all books in Library Chat
              const allHits: RetrievedChunk[] = [];
              for (const b of libraryBooks) {
                const hits = searchExactText({
                  bookId: b.id,
                  queryText: q,
                  topK: Number(args.top_k || 3),
                  chapterName: args.chapter_name || '',
                  maxChunkId: spoilerFreeActive || args.spoiler_free ? resolveMaxChunkId(b.id) : 0,
                });
                allHits.push(...hits);
              }
              const topHits = allHits.sort((a, b) => b.score - a.score).slice(0, Number(args.top_k || 8));
              addChunks(topHits, 'exact');
              result =
                topHits.length > 0
                  ? topHits.map(formatChunk).join('\n\n')
                  : `No exact matches for "${q}". Tip: Try a shorter substring (e.g. just a surname) or use search_book_content / search_library for semantic matches.`;
              break;
            }
            const hits = searchExactText({
              bookId: targetBookId,
              queryText: q,
              topK: Number(args.top_k || 5),
              chapterName: args.chapter_name || '',
              maxChunkId: spoilerFreeActive || args.spoiler_free ? resolveMaxChunkId(targetBookId) : 0,
            });
            addChunks(hits, 'exact');
            result =
              hits.length > 0
                ? hits.map(formatChunk).join('\n\n') +
                  `\n\n[Tip: Use get_chunks_by_range(book_id="${targetBookId}", start_chunk_id=chunk_id-2, end_chunk_id=chunk_id+3) to expand a scene.]`
                : `No exact matches for "${q}". Tip: Try a shorter substring (e.g. surname only) or use search_book_content for semantic search.`;
            break;
          }
          case 'search_library': {
            const q = args.query || params.userQuery;
            const vec = await embedQuery(q);
            const resolvedBookIds = Array.isArray(args.book_ids)
              ? args.book_ids.map((id: string) => resolveTargetBookId(id)).filter((id): id is string => Boolean(id))
              : undefined;
            const maxChunkIdByBook: Record<string, number> = {};
            if (spoilerFreeActive || args.spoiler_free) {
              for (const b of libraryBooks) {
                const m = resolveMaxChunkId(b.id);
                if (m > 0) maxChunkIdByBook[b.id] = m;
              }
            }
            const libRes = searchLibrary({
              queryText: q,
              queryVector: vec,
              topK: Number(args.top_k || 10),
              bookIds: resolvedBookIds && resolvedBookIds.length > 0 ? resolvedBookIds : undefined,
              maxChunkIdByBook,
              includeAnnotations: args.include_annotations !== false,
              includeNotes: args.include_notes !== false,
            });
            addChunks(libRes.chunks, 'search');
            const sections: string[] = [];
            if (libRes.chunks.length > 0) {
              sections.push(
                'Book Passages:\n' +
                  libRes.chunks
                    .map(
                      (c) =>
                        `[${c.book_title} (${c.book_author}) | book_id: ${c.book_id} | Chunk ${c.chunk_id} | Chapter: ${c.chapter_name} | Score: ${c.score.toFixed(2)}]\n${c.text}`
                    )
                    .join('\n\n')
              );
            }
            if (libRes.annotations.length > 0) {
              sections.push(
                'Matching Highlights:\n' +
                  libRes.annotations
                    .map(
                      (a) =>
                        `- [${a.book_title}${a.chapter_title ? ` / ${a.chapter_title}` : ''}]: "${a.text}"${a.note ? ` (Note: ${a.note})` : ''}`
                    )
                    .join('\n')
              );
            }
            if (libRes.notes.length > 0) {
              sections.push(
                'Matching Notes:\n' +
                  libRes.notes.map((n) => `- [${n.book_title}] ${n.title}: ${n.content}`).join('\n')
              );
            }
            result =
              sections.length > 0
                ? sections.join('\n\n')
                : `No matches found across library for "${q}". Tip: Try broader keywords, synonyms, or search_exact_text for proper names.`;
            break;
          }
          case 'get_current_reading_passage': {
            const targetBookId = resolveTargetBookId(args.book_id);
            if (!targetBookId) {
              result = 'Please specify book_id when calling get_current_reading_passage in Library Chat.';
              break;
            }
            const targetProgress =
              targetBookId === params.bookId
                ? progress
                : (db.prepare(`SELECT * FROM reading_progress WHERE book_id = ?`).get(targetBookId) as any);
            const res = getPassageByProgress(
              targetBookId,
              targetProgress?.current_cfi || '',
              targetProgress?.progress_percent || 0,
              Number(args.window || 3)
            );
            addChunks(res.chunks, 'current');
            result =
              res.chunks.length > 0
                ? `Current reading position around Chunk ${res.matchedChunkId} (${targetProgress?.progress_percent || 0}%):\n\n` +
                  res.chunks.map(formatChunk).join('\n\n')
                : 'No reading position recorded yet.';
            break;
          }
          case 'get_user_annotations': {
            const targetBookId = resolveTargetBookId(args.book_id);
            let rows = targetBookId
              ? (db
                  .prepare(`SELECT * FROM annotations WHERE book_id = ? ORDER BY created_at DESC`)
                  .all(targetBookId) as any[])
              : (db.prepare(`SELECT * FROM annotations ORDER BY created_at DESC LIMIT 50`).all() as any[]);
            if (args.type) rows = rows.filter((r) => r.type === args.type);
            if (args.chapter_title) {
              const cf = String(args.chapter_title).toLowerCase();
              rows = rows.filter((r) => (r.chapter_title || '').toLowerCase().includes(cf));
            }
            result =
              rows.length > 0
                ? rows
                    .map(
                      (a) =>
                        `- (${a.type}/${a.color})${a.chapter_title ? ` [${a.chapter_title}]` : ''}: "${a.text}"${a.note ? ` | Note: ${a.note}` : ''}`
                    )
                    .join('\n')
                : 'No highlights or annotations found.';
            break;
          }
          case 'get_user_notes': {
            const targetBookId = resolveTargetBookId(args.book_id);
            const rows = targetBookId
              ? (db
                  .prepare(`SELECT title, content FROM notes WHERE book_id = ? ORDER BY updated_at DESC`)
                  .all(targetBookId) as { title: string; content: string }[])
              : (db
                  .prepare(`SELECT title, content FROM notes ORDER BY updated_at DESC LIMIT 50`)
                  .all() as { title: string; content: string }[]);
            result =
              rows.length > 0 ? rows.map((n) => `## ${n.title}\n${n.content}`).join('\n\n') : 'No standalone notes.';
            break;
          }
          case 'create_note': {
            const targetBookId = resolveTargetBookId(args.book_id);
            if (!targetBookId) {
              result = 'Please specify book_id when calling create_note in Library Chat.';
              break;
            }
            const id = crypto.randomUUID();
            db.prepare(`INSERT INTO notes (id, book_id, title, content) VALUES (?, ?, ?, ?)`).run(
              id,
              targetBookId,
              args.title || 'Reading Note',
              args.content || ''
            );
            result = `Saved note "${args.title || 'Reading Note'}".`;
            break;
          }
          case 'list_user_books': {
            const rows = db
              .prepare(`SELECT id, title, author, file_type FROM books WHERE id != '__library__' ORDER BY last_opened_at DESC`)
              .all() as any[];
            result = rows
              .map((b) => `- "${b.title}" by ${b.author || 'Unknown'} (${b.file_type}) [book_id: ${b.id}]`)
              .join('\n');
            break;
          }
        }
      } catch (err: any) {
        result = `Error running ${tc.function.name}: ${err?.message || String(err)}`;
      }

      if (
        [
          'get_book_toc',
          'get_chapter_summaries',
          'get_user_annotations',
          'get_user_notes',
          'create_note',
          'list_user_books',
        ].includes(tc.function.name) &&
        result
      ) {
        toolNotes.push(`[${tc.function.name}]:\n${result}`);
      }

      agentMessages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: result,
      });
    }
  }

  let fullResponse = '';
  let references: { id: string; score: number; metadata_json: string }[] = [];

  if (directNoToolReply) {
    fullResponse = directNoToolReply;
    params.onDelta(fullResponse);
  } else {
    // Build final grounded prompt with numbered citations [1], [2], ...
    // Select top MAX_CONTEXT_CHUNKS by normalized relevance + multi-hit confirmation, ordered chronologically per book.
    const docs = selectAndOrderContextChunks(Array.from(retrievedMap.values()), MAX_CONTEXT_CHUNKS);
    references = docs.map((d) => ({
      id: d.id,
      score: d.score,
      metadata_json: d.metadata_json,
    }));

    const contextParts: string[] = [];
    if (toolNotes.length > 0) {
      contextParts.push(`[TOOL RESULTS]:\n${toolNotes.join('\n\n')}`);
    }
    if (docs.length > 0) {
      contextParts.push(
        `[BOOK PASSAGES — cite inline with [1], [2], etc.]:\n` +
          docs
            .map((d, i) => {
              let bTitle = '';
              try {
                const meta = JSON.parse(d.metadata_json || '{}');
                bTitle = meta.book_title || (meta.book_id ? bookTitleById.get(meta.book_id) || '' : '');
              } catch {
                // ignore
              }
              const prefix = bTitle ? `${bTitle} — ` : '';
              return `[${i + 1}] (${prefix}${d.chapter_name}, Chunk ${d.chunk_id}): ${d.text}`;
            })
            .join('\n\n')
      );
    }
    const contextBlock = contextParts.length > 0 ? `\n\n${contextParts.join('\n\n')}` : '';

    const spoilerRule = spoilerFreeActive
      ? `\n- SPOILER-FREE MODE IS ON: Only discuss events, characters, and details that appear in the provided [BOOK PASSAGES] and [TOOL RESULTS] up to the user's current reading position. Do NOT reveal or hint at anything that happens later in the book.`
      : '';

    const finalSystemPrompt = isGlobalLibrary
      ? `You are Gnoril, a calm, concise reading companion for the user's local library.
Books in library:
${libraryBooks.map((b) => `- "${b.title}" by ${b.author || 'Unknown'} (${b.file_type})`).join('\n')}

RULES:
- Ground every factual claim strictly in the provided [BOOK PASSAGES] and [TOOL RESULTS]. NEVER invent roles, relationships, or plot details not supported by the retrieved text.
- Keep answers concise and conversational by default (1–3 short paragraphs or a few tight bullets). Do NOT write long multi-section essays or headings unless the user explicitly asks for an exhaustive breakdown.
- Cite passages inline using [1], [2], etc. matching the exact passage numbers (only cite passages that directly support the sentence).
- For casual greetings (like "hi" or "hello"), reply briefly and naturally.${spoilerRule}`
      : `You are Gnoril, a calm, concise reading companion. ${
          book ? `Book: "${book.title}" by ${book.author}. Reading progress: ${progress?.progress_percent || 0}%.` : ''
        }
Keep your answer concise and conversational by default (1–2 short paragraphs or a few tight bullets) — avoid multi-section essays or headings unless the user explicitly asks for a long breakdown. Ground every factual claim strictly in the provided [BOOK PASSAGES] and [TOOL RESULTS], never invent details, and cite sources inline using [1], [2], etc.${spoilerRule}`;

    const finalMessages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      {
        role: 'system',
        content: finalSystemPrompt,
      },
      ...historyRows.slice(-8).map((m) => ({
        role: (m.role === 'assistant' ? 'assistant' : 'user') as 'assistant' | 'user',
        content: m.content,
      })),
      {
        role: 'user',
        content: `${params.userQuery}${contextBlock}`,
      },
    ];

    if (params.signal?.aborted) return;
    const stream = await client.chat.completions.create(
      {
        model,
        messages: finalMessages,
        stream: true,
      },
      { signal: params.signal }
    );

    for await (const chunk of stream) {
      if (params.signal?.aborted) break;
      const delta = chunk.choices?.[0]?.delta?.content;
      if (delta) {
        fullResponse += delta;
        params.onDelta(delta);
      }
    }
  }

  if (params.signal?.aborted) return;

  if (references.length > 0) {
    params.onReferences(references);
  }

  // Persist assistant response
  if (params.sessionId && fullResponse) {
    const msgId = params.assistantMessageId || crypto.randomUUID();
    db.prepare(`INSERT INTO chat_messages (id, session_id, role, content, refs_json) VALUES (?, ?, 'assistant', ?, ?)`).run(
      msgId,
      params.sessionId,
      fullResponse,
      JSON.stringify(references)
    );
    db.prepare(`UPDATE chat_sessions SET updated_at = datetime('now') WHERE id = ?`).run(params.sessionId);

    // Auto-title first Q&A
    const hasPriorAssistant = historyRows.some((m) => m.role === 'assistant');
    if (!hasPriorAssistant) {
      try {
        const titleResp = await client.chat.completions.create({
          model,
          messages: [
            {
              role: 'user',
              content: `Generate a concise 3-5 word title (no quotes) for this Q&A:\nUser: ${params.userQuery}\nAssistant: ${fullResponse.slice(0, 200)}`,
            },
          ],
        });
        const title = (titleResp.choices?.[0]?.message?.content || '')
          .replace(/["']/g, '')
          .trim()
          .slice(0, 50);
        if (title) {
          db.prepare(`UPDATE chat_sessions SET title = ?, updated_at = datetime('now') WHERE id = ?`).run(
            title,
            params.sessionId
          );
        }
      } catch {
        // non-fatal
      }
    }
  }
}
