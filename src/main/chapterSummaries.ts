import OpenAI from 'openai';
import { getDb } from './db';
import { getLLMConfig } from './agent';

export interface ChapterSummaryRow {
  book_id: string;
  chapter_name: string;
  summary: string;
  start_chunk_id: number;
  end_chunk_id: number;
  model: string;
  created_at: string;
}

/**
 * Returns all cached chapter summaries for a book, optionally restricted
 * to chapters starting at or before `maxChunkId` (for spoiler-free recaps).
 */
export function getCachedChapterSummaries(
  bookId: string,
  maxChunkId?: number
): ChapterSummaryRow[] {
  const db = getDb();
  if (maxChunkId && maxChunkId > 0) {
    return db
      .prepare(
        `SELECT * FROM chapter_summaries
         WHERE book_id = ? AND end_chunk_id <= ?
         ORDER BY start_chunk_id ASC`
      )
      .all(bookId, maxChunkId) as ChapterSummaryRow[];
  }
  return db
    .prepare(
      `SELECT * FROM chapter_summaries
       WHERE book_id = ?
       ORDER BY start_chunk_id ASC`
    )
    .all(bookId) as ChapterSummaryRow[];
}

const BOILERPLATE_CHAPTER_RE =
  /^(beginning|welcome|table of contents|contents|copyright(\s+page)?|acknowledgments?|acknowledgements?|also by\b|acclaim for\b|praise for\b|dedication|title page|half title|colophon|about the author|cover)$/i;

/**
 * Lazy-generates and caches a concise chapter summary using the `indexing`
 * LLM role (falling back to the main configured model).
 */
export async function getOrCreateChapterSummary(
  bookId: string,
  chapterName: string
): Promise<ChapterSummaryRow | null> {
  if (BOILERPLATE_CHAPTER_RE.test((chapterName || '').trim())) {
    return null;
  }
  const db = getDb();
  const cached = db
    .prepare(`SELECT * FROM chapter_summaries WHERE book_id = ? AND chapter_name = ?`)
    .get(bookId, chapterName) as ChapterSummaryRow | undefined;
  if (cached) return cached;

  const chunks = db
    .prepare(
      `SELECT chunk_id, text FROM chunks
       WHERE book_id = ? AND chapter_name = ?
       ORDER BY chunk_id ASC`
    )
    .all(bookId, chapterName) as { chunk_id: number; text: string }[];

  if (chunks.length === 0) return null;

  const startChunkId = chunks[0].chunk_id;
  const endChunkId = chunks[chunks.length - 1].chunk_id;

  // Keep prompt compact while covering the full chapter arc
  const combined = chunks
    .map((c) => c.text.trim())
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 14_000);

  const cfg = getLLMConfig('indexing');
  if (!cfg.apiKey) {
    return null;
  }

  const client = new OpenAI({
    apiKey: cfg.apiKey,
    baseURL: cfg.baseUrl,
    defaultHeaders: { 'X-Gnoril-Role': 'indexing' },
  });
  const resp = await client.chat.completions.create({
    model: cfg.model,
    max_tokens: 280,
    messages: [
      {
        role: 'system',
        content:
          'You summarize a single book chapter concisely (3–6 sentences). Focus strictly on events, arguments, and characters that appear in the provided text. Never extrapolate or spoil later chapters.',
      },
      {
        role: 'user',
        content: `Chapter: ${chapterName}\n\n${combined}`,
      },
    ],
  });

  const summary = (resp.choices?.[0]?.message?.content || '').trim();
  if (!summary) return null;

  db.prepare(
    `INSERT OR REPLACE INTO chapter_summaries (book_id, chapter_name, summary, start_chunk_id, end_chunk_id, model)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(bookId, chapterName, summary, startChunkId, endChunkId, cfg.model);

  return db
    .prepare(`SELECT * FROM chapter_summaries WHERE book_id = ? AND chapter_name = ?`)
    .get(bookId, chapterName) as ChapterSummaryRow;
}
