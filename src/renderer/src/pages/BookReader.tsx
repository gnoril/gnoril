
import { useParams, useNavigate, useLocation, Navigate } from 'react-router-dom';
import { useEffect, useState, useMemo, useCallback } from 'react';
import EpubReader from '@/components/EpubReader';
import PdfReader from '@/components/PdfReader';
import { fetchBook, fetchBooks, markBookOpened } from '@/services/api';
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
        if (bookId) {
            updateLastOpened(bookId, progress);
        }
    };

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

    return (
        <div className="min-h-screen bg-background text-foreground">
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
                />
            )}
        </div>
    );
}
