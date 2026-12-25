import { useEffect, useRef, useState, useCallback } from 'react';
import ePub, { type Book, type Rendition } from 'epubjs';
import { FiChevronLeft, FiChevronRight } from 'react-icons/fi';
import { ReaderHeader } from './reader/ReaderHeader';
import { ReaderLayout } from './reader/ReaderLayout';
import { ReaderSettings, type ReaderStyle } from './reader/ReaderSettings';
import { type SidebarState, COLOR_MAP } from '@/types/reader';
import { getActivePalette } from '@/lib/themes';
import type { Annotation, ActiveAnnotationState } from '@/types/annotation';
import { SelectionMenu } from './reader/SelectionMenu';
import { NotePopup } from './reader/NotePopup';
import { TOCSidebar } from './reader/TOCSidebar';
import { InBookSearchPopover } from './reader/InBookSearchPopover';
import { BookmarksPopover } from './reader/BookmarksPopover';
import type { TOCItem } from '@/types';
import { ChatSidebar } from './chat/ChatSidebar';
import { BookInfo, type BookMetadata } from './BookInfo';
import { LinkConfirmDialog } from './reader/LinkConfirmDialog';
import { useBookStore } from '@/stores';
import {
    fetchSettings,
    updateSettings,
    fetchBookmarks,
    createBookmark,
    deleteBookmark,
    type InBookSearchHit,
    type BookmarkItem,
} from '@/services/api';
import {
    DEFAULT_READING_FONT,
    injectReadingFont,
    normalizeReadingFont,
} from '@/lib/readingFonts';
import './EpubReader.css';

interface EpubReaderProps {
    data: ArrayBuffer | string;
    onClose: () => void;
    availableBooks?: {
        id: string;
        title: string;
        lastOpened: number;
        author?: string;
        isbn?: string;
        coverImage?: string;
    }[];
    bookId?: string;
    onSwitchBook?: (bookId: string, context?: { type: 'note' | 'highlight'; id?: string }) => void;
    // URL-based sidebar routing
    sidebarState?: SidebarState;
    onOpenChat?: (sessionId?: string) => void;
    onOpenToc?: () => void;
    onOpenHighlights?: () => void;
    onCloseSidebar?: () => void;
    onChatSessionChange?: (sessionId: string) => void;
    onProgressChange?: (progress: number) => void;
    onUserActivity?: () => void;
    initialJumpCfi?: string | null;
}

interface Selection {
    cfiRange: string;
    x: number;
    y: number;
    text: string;
}

