import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { Bonjour, type Service } from 'bonjour-service';
import { getDb, getUploadsDir } from './db';
import { extractBookMetadata, processBookJob } from './ingestion';

export const DEFAULT_LAN_SYNC_PORT = 43116;

export interface PairedDevice {
  id: string;
  name: string;
  tokenHash: string;
  pairedAt: string;
  lastSyncAt: string | null;
}

export interface LanSyncConfig {
  enabled: boolean;
  port: number;
  devices: PairedDevice[];
}

export interface LanSyncStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  serverName: string;
  lanIps: string[];
  endpoint: string;
  pairingCode: string;
  devices: Omit<PairedDevice, 'tokenHash'>[];
  error: string | null;
}

export interface SyncManifestBook {
  id: string;
  content_hash: string;
  title: string;
  author: string;
  file_type: 'epub' | 'pdf';
  file_size: number;
  has_cover: boolean;
  progress_percent: number;
  last_opened_at: string;
  total_chunks: number;
  has_embeddings: boolean;
}

export interface SyncStatePayload {
  progress?: {
    book_hash: string;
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
    updated_at?: string;
  }[];
  bookmarks?: {
    id: string;
    book_hash: string;
    label: string;
    chapter_title: string;
    progress_percent: number;
    created_at: string;
  }[];
  collections?: {
    id: string;
    name: string;
    book_hashes: string[];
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
    deleted_at: string;
  }[];
}

let syncServer: http.Server | null = null;
let bonjourInstance: Bonjour | null = null;
let bonjourService: Service | null = null;
let activePort: number = DEFAULT_LAN_SYNC_PORT;
let lastError: string | null = null;
let currentPairingCode: string = generatePairingCode();

function generatePairingCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

function sha256Hex(input: Buffer | string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function toTimestampMs(iso?: string | null): number {
  if (!iso) return 0;
  const normalized = iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`;
  const t = Date.parse(normalized);
  return Number.isFinite(t) ? t : 0;
}

export function getLanIps(): string[] {
  const nets = os.networkInterfaces();
  const privateIps: string[] = [];
  const otherIps: string[] = [];

  for (const entries of Object.values(nets)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family !== 'IPv4' || info.internal) continue;
      if (
        info.address.startsWith('192.168.') ||
        info.address.startsWith('10.') ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(info.address)
      ) {
        privateIps.push(info.address);
      } else {
        otherIps.push(info.address);
      }
    }
  }
  return [...privateIps, ...otherIps];
}

function readSettingsObj(): { configObj: Record<string, any>; version: number } {
  const db = getDb();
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
  return { configObj, version: row?.version || 1 };
}

function writeSettingsObj(configObj: Record<string, any>, prevVersion: number): void {
  const db = getDb();
  db.prepare(
    `UPDATE user_settings SET reader_config_json = ?, version = ?, updated_at = datetime('now') WHERE user_id = 'local-user'`
  ).run(JSON.stringify(configObj), prevVersion + 1);
}

export function getLanSyncConfig(): LanSyncConfig {
  const { configObj } = readSettingsObj();
  const raw = configObj?.lanSync || {};
  const port = Number(raw.port) || DEFAULT_LAN_SYNC_PORT;
  const devices = Array.isArray(raw.devices) ? raw.devices : [];
  return {
    enabled: Boolean(raw.enabled),
    port: port >= 1024 && port <= 65535 ? port : DEFAULT_LAN_SYNC_PORT,
    devices,
  };
}

export function saveLanSyncConfig(update: Partial<LanSyncConfig>): LanSyncConfig {
  const { configObj, version } = readSettingsObj();
  const current = getLanSyncConfig();
  const nextPort = update.port !== undefined ? Number(update.port) : current.port;
  const next: LanSyncConfig = {
    enabled: update.enabled !== undefined ? Boolean(update.enabled) : current.enabled,
    port: nextPort >= 1024 && nextPort <= 65535 ? nextPort : DEFAULT_LAN_SYNC_PORT,
    devices: update.devices !== undefined ? update.devices : current.devices,
  };
  configObj.lanSync = next;
  writeSettingsObj(configObj, version);
  return next;
}

export function rotatePairingCode(): string {
  currentPairingCode = generatePairingCode();
  return currentPairingCode;
}

export function revokePairedDevice(deviceId: string): LanSyncStatus {
  const cfg = getLanSyncConfig();
  const nextDevices = cfg.devices.filter((d) => d.id !== deviceId);
  saveLanSyncConfig({ devices: nextDevices });
  return getLanSyncStatus();
}

export function getLanSyncStatus(): LanSyncStatus {
  const cfg = getLanSyncConfig();
  const running = Boolean(syncServer && syncServer.listening);
  const port = running ? activePort : cfg.port;
  const lanIps = getLanIps();
  const host = lanIps[0] || '127.0.0.1';
  return {
    enabled: cfg.enabled,
    running,
    port,
    serverName: os.hostname() || 'Gnoril Desktop',
    lanIps,
    endpoint: `http://${host}:${port}`,
    pairingCode: currentPairingCode,
    devices: cfg.devices.map(({ tokenHash: _ignored, ...rest }) => rest),
    error: lastError,
  };
}

