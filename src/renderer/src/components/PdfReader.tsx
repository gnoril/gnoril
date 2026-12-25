import { useState, useEffect, useRef, useCallback } from 'react';
import { Document, Page, pdfjs } from 'react-pdf';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url';
import 'react-pdf/dist/Page/TextLayer.css';
import 'react-pdf/dist/Page/AnnotationLayer.css';
import { FiChevronLeft, FiChevronRight, FiZoomIn, FiZoomOut } from 'react-icons/fi';
import { Button } from './ui/button';
import { ReaderHeader } from './reader/ReaderHeader';
import { ReaderLayout } from './reader/ReaderLayout';

import { ChatSidebar } from './chat/ChatSidebar';
import { TOCSidebar } from './reader/TOCSidebar';
import type { TOCItem } from '@/types';
import type { SidebarState } from '@/types/reader';

import { useBookStore } from '@/stores';
import type { Annotation } from '@/stores';
import { SelectionMenu } from './reader/SelectionMenu';
import { NotePopup } from './reader/NotePopup';
import { LinkConfirmDialog } from './reader/LinkConfirmDialog';
import { InBookSearchPopover } from './reader/InBookSearchPopover';
import { BookmarksPopover } from './reader/BookmarksPopover';
import {
    fetchBookmarks,
    createBookmark,
    deleteBookmark,
    type InBookSearchHit,
    type BookmarkItem,
} from '@/services/api';

// Configure PDF Worker
pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
interface PdfReaderProps {
    data: any;
    onClose: () => void;
    availableBooks?: { id: string; title: string; lastOpened: number; author?: string; isbn?: string; coverImage?: string }[];
    bookId?: string;
    onSwitchBook?: (bookId: string) => void;
    sidebarState?: SidebarState;
    onOpenChat?: (sessionId?: string) => void;
    onOpenToc?: () => void;
    onOpenHighlights?: () => void;
    onCloseSidebar?: () => void;
    onChatSessionChange?: (sessionId: string) => void;
    onProgressChange?: (progress: number) => void;
    initialJumpCfi?: string | null;
}

