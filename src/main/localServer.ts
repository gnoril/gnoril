import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { getDb, getUploadsDir, float32ToBuffer } from './db';
import { extractBookMetadata, processBookJob } from './ingestion';
import { streamChatAgent } from './agent';
import { getCachedChapterSummaries } from './chapterSummaries';
import {
  clarifyResearchQuery,
  streamDeepResearch,
  type ResearchReference,
  type ResearchStreamEvent,
} from './research';
import { getPassageByProgress, searchLibrary } from './search';
import { embedQuery } from './embeddings';
import { getMcpStatus, saveMcpConfig, startMcpServer, stopMcpServer } from './mcpServer';
import {
  getLanSyncStatus,
  revokePairedDevice,
  rotatePairingCode,
  saveLanSyncConfig,
  startLanSyncServer,
  stopLanSyncServer,
} from './lanSync';

function readBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function corsHeaders(req: http.IncomingMessage): Record<string, string> {
  const origin = req.headers.origin;
  const headers: Record<string, string> = {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Filename',
  };
  if (origin && origin !== '*') {
    headers['Access-Control-Allow-Credentials'] = 'true';
  }
  return headers;
}

function sendJson(req: http.IncomingMessage, res: http.ServerResponse, status: number, data: unknown) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    ...corsHeaders(req),
  });
  res.end(JSON.stringify(data));
}

function parseMultipartFile(
  body: Buffer,
  contentType: string
): { filename: string; content: Buffer } | null {
  const match = contentType.match(/boundary=(?:"([^"]+)"|([^\s;]+))/i);
  if (!match) return null;
  const boundary = '--' + (match[1] || match[2]);
  const boundaryBuf = Buffer.from(boundary);

  let pos = body.indexOf(boundaryBuf);
  while (pos !== -1) {
    const partStart = pos + boundaryBuf.length;
    if (body.slice(partStart, partStart + 2).toString() === '--') break;
    const headerEnd = body.indexOf(Buffer.from('\r\n\r\n'), partStart);
    if (headerEnd === -1) break;

    const headerStr = body.slice(partStart, headerEnd).toString('utf8');
    const nextBoundary = body.indexOf(boundaryBuf, headerEnd + 4);
    if (nextBoundary === -1) break;

    const fnMatch = headerStr.match(/filename="([^"]+)"/i);
    if (fnMatch) {
      const fileContent = body.slice(headerEnd + 4, nextBoundary - 2);
      return { filename: fnMatch[1], content: fileContent };
    }
    pos = nextBoundary;
  }
  return null;
}

