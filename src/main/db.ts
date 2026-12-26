import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { app } from 'electron';

export interface BookRow {
  id: string;
  user_id: string;
  title: string;
  author: string;
  isbn: string;
  cover_image_url: string;
  file_url: string;
  file_type: string;
  toc_json: string;
  content_hash?: string;
  created_at: string;
  last_opened_at: string;
  updated_at: string;
}

export interface ChunkRow {
  id: number;
  book_id: string;
  chunk_id: number;
  chapter_name: string;
  text: string;
  coordinates_json: string;
  embedding: Buffer | null;
}

let dbInstance: Database.Database | null = null;

export function getDataDir(): string {
  const dir = path.join(app.getPath('userData'), 'gnoril-data');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getUploadsDir(): string {
  const dir = path.join(getDataDir(), 'uploads');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getModelsDir(): string {
  const dir = path.join(getDataDir(), 'models');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getDb(): Database.Database {
  if (dbInstance) return dbInstance;

  const dbPath = path.join(getDataDir(), 'gnoril.db');
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS books (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT 'local-user',
      title TEXT NOT NULL,
      author TEXT NOT NULL DEFAULT 'Unknown Author',
      isbn TEXT NOT NULL DEFAULT '',
      cover_image_url TEXT NOT NULL DEFAULT '',
      file_url TEXT NOT NULL,
      file_type TEXT NOT NULL DEFAULT 'epub',
      toc_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_opened_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS reading_progress (
      book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL DEFAULT 'local-user',
      current_cfi TEXT NOT NULL DEFAULT '',
      progress_percent INTEGER NOT NULL DEFAULT 0,
      scale REAL NOT NULL DEFAULT 1.0,
      last_read_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS annotations (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL DEFAULT 'local-user',
      cfi_range TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL DEFAULT 'highlight',
      style TEXT NOT NULL DEFAULT 'highlight',
      color TEXT NOT NULL DEFAULT 'yellow',
      text TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      chapter_title TEXT NOT NULL DEFAULT '',
      rects_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL DEFAULT 'local-user',
      title TEXT NOT NULL DEFAULT 'Untitled Note',
      content TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS chat_sessions (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL DEFAULT 'local-user',
      title TEXT NOT NULL DEFAULT 'New Chat',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      refs_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      chunk_id INTEGER NOT NULL,
      chapter_name TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL,
      coordinates_json TEXT NOT NULL DEFAULT '{}',
      embedding BLOB,
      UNIQUE(book_id, chunk_id)
    );
    CREATE INDEX IF NOT EXISTS idx_chunks_book_chunk ON chunks(book_id, chunk_id);
    CREATE INDEX IF NOT EXISTS idx_chunks_book_chapter ON chunks(book_id, chapter_name);

    CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
      book_id UNINDEXED,
      chunk_id UNINDEXED,
      chapter_name,
      text
    );

    CREATE TABLE IF NOT EXISTS processing_jobs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT 'local-user',
      book_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      author TEXT NOT NULL DEFAULT '',
      file_url TEXT NOT NULL,
      file_type TEXT NOT NULL DEFAULT 'epub',
      cover_image_url TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      current_stage TEXT NOT NULL DEFAULT 'queued',
      progress_percent INTEGER NOT NULL DEFAULT 0,
      progress_message TEXT NOT NULL DEFAULT 'Queued...',
      error_message TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_settings (
      user_id TEXT PRIMARY KEY,
      theme TEXT NOT NULL DEFAULT 'light',
      sidebar_collapsed INTEGER NOT NULL DEFAULT 0,
      reader_config_json TEXT NOT NULL DEFAULT '{}',
      version INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS collections (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT 'local-user',
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS collection_books (
      collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      added_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (collection_id, book_id)
    );

    CREATE TABLE IF NOT EXISTS reading_sessions (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL DEFAULT 'local-user',
      started_at TEXT NOT NULL,
      ended_at TEXT NOT NULL,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      day TEXT NOT NULL,
      start_progress REAL,
      end_progress REAL
    );
    CREATE INDEX IF NOT EXISTS idx_reading_sessions_day ON reading_sessions(day);
    CREATE INDEX IF NOT EXISTS idx_reading_sessions_book ON reading_sessions(book_id);

    CREATE TABLE IF NOT EXISTS bookmarks (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL DEFAULT 'local-user',
      cfi TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      chapter_title TEXT NOT NULL DEFAULT '',
      progress_percent REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_bookmarks_book ON bookmarks(book_id);

    CREATE TABLE IF NOT EXISTS chapter_summaries (
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      chapter_name TEXT NOT NULL,
      summary TEXT NOT NULL,
      start_chunk_id INTEGER NOT NULL DEFAULT 0,
      end_chunk_id INTEGER NOT NULL DEFAULT 0,
      model TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (book_id, chapter_name)
    );
    CREATE INDEX IF NOT EXISTS idx_chapter_summaries_book ON chapter_summaries(book_id);

    CREATE TABLE IF NOT EXISTS research_runs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT 'local-user',
      title TEXT NOT NULL,
      query TEXT NOT NULL,
      brief TEXT NOT NULL DEFAULT '',
      tasks_json TEXT NOT NULL DEFAULT '[]',
      refs_json TEXT NOT NULL DEFAULT '[]',
      book_ids_json TEXT NOT NULL DEFAULT '[]',
      spoiler_free INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_research_runs_updated ON research_runs(updated_at DESC);

    INSERT OR IGNORE INTO user_settings (user_id, theme, sidebar_collapsed, reader_config_json, version)
    VALUES ('local-user', 'light', 0, '{}', 1);
  `);

  // Safe migration for existing databases created before delta progress tracking
  const sessionCols = db.prepare(`PRAGMA table_info(reading_sessions)`).all() as { name: string }[];
  const sessionColNames = new Set(sessionCols.map((c) => c.name));
  if (!sessionColNames.has('start_progress')) {
    db.exec(`ALTER TABLE reading_sessions ADD COLUMN start_progress REAL`);
  }
  if (!sessionColNames.has('end_progress')) {
    db.exec(`ALTER TABLE reading_sessions ADD COLUMN end_progress REAL`);
  }

  // Safe migration for semantic highlight/note embeddings (#74)
  const annotCols = db.prepare(`PRAGMA table_info(annotations)`).all() as { name: string }[];
  const annotColNames = new Set(annotCols.map((c) => c.name));
  if (!annotColNames.has('embedding')) {
    db.exec(`ALTER TABLE annotations ADD COLUMN embedding BLOB`);
  }

  // Safe migration for local LAN sync book content hash
  const bookCols = db.prepare(`PRAGMA table_info(books)`).all() as { name: string }[];
  const bookColNames = new Set(bookCols.map((c) => c.name));
  if (!bookColNames.has('content_hash')) {
    db.exec(`ALTER TABLE books ADD COLUMN content_hash TEXT NOT NULL DEFAULT ''`);
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS sync_tombstones (
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      deleted_at TEXT NOT NULL,
      PRIMARY KEY (entity_type, entity_id)
    );
  `);

  dbInstance = db;
  return db;
}

export function float32ToBuffer(arr: Float32Array | number[]): Buffer {
  const f32 = arr instanceof Float32Array ? arr : new Float32Array(arr);
  return Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength);
}

export function bufferToFloat32(buf: Buffer): Float32Array {
  return new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
}
