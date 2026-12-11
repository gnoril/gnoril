// ============ Chat Types ============

export interface Message {
    id: string;
    role: 'user' | 'assistant';
    content: string;
    refs?: Record<string, string>;
    segments?: { text: string; cfiRange: string }[];
    isStreaming?: boolean;
    references?: { id: string; text: string; score: number; location?: string }[];
}

export interface ChatSession {
    id: string;
    title: string;
    messages: Message[];
    createdAt: number;
    updatedAt: number;
}

// ============ Tag Types ============

export type TagPrefix = '@' | '#' | '%' | '&';

export interface TagInfo {
    prefix: TagPrefix;
    content: string;
    fullTag: string;
    ref?: string; // CFI or other reference
}

// ============ Search Modes ============

export type SearchMode =
    | 'none'
    | 'highlight'      // @ - Highlights
    | 'chapter'        // # - Chapters
    | 'notes'          // % - Notes
    | 'books'          // & - Other books
    | 'context_menu'   // After selecting a book
    | 'external_notes' // Notes from another book
    | 'external_highlights'; // Highlights from another book

export interface SelectedSegment {
    text: string;
    cfiRange: string;
}
