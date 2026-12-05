// ============ Book Types ============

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

export interface BookMetadata {
    title: string;
    author?: string;
    isbn?: string;
    coverImage?: string;
    fileType: 'epub' | 'pdf';
}

// ============ Reading Progress ============

export interface ReadingProgress {
    currentCfi: string;
    lastRead: number;
    scale?: number; // PDF zoom level
}

// ============ TOC Types ============

export interface TOCItem {
    id: string;
    label: string;
    href: string;
    subitems?: TOCItem[];
}
