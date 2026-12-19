import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import ePub, { type Book, type Rendition } from 'epubjs';
import { Document, Page, pdfjs } from 'react-pdf';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url';
import 'react-pdf/dist/Page/TextLayer.css';
import 'react-pdf/dist/Page/AnnotationLayer.css';
import { FiChevronLeft, FiChevronRight, FiExternalLink, FiLoader, FiX } from 'react-icons/fi';
import { fetchBook, type LibrarySearchChunk } from '@/services/api';
import { downloadBook } from '@/lib/bookCache';
import { getActivePalette } from '@/lib/themes';

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface CitationPreviewProps {
    chunk: LibrarySearchChunk;
    onClose: () => void;
    onOpenBook: (bookId: string) => void;
}

function extractSearchNeedles(text: string): string[] {
    const clean = (text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    const words = clean.split(' ').filter(Boolean);
    const needles: string[] = [];
    // Try phrases from the beginning and middle of the chunk for reliable matching
    if (words.length >= 6) {
        needles.push(words.slice(0, 8).join(' '));
        const mid = Math.floor(words.length / 2);
        needles.push(words.slice(mid, mid + 8).join(' '));
        needles.push(words.slice(0, 5).join(' '));
    } else {
        needles.push(clean);
    }
    return needles.filter((n) => n.length >= 8);
}

function highlightAndScrollInDoc(doc: Document, chunkText: string) {
    // Clear previous preview highlight
    doc.querySelectorAll('[data-gnoril-preview-hl="true"]').forEach((el) => {
        (el as HTMLElement).style.backgroundColor = '';
        (el as HTMLElement).style.borderRadius = '';
        el.removeAttribute('data-gnoril-preview-hl');
    });

    const needles = extractSearchNeedles(chunkText);
    if (needles.length === 0) return;

    const candidates = Array.from(doc.querySelectorAll('p, div, li, blockquote, h1, h2, h3, h4, span'));
    const lowerNeedles = needles.map((n) => n.toLowerCase());

    let bestEl: HTMLElement | null = null;
    for (const needle of lowerNeedles) {
        for (const el of candidates) {
            // Prefer leaf-ish text containers over large wrapper divs
            if (el.tagName === 'DIV' && el.querySelector('p, div')) continue;
            const normalized = (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
            if (normalized.includes(needle)) {
                bestEl = el as HTMLElement;
                break;
            }
        }
        if (bestEl) break;
    }

    if (bestEl) {
        bestEl.setAttribute('data-gnoril-preview-hl', 'true');
        bestEl.style.backgroundColor = 'rgba(255, 220, 120, 0.28)';
        bestEl.style.borderRadius = '6px';
        bestEl.style.transition = 'background-color 0.2s ease';
        bestEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
}

export function CitationPreview({ chunk, onClose, onOpenBook }: CitationPreviewProps) {
    const [fileType, setFileType] = useState<'epub' | 'pdf' | null>(null);
    const [bookBuffer, setBookBuffer] = useState<ArrayBuffer | null>(null);
    const [loadedBookId, setLoadedBookId] = useState<string | null>(null);
    const [resolvedTitle, setResolvedTitle] = useState<string>(chunk.book_title || 'Passage Preview');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Resizable panel width (defaults to ~54% of viewport, clamped 520px–960px)
    const [panelWidth, setPanelWidth] = useState<number>(() =>
        Math.min(960, Math.max(540, Math.round(window.innerWidth * 0.54)))
    );
    const [isResizing, setIsResizing] = useState(false);
    const draggingRef = useRef(false);

    useEffect(() => {
        const onMouseMove = (e: MouseEvent) => {
            if (!draggingRef.current) return;
            const next = Math.min(window.innerWidth - 360, Math.max(360, window.innerWidth - e.clientX));
            setPanelWidth(next);
        };
        const onMouseUp = () => {
            if (!draggingRef.current) return;
            draggingRef.current = false;
            setIsResizing(false);
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
        };
        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
        return () => {
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', onMouseUp);
        };
    }, []);

    // PDF state
    const [numPages, setNumPages] = useState<number>(0);
    const [pdfPage, setPdfPage] = useState<number>(chunk.page_number || 1);
    const [containerWidth, setContainerWidth] = useState<number>(360);
    const pdfContainerRef = useRef<HTMLDivElement>(null);

    // EPUB state
    const epubContainerRef = useRef<HTMLDivElement>(null);
    const epubBookRef = useRef<Book | null>(null);
    const epubRenditionRef = useRef<Rendition | null>(null);
    const [epubReady, setEpubReady] = useState(false);

    // Keep PDF page synced when clicking different citations
    useEffect(() => {
        if (chunk.page_number && chunk.page_number > 0) {
            setPdfPage(chunk.page_number);
        }
    }, [chunk.book_id, chunk.page_number, chunk.chunk_id]);

    // Track container width for responsive PDF page rendering
    useEffect(() => {
        const el = pdfContainerRef.current;
        if (!el) return;
        const update = () => {
            const w = Math.max(240, Math.floor(el.clientWidth - 24));
            setContainerWidth(w);
        };
        update();
        const ro = new ResizeObserver(update);
        ro.observe(el);
        return () => ro.disconnect();
    }, [fileType]);

    // Load book metadata & binary whenever chunk.book_id changes
    useEffect(() => {
        if (!chunk.book_id) {
            setFileType(null);
            setBookBuffer(null);
            setLoadedBookId(null);
            setResolvedTitle(chunk.book_title || 'Passage Preview');
            return;
        }

        if (loadedBookId === chunk.book_id && bookBuffer) {
            return;
        }

        let cancelled = false;
        setLoading(true);
        setError(null);
        setEpubReady(false);

        (async () => {
            try {
                const meta = await fetchBook(chunk.book_id);
                const buffer = await downloadBook(chunk.book_id);
                if (cancelled) return;
                setFileType((meta.file_type === 'pdf' ? 'pdf' : 'epub'));
                setResolvedTitle(meta.title || chunk.book_title || 'Passage Preview');
                setBookBuffer(buffer);
                setLoadedBookId(chunk.book_id);
            } catch (err: any) {
                if (cancelled) return;
                console.error('[CitationPreview] Failed to load book:', err);
                setError('Could not render book preview.');
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [chunk.book_id, chunk.book_title, loadedBookId, bookBuffer]);

    // Stable PDF file prop (avoid re-parsing PDF document on every render)
    const pdfFile = useMemo(() => {
        if (fileType !== 'pdf' || !bookBuffer) return null;
        return { data: new Uint8Array(bookBuffer.slice(0)) };
    }, [fileType, bookBuffer]);

    // Initialize EPUB rendition when an EPUB book is loaded
    useEffect(() => {
        if (fileType !== 'epub' || !bookBuffer || !epubContainerRef.current) return;

        let disposed = false;
        const container = epubContainerRef.current;
        container.innerHTML = '';

        const book = ePub(bookBuffer.slice(0));
        epubBookRef.current = book;

        const rendition = book.renderTo(container, {
            width: '100%',
            height: '100%',
            flow: 'scrolled-doc',
            spread: 'none',
            allowScriptedContent: false,
        });
        epubRenditionRef.current = rendition;

        const palette = getActivePalette();
        rendition.themes.default({
            html: {
                'overflow-x': 'hidden !important',
                'scrollbar-width': 'none !important',
                '-ms-overflow-style': 'none !important',
            },
            body: {
                'background-color': `${palette.reader.bg} !important`,
                color: `${palette.reader.fg} !important`,
                'font-family': 'system-ui, -apple-system, sans-serif !important',
                'line-height': '1.65 !important',
                'font-size': '14px !important',
                padding: '16px 18px !important',
                margin: '0 !important',
                'overflow-x': 'hidden !important',
                'scrollbar-width': 'none !important',
                '-ms-overflow-style': 'none !important',
            },
            'html::-webkit-scrollbar, body::-webkit-scrollbar': {
                display: 'none !important',
                width: '0 !important',
                height: '0 !important',
            },
            'p, div, span, li, blockquote': {
                color: `${palette.reader.fg} !important`,
            },
            a: {
                color: `${palette.reader.link} !important`,
            },
        });

        (book as any).ready
            .then(() => {
                if (disposed) return;
                setEpubReady(true);
            })
            .catch((err) => {
                if (disposed) return;
                console.error('[CitationPreview] EPUB ready failed:', err);
                setError('Failed to render EPUB section.');
            });

        return () => {
            disposed = true;
            setEpubReady(false);
            try {
                (rendition as any).destroy?.();
            } catch {
                // ignore
            }
            try {
                (book as any).destroy?.();
            } catch {
                // ignore
            }
            epubRenditionRef.current = null;
            epubBookRef.current = null;
        };
    }, [fileType, bookBuffer]);

    // Navigate EPUB rendition to the cited section and highlight the matching passage
    useEffect(() => {
        if (fileType !== 'epub' || !epubReady || !epubRenditionRef.current || !epubBookRef.current) return;

        const rendition = epubRenditionRef.current;
        const book = epubBookRef.current;
        let cancelled = false;

        const displayTarget = async () => {
            const candidates: string[] = [];
            if (chunk.xhtml_path) {
                const spineItems: any[] = (book.spine as any)?.spineItems || [];
                const cleanTarget = chunk.xhtml_path.replace(/^\/+/, '');
                const matched = spineItems.find(
                    (s) =>
                        s.href === cleanTarget ||
                        s.href?.endsWith(cleanTarget) ||
                        cleanTarget.endsWith(s.href)
                );
                if (matched?.href) candidates.push(matched.href);
                candidates.push(cleanTarget);
            }
            if (chunk.location) {
                candidates.push(chunk.location);
            }

            let displayed = false;
            for (const target of candidates) {
                if (cancelled) return;
                try {
                    await rendition.display(target);
                    displayed = true;
                    break;
                } catch {
                    // try next candidate
                }
            }
            if (!displayed && !cancelled) {
                try {
                    await rendition.display();
                } catch {
                    // ignore
                }
            }

            if (cancelled) return;
            // Highlight & scroll to cited region inside iframe
            setTimeout(() => {
                if (cancelled) return;
                const iframe = epubContainerRef.current?.querySelector('iframe');
                const doc = iframe?.contentDocument;
                if (doc) {
                    highlightAndScrollInDoc(doc, chunk.content);
                }
            }, 120);
        };

        displayTarget();
        return () => {
            cancelled = true;
        };
    }, [fileType, epubReady, chunk.location, chunk.xhtml_path, chunk.content, chunk.chunk_id]);

    // Highlight matching text spans on rendered PDF text layer
    const handlePdfTextLayerRendered = () => {
        const container = pdfContainerRef.current;
        if (!container) return;
        const needles = extractSearchNeedles(chunk.content).map((n) => n.toLowerCase());
        if (needles.length === 0) return;

        const spans = Array.from(container.querySelectorAll('.react-pdf__Page__textContent span')) as HTMLElement[];
        spans.forEach((s) => {
            s.style.backgroundColor = '';
            s.style.borderRadius = '';
        });

        // Build sliding window across spans to find matching words
        const keywords = Array.from(
            new Set(
                (chunk.content || '')
                    .toLowerCase()
                    .replace(/[^\w\s]/g, ' ')
                    .split(/\s+/)
                    .filter((w) => w.length >= 5)
            )
        ).slice(0, 12);

        let firstMatched: HTMLElement | null = null;
        for (const span of spans) {
            const t = (span.textContent || '').toLowerCase();
            if (!t.trim()) continue;
            const matched =
                needles.some((n) => t.includes(n.slice(0, 16))) ||
                keywords.filter((kw) => t.includes(kw)).length >= 2;
            if (matched) {
                span.style.backgroundColor = 'rgba(255, 220, 120, 0.35)';
                span.style.borderRadius = '2px';
                if (!firstMatched) firstMatched = span;
            }
        }
        if (firstMatched) {
            firstMatched.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    };

    const subtitle = [
        chunk.chapter_name && !chunk.chapter_name.startsWith('Page ') ? chunk.chapter_name : '',
        fileType === 'pdf'
            ? `Page ${pdfPage}${numPages ? ` of ${numPages}` : ''}`
            : chunk.page_number
              ? `Page ${chunk.page_number}`
              : chunk.chapter_name || '',
    ]
        .filter(Boolean)
        .join(' · ');

    return (
        <aside
            className="relative border-l border-border bg-background flex flex-col shrink-0"
            style={{ width: panelWidth }}
        >
            {/* Left-edge drag resize handle */}
            <div
                onMouseDown={() => {
                    draggingRef.current = true;
                    setIsResizing(true);
                    document.body.style.cursor = 'col-resize';
                    document.body.style.userSelect = 'none';
                }}
                className="absolute left-0 top-0 bottom-0 w-1.5 -ml-0.5 cursor-col-resize hover:bg-primary/30 active:bg-primary/50 transition-colors z-20"
                title="Drag to resize"
            />
            <style>{`
                .citation-pdf-preview .react-pdf__Page {
                    margin: 0 auto;
                    background-color: transparent !important;
                }
                .dark .citation-pdf-preview .react-pdf__Page__canvas {
                    filter: invert(0.92) hue-rotate(180deg) brightness(0.96) contrast(0.95);
                    mix-blend-mode: lighten;
                }
                .citation-pdf-preview .react-pdf__Page__textContent {
                    color: transparent;
                }
                .epub-container, .epub-container * {
                    scrollbar-width: none !important;
                    -ms-overflow-style: none !important;
                }
                .epub-container::-webkit-scrollbar, .epub-container *::-webkit-scrollbar {
                    display: none !important;
                    width: 0 !important;
                    height: 0 !important;
                }
            `}</style>

            {/* Header */}
            <div className="h-14 px-4 border-b border-border flex items-center justify-between gap-2 shrink-0">
                <div className="min-w-0">
                    <p className="text-xs font-semibold truncate">{resolvedTitle}</p>
                    {subtitle && (
                        <p className="text-[11px] text-muted-foreground truncate">{subtitle}</p>
                    )}
                </div>
                <button
                    onClick={onClose}
                    className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors"
                    title="Close Preview"
                >
                    <FiX className="w-4 h-4" />
                </button>
            </div>

            {/* Rendered Book Region */}
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
                {loading && (
                    <div className="flex-1 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                        <FiLoader className="w-4 h-4 animate-spin" />
                        <span>Loading book region...</span>
                    </div>
                )}

                {!loading && error && (
                    <div className="flex-1 overflow-y-auto p-5 scrollbar-none space-y-3">
                        <p className="text-xs text-muted-foreground">{error}</p>
                        {chunk.content && (
                            <blockquote className="text-sm leading-relaxed text-foreground/90 whitespace-pre-wrap border-l-2 border-primary/40 pl-3">
                                {chunk.content}
                            </blockquote>
                        )}
                    </div>
                )}

                {!loading && !error && !chunk.book_id && (
                    <div className="flex-1 overflow-y-auto p-5 scrollbar-none">
                        <blockquote className="text-sm leading-relaxed text-foreground/90 whitespace-pre-wrap border-l-2 border-primary/40 pl-3">
                            {chunk.content || 'No passage text available.'}
                        </blockquote>
                    </div>
                )}

                {/* PDF Preview */}
                {!loading && !error && fileType === 'pdf' && pdfFile && (
                    <div
                        ref={pdfContainerRef}
                        className="flex-1 overflow-y-auto p-3 scrollbar-none citation-pdf-preview"
                    >
                        <Suspense
                            fallback={
                                <div className="py-12 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                                    <FiLoader className="w-4 h-4 animate-spin" />
                                    <span>Rendering page...</span>
                                </div>
                            }
                        >
                            <Document
                                file={pdfFile}
                                suspense={false}
                                onLoadSuccess={({ numPages: total }) => setNumPages(total)}
                                loading={
                                    <div className="py-12 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                                        <FiLoader className="w-4 h-4 animate-spin" />
                                        <span>Rendering page...</span>
                                    </div>
                                }
                                error={
                                    <p className="text-xs text-muted-foreground p-4">
                                        Could not render PDF page.
                                    </p>
                                }
                            >
                                <Page
                                    pageNumber={Math.min(Math.max(1, pdfPage), numPages || pdfPage)}
                                    width={containerWidth}
                                    suspense={false}
                                    renderTextLayer={true}
                                    renderAnnotationLayer={false}
                                    onRenderTextLayerSuccess={handlePdfTextLayerRendered}
                                />
                            </Document>
                        </Suspense>
                    </div>
                )}

                {/* EPUB Preview */}
                {!loading && !error && fileType === 'epub' && (
                    <div
                        ref={epubContainerRef}
                        className={`flex-1 w-full h-full overflow-hidden ${isResizing ? 'pointer-events-none' : ''}`}
                    />
                )}
            </div>

            {/* Footer */}
            {chunk.book_id && (
                <div className="p-2.5 border-t border-border flex items-center justify-between gap-2 shrink-0">
                    {fileType === 'pdf' && numPages > 1 ? (
                        <div className="flex items-center gap-1">
                            <button
                                onClick={() => setPdfPage((p) => Math.max(1, p - 1))}
                                disabled={pdfPage <= 1}
                                className="p-1.5 rounded-md border border-border disabled:opacity-30 hover:bg-muted/40 transition-colors"
                                title="Previous page"
                            >
                                <FiChevronLeft className="w-3.5 h-3.5" />
                            </button>
                            <span className="text-[11px] text-muted-foreground px-1.5 tabular-nums">
                                {pdfPage} / {numPages}
                            </span>
                            <button
                                onClick={() => setPdfPage((p) => Math.min(numPages, p + 1))}
                                disabled={pdfPage >= numPages}
                                className="p-1.5 rounded-md border border-border disabled:opacity-30 hover:bg-muted/40 transition-colors"
                                title="Next page"
                            >
                                <FiChevronRight className="w-3.5 h-3.5" />
                            </button>
                        </div>
                    ) : (
                        <div />
                    )}

                    <button
                        onClick={() => onOpenBook(chunk.book_id)}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-border hover:bg-muted/40 transition-colors"
                    >
                        <FiExternalLink className="w-3.5 h-3.5" />
                        Open in Book
                    </button>
                </div>
            )}
        </aside>
    );
}
