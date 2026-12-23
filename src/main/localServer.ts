import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { getDb, getUploadsDir } from './db';
import { extractBookMetadata, processBookJob } from './ingestion';
import { streamChatAgent } from './agent';
import { searchLibrary } from './search';
import { embedQuery } from './embeddings';
import { getMcpStatus, saveMcpConfig, startMcpServer, stopMcpServer } from './mcpServer';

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
          return sendJson(req, res, 200, created);
        }
      }
      const annDeleteMatch = pathname.match(/^\/annotations\/([^/]+)$/);
      if (annDeleteMatch && req.method === 'DELETE') {
        db.prepare(`DELETE FROM annotations WHERE id = ?`).run(decodeURIComponent(annDeleteMatch[1]));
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

      // Streaming Chat SSE
      if (req.method === 'POST' && (pathname === '/chat/stream' || pathname === '/chat')) {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          ...corsHeaders(req),
        });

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
            onDelta: (delta) => {
              res.write(`data: ${JSON.stringify({ delta })}\n\n`);
            },
            onReferences: (refs) => {
              res.write(`data: ${JSON.stringify({ references: refs })}\n\n`);
            },
          });
        } catch (err: any) {
          res.write(
            `data: ${JSON.stringify({ delta: `\n\n_Error: ${err?.message || String(err)}_` })}\n\n`
          );
        }

        res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
        res.end();
        return;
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