function resolveUploadFilePath(fileUrl?: string | null): string | null {
  if (!fileUrl) return null;
  const m = fileUrl.match(/\/uploads\/([^/?#]+)/i);
  const fname = m ? path.basename(decodeURIComponent(m[1])) : path.basename(fileUrl);
  if (!fname) return null;
  const full = path.join(getUploadsDir(), fname);
  return fs.existsSync(full) ? full : null;
}

function ensureBookContentHash(book: { id: string; file_url: string; content_hash?: string }): {
  hash: string;
  filePath: string | null;
  fileSize: number;
} {
  const filePath = resolveUploadFilePath(book.file_url);
  if (!filePath) {
    return { hash: book.content_hash || '', filePath: null, fileSize: 0 };
  }
  const stat = fs.statSync(filePath);
  if (book.content_hash && book.content_hash.length === 64) {
    return { hash: book.content_hash, filePath, fileSize: stat.size };
  }
  const bytes = fs.readFileSync(filePath);
  const hash = sha256Hex(bytes);
  getDb().prepare(`UPDATE books SET content_hash = ? WHERE id = ?`).run(hash, book.id);
  return { hash, filePath, fileSize: stat.size };
}

function getAllSyncedBooks(): {
  manifest: SyncManifestBook[];
  byHash: Map<string, { id: string; filePath: string | null; coverPath: string | null; title: string; file_type: 'epub' | 'pdf' }>;
  hashById: Map<string, string>;
} {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT b.id, b.title, b.author, b.file_type, b.file_url, b.cover_image_url,
              b.content_hash, b.last_opened_at,
              COALESCE(p.progress_percent, 0) as progress_percent,
              COALESCE(p.last_read_at, b.last_opened_at) as last_read_at
       FROM books b
       LEFT JOIN reading_progress p ON p.book_id = b.id
       ORDER BY b.last_opened_at DESC`
    )
    .all() as any[];

  const chunkStatsRows = db
    .prepare(
      `SELECT book_id, COUNT(*) as total, SUM(CASE WHEN embedding IS NOT NULL THEN 1 ELSE 0 END) as emb
       FROM chunks GROUP BY book_id`
    )
    .all() as { book_id: string; total: number; emb: number }[];
  const chunkStats = new Map(chunkStatsRows.map((r) => [r.book_id, r]));

  const manifest: SyncManifestBook[] = [];
  const byHash = new Map<string, { id: string; filePath: string | null; coverPath: string | null; title: string; file_type: 'epub' | 'pdf' }>();
  const hashById = new Map<string, string>();

  for (const r of rows) {
    const { hash, filePath, fileSize } = ensureBookContentHash(r);
    if (!hash || !filePath) continue;

    const coverPath = resolveUploadFilePath(r.cover_image_url);
    const cs = chunkStats.get(r.id);
    const fileType: 'epub' | 'pdf' = r.file_type === 'pdf' ? 'pdf' : 'epub';
    const lastTs =
      toTimestampMs(r.last_read_at) >= toTimestampMs(r.last_opened_at)
        ? r.last_read_at || r.last_opened_at
        : r.last_opened_at;

    manifest.push({
      id: r.id,
      content_hash: hash,
      title: r.title,
      author: r.author || 'Unknown Author',
      file_type: fileType,
      file_size: fileSize,
      has_cover: Boolean(coverPath),
      progress_percent: Number(r.progress_percent || 0),
      last_opened_at: lastTs || new Date().toISOString(),
      total_chunks: Number(cs?.total || 0),
      has_embeddings: Number(cs?.emb || 0) > 0,
    });
    byHash.set(hash, { id: r.id, filePath, coverPath, title: r.title, file_type: fileType });
    hashById.set(r.id, hash);
  }

  return { manifest, byHash, hashById };
}

function buildCanonicalState(hashById: Map<string, string>): Required<SyncStatePayload> {
  const db = getDb();

  const progRows = db
    .prepare(
      `SELECT b.id as book_id, COALESCE(p.progress_percent, 0) as progress_percent,
              COALESCE(p.last_read_at, b.last_opened_at) as last_opened_at
       FROM books b LEFT JOIN reading_progress p ON p.book_id = b.id`
    )
    .all() as any[];
  const progress = progRows
    .map((r) => {
      const h = hashById.get(r.book_id);
      if (!h) return null;
      return {
        book_hash: h,
        progress_percent: Number(r.progress_percent || 0),
        last_opened_at: r.last_opened_at || new Date().toISOString(),
      };
    })
    .filter(Boolean) as Required<SyncStatePayload>['progress'];

  const annRows = db
    .prepare(`SELECT id, book_id, chapter_title, text, note, color, created_at, updated_at FROM annotations`)
    .all() as any[];
  const annotations = annRows
    .map((r) => {
      const h = hashById.get(r.book_id);
      if (!h || !r.text) return null;
      return {
        id: r.id,
        book_hash: h,
        chapter_title: r.chapter_title || '',
        text: r.text,
        note: r.note || '',
        color: r.color || 'rgba(255, 220, 120, 0.55)',
        created_at: r.created_at || new Date().toISOString(),
        updated_at: r.updated_at || r.created_at || new Date().toISOString(),
      };
    })
    .filter(Boolean) as Required<SyncStatePayload>['annotations'];

  const bmRows = db
    .prepare(`SELECT id, book_id, label, chapter_title, progress_percent, created_at FROM bookmarks`)
    .all() as any[];
  const bookmarks = bmRows
    .map((r) => {
      const h = hashById.get(r.book_id);
      if (!h) return null;
      return {
        id: r.id,
        book_hash: h,
        label: r.label || '',
        chapter_title: r.chapter_title || '',
        progress_percent: Number(r.progress_percent || 0),
        created_at: r.created_at || new Date().toISOString(),
      };
    })
    .filter(Boolean) as Required<SyncStatePayload>['bookmarks'];

  const colRows = db.prepare(`SELECT id, name, created_at FROM collections`).all() as any[];
  const colLinks = db.prepare(`SELECT collection_id, book_id FROM collection_books`).all() as {
    collection_id: string;
    book_id: string;
  }[];
  const linksByCol = new Map<string, string[]>();
  for (const l of colLinks) {
    const h = hashById.get(l.book_id);
    if (!h) continue;
    const arr = linksByCol.get(l.collection_id) || [];
    arr.push(h);
    linksByCol.set(l.collection_id, arr);
  }
  const collections = colRows.map((c) => ({
    id: c.id,
    name: c.name,
    book_hashes: linksByCol.get(c.id) || [],
    created_at: c.created_at || new Date().toISOString(),
  }));

  const sessRows = db
    .prepare(`SELECT id, book_id, duration_seconds, day, started_at FROM reading_sessions`)
    .all() as any[];
  const reading_sessions = sessRows
    .map((r) => {
      const h = hashById.get(r.book_id);
      if (!h) return null;
      return {
        id: r.id,
        book_hash: h,
        duration_seconds: Number(r.duration_seconds || 0),
        day: r.day,
        created_at: r.started_at || new Date().toISOString(),
      };
    })
    .filter(Boolean) as Required<SyncStatePayload>['reading_sessions'];

  const tombstones = db
    .prepare(`SELECT entity_type, entity_id, deleted_at FROM sync_tombstones ORDER BY deleted_at DESC LIMIT 1000`)
    .all() as Required<SyncStatePayload>['tombstones'];

  return { progress, annotations, bookmarks, collections, reading_sessions, tombstones };
}

function mergeIncomingState(payload: SyncStatePayload, byHash: Map<string, { id: string }>): void {
  const db = getDb();

  db.transaction(() => {
    // 0. Apply incoming tombstones (deletions propagate cleanly)
    for (const t of payload.tombstones || []) {
      if (!t.entity_type || !t.entity_id) continue;
      db.prepare(
        `INSERT INTO sync_tombstones (entity_type, entity_id, deleted_at)
         VALUES (?, ?, ?)
         ON CONFLICT(entity_type, entity_id) DO UPDATE SET
           deleted_at = CASE WHEN excluded.deleted_at > sync_tombstones.deleted_at THEN excluded.deleted_at ELSE sync_tombstones.deleted_at END`
      ).run(t.entity_type, t.entity_id, t.deleted_at || new Date().toISOString());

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
          db.prepare(`DELETE FROM chunks_fts WHERE book_id = ?`).run(target.id);
          db.prepare(`DELETE FROM books WHERE id = ?`).run(target.id);
        }
      }
    }

    const tombstoneRows = db.prepare(`SELECT entity_type, entity_id FROM sync_tombstones`).all() as {
      entity_type: string;
      entity_id: string;
    }[];
    const deletedSet = new Set(tombstoneRows.map((r) => `${r.entity_type}:${r.entity_id}`));

    // 1. Progress (Last-Write-Wins by timestamp)
    for (const p of payload.progress || []) {
      const book = byHash.get(p.book_hash);
      if (!book) continue;
      const existing = db
        .prepare(
          `SELECT COALESCE(p.progress_percent, 0) as progress_percent,
                  COALESCE(p.last_read_at, b.last_opened_at) as last_read_at
           FROM books b LEFT JOIN reading_progress p ON p.book_id = b.id
           WHERE b.id = ?`
        )
        .get(book.id) as { progress_percent: number; last_read_at: string } | undefined;

      const incomingTs = toTimestampMs(p.last_opened_at);
      const localTs = toTimestampMs(existing?.last_read_at);
      const incomingPct = Math.max(0, Math.min(100, Math.round(Number(p.progress_percent || 0))));

      if (incomingTs > localTs && (incomingPct > 0 || (existing?.progress_percent || 0) === 0)) {
        db.prepare(
          `INSERT INTO reading_progress (book_id, user_id, current_cfi, progress_percent, scale, last_read_at, updated_at)
           VALUES (?, 'local-user', '', ?, 1.0, ?, datetime('now'))
           ON CONFLICT(book_id) DO UPDATE SET
             progress_percent = excluded.progress_percent,
             last_read_at = excluded.last_read_at,
             updated_at = datetime('now')`
        ).run(book.id, incomingPct, p.last_opened_at);
        db.prepare(`UPDATE books SET last_opened_at = ? WHERE id = ?`).run(p.last_opened_at, book.id);
      }
    }

    // 2. Annotations (union by ID + LWW note/color updates + tombstone-aware)
    for (const a of payload.annotations || []) {
      const book = byHash.get(a.book_hash);
      if (!book || !a.text?.trim()) continue;
      if (deletedSet.has(`annotation:${a.id}`)) continue;
      const dup = db
        .prepare(`SELECT id, updated_at, created_at FROM annotations WHERE id = ? OR (book_id = ? AND text = ?) LIMIT 1`)
        .get(a.id, book.id, a.text) as { id: string; updated_at?: string; created_at?: string } | undefined;
      if (dup) {
        const incomingTs = toTimestampMs(a.updated_at || a.created_at);
        const localTs = toTimestampMs(dup.updated_at || dup.created_at);
        if (incomingTs > localTs) {
          db.prepare(
            `UPDATE annotations SET note = ?, color = ?, updated_at = ? WHERE id = ?`
          ).run(a.note || '', a.color || 'rgba(255, 220, 120, 0.55)', a.updated_at || new Date().toISOString(), dup.id);
        }
        continue;
      }
      const ts = a.created_at || new Date().toISOString();
      db.prepare(
        `INSERT INTO annotations (id, book_id, user_id, cfi_range, type, style, color, text, note, chapter_title, rects_json, created_at, updated_at)
         VALUES (?, ?, 'local-user', '', 'highlight', 'highlight', ?, ?, ?, ?, '[]', ?, ?)`
      ).run(
        a.id || crypto.randomUUID(),
        book.id,
        a.color || 'rgba(255, 220, 120, 0.55)',
        a.text,
        a.note || '',
        a.chapter_title || '',
        ts,
        a.updated_at || ts
      );
    }

    // 3. Bookmarks (union by ID, tombstone-aware)
    for (const bm of payload.bookmarks || []) {
      const book = byHash.get(bm.book_hash);
      if (!book || deletedSet.has(`bookmark:${bm.id}`)) continue;
      db.prepare(
        `INSERT OR IGNORE INTO bookmarks (id, book_id, user_id, cfi, label, chapter_title, progress_percent, created_at)
         VALUES (?, ?, 'local-user', '', ?, ?, ?, ?)`
      ).run(
        bm.id || crypto.randomUUID(),
        book.id,
        bm.label || '',
        bm.chapter_title || '',
        Number(bm.progress_percent || 0),
        bm.created_at || new Date().toISOString()
      );
    }

    // 4. Collections (union by ID or case-insensitive name, tombstone-aware)
    for (const col of payload.collections || []) {
      if (!col.name?.trim() || deletedSet.has(`collection:${col.id}`)) continue;
      const existing = db
        .prepare(`SELECT id FROM collections WHERE id = ? OR lower(name) = lower(?) LIMIT 1`)
        .get(col.id, col.name.trim()) as { id: string } | undefined;
      const colId = existing?.id || col.id || crypto.randomUUID();
      if (!existing) {
        db.prepare(
          `INSERT INTO collections (id, user_id, name, created_at, updated_at)
           VALUES (?, 'local-user', ?, ?, ?)`
        ).run(colId, col.name.trim(), col.created_at || new Date().toISOString(), new Date().toISOString());
      }
      for (const bh of col.book_hashes || []) {
        const book = byHash.get(bh);
        if (!book) continue;
        db.prepare(`INSERT OR IGNORE INTO collection_books (collection_id, book_id) VALUES (?, ?)`).run(
          colId,
          book.id
        );
      }
    }

    // 5. Reading sessions (append-only union by ID)
    for (const s of payload.reading_sessions || []) {
      const book = byHash.get(s.book_hash);
      if (!book || !s.day) continue;
      db.prepare(
        `INSERT OR IGNORE INTO reading_sessions (id, book_id, user_id, started_at, ended_at, duration_seconds, day)
         VALUES (?, ?, 'local-user', ?, ?, ?, ?)`
      ).run(
        s.id || crypto.randomUUID(),
        book.id,
        s.created_at || new Date().toISOString(),
        s.created_at || new Date().toISOString(),
        Math.max(0, Math.round(Number(s.duration_seconds || 0))),
        s.day
      );
    }
  })();
}

function readRawBody(req: http.IncomingMessage, maxBytes = 150 * 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        reject(new Error('Payload exceeds max LAN sync upload limit (150 MB).'));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Filename, X-File-Type, X-Content-Hash, X-Title, X-Author',
  });
  res.end(JSON.stringify(data));
}

function authenticateDevice(req: http.IncomingMessage): PairedDevice | null {
  const auth = String(req.headers.authorization || '');
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  const token = m[1].trim();
  if (!token) return null;
  const hash = sha256Hex(token);
  const cfg = getLanSyncConfig();
  return cfg.devices.find((d) => constantTimeEqual(d.tokenHash, hash)) || null;
}

function touchDeviceSync(deviceId: string): void {
  const cfg = getLanSyncConfig();
  const ts = new Date().toISOString();
  const next = cfg.devices.map((d) => (d.id === deviceId ? { ...d, lastSyncAt: ts } : d));
  saveLanSyncConfig({ devices: next });
}

async function handleSyncRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Filename, X-File-Type, X-Content-Hash, X-Title, X-Author',
    });
    res.end();
    return;
  }

  const url = new URL(req.url || '/', 'http://127.0.0.1');
  const pathname = url.pathname;

  try {
    // 1. Unauthenticated pairing endpoint (protected by single-use 6-digit code)
    if (req.method === 'POST' && pathname === '/sync/pair') {
      const body = JSON.parse((await readRawBody(req, 64 * 1024)).toString('utf8') || '{}');
      const code = String(body.code || '').replace(/\s+/g, '');
      const deviceName = String(body.deviceName || 'Gnoril Mobile').slice(0, 60);

      if (!code || !constantTimeEqual(code, currentPairingCode)) {
        return sendJson(res, 401, { error: 'Invalid pairing code. Check the 6-digit code in Desktop Settings.' });
      }

      const token = crypto.randomBytes(32).toString('hex');
      const device: PairedDevice = {
        id: crypto.randomUUID(),
        name: deviceName,
        tokenHash: sha256Hex(token),
        pairedAt: new Date().toISOString(),
        lastSyncAt: null,
      };
      const cfg = getLanSyncConfig();
      saveLanSyncConfig({ devices: [device, ...cfg.devices].slice(0, 20) });
      rotatePairingCode();

      return sendJson(res, 200, {
        token,
        deviceId: device.id,
        serverName: os.hostname() || 'Gnoril Desktop',
        version: 1,
      });
    }

    // All remaining endpoints require Bearer device token
    const device = authenticateDevice(req);
    if (!device) {
      return sendJson(res, 401, { error: 'Unauthorized device. Please pair again in Settings.' });
    }

    // 2. Ping
    if (req.method === 'GET' && pathname === '/sync/ping') {
      const { manifest } = getAllSyncedBooks();
      return sendJson(res, 200, {
        ok: true,
        serverName: os.hostname() || 'Gnoril Desktop',
        bookCount: manifest.length,
        version: 1,
      });
    }

    // 3. Manifest
    if (req.method === 'GET' && pathname === '/sync/manifest') {
      const { manifest } = getAllSyncedBooks();
      return sendJson(res, 200, {
        version: 1,
        serverName: os.hostname() || 'Gnoril Desktop',
        books: manifest,
      });
    }

    // 4. Download book binary by content_hash
    const fileMatch = pathname.match(/^\/sync\/books\/([a-f0-9]{64})\/file$/i);
    if (req.method === 'GET' && fileMatch) {
      const { byHash } = getAllSyncedBooks();
      const target = byHash.get(fileMatch[1].toLowerCase());
      if (!target || !target.filePath || !fs.existsSync(target.filePath)) {
        return sendJson(res, 404, { error: 'Book file not found' });
      }
      const stat = fs.statSync(target.filePath);
      const mime = target.file_type === 'pdf' ? 'application/pdf' : 'application/epub+zip';
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': String(stat.size),
        'X-Filename': encodeURIComponent(path.basename(target.filePath)),
        'Access-Control-Allow-Origin': '*',
      });
      fs.createReadStream(target.filePath).pipe(res);
      return;
    }

    // 5. Download cover image by content_hash
    const coverMatch = pathname.match(/^\/sync\/books\/([a-f0-9]{64})\/cover$/i);
    if (req.method === 'GET' && coverMatch) {
      const { byHash } = getAllSyncedBooks();
      const target = byHash.get(coverMatch[1].toLowerCase());
      if (!target || !target.coverPath || !fs.existsSync(target.coverPath)) {
        return sendJson(res, 404, { error: 'Cover not found' });
      }
      const ext = path.extname(target.coverPath).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      res.writeHead(200, { 'Content-Type': mime, 'Access-Control-Allow-Origin': '*' });
      fs.createReadStream(target.coverPath).pipe(res);
      return;
    }

    // 5b. Download pre-computed jina-embeddings-v2-small-en vectors by content_hash
    const embMatch = pathname.match(/^\/sync\/books\/([a-f0-9]{64})\/embeddings$/i);
    if (req.method === 'GET' && embMatch) {
      const { byHash } = getAllSyncedBooks();
      const target = byHash.get(embMatch[1].toLowerCase());
      if (!target) {
        return sendJson(res, 404, { error: 'Book not found' });
      }
      const rows = getDb()
        .prepare(
          `SELECT chunk_id, chapter_name, text, embedding FROM chunks WHERE book_id = ? AND embedding IS NOT NULL ORDER BY chunk_id ASC`
        )
        .all(target.id) as { chunk_id: number; chapter_name: string; text: string; embedding: Buffer }[];
      return sendJson(res, 200, {
        model: 'Xenova/jina-embeddings-v2-small-en',
        dim: 512,
        count: rows.length,
        embeddings: rows.map((r) => ({
          chunk_id: r.chunk_id,
          chapter_name: r.chapter_name || '',
          text: r.text || '',
          b64: r.embedding.toString('base64'),
        })),
      });
    }

    // 6. Upload a book missing on Desktop (streamed to disk + incremental SHA-256)
    if (req.method === 'POST' && pathname === '/sync/books/upload') {
      const rawName = decodeURIComponent(String(req.headers['x-filename'] || 'SyncedBook.epub'));
      const fileType: 'epub' | 'pdf' =
        String(req.headers['x-file-type'] || '').toLowerCase() === 'pdf' || rawName.toLowerCase().endsWith('.pdf')
          ? 'pdf'
          : 'epub';
      const safeName = `${Date.now()}_${rawName.replace(/[^\w.\-]/g, '_')}`;
      const destPath = path.join(getUploadsDir(), safeName);

      const hasher = crypto.createHash('sha256');
      let totalBytes = 0;
      const maxBytes = 250 * 1024 * 1024;

      try {
        await new Promise<void>((resolve, reject) => {
          const out = fs.createWriteStream(destPath);
          req.on('data', (chunk) => {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            totalBytes += buf.length;
            if (totalBytes > maxBytes) {
              out.destroy();
              req.destroy();
              reject(new Error('Payload exceeds max LAN sync upload limit (250 MB).'));
              return;
            }
            hasher.update(buf);
            if (!out.write(buf)) {
              req.pause();
              out.once('drain', () => req.resume());
            }
          });
          req.on('end', () => out.end(() => resolve()));
          req.on('error', (err) => {
            out.destroy();
            reject(err);
          });
          out.on('error', reject);
        });
      } catch (err) {
        if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
        throw err;
      }

      if (totalBytes === 0) {
        if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
        return sendJson(res, 400, { error: 'Empty file upload' });
      }

      const computedHash = hasher.digest('hex');
      const { byHash } = getAllSyncedBooks();
      const existing = byHash.get(computedHash);
      if (existing) {
        if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
        return sendJson(res, 200, { id: existing.id, content_hash: computedHash, deduplicated: true });
      }

      const meta = await extractBookMetadata(destPath, fileType).catch(() => ({
        title: '',
        author: '',
        coverUrl: '',
      }));
      const headerTitle = decodeURIComponent(String(req.headers['x-title'] || '')).trim();
      const headerAuthor = decodeURIComponent(String(req.headers['x-author'] || '')).trim();
      const title = meta.title || headerTitle || rawName.replace(/\.(epub|pdf)$/i, '');
      const author = meta.author || headerAuthor || 'Unknown Author';
      const coverUrl = meta.coverUrl || '';
      const fileUrl = `/uploads/${safeName}`;

      const db = getDb();
      const bookId = crypto.randomUUID();
      const jobId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO books (id, user_id, title, author, file_url, file_type, cover_image_url, content_hash)
         VALUES (?, 'local-user', ?, ?, ?, ?, ?, ?)`
      ).run(bookId, title, author, fileUrl, fileType, coverUrl, computedHash);
      db.prepare(
        `INSERT OR IGNORE INTO reading_progress (book_id, user_id, current_cfi, progress_percent, scale)
         VALUES (?, 'local-user', '', 0, 1.0)`
      ).run(bookId);
      db.prepare(
        `INSERT INTO processing_jobs (id, user_id, book_id, title, author, file_url, file_type, cover_image_url, status, current_stage, progress_percent, progress_message)
         VALUES (?, 'local-user', ?, ?, ?, ?, ?, ?, 'pending', 'queued', 0, 'Queued from Local Sync...')`
      ).run(jobId, bookId, title, author, fileUrl, fileType, coverUrl);

      setImmediate(() => {
        processBookJob(jobId).catch((err) => {
          console.error('[LanSync] Background indexing failed:', err);
        });
      });

      return sendJson(res, 201, { id: bookId, content_hash: computedHash, title, author });
    }

    // 7. Bidirectional state merge (progress, highlights, bookmarks, collections, reading sessions)
    if (req.method === 'POST' && pathname === '/sync/state') {
      const payload = JSON.parse((await readRawBody(req, 10 * 1024 * 1024)).toString('utf8') || '{}') as SyncStatePayload;
      const { byHash, hashById } = getAllSyncedBooks();
      mergeIncomingState(payload, byHash);
      touchDeviceSync(device.id);

      const merged = buildCanonicalState(hashById);
      return sendJson(res, 200, {
        ok: true,
        syncedAt: new Date().toISOString(),
        state: merged,
      });
    }

    sendJson(res, 404, { error: `Unknown sync route: ${req.method} ${pathname}` });
  } catch (err: any) {
    console.error('[LanSync]', err);
    sendJson(res, 500, { error: err?.message || 'LAN sync server error' });
  }
}