export default function PdfReader({
    data,
    onClose,
    availableBooks = [],
    bookId,
    onSwitchBook,
    sidebarState,
    onOpenChat,
    onOpenToc,
    onOpenHighlights,
    onCloseSidebar,
    onChatSessionChange,
    onProgressChange,
    initialJumpCfi
}: PdfReaderProps) {
    // State initialization
    const [numPages, setNumPages] = useState<number>(0);
    const [currentPage, setCurrentPage] = useState<number>(1);
    const [scale, setScale] = useState(1.0);
    const [title, setTitle] = useState('PDF Document');
    const [sidebarWidth, setSidebarWidth] = useState(() => typeof window !== 'undefined' ? window.innerWidth * 0.45 : 400);

    const [toc, setToc] = useState<TOCItem[]>([]);
    const books = useBookStore(state => state.books);
    const annotations = bookId && books[bookId] ? books[bookId].annotations : [];
    const [activeAnnotation, setActiveAnnotation] = useState<{ x: number; y: number; data: Annotation } | null>(null);
    const [selectionMenu, setSelectionMenu] = useState<{ x: number, y: number, text: string, rects: { x: number; y: number; w: number; h: number }[] } | null>(null);
    const [selectedSegments, setSelectedSegments] = useState<{ text: string; cfiRange: string }[]>([]);
    const [pendingLink, setPendingLink] = useState<string | null>(null);
    const [containerWidth, setContainerWidth] = useState<number>(800);
    const [showSearch, setShowSearch] = useState(false);
    const [showBookmarks, setShowBookmarks] = useState(false);
    const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([]);

    const containerRef = useRef<HTMLDivElement>(null);
    const isChatOpen = sidebarState?.type === 'chat' || sidebarState?.type === 'highlights';

    const { addAnnotation, updateAnnotation, deleteAnnotation, updateReadingProgress, initializeBook } = useBookStore();

    // Initialize book in store on mount/bookId change
    useEffect(() => {
        if (bookId) {
            initializeBook(bookId);
        }
    }, [bookId, initializeBook]);

    // Subscribe to reactive reading progress
    const storedProgress = useBookStore(state => bookId ? state.books[bookId]?.readingProgress : undefined);

    // Track meaningful interaction/restoration
    const [hasRestored, setHasRestored] = useState(false);
    const lastSyncedCfi = useRef<string | null>(null);
    const pendingUpdateCfi = useRef<string | null>(null);
    const lastProcessedCfi = useRef<string | null>(null); // To detect actual store updates vs re-renders from local nav

    // Reset restoration state when switching books
    useEffect(() => {
        setHasRestored(false);
        lastSyncedCfi.current = null;
        pendingUpdateCfi.current = null;
        lastProcessedCfi.current = null;
    }, [bookId]);

    // Restore initial progress on mount or when data becomes available
    useEffect(() => {
        if (bookId && numPages > 0 && !hasRestored) {
            // If we have stored progress, attempt restore
            if (storedProgress?.currentCfi) {
                const savedPage = parseInt(storedProgress.currentCfi, 10);
                if (!isNaN(savedPage) && savedPage > 0 && savedPage <= numPages) {
                    console.log('Restoring PDF progress to:', savedPage);
                    // Mark as synced to avoid echoing initial restore
                    lastSyncedCfi.current = storedProgress.currentCfi;
                    lastProcessedCfi.current = storedProgress.currentCfi;
                    setCurrentPage(savedPage);
                    setHasRestored(true);
                }
            }
            // If storedProgress is loaded but empty (new book), we can mark as restored
            else if (storedProgress) {
                setHasRestored(true);
            }
        }
    }, [bookId, numPages, storedProgress, hasRestored]);

    // Live Sync: React to remote progress updates
    useEffect(() => {
        if (!storedProgress || !hasRestored || !bookId) return;

        // Ignore if the store value hasn't actually changed (prevents local nav from triggering "sync" against old store data)
        if (storedProgress.currentCfi === lastProcessedCfi.current) {
            return;
        }
        lastProcessedCfi.current = storedProgress.currentCfi;

        const remotePage = parseInt(storedProgress.currentCfi, 10);

        // If we have a pending update (we just moved), ignore incoming unless it matches our move (confirmation)
        if (pendingUpdateCfi.current) {
            if (storedProgress.currentCfi === pendingUpdateCfi.current) {
                // Confirmation received, clear pending
                pendingUpdateCfi.current = null;
            } else {
                console.log('Ignoring remote sync (waiting for confirmation):', remotePage, 'Pending:', pendingUpdateCfi.current);
                return;
            }
        }

        // Sync if remote page follows valid format and is different from current
        if (!isNaN(remotePage) && remotePage > 0 && remotePage <= numPages && remotePage !== currentPage) {
            console.log('Syncing PDF from remote:', remotePage);
            lastSyncedCfi.current = storedProgress.currentCfi;
            setCurrentPage(remotePage);
        }
    }, [storedProgress, hasRestored, bookId, numPages, currentPage]);

    useEffect(() => {
        if (containerRef.current) {
            const observer = new ResizeObserver(entries => {
                if (entries[0]) setContainerWidth(entries[0].contentRect.width);
            });
            observer.observe(containerRef.current);
            return () => observer.disconnect();
        }
    }, []);

    // Placeholder Handlers (Minimal Implementation to pass build)
    const handleSaveHighlight = (color: string) => {
        if (!selectionMenu) return;
        const annot: Annotation = {
            cfiRange: `${currentPage}-${Date.now()}`,
            type: 'highlight',
            color,
            text: selectionMenu.text,
            rects: selectionMenu.rects,
            style: 'background',
            chapter: `Page ${currentPage}`
        };

        if (bookId) {
            addAnnotation(bookId, annot);
        }
        setSelectionMenu(null);
    };

    const handleSaveNote = (note: string, color: string) => {
        if (!selectionMenu) return;
        const annot: Annotation = {
            cfiRange: `${currentPage}-${Date.now()}`,
            type: 'note',
            color,
            text: selectionMenu.text,
            rects: selectionMenu.rects,
            note,
            style: 'background',
            chapter: `Page ${currentPage}`
        };

        if (bookId) {
            addAnnotation(bookId, annot);
        }
        setSelectionMenu(null);
    };

    const handleDeleteAnnotation = () => {
        if (!activeAnnotation) return;
        if (bookId) {
            deleteAnnotation(bookId, activeAnnotation.data.cfiRange);
        }
        setActiveAnnotation(null);
    };

    const handleEditAnnotation = (note: string) => {
        if (!activeAnnotation) return;
        updateAnnotation(bookId || 'temp', activeAnnotation.data.cfiRange, { note });
    };

    const handleColorChange = (color: string) => {
        if (!activeAnnotation) return;
        updateAnnotation(bookId || 'temp', activeAnnotation.data.cfiRange, { color });
    };

    const handleAddToChat = () => {
        if (!selectionMenu) return;
        setSelectedSegments(prev => [...prev, { text: selectionMenu.text, cfiRange: selectionMenu.text.substring(0, 10) }]);
        if (onOpenChat) onOpenChat();
        setSelectionMenu(null);
    };

    const handleContainerClick = () => {
        // Don't clear if user just made a selection (mouseup will handle it)
        const selection = window.getSelection();
        if (selection && !selection.isCollapsed && selection.toString().trim()) {
            return; // User is selecting text, don't clear
        }
        setSelectionMenu(null);
        setActiveAnnotation(null);
    };

    const handleLinkConfirm = () => {
        if (pendingLink) {
            window.open(pendingLink, '_blank');
            setPendingLink(null);
        }
    };

    const handleViewModeChange = (mode: string) => {
        if (mode === 'chat' && onOpenChat) onOpenChat();
        if (mode === 'highlights' && onOpenHighlights) onOpenHighlights();
    };

    // Text Selection Handler
    useEffect(() => {
        const handleMouseUp = (e: MouseEvent) => {
            const selection = window.getSelection();
            if (!selection || selection.isCollapsed || !selection.toString().trim()) {
                return;
            }

            const text = selection.toString().trim();
            const range = selection.getRangeAt(0);
            const rects = Array.from(range.getClientRects());

            if (rects.length === 0) return;

            // Find the PDF page element (react-pdf renders a .react-pdf__Page element)
            const container = containerRef.current;
            if (!container) return;

            // Get the actual PDF page element for accurate positioning
            const pageElement = container.querySelector('.react-pdf__Page');
            if (!pageElement) return;

            const pageRect = pageElement.getBoundingClientRect();

            // Convert to percentage positions relative to the PDF page
            const relativeRects = rects.map(rect => ({
                x: ((rect.left - pageRect.left) / pageRect.width) * 100,
                y: ((rect.top - pageRect.top) / pageRect.height) * 100,
                w: (rect.width / pageRect.width) * 100,
                h: (rect.height / pageRect.height) * 100
            }));

            // Position menu at mouse location
            setSelectionMenu({
                x: e.clientX,
                y: e.clientY,
                text,
                rects: relativeRects
            });
        };

        document.addEventListener('mouseup', handleMouseUp);
        return () => document.removeEventListener('mouseup', handleMouseUp);
    }, [currentPage]);

    // Load PDF Metadata & TOC
    const onDocumentLoadSuccess = useCallback(async (pdf: any) => {
        setNumPages(pdf.numPages);
        console.log('PDF Loaded. Pages:', pdf.numPages);

        try {
            const outline = await pdf.getOutline();
            console.log('Raw PDF Outline:', outline);

            if (outline && outline.length > 0) {
                const processItems = async (items: any[]): Promise<TOCItem[]> => {
                    const result: TOCItem[] = [];
                    for (const item of items) {
                        try {
                            let dest = item.dest;
                            let pageIndex = -1;

                            // If dest is a string, resolve it to the explicit array destination
                            if (typeof dest === 'string') {
                                dest = await pdf.getDestination(dest);
                            }

                            if (Array.isArray(dest)) {
                                const ref = dest[0];
                                if (ref) {
                                    // ref is { num: number, gen: number } usually
                                    // use .catch to safely handle page index failure (e.g. invalid ref)
                                    pageIndex = await pdf.getPageIndex(ref).catch(() => -1);
                                }
                            }

                            const tocItem: TOCItem = {
                                id: Math.random().toString(36).substr(2, 9),
                                label: item.title || 'Untitled Section',
                                href: pageIndex >= 0 ? `page_${pageIndex + 1}` : '#',
                                // Recursively process subitems if they exist
                                subitems: item.items && item.items.length > 0 ? await processItems(item.items) : undefined
                            };
                            result.push(tocItem);
                        } catch (err) {
                            console.warn('Error processing TOC item:', item.title, err);
                            // Push a fallback item so we don't lose the tree structure or siblings
                            result.push({
                                id: Math.random().toString(36).substr(2, 9),
                                label: item.title || 'Error Item',
                                href: '#',
                                subitems: undefined
                            });
                        }
                    }
                    return result;
                };

                const processedToc = await processItems(outline);
                console.log('Processed TOC items:', processedToc.length);
                setToc(processedToc);
            } else {
                console.log('No outline found in this PDF.');
            }
        } catch (e) {
            console.error('Error loading outline:', e);
        }
        try {
            const meta = await pdf.getMetadata();
            if (meta?.info?.Title) {
                setTitle(meta.info.Title);
            }
        } catch (e) {
            console.warn('Error loading metadata:', e);
        }
    }, []);

    const handleNavigate = (href: string) => {
        let page = NaN;
        if (href.startsWith('page_')) {
            page = parseInt(href.replace('page_', ''));
        } else {
            // Handle "PageNumber-Timestamp" format for highlights (parseInt parses up to non-digit)
            page = parseInt(href);
        }

        if (!isNaN(page) && page > 0) {
            setCurrentPage(page);
        }
    };

    // Navigation
    const prevPage = () => setCurrentPage(p => Math.max(p - 1, 1));
    const nextPage = () => setCurrentPage(p => Math.min(p + 1, numPages));

    // Zoom
    const zoomIn = () => setScale(s => Math.min(s + 0.25, 3));
    const zoomOut = () => setScale(s => Math.max(s - 0.25, 0.5));

    // Keyboard navigation
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement;
            if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable) {
                return;
            }

            if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                prevPage();
            } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === ' ') {
                e.preventDefault();
                nextPage();
            } else if (e.key === 'Escape') {
                onClose();
            } else if (e.key === '+' || e.key === '=') {
                zoomIn();
            } else if (e.key === '-') {
                zoomOut();
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [numPages]); // numPages dependency for bounds check implicitly handled by setters

    // Progress calc needed for effect below (2-decimal precision for accurate reading-pace deltas)
    const progress = numPages > 0 ? Number(((currentPage / numPages) * 100).toFixed(2)) : 0;


    // Report progress changes via REST store
    useEffect(() => {
        if (progress > 0 && hasRestored && bookId) {
            updateReadingProgress(bookId, currentPage.toString(), scale, progress);
            onProgressChange?.(progress);
        }
    }, [progress, onProgressChange, hasRestored, currentPage, bookId, scale, updateReadingProgress]);
    const hasJumpedInitialRef = useRef(false);
    useEffect(() => {
        if (!initialJumpCfi || numPages <= 0 || hasJumpedInitialRef.current) return;
        const page = parseInt(initialJumpCfi, 10);
        if (!isNaN(page) && page > 0 && page <= numPages) {
            hasJumpedInitialRef.current = true;
            setCurrentPage(page);
            setHasRestored(true);
        }
    }, [initialJumpCfi, numPages]);

    const handleSearchSelect = (hit: InBookSearchHit) => {
        if (hit.page && hit.page > 0) {
            setCurrentPage(hit.page);
        }
    };

    useEffect(() => {
        let lastGTime = 0;
        const onFindKey = (e: KeyboardEvent) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
                e.preventDefault();
                setShowBookmarks(false);
                setShowSearch((prev) => !prev);
                return;
            }
            const target = e.target as HTMLElement | null;
            if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) {
                return;
            }
            if (e.metaKey || e.ctrlKey || e.altKey) return;

            if (e.key === '/') {
                e.preventDefault();
                setShowBookmarks(false);
                setShowSearch(true);
            } else if (e.key === 'h') {
                setCurrentPage((p) => Math.max(p - 1, 1));
            } else if (e.key === 'l') {
                setCurrentPage((p) => Math.min(p + 1, numPages || p));
            } else if (e.key === 'j') {
                const scroller = containerRef.current?.querySelector('.overflow-auto');
                if (scroller) scroller.scrollBy({ top: 180, behavior: 'smooth' });
            } else if (e.key === 'k') {
                const scroller = containerRef.current?.querySelector('.overflow-auto');
                if (scroller) scroller.scrollBy({ top: -180, behavior: 'smooth' });
            } else if (e.key === 'm') {
                setShowSearch(false);
                setShowBookmarks((prev) => !prev);
            } else if (e.key === 't') {
                if (sidebarState?.type === 'toc') onCloseSidebar?.();
                else onOpenToc?.();
            } else if (e.key === 'c') {
                if (isChatOpen) onCloseSidebar?.();
                else onOpenChat?.();
            } else if (e.key === 'G' && numPages > 0) {
                setCurrentPage(numPages);
            } else if (e.key === 'g') {
                const now = Date.now();
                if (now - lastGTime < 500) {
                    setCurrentPage(1);
                    lastGTime = 0;
                } else {
                    lastGTime = now;
                }
            }
        };
        window.addEventListener('keydown', onFindKey);
        return () => window.removeEventListener('keydown', onFindKey);
    }, [numPages, sidebarState?.type, isChatOpen, onCloseSidebar, onOpenToc, onOpenChat]);

    useEffect(() => {
        if (!bookId) return;
        let cancelled = false;
        fetchBookmarks(bookId)
            .then((res) => {
                if (!cancelled) setBookmarks(res.bookmarks || []);
            })
            .catch(() => {
                if (!cancelled) setBookmarks([]);
            });
        return () => {
            cancelled = true;
        };
    }, [bookId]);

    const currentPageStr = currentPage.toString();
    const isCurrentBookmarked = bookmarks.some((b) => b.cfi === currentPageStr);

    const handleAddBookmark = async (label?: string) => {
        if (!bookId) return;
        try {
            const created = await createBookmark({
                book_id: bookId,
                cfi: currentPageStr,
                label,
                chapter_title: `Page ${currentPage}`,
                progress_percent: progress,
            });
            setBookmarks((prev) =>
                [...prev, created].sort((a, b) => (a.progress_percent || 0) - (b.progress_percent || 0))
            );
        } catch (err) {
            console.warn('Failed to create bookmark:', err);
        }
    };

    const handleDeleteBookmark = async (bookmarkId: string) => {
        try {
            await deleteBookmark(bookmarkId);
            setBookmarks((prev) => prev.filter((b) => b.id !== bookmarkId));
        } catch (err) {
            console.warn('Failed to delete bookmark:', err);
        }
    };

    const handleSelectBookmark = (bm: BookmarkItem) => {
        const page = parseInt(bm.cfi, 10);
        if (!isNaN(page) && page > 0 && page <= numPages) {
            setCurrentPage(page);
        }
        setShowBookmarks(false);
    };

    return (
        <>
            <InBookSearchPopover
                bookId={bookId}
                isOpen={showSearch}
                onClose={() => setShowSearch(false)}
                onSelectResult={handleSearchSelect}
            />
            <BookmarksPopover
                isOpen={showBookmarks}
                bookmarks={bookmarks}
                isCurrentBookmarked={isCurrentBookmarked}
                onClose={() => setShowBookmarks(false)}
                onAddCurrent={handleAddBookmark}
                onSelect={handleSelectBookmark}
                onDelete={handleDeleteBookmark}
            />
            <style>{`
                /* PDF Page Container */
                .react-pdf__Document {
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                }
                
                .react-pdf__Page {
                    margin: 20px auto;
                    background-color: transparent !important;
                    user-select: text;
                }

                /* Dark mode: soften inverted page and blend with current theme background */
                .dark .react-pdf__Page__canvas {
                   filter: invert(0.92) hue-rotate(180deg) brightness(0.96) contrast(0.95);
                   mix-blend-mode: lighten;
                }
                
                /* Text Selection Highlight - Blue (scoped to PDF text layer, light so overlapping spans don't stack into a dark shadow) */
                .react-pdf__Page__textContent ::selection {
                    background: rgba(59, 130, 246, 0.25) !important;
                    color: transparent;
                }
                
                .react-pdf__Page__textContent ::-moz-selection {
                    background: rgba(59, 130, 246, 0.25) !important;
                    color: transparent;
                }
                
                /* Ensure text layer aligns perfectly and is invisible but selectable */
                .react-pdf__Page__textContent {
                    opacity: 1 !important;
                    color: transparent !important;
                }
                
                .react-pdf__Page__textContent span {
                    color: transparent !important;
                }

                /* Hide default scrollbars */
                .scrollbar-hide::-webkit-scrollbar {
                    display: none;
                }
            `}</style>

            <ReaderLayout
                isSidebarOpen={!!isChatOpen}
                sidebarWidth={sidebarWidth}
                onSidebarResize={setSidebarWidth}
                header={
                    <ReaderHeader
                        title={title}
                        subtitle={`Page ${currentPage} of ${numPages}`}
                        progress={progress}
                        onClose={onClose}
                        onToggleChat={() => isChatOpen ? onCloseSidebar?.() : onOpenChat?.()}
                        onToggleTOC={() => sidebarState?.type === 'toc' ? onCloseSidebar?.() : onOpenToc?.()}
                        onToggleSearch={() => {
                            setShowBookmarks(false);
                            setShowSearch((prev) => !prev);
                        }}
                        onToggleBookmarks={() => {
                            setShowSearch(false);
                            setShowBookmarks((prev) => !prev);
                        }}
                        isChatOpen={!!isChatOpen}
                        isTocOpen={sidebarState?.type === 'toc'}
                        isSearchOpen={showSearch}
                        isBookmarksOpen={showBookmarks}
                        isCurrentBookmarked={isCurrentBookmarked}
                        leftControls={
                            <>
                                <Button variant="ghost" size="icon" onClick={zoomOut} className="bg-background border border-border hover:bg-accent shadow-sm">
                                    <FiZoomOut size={18} />
                                </Button>
                                <span className="text-sm text-foreground w-14 text-center font-mono">
                                    {Math.round(scale * 100)}%
                                </span>
                                <Button variant="ghost" size="icon" onClick={zoomIn} className="bg-background border border-border hover:bg-accent shadow-sm">
                                    <FiZoomIn size={18} />
                                </Button>
                            </>
                        }
                    />
                }
                content={
                    <div
                        className="flex-1 relative h-full min-w-0 transition-all duration-300"
                        ref={containerRef}
                        onClick={handleContainerClick}
                    >
                        <div className="absolute inset-0 overflow-auto flex justify-center scrollbar-hide bg-background" style={{ scrollbarWidth: 'none' }}>
                            <Document
                                file={data}
                                onLoadSuccess={onDocumentLoadSuccess}
                                loading={<div className="text-white/50 mt-10">Loading PDF...</div>}
                                error={<div className="text-red-400 mt-10">Error loading PDF. Please try again.</div>}
                            >
                                <Page
                                    pageNumber={currentPage}
                                    scale={scale}
                                    width={containerWidth}
                                    renderTextLayer={true}
                                    renderAnnotationLayer={true}
                                    className="transition-transform duration-200"
                                >
                                    {/* Visual Highlights Overlay */}
                                    <div className="absolute inset-0 pointer-events-none z-10">
                                        {annotations
                                            .filter(a => a.cfiRange.startsWith(`${currentPage}-`) && a.rects && a.rects.length > 0)
                                            .map((annotation) => (
                                                annotation.rects?.map((rect, idx) => (
                                                    <div
                                                        key={`${annotation.cfiRange}-${idx}`}
                                                        className="absolute cursor-pointer hover:opacity-50 transition-opacity"
                                                        style={{
                                                            left: `${rect.x}%`,
                                                            top: `${rect.y}%`,
                                                            width: `${rect.w}%`,
                                                            height: `${rect.h}%`,
                                                            backgroundColor: annotation.style === 'underline' ? 'transparent' :
                                                                annotation.style === 'strike' ? 'transparent' :
                                                                    annotation.style === 'text' ? 'transparent' :
                                                                        annotation.color,
                                                            borderBottom: annotation.style === 'underline' ? `2px solid ${annotation.color}` : 'none',
                                                            textDecoration: annotation.style === 'strike' ? 'line-through' : 'none',
                                                            opacity: 0.3,
                                                            pointerEvents: 'auto'
                                                        }}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            setActiveAnnotation({
                                                                x: e.clientX,
                                                                y: e.clientY,
                                                                data: annotation
                                                            });
                                                        }}
                                                    >
                                                        {annotation.style === 'strike' && (
                                                            <div className="w-full h-[2px] bg-red-500 absolute top-1/2 -translate-y-1/2" style={{ backgroundColor: annotation.color }} />
                                                        )}
                                                    </div>
                                                ))
                                            ))
                                        }
                                    </div>
                                </Page>
                            </Document>

                            {/* Highlight Popover */}
                            {selectionMenu && (
                                <SelectionMenu
                                    x={selectionMenu.x}
                                    y={selectionMenu.y}
                                    selectedText={selectionMenu.text}
                                    onHighlight={handleSaveHighlight}
                                    onAddNote={handleSaveNote}
                                    onAddToChat={handleAddToChat}
                                    onClose={() => {
                                        setSelectionMenu(null);
                                        window.getSelection()?.removeAllRanges();
                                    }}
                                    isPdf={true}
                                />
                            )}

                            {/* Existing Highlight Popup */}
                            {activeAnnotation && (
                                <NotePopup
                                    x={activeAnnotation.x}
                                    y={activeAnnotation.y}
                                    annotation={activeAnnotation.data}
                                    onClose={() => setActiveAnnotation(null)}
                                    onDelete={handleDeleteAnnotation}
                                    onEdit={handleEditAnnotation}
                                    onColorChange={handleColorChange}
                                />
                            )}
                        </div>

                        {/* Navigation buttons (revealed on nearby edge hover) */}
                        <div className="group absolute left-0 top-1/2 -translate-y-1/2 w-[72px] h-44 flex items-center justify-center z-30">
                            <button
                                className="p-2 rounded-full bg-background/80 text-foreground/70 hover:bg-accent backdrop-blur-sm transition-all duration-200 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 disabled:opacity-0 disabled:group-hover:opacity-0 disabled:pointer-events-none shadow-md border border-border"
                                onClick={prevPage}
                                disabled={currentPage <= 1}
                                aria-label="Previous page"
                            >
                                <FiChevronLeft size={32} />
                            </button>
                        </div>
                        <div className="group absolute right-0 top-1/2 -translate-y-1/2 w-[72px] h-44 flex items-center justify-center z-30">
                            <button
                                className="p-2 rounded-full bg-background/80 text-foreground/70 hover:bg-accent backdrop-blur-sm transition-all duration-200 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 disabled:opacity-0 disabled:group-hover:opacity-0 disabled:pointer-events-none shadow-md border border-border"
                                onClick={nextPage}
                                disabled={currentPage >= numPages}
                                aria-label="Next page"
                            >
                                <FiChevronRight size={32} />
                            </button>
                        </div>
                    </div>
                }
                sidebar={
                    <ChatSidebar
                        isOpen={!!isChatOpen}
                        width={sidebarWidth}
                        onClose={onCloseSidebar ?? (() => { })}
                        bookKey={bookId || 'unknown_book'}

                        // Chat Props
                        currentSessionId={sidebarState?.sessionId || null}
                        onSessionChange={onChatSessionChange}

                        // View Mode
                        viewMode={sidebarState?.type === 'chat' || sidebarState?.type === 'highlights' ? sidebarState.type : 'chat'}
                        onViewModeChange={handleViewModeChange}

                        // Data
                        toc={toc}
                        annotations={annotations}
                        selectedSegments={selectedSegments}
                        onRemoveSegment={(index) => setSelectedSegments(prev => prev.filter((_, i) => i !== index))}
                        onClearSegments={() => setSelectedSegments([])}

                        onNavigate={handleNavigate}
                        availableBooks={availableBooks.map(b => ({
                            id: b.id,
                            title: b.title,
                            lastOpened: b.lastOpened,
                            author: b.author,
                            isbn: b.isbn,
                            coverImage: b.coverImage
                        }))}
                        onSwitchBook={onSwitchBook}
                    />
                }
                toc={
                    <TOCSidebar
                        isOpen={sidebarState?.type === 'toc'}
                        onToggle={() => onCloseSidebar?.()}
                        toc={toc}
                        onNavigate={handleNavigate}
                        currentSpineIndex={currentPage}
                        getSpineIndexByHref={(href) => parseInt(href.replace('page_', ''))}
                    />
                }
                externalDialog={
                    <LinkConfirmDialog
                        href={pendingLink}
                        onConfirm={handleLinkConfirm}
                        onCancel={() => setPendingLink(null)}
                    />
                }
            />
        </>
    );
}


