import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { getDb } from './db';

const CLOUD_API_URL = 'https://api.gnoril.com';

export interface CloudSyncSummary {
  uploadedBooks: number;
  uploadedEmbeddings: number;
  syncedAt: string;
}

function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const data = fs.readFileSync(filePath);
  hash.update(data);
  return hash.digest('hex');
}

function resolveBookPath(fileUrl: string): string | null {
  if (!fileUrl) return null;
  if (fileUrl.startsWith('file://')) {
    try {
      return decodeURIComponent(new URL(fileUrl).pathname);
    } catch {
      return fileUrl.replace(/^file:\/\//, '');
    }
  }
  if (fs.existsSync(fileUrl)) return fileUrl;
  const dataDir = path.join(app.getPath('userData'), 'gnoril-data');
  const relCandidate = path.join(dataDir, fileUrl.replace(/^\/+/, ''));
  if (fs.existsSync(relCandidate)) return relCandidate;
  return null;
}

export async function syncWithGnorilCloud(token: string): Promise<CloudSyncSummary> {
  if (!token) {
    throw new Error('Sign in with Gnoril Cloud first.');
  }

  const headers: Record<string, string> = {
    'X-Session-Token': token,
    'Content-Type': 'application/json',
  };

  // 1. Fetch remote manifest
  const manifestRes = await fetch(`${CLOUD_API_URL}/v1/sync/manifest`, { headers });
  if (!manifestRes.ok) {
    throw new Error(`Cloud manifest failed (${manifestRes.status})`);
  }
  const manifestData = (await manifestRes.json()) as {
    books?: { content_hash: string }[];
  };
  const remoteHashes = new Set((manifestData.books || []).map((b) => b.content_hash));

  const db = getDb();
  const localBooks = db
    .prepare(
      `SELECT id, title, author, file_url, file_type, content_hash FROM books`
    )
    .all() as {
    id: string;
    title: string;
    author: string;
    file_url: string;
    file_type: string;
    content_hash: string | null;
  }[];

  const hashByLocalId = new Map<string, string>();
  const bookSizeByHash = new Map<string, number>();
  let uploadedBooks = 0;
  let uploadedEmbeddings = 0;

  // 2. Upload missing books and their chunk embeddings via S3 presigned URLs
  for (const book of localBooks) {
    const filePath = resolveBookPath(book.file_url);
    let hash = (book.content_hash || '').trim();
    if (!hash && filePath && fs.existsSync(filePath)) {
      try {
        hash = sha256File(filePath);
      } catch {
        continue;
      }
    }
    if (!hash) continue;
    hashByLocalId.set(book.id, hash);
    if (filePath && fs.existsSync(filePath)) {
      try {
        bookSizeByHash.set(hash, fs.statSync(filePath).size);
      } catch {
        // ignore stat errors
      }
    }

    if (!remoteHashes.has(hash) && filePath && fs.existsSync(filePath)) {
      const presignRes = await fetch(`${CLOUD_API_URL}/v1/books/upload-url`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ content_hash: hash, file_type: book.file_type || 'epub' }),
      });
      if (presignRes.ok) {
        const { upload_url } = (await presignRes.json()) as { upload_url: string };
        const buf = fs.readFileSync(filePath);
        const putRes = await fetch(upload_url, {
          method: 'PUT',
          headers: { 'Content-Type': book.file_type === 'pdf' ? 'application/pdf' : 'application/epub+zip' },
          body: buf,
        });
        if (putRes.ok) {
          uploadedBooks += 1;
        } else {
          console.error(`[CloudSync] Book upload failed (${putRes.status}) for ${book.title}`);
        }
      }
    }

    // Export and upload per-book chunk embeddings only for books not yet on cloud
    if (!remoteHashes.has(hash)) {
      const embeddedChunks = db
        .prepare(
          `SELECT chunk_id, chapter_name, text, coordinates_json, embedding
           FROM chunks WHERE book_id = ? AND embedding IS NOT NULL ORDER BY chunk_id ASC`
        )
        .all(book.id) as {
        chunk_id: number;
        chapter_name: string;
        text: string;
        coordinates_json: string;
        embedding: Buffer;
      }[];

      if (embeddedChunks.length > 0) {
        const embPresignRes = await fetch(`${CLOUD_API_URL}/v1/books/upload-url`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ content_hash: hash, file_type: 'embeddings' }),
        });
        if (embPresignRes.ok) {
          const { upload_url } = (await embPresignRes.json()) as { upload_url: string };
          const payload = JSON.stringify({
            content_hash: hash,
            model: 'Xenova/jina-embeddings-v2-small-en',
            chunks: embeddedChunks.map((c) => ({
              chunk_id: c.chunk_id,
              chapter_name: c.chapter_name,
              text: c.text,
              coordinates_json: c.coordinates_json,
              embedding_b64: c.embedding.toString('base64'),
            })),
          });
          const putEmbRes = await fetch(upload_url, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
          });
          if (putEmbRes.ok) {
            uploadedEmbeddings += 1;
          } else {
            console.error(`[CloudSync] Embeddings upload failed (${putEmbRes.status}) for ${book.title}`);
          }
        }
      }
    }
  }

  // 3. Push state (progress, annotations, collections)
  const progressRows = db
    .prepare(`SELECT book_id, progress_percent, last_read_at FROM reading_progress`)
    .all() as { book_id: string; progress_percent: number; last_read_at: string }[];

  const progressByBookId = new Map(progressRows.map((p) => [p.book_id, p]));

  const books = localBooks
    .filter((b) => hashByLocalId.has(b.id))
    .map((b) => {
      const hash = hashByLocalId.get(b.id)!;
      const prog = progressByBookId.get(b.id);
      return {
        content_hash: hash,
        title: b.title || 'Untitled',
        author: b.author || '',
        file_type: b.file_type || 'epub',
        file_size: bookSizeByHash.get(hash) ?? 0,
        progress_percent: prog?.progress_percent ?? 0,
        last_opened_at: prog?.last_read_at || new Date().toISOString(),
      };
    });

  const progress = progressRows
    .filter((p) => hashByLocalId.has(p.book_id))
    .map((p) => ({
      book_hash: hashByLocalId.get(p.book_id)!,
      progress_percent: p.progress_percent,
      last_opened_at: p.last_read_at,
    }));

  const annotationRows = db
    .prepare(`SELECT id, book_id, chapter_title, text, note, color, created_at FROM annotations`)
    .all() as {
    id: string;
    book_id: string;
    chapter_title: string;
    text: string;
    note: string;
    color: string;
    created_at: string;
  }[];

  const annotations = annotationRows
    .filter((a) => hashByLocalId.has(a.book_id))
    .map((a) => ({
      id: a.id,
      book_hash: hashByLocalId.get(a.book_id)!,
      chapter_title: a.chapter_title,
      text: a.text,
      note: a.note,
      color: a.color,
      created_at: a.created_at,
    }));

  const collectionRows = db
    .prepare(`SELECT id, name, created_at FROM collections`)
    .all() as { id: string; name: string; created_at: string }[];

  const colBookRows = db
    .prepare(`SELECT collection_id, book_id FROM collection_books`)
    .all() as { collection_id: string; book_id: string }[];

  const collections = collectionRows.map((c) => ({
    id: c.id,
    name: c.name,
    book_hashes: colBookRows
      .filter((cb) => cb.collection_id === c.id && hashByLocalId.has(cb.book_id))
      .map((cb) => hashByLocalId.get(cb.book_id)!),
    created_at: c.created_at,
  }));

  const bookmarkRows = db
    .prepare(`SELECT id, book_id, label, chapter_title, progress_percent, created_at FROM bookmarks`)
    .all() as {
    id: string;
    book_id: string;
    label: string;
    chapter_title: string;
    progress_percent: number;
    created_at: string;
  }[];

  const bookmarks = bookmarkRows
    .filter((bm) => hashByLocalId.has(bm.book_id))
    .map((bm) => ({
      id: bm.id,
      book_hash: hashByLocalId.get(bm.book_id)!,
      label: bm.label,
      chapter_title: bm.chapter_title,
      progress_percent: bm.progress_percent,
      created_at: bm.created_at,
    }));

  const sessionRows = db
    .prepare(`SELECT id, book_id, duration_seconds, day, started_at FROM reading_sessions`)
    .all() as {
    id: string;
    book_id: string;
    duration_seconds: number;
    day: string;
    started_at: string;
  }[];

  const reading_sessions = sessionRows
    .filter((s) => hashByLocalId.has(s.book_id))
    .map((s) => ({
      id: s.id,
      book_hash: hashByLocalId.get(s.book_id)!,
      duration_seconds: s.duration_seconds,
      day: s.day,
      created_at: s.started_at,
    }));

  const chatSessionRows = db
    .prepare(`SELECT id, book_id, title, created_at FROM chat_sessions`)
    .all() as { id: string; book_id: string; title: string; created_at: string }[];

  const chat_sessions = chatSessionRows.map((cs) => ({
    id: cs.id,
    book_hash: hashByLocalId.get(cs.book_id) || '',
    title: cs.title || '',
    created_at: cs.created_at,
  }));

  const chatMessageRows = db
    .prepare(`SELECT id, session_id, role, content, refs_json, created_at FROM chat_messages`)
    .all() as {
    id: string;
    session_id: string;
    role: string;
    content: string;
    refs_json: string;
    created_at: string;
  }[];

  const chat_messages = chatMessageRows.map((cm) => ({
    id: cm.id,
    session_id: cm.session_id,
    role: cm.role,
    content: cm.content,
    citations_json: cm.refs_json || '[]',
    created_at: cm.created_at,
  }));

  let reader_preferences: Record<string, unknown> | undefined;
  try {
    const us = db
      .prepare(`SELECT theme, reader_config_json FROM user_settings LIMIT 1`)
      .get() as { theme: string; reader_config_json: string } | undefined;
    if (us) {
      let cfg: Record<string, unknown> = {};
      try {
        cfg = JSON.parse(us.reader_config_json || '{}');
      } catch {
        cfg = {};
      }
      reader_preferences = {
        theme_mode: us.theme || 'dark',
        palette_id: String(cfg.paletteId || cfg.palette_id || 'charcoal'),
        font_family: String(cfg.fontFamily || cfg.font_family || 'serif'),
        font_size: Number(cfg.fontSize || cfg.font_size || 18),
        line_height: Number(cfg.lineHeight || cfg.line_height || 1.6),
      };
    }
  } catch {
    // ignore missing settings
  }

  let tombstones: { entity_type: string; entity_id: string }[] = [];
  try {
    tombstones = db
      .prepare(`SELECT entity_type, entity_id FROM sync_tombstones`)
      .all() as { entity_type: string; entity_id: string }[];
  } catch {
    tombstones = [];
  }

  const stateRes = await fetch(`${CLOUD_API_URL}/v1/sync/state`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      books,
      progress,
      annotations,
      bookmarks,
      collections,
      reading_sessions,
      chat_sessions,
      chat_messages,
      reader_preferences,
      tombstones,
    }),
  });
  if (!stateRes.ok) {
    throw new Error(`Cloud state sync failed (${stateRes.status})`);
  }

  // 4. Pull remote state (two-way merge into local SQLite)
  try {
    const pullRes = await fetch(`${CLOUD_API_URL}/v1/sync/state`, { headers });
    if (pullRes.ok) {
      const remote = (await pullRes.json()) as {
        books?: {
          content_hash: string;
          title: string;
          author: string;
          file_type: string;
          progress_percent: number;
          last_opened_at: string;
        }[];
        annotations?: {
          id: string;
          book_hash: string;
          chapter_title: string;
          text: string;
          note: string;
          color: string;
          created_at: string;
        }[];
        bookmarks?: {
          id: string;
          book_hash: string;
          label: string;
          chapter_title: string;
          progress_percent: number;
          created_at: string;
        }[];
        reading_sessions?: {
          id: string;
          book_hash: string;
          duration_seconds: number;
          day: string;
          created_at: string;
        }[];
        tombstones?: {
          entity_type: string;
          entity_id: string;
          deleted_at?: string;
        }[];
      };

      const deletedBookHashes = new Set(
        (remote.tombstones || [])
          .filter((t) => t.entity_type === 'book')
          .map((t) => t.entity_id)
      );

      // Apply incoming tombstones first
      for (const t of remote.tombstones || []) {
        if (!t.entity_type || !t.entity_id) continue;
        try {
          db.prepare(
            `INSERT OR IGNORE INTO sync_tombstones (entity_type, entity_id, deleted_at) VALUES (?, ?, ?)`
          ).run(t.entity_type, t.entity_id, t.deleted_at || new Date().toISOString());
        } catch {
          // ignore if schema differs
        }
        if (t.entity_type === 'annotation') {
          db.prepare(`DELETE FROM annotations WHERE id = ?`).run(t.entity_id);
        } else if (t.entity_type === 'bookmark') {
          db.prepare(`DELETE FROM bookmarks WHERE id = ?`).run(t.entity_id);
        } else if (t.entity_type === 'collection') {
          db.prepare(`DELETE FROM collections WHERE id = ?`).run(t.entity_id);
        } else if (t.entity_type === 'book') {
          const target = db
            .prepare(`SELECT id FROM books WHERE content_hash = ?`)
            .get(t.entity_id) as { id: string } | undefined;
          if (target) {
            try {
              db.prepare(`DELETE FROM chunks_fts WHERE book_id = ?`).run(target.id);
            } catch {
              // ignore
            }
            db.prepare(`DELETE FROM books WHERE id = ?`).run(target.id);
          }
        }
      }

      const localIdByHash = new Map<string, string>();
      for (const [id, h] of hashByLocalId.entries()) {
        if (!deletedBookHashes.has(h)) localIdByHash.set(h, id);
      }
      const localTitleKeys = new Set(
        localBooks.map((b) => `${(b.title || '').trim().toLowerCase()}::${(b.author || '').trim().toLowerCase()}`)
      );

      const dataDir = path.join(app.getPath('userData'), 'gnoril-data');
      const uploadsDir = path.join(dataDir, 'uploads');
      if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

      for (const rb of remote.books || []) {
        const titleKey = `${(rb.title || '').trim().toLowerCase()}::${(rb.author || '').trim().toLowerCase()}`;
        if (
          !rb.content_hash ||
          deletedBookHashes.has(rb.content_hash) ||
          localIdByHash.has(rb.content_hash) ||
          localTitleKeys.has(titleKey)
        ) {
          continue;
        }
        const dlRes = await fetch(`${CLOUD_API_URL}/v1/books/download-url`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ content_hash: rb.content_hash, file_type: rb.file_type || 'epub' }),
        });
        if (!dlRes.ok) continue;
        const { download_url } = (await dlRes.json()) as { download_url: string };
        const fileRes = await fetch(download_url);
        if (!fileRes.ok) continue;
        const ext = rb.file_type === 'pdf' ? 'pdf' : 'epub';
        const safeName = `${rb.content_hash}.${ext}`;
        fs.writeFileSync(path.join(uploadsDir, safeName), Buffer.from(await fileRes.arrayBuffer()));
        const newBookId = crypto.randomUUID();
        db.prepare(
          `INSERT INTO books (id, title, author, file_url, file_type, content_hash, last_opened_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(
          newBookId,
          rb.title || 'Untitled',
          rb.author || '',
          `/uploads/${safeName}`,
          ext,
          rb.content_hash,
          rb.last_opened_at || new Date().toISOString()
        );
        localIdByHash.set(rb.content_hash, newBookId);

        // Also pull pre-computed chunk embeddings if available so we don't re-index
        try {
          const embDlRes = await fetch(`${CLOUD_API_URL}/v1/books/download-url`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ content_hash: rb.content_hash, file_type: 'embeddings' }),
          });
          if (embDlRes.ok) {
            const { download_url: embUrl } = (await embDlRes.json()) as { download_url: string };
            const embFileRes = await fetch(embUrl);
            if (embFileRes.ok) {
              const embData = (await embFileRes.json()) as {
                chunks?: {
                  chunk_id: number;
                  chapter_name: string;
                  text: string;
                  coordinates_json: string;
                  embedding_b64: string;
                }[];
              };
              const insertChunk = db.prepare(
                `INSERT OR IGNORE INTO chunks (book_id, chunk_id, chapter_name, text, coordinates_json, embedding)
                 VALUES (?, ?, ?, ?, ?, ?)`
              );
              const insertFts = db.prepare(
                `INSERT INTO chunks_fts (book_id, chunk_id, chapter_name, text) VALUES (?, ?, ?, ?)`
              );
              for (const ch of embData.chunks || []) {
                const res = insertChunk.run(
                  newBookId,
                  ch.chunk_id,
                  ch.chapter_name || '',
                  ch.text || '',
                  ch.coordinates_json || '{}',
                  ch.embedding_b64 ? Buffer.from(ch.embedding_b64, 'base64') : null
                );
                if (res.changes > 0) {
                  try {
                    insertFts.run(newBookId, ch.chunk_id, ch.chapter_name || '', ch.text || '');
                  } catch {
                    // ignore FTS errors
                  }
                }
              }
            }
          }
        } catch {
          // non-fatal if embeddings blob doesn't exist yet
        }
      }

      // Apply Last-Write-Wins reading_progress updates from remote books
      for (const rb of remote.books || []) {
        const bookId = localIdByHash.get(rb.content_hash);
        if (!bookId || !rb.last_opened_at) continue;
        const incomingTs = Date.parse(rb.last_opened_at) || 0;
        const localProg = db
          .prepare(`SELECT progress_percent, last_read_at FROM reading_progress WHERE book_id = ?`)
          .get(bookId) as { progress_percent: number; last_read_at: string } | undefined;
        const localTs = localProg?.last_read_at ? Date.parse(localProg.last_read_at) || 0 : 0;
        const pct = Math.max(0, Math.min(100, Math.round(rb.progress_percent || 0)));
        if (incomingTs > localTs && (pct > 0 || !localProg)) {
          db.prepare(
            `INSERT INTO reading_progress (book_id, progress_percent, last_read_at, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(book_id) DO UPDATE SET
               progress_percent = excluded.progress_percent,
               last_read_at = excluded.last_read_at,
               updated_at = excluded.updated_at`
          ).run(bookId, pct, rb.last_opened_at, rb.last_opened_at);
        }
      }

      for (const ann of remote.annotations || []) {
        const bookId = localIdByHash.get(ann.book_hash);
        if (!bookId || !ann.id) continue;
        db.prepare(
          `INSERT OR IGNORE INTO annotations (id, book_id, chapter_title, text, note, color, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(ann.id, bookId, ann.chapter_title || '', ann.text || '', ann.note || '', ann.color || 'yellow', ann.created_at || new Date().toISOString());
      }

      for (const bm of remote.bookmarks || []) {
        const bookId = localIdByHash.get(bm.book_hash);
        if (!bookId || !bm.id) continue;
        db.prepare(
          `INSERT OR IGNORE INTO bookmarks (id, book_id, label, chapter_title, progress_percent, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).run(bm.id, bookId, bm.label || '', bm.chapter_title || '', bm.progress_percent ?? 0, bm.created_at || new Date().toISOString());
      }

      for (const rs of remote.reading_sessions || []) {
        const bookId = localIdByHash.get(rs.book_hash);
        if (!bookId || !rs.id) continue;
        db.prepare(
          `INSERT OR IGNORE INTO reading_sessions (id, book_id, started_at, duration_seconds, day)
           VALUES (?, ?, ?, ?, ?)`
        ).run(rs.id, bookId, rs.created_at || new Date().toISOString(), rs.duration_seconds ?? 0, rs.day || '');
      }
    }
  } catch (err) {
    console.error('[CloudSync] Pull merge failed:', err);
  }

  return {
    uploadedBooks,
    uploadedEmbeddings,
    syncedAt: new Date().toISOString(),
  };
}
