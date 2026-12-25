import { getDb, bufferToFloat32, ChunkRow } from './db';

export interface RetrievedChunk {
  id: string;
  chunk_id: number;
  chapter_name: string;
  text: string;
  score: number;
  metadata_json: string;
}

function normalizeChapter(name: string): string {
  return (name || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}

function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    const x = a[i];
    const y = b[i];
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

function rowToRetrieved(
  row: ChunkRow,
  score: number,
  bookInfo?: { title?: string; author?: string }
): RetrievedChunk {
  let coords = {};
  try {
    coords = JSON.parse(row.coordinates_json || '{}');
  } catch {
    coords = {};
  }
  const metadata = {
    book_id: row.book_id,
    book_title: bookInfo?.title || null,
    chunk_id: row.chunk_id,
    chapter_name: row.chapter_name || null,
    text: row.text,
    coordinates: coords,
  };
  return {
    id: `${row.book_id}_chunk_${row.chunk_id}`,
    chunk_id: row.chunk_id,
    chapter_name: row.chapter_name || 'Unknown',
    text: row.text,
    score,
    metadata_json: JSON.stringify(metadata),
  };
}

function matchChapterName(bookId: string, query: string): string | null {
  if (!query) return null;
  const db = getDb();
  const rows = db
    .prepare(`SELECT DISTINCT chapter_name FROM chunks WHERE book_id = ? AND chapter_name != ''`)
    .all(bookId) as { chapter_name: string }[];

  const names = rows.map((r) => r.chapter_name);
  const qNorm = normalizeChapter(query);

  // 1. Exact normalized match
  for (const n of names) {
    if (normalizeChapter(n) === qNorm) return n;
  }
  // 2. Substring match
  for (const n of names) {
    const nNorm = normalizeChapter(n);
    if (nNorm.includes(qNorm) || qNorm.includes(nNorm)) return n;
  }
  // 3. Word overlap
  const qWords = new Set(qNorm.match(/\w+/g) || []);
  let best: string | null = null;
  let bestScore = 0;
  for (const n of names) {
    const nWords = new Set(normalizeChapter(n).match(/\w+/g) || []);
    let overlap = 0;
    for (const w of qWords) if (nWords.has(w)) overlap++;
    if (overlap > bestScore) {
      bestScore = overlap;
      best = n;
    }
  }
  return bestScore > 0 ? best : null;
}

const ENGLISH_QUERY_STOPWORDS = new Set([
  'about', 'above', 'after', 'again', 'against', 'all', 'also', 'am', 'an', 'and', 'any', 'are',
  'as', 'at', 'be', 'because', 'been', 'before', 'being', 'below', 'between', 'both', 'but', 'by',
  'can', 'could', 'describe', 'did', 'do', 'does', 'doing', 'down', 'during', 'each', 'explain',
  'few', 'find', 'for', 'from', 'further', 'give', 'had', 'has', 'have', 'having', 'he', 'her',
  'here', 'hers', 'herself', 'him', 'himself', 'his', 'how', 'if', 'in', 'into', 'is', 'it', 'its',
  'itself', 'just', 'list', 'me', 'more', 'most', 'my', 'myself', 'no', 'nor', 'not', 'now', 'of',
  'off', 'on', 'once', 'only', 'or', 'other', 'our', 'ours', 'ourselves', 'out', 'over', 'own',
  'same', 'she', 'should', 'show', 'so', 'some', 'such', 'summarize', 'tell', 'than', 'that',
  'the', 'their', 'theirs', 'them', 'themselves', 'then', 'there', 'these', 'they', 'this',
  'those', 'through', 'to', 'too', 'under', 'until', 'up', 'very', 'was', 'we', 'were', 'what',
  'when', 'where', 'which', 'while', 'who', 'whom', 'why', 'will', 'with', 'would', 'you', 'your',
  'yours', 'yourself', 'yourselves',
]);

export function keywordTokens(text: string): string[] {
  // Keep combining marks with their base letters, including decomposed accents.
  const rawTokens = text.match(/[\p{L}\p{N}_][\p{L}\p{M}\p{N}_]*/gu) ?? [];
  const valid = rawTokens.filter((t) => t.length >= 2);
  if (valid.length === 0) return [];

  // Deduplicate case-insensitively while tracking whether token appeared capitalized mid-query (entity signal)
  const seen = new Map<string, { token: string; isEntity: boolean; order: number }>();
  valid.forEach((tok, idx) => {
    const lower = tok.toLowerCase();
    const isCapEntity = idx > 0 && /^\p{Lu}/u.test(tok);
    const existing = seen.get(lower);
    if (!existing) {
      seen.set(lower, { token: tok, isEntity: isCapEntity, order: idx });
    } else if (isCapEntity && !existing.isEntity) {
      existing.isEntity = true;
      existing.token = tok;
    }
  });

  const allUnique = Array.from(seen.values());
  const nonStop = allUnique.filter((entry) => !ENGLISH_QUERY_STOPWORDS.has(entry.token.toLowerCase()));
  // Fall back to unfiltered tokens if the query consists solely of stopwords (e.g. "to be or not to be")
  const pool = nonStop.length > 0 ? nonStop : allUnique;

  // Prioritize capitalized mid-sentence entities so proper nouns aren't truncated on long questions
  pool.sort((a, b) => {
    if (a.isEntity !== b.isEntity) return a.isEntity ? -1 : 1;
    return a.order - b.order;
  });

  return pool.map((e) => e.token);
}

export function buildFtsQuery(tokens: string[]): string {
  return tokens
    .slice(0, 12)
    .map((t) => `"${t.replace(/"/g, '')}"`)
    .filter((t) => t !== '""')
    .join(' OR ');
}

interface CachedBookEmbeddingEntry {
  chunkId: number;
  chapterName: string;
  vec: Float32Array;
}

const MAX_CACHED_BOOKS = 20;
const bookEmbeddingCache = new Map<string, { chunkCount: number; entries: CachedBookEmbeddingEntry[] }>();

export function invalidateBookEmbeddingCache(bookId?: string): void {
  if (bookId) {
    bookEmbeddingCache.delete(bookId);
  } else {
    bookEmbeddingCache.clear();
  }
}

function getBookEmbeddings(bookId: string): CachedBookEmbeddingEntry[] {
  const db = getDb();
  const countRow = db
    .prepare(`SELECT COUNT(*) as cnt FROM chunks WHERE book_id = ?`)
    .get(bookId) as { cnt: number } | undefined;
  const chunkCount = Number(countRow?.cnt || 0);
  if (chunkCount === 0) {
    bookEmbeddingCache.delete(bookId);
    return [];
  }

  const cached = bookEmbeddingCache.get(bookId);
  if (cached && cached.chunkCount === chunkCount) {
    // Refresh LRU order
    bookEmbeddingCache.delete(bookId);
    bookEmbeddingCache.set(bookId, cached);
    return cached.entries;
  }

  const rows = db
    .prepare(`SELECT chunk_id, chapter_name, embedding FROM chunks WHERE book_id = ? AND embedding IS NOT NULL`)
    .all(bookId) as { chunk_id: number; chapter_name: string; embedding: Buffer }[];

  const entries: CachedBookEmbeddingEntry[] = rows.map((r) => ({
    chunkId: r.chunk_id,
    chapterName: r.chapter_name || '',
    vec: new Float32Array(bufferToFloat32(r.embedding)),
  }));

  if (bookEmbeddingCache.size >= MAX_CACHED_BOOKS) {
    const oldestKey = bookEmbeddingCache.keys().next().value;
    if (oldestKey) bookEmbeddingCache.delete(oldestKey);
  }
  bookEmbeddingCache.set(bookId, { chunkCount, entries });
  return entries;
}

export function hybridSearch(params: {
  bookId: string;
  queryVector: Float32Array;
  queryText: string;
  topK?: number;
  chapterName?: string;
  maxChunkId?: number;
}): RetrievedChunk[] {
  const db = getDb();
  const topK = Math.min(12, Math.max(1, params.topK || 5));
  const matchedChapter = params.chapterName ? matchChapterName(params.bookId, params.chapterName) : null;
  const maxChunkId = params.maxChunkId && params.maxChunkId > 0 ? params.maxChunkId : 0;

  const entries = getBookEmbeddings(params.bookId);
  const vecScores: { chunkId: number; score: number }[] = [];

  if (params.queryVector.length > 0) {
    for (const entry of entries) {
      if (matchedChapter && entry.chapterName !== matchedChapter) continue;
      if (maxChunkId > 0 && entry.chunkId > maxChunkId) continue;
      vecScores.push({ chunkId: entry.chunkId, score: cosineSimilarity(params.queryVector, entry.vec) });
    }
    vecScores.sort((a, b) => b.score - a.score);
  }

  // FTS5 BM25 keyword search
  const bm25Order: number[] = [];
  const ftsQuery = buildFtsQuery(keywordTokens(params.queryText || ''));

  if (ftsQuery) {
    try {
      let ftsSql = `SELECT f.chunk_id FROM chunks_fts f JOIN chunks c ON c.book_id = f.book_id AND c.chunk_id = f.chunk_id WHERE f.book_id = ? AND chunks_fts MATCH ?`;
      const ftsArgs: any[] = [params.bookId, ftsQuery];
      if (matchedChapter) {
        ftsSql += ` AND c.chapter_name = ?`;
        ftsArgs.push(matchedChapter);
      }
      if (maxChunkId > 0) {
        ftsSql += ` AND c.chunk_id <= ?`;
        ftsArgs.push(maxChunkId);
      }
      ftsSql += ` ORDER BY bm25(chunks_fts) LIMIT ?`;
      ftsArgs.push(topK * 4);
      const ftsRows = db.prepare(ftsSql).all(...ftsArgs) as { chunk_id: number }[];
      for (const r of ftsRows) bm25Order.push(r.chunk_id);
    } catch {
      // Ignore malformed FTS query
    }
  }

  // Reciprocal Rank Fusion (k = 60)
  const rrfScores = new Map<number, number>();
  const K = 60;
  vecScores.slice(0, topK * 4).forEach((item, rank) => {
    rrfScores.set(item.chunkId, (rrfScores.get(item.chunkId) || 0) + 1 / (K + rank + 1));
  });
  bm25Order.forEach((cid, rank) => {
    rrfScores.set(cid, (rrfScores.get(cid) || 0) + 1 / (K + rank + 1));
  });

  const vecMap = new Map(vecScores.map((v) => [v.chunkId, v.score]));
  const ranked = Array.from(rrfScores.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, topK);

  if (ranked.length === 0) return [];

  const topIds = ranked.map(([cid]) => cid);
  const placeholders = topIds.map(() => '?').join(',');
  const fetchedRows = db
    .prepare(
      `SELECT id, book_id, chunk_id, chapter_name, text, coordinates_json, NULL as embedding FROM chunks WHERE book_id = ? AND chunk_id IN (${placeholders})`
    )
    .all(params.bookId, ...topIds) as ChunkRow[];

  const byChunkId = new Map<number, ChunkRow>();
  for (const row of fetchedRows) {
    byChunkId.set(row.chunk_id, row);
  }

  return ranked
    .map(([cid, rrf]) => {
      const row = byChunkId.get(cid);
      if (!row) return null;
      return rowToRetrieved(row, vecMap.get(cid) ?? rrf);
    })
    .filter(Boolean) as RetrievedChunk[];
}

export function searchExactText(params: {
  bookId: string;
  queryText: string;
  topK?: number;
  chapterName?: string;
  maxChunkId?: number;
}): RetrievedChunk[] {
  const db = getDb();
  const topK = Math.min(12, Math.max(1, params.topK || 5));
  const qLower = (params.queryText || '').trim().toLowerCase();
  if (!qLower) return [];

  const matchedChapter = params.chapterName ? matchChapterName(params.bookId, params.chapterName) : null;
  const maxChunkId = params.maxChunkId && params.maxChunkId > 0 ? params.maxChunkId : 0;

  let sql = `SELECT id, book_id, chunk_id, chapter_name, text, coordinates_json, NULL as embedding FROM chunks WHERE book_id = ?`;
  const args: any[] = [params.bookId];
  if (matchedChapter) {
    sql += ` AND chapter_name = ?`;
    args.push(matchedChapter);
  }
  if (maxChunkId > 0) {
    sql += ` AND chunk_id <= ?`;
    args.push(maxChunkId);
  }

  const rows = db.prepare(sql).all(...args) as ChunkRow[];
  const hits: { row: ChunkRow; score: number }[] = [];
  for (const row of rows) {
    const lower = row.text.toLowerCase();
    let idx = 0;
    let count = 0;
    while ((idx = lower.indexOf(qLower, idx)) !== -1) {
      count++;
      idx += qLower.length;
    }
    if (count > 0) {
      // Normalized [0.78..0.99] score so exact matches integrate cleanly with cosine/RRF rankings
      const normScore = Math.min(0.99, 0.78 + Math.min(count, 7) * 0.03);
      hits.push({ row, score: normScore });
    }
  }
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, topK).map((h) => rowToRetrieved(h.row, h.score));
}

