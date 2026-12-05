export interface StoredBook {
    id: string;
    title: string;
    author?: string;
    isbn?: string;
    coverImage?: string;
    lastOpened: number;
    data: string; // Base64 encoded
    fileType: 'epub' | 'pdf';
    progress?: number; // 0-100
}

const STORAGE_KEY = 'gnoril_books_library';

export const getStoredBooks = (): StoredBook[] => {
    try {
        const stored = localStorage.getItem(STORAGE_KEY);
        return stored ? JSON.parse(stored) : [];
    } catch (e) {
        console.error('Failed to load books', e);
        return [];
    }
};

// New: Get a single book by ID
export const getBookById = (id: string): StoredBook | null => {
    const books = getStoredBooks();
    return books.find(b => b.id === id) || null;
};

// New: Update last opened timestamp and progress
export const updateLastOpened = (id: string, progress?: number): void => {
    const books = getStoredBooks();
    const bookIndex = books.findIndex(b => b.id === id);
    if (bookIndex >= 0) {
        books[bookIndex].lastOpened = Date.now();
        if (progress !== undefined) {
            books[bookIndex].progress = progress;
        }
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(books));
        } catch (e) {
            console.error('Failed to update lastOpened', e);
        }
    }
};

interface BookMetadata {
    author?: string;
    isbn?: string;
    coverImage?: string;
    fileType?: 'epub' | 'pdf';
}

export const saveBook = (fileData: ArrayBuffer, fileName: string, metadata: BookMetadata = {}): StoredBook => {
    const books = getStoredBooks();

    // Detect file type from extension
    const fileType: 'epub' | 'pdf' = fileName.toLowerCase().endsWith('.pdf') ? 'pdf' : 'epub';

    // Convert ArrayBuffer to Base64
    let binary = '';
    const bytes = new Uint8Array(fileData);
    const len = bytes.byteLength;
    for (let i = 0; i < len; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    const base64Data = window.btoa(binary);

    // Strip extension from title
    const title = fileName.replace(/\.(epub|pdf)$/i, '');

    const newBook: StoredBook = {
        id: crypto.randomUUID(),
        title: title,
        author: metadata.author,
        isbn: metadata.isbn,
        coverImage: metadata.coverImage,
        lastOpened: Date.now(),
        data: base64Data,
        fileType: metadata.fileType || fileType
    };

    // Check for duplicates (simple check by title for now, ideally hash)
    const existingIndex = books.findIndex(b => b.title === newBook.title);
    if (existingIndex >= 0) {
        // preserve ID if updating
        newBook.id = books[existingIndex].id;
        books[existingIndex] = newBook;
    } else {
        books.unshift(newBook);
    }

    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(books));
    } catch (e) {
        console.error('Storage quota exceeded likely', e);
        alert('Failed to save book to storage. LocalStorage is full.');
    }

    return newBook;
};

export const deleteBook = (id: string) => {
    const books = getStoredBooks().filter(b => b.id !== id);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(books));
    return books;
};

export const base64ToArrayBuffer = (base64: string): ArrayBuffer => {
    const binaryIs = window.atob(base64);
    const len = binaryIs.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
        bytes[i] = binaryIs.charCodeAt(i);
    }
    return bytes.buffer;
};
