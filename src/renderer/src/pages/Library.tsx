import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
    fetchBooks,
    fetchCollections,
    createCollection,
    deleteCollection,
    addBooksToCollection,
    removeBookFromCollection,
    uploadFile,
    uploadFromPath,
    uploadFromUrl,
    createBook,
    deleteBook,
    fetchProcessingJobs,
    fetchBookmarks,
    deleteBookmark,
    type BookmarkItem,
    type Collection,
    type ProcessingJob
} from '@/services/api';
import { ReadingHeatmap } from '@/components/library/ReadingHeatmap';
import { ContinueReadingCard } from '@/components/library/ContinueReadingCard';
import { useBookStore, type Annotation } from '@/stores/bookStore';
import { useAuthStore, API_BASE_URL } from '@/stores/kratosAuthStore';
import {
    FiBook,
    FiMessageCircle,
    FiTrash2,
    FiGrid,
    FiList,
    FiSearch,
    FiUpload,
    FiX,
    FiBookmark,
    FiSettings,
    FiSun,
    FiMoon,
    FiChevronLeft,
    FiChevronRight,
    FiCpu,
    FiLink,
    FiFolder,
    FiPlus
} from 'react-icons/fi';
import { Highlighter } from 'lucide-react';

interface UIBook {
    id: string;
    title: string;
    author?: string;
    coverImage?: string;
    lastOpened: number;
    fileType: 'epub' | 'pdf';
    progress?: number;
    // content/data is not needed in the list view
}



type ViewMode = 'grid' | 'list';
type FilterType = 'all' | 'epub' | 'pdf' | 'recent';
type TabType = 'library' | 'highlights' | 'bookmarks' | 'processing';

