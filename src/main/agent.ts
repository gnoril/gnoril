import OpenAI from 'openai';
import crypto from 'crypto';
import { getDb } from './db';
import { embedQuery } from './embeddings';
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
const MAX_CONTEXT_CHUNKS = 20;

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
4. For cross-book questions (e.g. "where else in my library...", "compare with my other books"):
   - Call search_library(query) to search across all indexed books, highlights, and notes.
5. If a topic or entity does not appear after 2–3 searches, STOP calling tools and clearly state that it is not covered in the book.
6. Once you have gathered enough passages, STOP calling tools and answer concisely.`;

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
      const byTitle = libraryBooks.find(
        (b) => (b.title || '').toLowerCase() === lower || (b.title || '').toLowerCase().includes(lower)
      );
      if (byTitle) return byTitle.id;
      return isGlobalLibrary ? raw : params.bookId;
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
3. For casual greetings (like "hi" or "hello"), reply naturally and briefly without calling tools.
4. Once you have gathered thorough, directly verified passages from the text, STOP calling tools.`;
  }

  const agentMessages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: 'system', content: systemPrompt },
    ...historyRows.slice(-6).map((m) => ({
      role: (m.role === 'assistant' ? 'assistant' : 'user') as 'assistant' | 'user',
      content: m.content,
    })),
    { role: 'user', content: params.userQuery },
  ];

  const retrievedMap = new Map<string, RetrievedChunk>();
  const addChunks = (chunks: RetrievedChunk[]) => {
    for (const c of chunks) {
      if (!retrievedMap.has(c.id)) retrievedMap.set(c.id, c);
    }
  };
  const toolNotes: string[] = [];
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
      break;
    }

    agentMessages.push({
      role: 'assistant',
      content: msg.content || '',
      tool_calls: msg.tool_calls,
    });

    for (const tc of msg.tool_calls) {
      let args: Record<string, any> = {};
      try {
        args = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {
        args = {};
      }

      let result = 'Tool not found';
      if (args.spoiler_free) spoilerFreeActive = true;
      console.log(`[Agent] Turn ${turn + 1} tool:`, tc.function.name, JSON.stringify(args));
      try {
        switch (tc.function.name) {
          case 'get_book_toc': {
            const targetBookId = resolveTargetBookId(args.book_id);
            if (!targetBookId) {
              result = 'Please specify book_id when calling get_book_toc in Library Chat. Call list_user_books to see available book_ids.';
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
          case 'get_chapter_chunks': {
            const targetBookId = resolveTargetBookId(args.book_id);
            if (!targetBookId) {
              result = 'Please specify book_id when calling get_chapter_chunks in Library Chat.';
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
              addChunks(visibleChunks);
              result =
                `Chapter "${res.matchedChapter}" (chunks ${res.startChunkId}–${res.endChunkId}, total ${res.totalChunks}):\n\n` +
                visibleChunks.map(formatChunk).join('\n\n');
            }
            break;
          }
          case 'get_chunks_by_range': {
            const targetBookId = resolveTargetBookId(args.book_id);
            if (!targetBookId) {
              result = 'Please specify book_id when calling get_chunks_by_range in Library Chat.';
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
            addChunks(res.chunks);
            result =
              res.chunks.length > 0
                ? `Chunks ${start}–${end} (of ${res.totalBookChunks}):\n\n` + res.chunks.map(formatChunk).join('\n\n')
                : `No chunks found in range ${start}–${end}.`;
            break;
          }
          case 'search_book_content': {
            const targetBookId = resolveTargetBookId(args.book_id);
            if (!targetBookId) {
              // Automatically fall back to cross-book search_library when no book_id specified in Library Chat
              const q = args.query || params.userQuery;
              const vec = await embedQuery(q);
              const libRes = searchLibrary({
                queryText: q,
                queryVector: vec,
                topK: Number(args.top_k || 8),
              });
              addChunks(libRes.chunks);
              result =
                libRes.chunks.length > 0
                  ? libRes.chunks
                      .map(
                        (c) =>
                          `[${c.book_title} (${c.book_author}) | Chunk ${c.chunk_id} | Chapter: ${c.chapter_name} | Score: ${c.score.toFixed(2)}]\n${c.text}`
                      )
                      .join('\n\n')
                  : 'No matching passages found.';
              break;
            }
            const q = args.query || params.userQuery;
            const vec = await embedQuery(q);
            const hits = hybridSearch({
              bookId: targetBookId,
              queryVector: vec,
              queryText: q,
              topK: Number(args.top_k || 5),
              chapterName: args.chapter_name || '',
              maxChunkId: spoilerFreeActive || args.spoiler_free ? resolveMaxChunkId(targetBookId) : 0,
            });
            addChunks(hits);
            result = hits.length > 0 ? hits.map(formatChunk).join('\n\n') : 'No matching passages found.';
            break;
          }
          case 'search_exact_text': {
            const targetBookId = resolveTargetBookId(args.book_id);
            const q = args.query || params.userQuery;
            if (!targetBookId) {
              // Search exact text across all books in Library Chat
              const allHits: RetrievedChunk[] = [];
              for (const b of libraryBooks) {
                const hits = searchExactText({
                  bookId: b.id,
                  queryText: q,
                  topK: Number(args.top_k || 3),
                  chapterName: args.chapter_name || '',
                });
                allHits.push(...hits);
              }
              const topHits = allHits.sort((a, b) => b.score - a.score).slice(0, Number(args.top_k || 8));
              addChunks(topHits);
              result = topHits.length > 0 ? topHits.map(formatChunk).join('\n\n') : `No exact matches for "${q}".`;
              break;
            }
            const hits = searchExactText({
              bookId: targetBookId,
              queryText: q,
              topK: Number(args.top_k || 5),
              chapterName: args.chapter_name || '',
              maxChunkId: spoilerFreeActive || args.spoiler_free ? resolveMaxChunkId(targetBookId) : 0,
            });
            addChunks(hits);
            result = hits.length > 0 ? hits.map(formatChunk).join('\n\n') : `No exact matches for "${q}".`;
            break;
          }
          case 'search_library': {
            const q = args.query || params.userQuery;
            const vec = await embedQuery(q);
            const libRes = searchLibrary({
              queryText: q,
              queryVector: vec,
              topK: Number(args.top_k || 10),
              bookIds: Array.isArray(args.book_ids)
                ? args.book_ids.map((id: string) => resolveTargetBookId(id) || id)
                : undefined,
              includeAnnotations: args.include_annotations !== false,
              includeNotes: args.include_notes !== false,
            });
            addChunks(libRes.chunks);
            const sections: string[] = [];
            if (libRes.chunks.length > 0) {
              sections.push(
                'Book Passages:\n' +
                  libRes.chunks
                    .map(
                      (c) =>
                        `[${c.book_title} (${c.book_author}) | Chunk ${c.chunk_id} | Chapter: ${c.chapter_name} | Score: ${c.score.toFixed(2)}]\n${c.text}`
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
            result = sections.length > 0 ? sections.join('\n\n') : `No matches found across library for "${q}".`;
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
            addChunks(res.chunks);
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
        ['get_book_toc', 'get_user_annotations', 'get_user_notes', 'create_note', 'list_user_books'].includes(
          tc.function.name
        ) &&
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

  // Build final grounded prompt with numbered citations [1], [2], ...
  // Cap to top MAX_CONTEXT_CHUNKS by score to avoid context bloat and citation index drift.
  const allDocs = Array.from(retrievedMap.values());
  const docs =
    allDocs.length > MAX_CONTEXT_CHUNKS
      ? allDocs.sort((a, b) => b.score - a.score).slice(0, MAX_CONTEXT_CHUNKS)
      : allDocs;
  const references = docs.map((d) => ({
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
    ? `\n- SPOILER-FREE MODE IS ON: Only discuss events, characters, and details that appear in the provided [BOOK PASSAGES] up to the user's current reading position. Do NOT reveal or hint at anything that happens later in the book.`
    : '';

  const finalSystemPrompt = isGlobalLibrary
    ? `You are Gnoril, an insightful, thorough reading research companion for the user's local library.
Books in library:
${libraryBooks.map((b) => `- "${b.title}" by ${b.author || 'Unknown'} (${b.file_type})`).join('\n')}

RULES:
- Ground every factual claim strictly in the provided [BOOK PASSAGES] and [TOOL RESULTS]. NEVER invent roles, relationships, or plot details not supported by the retrieved text.
- When the user asks about a chapter, event, or character, give a thorough, well-structured, detailed account covering all key beats supported by the passages.
- Cite passages inline using [1], [2], etc. matching the exact passage numbers (only cite passages that directly support the sentence).
- For casual greetings (like "hi" or "hello"), reply briefly and naturally.${spoilerRule}`
    : `You are Gnoril, a calm, insightful reading companion. ${
        book ? `Book: "${book.title}" by ${book.author}. Reading progress: ${progress?.progress_percent || 0}%.` : ''
      }
Answer the user's question thoroughly and grounded strictly in the provided [BOOK PASSAGES] and [TOOL RESULTS]. Never invent details not supported by the text. Cite sources inline using [1], [2], etc. matching the passage numbers.${spoilerRule}`;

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

  let fullResponse = '';
  for await (const chunk of stream) {
    if (params.signal?.aborted) break;
    const delta = chunk.choices?.[0]?.delta?.content;
    if (delta) {
      fullResponse += delta;
      params.onDelta(delta);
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