export function getChapterChunks(bookId: string, chapterQuery: string, offset = 0, limit = 8) {
  const db = getDb();
  const matched = matchChapterName(bookId, chapterQuery);
  if (!matched) {
    return { matchedChapter: null, totalChunks: 0, startChunkId: 0, endChunkId: 0, chunks: [] as RetrievedChunk[] };
  }

  const allRows = db
    .prepare(
      `SELECT id, book_id, chunk_id, chapter_name, text, coordinates_json, NULL as embedding
       FROM chunks WHERE book_id = ? AND chapter_name = ? ORDER BY chunk_id ASC`
    )
    .all(bookId, matched) as ChunkRow[];

  const safeOffset = Math.max(0, offset);
  const safeLimit = Math.min(20, Math.max(1, limit));
  const sliced = allRows.slice(safeOffset, safeOffset + safeLimit);

  return {
    matchedChapter: matched,
    totalChunks: allRows.length,
    startChunkId: allRows[0]?.chunk_id ?? 0,
    endChunkId: allRows[allRows.length - 1]?.chunk_id ?? 0,
    chunks: sliced.map((r) => rowToRetrieved(r, 1.0)),
  };
}

export function getChunksByRange(bookId: string, startChunkId: number, endChunkId: number) {
  const db = getDb();
  const totalRow = db.prepare(`SELECT COUNT(*) as cnt FROM chunks WHERE book_id = ?`).get(bookId) as { cnt: number };
  const totalBookChunks = totalRow?.cnt || 0;
  const start = Math.max(0, startChunkId);
  const end = Math.min(Math.max(start, endChunkId), start + 19);

  const rows = db
    .prepare(
      `SELECT id, book_id, chunk_id, chapter_name, text, coordinates_json, NULL as embedding
       FROM chunks WHERE book_id = ? AND chunk_id >= ? AND chunk_id <= ? ORDER BY chunk_id ASC`
    )
    .all(bookId, start, end) as ChunkRow[];

  return {
    totalBookChunks,
    chunks: rows.map((r) => rowToRetrieved(r, 1.0)),
  };
}

