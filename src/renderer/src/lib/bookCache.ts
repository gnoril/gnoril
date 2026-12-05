/**
 * IndexedDB-based book cache for storing downloaded books locally
 */

const DB_NAME = 'gnoril-books';
const STORE_NAME = 'books';
const DB_VERSION = 1;

interface CachedBook {
    bookId: string;
    data: ArrayBuffer;
    cachedAt: number;
    fileType: string;
}

class BookCache {
    private db: IDBDatabase | null = null;

    async init(): Promise<void> {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, DB_VERSION);

            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                this.db = request.result;
                resolve();
            };

            request.onupgradeneeded = (event) => {
                const db = (event.target as IDBOpenDBRequest).result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    const store = db.createObjectStore(STORE_NAME, { keyPath: 'bookId' });
                    store.createIndex('cachedAt', 'cachedAt', { unique: false });
                }
            };
        });
    }

    async get(bookId: string): Promise<ArrayBuffer | null> {
        if (!this.db) await this.init();

        return new Promise((resolve, reject) => {
            const transaction = this.db!.transaction([STORE_NAME], 'readonly');
            const store = transaction.objectStore(STORE_NAME);
            const request = store.get(bookId);

            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                const result = request.result as CachedBook | undefined;
                resolve(result ? result.data : null);
            };
        });
    }

    async set(bookId: string, data: ArrayBuffer, fileType: string): Promise<void> {
        if (!this.db) await this.init();

        return new Promise((resolve, reject) => {
            const transaction = this.db!.transaction([STORE_NAME], 'readwrite');
            const store = transaction.objectStore(STORE_NAME);
            const cachedBook: CachedBook = {
                bookId,
                data,
                cachedAt: Date.now(),
                fileType,
            };
            const request = store.put(cachedBook);

            request.onerror = () => reject(request.error);
            request.onsuccess = () => resolve();
        });
    }

    async delete(bookId: string): Promise<void> {
        if (!this.db) await this.init();

        return new Promise((resolve, reject) => {
            const transaction = this.db!.transaction([STORE_NAME], 'readwrite');
            const store = transaction.objectStore(STORE_NAME);
            const request = store.delete(bookId);

            request.onerror = () => reject(request.error);
            request.onsuccess = () => resolve();
        });
    }

    async clear(): Promise<void> {
        if (!this.db) await this.init();

        return new Promise((resolve, reject) => {
            const transaction = this.db!.transaction([STORE_NAME], 'readwrite');
            const store = transaction.objectStore(STORE_NAME);
            const request = store.clear();

            request.onerror = () => reject(request.error);
            request.onsuccess = () => resolve();
        });
    }

    async getCacheSize(): Promise<number> {
        if (!this.db) await this.init();

        return new Promise((resolve, reject) => {
            const transaction = this.db!.transaction([STORE_NAME], 'readonly');
            const store = transaction.objectStore(STORE_NAME);
            const request = store.getAll();

            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                const books = request.result as CachedBook[];
                const totalSize = books.reduce((sum, book) => sum + book.data.byteLength, 0);
                resolve(totalSize);
            };
        });
    }
}

// Singleton instance
export const bookCache = new BookCache();

import { fetchWithAuth } from '@/services/api';

// ... (existing code)

/**
 * Download a book from the API with caching
 */
export async function downloadBook(bookId: string): Promise<ArrayBuffer> {
    // Check cache first
    const cached = await bookCache.get(bookId);
    if (cached) {
        console.log(`Book ${bookId} loaded from cache`);
        return cached;
    }

    // Download from API
    console.log(`Downloading book ${bookId} from API...`);
    // use fetchWithAuth to ensure Bearer token is valid (handles refresh too)
    // endpoint is /books/{id}/download. fetchWithAuth handles base URL if strictly passed relative path,
    // but here we might abuse it or just pass relative path if apiBaseUrl matches.
    // fetchWithAuth automatically prepends API_BASE_URL if path starts with /.

    // Convert full URL to relative path if possible, or just use fetchWithAuth's logic
    // fetchWithAuth handles full HTTP URLs too.

    // We can just use the relative path since fetchWithAuth will prepend base URL.
    const response = await fetchWithAuth(`/books/${bookId}/download`);

    if (!response.ok) {
        throw new Error(`Failed to download book: ${response.statusText}`);
    }

    const data = await response.arrayBuffer();

    // Cache for future use
    const contentType = response.headers.get('Content-Type') || 'application/epub+zip';
    const fileType = contentType.includes('pdf') ? 'pdf' : 'epub';
    await bookCache.set(bookId, data, fileType);

    console.log(`Book ${bookId} downloaded and cached (${(data.byteLength / 1024 / 1024).toFixed(2)} MB)`);
    return data;
}