export async function startLocalServer(): Promise<number> {
  let boundPort = 0;

  const normalizeLocalUrl = (u?: string | null): string => {
    if (!u) return '';
    const m = u.match(/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(\/uploads\/.+)$/i);
    if (m) return m[1];
    return u;
  };

  const toPublicUrl = (u?: string | null): string => {
    if (!u) return '';
    const normalized = normalizeLocalUrl(u);
    if (normalized.startsWith('/uploads/') && boundPort > 0) {
      return `http://127.0.0.1:${boundPort}${normalized}`;
    }
    return normalized;
  };

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders(req));
      res.end();
      return;
    }

    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = url.pathname.replace(/^\/api/, '') || '/';
    console.log(`[API] ${req.method} ${pathname}`);
    const db = getDb();

    try {
      // Serve uploaded files (covers & books)
      if (req.method === 'GET' && pathname.startsWith('/uploads/')) {
        const fname = path.basename(decodeURIComponent(pathname.slice('/uploads/'.length)));
        const fullPath = path.join(getUploadsDir(), fname);
        if (!fs.existsSync(fullPath)) {
          res.writeHead(404, corsHeaders(req));
          res.end('Not Found');
          return;
        }
        const ext = path.extname(fname).toLowerCase();
        const mime =
          ext === '.jpg' || ext === '.jpeg'
            ? 'image/jpeg'
            : ext === '.png'
              ? 'image/png'
              : ext === '.webp'
                ? 'image/webp'
                : ext === '.pdf'
                  ? 'application/pdf'
                  : 'application/epub+zip';
        res.writeHead(200, { 'Content-Type': mime, ...corsHeaders(req) });
        fs.createReadStream(fullPath).pipe(res);
        return;
      }

      // User profile (local desktop user)
      if (req.method === 'GET' && pathname === '/users/me') {
        return sendJson(req, res, 200, {
          id: 'local-user',
          username: 'Local User',
          email: 'local@gnoril.app',
          tier: 'desktop',
          used_tokens: 0,
          allowed_tokens: 999999999,
        });
      }

      // Local MCP Server status & live toggle
      if (req.method === 'GET' && pathname === '/mcp/status') {
        return sendJson(req, res, 200, getMcpStatus());
      }
      if ((req.method === 'PUT' || req.method === 'POST') && (pathname === '/mcp/config' || pathname === '/mcp/toggle')) {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const nextCfg = saveMcpConfig({
          enabled: body.enabled,
          port: body.port,
        });
        const status = nextCfg.enabled ? await startMcpServer(nextCfg.port) : await stopMcpServer();
        return sendJson(req, res, 200, status);
      }

      // Local Wi-Fi Sync Server status, live toggle, code rotation & device revocation
      if (req.method === 'GET' && pathname === '/lan-sync/status') {
        return sendJson(req, res, 200, getLanSyncStatus());
      }
      if ((req.method === 'PUT' || req.method === 'POST') && pathname === '/lan-sync/config') {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const nextCfg = saveLanSyncConfig({
          enabled: body.enabled,
          port: body.port,
        });
        const status = nextCfg.enabled ? await startLanSyncServer(nextCfg.port) : await stopLanSyncServer();
        return sendJson(req, res, 200, status);
      }
      if (req.method === 'POST' && pathname === '/lan-sync/rotate-code') {
        rotatePairingCode();
        return sendJson(req, res, 200, getLanSyncStatus());
      }
      const revokeMatch = pathname.match(/^\/lan-sync\/devices\/([^/]+)$/);
      if (req.method === 'DELETE' && revokeMatch) {
        return sendJson(req, res, 200, revokePairedDevice(decodeURIComponent(revokeMatch[1])));
      }

      // Settings
      if (pathname === '/settings') {
        if (req.method === 'GET') {
          const row = db.prepare(`SELECT * FROM user_settings WHERE user_id = 'local-user'`).get() as any;
          return sendJson(req, res, 200, {
            user_id: 'local-user',
            theme: row?.theme || 'light',
            sidebar_collapsed: Boolean(row?.sidebar_collapsed),
            reader_config_json: row?.reader_config_json || '{}',
            version: row?.version || 1,
          });
        }
        if (req.method === 'PUT') {
          const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
          const existing = db.prepare(`SELECT * FROM user_settings WHERE user_id = 'local-user'`).get() as any;
          const theme = body.theme || existing?.theme || 'light';
          const sidebarCollapsed =
            body.sidebar_collapsed !== undefined
              ? body.sidebar_collapsed
                ? 1
                : 0
              : existing?.sidebar_collapsed || 0;
          const readerConfigJson =
            body.reader_config_json !== undefined ? body.reader_config_json : existing?.reader_config_json || '{}';
          const nextVer = (existing?.version || 1) + 1;

          db.prepare(
            `UPDATE user_settings SET theme = ?, sidebar_collapsed = ?, reader_config_json = ?, version = ?, updated_at = datetime('now') WHERE user_id = 'local-user'`
          ).run(theme, sidebarCollapsed, readerConfigJson, nextVer);

          return sendJson(req, res, 200, {
            user_id: 'local-user',
            theme,
            sidebar_collapsed: Boolean(sidebarCollapsed),
            reader_config_json: readerConfigJson,
            version: nextVer,
          });
        }
      }

      // Upload EPUB / PDF from local disk path (Electron desktop fast-path)
      if (req.method === 'POST' && pathname === '/upload/from-path') {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const srcPath = String(body.filePath || '').trim();
        if (!srcPath || !fs.existsSync(srcPath)) {
          return sendJson(req, res, 400, { error: 'Source file not found on disk' });
        }
        const origName = String(body.filename || path.basename(srcPath));
        const safeName = `${Date.now()}_${origName.replace(/[^\w.\-]/g, '_')}`;
        const dest = path.join(getUploadsDir(), safeName);
        fs.copyFileSync(srcPath, dest);

        const ext = path.extname(origName).toLowerCase().replace('.', '') || 'epub';
        const meta = await extractBookMetadata(dest, ext);
        const relFileUrl = `/uploads/${safeName}`;
        const pubCoverUrl = toPublicUrl(meta.coverUrl);

        return sendJson(req, res, 200, {
          url: relFileUrl,
          filename: origName,
          file_url: relFileUrl,
          file_type: ext,
          title: meta.title,
          author: meta.author,
          cover_url: pubCoverUrl,
          cover_image_url: pubCoverUrl,
        });
      }

      // Upload EPUB / PDF
      if (req.method === 'POST' && pathname === '/upload') {
        const raw = await readBody(req);
        const ct = req.headers['content-type'] || '';
        let file = parseMultipartFile(raw, ct);
        if (!file && raw.length > 0 && req.headers['x-filename']) {
          file = {
            filename: decodeURIComponent(String(req.headers['x-filename'])),
            content: raw,
          };
        }
        if (!file) return sendJson(req, res, 400, { error: 'No file uploaded' });

        const safeName = `${Date.now()}_${file.filename.replace(/[^\w.\-]/g, '_')}`;
        const dest = path.join(getUploadsDir(), safeName);
        fs.writeFileSync(dest, file.content);

        const ext = path.extname(file.filename).toLowerCase().replace('.', '') || 'epub';
        const meta = await extractBookMetadata(dest, ext);
        const relFileUrl = `/uploads/${safeName}`;
        const pubCoverUrl = toPublicUrl(meta.coverUrl);

        return sendJson(req, res, 200, {
          url: relFileUrl,
          filename: file.filename,
          file_url: relFileUrl,
          file_type: ext,
          title: meta.title,
          author: meta.author,
          cover_url: pubCoverUrl,
          cover_image_url: pubCoverUrl,
        });
      }

      // Upload from HTTP/HTTPS URL
      if (req.method === 'POST' && pathname === '/upload/from-url') {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const targetUrl = String(body.url || '').trim();
        if (!/^https?:\/\//i.test(targetUrl)) {
          return sendJson(req, res, 400, { error: 'Invalid URL' });
        }
        const resp = await fetch(targetUrl);
        if (!resp.ok) {
          return sendJson(req, res, 400, { error: `Failed to download URL (${resp.status})` });
        }
        const buf = Buffer.from(await resp.arrayBuffer());
        const urlPath = new URL(targetUrl).pathname;
        const baseName = path.basename(urlPath) || 'book.epub';
        const ext = path.extname(baseName).toLowerCase().replace('.', '') || 'epub';
        const safeName = `${Date.now()}_${baseName.replace(/[^\w.\-]/g, '_')}`;
        const dest = path.join(getUploadsDir(), safeName);
        fs.writeFileSync(dest, buf);

        const meta = await extractBookMetadata(dest, ext);
        const relFileUrl = `/uploads/${safeName}`;
        const pubCoverUrl = toPublicUrl(meta.coverUrl);
        return sendJson(req, res, 200, {
          url: relFileUrl,
          filename: baseName,
          file_url: relFileUrl,
          file_type: ext,
          title: meta.title,
          author: meta.author,
          cover_url: pubCoverUrl,
          cover_image_url: pubCoverUrl,
        });
      }

      // Processing jobs SSE stream
      if (req.method === 'GET' && pathname === '/books/jobs/stream') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          ...corsHeaders(req),
        });
        res.write(': connected\n\n');

        const lastSnapshots = new Map<string, string>();
        const pushUpdates = () => {
          try {
            const jobs = db
              .prepare(`SELECT * FROM processing_jobs ORDER BY created_at DESC LIMIT 20`)
              .all() as any[];
            for (const job of jobs) {
              const snap = JSON.stringify(job);
              if (lastSnapshots.get(job.id) !== snap) {
                lastSnapshots.set(job.id, snap);
                res.write(`event: job_progress\ndata: ${snap}\n\n`);
              }
            }
          } catch {
            // ignore transient DB read error
          }
        };

        pushUpdates();
        const timer = setInterval(pushUpdates, 800);
        req.on('close', () => clearInterval(timer));
        return;
      }

      // Processing jobs
      if (req.method === 'GET' && pathname === '/books/jobs') {
        const jobs = db
          .prepare(`SELECT * FROM processing_jobs ORDER BY created_at DESC LIMIT 20`)
          .all();
        return sendJson(req, res, 200, { jobs });
      }

      // Books list & create
      if (pathname === '/books') {
        if (req.method === 'GET') {
          const rawBooks = db.prepare(`SELECT * FROM books WHERE id != '__library__' ORDER BY last_opened_at DESC`).all() as any[];
          for (const b of rawBooks) {
            if (!b.cover_image_url && b.file_type === 'epub' && b.file_url) {
              const rawUrl = String(b.file_url);
              const fullPath = rawUrl.includes('/uploads/')
                ? path.join(getUploadsDir(), path.basename(rawUrl))
                : rawUrl;
              if (fs.existsSync(fullPath)) {
                const meta = await extractBookMetadata(fullPath, 'epub');
                if (meta.coverUrl) {
                  db.prepare(`UPDATE books SET cover_image_url = ? WHERE id = ?`).run(meta.coverUrl, b.id);
                  b.cover_image_url = meta.coverUrl;
                }
              }
            }
          }
          const books = rawBooks.map((b) => ({
            ...b,
            cover_image_url: toPublicUrl(b.cover_image_url),
          }));
          return sendJson(req, res, 200, { books });
        }
        if (req.method === 'POST') {
          const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
          const jobId = crypto.randomUUID();
          const bookId = crypto.randomUUID();

          db.prepare(
            `INSERT INTO processing_jobs (id, book_id, title, author, file_url, file_type, cover_image_url, status, current_stage, progress_percent, progress_message)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 'queued', 5, 'Starting ingestion...')`
          ).run(
            jobId,
            bookId,
            body.title || 'Untitled',
            body.author || 'Unknown Author',
            normalizeLocalUrl(body.file_url || ''),
            body.file_type || 'epub',
            normalizeLocalUrl(body.cover_image_url || '')
          );

          // Kick off local ingestion asynchronously
          setImmediate(() => {
            processBookJob(jobId).catch((e) => console.error('Job error:', e));
          });

          return sendJson(req, res, 200, { job_id: jobId, book_id: bookId, status: 'pending' });
        }
      }

      // Book by ID routes
      const bookMatch = pathname.match(/^\/books\/([^/]+)(\/(.+))?$/);
      if (bookMatch && bookMatch[1] !== 'jobs') {
        const bookId = decodeURIComponent(bookMatch[1]);
        const sub = bookMatch[3] || '';

        if (!sub && req.method === 'GET') {
          const book = db.prepare(`SELECT * FROM books WHERE id = ?`).get(bookId) as any;
          if (!book) return sendJson(req, res, 404, { error: 'Book not found' });
          return sendJson(req, res, 200, { ...book, cover_image_url: toPublicUrl(book.cover_image_url) });
        }

        if (sub === 'open' && req.method === 'POST') {
          const result = db
            .prepare(`UPDATE books SET last_opened_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?`)
            .run(bookId);
          if (result.changes === 0) return sendJson(req, res, 404, { error: 'Book not found' });
          const book = db.prepare(`SELECT last_opened_at FROM books WHERE id = ?`).get(bookId) as any;
          return sendJson(req, res, 200, { book_id: bookId, last_opened_at: book.last_opened_at });
        }

        if (!sub && req.method === 'DELETE') {
          const bookRow = db.prepare(`SELECT content_hash FROM books WHERE id = ?`).get(bookId) as { content_hash?: string } | undefined;
          if (bookRow?.content_hash) {
            db.prepare(
              `INSERT INTO sync_tombstones (entity_type, entity_id, deleted_at) VALUES ('book', ?, datetime('now'))
               ON CONFLICT(entity_type, entity_id) DO UPDATE SET deleted_at = excluded.deleted_at`
            ).run(bookRow.content_hash);
          }
          db.prepare(`DELETE FROM chunks_fts WHERE book_id = ?`).run(bookId);
          db.prepare(`DELETE FROM books WHERE id = ?`).run(bookId);
          res.writeHead(204, corsHeaders(req));
          res.end();
          return;
        }

        if (sub === 'download' && req.method === 'GET') {
          const book = db.prepare(`SELECT file_url, file_type FROM books WHERE id = ?`).get(bookId) as any;
          if (!book) return sendJson(req, res, 404, { error: 'Book not found' });
          const rawUrl = String(book.file_url || '');
          const fullPath = rawUrl.includes('/uploads/')
            ? path.join(getUploadsDir(), path.basename(rawUrl))
            : rawUrl;
          if (!fs.existsSync(fullPath)) return sendJson(req, res, 404, { error: 'File missing on disk' });
          res.writeHead(200, {
            'Content-Type': book.file_type === 'pdf' ? 'application/pdf' : 'application/epub+zip',
            ...corsHeaders(req),
          });
          fs.createReadStream(fullPath).pipe(res);
          return;
        }

        if (sub === 'search' && req.method === 'GET') {
          const q = (url.searchParams.get('q') || '').trim();
          const limit = Math.min(80, Math.max(1, Number(url.searchParams.get('limit') || 40)));
          if (!q) return sendJson(req, res, 200, { query: q, results: [] });

          const rows = db
            .prepare(
              `SELECT chunk_id, chapter_name, text, coordinates_json
               FROM chunks
               WHERE book_id = ? AND LOWER(text) LIKE ?
               ORDER BY chunk_id ASC
               LIMIT ?`
            )
            .all(bookId, `%${q.toLowerCase()}%`, limit) as {
              chunk_id: number;
              chapter_name: string;
              text: string;
              coordinates_json: string;
            }[];

          const qLower = q.toLowerCase();
          const results = rows.map((row) => {
            let coords: Record<string, any> = {};
            try {
              coords = JSON.parse(row.coordinates_json || '{}');
            } catch {
              coords = {};
            }
            const clean = String(row.text || '').replace(/\s+/g, ' ').trim();
            const matchIdx = clean.toLowerCase().indexOf(qLower);
            const start = Math.max(0, matchIdx - 60);
            const end = Math.min(clean.length, Math.max(matchIdx, 0) + q.length + 100);
            const snippet = `${start > 0 ? '…' : ''}${clean.slice(start, end).trim()}${end < clean.length ? '…' : ''}`;
            const page = Array.isArray(coords.page_range) ? Number(coords.page_range[0]) : null;
            const xhtmlPath = Array.isArray(coords.xhtml_paths) ? String(coords.xhtml_paths[0] || '') : '';
            const cfi = coords.epub_cfi_start ? String(coords.epub_cfi_start) : '';
            return {
              chunk_id: row.chunk_id,
              chapter_name: row.chapter_name || '',
              snippet,
              match_text: clean.slice(Math.max(0, matchIdx), Math.max(0, matchIdx) + q.length),
              page: page && Number.isFinite(page) ? page : null,
              xhtml_path: xhtmlPath || null,
              cfi: cfi || null,
            };
          });

          return sendJson(req, res, 200, { query: q, results });
        }

        if (sub === 'chapter-summaries' && req.method === 'GET') {
          const maxChunkId = Number(url.searchParams.get('max_chunk_id') || 0);
          const summaries = getCachedChapterSummaries(bookId, maxChunkId > 0 ? maxChunkId : undefined);
          return sendJson(req, res, 200, { book_id: bookId, summaries });
        }

        if (sub === 'stats' && req.method === 'GET') {
          const prog = db
            .prepare(`SELECT current_cfi, progress_percent FROM reading_progress WHERE book_id = ?`)
            .get(bookId) as { current_cfi?: string; progress_percent?: number } | undefined;
          const progressPercent = Math.max(0, Math.min(100, Number(prog?.progress_percent || 0)));
          const currentCfi = String(prog?.current_cfi || '');

          let lastChapter: string | null = null;
          let lastSnippet: string | null = null;
          if (currentCfi || progressPercent > 0) {
            try {
              const passage = getPassageByProgress(bookId, currentCfi, progressPercent, 2);
              const chunks = passage?.chunks || [];
              if (chunks.length > 0) {
                lastChapter = chunks[0].chapter_name || null;
                const combined = chunks
                  .map((c: any) => String(c.text || '').replace(/\s+/g, ' ').trim())
                  .filter(Boolean)
                  .join(' ');
                lastSnippet = combined.length > 600 ? `${combined.slice(0, 600).trimEnd()}…` : combined || null;
              }
            } catch {
              // non-fatal if book has no indexed chunks yet
            }
          }

          const chunkRows = db
            .prepare(`SELECT text FROM chunks WHERE book_id = ? ORDER BY chunk_id ASC`)
            .all(bookId) as { text: string }[];
          let totalWords = 0;
          let prevText = '';
          for (const row of chunkRows) {
            const trimmed = (row.text || '').trim();
            if (!trimmed) continue;
            // Strip exact suffix-prefix overlap produced by chunkSections(targetChars=850, overlapChars=120)
            let uniqueText = trimmed;
            if (prevText) {
              const maxCheck = Math.min(prevText.length, trimmed.length, 160);
              for (let len = maxCheck; len >= 20; len--) {
                if (prevText.endsWith(trimmed.slice(0, len))) {
                  uniqueText = trimmed.slice(len).trimStart();
                  break;
                }
              }
            }
            if (uniqueText) {
              totalWords += uniqueText.split(/\s+/).length;
            }
            prevText = trimmed;
          }

          const sessRows = db
            .prepare(
              `SELECT duration_seconds, start_progress, end_progress FROM reading_sessions WHERE book_id = ?`
            )
            .all(bookId) as {
              duration_seconds: number;
              start_progress: number | null;
              end_progress: number | null;
            }[];

          let totalSeconds = 0;
          let validPaceSeconds = 0;
          let validPaceWords = 0;
          for (const row of sessRows) {
            const dur = Math.max(0, Number(row.duration_seconds || 0));
            totalSeconds += dur;
            if (
              dur > 0 &&
              row.start_progress !== null &&
              row.start_progress !== undefined &&
              row.end_progress !== null &&
              row.end_progress !== undefined
            ) {
              const deltaPct = Number(row.end_progress) - Number(row.start_progress);
              // Ignore backward jumps (e.g., jumping back to re-read or check a citation)
              if (deltaPct < 0) continue;
              const sessionWords = totalWords * (deltaPct / 100);
              // Ignore forward TOC / citation skips (> 2,500 words in a short window or > 1,000 WPM sustained)
              const maxPlausibleWords = Math.max(2500, (dur / 60) * 1000);
              if (sessionWords > maxPlausibleWords) continue;
              validPaceSeconds += dur;
              validPaceWords += sessionWords;
            }
          }

          const wordsRead = Math.round(totalWords * (progressPercent / 100));
          const remainingWords = Math.max(0, totalWords - wordsRead);

          // Use personalized WPM once >= 10 active minutes of delta-tracked reading and > 0 words covered, else 250 WPM
          const DEFAULT_WPM = 250;
          const validPaceMinutes = validPaceSeconds / 60;
          const isPersonalized = validPaceMinutes >= 10 && validPaceWords > 0;
          const rawWpm = isPersonalized ? validPaceWords / validPaceMinutes : DEFAULT_WPM;
          const userWpm = Math.round(Math.min(600, Math.max(100, rawWpm)));
          const estimatedMinutesLeft = totalWords > 0 ? Math.round(remainingWords / userWpm) : null;

          return sendJson(req, res, 200, {
            book_id: bookId,
            progress_percent: progressPercent,
            total_words: totalWords,
            remaining_words: remainingWords,
            total_seconds: totalSeconds,
            user_wpm: userWpm,
            is_personalized: isPersonalized,
            estimated_minutes_left: estimatedMinutesLeft,
            last_chapter: lastChapter,
            last_snippet: lastSnippet,
          });
        }

        if (sub === 'progress') {
          if (req.method === 'GET') {
            const row = db.prepare(`SELECT * FROM reading_progress WHERE book_id = ?`).get(bookId);
            return sendJson(
              req,
              res,
              200,
              row || { book_id: bookId, current_cfi: '', progress_percent: 0, scale: 1.0 }
            );
          }
          if (req.method === 'PUT') {
            const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
            db.prepare(
              `INSERT INTO reading_progress (book_id, current_cfi, progress_percent, scale, last_read_at, updated_at)
               VALUES (?, ?, ?, ?, datetime('now'), datetime('now'))
               ON CONFLICT(book_id) DO UPDATE SET
                 current_cfi = excluded.current_cfi,
                 progress_percent = excluded.progress_percent,
                 scale = excluded.scale,
                 last_read_at = datetime('now'),
                 updated_at = datetime('now')`
            ).run(bookId, body.current_cfi || '', Number(body.progress_percent || 0), Number(body.scale || 1.0));
            return sendJson(req, res, 200, { book_id: bookId, ...body });
          }
        }
      }

      // Bookmarks
      if (pathname === '/bookmarks') {
        if (req.method === 'GET') {
          const bookId = url.searchParams.get('book_id') || '';
          const rows = bookId
            ? db
                .prepare(`SELECT * FROM bookmarks WHERE book_id = ? ORDER BY progress_percent ASC, created_at DESC`)
                .all(bookId)
            : db
                .prepare(`SELECT * FROM bookmarks ORDER BY created_at DESC`)
                .all();
          return sendJson(req, res, 200, { bookmarks: rows });
        }
        if (req.method === 'POST') {
          const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
          const bookId = String(body.book_id || '').trim();
          const cfi = String(body.cfi || '').trim();
          if (!bookId || !cfi) {
            return sendJson(req, res, 400, { error: 'book_id and cfi are required' });
          }
          const id = body.id || crypto.randomUUID();
          db.prepare(
            `INSERT INTO bookmarks (id, book_id, cfi, label, chapter_title, progress_percent)
             VALUES (?, ?, ?, ?, ?, ?)`
          ).run(
            id,
            bookId,
            cfi,
            String(body.label || '').trim(),
            String(body.chapter_title || '').trim(),
            Number(body.progress_percent || 0)
          );
          const created = db.prepare(`SELECT * FROM bookmarks WHERE id = ?`).get(id);
          return sendJson(req, res, 201, created);
        }
      }

      const bmMatch = pathname.match(/^\/bookmarks\/([^/]+)$/);
      if (bmMatch && req.method === 'DELETE') {
        const id = decodeURIComponent(bmMatch[1]);
        db.prepare(
          `INSERT INTO sync_tombstones (entity_type, entity_id, deleted_at) VALUES ('bookmark', ?, datetime('now'))
           ON CONFLICT(entity_type, entity_id) DO UPDATE SET deleted_at = excluded.deleted_at`
        ).run(id);
        db.prepare(`DELETE FROM bookmarks WHERE id = ?`).run(id);
        res.writeHead(204, corsHeaders(req));
        res.end();
        return;
      }

      // Annotations
      if (pathname === '/annotations') {
        if (req.method === 'GET') {
          const bookId = url.searchParams.get('book_id') || '';
          const annotations = bookId
            ? db.prepare(`SELECT * FROM annotations WHERE book_id = ? ORDER BY created_at DESC`).all(bookId)
            : db.prepare(`SELECT * FROM annotations ORDER BY created_at DESC`).all();
          return sendJson(req, res, 200, { annotations });
        }
        if (req.method === 'POST') {
          const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
          const id = body.id || crypto.randomUUID();
          db.prepare(
            `INSERT INTO annotations (id, book_id, cfi_range, type, style, color, text, note, chapter_title, rects_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            id,
            body.book_id,
            body.cfi_range || body.cfiRange || '',
            body.type || 'highlight',
            body.style || 'highlight',
            body.color || 'yellow',
            body.text || '',
            body.note || '',
            body.chapter_title || body.chapterTitle || '',
            body.rects_json || body.rectsJson || '[]'
          );
          const created = db.prepare(`SELECT * FROM annotations WHERE id = ?`).get(id);
          const embedText = [body.text || '', body.note || ''].filter(Boolean).join('\n').trim();
          if (embedText.length >= 4) {
            void embedQuery(embedText)
              .then((vec) => {
                db.prepare(`UPDATE annotations SET embedding = ? WHERE id = ?`).run(float32ToBuffer(vec), id);
              })
              .catch(() => {});
          }
          return sendJson(req, res, 200, created);
        }
      }
      const annDeleteMatch = pathname.match(/^\/annotations\/([^/]+)$/);
      if (annDeleteMatch && req.method === 'DELETE') {
        const annId = decodeURIComponent(annDeleteMatch[1]);
        db.prepare(
          `INSERT INTO sync_tombstones (entity_type, entity_id, deleted_at) VALUES ('annotation', ?, datetime('now'))
           ON CONFLICT(entity_type, entity_id) DO UPDATE SET deleted_at = excluded.deleted_at`
        ).run(annId);
        db.prepare(`DELETE FROM annotations WHERE id = ?`).run(annId);
        res.writeHead(204, corsHeaders(req));
        res.end();
        return;
      }

      // Chat sessions
      if (pathname === '/chat/sessions') {
        if (req.method === 'GET') {
          const bookId = url.searchParams.get('book_id') || '';
          const sessions = db
            .prepare(`SELECT * FROM chat_sessions WHERE book_id = ? ORDER BY updated_at DESC`)
            .all(bookId);
          return sendJson(req, res, 200, { sessions });
        }
        if (req.method === 'POST') {
          const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
          if (body.book_id === '__library__') {
            db.prepare(
              `INSERT OR IGNORE INTO books (id, title, file_type, file_url) VALUES ('__library__', 'Library Chat', 'system', '')`
            ).run();
          }
          const id = crypto.randomUUID();
          db.prepare(`INSERT INTO chat_sessions (id, book_id, title) VALUES (?, ?, ?)`).run(
            id,
            body.book_id,
            body.title || 'New Chat'
          );
          return sendJson(req, res, 200, db.prepare(`SELECT * FROM chat_sessions WHERE id = ?`).get(id));
        }
      }

      const sessionMatch = pathname.match(/^\/chat\/sessions\/([^/]+)(\/messages)?$/);
      if (sessionMatch) {
        const sessionId = decodeURIComponent(sessionMatch[1]);
        const isMessages = Boolean(sessionMatch[2]);

        if (!isMessages && (req.method === 'PUT' || req.method === 'PATCH')) {
          const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
          db.prepare(`UPDATE chat_sessions SET title = ?, updated_at = datetime('now') WHERE id = ?`).run(
            body.title || 'New Chat',
            sessionId
          );
          return sendJson(req, res, 200, db.prepare(`SELECT * FROM chat_sessions WHERE id = ?`).get(sessionId));
        }
        if (!isMessages && req.method === 'DELETE') {
          db.prepare(`DELETE FROM chat_sessions WHERE id = ?`).run(sessionId);
          res.writeHead(204, corsHeaders(req));
          res.end();
          return;
        }
        if (isMessages && req.method === 'GET') {
          const messages = db
            .prepare(`SELECT * FROM chat_messages WHERE session_id = ? ORDER BY created_at ASC, rowid ASC`)
            .all(sessionId);
          return sendJson(req, res, 200, { messages });
        }
        if (isMessages && req.method === 'POST') {
          const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
          const id = body.id || crypto.randomUUID();
          db.prepare(
            `INSERT INTO chat_messages (id, session_id, role, content, refs_json) VALUES (?, ?, ?, ?, ?)`
          ).run(id, sessionId, body.role || 'user', body.content || '', body.refs_json || body.refsJson || '[]');
          db.prepare(`UPDATE chat_sessions SET updated_at = datetime('now') WHERE id = ?`).run(sessionId);
          return sendJson(req, res, 200, db.prepare(`SELECT * FROM chat_messages WHERE id = ?`).get(id));
        }
      }

      // Cross-book library hybrid search
      if (req.method === 'POST' && pathname === '/search/library') {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const query = String(body.query || '').trim();
        if (!query) {
          return sendJson(req, res, 400, { error: 'Missing query' });
        }
        const queryVector = await embedQuery(query);
        const results = searchLibrary({
          queryText: query,
          queryVector,
          bookIds: Array.isArray(body.bookIds) ? body.bookIds : undefined,
          topK: typeof body.limit === 'number' ? body.limit : 8,
        });
        return sendJson(req, res, 200, results);
      }

      // Research Pre-Plan Clarify (#85) & Persistent Research Runs
      if (req.method === 'POST' && pathname === '/research/clarify') {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const query = String(body.query || '').trim();
        if (!query) {
          return sendJson(req, res, 400, { error: 'query is required' });
        }
        const bookIds: string[] | undefined =
          Array.isArray(body.book_ids) && body.book_ids.length > 0
            ? body.book_ids.map(String)
            : undefined;
        const ac = new AbortController();
        const onClose = () => ac.abort();
        req.on('close', onClose);
        try {
          const result = await clarifyResearchQuery({ query, bookIds, signal: ac.signal });
          return sendJson(req, res, 200, result);
        } catch {
          return sendJson(req, res, 200, { needsClarification: false, questions: [] });
        } finally {
          req.off('close', onClose);
        }
      }

      if (req.method === 'GET' && pathname === '/research/runs') {
        const rows = db
          .prepare(
            `SELECT id, title, query, spoiler_free, book_ids_json, created_at, updated_at
             FROM research_runs
             ORDER BY updated_at DESC
             LIMIT 50`
          )
          .all() as any[];
        const runs = rows.map((r) => ({
          id: r.id,
          title: r.title,
          query: r.query,
          spoiler_free: Boolean(r.spoiler_free),
          book_ids: JSON.parse(r.book_ids_json || '[]'),
          created_at: r.created_at,
          updated_at: r.updated_at,
        }));
        return sendJson(req, res, 200, { runs });
      }

      const researchRunMatch = pathname.match(/^\/research\/runs\/([^/]+)$/);
      if (researchRunMatch) {
        const runId = decodeURIComponent(researchRunMatch[1]);
        if (req.method === 'GET') {
          const row = db.prepare(`SELECT * FROM research_runs WHERE id = ?`).get(runId) as any;
          if (!row) return sendJson(req, res, 404, { error: 'Research run not found' });
          return sendJson(req, res, 200, {
            id: row.id,
            title: row.title,
            query: row.query,
            brief: row.brief,
            tasks: JSON.parse(row.tasks_json || '[]'),
            references: JSON.parse(row.refs_json || '[]'),
            book_ids: JSON.parse(row.book_ids_json || '[]'),
            spoiler_free: Boolean(row.spoiler_free),
            created_at: row.created_at,
            updated_at: row.updated_at,
          });
        }
        if (req.method === 'DELETE') {
          db.prepare(`DELETE FROM research_runs WHERE id = ?`).run(runId);
          res.writeHead(204, corsHeaders(req));
          res.end();
          return;
        }
      }

      // Streaming Deep Research SSE
      if (req.method === 'POST' && pathname === '/research/stream') {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const query = String(body.query || '').trim();
        if (!query) {
          return sendJson(req, res, 400, { error: 'query is required' });
        }

        const bookIds: string[] | undefined =
          Array.isArray(body.book_ids) && body.book_ids.length > 0
            ? body.book_ids.map(String)
            : undefined;
        const spoilerFree = Boolean(body.spoiler_free);
        const runId = body.run_id ? String(body.run_id) : crypto.randomUUID();
        const previousBrief = body.previous_brief ? String(body.previous_brief) : undefined;
        const previousReferences: ResearchReference[] | undefined = Array.isArray(body.previous_references)
          ? body.previous_references
          : undefined;

        const bookRows = bookIds
          ? (db
              .prepare(`SELECT title FROM books WHERE id IN (${bookIds.map(() => '?').join(',')})`)
              .all(...bookIds) as { title: string }[])
          : (db.prepare(`SELECT title FROM books WHERE id != '__library__' LIMIT 20`).all() as { title: string }[]);
        const bookTitles = bookRows.map((b) => b.title).filter(Boolean);

        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          ...corsHeaders(req),
        });

        const ac = new AbortController();
        const onClose = () => {
          if (!res.writableEnded) ac.abort();
        };
        req.on('close', onClose);
        res.on('close', onClose);

        let accumulatedBrief = '';
        let latestRefs: ResearchReference[] = previousReferences || [];
        const trackedTasks = new Map<
          number,
          { id: number; question: string; done: boolean; sourceCount: number; finding?: string; steps: string[] }
        >();

        const persistResearchRun = () => {
          if (!accumulatedBrief.trim()) return;
          try {
            const existing = db
              .prepare(`SELECT id, title, query, tasks_json FROM research_runs WHERE id = ?`)
              .get(runId) as { id: string; title: string; query: string; tasks_json: string } | undefined;
            const title = existing?.title || (query.length > 56 ? `${query.slice(0, 56)}…` : query);
            const rootQuery = existing?.query || query;
            const tasksArr = Array.from(trackedTasks.values()).sort((a, b) => a.id - b.id);
            const nextTasksJson =
              tasksArr.length > 0 ? JSON.stringify(tasksArr) : existing?.tasks_json || '[]';
            if (existing) {
              db.prepare(
                `UPDATE research_runs
                 SET brief = ?, tasks_json = ?, refs_json = ?, book_ids_json = ?, spoiler_free = ?, updated_at = datetime('now')
                 WHERE id = ?`
              ).run(
                accumulatedBrief,
                nextTasksJson,
                JSON.stringify(latestRefs),
                JSON.stringify(bookIds || []),
                spoilerFree ? 1 : 0,
                runId
              );
            } else {
              db.prepare(
                `INSERT INTO research_runs (id, title, query, brief, tasks_json, refs_json, book_ids_json, spoiler_free)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
              ).run(
                runId,
                title,
                rootQuery,
                accumulatedBrief,
                JSON.stringify(tasksArr),
                JSON.stringify(latestRefs),
                JSON.stringify(bookIds || []),
                spoilerFree ? 1 : 0
              );
            }
          } catch (err) {
            console.warn('[LocalServer] Failed to persist research_run:', err);
          }
        };

        try {
          await streamDeepResearch({
            query,
            bookIds,
            bookTitles,
            spoilerFree,
            clarifications: body.clarifications,
            previousBrief,
            previousReferences,
            surgicalPatch: body.surgical_patch !== false,
            signal: ac.signal,
            onEvent: (event: ResearchStreamEvent) => {
              if (event.type === 'plan' && Array.isArray(event.plan)) {
                event.plan.forEach((q, idx) => {
                  trackedTasks.set(idx + 1, {
                    id: idx + 1,
                    question: q,
                    done: false,
                    sourceCount: 0,
                    steps: [],
                  });
                });
              } else if (event.type === 'sub_task_start' && event.task_id) {
                if (!trackedTasks.has(event.task_id)) {
                  trackedTasks.set(event.task_id, {
                    id: event.task_id,
                    question: event.question || '',
                    done: false,
                    sourceCount: 0,
                    steps: [],
                  });
                }
              } else if (event.type === 'sub_task_step' && event.task_id && event.step) {
                const t = trackedTasks.get(event.task_id);
                if (t) t.steps.push(event.step);
              } else if (event.type === 'sub_task_done' && event.task_id) {
                const prev = trackedTasks.get(event.task_id);
                trackedTasks.set(event.task_id, {
                  id: event.task_id,
                  question: event.question || prev?.question || '',
                  done: true,
                  sourceCount: Array.isArray(event.source_indices) ? event.source_indices.length : 0,
                  finding: event.finding,
                  steps: prev?.steps || [],
                });
              } else if (event.type === 'references' && Array.isArray(event.references)) {
                latestRefs = event.references;
              } else if (event.type === 'delta' && event.delta) {
                accumulatedBrief += event.delta;
              } else if (event.type === 'patch' && event.patched_brief) {
                accumulatedBrief = event.patched_brief;
              } else if (event.type === 'done') {
                persistResearchRun();
                event = { ...event, run_id: runId };
              }

              if (!res.writableEnded && !ac.signal.aborted) {
                res.write(`data: ${JSON.stringify(event)}\n\n`);
              }
            },
          });
        } catch (err: any) {
          if (!ac.signal.aborted && err?.name !== 'AbortError' && !res.writableEnded) {
            res.write(
              `data: ${JSON.stringify({ type: 'delta', delta: `\n\n_Research error: ${err?.message || String(err)}_` })}\n\n`
            );
            res.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`);
          }
        } finally {
          req.off('close', onClose);
          res.off('close', onClose);
        }

        if (!res.writableEnded && !ac.signal.aborted) {
          res.end();
        }
        return;
      }

      if (req.method === 'POST' && (pathname === '/chat/stream' || pathname === '/chat')) {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          ...corsHeaders(req),
        });

        const ac = new AbortController();
        const onClose = () => {
          if (!res.writableEnded) ac.abort();
        };
        req.on('close', onClose);
        res.on('close', onClose);

        try {
          await streamChatAgent({
            sessionId: body.session_id || '',
            bookId: body.book_id || '',
            userQuery: body.query || body.user_query || body.message || '',
            spoilerFree: Boolean(body.spoiler_free),
            userMessageId: body.user_message_id,
            userMessageText: body.user_message_text,
            userRefsJson: body.user_refs_json,
            assistantMessageId: body.assistant_message_id,
            signal: ac.signal,
            onDelta: (delta) => {
              if (!res.writableEnded && !ac.signal.aborted) {
                res.write(`data: ${JSON.stringify({ delta })}\n\n`);
              }
            },
            onReferences: (refs) => {
              if (!res.writableEnded && !ac.signal.aborted) {
                res.write(`data: ${JSON.stringify({ references: refs })}\n\n`);
              }
            },
          });
        } catch (err: any) {
          if (!ac.signal.aborted && err?.name !== 'AbortError' && !res.writableEnded) {
            res.write(
              `data: ${JSON.stringify({ delta: `\n\n_Error: ${err?.message || String(err)}_` })}\n\n`
            );
          }
        } finally {
          req.off('close', onClose);
          res.off('close', onClose);
        }

        if (!res.writableEnded && !ac.signal.aborted) {
          res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
          res.end();
        }
        return;
      }

      // Collections CRUD & book membership
      if (pathname === '/collections') {
        if (req.method === 'GET') {
          const rows = db.prepare(`SELECT * FROM collections ORDER BY name COLLATE NOCASE ASC`).all() as any[];
          const links = db
            .prepare(`SELECT collection_id, book_id FROM collection_books`)
            .all() as { collection_id: string; book_id: string }[];
          const byCol = new Map<string, string[]>();
          for (const l of links) {
            const list = byCol.get(l.collection_id) || [];
            list.push(l.book_id);
            byCol.set(l.collection_id, list);
          }
          const collections = rows.map((c) => {
            const bookIds = byCol.get(c.id) || [];
            return { ...c, book_count: bookIds.length, book_ids: bookIds };
          });
          return sendJson(req, res, 200, { collections });
        }
        if (req.method === 'POST') {
          const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
          const name = String(body.name || '').trim();
          if (!name) return sendJson(req, res, 400, { error: 'Collection name is required' });
          const id = crypto.randomUUID();
          db.prepare(`INSERT INTO collections (id, name, description, color) VALUES (?, ?, ?, ?)`).run(
            id,
            name,
            String(body.description || ''),
            String(body.color || '')
          );
          const created = db.prepare(`SELECT * FROM collections WHERE id = ?`).get(id) as any;
          return sendJson(req, res, 201, { ...created, book_count: 0, book_ids: [] });
        }
      }

      const collectionMatch = pathname.match(/^\/collections\/([^/]+)(\/books(?:\/([^/]+))?)?$/);
      if (collectionMatch) {
        const colId = decodeURIComponent(collectionMatch[1]);
        const isBooks = Boolean(collectionMatch[2]);
        const targetBookId = collectionMatch[3] ? decodeURIComponent(collectionMatch[3]) : '';

        if (!isBooks && (req.method === 'PATCH' || req.method === 'PUT')) {
          const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
          const existing = db.prepare(`SELECT * FROM collections WHERE id = ?`).get(colId) as any;
          if (!existing) return sendJson(req, res, 404, { error: 'Collection not found' });
          const name = body.name !== undefined ? String(body.name).trim() : existing.name;
          if (!name) return sendJson(req, res, 400, { error: 'Collection name cannot be empty' });
          const description = body.description !== undefined ? String(body.description) : existing.description;
          const color = body.color !== undefined ? String(body.color) : existing.color;
          db.prepare(
            `UPDATE collections SET name = ?, description = ?, color = ?, updated_at = datetime('now') WHERE id = ?`
          ).run(name, description, color, colId);
          const updated = db.prepare(`SELECT * FROM collections WHERE id = ?`).get(colId) as any;
          const bookIds = (
            db.prepare(`SELECT book_id FROM collection_books WHERE collection_id = ?`).all(colId) as { book_id: string }[]
          ).map((r) => r.book_id);
          return sendJson(req, res, 200, { ...updated, book_count: bookIds.length, book_ids: bookIds });
        }

        if (!isBooks && req.method === 'DELETE') {
          const result = db.prepare(`DELETE FROM collections WHERE id = ?`).run(colId);
          if (result.changes === 0) return sendJson(req, res, 404, { error: 'Collection not found' });
          db.prepare(
            `INSERT INTO sync_tombstones (entity_type, entity_id, deleted_at) VALUES ('collection', ?, datetime('now'))
             ON CONFLICT(entity_type, entity_id) DO UPDATE SET deleted_at = excluded.deleted_at`
          ).run(colId);
          res.writeHead(204, corsHeaders(req));
          res.end();
          return;
        }

        if (isBooks && !targetBookId && req.method === 'POST') {
          const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
          const bookIds: string[] = Array.isArray(body.book_ids)
            ? body.book_ids.filter(Boolean)
            : body.book_id
              ? [String(body.book_id)]
              : [];
          const col = db.prepare(`SELECT id FROM collections WHERE id = ?`).get(colId);
          if (!col) return sendJson(req, res, 404, { error: 'Collection not found' });
          const insert = db.prepare(
            `INSERT OR IGNORE INTO collection_books (collection_id, book_id) VALUES (?, ?)`
          );
          const tx = db.transaction(() => {
            for (const bid of bookIds) insert.run(colId, bid);
          });
          tx();
          const updatedIds = (
            db.prepare(`SELECT book_id FROM collection_books WHERE collection_id = ?`).all(colId) as { book_id: string }[]
          ).map((r) => r.book_id);
          return sendJson(req, res, 200, { collection_id: colId, book_ids: updatedIds, book_count: updatedIds.length });
        }

        if (isBooks && targetBookId && req.method === 'DELETE') {
          db.prepare(`DELETE FROM collection_books WHERE collection_id = ? AND book_id = ?`).run(colId, targetBookId);
          res.writeHead(204, corsHeaders(req));
          res.end();
          return;
        }
      }

      // Reading sessions & heatmap stats
      if (req.method === 'POST' && pathname === '/reading-sessions') {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const bookId = String(body.book_id || '').trim();
        const duration = Math.max(0, Math.round(Number(body.duration_seconds || 0)));
        const day = String(body.day || '').trim();
        if (!bookId || duration <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
          return sendJson(req, res, 400, { error: 'Invalid reading session payload' });
        }
        const id = crypto.randomUUID();
        const nowIso = new Date().toISOString();
        const parseProgress = (v: unknown): number | null => {
          if (v === null || v === undefined || v === '') return null;
          const n = Number(v);
          return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : null;
        };
        const startProgress = parseProgress(body.start_progress);
        const endProgress = parseProgress(body.end_progress);
        db.prepare(
          `INSERT INTO reading_sessions (id, book_id, started_at, ended_at, duration_seconds, day, start_progress, end_progress)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(id, bookId, String(body.started_at || nowIso), String(body.ended_at || nowIso), duration, day, startProgress, endProgress);
        return sendJson(req, res, 201, {
          id,
          book_id: bookId,
          duration_seconds: duration,
          day,
          start_progress: startProgress,
          end_progress: endProgress,
        });
      }

      if (req.method === 'GET' && pathname === '/stats/heatmap') {
        const daysParam = Math.min(730, Math.max(7, Number(url.searchParams.get('days') || 365)));
        const rows = db
          .prepare(
            `SELECT day, SUM(duration_seconds) as duration_seconds, COUNT(DISTINCT book_id) as books_count
             FROM reading_sessions
             GROUP BY day
             ORDER BY day ASC`
          )
          .all() as { day: string; duration_seconds: number; books_count: number }[];

        const totalSeconds = rows.reduce((sum, r) => sum + Number(r.duration_seconds || 0), 0);
        const daySet = new Set(rows.filter((r) => r.duration_seconds > 0).map((r) => r.day));

        const fmtLocalDay = (d: Date) => {
          const y = d.getFullYear();
          const m = String(d.getMonth() + 1).padStart(2, '0');
          const da = String(d.getDate()).padStart(2, '0');
          return `${y}-${m}-${da}`;
        };

        // Compute current streak (ending today or yesterday)
        let currentStreak = 0;
        const cursor = new Date();
        if (!daySet.has(fmtLocalDay(cursor))) {
          cursor.setDate(cursor.getDate() - 1);
        }
        while (daySet.has(fmtLocalDay(cursor))) {
          currentStreak++;
          cursor.setDate(cursor.getDate() - 1);
        }

        // Compute longest streak across all recorded days
        const sortedDays = Array.from(daySet).sort();
        let longestStreak = 0;
        let run = 0;
        let prevTime: number | null = null;
        for (const ds of sortedDays) {
          const [y, m, d] = ds.split('-').map(Number);
          const t = new Date(y, m - 1, d).getTime();
          if (prevTime !== null && Math.round((t - prevTime) / 86400000) === 1) {
            run++;
          } else {
            run = 1;
          }
          if (run > longestStreak) longestStreak = run;
          prevTime = t;
        }

        // Slice to requested trailing window
        const cutoff = new Date();
        cutoff.setDate(cutoff.getDate() - daysParam + 1);
        const cutoffStr = fmtLocalDay(cutoff);
        const windowDays = rows.filter((r) => r.day >= cutoffStr);

        return sendJson(req, res, 200, {
          days: windowDays,
          total_seconds: totalSeconds,
          current_streak: currentStreak,
          longest_streak: longestStreak,
        });
      }

      sendJson(req, res, 404, { error: `Route not found: ${req.method} ${pathname}` });
    } catch (err: any) {
      console.error('[LocalServer]', err);
      sendJson(req, res, 500, { error: err?.message || 'Internal server error' });
    }
  });

  return new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        boundPort = addr.port;
        resolve(addr.port);
      } else {
        reject(new Error('Failed to bind local server'));
      }
    });
    server.on('error', reject);
  });
}
