import { fetchWithAuth } from '@/stores/kratosAuthStore';

// Re-export fetchWithAuth for convenience
export { fetchWithAuth };

// ============================================================================
// Books
// ============================================================================

export interface UploadResponse {
    url: string;
    filename: string;
    title?: string;
    author?: string;
    cover_url?: string;
}

/**
 * Upload a file to the server
 */
export async function uploadFromPath(filePath: string, filename: string): Promise<UploadResponse> {
    const response = await fetchWithAuth('/upload/from-path', {
        method: 'POST',
        body: JSON.stringify({ filePath, filename }),
    });
    if (!response.ok) {
        const errText = await response.text().catch(() => '');
        throw new Error(errText || 'Failed to upload file');
    }
    return response.json();
}

export async function uploadFile(file: File): Promise<UploadResponse> {
    // Fast-path in Electron desktop: copy directly from disk path without FormData streaming
    const desktop = (window as any).gnorilDesktop;
    if (desktop?.getFilePath) {
        const filePath = desktop.getFilePath(file);
        if (filePath) {
            return uploadFromPath(filePath, file.name);
        }
    }

    const formData = new FormData();
    formData.append('file', file);

    // fetchWithAuth now handles FormData correctly by removing Content-Type
    const response = await fetchWithAuth('/upload', {
        method: 'POST',
        body: formData,
    });

    if (!response.ok) {
        throw new Error('Failed to upload file');
    }
    return response.json();
}

/**
 * Import a book file from an HTTP/HTTPS URL via the backend
 */
export async function uploadFromUrl(url: string): Promise<UploadResponse> {
    const response = await fetchWithAuth('/upload/from-url', {
        method: 'POST',
        body: JSON.stringify({ url }),
    });

    if (!response.ok) {
        let errorMessage = 'Failed to import from URL';
        try {
            const errorData = await response.json();
            if (errorData.error) errorMessage = errorData.error;
        } catch {
            errorMessage += ` (${response.status})`;
        }
        throw new Error(errorMessage);
    }
    return response.json();
}

/**
 * Create a new book metadata entry
 */
export async function createBook(book: {
    title: string;
    author?: string;
    file_url: string;
    file_type: string;
    cover_image_url?: string;
}) {
    const response = await fetchWithAuth('/books', {
        method: 'POST',
        body: JSON.stringify(book)
    });
    if (!response.ok) {
        let errorMessage = 'Failed to create book';
        try {
            const errorData = await response.json();
            if (errorData.error) {
                errorMessage = errorData.error;
            }
        } catch (e) {
            errorMessage += ` (${response.status} ${response.statusText})`;
        }
        throw new Error(errorMessage);
    }
    return response.json();
}

export async function fetchBooks() {
    const response = await fetchWithAuth('/books');
    if (!response.ok) {
        throw new Error(`Failed to fetch books: ${response.statusText}`);
    }
    return response.json();
}

export async function fetchBook(bookId: string) {
    const response = await fetchWithAuth(`/books/${bookId}`);
    if (!response.ok) {
        throw new Error(`Failed to fetch book: ${response.statusText}`);
    }
    return response.json();
}

export async function markBookOpened(bookId: string): Promise<void> {
    const response = await fetchWithAuth(`/books/${encodeURIComponent(bookId)}/open`, {
        method: 'POST',
    });
    if (!response.ok) {
        throw new Error('Failed to mark book as opened');
    }
}

export async function updateReadingProgress(bookId: string, progress: {
    current_cfi: string;
    progress_percent: number;
    scale: number;
}) {
    const response = await fetchWithAuth(`/books/${bookId}/progress`, {
        method: 'PUT',
        body: JSON.stringify(progress)
    });
    if (!response.ok) {
        throw new Error('Failed to update reading progress');
    }
    return response.json();
}

export async function fetchReadingProgress(bookId: string) {
    const response = await fetchWithAuth(`/books/${bookId}/progress`);
    if (!response.ok) {
        throw new Error('Failed to fetch reading progress');
    }
    // Handle 204 No Content or empty JSON which backend might send
    if (response.status === 204) return null;

    try {
        const data = await response.json();
        // If backend sends { "progress": null } or empty object
        if (!data || Object.keys(data).length === 0) return null;
        return data;
    } catch (e) {
        // If parsing fails (e.g. empty body), assume no progress
        return null;
    }
}

