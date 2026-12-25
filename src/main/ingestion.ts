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
  const rawBase = path.basename(filePath).replace(/\.[^.]+$/, '');
  const strippedBase = rawBase.replace(/^\d{10,14}[_-]+/, '').trim();
  const fallbackTitle = (strippedBase || rawBase).replace(/[_-]+/g, ' ').trim();

  if (fileType.toLowerCase() === 'pdf' || filePath.toLowerCase().endsWith('.pdf')) {
    try {
      const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const data = new Uint8Array(fs.readFileSync(filePath));
      const doc = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
      try {
        const meta = await doc.getMetadata().catch(() => null);
        const info = (meta?.info || {}) as Record<string, any>;
        const pdfTitle = typeof info.Title === 'string' ? info.Title.trim() : '';
        const pdfAuthor = typeof info.Author === 'string' ? info.Author.trim() : '';
        return {
          title: pdfTitle || fallbackTitle,
          author: pdfAuthor || 'Unknown Author',
          coverUrl: '',
        };
      } finally {
        await (doc as any).destroy?.().catch(() => {});
      }
    } catch {
      return { title: fallbackTitle, author: 'Unknown Author', coverUrl: '' };
    }
  }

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

  // Parse TOC (EPUB3 nav or EPUB2 toc.ncx), preserving #fragment anchors and nesting levels
  interface RawTocEntry {
    title: string;
    level: number;
    filePath: string;
    fragment: string | null;
  }
  const fileToTocEntries = new Map<string, RawTocEntry[]>();
  const toc: ParsedTOCEntry[] = [];

  const addTocEntry = (baseDir: string, rawHref: string, title: string, level: number, parentTitle?: string) => {
    const [hrefPart, fragPart] = rawHref.split('#');
    if (!hrefPart || !title) return;
    let decoded = hrefPart;
    try {
      decoded = decodeURIComponent(hrefPart);
    } catch {
      // keep raw
    }
    const resolvedFromBase = baseDir === '.' ? path.posix.normalize(decoded) : path.posix.normalize(path.posix.join(baseDir, decoded));
    const relToOpf = opfDir === '.' ? resolvedFromBase : path.posix.relative(opfDir, resolvedFromBase);
    const cleanFile = path.posix.normalize(relToOpf);
    const fragment = fragPart ? fragPart.trim() : null;

    const qualifiedTitle = parentTitle && level > 1 ? `${parentTitle} — ${title}` : title;
    const existing = fileToTocEntries.get(cleanFile) || [];
    // Deduplicate identical file + fragment + title
    if (!existing.some((e) => e.fragment === fragment && e.title === qualifiedTitle)) {
      const entry: RawTocEntry = { title: qualifiedTitle, level, filePath: cleanFile, fragment };
      existing.push(entry);
      fileToTocEntries.set(cleanFile, existing);
      toc.push({ title: qualifiedTitle, level, index: toc.length });
    }
  };

  const navItem = $opf('manifest item[properties~="nav"]').attr('href');
  const ncxId = $opf('spine').attr('toc');
  const ncxHref = ncxId ? manifest.get(ncxId) : undefined;

  if (navItem) {
    const navPath = opfDir === '.' ? navItem : path.posix.join(opfDir, navItem);
    const navDir = path.posix.dirname(navPath);
    const navHtml = await zip.file(decodeURIComponent(navPath))?.async('text');
    if (navHtml) {
      const $nav = cheerio.load(navHtml);
      const tocNav = $nav('nav[epub\\:type="toc"], nav[role="doc-toc"]').first();
      const rootNav = tocNav.length > 0 ? tocNav : $nav('nav').first();
      const parentByLevel = new Map<number, string>();
      rootNav.find('a').each((_, el) => {
        const href = $nav(el).attr('href') || '';
        const title = $nav(el).text().replace(/\s+/g, ' ').trim();
        const level = Math.max(1, $nav(el).parents('ol, ul').length);
        const parentTitle = level > 1 ? parentByLevel.get(level - 1) : undefined;
        parentByLevel.set(level, title);
        addTocEntry(navDir, href, title, level, parentTitle);
      });
    }
  } else if (ncxHref) {
    const ncxPath = opfDir === '.' ? ncxHref : path.posix.join(opfDir, ncxHref);
    const ncxDir = path.posix.dirname(ncxPath);
    const ncxXml = await zip.file(decodeURIComponent(ncxPath))?.async('text');
    if (ncxXml) {
      const $ncx = cheerio.load(ncxXml, { xmlMode: true });
      $ncx('navPoint').each((_, el) => {
        const title = $ncx(el).children('navLabel').text().replace(/\s+/g, ' ').trim();
        const src = $ncx(el).children('content').attr('src') || '';
        const level = Math.max(1, $ncx(el).parents('navPoint').length + 1);
        const parentEl = $ncx(el).parent('navPoint');
        const parentTitle = parentEl.length > 0 ? parentEl.children('navLabel').text().replace(/\s+/g, ' ').trim() : undefined;
        addTocEntry(ncxDir, src, title, level, parentTitle);
      });
    }
  }

  // Build basename fallback index for EPUBs with inconsistent relative paths
  const basenameToTocEntries = new Map<string, RawTocEntry[]>();
  for (const [k, entries] of fileToTocEntries.entries()) {
    const base = path.posix.basename(k);
    if (!basenameToTocEntries.has(base)) basenameToTocEntries.set(base, entries);
  }

  // Walk spine in reading order, splitting by referenced #fragment anchors when present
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

    const cleanHref = path.posix.normalize(href);
    const entries =
      fileToTocEntries.get(cleanHref) ||
      basenameToTocEntries.get(path.posix.basename(cleanHref)) ||
      [];

    const cfi = `epubcfi(/6/${spineIdx * 2}!/4/2/1:0)`;
    const fragmentEntries = entries.filter((e) => Boolean(e.fragment));

    if (fragmentEntries.length > 0 && entries.length > 1) {
      // Check if there is a top-of-file entry (without fragment)
      const fileTopEntry = entries.find((e) => !e.fragment);
      if (fileTopEntry) {
        lastChapter = fileTopEntry.title;
      }

      // Build map of id -> element inside body to avoid CSS selector escaping issues
      const idMap = new Map<string, ReturnType<typeof $>>();
      $('body [id], body [name]').each((_, el) => {
        const idAttr = $(el).attr('id') || $(el).attr('name');
        if (idAttr && !idMap.has(idAttr)) {
          idMap.set(idAttr, $(el));
        }
      });

      const markerToken = (idx: number) => `[[GNORIL_ANCHOR_${idx}]]`;
      const insertedOrder: { idx: number; title: string }[] = [];

      fragmentEntries.forEach((entry, idx) => {
        const target = entry.fragment ? idMap.get(entry.fragment) : undefined;
        if (target) {
          target.before(markerToken(idx));
          insertedOrder.push({ idx, title: entry.title });
        }
      });

      if (insertedOrder.length > 0) {
        const rawBody = $('body').text();
        const parts = rawBody.split(/\[\[GNORIL_ANCHOR_(\d+)\]\]/);
        // parts = [preamble, idx0, text0, idx1, text1, ...]
        const preamble = (parts[0] || '').replace(/\s+/g, ' ').trim();
        if (preamble.length >= 20) {
          sections.push({
            chapterName: lastChapter,
            text: preamble,
            cfiStart: cfi,
            xhtmlPath: href,
          });
        }
        const titleByIdx = new Map(insertedOrder.map((x) => [String(x.idx), x.title]));
        for (let i = 1; i < parts.length; i += 2) {
          const anchorTitle = titleByIdx.get(parts[i]);
          if (anchorTitle) lastChapter = anchorTitle;
          const sliceText = (parts[i + 1] || '').replace(/\s+/g, ' ').trim();
          if (sliceText.length >= 20) {
            sections.push({
              chapterName: lastChapter,
              text: sliceText,
              cfiStart: cfi,
              xhtmlPath: href,
            });
          }
        }
        continue;
      }
    }

    const text = $('body').text().replace(/\s+/g, ' ').trim();
    if (text.length < 20) continue;

    if (entries.length > 0) {
      lastChapter = entries[0].title;
    }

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

  // Extract embedded PDF outline (bookmarks/TOC) and resolve destinations to 1-based page numbers
  const toc: ParsedTOCEntry[] = [];
  const outlineEntries: { title: string; level: number; pageNumber: number }[] = [];

  const resolveDestPage = async (dest: any): Promise<number | null> => {
    try {
      let resolved = dest;
      if (typeof dest === 'string') {
        resolved = await doc.getDestination(dest);
      }
      if (!Array.isArray(resolved) || resolved.length === 0) return null;
      const ref = resolved[0];
      if (typeof ref === 'number') {
        return ref + 1;
      }
      if (ref && typeof ref === 'object') {
        const pageIndex = await doc.getPageIndex(ref);
        return pageIndex + 1;
      }
    } catch {
      // ignore unresolvable outline destination
    }
    return null;
  };

  const walkOutline = async (items: any[], level: number) => {
    for (const item of items) {
      const title = String(item?.title || '').replace(/\s+/g, ' ').trim();
      const pageNum = item?.dest ? await resolveDestPage(item.dest) : null;
      if (title && pageNum !== null && pageNum >= 1 && pageNum <= doc.numPages) {
        outlineEntries.push({ title, level, pageNumber: pageNum });
        toc.push({ title, level, index: toc.length });
      }
      if (Array.isArray(item?.items) && item.items.length > 0) {
        await walkOutline(item.items, level + 1);
      }
    }
  };

  try {
    const outline = await doc.getOutline();
    if (Array.isArray(outline) && outline.length > 0) {
      await walkOutline(outline, 1);
    }
  } catch {
    // PDF has no readable outline; fall back to page labels
  }

  // Sort outline entries by page number (preserving order on same page) to forward-fill chapter names
  const sortedOutline = [...outlineEntries].sort((a, b) => a.pageNumber - b.pageNumber);
  const getChapterForPage = (pageNum: number): string => {
    if (sortedOutline.length === 0) return `Page ${pageNum}`;
    let matched: string | null = null;
    for (const entry of sortedOutline) {
      if (entry.pageNumber <= pageNum) {
        matched = entry.title;
      } else {
        break;
      }
    }
    return matched || `Page ${pageNum}`;
  };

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
        chapterName: getChapterForPage(p),
        text,
        pageNumber: p,
      });
    }
  }

  return { sections, toc };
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
