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

const SYSTEM_PROMPT = `You are a smart reading assistant helping a user understand and explore a book they are reading.

You have access to tools for navigating the book, reading chapters progressively by chunk index, searching semantically or by exact text, checking the user's current reading position, and reading/saving the user's highlights and notes.

STRATEGY:
1. For chapter-level requests (e.g. "summarize Introduction", "what happens in Chapter 3"):
   - Call get_book_toc if unsure of the exact chapter name or size.
   - Call get_chapter_chunks(chapter_name, offset=0, limit=8) to start reading.
   - Pull additional chunks via offset or get_chunks_by_range if needed.
2. For specific questions about events, themes, or characters:
   - Use search_book_content(query) (optionally scoped by chapter_name or spoiler_free=true).
   - For exact names or quotes, use search_exact_text(query).
   - Expand surrounding context with get_chunks_by_range(start_chunk_id, end_chunk_id).
3. For "what am I reading right now?" / "explain this passage":
   - Call get_current_reading_passage(window=3).
4. For cross-book questions (e.g. "where else in my library...", "compare with my other books"):
   - Call search_library(query) to search across all indexed books, highlights, and notes.
5. Once you have gathered enough passages, STOP calling tools and answer concisely.`;

const OPENAI_TOOLS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'search_book_content',
      description: 'Semantic + keyword search across the book text. Returns chunks with chunk_id and chapter_name.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query' },
          chapter_name: { type: ['string', 'null'], description: 'Optional chapter title filter' },
          spoiler_free: { type: 'boolean', description: 'Only search up to current reading position' },
          top_k: { type: 'integer', description: 'Number of chunks (default 5, max 12)' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_exact_text',
      description: 'Exact substring search for character names, quotes, or specific phrases.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Exact phrase or name' },
          chapter_name: { type: ['string', 'null'], description: 'Optional chapter filter' },
          spoiler_free: { type: 'boolean', description: 'Only search up to current reading position' },
          top_k: { type: 'integer', description: 'Max hits (default 5)' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_book_toc',
      description: 'Get the Table of Contents with each chapter chunk range and count.',
      parameters: { type: 'object', properties: {}, required: [] },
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
          offset: { type: 'integer', description: '0-based offset within chapter (default 0)' },
          limit: { type: 'integer', description: 'Chunks to fetch (default 8, max 20)' },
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
          window: { type: 'integer', description: 'Chunks before/after (default 3, max 8)' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_user_annotations',
      description: 'Get user highlights and inline notes for the current book.',
      parameters: {
        type: 'object',
        properties: {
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
      description: 'Get user standalone notes for this book.',
      parameters: { type: 'object', properties: {}, required: [] },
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
        },
        required: ['title', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_user_books',
      description: 'List all books in the local library.',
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
            type: 'array',
            items: { type: 'string' },
            description: 'Optional list of book_ids to restrict search to',
          },
          top_k: { type: 'integer', description: 'Max book chunks to return (default 10, max 30)' },
          include_annotations: { type: 'boolean', description: 'Include matching highlights (default true)' },
          include_notes: { type: 'boolean', description: 'Include matching notes (default true)' },
        },
        required: ['query'],
      },
    },
  },
];

function getLLMConfig(): { baseUrl: string; apiKey: string; model: string } {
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
  return {
    baseUrl: (llm.baseUrl || llm.base_url || 'https://api.groq.com/openai/v1').trim(),
    apiKey: (llm.apiKey || llm.api_key || '').trim(),
    model: (llm.model || 'openai/gpt-oss-120b').trim(),
  };
}

function formatChunk(c: RetrievedChunk): string {
  return `[Chunk ${c.chunk_id} | Chapter: ${c.chapter_name} | Score: ${c.score.toFixed(2)}]\n${c.text}`;
}