export function Library() {
    const navigate = useNavigate();
    const location = useLocation();
    const [books, setBooks] = useState<UIBook[]>([]);
    const [viewMode, setViewMode] = useState<ViewMode>('grid');
    const [searchQuery, setSearchQuery] = useState('');
    const [filter, setFilter] = useState<FilterType>('all');
    const [isDragging, setIsDragging] = useState(false);

    // Derived active tab from URL path
    const activeTab: TabType = useMemo(() => {
        const path = location.pathname;
        if (path.includes('/highlights')) return 'highlights';
        if (path.includes('/bookmarks')) return 'bookmarks';
        if (path.includes('/processing')) return 'processing';
        return 'library';
    }, [location.pathname]);
    const [theme, setTheme] = useState<'light' | 'dark'>('dark');
    // Sidebar collapse state
    const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => {
        const saved = localStorage.getItem('gnoril-sidebar-collapsed');
        return saved ? JSON.parse(saved) : false;
    });
    const [isUploading, setIsUploading] = useState(false);
    const [showUrlModal, setShowUrlModal] = useState(false);
    const [importUrl, setImportUrl] = useState('');
    const [processingJobs, setProcessingJobs] = useState<ProcessingJob[]>([]);
    const [collections, setCollections] = useState<Collection[]>([]);
    const [allBookmarks, setAllBookmarks] = useState<BookmarkItem[]>([]);

    useEffect(() => {
        if (activeTab === 'bookmarks') {
            fetchBookmarks('')
                .then((res) => setAllBookmarks(res.bookmarks || []))
                .catch(() => setAllBookmarks([]));
        }
    }, [activeTab]);

    const handleDeleteBookmarkFromLibrary = async (bookmarkId: string) => {
        try {
            await deleteBookmark(bookmarkId);
            setAllBookmarks((prev) => prev.filter((b) => b.id !== bookmarkId));
        } catch {
            // ignore
        }
    };
    const [activeCollectionId, setActiveCollectionId] = useState<string | null>(null);
    const [showNewCollectionModal, setShowNewCollectionModal] = useState(false);
    const [newCollectionName, setNewCollectionName] = useState('');
    const [collectionTargetBook, setCollectionTargetBook] = useState<UIBook | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (activeTab !== 'library') return;
            const target = e.target as HTMLElement | null;
            if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) {
                return;
            }
            if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
                e.preventDefault();
                searchInputRef.current?.focus();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [activeTab]);

    const { getAnnotations } = useBookStore();
    const { checkAuth } = useAuthStore();

    useEffect(() => {
        checkAuth();
    }, []);

    const toggleSidebar = () => {
        const newState = !isSidebarCollapsed;
        setIsSidebarCollapsed(newState);
        localStorage.setItem('gnoril-sidebar-collapsed', JSON.stringify(newState));
    };

    // Initialize theme from backend
    useEffect(() => {
        // Optimistically set from local storage first to prevent flash
        const savedTheme = localStorage.getItem('gnoril-theme') as 'light' | 'dark' | null;
        if (savedTheme) {
            setTheme(savedTheme);
            if (savedTheme === 'dark') document.documentElement.classList.add('dark');
            else document.documentElement.classList.remove('dark');
        }

        // Then sync with backend
        import('@/services/api').then(({ fetchSettings }) => {
            fetchSettings().then((settings: any) => {
                if (settings && settings.theme && (settings.theme === 'light' || settings.theme === 'dark')) {
                    const backendTheme = settings.theme as 'light' | 'dark';
                    if (backendTheme !== savedTheme) {
                        setTheme(backendTheme);
                        localStorage.setItem('gnoril-theme', backendTheme);
                        if (backendTheme === 'dark') document.documentElement.classList.add('dark');
                        else document.documentElement.classList.remove('dark');
                    }
                }
            }).catch(err => console.warn('Failed to fetch settings:', err));
        });
    }, []);

    // Toggle theme
    const toggleTheme = () => {
        const newTheme = theme === 'dark' ? 'light' : 'dark';
        setTheme(newTheme);
        localStorage.setItem('gnoril-theme', newTheme);

        if (newTheme === 'dark') {
            document.documentElement.classList.add('dark');
        } else {
            document.documentElement.classList.remove('dark');
        }

        // Sync with backend while preserving reader_config_json (e.g. LLM settings)
        import('@/services/api').then(({ fetchSettings, updateSettings }) => {
            fetchSettings()
                .then((existing: any) =>
                    updateSettings({
                        theme: newTheme,
                        sidebar_collapsed: existing?.sidebar_collapsed ?? false,
                        reader_config_json: existing?.reader_config_json || '',
                        current_version: existing?.version || 1,
                    })
                )
                .catch(err => console.error('Failed to update theme settings:', err));
        });
    };

    const loadProcessingJobs = useCallback(async () => {
        try {
            const data = await fetchProcessingJobs();
            setProcessingJobs(data.jobs || []);
        } catch (error) {
            console.error('Failed to load processing jobs:', error);
        }
    }, []);

    // Listen for job_progress SSE events
    useEffect(() => {
        if (activeTab !== 'processing') return;

        const streamUrl = `${API_BASE_URL}/books/jobs/stream`;
        const eventSource = new EventSource(streamUrl, { withCredentials: true });

        eventSource.addEventListener('job_progress', (event) => {
            try {
                const updatedJob = JSON.parse((event as MessageEvent).data);
                if (!updatedJob?.id) return;

                setProcessingJobs(prev =>
                    prev.map(job =>
                        job.id === updatedJob.id
                            ? { ...job, ...updatedJob }
                            : job
                    )
                );
            } catch (err) {
                console.error('[Library] Failed to parse job_progress SSE:', err);
            }
        });

        eventSource.onerror = (err) => {
            console.warn('[Library] Job progress SSE error (browser will auto-reconnect):', err);
        };

        return () => {
            eventSource.close();
        };
    }, [activeTab]);

    const loadCollections = useCallback(async () => {
        try {
            const res = await fetchCollections();
            setCollections(res.collections || []);
        } catch (err) {
            console.warn('Failed to load collections:', err);
        }
    }, []);

    useEffect(() => {
        loadBooks();
        loadCollections();
        if (activeTab === 'processing') {
            loadProcessingJobs();
        }
    }, [loadProcessingJobs, loadCollections, activeTab]);

    const loadBooks = async () => {
        try {
            const apiBooks = await fetchBooks();
            // Map API response to UI model
            const mappedBooks: UIBook[] = apiBooks.books ? apiBooks.books.map((b: any) => ({
                id: b.id,
                title: b.title,
                author: b.author,
                coverImage: b.cover_image_url,
                lastOpened: b.last_opened_at ? new Date(b.last_opened_at).getTime() : Date.now(),
                fileType: b.file_type || 'epub',
                progress: 0 // TODO: Fetch progress
            })) : [];
            setBooks(mappedBooks);
        } catch (error) {
            console.error("Failed to load books:", error);
        }
    };

    const activeCollection = collections.find(c => c.id === activeCollectionId) || null;
    const filteredBooks = books.filter(book => {
        const matchesSearch = book.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
            book.author?.toLowerCase().includes(searchQuery.toLowerCase());

        const matchesFilter =
            filter === 'all' ? true :
                filter === 'recent' ? new Date(book.lastOpened) > new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) :
                    book.fileType === filter;

        const matchesCollection = activeCollection ? activeCollection.book_ids.includes(book.id) : true;

        return matchesSearch && matchesFilter && matchesCollection;
    });

    const handleCreateCollection = async (e: React.FormEvent) => {
        e.preventDefault();
        const name = newCollectionName.trim();
        if (!name) return;
        try {
            await createCollection({ name });
            setNewCollectionName('');
            setShowNewCollectionModal(false);
            await loadCollections();
        } catch (err) {
            console.error('Failed to create collection:', err);
        }
    };

    const handleDeleteCollection = async (e: React.MouseEvent, id: string) => {
        e.stopPropagation();
        try {
            await deleteCollection(id);
            if (activeCollectionId === id) setActiveCollectionId(null);
            await loadCollections();
        } catch (err) {
            console.error('Failed to delete collection:', err);
        }
    };

    const handleToggleBookInCollection = async (collection: Collection, bookId: string) => {
        try {
            if (collection.book_ids.includes(bookId)) {
                await removeBookFromCollection(collection.id, bookId);
            } else {
                await addBooksToCollection(collection.id, [bookId]);
            }
            await loadCollections();
        } catch (err) {
            console.error('Failed to update collection membership:', err);
        }
    };

    // Get books with highlights
    const booksWithHighlights = books
        .map(book => ({
            book,
            highlights: getAnnotations(book.id).filter(a => a.type === 'highlight'),
        }))
        .filter(({ highlights }) => highlights.length > 0);

    const triggerFilePicker = async () => {
        const desktop = (window as any).gnorilDesktop;
        if (desktop?.pickBookFile) {
            const picked = await desktop.pickBookFile();
            if (!picked) return;
            setIsUploading(true);
            try {
                const isPdf = picked.filename.toLowerCase().endsWith('.pdf');
                const fileUploadRes = await uploadFromPath(picked.filePath, picked.filename);
                await createBook({
                    title: (fileUploadRes.title || picked.filename.replace(/\.(epub|pdf)$/i, '')).substring(0, 255),
                    author: (fileUploadRes.author || 'Unknown Author').substring(0, 255),
                    file_url: fileUploadRes.url,
                    file_type: isPdf ? 'pdf' : 'epub',
                    cover_image_url: fileUploadRes.cover_url || undefined,
                });
                await loadBooks();
                navigate('/processing');
            } catch (e: any) {
                console.error("Critical upload failure:", e);
            } finally {
                setIsUploading(false);
            }
            return;
        }
        fileInputRef.current?.click();
    };

    // Updated to accept File object directly
    const handleFileUpload = async (file: File) => {
        setIsUploading(true);
        const fileName = file.name;
        const isPdf = fileName.toLowerCase().endsWith('.pdf');

        const bookMeta: { author?: string, coverImage?: string, fileType: 'epub' | 'pdf' } = {
            fileType: isPdf ? 'pdf' : 'epub'
        };

        try {
            // 1. Upload the book file directly without loading into JS ArrayBuffer
            console.log("Uploading file...", fileName);
            const fileUploadRes = await uploadFile(file);
            console.log("File uploaded:", fileUploadRes);
            const fileUrl = fileUploadRes.url;

            // 2. Create Book in Backend
            console.log("Creating book entry...");
            const newBook = await createBook({
                title: (fileUploadRes.title || fileName.replace(/\.(epub|pdf)$/i, '')).substring(0, 255),
                author: (fileUploadRes.author || 'Unknown Author').substring(0, 255),
                file_url: fileUrl,
                file_type: bookMeta.fileType,
                cover_image_url: fileUploadRes.cover_url || undefined,
            });
            console.log("Book created:", newBook);

            // 3. Refresh List and go to Processing page
            await loadBooks();
            navigate('/processing');

        } catch (e: any) {
            console.error("Critical upload failure:", e);
            alert(`Failed to upload book: ${e.message || "Unknown error"}`);
        } finally {
            setIsUploading(false);
        }
    };

    const handleUrlImport = async (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = importUrl.trim();
        if (!trimmed) return;
        setShowUrlModal(false);
        setIsUploading(true);
        try {
            const res = await uploadFromUrl(trimmed);
            const isPdf = res.filename.toLowerCase().endsWith('.pdf');
            await createBook({
                title: (res.title || res.filename.replace(/\.(epub|pdf)$/i, '')).substring(0, 255),
                author: (res.author || 'Unknown Author').substring(0, 255),
                file_url: res.url,
                file_type: isPdf ? 'pdf' : 'epub',
                cover_image_url: res.cover_url || undefined,
            });
            setImportUrl('');
            await loadBooks();
            navigate('/processing');
        } catch (err: any) {
            console.error('URL import failed:', err);
            alert(`Failed to import book: ${err?.message || 'Unknown error'}`);
        } finally {
            setIsUploading(false);
        }
    };

    const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (file) {
            handleFileUpload(file);
        }
    };

    const handleDragOver = (e: React.DragEvent) => {
        e.preventDefault();
        setIsDragging(true);
    };

    const handleDragLeave = (e: React.DragEvent) => {
        e.preventDefault();
        setIsDragging(false);
    };

    const handleDrop = (e: React.DragEvent) => {
        e.preventDefault();
        setIsDragging(false);
        const file = e.dataTransfer.files?.[0];
        const isValidFile = file && (file.name.endsWith('.epub') || file.name.endsWith('.pdf'));
        if (isValidFile) {
            handleFileUpload(file);
        }
    };

    const handleOpenBook = (bookId: string) => {
        navigate(`/book/${bookId}`);
    };

    const handleDeleteBook = async (e: React.MouseEvent, id: string) => {
        e.stopPropagation();
        if (confirm("Are you sure you want to delete this book?")) {
            try {
                await deleteBook(id);
                loadBooks();
            } catch (error) {
                console.error("Failed to delete book:", error);
                alert("Failed to delete book");
            }
        }
    };

    return (
        <div
            className="flex h-screen bg-background text-foreground overflow-hidden"
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
        >
            {/* Upload Loading Overlay */}
            {isUploading && (
                <div className="absolute inset-0 z-50 bg-background/80 backdrop-blur-sm flex items-center justify-center">
                    <div className="flex flex-col items-center gap-4">
                        <div className="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin"></div>
                        <p className="text-lg font-medium text-foreground">Uploading book...</p>
                    </div>
                </div>
            )}
            {/* Left Sidebar */}
            <aside
                className={`${isSidebarCollapsed ? 'w-14' : 'w-[clamp(140px,14vw,220px)]'} border-r border-border bg-background flex flex-col shrink-0 transition-all duration-300 ease-in-out relative`}
            >
                {/* Logo Area */}
                <div className={`h-14 flex items-center justify-center ${isSidebarCollapsed ? 'px-0' : 'px-4 gap-2.5'}`}>
                    <img
                        src="./gnoril.png"
                        alt="Gnoril Logo"
                        className="h-7 w-auto cursor-pointer dark:invert"
                        onClick={toggleSidebar}
                    />
                    {!isSidebarCollapsed && (
                        <h1 className="text-base font-bold tracking-tight">gnoril</h1>
                    )}
                </div>

                {/* Sidebar Toggle Button (Floating) */}
                <button
                    onClick={toggleSidebar}
                    className="absolute -right-2 top-16 bg-background border border-border p-0.5 rounded-full shadow-sm hover:bg-muted transition-colors z-10"
                    title={isSidebarCollapsed ? "Expand Sidebar" : "Collapse Sidebar"}
                >
                    {isSidebarCollapsed ? <FiChevronRight className="w-2.5 h-2.5" /> : <FiChevronLeft className="w-2.5 h-2.5" />}
                </button>

                {/* Navigation Links */}
                <nav className="flex-1 py-3 px-2 space-y-1 overflow-y-auto">
                    <SidebarButton
                        active={false}
                        onClick={() => navigate('/chat')}
                        icon={<FiMessageCircle className="w-4 h-4" />}
                        collapsed={isSidebarCollapsed}
                    >
                        Chat
                    </SidebarButton>
                    <SidebarButton
                        active={activeTab === 'library'}
                        onClick={() => navigate('/dashboard')}
                        icon={<FiBook className="w-4 h-4" />}
                        collapsed={isSidebarCollapsed}
                    >
                        Library
                    </SidebarButton>
                    <SidebarButton
                        active={activeTab === 'highlights'}
                        onClick={() => navigate('/highlights')}
                        icon={<Highlighter className="w-4 h-4" />}
                        collapsed={isSidebarCollapsed}
                    >
                        Highlights
                    </SidebarButton>
                    <SidebarButton
                        active={activeTab === 'bookmarks'}
                        onClick={() => navigate('/bookmarks')}
                        icon={<FiBookmark className="w-4 h-4" />}
                        collapsed={isSidebarCollapsed}
                    >
                        Bookmarks
                    </SidebarButton>
                    <SidebarButton
                        active={activeTab === 'processing'}
                        onClick={() => navigate('/processing')}
                        icon={<FiCpu className="w-4 h-4" />}
                        collapsed={isSidebarCollapsed}
                    >
                        Processing
                    </SidebarButton>
                </nav>

                {/* Bottom Actions */}
                <div className="p-2 space-y-1">
                    <button
                        onClick={triggerFilePicker}
                        className={`w-full flex items-center gap-2 px-2 py-1.5 bg-primary/10 text-primary hover:bg-primary/20 rounded-md transition-colors text-xs font-medium ${isSidebarCollapsed ? 'justify-center px-0' : ''}`}
                        title="Upload Book"
                    >
                        <FiUpload className="w-3.5 h-3.5" />
                        {!isSidebarCollapsed && <span className="flex-1 text-left">Upload</span>}
                    </button>
                    <button
                        onClick={() => navigate('/settings')}
                        className={`w-full flex items-center gap-2 px-2 py-1.5 text-muted-foreground hover:bg-muted/50 hover:text-foreground rounded-md transition-colors text-xs font-medium ${isSidebarCollapsed ? 'justify-center px-0' : ''}`}
                        title="Settings"
                    >
                        <FiSettings className="w-3.5 h-3.5" />
                        {!isSidebarCollapsed && <span className="flex-1 text-left">Settings</span>}
                    </button>
                </div>
            </aside>

            {/* Main Content Area */}
            <main className="flex-1 flex flex-col overflow-hidden relative bg-background/50">
                {/* Top Header */}
                <header className="h-16 flex items-center justify-between px-6 shrink-0 bg-background/80 backdrop-blur-sm">
                    {/* Spacer to balance the flex layout */}
                    <div className="w-[200px]" />

                    {/* Search */}
                    <div className="flex-1 max-w-xl relative mx-4">
                        <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                        <input
                            ref={searchInputRef}
                            type="text"
                            placeholder="Search your library... (/)"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="w-full pl-9 pr-8 py-2 bg-muted/20 border border-border rounded-md text-sm text-foreground placeholder-muted-foreground focus:outline-none focus:border-primary/50 focus:bg-background transition-colors"
                        />
                        {searchQuery && (
                            <button
                                onClick={() => setSearchQuery('')}
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-1"
                            >
                                <FiX className="w-3 h-3" />
                            </button>
                        )}
                    </div>

                    {/* View Controls (only for library) */}
                    {/* View Controls (only for library) */}
                    <div className="min-w-[200px] flex-none flex justify-end items-center gap-2">
                        {activeTab === 'library' && (
                            <div className="flex items-center gap-3">
                                <div className="flex gap-1">
                                    <button
                                        onClick={() => setViewMode('grid')}
                                        className={`p-2 rounded-md transition-colors ${viewMode === 'grid' ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted/30'}`}
                                    >
                                        <FiGrid className="w-4 h-4" />
                                    </button>
                                    <button
                                        onClick={() => setViewMode('list')}
                                        className={`p-2 rounded-md transition-colors ${viewMode === 'list' ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted/30'}`}
                                    >
                                        <FiList className="w-4 h-4" />
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                </header>

                {/* Scrollable Content */}
                <div className="flex-1 overflow-y-auto p-6 scrollbar-thin scrollbar-thumb-border scrollbar-track-transparent">
                    {activeTab === 'library' && (
                        <>
                            <ReadingHeatmap />

                            {books.length > 0 && (
                                <ContinueReadingCard
                                    book={
                                        [...books].sort(
                                            (a, b) => (b.lastOpened || 0) - (a.lastOpened || 0)
                                        )[0]
                                    }
                                    onOpen={handleOpenBook}
                                />
                            )}

                            {/* Collections Filter Bar */}
                            {books.length > 0 && (
                                <div className="mb-4 flex flex-wrap items-center gap-1.5">
                                    <button
                                        onClick={() => setActiveCollectionId(null)}
                                        className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${activeCollectionId === null
                                            ? 'bg-primary text-primary-foreground border-primary'
                                            : 'bg-background border-border text-muted-foreground hover:text-foreground hover:bg-muted/30'
                                            }`}
                                    >
                                        All Books ({books.length})
                                    </button>
                                    {collections.map((col) => (
                                        <div
                                            key={col.id}
                                            onClick={() => setActiveCollectionId(col.id === activeCollectionId ? null : col.id)}
                                            className={`group inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border cursor-pointer transition-colors ${activeCollectionId === col.id
                                                ? 'bg-primary text-primary-foreground border-primary'
                                                : 'bg-background border-border text-muted-foreground hover:text-foreground hover:bg-muted/30'
                                                }`}
                                        >
                                            <FiFolder className="w-3 h-3 shrink-0" />
                                            <span>{col.name}</span>
                                            <span className="opacity-70">({col.book_count})</span>
                                            <button
                                                type="button"
                                                onClick={(e) => handleDeleteCollection(e, col.id)}
                                                className="ml-0.5 opacity-0 group-hover:opacity-80 hover:!opacity-100 transition-opacity"
                                                title={`Delete "${col.name}"`}
                                            >
                                                <FiX className="w-3 h-3" />
                                            </button>
                                        </div>
                                    ))}
                                    <button
                                        type="button"
                                        onClick={() => setShowNewCollectionModal(true)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border border-dashed border-border text-muted-foreground hover:text-foreground hover:border-foreground/40 transition-colors"
                                    >
                                        <FiPlus className="w-3 h-3" />
                                        New Collection
                                    </button>
                                </div>
                            )}

                            {(books.length === 0 || isDragging) && (
                                <div
                                    onClick={triggerFilePicker}
                                    className={`mb-8 border-2 border-dashed rounded-xl p-12 text-center transition-all cursor-pointer ${isDragging
                                        ? 'border-primary bg-primary/5 scale-[1.01]'
                                        : 'border-border hover:border-foreground/30 hover:bg-muted/10'
                                        }`}
                                >
                                    <div className="w-16 h-16 bg-muted/30 rounded-full flex items-center justify-center mx-auto mb-4 text-muted-foreground">
                                        <FiUpload className="w-8 h-8" />
                                    </div>
                                    <p className="text-lg font-medium mb-1">
                                        {isDragging ? 'Drop books here' : 'Add books to your library'}
                                    </p>
                                    <p className="text-sm text-muted-foreground">
                                        Support for EPUB and PDF formats
                                    </p>
                                </div>
                            )}

                            {filteredBooks.length > 0 ? (
                                <div className={
                                    viewMode === 'grid'
                                        ? 'grid grid-cols-4 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 xl:grid-cols-10 gap-3'
                                        : 'flex flex-col gap-3'
                                }>
                                    {filteredBooks.map((book) => (
                                        viewMode === 'grid' ? (
                                            <BookCardGrid
                                                key={book.id}
                                                book={book}
                                                onOpen={handleOpenBook}
                                                onDelete={handleDeleteBook}
                                                onManageCollections={(e, b) => {
                                                    e.stopPropagation();
                                                    setCollectionTargetBook(b);
                                                }}
                                            />
                                        ) : (
                                            <BookCardList
                                                key={book.id}
                                                book={book}
                                                onOpen={handleOpenBook}
                                                onDelete={handleDeleteBook}
                                            />
                                        )
                                    ))}
                                </div>
                            ) : books.length > 0 && (
                                <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
                                    <FiSearch className="w-12 h-12 mb-4 opacity-20" />
                                    <p className="text-lg font-medium">No books found</p>
                                    <p className="text-sm">Try adjusting your search terms</p>
                                </div>
                            )}
                        </>
                    )}

                    {activeTab === 'bookmarks' && (
                        <div className="space-y-4">
                            {allBookmarks.length === 0 ? (
                                <div className="flex flex-col items-center justify-center py-20 text-muted-foreground space-y-2">
                                    <FiBookmark className="w-8 h-8 opacity-40" />
                                    <p className="text-sm">No bookmarks yet.</p>
                                    <p className="text-xs opacity-70">Open a book and click the bookmark icon in the header to save pages.</p>
                                </div>
                            ) : (
                                Object.entries(
                                    allBookmarks.reduce<Record<string, BookmarkItem[]>>((acc, bm) => {
                                        if (!acc[bm.book_id]) acc[bm.book_id] = [];
                                        acc[bm.book_id].push(bm);
                                        return acc;
                                    }, {})
                                ).map(([bId, items]) => {
                                    const book = books.find((b) => b.id === bId);
                                    return (
                                        <div key={bId} className="rounded-xl border border-border bg-muted/10 overflow-hidden">
                                            <button
                                                type="button"
                                                onClick={() => handleOpenBook(bId)}
                                                className="w-full flex items-center gap-3 px-4 py-3 border-b border-border/60 hover:bg-muted/20 transition-colors text-left"
                                            >
                                                <div className="w-8 h-11 rounded bg-muted overflow-hidden shrink-0 border border-border">
                                                    {book?.coverImage && (
                                                        <img src={book.coverImage} alt={book.title} className="w-full h-full object-cover" />
                                                    )}
                                                </div>
                                                <div className="min-w-0 flex-1">
                                                    <div className="text-sm font-semibold text-foreground truncate">
                                                        {book?.title || 'Untitled Book'}
                                                    </div>
                                                    <div className="text-xs text-muted-foreground">
                                                        {items.length} {items.length === 1 ? 'bookmark' : 'bookmarks'}
                                                    </div>
                                                </div>
                                            </button>
                                            <div className="divide-y divide-border/50">
                                                {items.map((bm) => (
                                                    <div
                                                        key={bm.id}
                                                        className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/30 transition-colors group"
                                                    >
                                                        <button
                                                            type="button"
                                                            onClick={() => navigate(`/book/${bId}`, { state: { jumpToCfi: bm.cfi } })}
                                                            className="flex-1 min-w-0 text-left space-y-0.5"
                                                        >
                                                            <div className="flex items-center justify-between gap-2">
                                                                <span className="text-xs font-medium text-foreground truncate">
                                                                    {bm.label || bm.chapter_title || 'Bookmark'}
                                                                </span>
                                                                <span className="shrink-0 text-[10px] font-mono text-muted-foreground">
                                                                    {Math.round(bm.progress_percent || 0)}%
                                                                </span>
                                                            </div>
                                                            {bm.label && bm.chapter_title && (
                                                                <div className="text-[11px] text-muted-foreground truncate">
                                                                    {bm.chapter_title}
                                                                </div>
                                                            )}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDeleteBookmarkFromLibrary(bm.id)}
                                                            className="shrink-0 p-1.5 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 opacity-0 group-hover:opacity-100 transition-all"
                                                            title="Delete bookmark"
                                                        >
                                                            <FiTrash2 className="w-3.5 h-3.5" />
                                                        </button>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    )}

                    {activeTab === 'highlights' && (
                        <HighlightsView booksWithHighlights={booksWithHighlights} onOpenBook={handleOpenBook} />
                    )}

                    {activeTab === 'processing' && (
                        <ProcessingJobsView jobs={processingJobs} onRefresh={loadProcessingJobs} />
                    )}
                </div>

                {/* Drag Overlay */}
                {isDragging && (
                    <div className="absolute inset-0 bg-background/80 backdrop-blur-sm z-50 flex items-center justify-center pointer-events-none">
                        <div className="bg-background border border-border p-8 rounded-xl shadow-2xl text-center">
                            <FiUpload className="w-12 h-12 mx-auto mb-4 text-primary" />
                            <h3 className="text-2xl font-bold mb-2">Drop to Upload</h3>
                            <p className="text-muted-foreground">Release to add your books</p>
                        </div>
                    </div>
                )}
            </main>

            <input
                ref={fileInputRef}
                type="file"
                accept=".epub,.pdf"
                onChange={handleFileChange}
                className="hidden"
            />

            {/* New Collection Modal */}
            {showNewCollectionModal && (
                <div className="fixed inset-0 bg-background/80 backdrop-blur-sm z-[100] flex items-center justify-center p-4" onClick={() => setShowNewCollectionModal(false)}>
                    <div className="bg-background border border-border rounded-xl p-6 max-w-sm w-full shadow-2xl" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-between mb-4">
                            <h2 className="text-base font-semibold flex items-center gap-2">
                                <FiFolder className="w-4 h-4" />
                                New Collection
                            </h2>
                            <button onClick={() => setShowNewCollectionModal(false)} className="p-1.5 hover:bg-muted rounded-lg">
                                <FiX className="w-4 h-4" />
                            </button>
                        </div>
                        <form onSubmit={handleCreateCollection} className="space-y-4">
                            <input
                                type="text"
                                required
                                autoFocus
                                placeholder="e.g. AI Research, Philosophy..."
                                value={newCollectionName}
                                onChange={(e) => setNewCollectionName(e.target.value)}
                                className="w-full px-3 py-2 text-sm bg-muted/30 border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/50"
                            />
                            <div className="flex justify-end gap-2">
                                <button type="button" onClick={() => setShowNewCollectionModal(false)} className="px-3 py-1.5 text-xs rounded-md border border-border hover:bg-muted/40">
                                    Cancel
                                </button>
                                <button type="submit" className="px-3 py-1.5 text-xs font-medium rounded-md bg-primary text-primary-foreground hover:opacity-90">
                                    Create
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Add Book to Collections Modal */}
            {collectionTargetBook && (
                <div className="fixed inset-0 bg-background/80 backdrop-blur-sm z-[100] flex items-center justify-center p-4" onClick={() => setCollectionTargetBook(null)}>
                    <div className="bg-background border border-border rounded-xl p-5 max-w-sm w-full shadow-2xl" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-between mb-3">
                            <h2 className="text-sm font-semibold truncate pr-2">
                                Collections for “{collectionTargetBook.title}”
                            </h2>
                            <button onClick={() => setCollectionTargetBook(null)} className="p-1.5 hover:bg-muted rounded-lg">
                                <FiX className="w-4 h-4" />
                            </button>
                        </div>
                        {collections.length === 0 ? (
                            <p className="text-xs text-muted-foreground py-3">
                                No collections yet. Create one using the <strong>+ New Collection</strong> button above your books.
                            </p>
                        ) : (
                            <div className="space-y-1.5 max-h-60 overflow-y-auto">
                                {collections.map((col) => {
                                    const checked = col.book_ids.includes(collectionTargetBook.id);
                                    return (
                                        <label
                                            key={col.id}
                                            className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-muted/40 cursor-pointer text-sm"
                                        >
                                            <input
                                                type="checkbox"
                                                checked={checked}
                                                onChange={() => handleToggleBookInCollection(col, collectionTargetBook.id)}
                                                className="accent-primary"
                                            />
                                            <FiFolder className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                                            <span className="truncate flex-1">{col.name}</span>
                                        </label>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* Import from URL Dialog */}
            {showUrlModal && (
                <div className="fixed inset-0 bg-background/80 backdrop-blur-sm z-[100] flex items-center justify-center p-4 fade-in" onClick={() => setShowUrlModal(false)}>
                    <div
                        className="bg-background border border-border rounded-xl p-6 max-w-md w-full shadow-2xl scale-in"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between mb-4">
                            <h2 className="text-lg font-semibold flex items-center gap-2">
                                <FiLink className="w-5 h-5" />
                                Import Book from URL
                            </h2>
                            <button
                                onClick={() => setShowUrlModal(false)}
                                className="p-2 hover:bg-muted rounded-lg transition-colors"
                            >
                                <FiX className="w-4 h-4" />
                            </button>
                        </div>
                        <form onSubmit={handleUrlImport} className="space-y-4">
                            <div>
                                <label className="block text-xs font-medium text-muted-foreground mb-1.5">
                                    Direct PDF or EPUB URL
                                </label>
                                <input
                                    type="url"
                                    required
                                    autoFocus
                                    placeholder="https://example.com/book.epub"
                                    value={importUrl}
                                    onChange={(e) => setImportUrl(e.target.value)}
                                    className="w-full px-3 py-2 text-sm bg-background border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/30"
                                />
                            </div>
                            <div className="flex justify-end gap-2">
                                <button
                                    type="button"
                                    onClick={() => setShowUrlModal(false)}
                                    className="px-4 py-2 text-sm rounded-lg border border-border hover:bg-muted transition-colors"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    className="px-4 py-2 text-sm font-medium rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
                                >
                                    Import
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

        </div >
    );
}

// Sidebar Button Component
function SidebarButton({
    active,
    onClick,
    icon,
    children,
    collapsed
}: {
    active: boolean;
    onClick: () => void;
    icon: React.ReactNode;
    children: React.ReactNode;
    collapsed?: boolean;
}) {
    return (
        <button
            onClick={onClick}
            title={collapsed ? children as string : undefined}
            className={`w-full flex items-center gap-3 px-3 py-2 text-sm font-medium rounded-md transition-colors ${active
                ? 'bg-primary/10 text-primary'
                : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'
                } ${collapsed ? 'justify-center px-2' : ''}`}
        >
            {icon}
            {!collapsed && children}
        </button>
    );
}

// Filter Button Component
function FilterButton({
    active,
    onClick,
    children
}: {
    active: boolean;
    onClick: () => void;
    children: React.ReactNode;
}) {
    return (
        <button
            onClick={onClick}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${active
                ? 'bg-primary text-primary-foreground shadow-sm'
                : 'text-muted-foreground hover:bg-background/80 hover:text-foreground'
                }`}
        >
            {children}
        </button>
    );
}

// Grid Book Card Component
function BookCardGrid({
    book,
    onOpen,
    onDelete,
    onManageCollections
}: {
    book: UIBook;
    onOpen: (id: string) => void;
    onDelete: (e: React.MouseEvent, id: string) => void;
    onManageCollections?: (e: React.MouseEvent, book: UIBook) => void;
}) {
    return (
        <div
            onClick={() => onOpen(book.id)}
            className="group relative cursor-pointer"
        >
            <div className="border border-border rounded-lg overflow-hidden hover:border-border/80 hover:bg-muted/10 transition-colors bg-background">
                {/* Cover Image */}
                <div className={`bg-muted border-b border-border relative ${!book.coverImage ? 'aspect-[2/3]' : ''}`}>
                    {onManageCollections && (
                        <button
                            type="button"
                            onClick={(e) => onManageCollections(e, book)}
                            className="absolute top-1.5 right-1.5 z-10 p-1 rounded-md bg-background/85 backdrop-blur border border-border text-muted-foreground hover:text-foreground opacity-0 group-hover:opacity-100 transition-opacity"
                            title="Add to collection"
                        >
                            <FiFolder className="w-3 h-3" />
                        </button>
                    )}
                    {book.coverImage ? (
                        <img
                            src={book.coverImage}
                            alt={book.title}
                            className="w-full h-auto block"
                        />
                    ) : (
                        <div className="w-full h-full flex items-center justify-center">
                            <FiBook className="w-8 h-8 text-muted-foreground/50" />
                        </div>
                    )}
                </div>

                {/* Progress Bar */}
                {book.progress !== undefined && book.progress > 0 && (
                    <div className="h-0.5 w-full bg-muted">
                        <div
                            className="h-full transition-all duration-300"
                            style={{
                                width: `${book.progress}%`,
                                backgroundColor: `hsl(${Math.round(book.progress * 1.2)}, 80%, 50%)`
                            }}
                        />
                    </div>
                )}

                {/* Book Info */}
                <div className="p-3">
                    <h3 className="text-sm font-medium truncate mb-1 text-foreground">
                        {book.title}
                    </h3>
                    {book.author && (
                        <p className="text-xs text-muted-foreground truncate">{book.author}</p>
                    )}
                </div>

                {/* Delete Button */}
                <button
                    onClick={(e) => onDelete(e, book.id)}
                    className="absolute top-2 right-2 p-1.5 bg-background/90 backdrop-blur-sm rounded-md opacity-0 group-hover:opacity-100
                             transition-all hover:bg-destructive hover:text-destructive-foreground border border-border"
                >
                    <FiTrash2 className="w-3 h-3" />
                </button>
            </div>
        </div>
    );
}

// List Book Card Component
function BookCardList({
    book,
    onOpen,
    onDelete
}: {
    book: UIBook;
    onOpen: (id: string) => void;
    onDelete: (e: React.MouseEvent, id: string) => void;
}) {
    return (
        <div
            onClick={() => onOpen(book.id)}
            className="group cursor-pointer border border-border rounded-lg hover:border-border/80 hover:bg-muted/10 transition-colors"
        >
            <div className="flex items-center gap-3 p-2">
                {/* Cover */}
                <div className="w-10 h-14 rounded-xl bg-muted flex-shrink-0 overflow-hidden border border-border">
                    {book.coverImage ? (
                        <img
                            src={book.coverImage}
                            alt={book.title}
                            className="w-full h-full object-contain"
                        />
                    ) : (
                        <div className="w-full h-full flex items-center justify-center">
                            <FiBook className="w-5 h-5 text-muted-foreground" />
                        </div>
                    )}
                </div>

                {/* Info */}
                <div className="flex-1 min-w-0">
                    <h3 className="text-sm font-medium truncate text-foreground">
                        {book.title}
                    </h3>
                    {book.author && (
                        <p className="text-xs text-muted-foreground truncate">{book.author}</p>
                    )}
                    <div className="flex items-center gap-2 text-xs text-muted-foreground/70">
                        {book.progress !== undefined && book.progress > 0 && (
                            <>
                                <span className="font-bold" style={{ color: `hsl(${Math.round(book.progress * 1.2)}, 80%, 50%)` }}>
                                    {Math.round(book.progress)}%
                                </span>
                                <span>•</span>
                            </>
                        )}
                        <span>{new Date(book.lastOpened).toLocaleDateString()}</span>
                    </div>
                </div>

                {/* Delete Button */}
                <button
                    onClick={(e) => onDelete(e, book.id)}
                    className="p-1.5 opacity-0 group-hover:opacity-100 transition-opacity hover:bg-destructive hover:text-destructive-foreground rounded"
                >
                    <FiTrash2 className="w-4 h-4" />
                </button>
            </div>
        </div>
    );
}

// Highlights View Component
function HighlightsView({
    booksWithHighlights,
    onOpenBook,
}: {
    booksWithHighlights: Array<{ book: UIBook; highlights: Annotation[] }>;
    onOpenBook: (id: string) => void;
}) {
    const navigate = useNavigate();
    const [preview, setPreview] = useState<{ book: UIBook; highlight: Annotation } | null>(null);
    if (booksWithHighlights.length === 0) {
        return (
            <div className="text-center py-12">
                <FiBookmark className="w-8 h-8 mx-auto mb-2 text-gray-600" />
                <p className="text-sm text-gray-500">No highlights yet</p>
            </div>
        );
    }

    return (
        <div className="space-y-6">
            {booksWithHighlights.map(({ book, highlights }) => (
                <div key={book.id} className="border border-border rounded-lg p-3">
                    <div
                        className="flex items-center gap-3 mb-3 cursor-pointer hover:opacity-70"
                        onClick={() => onOpenBook(book.id)}
                    >
                        <div className="w-8 h-12 rounded bg-muted flex-shrink-0 overflow-hidden border border-border">
                            {book.coverImage ? (
                                <img src={book.coverImage} alt={book.title} className="w-full h-full object-cover" />
                            ) : (
                                <div className="w-full h-full flex items-center justify-center">
                                    <FiBook className="w-4 h-4 text-muted-foreground" />
                                </div>
                            )}
                        </div>
                        <div className="flex-1 min-w-0">
                            <h3 className="text-sm font-medium truncate text-foreground">{book.title}</h3>
                            {book.author && <p className="text-xs text-muted-foreground truncate">{book.author}</p>}
                            <p className="text-xs text-muted-foreground/70">{highlights.length} {highlights.length === 1 ? 'highlight' : 'highlights'}</p>
                        </div>
                    </div>

                    <div className="space-y-2 pl-11">
                        {highlights.map((highlight) => (
                            <div
                                key={highlight.cfiRange}
                                className="border border-border rounded p-2 cursor-pointer hover:border-border/80 hover:bg-muted/10 transition-colors"
                                onClick={() => setPreview({ book, highlight })}
                            >
                                {highlight.text && (
                                    <p className="text-xs text-foreground mb-1">"{highlight.text}"</p>
                                )}
                                {highlight.note && (
                                    <p className="text-xs text-muted-foreground italic">{highlight.note}</p>
                                )}
                                {highlight.chapter && (
                                    <p className="text-xs text-muted-foreground/60 mt-1">{highlight.chapter}</p>
                                )}
                            </div>
                        ))}
                    </div>
                </div>
            ))}

            {preview && (
                <div
                    className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
                    onClick={() => setPreview(null)}
                >
                    <div
                        className="w-full max-w-lg rounded-2xl border border-border bg-background shadow-2xl overflow-hidden"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-border">
                            <div className="min-w-0">
                                <div className="text-sm font-semibold text-foreground truncate">{preview.book.title}</div>
                                {preview.highlight.chapter && (
                                    <div className="text-xs text-muted-foreground truncate">{preview.highlight.chapter}</div>
                                )}
                            </div>
                            <button
                                type="button"
                                onClick={() => setPreview(null)}
                                className="p-1 rounded text-muted-foreground hover:text-foreground"
                            >
                                <FiX className="w-4 h-4" />
                            </button>
                        </div>
                        <div className="p-5 space-y-4">
                            {preview.highlight.text && (
                                <blockquote className="text-sm text-foreground/90 leading-relaxed italic border-l-2 border-primary/50 pl-4">
                                    “{preview.highlight.text}”
                                </blockquote>
                            )}
                            {preview.highlight.note && (
                                <div className="rounded-lg bg-muted/30 border border-border/60 p-3 text-xs text-foreground/80">
                                    {preview.highlight.note}
                                </div>
                            )}
                            <div className="flex justify-end gap-2 pt-1">
                                <button
                                    type="button"
                                    onClick={() => setPreview(null)}
                                    className="px-3 py-1.5 rounded-lg border border-border text-xs text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors"
                                >
                                    Close
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        const targetBookId = preview.book.id;
                                        const targetCfi = preview.highlight.cfiRange;
                                        setPreview(null);
                                        navigate(`/book/${targetBookId}`, { state: { jumpToCfi: targetCfi } });
                                    }}
                                    className="px-3.5 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-medium hover:opacity-90 transition-opacity"
                                >
                                    Open in Book
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

// Processing Jobs View Component
function ProcessingJobsView({
    jobs,
    onRefresh,
}: {
    jobs: ProcessingJob[];
    onRefresh: () => void;
}) {
    // getStatusBadge removed as status column is gone

    if (jobs.length === 0) {
        return (
            <div className="text-center py-12">
                <FiCpu className="w-8 h-8 mx-auto mb-2 text-gray-600" />
                <p className="text-sm text-gray-500">No processing jobs yet</p>
                <p className="text-xs text-gray-400 mt-1">Upload a book to start processing</p>
            </div>
        );
    }

    return (
        <div className="space-y-4">
            <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold">Processing Jobs</h2>
                <button
                    onClick={onRefresh}
                    className="px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted rounded-md transition-colors"
                >
                    Refresh
                </button>
            </div>

            <div className="overflow-hidden">
                <table className="w-full">
                    <thead>
                        <tr className="border-b border-border/50">
                            <th className="text-left text-[10px] uppercase tracking-wider font-semibold text-muted-foreground/60 px-4 py-3 w-[55%]">Book</th>
                            <th className="text-left text-[10px] uppercase tracking-wider font-semibold text-muted-foreground/60 px-4 py-3 w-[45%]">Status</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-border/30">
                        {jobs.map((job) => (
                            <tr key={job.id} className="group hover:bg-muted/5 transition-colors">
                                <td className="px-4 py-4 align-top">
                                    <div className="flex items-start gap-4">
                                        <div className="w-8 h-10 rounded bg-muted/30 flex-shrink-0 flex items-center justify-center group-hover:bg-muted/50 transition-colors">
                                            <FiBook className="w-4 h-4 text-muted-foreground/70" />
                                        </div>
                                        <div className="min-w-0 pt-0.5">
                                            <p className="text-sm font-medium truncate max-w-[300px] text-foreground/90">{job.title}</p>
                                            <p className="text-xs text-muted-foreground/70 truncate">{job.author || 'Unknown Author'}</p>
                                        </div>
                                    </div>
                                </td>
                                <td className="px-4 py-4 align-middle">
                                    {job.status === 'processing' && job.progress_percent !== undefined ? (
                                        <div className="space-y-1.5 max-w-sm">
                                            <div className="flex items-center justify-between text-[10px] tracking-tight">
                                                <span className="text-muted-foreground capitalize">
                                                    {(job.current_stage || '').replace(/_/g, ' ') || 'Processing...'}
                                                </span>
                                                <span className="font-medium">{job.progress_percent}%</span>
                                            </div>
                                            <div className="h-1 w-full bg-muted/30 rounded-full overflow-hidden">
                                                <div
                                                    className="h-full rounded-full bg-black transition-all duration-500 ease-out"
                                                    style={{ width: `${job.progress_percent}%` }}
                                                />
                                            </div>
                                        </div>
                                    ) : job.status === 'completed' ? (
                                        <div className="flex items-center gap-2">
                                            <div className="w-1.5 h-1.5 rounded-full bg-green-500" />
                                            <span className="text-xs text-muted-foreground">Completed</span>
                                        </div>
                                    ) : job.status === 'failed' ? (
                                        <div className="flex flex-col gap-1">
                                            <div className="flex items-center gap-2">
                                                <div className="w-1.5 h-1.5 rounded-full bg-red-500" />
                                                <span className="text-xs text-muted-foreground">Failed</span>
                                            </div>
                                            {job.error_message && (
                                                <span className="text-[10px] text-red-500/70 truncate max-w-[200px]" title={job.error_message}>
                                                    {job.error_message}
                                                </span>
                                            )}
                                        </div>
                                    ) : (
                                        <span className="text-xs text-muted-foreground/50">Pending...</span>
                                    )}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
