import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import JSZip from 'jszip';
import * as cheerio from 'cheerio';
import { getDb, getUploadsDir, float32ToBuffer } from './db';
import { embedBatch } from './embeddings';

interface ParsedSection {
  chapterName: string;
  text: string;
  cfiStart?: string;
  pageNumber?: number;
  xhtmlPath?: string;
}

interface ParsedTOCEntry {
  title: string;
  level: number;
  index: number;
  cfi?: string;
  page_number?: number | null;
}

export async function extractBookMetadata(
  filePath: string,
  fileType: string
): Promise<{ title: string; author: string; coverUrl: string }> {
  const fallbackTitle = path.basename(filePath).replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
  if (fileType.toLowerCase() !== 'epub' && !filePath.toLowerCase().endsWith('.epub')) {
    return { title: fallbackTitle, author: 'Unknown Author', coverUrl: '' };
  }

  try {
    const zip = await JSZip.loadAsync(fs.readFileSync(filePath));
    const containerXml = await zip.file('META-INF/container.xml')?.async('text');
    if (!containerXml) return { title: fallbackTitle, author: 'Unknown Author', coverUrl: '' };

    const $c = cheerio.load(containerXml, { xmlMode: true });
    const opfPath = $c('rootfile').attr('full-path');
    if (!opfPath) return { title: fallbackTitle, author: 'Unknown Author', coverUrl: '' };

    const opfDir = path.posix.dirname(opfPath);
    const opfXml = await zip.file(opfPath)?.async('text');
    if (!opfXml) return { title: fallbackTitle, author: 'Unknown Author', coverUrl: '' };

    const $opf = cheerio.load(opfXml, { xmlMode: true });
    const title = ($opf('dc\\:title, title').first().text() || fallbackTitle).trim();
    const author = ($opf('dc\\:creator, creator').first().text() || 'Unknown Author').trim();

    let coverUrl = '';
    let coverHref = $opf('item[properties~="cover-image"]').attr('href') || '';
    if (!coverHref) {
      const coverMeta = $opf('meta[name="cover"]').attr('content');
      if (coverMeta) {
        coverHref =
          $opf(`item[id="${coverMeta}"]`).attr('href') ||
          $opf(`item[href="${coverMeta}"]`).attr('href') ||
          (/\.(jpe?g|png|webp|gif)$/i.test(coverMeta) ? coverMeta : '');
      }
    }
    if (!coverHref) {
      // Fallback: find any manifest image item whose id or href looks like a cover
      $opf('manifest item').each((_, el) => {
        if (coverHref) return;
        const mt = ($opf(el).attr('media-type') || '').toLowerCase();
        const id = ($opf(el).attr('id') || '').toLowerCase();
        const href = $opf(el).attr('href') || '';
        if (mt.startsWith('image/') && (id.includes('cover') || href.toLowerCase().includes('cover'))) {
          coverHref = href;
        }
      });
    }
    if (coverHref) {
      const fullCoverPath = opfDir === '.' ? coverHref : path.posix.join(opfDir, coverHref);
      const coverFile =
        zip.file(decodeURIComponent(fullCoverPath)) ||
        zip.file(fullCoverPath) ||
        zip.file(coverHref);
      if (coverFile) {
        const ext = path.extname(coverHref) || '.jpg';
        const coverName = `cover_${crypto.randomBytes(12).toString('hex')}${ext}`;
        const buf = await coverFile.async('nodebuffer');
        fs.writeFileSync(path.join(getUploadsDir(), coverName), buf);
        coverUrl = `/uploads/${coverName}`;
      }
    }

    return { title, author, coverUrl };
  } catch {
    return { title: fallbackTitle, author: 'Unknown Author', coverUrl: '' };
  }
}