export async function streamChatAgent(params: {
  sessionId: string;
  bookId: string;
  userQuery: string;
  /** Client-generated ids so the renderer and DB agree on message identity (prevents duplicates on refetch). */
  userMessageId?: string;
  userMessageText?: string;
  userRefsJson?: string;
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
  let systemPrompt = SYSTEM_PROMPT;
  if (isGlobalLibrary) {
    const libraryBooks = db
      .prepare(`SELECT title, author, file_type FROM books WHERE id != '__library__' ORDER BY last_opened_at DESC`)
      .all() as { title: string; author: string; file_type: string }[];
    const booksSummary =
      libraryBooks.length > 0
        ? libraryBooks.map((b) => `- ${b.title} by ${b.author || 'Unknown'} (${b.file_type})`).join('\n')
        : '(No books in library yet.)';
    systemPrompt = `You are a smart reading assistant helping the user explore their entire local book library (Library Chat).
You are NOT currently inside a single book.
Books currently in the user's library:
${booksSummary}

- Use search_library(query) to search across all indexed books, highlights, and notes to answer questions with facts and citations.
- Use list_user_books() if you need to re-check the library list.
- For casual greetings (like "hi" or "hello"), reply naturally and briefly without saying no passages were found.
- Keep answers concise, accurate, and grounded in the retrieved passages.`;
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

  const resolveMaxChunkId = (): number => {
    if (!progress) return 0;
    const res = getPassageByProgress(params.bookId, progress.current_cfi || '', progress.progress_percent || 0, 0);
    return res.matchedChunkId;
  };

  // Multi-turn tool-calling loop (up to MAX_TOOL_TURNS)
  for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
    const resp = await client.chat.completions.create({
      model,
      messages: agentMessages,
      tools: OPENAI_TOOLS,
      tool_choice: 'auto',
    });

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
      try {
        switch (tc.function.name) {
          case 'get_book_toc': {
            const toc = getEnrichedTOC(params.bookId);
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
            const res = getChapterChunks(
              params.bookId,
              args.chapter_name || '',
              Number(args.offset || 0),
              Number(args.limit || 8)
            );
            if (!res.matchedChapter || res.chunks.length === 0) {
              result = `No chunks matched chapter "${args.chapter_name}". Call get_book_toc to see exact titles.`;
            } else {
              addChunks(res.chunks);
              result =
                `Chapter "${res.matchedChapter}" (chunks ${res.startChunkId}–${res.endChunkId}, total ${res.totalChunks}):\n\n` +
                res.chunks.map(formatChunk).join('\n\n');
            }
            break;
          }
          case 'get_chunks_by_range': {
            const start = Number(args.start_chunk_id || 0);
            const end = Number(args.end_chunk_id ?? start);
            const res = getChunksByRange(params.bookId, start, end);
            addChunks(res.chunks);
            result =
              res.chunks.length > 0
                ? `Chunks ${start}–${end} (of ${res.totalBookChunks}):\n\n` + res.chunks.map(formatChunk).join('\n\n')
                : `No chunks found in range ${start}–${end}.`;
            break;
          }
          case 'search_book_content': {
            const q = args.query || params.userQuery;
            const vec = await embedQuery(q);
            const hits = hybridSearch({
              bookId: params.bookId,
              queryVector: vec,
              queryText: q,
              topK: Number(args.top_k || 5),
              chapterName: args.chapter_name || '',
              maxChunkId: args.spoiler_free ? resolveMaxChunkId() : 0,
            });
            addChunks(hits);
            result = hits.length > 0 ? hits.map(formatChunk).join('\n\n') : 'No matching passages found.';
            break;
          }
          case 'search_exact_text': {
            const q = args.query || params.userQuery;
            const hits = searchExactText({
              bookId: params.bookId,
              queryText: q,
              topK: Number(args.top_k || 5),
              chapterName: args.chapter_name || '',
              maxChunkId: args.spoiler_free ? resolveMaxChunkId() : 0,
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
              bookIds: Array.isArray(args.book_ids) ? args.book_ids : undefined,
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
            const res = getPassageByProgress(
              params.bookId,
              progress?.current_cfi || '',
              progress?.progress_percent || 0,
              Number(args.window || 3)
            );
            addChunks(res.chunks);
            result =
              res.chunks.length > 0
                ? `Current reading position around Chunk ${res.matchedChunkId} (${progress?.progress_percent || 0}%):\n\n` +
                  res.chunks.map(formatChunk).join('\n\n')
                : 'No reading position recorded yet.';
            break;
          }
          case 'get_user_annotations': {
            let rows = db
              .prepare(`SELECT * FROM annotations WHERE book_id = ? ORDER BY created_at DESC`)
              .all(params.bookId) as any[];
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
            const rows = db
              .prepare(`SELECT title, content FROM notes WHERE book_id = ? ORDER BY updated_at DESC`)
              .all(params.bookId) as { title: string; content: string }[];
            result =
              rows.length > 0 ? rows.map((n) => `## ${n.title}\n${n.content}`).join('\n\n') : 'No standalone notes.';
            break;
          }
          case 'create_note': {
            const id = crypto.randomUUID();
            db.prepare(`INSERT INTO notes (id, book_id, title, content) VALUES (?, ?, ?, ?)`).run(
              id,
              params.bookId,
              args.title || 'Reading Note',
              args.content || ''
            );
            result = `Saved note "${args.title || 'Reading Note'}".`;
            break;
          }
          case 'list_user_books': {
            const rows = db.prepare(`SELECT id, title, author, file_type FROM books WHERE id != '__library__' ORDER BY last_opened_at DESC`).all() as any[];
            result = rows
              .map((b) => `- ${b.title} by ${b.author} (${b.file_type})`)
              .join('\n');
            break;
          }
        }
      } catch (err: any) {
        result = `Error running ${tc.function.name}: ${err?.message || String(err)}`;
      }

      agentMessages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: result,
      });
    }
  }

  // Build final grounded prompt with numbered citations [1], [2], ...
  const docs = Array.from(retrievedMap.values());
  const references = docs.map((d) => ({
    id: d.id,
    score: d.score,
    metadata_json: d.metadata_json,
  }));

  const contextBlock =
    docs.length > 0
      ? `\n\n[BOOK PASSAGES — cite inline with [1], [2], etc.]:\n` +
        docs.map((d, i) => `[${i + 1}] (${d.chapter_name}, Chunk ${d.chunk_id}): ${d.text}`).join('\n\n')
      : '';

  const finalSystemPrompt = isGlobalLibrary
    ? systemPrompt
    : `You are Gnoril, a calm, insightful reading companion. ${
        book ? `Book: "${book.title}" by ${book.author}. Reading progress: ${progress?.progress_percent || 0}%.` : ''
      }
Answer the user's question grounded strictly in the provided book passages when available. Cite sources inline using [1], [2], etc. matching the passage numbers.`;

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

  const stream = await client.chat.completions.create({
    model,
    messages: finalMessages,
    stream: true,
  });

  let fullResponse = '';
  for await (const chunk of stream) {
    const delta = chunk.choices?.[0]?.delta?.content;
    if (delta) {
      fullResponse += delta;
      params.onDelta(delta);
    }
  }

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