export async function deleteBook(id: string) {
    const response = await fetchWithAuth(`/books/${id}`, {
        method: 'DELETE'
    });
    if (!response.ok) {
        throw new Error('Failed to delete book');
    }
    // Returns 204 No Content
    return true;
}

// ============================================================================
// Processing Jobs
// ============================================================================

export interface ProcessingJob {
    id: string;
    user_id: string;
    file_url: string;
    file_type: string;
    title: string;
    author: string;
    status: 'pending' | 'processing' | 'completed' | 'failed';
    book_id?: string;
    error_message?: string;
    tokens_used?: number;
    // Progress tracking fields
    current_stage?: string;      // e.g., 'downloading', 'extracting', 'chunking'
    progress_percent?: number;   // 0-100
    progress_message?: string;   // Human-readable message
    created_at: { seconds: number; nanos: number };
    updated_at: { seconds: number; nanos: number };
}

export async function fetchProcessingJobs(): Promise<{ jobs: ProcessingJob[] }> {
    const response = await fetchWithAuth('/books/jobs');
    if (!response.ok) {
        throw new Error('Failed to fetch processing jobs');
    }
    return response.json();
}

// ============================================================================
// Annotations
// ============================================================================

export async function fetchAnnotations(bookId: string) {
    const response = await fetchWithAuth(`/annotations?book_id=${bookId}`);
    if (!response.ok) {
        throw new Error('Failed to fetch annotations');
    }
    return response.json();
}

// Update type to match backend proto JSON (camelCase)
export async function createAnnotation(bookId: string, annotation: {
    cfiRange: string;
    type: string;
    color: string;
    text?: string;
    note?: string;
    rectsJson?: string;
}) {
    const response = await fetchWithAuth('/annotations', {
        method: 'POST',
        body: JSON.stringify({ book_id: bookId, ...annotation })
    });
    if (!response.ok) {
        throw new Error('Failed to create annotation');
    }
    return response.json();
}

// ============================================================================
// Settings
// ============================================================================

export async function fetchSettings() {
    const response = await fetchWithAuth('/settings');
    if (!response.ok) {
        throw new Error('Failed to fetch settings');
    }
    return response.json();
}

export async function updateSettings(settings: Record<string, unknown>) {
    // Backend expects specific fields structure in UpdateUserSettingsRequest
    // For now assuming settings matches JSON structure expected or backend handles it
    const response = await fetchWithAuth('/settings', {
        method: 'PUT',
        body: JSON.stringify(settings)
    });
    if (!response.ok) {
        throw new Error('Failed to update settings');
    }
    return response.json();
}

// ============================================================================
// Local MCP Server
// ============================================================================

export interface McpStatus {
    enabled: boolean;
    running: boolean;
    port: number;
    endpoint: string;
    error: string | null;
}

export async function fetchMcpStatus(): Promise<McpStatus> {
    const response = await fetchWithAuth('/mcp/status');
    if (!response.ok) {
        throw new Error('Failed to fetch MCP server status');
    }
    return response.json();
}

export async function updateMcpConfig(config: { enabled?: boolean; port?: number }): Promise<McpStatus> {
    const response = await fetchWithAuth('/mcp/config', {
        method: 'PUT',
        body: JSON.stringify(config),
    });
    if (!response.ok) {
        throw new Error('Failed to update MCP server config');
    }
    return response.json();
}

// ============================================================================
// Local Wi-Fi Sync Server
// ============================================================================

export interface LanSyncDevice {
    id: string;
    name: string;
    pairedAt: string;
    lastSyncAt: string | null;
}

export interface LanSyncStatus {
    enabled: boolean;
    running: boolean;
    port: number;
    serverName: string;
    lanIps: string[];
    endpoint: string;
    pairingCode: string;
    devices: LanSyncDevice[];
    error: string | null;
}

export async function fetchLanSyncStatus(): Promise<LanSyncStatus> {
    const response = await fetchWithAuth('/lan-sync/status');
    if (!response.ok) {
        throw new Error('Failed to fetch Local Sync status');
    }
    return response.json();
}

export async function updateLanSyncConfig(config: { enabled?: boolean; port?: number }): Promise<LanSyncStatus> {
    const response = await fetchWithAuth('/lan-sync/config', {
        method: 'PUT',
        body: JSON.stringify(config),
    });
    if (!response.ok) {
        throw new Error('Failed to update Local Sync config');
    }
    return response.json();
}