export default function EpubReader({
    data,
    onClose,
    availableBooks = [],
    bookId,
    onSwitchBook,
    sidebarState,
    onOpenChat,
    onOpenToc,
    onOpenHighlights: _onOpenHighlights,
    onCloseSidebar,
    onChatSessionChange: _onChatSessionChange,
    onProgressChange,
    onUserActivity,
    initialJumpCfi
}: EpubReaderProps) {
    const viewerRef = useRef<HTMLDivElement>(null);
    const [_book, setBook] = useState<Book | null>(null);
    const [rendition, setRendition] = useState<Rendition | null>(null);
    const [showSettings, setShowSettings] = useState(false);
    const [showSearch, setShowSearch] = useState(false);
    const [showBookmarks, setShowBookmarks] = useState(false);
    const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([]);
    const [sidebarWidth, setSidebarWidth] = useState(() => typeof window !== 'undefined' ? window.innerWidth * 0.45 : 400);

    // Sidebar & Navigation States
    const [toc, setToc] = useState<TOCItem[]>([]);
    // View mode handler for keys/buttons inside ChatSidebar to update URL state
    const _onViewModeChange = (mode: 'chat' | 'highlights') => {
        if (mode === 'chat' && onOpenChat) onOpenChat();
        else if (mode === 'highlights' && _onOpenHighlights) _onOpenHighlights();
    };
    const [currentSpineIndex, setCurrentSpineIndex] = useState<number>(-1);
    const [bookTitle, setBookTitle] = useState<string>('');
    const [chapterTitle, setChapterTitle] = useState<string>('');
    const [progress, setProgress] = useState<number>(0);
    const [coverUrl, setCoverUrl] = useState<string | null>(null);
    const [bookMetadata, setBookMetadata] = useState<BookMetadata | null>(null);

    // Local state for sidebars (used when URL routing not available)
    const [_localIsSidebarOpen, _setLocalIsSidebarOpen] = useState(false);
    const [_localIsChatOpen, _setLocalIsChatOpen] = useState(false);
    const [_localShowBookInfo, _setLocalShowBookInfo] = useState(false);

    // Derived state: prefer URL-based state if available, fallback to local
    const isSidebarOpen = sidebarState?.type === 'toc' ? true : _localIsSidebarOpen;
    const isChatOpen = (sidebarState?.type === 'chat' || sidebarState?.type === 'notes' || sidebarState?.type === 'highlights')
        ? true
        : _localIsChatOpen;
    const showBookInfo = sidebarState?.type === 'info' ? true : _localShowBookInfo;

    // Unified setters that work with both URL and local state
    const setIsSidebarOpen = (open: boolean) => {
        if (onOpenToc && onCloseSidebar) {
            // URL routing available
            if (open) onOpenToc();
            else onCloseSidebar();
        } else {
            _setLocalIsSidebarOpen(open);
        }
    };

    const setIsChatOpen = (open: boolean) => {
        if (onOpenChat && onCloseSidebar) {
            // URL routing available
            if (open) onOpenChat();
            else onCloseSidebar();
        } else {
            _setLocalIsChatOpen(open);
        }
    };

    const setShowBookInfo = (open: boolean) => {
        // Keep book info as local-only for now (modal behavior)
        _setLocalShowBookInfo(open);
    };

    // Annotation States
    const [selection, setSelection] = useState<Selection | null>(null);
    const [annotations, setAnnotations] = useState<Annotation[]>([]);
    const [activeAnnotation, setActiveAnnotation] = useState<ActiveAnnotationState | null>(null);
    const [bookKey, setBookKey] = useState<string>('');
    const bookKeyRef = useRef('');
    const onCloseRef = useRef(onClose);
    useEffect(() => {
        onCloseRef.current = onClose;
    }, [onClose]);
    const onUserActivityRef = useRef(onUserActivity);
    useEffect(() => {
        onUserActivityRef.current = onUserActivity;
    }, [onUserActivity]);

    // Zustand store hooks for persistence
    const {
        addAnnotation: storeAddAnnotation,
        updateAnnotation: storeUpdateAnnotation,
        deleteAnnotation: storeDeleteAnnotation,
        getAnnotations: storeGetAnnotations,
        updateReadingProgress,
        flushReadingProgress,
        getReadingProgress,
        initializeBook,
    } = useBookStore();

    // Effective book ID for store operations (prefer bookId prop, fallback to bookKey)
    const effectiveBookId = bookId || bookKey;

    const storeAnnotations = useBookStore(state => effectiveBookId ? state.books[effectiveBookId]?.annotations : undefined);

    // Subscribe to reactive reading progress
    const storedProgress = useBookStore(state => effectiveBookId ? state.books[effectiveBookId]?.readingProgress : undefined);

    // Track restored state
    // Track restored state
    const [hasRestored, setHasRestored] = useState(false);
    const lastSyncedCfi = useRef<string | null>(null);
    const pendingUpdateCfi = useRef<string | null>(null); // To block stale remote updates after local nav
    const lastProcessedCfi = useRef<string | null>(null); // To detect actual store updates vs re-renders
    const currentCfiRef = useRef<string | null>(null);
    const isResizingLayoutRef = useRef<boolean>(false);
    const resizeAnchorCfiRef = useRef<string | null>(null);
    const pendingAnchorCfiRef = useRef<string | null>(null);
    const initialDisplayStartedRef = useRef<boolean>(false);
    const prevLayoutRef = useRef<{ isChatOpen: boolean; sidebarWidth: number } | null>(null);
    const prevAppliedSettingsRef = useRef<string | null>(null);

    // Reset restoration state when switching books (IGNORE data changes to prevent resets)
    useEffect(() => {
        setHasRestored(false);
        lastSyncedCfi.current = null;
        pendingUpdateCfi.current = null;
        lastProcessedCfi.current = null;
        currentCfiRef.current = null;
        isResizingLayoutRef.current = false;
        resizeAnchorCfiRef.current = null;
        pendingAnchorCfiRef.current = null;
        initialDisplayStartedRef.current = false;
        prevLayoutRef.current = null;
        prevAppliedSettingsRef.current = null;
    }, [bookId]);

    // Reactive restoration effect for late-arriving data (Initial Load)
    useEffect(() => {
        if (rendition && storedProgress?.currentCfi && !hasRestored) {
            console.log('Restoring EPUB progress via sync:', storedProgress.currentCfi);
            lastSyncedCfi.current = storedProgress.currentCfi;
            lastProcessedCfi.current = storedProgress.currentCfi;
            currentCfiRef.current = storedProgress.currentCfi;
            pendingAnchorCfiRef.current = storedProgress.currentCfi;
            if (typeof storedProgress.progressPercent === 'number' && storedProgress.progressPercent > 0) {
                setProgress(storedProgress.progressPercent);
            }
            initialDisplayStartedRef.current = true;
            rendition.display(storedProgress.currentCfi);
            setHasRestored(true);
        } else if (rendition && storedProgress && !hasRestored) {
            setHasRestored(true);
        }
    }, [rendition, storedProgress, hasRestored]);

    // Live Sync: React to remote progress updates (After Initial Load)
    useEffect(() => {
        if (!rendition || !hasRestored || !storedProgress?.currentCfi) return;

        // Ignore if the store value hasn't actually changed (prevents race condition resets)
        if (storedProgress.currentCfi === lastProcessedCfi.current) {
            return;
        }
        lastProcessedCfi.current = storedProgress.currentCfi;

        // If we have a pending update (we just moved), ignore incoming unless it matches our move (confirmation)
        if (pendingUpdateCfi.current) {
            if (storedProgress.currentCfi === pendingUpdateCfi.current) {
                // Confirmation received, clear pending
                pendingUpdateCfi.current = null;
            } else {
                console.log('Ignoring remote sync (waiting for confirmation):', storedProgress.currentCfi, 'Pending:', pendingUpdateCfi.current);
                return;
            }
        }

        const currentLocation = rendition.location?.start?.cfi;
        if (currentLocation && storedProgress.currentCfi !== currentLocation) {
            console.log('Syncing EPUB from remote:', storedProgress.currentCfi);
            lastSyncedCfi.current = storedProgress.currentCfi;
            rendition.display(storedProgress.currentCfi);
        }
    }, [rendition, hasRestored, storedProgress]);

    const DEFAULT_READER_STYLE: ReaderStyle = {
        fontSize: 100,
        fontFamily: DEFAULT_READING_FONT,
        margin: 40,
        flow: 'paginated',
        spread: 'none',
        lineHeight: 1.6,
        wordSpacing: 0,
        textAlign: 'left',
        removeParagraphIndent: true,
        paragraphSpacing: 0.8,
    };

    const [settings, setSettings] = useState<ReaderStyle>(() => {
        try {
            const cached = localStorage.getItem('gnoril-reader-style');
            if (cached) {
                const parsed = JSON.parse(cached);
                return {
                    ...DEFAULT_READER_STYLE,
                    ...parsed,
                    fontFamily: normalizeReadingFont(parsed?.fontFamily),
                };
            }
        } catch {
            // ignore corrupt localStorage
        }
        return DEFAULT_READER_STYLE;
    });

    const settingsRef = useRef<ReaderStyle>(settings);
    useEffect(() => {
        settingsRef.current = settings;
    }, [settings]);

    // Hydrate reader formatting from backend user_settings.reader_config_json
    useEffect(() => {
        fetchSettings()
            .then((userSettings: any) => {
                if (!userSettings?.reader_config_json) return;
                const parsed = JSON.parse(userSettings.reader_config_json);
                if (parsed?.readerStyle && typeof parsed.readerStyle === 'object') {
                    setSettings((prev) => {
                        const merged = {
                            ...prev,
                            ...parsed.readerStyle,
                            fontFamily: normalizeReadingFont(parsed.readerStyle.fontFamily),
                        };
                        // Avoid triggering a redundant style re-application/resize if nothing changed
                        if (JSON.stringify(prev) === JSON.stringify(merged)) {
                            return prev;
                        }
                        try {
                            localStorage.setItem('gnoril-reader-style', JSON.stringify(merged));
                        } catch {
                            // ignore storage quota
                        }
                        return merged;
                    });
                }
            })
            .catch(() => {
                // fallback to localStorage / defaults
            });
    }, []);

    const saveSettingsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const handleSettingsChange = useCallback((newSettings: ReaderStyle) => {
        setSettings(newSettings);
        try {
            localStorage.setItem('gnoril-reader-style', JSON.stringify(newSettings));
        } catch {
            // ignore storage quota
        }

        if (saveSettingsTimerRef.current) {
            clearTimeout(saveSettingsTimerRef.current);
        }
        saveSettingsTimerRef.current = setTimeout(() => {
            fetchSettings()
                .then((existing: any) => {
                    let cfg: Record<string, unknown> = {};
                    if (existing?.reader_config_json) {
                        try {
                            cfg = JSON.parse(existing.reader_config_json);
                        } catch {
                            cfg = {};
                        }
                    }
                    const nextCfg = { ...cfg, readerStyle: newSettings };
                    return updateSettings({
                        theme: existing?.theme || (document.documentElement.classList.contains('dark') ? 'dark' : 'light'),
                        sidebar_collapsed: existing?.sidebar_collapsed ?? false,
                        reader_config_json: JSON.stringify(nextCfg),
                        current_version: existing?.version || 1,
                    });
                })
                .catch((err) => console.warn('Failed to persist reader settings:', err));
        }, 500);
    }, []);

    // Chat State
    const [chatSegments, setChatSegments] = useState<{ text: string; cfiRange: string }[]>([]);

    const applyStyleSettings = useCallback((newSettings: ReaderStyle) => {
        if (!rendition || !viewerRef.current) return;

        const normalizedFont = normalizeReadingFont(newSettings.fontFamily);
        const contentsList = ((rendition as any).getContents?.() as Array<{ document?: Document }>) || [];
        contentsList.forEach((content) => {
            void injectReadingFont(content?.document, normalizedFont);
        });

        rendition.themes.fontSize(`${newSettings.fontSize}%`);
        rendition.themes.font(normalizedFont);

        viewerRef.current.style.paddingLeft = `${newSettings.margin}px`;
        viewerRef.current.style.paddingRight = `${newSettings.margin}px`;

        const paragraphRules: Record<string, string> = {
            'font-family': `${normalizedFont} !important`,
            'font-size': '100% !important',
            'font-optical-sizing': 'auto !important',
            'font-kerning': 'normal !important',
            'line-height': `${newSettings.lineHeight} !important`,
            'text-align': `${newSettings.textAlign} !important`,
            'word-spacing': `${newSettings.wordSpacing}px !important`,
        };

        if (newSettings.removeParagraphIndent !== false) {
            paragraphRules['text-indent'] = '0 !important';
        }
        const paraGap = newSettings.paragraphSpacing ?? 0.8;
        if (paraGap > 0) {
            paragraphRules['margin-bottom'] = `${paraGap}em !important`;
        }

        rendition.themes.default({
            body: {
                'font-family': `${normalizedFont} !important`,
                'font-optical-sizing': 'auto !important',
                'font-kerning': 'normal !important',
                'color': '#d1d5db !important',
                'line-height': `${newSettings.lineHeight} !important`,
                'text-align': `${newSettings.textAlign} !important` as any,
                'word-spacing': `${newSettings.wordSpacing}px !important`,
            },
            p: paragraphRules as any,
        });

        if (!isResizingLayoutRef.current) {
            try {
                if ((rendition as any).manager) {
                    const anchorCfi = currentCfiRef.current || undefined;
                    if (anchorCfi) {
                        pendingAnchorCfiRef.current = anchorCfi;
                    }
                    (rendition as any).resize(undefined, undefined, anchorCfi);
                }
            } catch (e) {
                console.warn('Resize failed', e);
            }
        }
    }, [rendition]);

    // Create highlight elements using dual-layer approach:
    // 1. Underlay divs for background (z-index: -1, behind text)
    // 2. CSS Highlights API for text color changes
    const renderHighlightUnderlays = useCallback((r: Rendition, annotationList: Annotation[]) => {
        const iframe = viewerRef.current?.querySelector('iframe');
        if (!iframe?.contentDocument || !iframe.contentWindow) return;

        const doc = iframe.contentDocument;
        const win = iframe.contentWindow as any;
        const body = doc.body;

        // Remove existing highlight elements
        doc.querySelectorAll('.highlight-clickable').forEach(el => el.remove());

        // Clear CSS highlights
        if (win.CSS?.highlights) {
            win.CSS.highlights.clear();
        }

        // Create overlay container (ON TOP of text with high z-index) for click handling
        let clickContainer = doc.getElementById('highlight-click-container');
        if (!clickContainer) {
            clickContainer = doc.createElement('div');
            clickContainer.id = 'highlight-click-container';
            clickContainer.style.cssText = `
                position: absolute;
                top: 0;
                left: 0;
                width: 100%;
                height: 100%;
                pointer-events: none;
                z-index: 9999;
            `;
            body.appendChild(clickContainer);
        } else {
            clickContainer.innerHTML = '';
        }

        // Ensure body has relative positioning
        if (getComputedStyle(body).position === 'static') {
            body.style.position = 'relative';
        }

        // Inject CSS for ::highlight() text colors
        injectTextColorStyles(doc);

        // Group ranges by highlight key for CSS Highlights API
        const highlightRanges: Record<string, Range[]> = {};

        annotationList.forEach(annotation => {
            try {
                const contents = (r as any).getContents()[0];
                if (!contents) return;

                let range;
                try {
                    range = contents.range(annotation.cfiRange);
                } catch {
                    // CFI not found on current page - this is expected for highlights on other pages
                    return;
                }
                if (!range) return;

                const rects = range.getClientRects();
                if (!rects || rects.length === 0) return;

                const colorInfo = COLOR_MAP[annotation.color] || COLOR_MAP['rgba(255, 255, 0, 1)'];
                const style = annotation.style || 'background';
                const scrollY = win.scrollY || 0;

                // Create visual elements via CSS Highlights API
                for (let i = 0; i < rects.length; i++) {
                    const rect = rects[i];

                    // Visual Styling via CSS Highlights
                    // Add range to appropriate CSS Highlight set
                    const rangeClone = range.cloneRange();

                    switch (style) {
                        case 'background':
                        default: {
                            const bgKey = `bg-${colorInfo.name}`;
                            if (!highlightRanges[bgKey]) highlightRanges[bgKey] = [];
                            highlightRanges[bgKey].push(rangeClone);
                            break;
                        }
                        case 'text': {
                            const textKey = `text-${colorInfo.name}`;
                            if (!highlightRanges[textKey]) highlightRanges[textKey] = [];
                            highlightRanges[textKey].push(rangeClone);
                            break;
                        }
                        case 'underline': {
                            const underlineKey = `underline-${colorInfo.name}`;
                            if (!highlightRanges[underlineKey]) highlightRanges[underlineKey] = [];
                            highlightRanges[underlineKey].push(rangeClone);
                            break;
                        }
                        case 'strike': {
                            const strikeKey = `strike-${colorInfo.name}`;
                            if (!highlightRanges[strikeKey]) highlightRanges[strikeKey] = [];
                            highlightRanges[strikeKey].push(rangeClone);
                            break;
                        }
                    }

                    // Create visual elements for click interaction (and fallback color if CSS Highlights API is unavailable)
                    const clickDiv = doc.createElement('div');
                    clickDiv.className = 'highlight-clickable';
                    clickDiv.dataset.cfi = annotation.cfiRange;
                    const hasCssHighlights = Boolean(win.CSS?.highlights);
                    const fallbackBg = !hasCssHighlights && style === 'background' ? `${colorInfo.bg.replace('rgb(', 'rgba(').replace(')', ', 0.45)')}` : 'transparent';
                    const fallbackBorder = !hasCssHighlights && (style === 'underline' || style === 'strike') ? `2px solid ${colorInfo.bg}` : 'none';
                    clickDiv.style.cssText = `
                        position: absolute;
                        left: ${rect.left - 2}px;
                        top: ${rect.top + scrollY - 1}px;
                        width: ${rect.width + 4}px;
                        height: ${rect.height + 2}px;
                        pointer-events: auto;
                        cursor: pointer;
                        background: ${fallbackBg};
                        ${style === 'underline' ? `border-bottom: ${fallbackBorder};` : ''}
                        border-radius: 3px;
                        box-sizing: border-box;
                    `;

                    // Click handler for popup
                    clickDiv.addEventListener('click', (e) => {
                        e.stopPropagation();
                        const iframeRect = iframe.getBoundingClientRect();
                        setActiveAnnotation({
                            x: iframeRect.left + rect.left + (rect.width / 2),
                            y: iframeRect.top + rect.top,
                            data: annotation
                        });
                    });

                    clickContainer!.appendChild(clickDiv);
                }
            } catch (e) {
                // Range might not be visible on current page
            }
        });

        // Apply CSS Highlights for text color
        if (win.CSS?.highlights) {
            Object.entries(highlightRanges).forEach(([key, ranges]) => {
                if (ranges.length > 0) {
                    try {
                        const highlight = new win.Highlight(...ranges);
                        win.CSS.highlights.set(key, highlight);
                    } catch (e) {
                        console.warn('Failed to create highlight:', key, e);
                    }
                }
            });
        }
    }, []);

    // Inject ::highlight() styles for text colors
    const injectTextColorStyles = (doc: Document) => {
        const styleId = 'text-highlight-styles';
        let styleEl = doc.getElementById(styleId);
        if (!styleEl) {
            styleEl = doc.createElement('style');
            styleEl.id = styleId;
            doc.head.appendChild(styleEl);
        }

        // Background highlights get contrasting text color (dark bg = light text, light bg = dark text)
        // Text-only highlights get the specified color
        styleEl.textContent = `
            /* Background highlights - soft monochromatic palette */
            ::highlight(bg-gold)  { background-color: rgb(255, 220, 120); color: #3a3a3a !important; border-radius: 4px; }
            ::highlight(bg-sage)  { background-color: rgb(180, 220, 180); color: #2a3a2a !important; border-radius: 4px; }
            ::highlight(bg-blue)  { background-color: rgb(180, 200, 240); color: #2a2a4a !important; border-radius: 4px; }
            ::highlight(bg-rose)  { background-color: rgb(220, 180, 210); color: #3a2a3a !important; border-radius: 4px; }
            ::highlight(bg-gray)  { background-color: rgb(200, 200, 200); color: #3a3a3a !important; border-radius: 4px; }
            /* Legacy colors mapped to new palette */
            ::highlight(bg-yellow) { background-color: rgb(255, 220, 120); color: #3a3a3a !important; border-radius: 4px; }
            ::highlight(bg-red)    { background-color: rgb(220, 180, 210); color: #3a2a3a !important; border-radius: 4px; }
            ::highlight(bg-green)  { background-color: rgb(180, 220, 180); color: #2a3a2a !important; border-radius: 4px; }
            ::highlight(bg-purple) { background-color: rgb(200, 200, 200); color: #3a3a3a !important; border-radius: 4px; }
            
            /* Text-only highlights */
            ::highlight(text-gold)  { color: rgb(180, 140, 60) !important; }
            ::highlight(text-sage)  { color: rgb(90, 140, 90) !important; }
            ::highlight(text-blue)  { color: rgb(100, 130, 180) !important; }
            ::highlight(text-rose)  { color: rgb(160, 100, 140) !important; }
            ::highlight(text-gray)  { color: rgb(120, 120, 120) !important; }
            /* Legacy */
            ::highlight(text-yellow) { color: rgb(180, 140, 60) !important; }
            ::highlight(text-red)    { color: rgb(160, 100, 140) !important; }
            ::highlight(text-green)  { color: rgb(90, 140, 90) !important; }
            ::highlight(text-purple) { color: rgb(120, 120, 120) !important; }

            /* Underline highlights */
            ::highlight(underline-gold)  { text-decoration: underline; text-decoration-color: rgb(180, 140, 60) !important; text-decoration-thickness: 2px; }
            ::highlight(underline-sage)  { text-decoration: underline; text-decoration-color: rgb(90, 140, 90) !important; text-decoration-thickness: 2px; }
            ::highlight(underline-blue)  { text-decoration: underline; text-decoration-color: rgb(100, 130, 180) !important; text-decoration-thickness: 2px; }
            ::highlight(underline-rose)  { text-decoration: underline; text-decoration-color: rgb(160, 100, 140) !important; text-decoration-thickness: 2px; }
            ::highlight(underline-gray)  { text-decoration: underline; text-decoration-color: rgb(120, 120, 120) !important; text-decoration-thickness: 2px; }
            /* Legacy */
            ::highlight(underline-yellow) { text-decoration: underline; text-decoration-color: rgb(180, 140, 60) !important; text-decoration-thickness: 2px; }
            ::highlight(underline-red)    { text-decoration: underline; text-decoration-color: rgb(160, 100, 140) !important; text-decoration-thickness: 2px; }
            ::highlight(underline-green)  { text-decoration: underline; text-decoration-color: rgb(90, 140, 90) !important; text-decoration-thickness: 2px; }
            ::highlight(underline-purple) { text-decoration: underline; text-decoration-color: rgb(120, 120, 120) !important; text-decoration-thickness: 2px; }

            /* Strikethrough highlights */
            ::highlight(strike-gold)  { text-decoration: line-through; text-decoration-color: rgb(180, 140, 60) !important; text-decoration-thickness: 2px; }
            ::highlight(strike-sage)  { text-decoration: line-through; text-decoration-color: rgb(90, 140, 90) !important; text-decoration-thickness: 2px; }
            ::highlight(strike-blue)  { text-decoration: line-through; text-decoration-color: rgb(100, 130, 180) !important; text-decoration-thickness: 2px; }
            ::highlight(strike-rose)  { text-decoration: line-through; text-decoration-color: rgb(160, 100, 140) !important; text-decoration-thickness: 2px; }
            ::highlight(strike-gray)  { text-decoration: line-through; text-decoration-color: rgb(120, 120, 120) !important; text-decoration-thickness: 2px; }
            /* Legacy */
            ::highlight(strike-yellow) { text-decoration: line-through; text-decoration-color: rgb(180, 140, 60) !important; text-decoration-thickness: 2px; }
            ::highlight(strike-red)    { text-decoration: line-through; text-decoration-color: rgb(160, 100, 140) !important; text-decoration-thickness: 2px; }
            ::highlight(strike-green)  { text-decoration: line-through; text-decoration-color: rgb(90, 140, 90) !important; text-decoration-thickness: 2px; }
            ::highlight(strike-purple) { text-decoration: line-through; text-decoration-color: rgb(120, 120, 120) !important; text-decoration-thickness: 2px; }
        `;
    };

    const saveAnnotation = (newAnnotation: Annotation) => {
        const updated = [...annotations, newAnnotation];
        setAnnotations(updated);

        // Save to Backend via REST store
        if (effectiveBookId) {
            storeAddAnnotation(effectiveBookId, newAnnotation);
        }

        // Also save to localStorage for backward compatibility during migration
        localStorage.setItem(`${bookKey}_annotations`, JSON.stringify(updated));
    };

    const handleHighlight = (color: string, style: Annotation['style'] = 'background') => {
        try {
            if (!selection || !rendition) return;

            const newAnnotation: Annotation = {
                cfiRange: selection.cfiRange,
                type: 'highlight',
                style: style,
                color: color,
                text: selection.text,
                chapter: chapterTitle // Save current chapter title
            };

            saveAnnotation(newAnnotation);

            // Immediately render the new highlight
            renderHighlightUnderlays(rendition, [...annotations, newAnnotation]);
        } catch (error) {
            console.error('Error adding highlight:', error);
        } finally {
            setSelection(null);
        }
    };

    const handleAddNote = (note: string, color: string) => {
        if (!selection || !rendition) return;

        const newAnnotation: Annotation = {
            cfiRange: selection.cfiRange,
            type: 'note',
            style: 'background',
            color: color,
            text: selection.text,
            note: note,
            chapter: chapterTitle // Save current chapter title
        };

        saveAnnotation(newAnnotation);
        renderHighlightUnderlays(rendition, [...annotations, newAnnotation]);
        setSelection(null);
    };

    const deleteAnnotation = () => {
        if (!activeAnnotation || !rendition) return;

        const updated = annotations.filter(a => a.cfiRange !== activeAnnotation.data.cfiRange);
        setAnnotations(updated);

        // Delete from Backend via REST store
        if (effectiveBookId) {
            storeDeleteAnnotation(effectiveBookId, activeAnnotation.data.cfiRange);
        }

        // Also update localStorage for backward compatibility
        localStorage.setItem(`${bookKey}_annotations`, JSON.stringify(updated));

        // Re-render highlights without the deleted one
        renderHighlightUnderlays(rendition, updated);
        setActiveAnnotation(null);
    };

    const handleAddToChat = () => {
        if (!selection) return;
        setChatSegments(prev => [...prev, { text: selection.text, cfiRange: selection.cfiRange }]);
        setIsChatOpen(true);
        setSelection(null);
    };

    const highlightSnippetInRendition = (snippet?: string) => {
        const clean = (snippet || '').replace(/\.{3}$/, '').replace(/\s+/g, ' ').trim();
        if (!clean || !rendition) return;

        const words = clean.split(' ').filter(Boolean);
        const needles: string[] = [];
        if (words.length >= 6) {
            needles.push(words.slice(0, 8).join(' ').toLowerCase());
            const mid = Math.floor(words.length / 2);
            needles.push(words.slice(mid, mid + 8).join(' ').toLowerCase());
            needles.push(words.slice(0, 5).join(' ').toLowerCase());
        } else {
            needles.push(clean.toLowerCase());
        }

        const contentsList = ((rendition as any).getContents?.() as Array<{ document?: Document }>) || [];
        for (const content of contentsList) {
            const doc = content?.document;
            if (!doc) continue;

            doc.querySelectorAll('[data-gnoril-cite-hl="true"]').forEach((el) => {
                (el as HTMLElement).style.backgroundColor = '';
                (el as HTMLElement).style.borderRadius = '';
                el.removeAttribute('data-gnoril-cite-hl');
            });

            const candidates = Array.from(doc.querySelectorAll('p, div, li, blockquote, h1, h2, h3, h4, span'));
            let bestEl: HTMLElement | null = null;
            for (const needle of needles) {
                if (needle.length < 6) continue;
                for (const el of candidates) {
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
                bestEl.setAttribute('data-gnoril-cite-hl', 'true');
                bestEl.style.backgroundColor = 'rgba(255, 220, 120, 0.35)';
                bestEl.style.borderRadius = '6px';
                bestEl.style.transition = 'background-color 0.3s ease';
                bestEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                setTimeout(() => {
                    if (bestEl?.getAttribute('data-gnoril-cite-hl') === 'true') {
                        bestEl.style.backgroundColor = '';
                        bestEl.removeAttribute('data-gnoril-cite-hl');
                    }
                }, 3000);
                return;
            }
        }
    };

    const handleNavigate = (location: string, snippet?: string) => {
        console.log('handleNavigate called with:', location, Boolean(snippet));
        pendingAnchorCfiRef.current = null;

        if (!rendition) {
            console.error('No rendition available for navigation!');
            return;
        }

        // CFI ranges have format: epubcfi(/base,/startPath:offset,/endPath:offset)
        // For ranges, navigate to the base element (the common ancestor)
        if (location.startsWith('epubcfi(') && location.includes(',')) {
            const cfiContent = location.slice(8, -1); // Remove "epubcfi(" and ")"
            const parts = cfiContent.split(',');

            if (parts.length >= 1) {
                const originalBasePath = parts[0];

                // Build a list of CFI paths to try, from most specific to least
                const pathsToTry: string[] = [];

                // 1. Try the full location first (Exact Range)
                pathsToTry.push(location);

                // 2. Try the original base path (Parent Element - fallback)
                pathsToTry.push(`epubcfi(${originalBasePath})`);

                // Try stripping one level at a time
                const afterBang = originalBasePath.split('!');
                if (afterBang.length === 2 && afterBang[1]) {
                    let elementPath = afterBang[1];

                    // Strip one segment at a time
                    while (elementPath.includes('/')) {
                        elementPath = elementPath.replace(/\/\d+$/, '');
                        if (elementPath) {
                            pathsToTry.push(`epubcfi(${afterBang[0]}!${elementPath})`);
                        }
                    }

                    // Finally, just the chapter
                    pathsToTry.push(`epubcfi(${afterBang[0]})`);
                }

                console.log('CFI paths to try:', pathsToTry);

                // Try each path until one works
                const tryNavigation = (index: number) => {
                    if (index >= pathsToTry.length) {
                        console.error('All CFI paths failed!');
                        return;
                    }

                    const cfi = pathsToTry[index];
                    console.log(`Trying path ${index + 1}/${pathsToTry.length}:`, cfi);

                    rendition.display(cfi).then(() => {
                        console.log('Navigation successful with:', cfi);
                    }).catch((e: Error) => {
                        console.warn(`Path failed: ${e.message}`);
                        tryNavigation(index + 1);
                    });
                };

                tryNavigation(0);
                return;
            }
        }

        // For chapter hrefs or simple CFIs
        console.log('Direct display for:', location);
        rendition.display(location).then(() => {
            if (snippet) {
                setTimeout(() => highlightSnippetInRendition(snippet), 120);
            }
        }).catch((e: Error) => {
            console.warn('Direct display failed:', e?.message || e);
        });
    };

    const loadAnnotations = (key: string, bookIdForStore?: string): Annotation[] => {
        const storeBookId = bookIdForStore || effectiveBookId;

        // First, try to load from Zustand store
        if (storeBookId) {
            const storeAnnotations = storeGetAnnotations(storeBookId);
            if (storeAnnotations.length > 0) {
                setAnnotations(storeAnnotations);
                return storeAnnotations;
            }

            // If store is empty, try to migrate from localStorage
            const stored = localStorage.getItem(`${key}_annotations`);
            if (stored) {
                const list: Annotation[] = JSON.parse(stored);
                setAnnotations(list);

                // Migrate to Zustand store
                list.forEach(annotation => {
                    storeAddAnnotation(storeBookId, annotation);
                });
                console.log(`Migrated ${list.length} annotations to Zustand store for book ${storeBookId}`);

                return list;
            }
        } else {
            // Fallback to localStorage only
            const stored = localStorage.getItem(`${key}_annotations`);
            if (stored) {
                const list: Annotation[] = JSON.parse(stored);
                setAnnotations(list);
                return list;
            }
        }

        return [];
    };

    const normalizeEpubPath = (path: string): string => {
        let decoded = path;
        try {
            decoded = decodeURI(path);
        } catch {
            // Keep original path if URI decoding fails
        }
        const parts = decoded.replace(/\\/g, '/').split('/');
        const stack: string[] = [];
        for (const part of parts) {
            if (!part || part === '.') continue;
            if (part === '..') {
                stack.pop();
            } else {
                stack.push(part);
            }
        }
        return stack.join('/');
    };

    const resolveSpineItem = (book: Book | null, href: string) => {
        if (!book || !href) return null;
        const hashIdx = href.indexOf('#');
        const rawPath = hashIdx >= 0 ? href.slice(0, hashIdx) : href;
        if (!rawPath) return null;

        const direct = book.spine.get(rawPath);
        if (direct) return direct;

        const spineItems: Array<{ index: number; href?: string; canonical?: string }> =
            (book.spine as any)?.spineItems || [];
        const normTarget = normalizeEpubPath(rawPath);
        if (!normTarget) return null;

        // 1. Exact normalized match against item.href or item.canonical
        for (const item of spineItems) {
            const normHref = item.href ? normalizeEpubPath(item.href) : '';
            const normCanonical = item.canonical ? normalizeEpubPath(item.canonical) : '';
            if (normHref === normTarget || normCanonical === normTarget) {
                return item;
            }
        }

        // 2. Path-segment suffix match (e.g., "ch01.xhtml" vs "Text/ch01.xhtml" or "OEBPS/Text/ch01.xhtml")
        for (const item of spineItems) {
            const normHref = item.href ? normalizeEpubPath(item.href) : '';
            if (!normHref) continue;
            if (normHref.endsWith(`/${normTarget}`) || normTarget.endsWith(`/${normHref}`)) {
                return item;
            }
        }

        return null;
    };

    const getSpineIndexByHref = (href: string) => {
        const item = resolveSpineItem(_book, href);
        return item ? item.index : -1;
    };

    const handleTOCNavigate = (href: string) => {
        if (!rendition) return;
        pendingAnchorCfiRef.current = null;

        const hashIdx = href.indexOf('#');
        const fragment = hashIdx >= 0 ? href.slice(hashIdx) : '';
        const spineItem = resolveSpineItem(_book, href);
        const resolvedTarget = spineItem?.href ? `${spineItem.href}${fragment}` : href;

        rendition.display(resolvedTarget).catch((err) => {
            console.warn('TOC navigation failed for target, trying fallback:', resolvedTarget, err);
            if (spineItem) {
                const fallback = spineItem.href && resolvedTarget !== spineItem.href
                    ? spineItem.href
                    : String(spineItem.index);
                rendition.display(fallback).catch((fallbackErr) => {
                    console.warn('TOC fallback navigation failed:', fallback, fallbackErr);
                });
            }
        });
        setIsSidebarOpen(false);
    };

    useEffect(() => {
        bookKeyRef.current = bookKey;
    }, [bookKey]);

    useEffect(() => {
        if (!viewerRef.current || !data) return;

        const newBook = ePub(data);
        setBook(newBook);

        viewerRef.current.style.paddingLeft = `${settings.margin}px`;
        viewerRef.current.style.paddingRight = `${settings.margin}px`;

        const newRendition = newBook.renderTo(viewerRef.current, {
            width: '100%',
            height: '100%',
            flow: settings.flow === 'scrolled' ? 'scrolled' : 'paginated',
            manager: settings.flow === 'scrolled' ? 'continuous' : 'default',
            spread: settings.spread,
        });

        // Register theme + typography rules BEFORE the very first display() so epub.js
        // has our fontSize / line-height / paragraph rules registered from frame 1.
        const initialStyle = settingsRef.current;
        const initialFont = normalizeReadingFont(initialStyle.fontFamily);
        const initialParaRules: Record<string, string> = {
            'font-family': `${initialFont} !important`,
            'font-size': '100% !important',
            'font-optical-sizing': 'auto !important',
            'font-kerning': 'normal !important',
            'line-height': `${initialStyle.lineHeight} !important`,
            'text-align': `${initialStyle.textAlign} !important`,
            'word-spacing': `${initialStyle.wordSpacing}px !important`,
        };
        if (initialStyle.removeParagraphIndent !== false) {
            initialParaRules['text-indent'] = '0 !important';
        }
        const initialParaGap = initialStyle.paragraphSpacing ?? 0.8;
        if (initialParaGap > 0) {
            initialParaRules['margin-bottom'] = `${initialParaGap}em !important`;
        }
        newRendition.themes.fontSize(`${initialStyle.fontSize}%`);
        newRendition.themes.font(initialFont);
        newRendition.themes.default({
            body: {
                'font-family': `${initialFont} !important`,
                'font-optical-sizing': 'auto !important',
                'font-kerning': 'normal !important',
                'color': '#d1d5db !important',
                'line-height': `${initialStyle.lineHeight} !important`,
                'text-align': `${initialStyle.textAlign} !important` as any,
                'word-spacing': `${initialStyle.wordSpacing}px !important`,
            },
            p: initialParaRules as any,
        });
        prevAppliedSettingsRef.current = JSON.stringify(initialStyle);
        initialDisplayStartedRef.current = false;

        newBook.loaded.navigation.then((nav) => {
            setToc(nav.toc);
        }).catch(err => {
            console.warn("Failed to load TOC", err);
        });

        let renderedBookId = bookId;
        let highlightRenderTimer: ReturnType<typeof setTimeout> | undefined;
        let disposed = false;

        // Generate locations for progress tracking and backfill percentage once ready
        (newBook as any).ready.then(() => {
            return (newBook as any).locations.generate(1000);
        }).then(() => {
            if (disposed) return;
            const cfi = currentCfiRef.current || (newRendition.location as any)?.start?.cfi;
            if (cfi && (newBook as any).locations.length() > 0) {
                const percentage = (newBook as any).locations.percentageFromCfi(cfi);
                if (typeof percentage === 'number' && !Number.isNaN(percentage)) {
                    const computed = Number((percentage * 100).toFixed(2));
                    const storeBookId = bookId || bookKeyRef.current;
                    if (storeBookId) {
                        pendingUpdateCfi.current = cfi;
                        updateReadingProgress(storeBookId, cfi, undefined, computed);
                    }
                    setProgress(computed);
                    onProgressChange?.(computed);
                }
            }
        }).catch((err: any) => {
            console.warn("Failed to generate locations", err);
        });

        newBook.loaded.metadata.then((meta) => {
            if (disposed) return;
            const bKey = bookId || `gnoril_progress_${meta.title}_${meta.creator}`;
            setBookKey(bKey);
            bookKeyRef.current = bKey;
            setBookTitle(meta.title);
            setBookMetadata(meta);

            (newBook as any).coverUrl().then((url: string) => {
                if (url) setCoverUrl(url);
            }).catch((e: any) => console.warn('Could not load cover', e));

            // Initialize book in Zustand store
            const storeBookId = bookId || bKey;
            renderedBookId = storeBookId;
            initializeBook(storeBookId);

            // Try to load reading progress from Zustand store first (skip if reactive restore already kicked off)
            if (!initialDisplayStartedRef.current) {
                const storeProgress = getReadingProgress(storeBookId);
                if (storeProgress && storeProgress.currentCfi) {
                    initialDisplayStartedRef.current = true;
                    currentCfiRef.current = storeProgress.currentCfi;
                    pendingAnchorCfiRef.current = storeProgress.currentCfi;
                    newRendition.display(storeProgress.currentCfi);
                    setHasRestored(true);
                } else {
                    // Fallback to localStorage
                    const savedLocation = localStorage.getItem(bKey);
                    if (savedLocation) {
                        initialDisplayStartedRef.current = true;
                        currentCfiRef.current = savedLocation;
                        pendingAnchorCfiRef.current = savedLocation;
                        newRendition.display(savedLocation);
                        // Migrate to Zustand store
                        updateReadingProgress(storeBookId, savedLocation);
                        setHasRestored(true);
                    } else {
                        initialDisplayStartedRef.current = true;
                        newRendition.display();
                        // Don't set hasRestored(true) - wait for reactive sync
                    }
                }
            }

            loadAnnotations(bKey, storeBookId);
        }).catch(err => {
            console.error("Failed to load book metadata", err);
        });

        setRendition(newRendition);

        // Detect current theme
        const isDarkMode = document.documentElement.classList.contains('dark');
        const activePalette = getActivePalette();
        const textColor = activePalette.reader.fg;
        const bgColor = activePalette.reader.bg;

        newRendition.themes.register('dark', {
            body: {
                'color': `${textColor} !important`,
                'background': `${bgColor} !important`,
                'background-color': `${bgColor} !important`
            },
            html: {
                'background': `${bgColor} !important`,
                'background-color': `${bgColor} !important`
            }
        });
        newRendition.themes.select('dark');

        if (viewerRef.current) {
            viewerRef.current.style.backgroundColor = bgColor;
        }

        newRendition.on('relocated', (location: any) => {
            // Ignore intermediate/pre-style reflow relocations while the sidebar is resizing
            // or while waiting for post-style/post-font re-anchoring after a view render.
            if (isResizingLayoutRef.current || pendingAnchorCfiRef.current) {
                return;
            }

            if (location?.start?.cfi) {
                currentCfiRef.current = location.start.cfi;
            }

            // 1. Calculate progress percentage (2-decimal precision for accurate reading-pace deltas).
            // Leave undefined when locations haven't finished generating yet so we don't clobber
            // saved progress with 0%.
            let computedProgress: number | undefined;
            if (typeof location.start.percentage === 'number' && location.start.percentage > 0) {
                computedProgress = Number((location.start.percentage * 100).toFixed(2));
            } else if ((newBook as any).locations.length() > 0 && location.start.cfi) {
                const percentage = (newBook as any).locations.percentageFromCfi(location.start.cfi);
                if (typeof percentage === 'number' && !Number.isNaN(percentage)) {
                    computedProgress = Number((percentage * 100).toFixed(2));
                }
            }

            // 2. Update Store & Backend with CFI and Percentage
            const storeBookId = bookId || bookKeyRef.current;
            if (bookKeyRef.current && location.start.cfi) {
                // Set pending BEFORE store update to prevent Live Sync from reacting to our own change
                pendingUpdateCfi.current = location.start.cfi;

                updateReadingProgress(storeBookId, location.start.cfi, undefined, computedProgress);
                localStorage.setItem(bookKeyRef.current, location.start.cfi);
            }

            // 3. Update Local UI State (only when we have a real percentage)
            if (computedProgress !== undefined) {
                setProgress(computedProgress);
                onProgressChange?.(computedProgress);
            }

            // 4. Update Chapter Info
            if (location.start.index !== undefined) {
                setCurrentSpineIndex(location.start.index);
            }

            if (location.start.href) {
                const href = location.start.href.split('#')[0];
                const navItem = (newBook as any).navigation.get(href);
                if (navItem && navItem.label) {
                    setChapterTitle(navItem.label.trim());
                } else {
                    const findInToc = (items: any[]): string | null => {
                        for (const item of items) {
                            if (item.href.includes(href)) return item.label;
                            if (item.subitems) {
                                const found = findInToc(item.subitems);
                                if (found) return found;
                            }
                        }
                        return null;
                    };
                    const label = findInToc((newBook as any).navigation.toc);
                    setChapterTitle(label ? label.trim() : '');
                }
            }
        });

        // Re-anchor to pendingAnchorCfi AFTER hooks.content (themes, fontSize, line-height,
        // and bundled @font-face) finishes expanding the iframe columns, and redraw highlights.
        // Without this, epub.js measures view.locationOf(cfi) BEFORE hooks.content runs,
        // causing scrollLeft to land pages earlier once custom typography expands the layout.
        newRendition.on('rendered', (_section: any, view: any) => {
            if (disposed) return;

            const anchorCfi = pendingAnchorCfiRef.current;
            if (anchorCfi) {
                const doc: Document | undefined = view?.contents?.document;
                const reanchor = async () => {
                    try {
                        if (doc) {
                            await injectReadingFont(doc, settingsRef.current.fontFamily);
                            if (doc.fonts?.ready) {
                                await doc.fonts.ready;
                            }
                        }
                        if (disposed || pendingAnchorCfiRef.current !== anchorCfi) return;
                        await new Promise<void>((resolve) =>
                            requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
                        );
                        if (disposed || pendingAnchorCfiRef.current !== anchorCfi) return;

                        // Re-expand view width/height for final font metrics before moving to anchorCfi
                        try {
                            view?.expand?.();
                            const mgr = (newRendition as any).manager;
                            if (mgr?.layout && view?.contents) {
                                mgr.layout.format(view.contents, view.section, view.axis);
                                view?.expand?.();
                            }
                        } catch {
                            // non-fatal
                        }

                        pendingAnchorCfiRef.current = null;
                        await newRendition.display(anchorCfi);
                    } catch {
                        if (pendingAnchorCfiRef.current === anchorCfi) {
                            pendingAnchorCfiRef.current = null;
                        }
                    }
                };
                void reanchor();
            }

            clearTimeout(highlightRenderTimer);
            highlightRenderTimer = setTimeout(() => {
                const currentAnnotations = renderedBookId ? storeGetAnnotations(renderedBookId) : [];
                renderHighlightUnderlays(newRendition, currentAnnotations);
            }, 50);
        });

        newRendition.on('selected', (cfiRange: string, contents: any) => {
            const sel = contents.window.getSelection();
            if (!sel.rangeCount) return;
            const range = sel.getRangeAt(0);
            const rect = range.getBoundingClientRect();

            // Get iframe position relative to main viewport
            const iframe = viewerRef.current?.querySelector('iframe');
            const iframeRect = iframe?.getBoundingClientRect();

            if (iframeRect) {
                const x = iframeRect.left + rect.left + (rect.width / 2);
                const y = iframeRect.top + rect.top;

                setSelection({
                    cfiRange,
                    x,
                    y,
                    text: range.toString()
                });
            }
        });

        // Register hook to handle content (offline reading fonts, images, links, and iframe user activity)
        (newRendition as any).hooks.content.register((contents: any) => {
            const doc = contents.document;
            const win = contents.window;

            void injectReadingFont(doc, settingsRef.current.fontFamily);

            const notifyActivity = () => onUserActivityRef.current?.();
            if (doc) {
                doc.addEventListener('pointerdown', notifyActivity, { passive: true });
                doc.addEventListener('keydown', notifyActivity, { passive: true });
                doc.addEventListener('wheel', notifyActivity, { passive: true });
                doc.addEventListener('scroll', notifyActivity, { passive: true });
                // Forward non-input keystrokes from inside the EPUB iframe to the parent window
                // so Ctrl+K, ?, /, h/l, gg/G, t, c, m, s work while focused inside the book.
                doc.addEventListener('keydown', (e: KeyboardEvent) => {
                    const target = e.target as HTMLElement | null;
                    if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) {
                        return;
                    }
                    if ((e.metaKey || e.ctrlKey) && ['k', 'f', '=', '+', '-', '0'].includes(e.key.toLowerCase())) {
                        e.preventDefault();
                    }
                    window.dispatchEvent(new KeyboardEvent('keydown', {
                        key: e.key,
                        code: e.code,
                        ctrlKey: e.ctrlKey,
                        metaKey: e.metaKey,
                        shiftKey: e.shiftKey,
                        altKey: e.altKey,
                        bubbles: true,
                        cancelable: true,
                    }));
                });
            }
            if (win) {
                win.addEventListener('scroll', notifyActivity, { passive: true });
                win.addEventListener('wheel', notifyActivity, { passive: true });
            }

            // Handle Links
            const links = doc.querySelectorAll('a');
            links.forEach((link: HTMLAnchorElement) => {
                link.addEventListener('click', (e: MouseEvent) => {
                    const href = link.getAttribute('href');
                    if (href && (href.startsWith('http') || href.startsWith('mailto'))) {
                        e.preventDefault();
                        e.stopPropagation(); // Stop epub.js from doing anything
                        setPendingLink(href);
                        return;
                    }
                    // Allow internal CFI/hrefs to proceed
                });
            });

            const imgs = doc.querySelectorAll('img');

            imgs.forEach((img: HTMLImageElement) => {
                img.style.cursor = 'pointer';

                // Enable dragging
                img.setAttribute('draggable', 'true');
                img.addEventListener('dragstart', (e: DragEvent) => {
                    const src = img.src;
                    if (e.dataTransfer) {
                        e.dataTransfer.setData('text/uri-list', src);
                        e.dataTransfer.setData('text/plain', `[Image](${src})`);
                        e.dataTransfer.setData('application/json', JSON.stringify({
                            type: 'image',
                            src: src,
                            cfi: contents.cfiFromNode(img)
                        }));
                    }
                });

                // Enable annotation (ContextMenu)
                img.addEventListener('contextmenu', (e: MouseEvent) => {
                    e.preventDefault();
                    e.stopPropagation();

                    const cfi = contents.cfiFromNode(img);
                    if (cfi) {
                        const rect = img.getBoundingClientRect();
                        const iframe = viewerRef.current?.querySelector('iframe');
                        const iframeRect = iframe?.getBoundingClientRect();

                        if (iframe && iframeRect) {
                            setSelection({
                                cfiRange: cfi,
                                x: rect.left + iframeRect.left + (rect.width / 2),
                                y: rect.top + iframeRect.top,
                                text: '[Image]'
                            });
                        }
                    }
                });
            });
        });

        newRendition.on('click', () => {
            onUserActivityRef.current?.();
            setSelection(null);
            setActiveAnnotation(null);
        });

        const handleKeyPress = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement;
            if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable) {
                return;
            }
            if (e.key === 'ArrowLeft') {
                pendingAnchorCfiRef.current = null;
                newRendition.prev();
            }
            if (e.key === 'ArrowRight') {
                pendingAnchorCfiRef.current = null;
                newRendition.next();
            }
            if (e.key === 'Escape') onCloseRef.current();
        };

        const handleZoomKeyDown = (e: KeyboardEvent) => {
            if (!(e.metaKey || e.ctrlKey)) return;
            const target = e.target as HTMLElement;
            if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable) {
                return;
            }
            if (e.key === '=' || e.key === '+') {
                e.preventDefault();
                const cur = settingsRef.current;
                handleSettingsChange({ ...cur, fontSize: Math.min(350, cur.fontSize + 10) });
            } else if (e.key === '-') {
                e.preventDefault();
                const cur = settingsRef.current;
                handleSettingsChange({ ...cur, fontSize: Math.max(50, cur.fontSize - 10) });
            } else if (e.key === '0') {
                e.preventDefault();
                const cur = settingsRef.current;
                handleSettingsChange({ ...cur, fontSize: 100 });
            }
        };

        window.addEventListener('keyup', handleKeyPress);
        window.addEventListener('keydown', handleZoomKeyDown);
        newRendition.on('keyup', handleKeyPress);
        newRendition.on('keydown', handleZoomKeyDown);

        return () => {
            disposed = true;
            clearTimeout(highlightRenderTimer);
            window.removeEventListener('keyup', handleKeyPress);
            window.removeEventListener('keydown', handleZoomKeyDown);
            const storeBookId = bookId || bookKeyRef.current;
            if (storeBookId) {
                flushReadingProgress(storeBookId);
            }
            if (newBook) {
                newBook.destroy();
            }
            if (viewerRef.current) {
                viewerRef.current.innerHTML = '';
            }
        };
    }, [bookId, data, settings.flow, settings.spread, renderHighlightUnderlays, storeGetAnnotations, handleSettingsChange, flushReadingProgress]);

    const annotationsRef = useRef<Annotation[]>(annotations);
    useEffect(() => {
        annotationsRef.current = annotations;
    }, [annotations]);

    useEffect(() => {
        if (!rendition) return;
        const serialized = JSON.stringify(settings);
        if (prevAppliedSettingsRef.current === serialized) {
            return;
        }
        prevAppliedSettingsRef.current = serialized;
        applyStyleSettings(settings);

        // Re-render highlights after text reflows (delay needed for layout)
        const timer = setTimeout(() => {
            renderHighlightUnderlays(rendition, annotationsRef.current);
        }, 150);

        return () => clearTimeout(timer);
    }, [rendition, settings, applyStyleSettings, renderHighlightUnderlays]);

    // Sync from store and re-render
    useEffect(() => {
        if (storeAnnotations) {
            setAnnotations(storeAnnotations);
        }
    }, [storeAnnotations]);

    // Re-render highlights when local annotations change
    useEffect(() => {
        if (rendition && annotations.length >= 0) {
            renderHighlightUnderlays(rendition, annotations);
        }
    }, [rendition, annotations, renderHighlightUnderlays]);

    const prevPage = () => {
        pendingAnchorCfiRef.current = null;
        rendition?.prev();
    };
    const nextPage = () => {
        pendingAnchorCfiRef.current = null;
        rendition?.next();
    };

    const handleEditAnnotation = (note: string) => {
        if (!activeAnnotation || !rendition) return;

        const updatedAnnotation = {
            ...activeAnnotation.data,
            note: note,
            type: note ? 'note' : 'highlight'
        } as Annotation;

        const updatedList = annotations.map(a =>
            a.cfiRange === activeAnnotation.data.cfiRange ? updatedAnnotation : a
        );

        setAnnotations(updatedList);

        // Update in Zustand store (primary)
        if (effectiveBookId) {
            storeUpdateAnnotation(effectiveBookId, activeAnnotation.data.cfiRange, {
                note: note,
                type: note ? 'note' : 'highlight'
            });
        }

        // Also update localStorage for backward compatibility
        localStorage.setItem(`${bookKey}_annotations`, JSON.stringify(updatedList));

        setActiveAnnotation({
            ...activeAnnotation,
            data: updatedAnnotation
        });
    };


    const [pendingLink, setPendingLink] = useState<string | null>(null);

    const handleLinkConfirm = () => {
        if (pendingLink) {
            window.open(pendingLink, '_blank');
            setPendingLink(null);
        }
    };

    useEffect(() => {
        if (!rendition) return;

        // Skip initial mount; only resize when sidebar visibility or width actually changes
        if (!prevLayoutRef.current) {
            prevLayoutRef.current = { isChatOpen, sidebarWidth };
            return;
        }
        if (
            prevLayoutRef.current.isChatOpen === isChatOpen &&
            prevLayoutRef.current.sidebarWidth === sidebarWidth
        ) {
            return;
        }
        prevLayoutRef.current = { isChatOpen, sidebarWidth };

        // Lock the pre-resize CFI across the CSS transition / drag-resize sequence
        if (!isResizingLayoutRef.current) {
            const anchor =
                currentCfiRef.current || (rendition.location as any)?.start?.cfi || null;
            resizeAnchorCfiRef.current = anchor;
            if (anchor) {
                pendingAnchorCfiRef.current = anchor;
            }
            isResizingLayoutRef.current = true;
        }

        const timer = setTimeout(async () => {
            const anchorCfi = resizeAnchorCfiRef.current;
            resizeAnchorCfiRef.current = null;
            try {
                const manager = (rendition as any).manager;
                if (manager) {
                    const prevStage = manager._stageSize ? { ...manager._stageSize } : null;
                    if (anchorCfi) {
                        pendingAnchorCfiRef.current = anchorCfi;
                    }
                    (rendition as any).resize(undefined, undefined, anchorCfi || undefined);
                    const nextStage = manager._stageSize;
                    const sizeChanged =
                        !prevStage ||
                        !nextStage ||
                        prevStage.width !== nextStage.width ||
                        prevStage.height !== nextStage.height;

                    if (anchorCfi && !sizeChanged) {
                        pendingAnchorCfiRef.current = null;
                        await rendition.display(anchorCfi);
                    }
                }
            } catch (e) {
                console.warn('Resize failed:', e);
                pendingAnchorCfiRef.current = null;
            } finally {
                isResizingLayoutRef.current = false;
            }
        }, 320);

        return () => clearTimeout(timer);
    }, [isChatOpen, rendition, sidebarWidth]);

    const hasJumpedInitialRef = useRef(false);
    useEffect(() => {
        if (!rendition || !initialJumpCfi || hasJumpedInitialRef.current) return;
        hasJumpedInitialRef.current = true;
        currentCfiRef.current = initialJumpCfi;
        pendingAnchorCfiRef.current = initialJumpCfi;
        rendition.display(initialJumpCfi);
    }, [rendition, initialJumpCfi]);

    const handleSearchSelect = (hit: InBookSearchHit) => {
        const target = hit.xhtml_path || hit.cfi || '';
        if (target) {
            handleNavigate(target, hit.snippet);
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
                pendingAnchorCfiRef.current = null;
                rendition?.prev();
            } else if (e.key === 'l') {
                pendingAnchorCfiRef.current = null;
                rendition?.next();
            } else if (e.key === 'm') {
                setShowSearch(false);
                setShowBookmarks((prev) => !prev);
            } else if (e.key === 't') {
                setIsSidebarOpen(!isSidebarOpen);
            } else if (e.key === 'c') {
                setIsChatOpen(!isChatOpen);
            } else if (e.key === 's') {
                setShowSettings((prev) => !prev);
            } else if (e.key === 'G') {
                pendingAnchorCfiRef.current = null;
                const spineItems: any[] = (_book as any)?.spine?.spineItems || [];
                const last = spineItems[spineItems.length - 1];
                if (last?.href) rendition?.display(last.href);
            } else if (e.key === 'g') {
                const now = Date.now();
                if (now - lastGTime < 500) {
                    pendingAnchorCfiRef.current = null;
                    const spineItems: any[] = (_book as any)?.spine?.spineItems || [];
                    const first = spineItems[0];
                    if (first?.href) rendition?.display(first.href);
                    lastGTime = 0;
                } else {
                    lastGTime = now;
                }
            }
        };
        window.addEventListener('keydown', onFindKey);
        return () => window.removeEventListener('keydown', onFindKey);
    }, [rendition, _book, isSidebarOpen, isChatOpen]);

    useEffect(() => {
        if (!effectiveBookId) return;
        let cancelled = false;
        fetchBookmarks(effectiveBookId)
            .then((res) => {
                if (!cancelled) setBookmarks(res.bookmarks || []);
            })
            .catch(() => {
                if (!cancelled) setBookmarks([]);
            });
        return () => {
            cancelled = true;
        };
    }, [effectiveBookId]);

    const currentBookmarkCfi = currentCfiRef.current || storedProgress?.currentCfi || '';
    const isCurrentBookmarked = Boolean(
        currentBookmarkCfi && bookmarks.some((b) => b.cfi === currentBookmarkCfi)
    );

    const handleAddBookmark = async (label?: string) => {
        if (!effectiveBookId) return;
        const cfi = currentCfiRef.current || (rendition?.location as any)?.start?.cfi || storedProgress?.currentCfi || '';
        if (!cfi) return;
        try {
            const created = await createBookmark({
                book_id: effectiveBookId,
                cfi,
                label,
                chapter_title: chapterTitle,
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
        if (bm.cfi) {
            handleNavigate(bm.cfi);
        }
        setShowBookmarks(false);
    };

    return (
        <>
            <InBookSearchPopover
                bookId={effectiveBookId}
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
            <ReaderLayout
                isSidebarOpen={isChatOpen}
                sidebarWidth={sidebarWidth}
                onSidebarResize={setSidebarWidth}
                header={
                    <ReaderHeader
                        title={bookTitle}
                        subtitle={chapterTitle || 'Table of Contents'}
                        progress={progress}
                        coverUrl={coverUrl}
                        onTitleClick={() => setShowBookInfo(true)}
                        onClose={onClose}
                        onToggleSettings={() => setShowSettings(!showSettings)}
                        onToggleChat={() => setIsChatOpen(!isChatOpen)}
                        onToggleTOC={() => setIsSidebarOpen(!isSidebarOpen)}
                        onToggleSearch={() => {
                            setShowBookmarks(false);
                            setShowSearch((prev) => !prev);
                        }}
                        onToggleBookmarks={() => {
                            setShowSearch(false);
                            setShowBookmarks((prev) => !prev);
                        }}
                        isChatOpen={isChatOpen}
                        isTocOpen={isSidebarOpen}
                        isSearchOpen={showSearch}
                        isBookmarksOpen={showBookmarks}
                        isCurrentBookmarked={isCurrentBookmarked}
                    />
                }
                content={
                    <div className="relative w-full h-full flex-1 min-w-0">
                        <div className={`book-viewer ${settings.flow === 'scrolled' ? 'scrolled-view' : ''}`} ref={viewerRef} />

                        {settings.flow === 'paginated' && (
                            <>
                                <div className="nav-zone prev group">
                                    <button
                                        type="button"
                                        className="nav-btn opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                                        onClick={prevPage}
                                        aria-label="Previous page"
                                    >
                                        <FiChevronLeft size={32} />
                                    </button>
                                </div>
                                <div className="nav-zone next group">
                                    <button
                                        type="button"
                                        className="nav-btn opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                                        onClick={nextPage}
                                        aria-label="Next page"
                                    >
                                        <FiChevronRight size={32} />
                                    </button>
                                </div>
                            </>
                        )}

                        {selection && !activeAnnotation && (
                            <SelectionMenu
                                x={selection.x}
                                y={selection.y}
                                selectedText={selection.text}
                                onHighlight={handleHighlight}
                                onAddNote={handleAddNote}
                                onAddToChat={handleAddToChat}
                                onClose={() => setSelection(null)}
                            />
                        )}

                        {activeAnnotation && (
                            <NotePopup
                                x={activeAnnotation.x}
                                y={activeAnnotation.y}
                                annotation={activeAnnotation.data}
                                onClose={() => setActiveAnnotation(null)}
                                onDelete={deleteAnnotation}
                                onEdit={handleEditAnnotation}
                                onColorChange={(color) => {
                                    if (activeAnnotation && rendition) {
                                        const updatedList = annotations.map(a =>
                                            a.cfiRange === activeAnnotation.data.cfiRange ? { ...a, color } : a
                                        );
                                        setAnnotations(updatedList);
                                        setActiveAnnotation({
                                            ...activeAnnotation,
                                            data: { ...activeAnnotation.data, color }
                                        });
                                        if (effectiveBookId) {
                                            storeUpdateAnnotation(effectiveBookId, activeAnnotation.data.cfiRange, { color });
                                        }
                                        localStorage.setItem(`${bookKey}_annotations`, JSON.stringify(updatedList));
                                        renderHighlightUnderlays(rendition, updatedList);
                                    }
                                }}
                                onStyleChange={(style) => {
                                    if (activeAnnotation && rendition) {
                                        const updatedList = annotations.map(a =>
                                            a.cfiRange === activeAnnotation.data.cfiRange ? { ...a, style } : a
                                        );
                                        setAnnotations(updatedList);
                                        setActiveAnnotation({
                                            ...activeAnnotation,
                                            data: { ...activeAnnotation.data, style }
                                        });
                                        if (effectiveBookId) {
                                            storeUpdateAnnotation(effectiveBookId, activeAnnotation.data.cfiRange, { style });
                                        }
                                        localStorage.setItem(`${bookKey}_annotations`, JSON.stringify(updatedList));
                                        renderHighlightUnderlays(rendition, updatedList);
                                    }
                                }}
                            />
                        )}
                    </div>
                }
                sidebar={
                    <ChatSidebar
                        key={bookKey}
                        isOpen={true}
                        width={sidebarWidth}
                        onClose={() => setIsChatOpen(false)}
                        selectedSegments={chatSegments}
                        onRemoveSegment={(index) => setChatSegments(prev => prev.filter((_, i) => i !== index))}
                        onClearSegments={() => setChatSegments([])}
                        toc={toc}
                        annotations={annotations}
                        onNavigate={handleNavigate}
                        bookKey={bookKey}
                        availableBooks={availableBooks}
                        onSwitchBook={onSwitchBook}
                        currentSessionId={sidebarState?.sessionId}
                        viewMode={sidebarState?.type === 'chat' ? 'chat' : sidebarState?.type === 'highlights' ? 'highlights' : undefined}
                        onSessionChange={_onChatSessionChange}
                        onViewModeChange={_onViewModeChange}
                    />
                }
                toc={
                    <TOCSidebar
                        toc={toc}
                        isOpen={isSidebarOpen}
                        onToggle={() => setIsSidebarOpen(!isSidebarOpen)}
                        onNavigate={handleTOCNavigate}
                        currentSpineIndex={currentSpineIndex}
                        getSpineIndexByHref={getSpineIndexByHref}
                    />
                }
                settings={
                    <ReaderSettings
                        settings={settings}
                        onSettingsChange={handleSettingsChange}
                        isOpen={showSettings}
                        onOpenChange={setShowSettings}
                    />
                }
                externalDialog={
                    <>
                        <BookInfo
                            metadata={bookMetadata}
                            coverUrl={coverUrl}
                            isOpen={showBookInfo}
                            onOpenChange={setShowBookInfo}
                        />
                        <LinkConfirmDialog
                            href={pendingLink}
                            onConfirm={handleLinkConfirm}
                            onCancel={() => setPendingLink(null)}
                        // onCancel needs to act
                        />
                    </>
                }
            />
        </>
    );
}
