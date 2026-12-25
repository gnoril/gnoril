import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { getDb, getUploadsDir } from './db';
import { embedQuery } from './embeddings';
import { extractBookMetadata, processBookJob } from './ingestion';
import {
  hybridSearch,
  searchExactText,
  searchLibrary,
  getChapterChunks,
  getChunksByRange,
  getPassageByProgress,
  getEnrichedTOC,
} from './search';

export const DEFAULT_MCP_PORT = 43115;

export interface McpConfig {
  enabled: boolean;
  port: number;
}

export interface McpStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  endpoint: string;
  error: string | null;
}

let httpServer: http.Server | null = null;
let activePort: number = DEFAULT_MCP_PORT;
let lastError: string | null = null;

export function getMcpConfig(): McpConfig {
  const db = getDb();
  const row = db
    .prepare(`SELECT reader_config_json FROM user_settings WHERE user_id = 'local-user'`)
    .get() as { reader_config_json?: string } | undefined;

  if (row?.reader_config_json) {
    try {
      const parsed = JSON.parse(row.reader_config_json);
      if (parsed?.mcp) {
        const port = Number(parsed.mcp.port) || DEFAULT_MCP_PORT;
        return {
          enabled: Boolean(parsed.mcp.enabled),
          port: port >= 1024 && port <= 65535 ? port : DEFAULT_MCP_PORT,
        };
      }
    } catch {
      // ignore malformed JSON
    }
  }
  return { enabled: false, port: DEFAULT_MCP_PORT };
}

export function saveMcpConfig(update: Partial<McpConfig>): McpConfig {
  const db = getDb();
  const current = getMcpConfig();
  const nextPort = update.port !== undefined ? Number(update.port) : current.port;
  const next: McpConfig = {
    enabled: update.enabled !== undefined ? Boolean(update.enabled) : current.enabled,
    port: nextPort >= 1024 && nextPort <= 65535 ? nextPort : DEFAULT_MCP_PORT,
  };

  const row = db
    .prepare(`SELECT reader_config_json, version FROM user_settings WHERE user_id = 'local-user'`)
    .get() as { reader_config_json?: string; version?: number } | undefined;

  let configObj: Record<string, any> = {};
  if (row?.reader_config_json) {
    try {
      configObj = JSON.parse(row.reader_config_json) || {};
    } catch {
      configObj = {};
    }
  }
  configObj.mcp = next;

  db.prepare(
    `UPDATE user_settings SET reader_config_json = ?, version = ?, updated_at = datetime('now') WHERE user_id = 'local-user'`
  ).run(JSON.stringify(configObj), (row?.version || 1) + 1);

  return next;
}

export function getMcpStatus(): McpStatus {
  const cfg = getMcpConfig();
  const running = Boolean(httpServer && httpServer.listening);
  const port = running ? activePort : cfg.port;
  return {
    enabled: cfg.enabled,
    running,
    port,
    endpoint: `http://127.0.0.1:${port}/mcp`,
    error: lastError,
  };
}

function resolveMaxChunkId(bookId: string): number {
  const db = getDb();
  const progress = db.prepare(`SELECT current_cfi, progress_percent FROM reading_progress WHERE book_id = ?`).get(bookId) as
    | { current_cfi?: string; progress_percent?: number }
    | undefined;
  if (!progress) return 0;
  const res = getPassageByProgress(bookId, progress.current_cfi || '', progress.progress_percent || 0, 0);
  return res.matchedChunkId;
}

