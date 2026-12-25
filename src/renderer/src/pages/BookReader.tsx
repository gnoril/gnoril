
import { useParams, useNavigate, useLocation, Navigate } from 'react-router-dom';
import { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import EpubReader from '@/components/EpubReader';
import PdfReader from '@/components/PdfReader';
import { fetchBook, fetchBooks, fetchBookStats, markBookOpened, recordReadingSession } from '@/services/api';
import { useBookStore } from '@/stores/bookStore';
import { downloadBook } from '@/lib/bookCache';
import { updateLastOpened } from '@/utils/storage';
// import { UnifiedSyncProvider } from '@/contexts/UnifiedSyncContext';

// Removed unused interface UIBookReader

export function BookReader() {
    const { bookId } = useParams<{ bookId: string }>();
    const navigate = useNavigate();
    const location = useLocation();

    const [bookData, setBookData] = useState<ArrayBuffer | null>(null);
    const [loading, setLoading] = useState(true);
    const [availableBooks, setAvailableBooks] = useState<any[]>([]); // Using any to simplify transition
    const [fileType, setFileType] = useState<'epub' | 'pdf'>('epub');
    const [estimatedMinutesLeft, setEstimatedMinutesLeft] = useState<number | null>(null);
    const [isPersonalizedPace, setIsPersonalizedPace] = useState(false);
    const activeSecondsRef = useRef(0);
    const sessionStartRef = useRef<string>(new Date().toISOString());
    const lastInteractionRef = useRef<number>(Date.now());
    const latestProgressRef = useRef<number | null>(null);
    const sessionStartProgressRef = useRef<number | null>(null);
    const statsRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const markActivity = useCallback(() => {
        lastInteractionRef.current = Date.now();
    }, []);

    // Fetch book reading pace / time-left estimate
    const refreshStats = useCallback(async (id: string) => {
        try {
            const stats = await fetchBookStats(id);
            setEstimatedMinutesLeft(stats.estimated_minutes_left);
            setIsPersonalizedPace(stats.is_personalized);
            if (latestProgressRef.current === null && typeof stats.progress_percent === 'number') {
                latestProgressRef.current = stats.progress_percent;
            }
            if (sessionStartProgressRef.current === null && typeof stats.progress_percent === 'number') {
                sessionStartProgressRef.current = stats.progress_percent;
            }
        } catch {
            // non-fatal
        }
    }, []);

    // Track active reading time (pauses on window blur, hidden tab, or 2.5m idle)
    useEffect(() => {
        if (!bookId || loading || !bookData) return;

        activeSecondsRef.current = 0;
        sessionStartRef.current = new Date().toISOString();
        lastInteractionRef.current = Date.now();
        latestProgressRef.current = null;
        sessionStartProgressRef.current = null;
        refreshStats(bookId);

        const IDLE_MS = 150_000; // 2.5 minutes

        const fmtLocalDay = (d: Date) => {
            const y = d.getFullYear();
            const m = String(d.getMonth() + 1).padStart(2, '0');
            const da = String(d.getDate()).padStart(2, '0');
            return `${y}-${m}-${da}`;
        };

        const flush = async () => {
            const elapsed = activeSecondsRef.current;
            if (elapsed < 5) return;
            activeSecondsRef.current = 0;
            const startedAt = sessionStartRef.current;
            const startProgress = sessionStartProgressRef.current;
            const endProgress = latestProgressRef.current;
            const now = new Date();
            sessionStartRef.current = now.toISOString();
            sessionStartProgressRef.current = endProgress;
            try {
                await recordReadingSession({
                    book_id: bookId,
                    started_at: startedAt,
                    ended_at: now.toISOString(),
                    duration_seconds: elapsed,
                    day: fmtLocalDay(now),
                    start_progress: startProgress,
                    end_progress: endProgress,
                });
                refreshStats(bookId);
            } catch {
                // ignore transient network errors
            }
        };

        const onInteract = () => {
            lastInteractionRef.current = Date.now();
        };
        const onFocus = () => {
            lastInteractionRef.current = Date.now();
        };
        const onVisibility = () => {
            if (!document.hidden && document.hasFocus()) {
                lastInteractionRef.current = Date.now();
            }
        };

        window.addEventListener('focus', onFocus);
        window.addEventListener('pointerdown', onInteract, { passive: true });
        window.addEventListener('keydown', onInteract, { passive: true });
        window.addEventListener('wheel', onInteract, { passive: true });
        document.addEventListener('visibilitychange', onVisibility);

        const tick = setInterval(() => {
            // document.hasFocus() remains true when focus is inside the EPUB iframe,
            // and becomes false when focus leaves the Electron window.
            const focused = !document.hidden && document.hasFocus();
            const idle = Date.now() - lastInteractionRef.current > IDLE_MS;
            if (focused && !idle) {
                activeSecondsRef.current += 1;
            }
        }, 1000);

        const flusher = setInterval(flush, 60_000);

        return () => {
            clearInterval(tick);
            clearInterval(flusher);
            if (statsRefreshTimerRef.current) {
                clearTimeout(statsRefreshTimerRef.current);
                statsRefreshTimerRef.current = null;
            }
            window.removeEventListener('focus', onFocus);
            window.removeEventListener('pointerdown', onInteract);
            window.removeEventListener('keydown', onInteract);
            window.removeEventListener('wheel', onInteract);
            document.removeEventListener('visibilitychange', onVisibility);
            void flush();
        };
    }, [bookId, loading, bookData, refreshStats]);

    // Load book data
    const setCurrentBook = useBookStore(state => state.setCurrentBook);

    // Load book data
    useEffect(() => {
        if (!bookId) {
            setLoading(false);
            return;
        }

        // Initialize store for this book (fetches progress, notes, etc.)
        setCurrentBook(bookId);

        const load = async () => {
            try {
                setLoading(true);
                // 1. Fetch metadata
                const bookMeta = await fetchBook(bookId);
                setFileType(bookMeta.file_type || 'epub');

                // 2. Fetch file content with caching
                const buffer = await downloadBook(bookId);
                setBookData(buffer);

                try {
                    await markBookOpened(bookId);
                } catch (error) {
                    console.warn('Failed to update last opened book', error);
                }

                // 3. Load available books for sidebar
                try {
                    const booksRes = await fetchBooks();
                    const books = booksRes.books || [];
                    setAvailableBooks(books.map((b: any) => ({
                        id: b.id,
                        title: b.title,
                        coverImage: b.cover_image_url
                    })));
                } catch (e) {
                    console.warn("Failed to load available books", e);
                }
            } catch (error) {
                console.error("Error loading book:", error);
            } finally {
                setLoading(false);
            }
        };

        load();
    }, [bookId]);

    // Determine sidebar state from URL
    const sidebarState = useMemo(() => {
        const path = location.pathname;

        // Extract session ID from URL
        const chatMatch = path.match(/\/book\/[^/]+\/chat(?:\/([^/]+))?/);

        if (chatMatch) {
            return {
                type: 'chat' as const,
                sessionId: chatMatch[1] || null,
            };
        }

        if (path.includes('/toc')) {
            return { type: 'toc' as const };
        }

        if (path.includes('/highlights')) {
            return { type: 'highlights' as const };
        }

        if (path.includes('/info')) {
            return { type: 'info' as const };
        }

        return { type: null };
    }, [location.pathname]);

    // Navigation handlers
    const handleClose = useCallback(() => {
        navigate('/');
    }, [navigate]);

    const handleSwitchBook = (newBookId: string, context?: { type: 'note' | 'highlight'; id?: string }) => {
        if (context?.type === 'highlight') {
            // For highlights, open highlights view (CFI navigation happens via EpubReader's reading progress)
            navigate(`/book/${newBookId}/highlights`);
        } else {
            navigate(`/book/${newBookId}`);
        }
    };

    // Sidebar navigation
    const handleOpenChat = (sessionId?: string) => {
        if (sessionId) {
            navigate(`/book/${bookId}/chat/${sessionId}`);
        } else {
            navigate(`/book/${bookId}/chat`);
        }
    };

    const handleOpenToc = () => {
        navigate(`/book/${bookId}/toc`);
    };

    const handleOpenHighlights = () => {
        navigate(`/book/${bookId}/highlights`);
    };

    const handleCloseSidebar = () => {
        navigate(`/book/${bookId}`);
    };

    // Handle chat session changes
    const handleChatSessionChange = (sessionId: string) => {
        navigate(`/book/${bookId}/chat/${sessionId}`, { replace: true });
    };

    // Handle progress updates
    const handleProgressChange = (progress: number) => {
        markActivity();
        latestProgressRef.current = progress;
        if (sessionStartProgressRef.current === null) {
            sessionStartProgressRef.current = progress;
        }
        if (bookId) {
            updateLastOpened(bookId, progress);
            if (statsRefreshTimerRef.current) clearTimeout(statsRefreshTimerRef.current);
            statsRefreshTimerRef.current = setTimeout(() => {
                refreshStats(bookId);
            }, 2300);
        }
    };

    const jumpToCfi = (location.state as { jumpToCfi?: string } | null)?.jumpToCfi || null;

    if (loading) {
        return (
            <div className="min-h-screen bg-background flex items-center justify-center">
                <div className="text-muted-foreground">Loading book...</div>
            </div>
        );
    }

    if (!bookId || !bookData) {
        return <Navigate to="/" replace />;
    }

    const formatTimeLeft = (mins: number) => {
        if (mins <= 0) return 'Done';
        if (mins < 60) return `~${mins}m left`;
        const h = Math.floor(mins / 60);
        const m = mins % 60;
        return m > 0 ? `~${h}h ${m}m left` : `~${h}h left`;
    };

    return (
        <div className="min-h-screen bg-background text-foreground relative">
            {estimatedMinutesLeft !== null && (
                <div
                    className="fixed bottom-3 left-1/2 -translate-x-1/2 z-20 pointer-events-none px-2.5 py-1 rounded-full bg-background/80 backdrop-blur border border-border text-[11px] text-muted-foreground shadow-sm"
                    title={isPersonalizedPace ? 'Estimated from your reading pace' : 'Estimated at default 250 WPM'}
                >
                    {formatTimeLeft(estimatedMinutesLeft)}
                </div>
            )}
            {fileType === 'pdf' ? (
                <PdfReader
                    data={bookData}
                    onClose={handleClose}
                    availableBooks={availableBooks}
                    bookId={bookId}
                    onSwitchBook={handleSwitchBook}
                    sidebarState={sidebarState}
                    onOpenChat={handleOpenChat}
                    onOpenToc={handleOpenToc}
                    onOpenHighlights={handleOpenHighlights}
                    onCloseSidebar={handleCloseSidebar}
                    onChatSessionChange={handleChatSessionChange}
                    onProgressChange={handleProgressChange}
                    initialJumpCfi={jumpToCfi}
                />
            ) : (
                <EpubReader
                    data={bookData}
                    onClose={handleClose}
                    availableBooks={availableBooks}
                    bookId={bookId}
                    onSwitchBook={handleSwitchBook}
                    sidebarState={sidebarState}
                    onOpenChat={handleOpenChat}
                    onOpenToc={handleOpenToc}
                    onOpenHighlights={handleOpenHighlights}
                    onCloseSidebar={handleCloseSidebar}
                    onChatSessionChange={handleChatSessionChange}
                    onProgressChange={handleProgressChange}
                    onUserActivity={markActivity}
                    initialJumpCfi={jumpToCfi}
                />
            )}
        </div>
    );
}