export async function startLanSyncServer(port?: number): Promise<LanSyncStatus> {
  const cfg = getLanSyncConfig();
  const targetPort = port ?? cfg.port;

  if (syncServer && syncServer.listening && activePort === targetPort) {
    return getLanSyncStatus();
  }
  await stopLanSyncServer();

  lastError = null;
  currentPairingCode = generatePairingCode();

  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      void handleSyncRequest(req, res);
    });

    srv.once('error', (err: any) => {
      lastError = err?.message || 'Failed to bind LAN sync port';
      syncServer = null;
      resolve(getLanSyncStatus());
    });

    srv.listen(targetPort, '0.0.0.0', () => {
      syncServer = srv;
      activePort = targetPort;
      try {
        bonjourInstance = new Bonjour();
        bonjourService = bonjourInstance.publish({
          name: `Gnoril (${os.hostname()})`,
          type: 'gnoril-sync',
          port: targetPort,
          txt: { version: '1' },
        });
        console.log(`[LanSync] mDNS advertising _gnoril-sync._tcp on port ${targetPort}`);
      } catch (err) {
        console.warn('[LanSync] Failed to start mDNS advertisement:', err);
        bonjourService = null;
        bonjourInstance = null;
      }
      console.log(`[LanSync] Listening on 0.0.0.0:${targetPort} (${getLanIps()[0] || 'localhost'})`);
      resolve(getLanSyncStatus());
    });
  });
}

export async function stopLanSyncServer(): Promise<LanSyncStatus> {
  if (bonjourService) {
    try {
      bonjourService.stop?.();
    } catch {
      // ignore stop error
    }
    bonjourService = null;
  }
  if (bonjourInstance) {
    try {
      bonjourInstance.destroy();
    } catch {
      // ignore destroy error
    }
    bonjourInstance = null;
  }
  if (!syncServer) return getLanSyncStatus();
  const srv = syncServer;
  syncServer = null;
  return new Promise((resolve) => {
    srv.close(() => resolve(getLanSyncStatus()));
  });
}