function createGnorilMcpServer(): McpServer {
  const server = new McpServer({
    name: 'gnoril',
    version: '0.2.0',
  });

  // 1. list_books
  server.tool(
    'list_books',
    'List all EPUB and PDF books in the user local Gnoril library with reading progress.',
    {},
    async () => {
      const db = getDb();
      const rows = db
        .prepare(
          `SELECT b.id, b.title, b.author, b.file_type, b.last_opened_at,
                  COALESCE(p.progress_percent, 0) as progress_percent
           FROM books b
           LEFT JOIN reading_progress p ON p.book_id = b.id
           ORDER BY b.last_opened_at DESC`
        )
        .all();
      return {
        content: [{ type: 'text', text: JSON.stringify({ books: rows }, null, 2) }],
      };
    }
  );

  // 2. search_library
  server.tool(
    'search_library',
    'Cross-book hybrid semantic + keyword search across all indexed books, highlights, and notes in Gnoril.',
    {
      query: z.string().min(1).describe('Search query across the entire library'),
      book_ids: z.array(z.string()).optional().describe('Optional list of book IDs to filter by'),
      top_k: z.number().int().min(1).max(30).optional().describe('Max book chunks to return (default 10)'),
      include_annotations: z.boolean().optional().describe('Include matching highlights (default true)'),
      include_notes: z.boolean().optional().describe('Include matching notes (default true)'),
    },
    async ({ query, book_ids, top_k, include_annotations, include_notes }) => {
      const vec = await embedQuery(query);
      const res = searchLibrary({
        queryText: query,
        queryVector: vec,
        topK: top_k ?? 10,
        bookIds: book_ids,
        includeAnnotations: include_annotations !== false,
        includeNotes: include_notes !== false,
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
      };
    }
  );

  // 3. search_book
  server.tool(
    'search_book',
    'Hybrid semantic + BM25 keyword search within a specific book.',
    {
      book_id: z.string().min(1).describe('Book ID from list_books'),
      query: z.string().min(1).describe('Search query'),
      chapter_name: z.string().optional().describe('Optional chapter title filter'),
      spoiler_free: z.boolean().optional().describe('Restrict search to chunks up to current reading progress'),
      top_k: z.number().int().min(1).max(12).optional().describe('Number of chunks (default 5, max 12)'),
    },
    async ({ book_id, query, chapter_name, spoiler_free, top_k }) => {
      const vec = await embedQuery(query);
      const hits = hybridSearch({
        bookId: book_id,
        queryVector: vec,
        queryText: query,
        topK: top_k ?? 5,
        chapterName: chapter_name,
        maxChunkId: spoiler_free ? resolveMaxChunkId(book_id) : 0,
      });
      return {
        content: [{ type: 'text', text: JSON.stringify({ book_id, hits }, null, 2) }],
      };
    }
  );

  // 4. search_exact_text
  server.tool(
    'search_exact_text',
    'Exact case-insensitive phrase, name, or quote search within a specific book.',
    {
      book_id: z.string().min(1).describe('Book ID'),
      query: z.string().min(1).describe('Exact phrase or name to match'),
      chapter_name: z.string().optional().describe('Optional chapter title filter'),
      spoiler_free: z.boolean().optional().describe('Restrict search to chunks up to current reading progress'),
      top_k: z.number().int().min(1).max(12).optional().describe('Max hits (default 5)'),
    },
    async ({ book_id, query, chapter_name, spoiler_free, top_k }) => {
      const hits = searchExactText({
        bookId: book_id,
        queryText: query,
        topK: top_k ?? 5,
        chapterName: chapter_name,
        maxChunkId: spoiler_free ? resolveMaxChunkId(book_id) : 0,
      });
      return {
        content: [{ type: 'text', text: JSON.stringify({ book_id, hits }, null, 2) }],
      };
    }
  );

  // 5. get_book_toc
  server.tool(
    'get_book_toc',
    'Get the enriched Table of Contents for a book including chunk_start, chunk_end, and chunk_count per chapter.',
    {
      book_id: z.string().min(1).describe('Book ID'),
    },
    async ({ book_id }) => {
      const toc = getEnrichedTOC(book_id);
      return {
        content: [{ type: 'text', text: JSON.stringify({ book_id, toc }, null, 2) }],
      };
    }
  );

  // 6. get_chapter_chunks
  server.tool(
    'get_chapter_chunks',
    'Fetch sequential text chunks belonging to a chapter (paginated).',
    {
      book_id: z.string().min(1).describe('Book ID'),
      chapter_name: z.string().min(1).describe('Chapter title (exact or partial)'),
      offset: z.number().int().min(0).optional().describe('0-based chunk offset within chapter (default 0)'),
      limit: z.number().int().min(1).max(20).optional().describe('Number of chunks (default 8, max 20)'),
    },
    async ({ book_id, chapter_name, offset, limit }) => {
      const res = getChapterChunks(book_id, chapter_name, offset ?? 0, limit ?? 8);
      return {
        content: [{ type: 'text', text: JSON.stringify({ book_id, ...res }, null, 2) }],
      };
    }
  );

  // 7. get_chunks_by_range
  server.tool(
    'get_chunks_by_range',
    'Fetch contiguous chunks by chunk_id range [start_chunk_id, end_chunk_id] (max 20 per call).',
    {
      book_id: z.string().min(1).describe('Book ID'),
      start_chunk_id: z.number().int().min(0).describe('Starting chunk_id'),
      end_chunk_id: z.number().int().min(0).describe('Ending chunk_id (inclusive)'),
    },
    async ({ book_id, start_chunk_id, end_chunk_id }) => {
      const res = getChunksByRange(book_id, start_chunk_id, end_chunk_id);
      return {
        content: [{ type: 'text', text: JSON.stringify({ book_id, ...res }, null, 2) }],
      };
    }
  );

  // 8. get_current_reading_passage
  server.tool(
    'get_current_reading_passage',
    'Fetch the passage around the user current reading position in a book.',
    {
      book_id: z.string().min(1).describe('Book ID'),
      window: z.number().int().min(0).max(8).optional().describe('Chunks before/after current chunk (default 3)'),
    },
    async ({ book_id, window }) => {
      const db = getDb();
      const progress = db.prepare(`SELECT * FROM reading_progress WHERE book_id = ?`).get(book_id) as any;
      const res = getPassageByProgress(
        book_id,
        progress?.current_cfi || '',
        progress?.progress_percent || 0,
        window ?? 3
      );
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                book_id,
                progress_percent: progress?.progress_percent || 0,
                matched_chunk_id: res.matchedChunkId,
                chunks: res.chunks,
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  // 9. get_highlights
  server.tool(
    'get_highlights',
    'List user highlights and inline annotations for a specific book or across the entire library.',
    {
      book_id: z.string().optional().describe('Optional book ID (omit for all books)'),
      type: z.string().optional().describe('Optional annotation type filter (e.g. highlight, note)'),
      chapter_title: z.string().optional().describe('Optional chapter title substring filter'),
    },
    async ({ book_id, type, chapter_title }) => {
      const db = getDb();
      let rows = (
        book_id
          ? db
              .prepare(
                `SELECT a.*, b.title as book_title, b.author as book_author
                 FROM annotations a LEFT JOIN books b ON b.id = a.book_id
                 WHERE a.book_id = ? ORDER BY a.created_at DESC`
              )
              .all(book_id)
          : db
              .prepare(
                `SELECT a.*, b.title as book_title, b.author as book_author
                 FROM annotations a LEFT JOIN books b ON b.id = a.book_id
                 ORDER BY a.created_at DESC`
              )
              .all()
      ) as any[];

      if (type) rows = rows.filter((r) => r.type === type);
      if (chapter_title) {
        const cf = chapter_title.toLowerCase();
        rows = rows.filter((r) => (r.chapter_title || '').toLowerCase().includes(cf));
      }
      return {
        content: [{ type: 'text', text: JSON.stringify({ highlights: rows }, null, 2) }],
      };
    }
  );

  // 10. get_notes
  server.tool(
    'get_notes',
    'List standalone user notes for a specific book or across the entire library.',
    {
      book_id: z.string().optional().describe('Optional book ID (omit for all books)'),
    },
    async ({ book_id }) => {
      const db = getDb();
      const rows = book_id
        ? db
            .prepare(
              `SELECT n.*, b.title as book_title, b.author as book_author
               FROM notes n LEFT JOIN books b ON b.id = n.book_id
               WHERE n.book_id = ? ORDER BY n.updated_at DESC`
            )
            .all(book_id)
        : db
            .prepare(
              `SELECT n.*, b.title as book_title, b.author as book_author
               FROM notes n LEFT JOIN books b ON b.id = n.book_id
               ORDER BY n.updated_at DESC`
            )
            .all();
      return {
        content: [{ type: 'text', text: JSON.stringify({ notes: rows }, null, 2) }],
      };
    }
  );

  // 11. create_note
  server.tool(
    'create_note',
    'Save a standalone note linked to a book in the user local Gnoril library.',
    {
      book_id: z.string().min(1).describe('Book ID'),
      title: z.string().min(1).describe('Note title'),
      content: z.string().min(1).describe('Markdown or plain-text note body'),
    },
    async ({ book_id, title, content }) => {
      const db = getDb();
      const id = crypto.randomUUID();
      db.prepare(`INSERT INTO notes (id, book_id, title, content) VALUES (?, ?, ?, ?)`).run(
        id,
        book_id,
        title,
        content
      );
      const created = db.prepare(`SELECT * FROM notes WHERE id = ?`).get(id);
      return {
        content: [{ type: 'text', text: JSON.stringify({ created }, null, 2) }],
      };
    }
  );

  // 12. import_book_from_path
  server.tool(
    'import_book_from_path',
    'Import a local EPUB or PDF file into the Gnoril library and start indexing it.',
    {
      file_path: z.string().min(1).describe('Absolute path to a local .epub or .pdf file'),
      title: z.string().optional().describe('Optional title override'),
      author: z.string().optional().describe('Optional author override'),
    },
    async ({ file_path, title, author }) => {
      if (!fs.existsSync(file_path)) {
        return {
          isError: true,
          content: [{ type: 'text', text: `File not found: ${file_path}` }],
        };
      }
      const ext = path.extname(file_path).toLowerCase();
      if (ext !== '.pdf' && ext !== '.epub') {
        return {
          isError: true,
          content: [{ type: 'text', text: `Unsupported file format "${ext}". Only .pdf and .epub are supported.` }],
        };
      }

      const fileType = ext === '.pdf' ? 'pdf' : 'epub';
      const safeName = `${Date.now()}_${path.basename(file_path).replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const destPath = path.join(getUploadsDir(), safeName);
      fs.copyFileSync(file_path, destPath);

      const meta = await extractBookMetadata(destPath, fileType);
      const db = getDb();
      const bookId = crypto.randomUUID();
      const finalTitle = title?.trim() || meta.title || path.basename(file_path, ext);
      const finalAuthor = author?.trim() || meta.author || 'Unknown Author';

      db.prepare(
        `INSERT INTO books (id, title, author, file_type, file_url, cover_image_url) VALUES (?, ?, ?, ?, ?, ?)`
      ).run(bookId, finalTitle, finalAuthor, fileType, destPath, meta.coverUrl || '');

      const jobId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO processing_jobs (id, book_id, status, current_stage, progress_percent, progress_message)
         VALUES (?, ?, 'pending', 'queued', 0, 'Queued via MCP...')`
      ).run(jobId, bookId);

      // Fire-and-forget indexing in background
      processBookJob(jobId).catch((err) => {
        console.error('[MCP] processBookJob failed:', err);
      });

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              { book_id: bookId, job_id: jobId, title: finalTitle, author: finalAuthor, file_type: fileType, status: 'queued' },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  // 13. import_book_from_url
  server.tool(
    'import_book_from_url',
    'Download a remote EPUB or PDF from a URL into the Gnoril library and start indexing it.',
    {
      url: z.string().url().describe('Direct HTTP/HTTPS URL to a .pdf or .epub file'),
      title: z.string().optional().describe('Optional title override'),
      author: z.string().optional().describe('Optional author override'),
    },
    async ({ url, title, author }) => {
      const resp = await fetch(url);
      if (!resp.ok) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Failed to download URL (${resp.status} ${resp.statusText})` }],
        };
      }

      const buf = Buffer.from(await resp.arrayBuffer());
      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      const urlPath = new URL(url).pathname;
      const isPdf =
        contentType.includes('pdf') ||
        urlPath.toLowerCase().endsWith('.pdf') ||
        buf.subarray(0, 4).toString('latin1') === '%PDF';
      const fileType = isPdf ? 'pdf' : 'epub';
      const baseName = path.basename(urlPath).replace(/[^a-zA-Z0-9._-]/g, '_') || `imported.${fileType}`;
      const fileName = baseName.toLowerCase().endsWith(`.${fileType}`) ? baseName : `${baseName}.${fileType}`;
      const destPath = path.join(getUploadsDir(), `${Date.now()}_${fileName}`);
      fs.writeFileSync(destPath, buf);

      const meta = await extractBookMetadata(destPath, fileType);
      const db = getDb();
      const bookId = crypto.randomUUID();
      const finalTitle = title?.trim() || meta.title || path.basename(fileName, `.${fileType}`);
      const finalAuthor = author?.trim() || meta.author || 'Unknown Author';

      db.prepare(
        `INSERT INTO books (id, title, author, file_type, file_url, cover_image_url) VALUES (?, ?, ?, ?, ?, ?)`
      ).run(bookId, finalTitle, finalAuthor, fileType, destPath, meta.coverUrl || '');

      const jobId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO processing_jobs (id, book_id, status, current_stage, progress_percent, progress_message)
         VALUES (?, ?, 'pending', 'queued', 0, 'Queued via MCP...')`
      ).run(jobId, bookId);

      processBookJob(jobId).catch((err) => {
        console.error('[MCP] processBookJob failed:', err);
      });

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              { book_id: bookId, job_id: jobId, title: finalTitle, author: finalAuthor, file_type: fileType, status: 'queued' },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  // Reading Status & Stats
  server.tool(
    'get_book_stats',
    'Get reading progress, word counts, personalized WPM, estimated time left, and last-read snippet for a book.',
    { book_id: z.string().describe('ID of the book') },
    async ({ book_id }) => {
      const db = getDb();
      const prog = db
        .prepare(`SELECT current_cfi, progress_percent FROM reading_progress WHERE book_id = ?`)
        .get(book_id) as { current_cfi?: string; progress_percent?: number } | undefined;
      const progressPercent = Math.max(0, Math.min(100, Number(prog?.progress_percent || 0)));
      const currentCfi = String(prog?.current_cfi || '');

      const chunkRows = db
        .prepare(`SELECT text FROM chunks WHERE book_id = ? ORDER BY chunk_id ASC`)
        .all(book_id) as { text: string }[];
      let totalWords = 0;
      for (const row of chunkRows) {
        const trimmed = (row.text || '').trim();
        if (trimmed) totalWords += trimmed.split(/\s+/).length;
      }

      const sessRows = db
        .prepare(`SELECT duration_seconds, start_progress, end_progress FROM reading_sessions WHERE book_id = ?`)
        .all(book_id) as { duration_seconds: number; start_progress: number | null; end_progress: number | null }[];
      let totalSeconds = 0;
      let validPaceSeconds = 0;
      let validPaceWords = 0;
      for (const r of sessRows) {
        const dur = Math.max(0, Number(r.duration_seconds || 0));
        totalSeconds += dur;
        if (dur > 0 && r.start_progress !== null && r.end_progress !== null) {
          const deltaPct = Number(r.end_progress) - Number(r.start_progress);
          if (deltaPct >= 0) {
            const sessionWords = totalWords * (deltaPct / 100);
            if (sessionWords <= Math.max(2500, (dur / 60) * 1000)) {
              validPaceSeconds += dur;
              validPaceWords += sessionWords;
            }
          }
        }
      }

      const wordsRead = Math.round(totalWords * (progressPercent / 100));
      const remainingWords = Math.max(0, totalWords - wordsRead);
      const isPersonalized = validPaceSeconds / 60 >= 10 && validPaceWords > 0;
      const rawWpm = isPersonalized ? validPaceWords / (validPaceSeconds / 60) : 250;
      const userWpm = Math.round(Math.min(600, Math.max(100, rawWpm)));
      const estimatedMinutesLeft = totalWords > 0 ? Math.round(remainingWords / userWpm) : null;

      let lastChapter: string | null = null;
      let lastSnippet: string | null = null;
      if (currentCfi || progressPercent > 0) {
        try {
          const passage = getPassageByProgress(book_id, currentCfi, progressPercent, 1);
          const first = passage?.chunks?.[0];
          if (first) {
            lastChapter = first.chapter_name || null;
            const clean = String(first.text || '').replace(/\s+/g, ' ').trim();
            lastSnippet = clean.length > 400 ? `${clean.slice(0, 400).trimEnd()}…` : clean;
          }
        } catch {
          // ignore if unindexed
        }
      }

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                book_id,
                progress_percent: progressPercent,
                total_words: totalWords,
                remaining_words: remainingWords,
                total_seconds: totalSeconds,
                user_wpm: userWpm,
                is_personalized: isPersonalized,
                estimated_minutes_left: estimatedMinutesLeft,
                last_chapter: lastChapter,
                last_snippet: lastSnippet,
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  server.tool(
    'get_reading_heatmap',
    'Get daily reading durations, total reading time, and current/longest reading streaks.',
    { days: z.number().optional().describe('Number of trailing days (default 365)') },
    async ({ days }) => {
      const db = getDb();
      const rows = db
        .prepare(
          `SELECT day, SUM(duration_seconds) as duration_seconds, COUNT(DISTINCT book_id) as books_count
           FROM reading_sessions GROUP BY day ORDER BY day ASC`
        )
        .all() as { day: string; duration_seconds: number; books_count: number }[];
      const totalSeconds = rows.reduce((sum, r) => sum + Number(r.duration_seconds || 0), 0);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              { days_requested: days || 365, total_seconds: totalSeconds, days: rows },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  // Bookmarks
  server.tool(
    'list_bookmarks',
    'List saved bookmarks across all books or for a specific book.',
    { book_id: z.string().optional().describe('Optional book ID filter') },
    async ({ book_id }) => {
      const db = getDb();
      const rows = book_id
        ? db.prepare(`SELECT * FROM bookmarks WHERE book_id = ? ORDER BY progress_percent ASC, created_at DESC`).all(book_id)
        : db.prepare(`SELECT * FROM bookmarks ORDER BY created_at DESC`).all();
      return { content: [{ type: 'text', text: JSON.stringify({ bookmarks: rows }, null, 2) }] };
    }
  );

  server.tool(
    'create_bookmark',
    'Save a new bookmark for a book at a given CFI/page.',
    {
      book_id: z.string().describe('ID of the book'),
      cfi: z.string().describe('EPUB CFI or PDF page number string'),
      label: z.string().optional().describe('Optional note/label'),
      chapter_title: z.string().optional().describe('Optional chapter title'),
      progress_percent: z.number().optional().describe('Optional progress percentage (0-100)'),
    },
    async ({ book_id, cfi, label, chapter_title, progress_percent }) => {
      const db = getDb();
      const id = crypto.randomUUID();
      db.prepare(
        `INSERT INTO bookmarks (id, book_id, cfi, label, chapter_title, progress_percent) VALUES (?, ?, ?, ?, ?, ?)`
      ).run(id, book_id, cfi, label || '', chapter_title || '', Number(progress_percent || 0));
      const created = db.prepare(`SELECT * FROM bookmarks WHERE id = ?`).get(id);
      return { content: [{ type: 'text', text: JSON.stringify(created, null, 2) }] };
    }
  );

  server.tool(
    'delete_bookmark',
    'Delete a saved bookmark by ID.',
    { bookmark_id: z.string().describe('ID of the bookmark to delete') },
    async ({ bookmark_id }) => {
      const db = getDb();
      const res = db.prepare(`DELETE FROM bookmarks WHERE id = ?`).run(bookmark_id);
      return { content: [{ type: 'text', text: JSON.stringify({ deleted: res.changes > 0, bookmark_id }) }] };
    }
  );

  // Collections
  server.tool(
    'list_collections',
    'List all custom book collections/shelves with their book IDs.',
    {},
    async () => {
      const db = getDb();
      const rows = db.prepare(`SELECT * FROM collections ORDER BY name COLLATE NOCASE ASC`).all() as any[];
      const links = db.prepare(`SELECT collection_id, book_id FROM collection_books`).all() as { collection_id: string; book_id: string }[];
      const byCol = new Map<string, string[]>();
      for (const l of links) {
        const list = byCol.get(l.collection_id) || [];
        list.push(l.book_id);
        byCol.set(l.collection_id, list);
      }
      const collections = rows.map((r) => ({ ...r, book_ids: byCol.get(r.id) || [] }));
      return { content: [{ type: 'text', text: JSON.stringify({ collections }, null, 2) }] };
    }
  );

  server.tool(
    'create_collection',
    'Create a new book collection/shelf.',
    {
      name: z.string().describe('Name of the collection'),
      description: z.string().optional().describe('Optional description'),
    },
    async ({ name, description }) => {
      const db = getDb();
      const id = crypto.randomUUID();
      db.prepare(`INSERT INTO collections (id, name, description) VALUES (?, ?, ?)`).run(id, name.trim(), description || '');
      const created = db.prepare(`SELECT * FROM collections WHERE id = ?`).get(id);
      return { content: [{ type: 'text', text: JSON.stringify(created, null, 2) }] };
    }
  );

  server.tool(
    'add_book_to_collection',
    'Add a book to a collection/shelf.',
    { collection_id: z.string(), book_id: z.string() },
    async ({ collection_id, book_id }) => {
      const db = getDb();
      db.prepare(`INSERT OR IGNORE INTO collection_books (collection_id, book_id) VALUES (?, ?)`).run(collection_id, book_id);
      return { content: [{ type: 'text', text: JSON.stringify({ ok: true, collection_id, book_id }) }] };
    }
  );

  server.tool(
    'remove_book_from_collection',
    'Remove a book from a collection/shelf.',
    { collection_id: z.string(), book_id: z.string() },
    async ({ collection_id, book_id }) => {
      const db = getDb();
      db.prepare(`DELETE FROM collection_books WHERE collection_id = ? AND book_id = ?`).run(collection_id, book_id);
      return { content: [{ type: 'text', text: JSON.stringify({ ok: true, collection_id, book_id }) }] };
    }
  );

  // Highlights
  server.tool(
    'create_highlight',
    'Create a highlight or note annotation on a book.',
    {
      book_id: z.string(),
      text: z.string().describe('Highlighted passage text'),
      note: z.string().optional().describe('Optional note attached to the highlight'),
      chapter_title: z.string().optional(),
      cfi_range: z.string().optional(),
      color: z.string().optional(),
    },
    async ({ book_id, text, note, chapter_title, cfi_range, color }) => {
      const db = getDb();
      const id = crypto.randomUUID();
      db.prepare(
        `INSERT INTO annotations (id, book_id, cfi_range, type, style, color, text, note, chapter_title, rects_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, book_id, cfi_range || '', note ? 'note' : 'highlight', 'background', color || 'yellow', text, note || '', chapter_title || '', '[]');
      const created = db.prepare(`SELECT * FROM annotations WHERE id = ?`).get(id);
      return { content: [{ type: 'text', text: JSON.stringify(created, null, 2) }] };
    }
  );

  return server;
}

function isAllowedHostOrOrigin(req: http.IncomingMessage): boolean {
  const host = (req.headers.host || '').toLowerCase();
  if (host && !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) {
    return false;
  }
  const origin = (req.headers.origin || '').toLowerCase();
  if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
    return false;
  }
  return true;
}

function readJsonBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) return resolve(undefined);
      try {
        resolve(JSON.parse(text));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

export async function startMcpServer(port?: number): Promise<McpStatus> {
  const targetPort = port ?? getMcpConfig().port;

  if (httpServer && httpServer.listening && activePort === targetPort) {
    lastError = null;
    return getMcpStatus();
  }

  await stopMcpServer();

  const server = http.createServer(async (req, res) => {
    if (!isAllowedHostOrOrigin(req)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Forbidden: loopback access only' }));
      return;
    }

    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', service: 'gnoril-mcp', port: activePort }));
      return;
    }

    if (url.pathname !== '/mcp') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found. Use /mcp' }));
      return;
    }

    if (req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const mcpServer = createGnorilMcpServer();
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
        });
        res.on('close', () => {
          transport.close().catch(() => {});
          mcpServer.close().catch(() => {});
        });
        await mcpServer.connect(transport);
        await transport.handleRequest(req, res, body);
      } catch (err: any) {
        console.error('[MCP] Request error:', err);
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              error: { code: -32603, message: err?.message || 'Internal server error' },
              id: null,
            })
          );
        }
      }
      return;
    }

    if (req.method === 'GET' || req.method === 'DELETE') {
      res.writeHead(405, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          error: { code: -32000, message: 'Method not allowed (stateless Streamable HTTP MCP)' },
          id: null,
        })
      );
      return;
    }

    res.writeHead(405);
    res.end();
  });

  return new Promise((resolve) => {
    server.once('error', (err: any) => {
      lastError =
        err?.code === 'EADDRINUSE'
          ? `Port ${targetPort} is already in use`
          : err?.message || 'Failed to start MCP server';
      console.error('[MCP] Failed to bind:', lastError);
      httpServer = null;
      resolve(getMcpStatus());
    });

    server.listen(targetPort, '127.0.0.1', () => {
      httpServer = server;
      activePort = targetPort;
      lastError = null;
      console.log(`[Gnoril] Local MCP server listening on http://127.0.0.1:${targetPort}/mcp`);
      resolve(getMcpStatus());
    });
  });
}

export async function stopMcpServer(): Promise<McpStatus> {
  if (!httpServer) {
    lastError = null;
    return getMcpStatus();
  }
  const srv = httpServer;
  httpServer = null;
  lastError = null;
  await new Promise<void>((resolve) => {
    srv.close(() => resolve());
  });
  console.log('[Gnoril] Local MCP server stopped');
  return getMcpStatus();
}