export function getPassageByProgress(bookId: string, currentCfi: string, progressPercent: number, windowSize = 3) {
  const db = getDb();
  const totalRow = db.prepare(`SELECT COUNT(*) as cnt FROM chunks WHERE book_id = ?`).get(bookId) as { cnt: number };
  const total = totalRow?.cnt || 0;
  if (total === 0) return { matchedChunkId: 0, totalBookChunks: 0, chunks: [] as RetrievedChunk[] };

  let matchedChunkId: number | null = null;
  const trimmedCfi = (currentCfi || '').trim();
  const spineMatch = trimmedCfi.match(/epubcfi\((\/[^!]+!)/);
  if (/^\d+$/.test(trimmedCfi)) {
    const targetPage = Number(trimmedCfi);
    const rows = db
      .prepare(`SELECT chunk_id, chapter_name, coordinates_json FROM chunks WHERE book_id = ? ORDER BY chunk_id ASC`)
      .all(bookId) as { chunk_id: number; chapter_name: string; coordinates_json: string }[];
    for (const r of rows) {
      try {
        const coords = JSON.parse(r.coordinates_json || '{}');
        const range = coords.page_range;
        if (Array.isArray(range) && range.length >= 2 && targetPage >= range[0] && targetPage <= range[1]) {
          matchedChunkId = r.chunk_id;
          break;
        }
      } catch {
        // ignore
      }
      if (r.chapter_name === `Page ${targetPage}`) {
        matchedChunkId = r.chunk_id;
        break;
      }
    }
  } else if (spineMatch) {
    const spine = spineMatch[1];
    const rows = db
      .prepare(`SELECT chunk_id, coordinates_json FROM chunks WHERE book_id = ? ORDER BY chunk_id ASC`)
      .all(bookId) as { chunk_id: number; coordinates_json: string }[];
    const spineChunkIds: number[] = [];
    for (const r of rows) {
      try {
        const coords = JSON.parse(r.coordinates_json || '{}');
        const cfi = coords.epub_cfi_start || '';
        if (cfi.includes(spine)) {
          spineChunkIds.push(r.chunk_id);
        }
      } catch {
        // ignore
      }
    }
    if (spineChunkIds.length > 0) {
      const firstId = spineChunkIds[0];
      const lastId = spineChunkIds[spineChunkIds.length - 1];
      const bookPct = Math.max(0, Math.min(100, progressPercent || 0));
      const estimatedChunkId = Math.round((bookPct / 100) * (total - 1));
      matchedChunkId = Math.min(lastId, Math.max(firstId, estimatedChunkId));
    }
  }

  if (matchedChunkId === null) {
    const pct = Math.max(0, Math.min(100, progressPercent || 0));
    matchedChunkId = Math.round((pct / 100) * (total - 1));
  }

  const w = Math.min(8, Math.max(0, windowSize));
  const { chunks } = getChunksByRange(bookId, matchedChunkId - w, matchedChunkId + w);
  return { matchedChunkId, totalBookChunks: total, chunks };
}

export function getEnrichedTOC(bookId: string): any[] {
  const db = getDb();
  const book = db.prepare(`SELECT toc_json FROM books WHERE id = ?`).get(bookId) as { toc_json: string } | undefined;
  let toc: any[] = [];
  try {
    toc = JSON.parse(book?.toc_json || '[]');
  } catch {
    toc = [];
  }

  // Build contiguous chapter runs in reading order so repeated chapter labels
  // (e.g. "1.", "2." across multiple Parts) each get their exact chunk range.
  const chunkRows = db
    .prepare(`SELECT chunk_id, chapter_name FROM chunks WHERE book_id = ? AND chapter_name != '' ORDER BY chunk_id ASC`)
    .all(bookId) as { chunk_id: number; chapter_name: string }[];

  const runs: { chapter_name: string; norm: string; chunk_start: number; chunk_end: number; chunk_count: number }[] =
    [];
  for (const r of chunkRows) {
    const norm = normalizeChapter(r.chapter_name);
    const last = runs[runs.length - 1];
    if (last && last.norm === norm) {
      last.chunk_end = r.chunk_id;
      last.chunk_count += 1;
    } else {
      runs.push({
        chapter_name: r.chapter_name,
        norm,
        chunk_start: r.chunk_id,
        chunk_end: r.chunk_id,
        chunk_count: 1,
      });
    }
  }

  if (toc.length === 0 && runs.length > 0) {
    // Compact long page-only PDFs (e.g. Page 1..300) into ~20-page buckets so we don't flood the LLM prompt
    const allPages = runs.every((r) => /^Page\s+\d+$/i.test(r.chapter_name));
    if (allPages && runs.length > 25) {
      const bucketSize = Math.max(10, Math.ceil(runs.length / 15));
      const compacted: any[] = [];
      for (let i = 0; i < runs.length; i += bucketSize) {
        const slice = runs.slice(i, i + bucketSize);
        const firstPage = slice[0].chapter_name.replace(/^Page\s+/i, '');
        const lastPage = slice[slice.length - 1].chapter_name.replace(/^Page\s+/i, '');
        const chunkCount = slice.reduce((acc, s) => acc + s.chunk_count, 0);
        compacted.push({
          title: firstPage === lastPage ? `Page ${firstPage}` : `Pages ${firstPage}–${lastPage}`,
          level: 1,
          index: compacted.length,
          chunk_start: slice[0].chunk_start,
          chunk_end: slice[slice.length - 1].chunk_end,
          chunk_count: chunkCount,
        });
      }
      return compacted;
    }

    return runs.map((s, idx) => ({
      title: s.chapter_name,
      level: 1,
      index: idx,
      chunk_start: s.chunk_start,
      chunk_end: s.chunk_end,
      chunk_count: s.chunk_count,
    }));
  }

  // Match TOC entries in order against contiguous runs (consuming each run once)
  const queues = new Map<string, typeof runs>();
  for (const run of runs) {
    const q = queues.get(run.norm) || [];
    q.push(run);
    queues.set(run.norm, q);
  }

  return toc.map((item) => {
    const norm = normalizeChapter(item.title || item.label || '');
    const q = queues.get(norm);
    const stat = q && q.length > 0 ? q.shift() : undefined;
    return stat
      ? { ...item, chunk_start: stat.chunk_start, chunk_end: stat.chunk_end, chunk_count: stat.chunk_count }
      : item;
  });
}

export interface LibraryChunkHit extends RetrievedChunk {
  book_id: string;
  book_title: string;
  book_author: string;
}

export interface LibraryAnnotationHit {
  id: string;
  book_id: string;
  book_title: string;
  book_author: string;
  type: string;
  color: string;
  chapter_title: string;
  text: string;
  note: string;
  created_at: string;
}

export interface LibraryNoteHit {
  id: string;
  book_id: string;
  book_title: string;
  book_author: string;
  title: string;
  content: string;
  updated_at: string;
}

export interface LibrarySearchResult {
  chunks: LibraryChunkHit[];
  annotations: LibraryAnnotationHit[];
  notes: LibraryNoteHit[];
}

function scoreTextMatch(haystack: string, queryLower: string, tokens: string[]): number {
  const lower = (haystack || '').toLowerCase();
  if (!lower) return 0;
  let score = 0;
  if (queryLower.length >= 2 && lower.includes(queryLower)) {
    score += 5;
  }
  for (const t of tokens) {
    if (lower.includes(t)) score += 1;
  }
  return score;
}

export function searchLibrary(params: {
  queryText: string;
  queryVector?: Float32Array;
  topK?: number;
  maxPerBook?: number;
  bookIds?: string[];
  maxChunkIdByBook?: Record<string, number>;
  includeAnnotations?: boolean;
  includeNotes?: boolean;
}): LibrarySearchResult {
  const db = getDb();
  const topK = Math.min(30, Math.max(1, params.topK || 10));
  const bookIds = (params.bookIds || []).filter(Boolean);
  const singleBook = bookIds.length === 1;
  const maxPerBook = singleBook ? topK : Math.max(1, params.maxPerBook || 3);
  const queryText = (params.queryText || '').trim();
  const queryLower = queryText.toLowerCase();
  const tokens = keywordTokens(queryText).slice(0, 12);
  const lowerTokens = tokens.map((t) => t.toLowerCase());
  const maxChunkIdByBook = params.maxChunkIdByBook || {};

  // Load book metadata lookup
  const bookRows = db
    .prepare(`SELECT id, title, author FROM books WHERE id != '__library__'`)
    .all() as {
    id: string;
    title: string;
    author: string;
  }[];
  const bookMap = new Map(bookRows.map((b) => [b.id, { title: b.title || 'Untitled', author: b.author || 'Unknown' }]));

  const targetBookIds = bookIds.length > 0 ? bookIds : bookRows.map((b) => b.id);
  const hasQueryVec = Boolean(params.queryVector && params.queryVector.length > 0);

  // 1. Cross-book hybrid chunk search (LRU cached vectors + FTS5 BM25 via RRF)
  const vecScores: { key: string; score: number }[] = [];
  if (hasQueryVec && params.queryVector) {
    for (const bid of targetBookIds) {
      const maxCid = maxChunkIdByBook[bid] || 0;
      const entries = getBookEmbeddings(bid);
      for (const entry of entries) {
        if (maxCid > 0 && entry.chunkId > maxCid) continue;
        vecScores.push({
          key: `${bid}:${entry.chunkId}`,
          score: cosineSimilarity(params.queryVector, entry.vec),
        });
      }
    }
    vecScores.sort((a, b) => b.score - a.score);
  }

  const bm25Order: string[] = [];
  const ftsQuery = buildFtsQuery(tokens);
  if (ftsQuery) {
    try {
      let ftsSql = `SELECT f.book_id, f.chunk_id FROM chunks_fts f JOIN chunks c ON c.book_id = f.book_id AND c.chunk_id = f.chunk_id WHERE chunks_fts MATCH ?`;
      const ftsArgs: any[] = [ftsQuery];
      if (bookIds.length > 0) {
        const placeholders = bookIds.map(() => '?').join(', ');
        ftsSql += ` AND f.book_id IN (${placeholders})`;
        ftsArgs.push(...bookIds);
      }
      ftsSql += ` ORDER BY bm25(chunks_fts) LIMIT ?`;
      ftsArgs.push(topK * 8);

      const ftsRows = db.prepare(ftsSql).all(...ftsArgs) as { book_id: string; chunk_id: number }[];
      for (const r of ftsRows) {
        const maxCid = maxChunkIdByBook[r.book_id] || 0;
        if (maxCid > 0 && r.chunk_id > maxCid) continue;
        bm25Order.push(`${r.book_id}:${r.chunk_id}`);
      }
    } catch {
      // Ignore malformed FTS query
    }
  }

  const rrfScores = new Map<string, number>();
  const K = 60;
  vecScores.slice(0, topK * 6).forEach((item, rank) => {
    rrfScores.set(item.key, (rrfScores.get(item.key) || 0) + 1 / (K + rank + 1));
  });
  bm25Order.forEach((key, rank) => {
    rrfScores.set(key, (rrfScores.get(key) || 0) + 1 / (K + rank + 1));
  });

  const vecMap = new Map(vecScores.map((v) => [v.key, v.score]));
  const sortedKeys = Array.from(rrfScores.entries()).sort((a, b) => b[1] - a[1]);

  const perBookCount = new Map<string, number>();
  const selectedKeys: { key: string; bookId: string; chunkId: number; rrf: number }[] = [];
  const chunkIdsByBook = new Map<string, number[]>();

  for (const [key, rrf] of sortedKeys) {
    if (selectedKeys.length >= topK) break;
    const sepIdx = key.lastIndexOf(':');
    if (sepIdx <= 0) continue;
    const bid = key.slice(0, sepIdx);
    const cid = Number(key.slice(sepIdx + 1));
    const count = perBookCount.get(bid) || 0;
    if (count >= maxPerBook) continue;
    perBookCount.set(bid, count + 1);
    selectedKeys.push({ key, bookId: bid, chunkId: cid, rrf });
    const list = chunkIdsByBook.get(bid) || [];
    list.push(cid);
    chunkIdsByBook.set(bid, list);
  }

  const rowByKey = new Map<string, ChunkRow>();
  for (const [bid, cids] of chunkIdsByBook.entries()) {
    const placeholders = cids.map(() => '?').join(',');
    const rows = db
      .prepare(
        `SELECT id, book_id, chunk_id, chapter_name, text, coordinates_json, NULL as embedding
         FROM chunks WHERE book_id = ? AND chunk_id IN (${placeholders})`
      )
      .all(bid, ...cids) as ChunkRow[];
    for (const r of rows) {
      rowByKey.set(`${r.book_id}:${r.chunk_id}`, r);
    }
  }

  const chunks: LibraryChunkHit[] = [];
  for (const sel of selectedKeys) {
    const row = rowByKey.get(sel.key);
    if (!row) continue;
    const meta = bookMap.get(row.book_id) || { title: 'Untitled', author: 'Unknown' };
    const base = rowToRetrieved(row, vecMap.get(sel.key) ?? sel.rrf, meta);
    chunks.push({
      ...base,
      id: `${row.book_id}_chunk_${row.chunk_id}`,
      book_id: row.book_id,
      book_title: meta.title,
      book_author: meta.author,
    });
  }

  // 2. Highlights / annotations search (hybrid keyword + semantic embeddings)
  const annotations: LibraryAnnotationHit[] = [];
  if (params.includeAnnotations !== false && (lowerTokens.length > 0 || hasQueryVec)) {
    let annSql = `SELECT id, book_id, type, color, chapter_title, text, note, created_at, embedding FROM annotations`;
    const annArgs: any[] = [];
    if (bookIds.length > 0) {
      const placeholders = bookIds.map(() => '?').join(', ');
      annSql += ` WHERE book_id IN (${placeholders})`;
      annArgs.push(...bookIds);
    }
    const annRows = db.prepare(annSql).all(...annArgs) as any[];
    const scoredAnn = annRows
      .map((a) => {
        const kwScore = scoreTextMatch(`${a.text || ''} ${a.note || ''} ${a.chapter_title || ''}`, queryLower, lowerTokens);
        let semScore = 0;
        if (hasQueryVec && params.queryVector && a.embedding) {
          semScore = cosineSimilarity(params.queryVector, bufferToFloat32(a.embedding));
        }
        const total = kwScore + (semScore > 0.25 ? semScore * 10 : 0);
        return { row: a, score: total };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 10);

    for (const { row: a } of scoredAnn) {
      const meta = bookMap.get(a.book_id) || { title: 'Untitled', author: 'Unknown' };
      annotations.push({
        id: a.id,
        book_id: a.book_id,
        book_title: meta.title,
        book_author: meta.author,
        type: a.type || 'highlight',
        color: a.color || 'yellow',
        chapter_title: a.chapter_title || '',
        text: a.text || '',
        note: a.note || '',
        created_at: a.created_at || '',
      });
    }
  }

  // 3. Standalone notes search
  const notes: LibraryNoteHit[] = [];
  if (params.includeNotes !== false && lowerTokens.length > 0) {
    let noteSql = `SELECT id, book_id, title, content, updated_at FROM notes`;
    const noteArgs: any[] = [];
    if (bookIds.length > 0) {
      const placeholders = bookIds.map(() => '?').join(', ');
      noteSql += ` WHERE book_id IN (${placeholders})`;
      noteArgs.push(...bookIds);
    }
    const noteRows = db.prepare(noteSql).all(...noteArgs) as any[];
    const scoredNotes = noteRows
      .map((n) => ({
        row: n,
        score: scoreTextMatch(`${n.title || ''} ${n.content || ''}`, queryLower, lowerTokens),
      }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 10);

    for (const { row: n } of scoredNotes) {
      const meta = bookMap.get(n.book_id) || { title: 'Untitled', author: 'Unknown' };
      notes.push({
        id: n.id,
        book_id: n.book_id,
        book_title: meta.title,
        book_author: meta.author,
        title: n.title || 'Untitled',
        content: n.content || '',
        updated_at: n.updated_at || '',
      });
    }
  }

  return { chunks, annotations, notes };
}