async function parseEpub(filePath: string): Promise<{ sections: ParsedSection[]; toc: ParsedTOCEntry[] }> {
  const zip = await JSZip.loadAsync(fs.readFileSync(filePath));
  const containerXml = await zip.file('META-INF/container.xml')?.async('text');
  if (!containerXml) throw new Error('Invalid EPUB: missing container.xml');

  const $c = cheerio.load(containerXml, { xmlMode: true });
  const opfPath = $c('rootfile').attr('full-path');
  if (!opfPath) throw new Error('Invalid EPUB: missing OPF path');

  const opfDir = path.posix.dirname(opfPath);
  const opfXml = await zip.file(opfPath)?.async('text');
  if (!opfXml) throw new Error('Invalid EPUB: missing OPF file');

  const $opf = cheerio.load(opfXml, { xmlMode: true });

  // Manifest map: id -> href
  const manifest = new Map<string, string>();
  $opf('manifest item').each((_, el) => {
    const id = $opf(el).attr('id');
    const href = $opf(el).attr('href');
    if (id && href) manifest.set(id, href);
  });

  // Parse TOC (EPUB3 nav or EPUB2 toc.ncx) -> href -> title
  const hrefToChapter = new Map<string, { title: string; level: number }>();
  const toc: ParsedTOCEntry[] = [];

  const navItem = $opf('manifest item[properties~="nav"]').attr('href');
  const ncxId = $opf('spine').attr('toc');
  const ncxHref = ncxId ? manifest.get(ncxId) : undefined;

  if (navItem) {
    const navPath = opfDir === '.' ? navItem : path.posix.join(opfDir, navItem);
    const navHtml = await zip.file(decodeURIComponent(navPath))?.async('text');
    if (navHtml) {
      const $nav = cheerio.load(navHtml);
      $nav('nav a').each((idx, el) => {
        const href = ($nav(el).attr('href') || '').split('#')[0];
        const title = $nav(el).text().replace(/\s+/g, ' ').trim();
        if (href && title) {
          const clean = path.posix.normalize(href);
          if (!hrefToChapter.has(clean)) {
            hrefToChapter.set(clean, { title, level: 1 });
            toc.push({ title, level: 1, index: idx });
          }
        }
      });
    }
  } else if (ncxHref) {
    const ncxPath = opfDir === '.' ? ncxHref : path.posix.join(opfDir, ncxHref);
    const ncxXml = await zip.file(decodeURIComponent(ncxPath))?.async('text');
    if (ncxXml) {
      const $ncx = cheerio.load(ncxXml, { xmlMode: true });
      $ncx('navPoint').each((idx, el) => {
        const title = $ncx(el).children('navLabel').text().replace(/\s+/g, ' ').trim();
        const src = ($ncx(el).children('content').attr('src') || '').split('#')[0];
        if (src && title) {
          const clean = path.posix.normalize(src);
          if (!hrefToChapter.has(clean)) {
            hrefToChapter.set(clean, { title, level: 1 });
            toc.push({ title, level: 1, index: idx });
          }
        }
      });
    }
  }

  // Walk spine in reading order, forward-filling chapter names
  const sections: ParsedSection[] = [];
  let lastChapter = 'Beginning';
  let spineIdx = 0;

  const spineRefs: string[] = [];
  $opf('spine itemref').each((_, el) => {
    const idref = $opf(el).attr('idref');
    if (idref && manifest.has(idref)) spineRefs.push(manifest.get(idref)!);
  });

  for (const href of spineRefs) {
    spineIdx++;
    const fullPath = opfDir === '.' ? href : path.posix.join(opfDir, href);
    const file = zip.file(decodeURIComponent(fullPath)) || zip.file(fullPath);
    if (!file) continue;

    const html = await file.async('text');
    const $ = cheerio.load(html);
    $('script, style').remove();
    const text = $('body').text().replace(/\s+/g, ' ').trim();
    if (text.length < 20) continue;

    const cleanHref = path.posix.normalize(href);
    const matched =
      hrefToChapter.get(cleanHref) ||
      hrefToChapter.get(path.posix.basename(cleanHref));
    if (matched) {
      lastChapter = matched.title;
    }

    const cfi = `epubcfi(/6/${spineIdx * 2}!/4/2/1:0)`;
    sections.push({
      chapterName: lastChapter,
      text,
      cfiStart: cfi,
      xhtmlPath: href,
    });
  }

  return { sections, toc };
}

async function parsePdf(filePath: string): Promise<{ sections: ParsedSection[]; toc: ParsedTOCEntry[] }> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = new Uint8Array(fs.readFileSync(filePath));
  const doc = await pdfjs.getDocument({ data, useSystemFonts: true }).promise;

  const sections: ParsedSection[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const text = content.items
      .map((item: any) => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (text.length > 10) {
      sections.push({
        chapterName: `Page ${p}`,
        text,
        pageNumber: p,
      });
    }
  }

  return { sections, toc: [] };
}