export async function rotateLanSyncCode(): Promise<LanSyncStatus> {
    const response = await fetchWithAuth('/lan-sync/rotate-code', {
        method: 'POST',
    });
    if (!response.ok) {
        throw new Error('Failed to rotate pairing code');
    }
    return response.json();
}

export async function revokeLanSyncDevice(deviceId: string): Promise<LanSyncStatus> {
    const response = await fetchWithAuth(`/lan-sync/devices/${encodeURIComponent(deviceId)}`, {
        method: 'DELETE',
    });
    if (!response.ok) {
        throw new Error('Failed to revoke device');
    }
    return response.json();
}

// ============================================================================
// Chat (Placeholder - endpoints need verification)
// ============================================================================

// Verify Chat Handler Routes: r.Route("/chat", ...)
// Likely /chat/sessions or just /chat for messages? 
// Based on proto: CreateChatSession, CreateChatMessage.
// Assuming /chat creates session or message depending on body?
// Let's assume /chat/sessions for sessions and /chat/messages for messages or similar.
// I will comment out until verified or implement generic assumption.

export async function fetchChatSessions(bookId: string) {
    const response = await fetchWithAuth(`/chat/sessions?book_id=${bookId}`);
    if (!response.ok) throw new Error('Failed to fetch chat sessions');
    return response.json();
}

export const fetchChatHistory = fetchChatSessions;

export async function createChatSession(bookId: string, title?: string) {
    const response = await fetchWithAuth(`/chat/sessions`, {
        method: 'POST',
        body: JSON.stringify({ book_id: bookId, title: title || 'New Session' })
    });
    if (!response.ok) throw new Error('Failed to create chat session');
    return response.json();
}

export async function createChatMessage(sessionId: string, message: string, role: string = 'user', refs?: Record<string, string>) {
    const response = await fetchWithAuth(`/chat/sessions/${sessionId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
            content: message,
            role,
            refsJson: refs ? JSON.stringify(refs) : undefined
        })
    });
    if (!response.ok) throw new Error('Failed to create message');
    return response.json();
}

export async function fetchChatMessages(sessionId: string) {
    const response = await fetchWithAuth(`/chat/sessions/${sessionId}/messages`);
    if (!response.ok) throw new Error('Failed to fetch messages');
    return response.json();
}

export const GLOBAL_CHAT_BOOK_ID = '__library__';

export interface LibrarySearchChunk {
    chunk_id?: string;
    book_id: string;
    book_title?: string;
    chapter_name?: string;
    page_number?: number;
    content: string;
    score?: number;
    location?: string;
    xhtml_path?: string;
}

export async function searchLibrary(query: string, opts?: { bookIds?: string[]; limit?: number }) {
    const response = await fetchWithAuth('/search/library', {
        method: 'POST',
        body: JSON.stringify({ query, bookIds: opts?.bookIds, limit: opts?.limit ?? 8 })
    });
    if (!response.ok) throw new Error('Failed to search library');
    return response.json();
}

export async function updateChatSession(sessionId: string, title: string) {
    const response = await fetchWithAuth(`/chat/sessions/${sessionId}`, {
        method: 'PATCH',
        body: JSON.stringify({ title })
    });
    if (!response.ok) throw new Error('Failed to update chat session');
    return response.json();
}

export interface Collection {
    id: string;
    name: string;
    description: string;
    color: string;
    book_count: number;
    book_ids: string[];
    created_at: string;
    updated_at: string;
}

export async function fetchCollections(): Promise<{ collections: Collection[] }> {
    const response = await fetchWithAuth('/collections');
    if (!response.ok) throw new Error('Failed to fetch collections');
    return response.json();
}

export async function createCollection(data: { name: string; description?: string; color?: string }): Promise<Collection> {
    const response = await fetchWithAuth('/collections', {
        method: 'POST',
        body: JSON.stringify(data),
    });
    if (!response.ok) throw new Error('Failed to create collection');
    return response.json();
}

export async function updateCollection(id: string, data: { name?: string; description?: string; color?: string }): Promise<Collection> {
    const response = await fetchWithAuth(`/collections/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
    });
    if (!response.ok) throw new Error('Failed to update collection');
    return response.json();
}

export async function deleteCollection(id: string): Promise<void> {
    const response = await fetchWithAuth(`/collections/${encodeURIComponent(id)}`, {
        method: 'DELETE',
    });
    if (!response.ok) throw new Error('Failed to delete collection');
}

export async function addBooksToCollection(collectionId: string, bookIds: string[]): Promise<void> {
    const response = await fetchWithAuth(`/collections/${encodeURIComponent(collectionId)}/books`, {
        method: 'POST',
        body: JSON.stringify({ book_ids: bookIds }),
    });
    if (!response.ok) throw new Error('Failed to add books to collection');
}

export async function removeBookFromCollection(collectionId: string, bookId: string): Promise<void> {
    const response = await fetchWithAuth(`/collections/${encodeURIComponent(collectionId)}/books/${encodeURIComponent(bookId)}`, {
        method: 'DELETE',
    });
    if (!response.ok) throw new Error('Failed to remove book from collection');
}

export interface HeatmapDay {
    day: string;
    duration_seconds: number;
    books_count: number;
}

export interface HeatmapStats {
    days: HeatmapDay[];
    total_seconds: number;
    current_streak: number;
    longest_streak: number;
}

export async function recordReadingSession(data: {
    book_id: string;
    started_at: string;
    ended_at: string;
    duration_seconds: number;
    day: string;
    start_progress?: number | null;
    end_progress?: number | null;
}): Promise<void> {
    const response = await fetchWithAuth('/reading-sessions', {
        method: 'POST',
        body: JSON.stringify(data),
    });
    if (!response.ok) throw new Error('Failed to record reading session');
}

export async function fetchReadingHeatmap(days = 365): Promise<HeatmapStats> {
    const response = await fetchWithAuth(`/stats/heatmap?days=${days}`);
    if (!response.ok) throw new Error('Failed to fetch reading heatmap');
    return response.json();
}

export interface BookReadingStats {
    book_id: string;
    progress_percent: number;
    total_words: number;
    remaining_words: number;
    total_seconds: number;
    user_wpm: number;
    is_personalized: boolean;
    estimated_minutes_left: number | null;
    last_chapter?: string | null;
    last_snippet?: string | null;
}

export interface InBookSearchHit {
    chunk_id: number;
    chapter_name: string;
    snippet: string;
    match_text: string;
    page: number | null;
    xhtml_path: string | null;
    cfi: string | null;
}

export interface BookmarkItem {
    id: string;
    book_id: string;
    cfi: string;
    label: string;
    chapter_title: string;
    progress_percent: number;
    created_at: string;
}

export async function fetchBookmarks(bookId: string): Promise<{ bookmarks: BookmarkItem[] }> {
    const response = await fetchWithAuth(`/bookmarks?book_id=${encodeURIComponent(bookId)}`);
    if (!response.ok) throw new Error('Failed to fetch bookmarks');
    return response.json();
}

export async function createBookmark(data: {
    book_id: string;
    cfi: string;
    label?: string;
    chapter_title?: string;
    progress_percent?: number;
}): Promise<BookmarkItem> {
    const response = await fetchWithAuth('/bookmarks', {
        method: 'POST',
        body: JSON.stringify(data),
    });
    if (!response.ok) throw new Error('Failed to create bookmark');
    return response.json();
}

export async function deleteBookmark(bookmarkId: string): Promise<void> {
    const response = await fetchWithAuth(`/bookmarks/${encodeURIComponent(bookmarkId)}`, {
        method: 'DELETE',
    });
    if (!response.ok) throw new Error('Failed to delete bookmark');
}

export async function searchInBook(bookId: string, query: string, limit = 40): Promise<{ query: string; results: InBookSearchHit[] }> {
    const response = await fetchWithAuth(
        `/books/${encodeURIComponent(bookId)}/search?q=${encodeURIComponent(query)}&limit=${limit}`
    );
    if (!response.ok) throw new Error('Failed to search book');
    return response.json();
}

export async function fetchBookStats(bookId: string): Promise<BookReadingStats> {
    const response = await fetchWithAuth(`/books/${encodeURIComponent(bookId)}/stats`);
    if (!response.ok) throw new Error('Failed to fetch book stats');
    return response.json();
}

// Alias for compatibility/completeness if needed
export const sendChatMessage = async (_bookId: string, _message: string, _context?: any) => {
    // This signature is problematic because we need sessionId.
    // Assuming context has sessionId? Or we just throw error.
    console.warn("sendChatMessage is deprecated, use createChatMessage(sessionId, ...)");
    throw new Error("Use createChatMessage with sessionId");
};