function chunkSections(sections: ParsedSection[], targetChars = 850, overlapChars = 120) {
  const chunks: {
    chunk_id: number;
    chapter_name: string;
    text: string;
    coordinates: Record<string, any>;
  }[] = [];

  let chunkId = 0;
  for (const sec of sections) {
    const words = sec.text.split(' ');
    let current = '';

    for (const w of words) {
      if (current.length + w.length + 1 > targetChars && current.length > 0) {
        chunks.push({
          chunk_id: chunkId++,
          chapter_name: sec.chapterName,
          text: current.trim(),
          coordinates: {
            epub_cfi_start: sec.cfiStart || null,
            page_range: sec.pageNumber ? [sec.pageNumber, sec.pageNumber] : null,
            xhtml_paths: sec.xhtmlPath ? [sec.xhtmlPath] : null,
          },
        });
        current = current.slice(-overlapChars) + ' ' + w;
      } else {
        current = current ? current + ' ' + w : w;
      }
    }

    if (current.trim().length > 20) {
      chunks.push({
        chunk_id: chunkId++,
        chapter_name: sec.chapterName,
        text: current.trim(),
        coordinates: {
          epub_cfi_start: sec.cfiStart || null,
          page_range: sec.pageNumber ? [sec.pageNumber, sec.pageNumber] : null,
          xhtml_paths: sec.xhtmlPath ? [sec.xhtmlPath] : null,
        },
      });
    }
  }

  return chunks;
}

function updateJob(jobId: string, fields: Record<string, any>) {
  const db = getDb();
  const keys = Object.keys(fields);
  const setClause = keys.map((k) => `${k} = ?`).join(', ');
  const values = keys.map((k) => fields[k]);
  db.prepare(`UPDATE processing_jobs SET ${setClause}, updated_at = datetime('now') WHERE id = ?`).run(
    ...values,
    jobId
  );
}

export async function processBookJob(jobId: string): Promise<void> {
  const db = getDb();
  const job = db.prepare(`SELECT * FROM processing_jobs WHERE id = ?`).get(jobId) as any;
  if (!job) return;

  try {
    updateJob(jobId, { status: 'processing', current_stage: 'extracting', progress_percent: 15, progress_message: 'Extracting book text...' });

    const localFilePath = job.file_url.startsWith('/uploads/')
      ? path.join(getUploadsDir(), path.basename(job.file_url))
      : job.file_url;

    const isPdf = job.file_type.toLowerCase() === 'pdf' || localFilePath.toLowerCase().endsWith('.pdf');
    const { sections, toc } = isPdf ? await parsePdf(localFilePath) : await parseEpub(localFilePath);

    updateJob(jobId, { current_stage: 'chunking', progress_percent: 40, progress_message: 'Splitting into passages...' });
    const chunks = chunkSections(sections);

    updateJob(jobId, {
      current_stage: 'embedding',
      progress_percent: 55,
      progress_message: `Embedding ${chunks.length} passages locally...`,
    });

    const embeddings = await embedBatch(
      chunks.map((c) => c.text),
      8,
      (done, total) => {
        const pct = 55 + Math.round((done / Math.max(1, total)) * 35);
        updateJob(jobId, {
          progress_percent: pct,
          progress_message: `Embedded ${done}/${total} passages...`,
        });
      }
    );

    updateJob(jobId, { current_stage: 'indexing', progress_percent: 93, progress_message: 'Saving search index...' });

    const bookId = job.book_id || crypto.randomUUID();
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT OR REPLACE INTO books (id, user_id, title, author, cover_image_url, file_url, file_type, toc_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
      ).run(
        bookId,
        job.user_id || 'local-user',
        job.title || 'Untitled',
        job.author || 'Unknown Author',
        job.cover_image_url || '',
        job.file_url,
        isPdf ? 'pdf' : 'epub',
        JSON.stringify(toc)
      );

      db.prepare(`DELETE FROM chunks WHERE book_id = ?`).run(bookId);
      db.prepare(`DELETE FROM chunks_fts WHERE book_id = ?`).run(bookId);

      const insertChunk = db.prepare(
        `INSERT INTO chunks (book_id, chunk_id, chapter_name, text, coordinates_json, embedding)
         VALUES (?, ?, ?, ?, ?, ?)`
      );
      const insertFts = db.prepare(
        `INSERT INTO chunks_fts (book_id, chunk_id, chapter_name, text) VALUES (?, ?, ?, ?)`
      );

      for (let i = 0; i < chunks.length; i++) {
        const c = chunks[i];
        insertChunk.run(
          bookId,
          c.chunk_id,
          c.chapter_name,
          c.text,
          JSON.stringify(c.coordinates),
          float32ToBuffer(embeddings[i])
        );
        insertFts.run(bookId, c.chunk_id, c.chapter_name, c.text);
      }
    });
    tx();

    updateJob(jobId, {
      status: 'completed',
      book_id: bookId,
      current_stage: 'completed',
      progress_percent: 100,
      progress_message: `Indexed ${chunks.length} passages!`,
    });
  } catch (err: any) {
    console.error('[Ingestion] Failed:', err);
    updateJob(jobId, {
      status: 'failed',
      current_stage: 'failed',
      error_message: err?.message || String(err),
      progress_message: 'Processing failed',
    });
  }
}
