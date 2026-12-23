import { create } from 'zustand';
import {
    fetchAnnotations, createAnnotation,
    fetchChatHistory, createChatSession, fetchChatMessages,
    updateReadingProgress as updateReadingProgressApi,
    fetchReadingProgress
} from '@/services/api';

// ============ Types ============

export interface Message {
    id: string;
    role: 'user' | 'assistant';
    content: string;
    refs?: Record<string, string>;
    segments?: { text: string; cfiRange: string }[];
    references?: { id: string; text: string; score: number; location?: string }[];
    createdAt?: number;
}

export interface ChatSession {
    id: string;
    title: string;
    messages: Message[];
    createdAt: number;
    updatedAt: number;
}

export interface Note {
    id: string;
    title: string;
    content: string;
    createdAt: number;
    updatedAt: number;
}

export interface Annotation {
    id?: string;
    cfiRange: string;
    type: 'highlight' | 'note';
    style?: 'background' | 'text' | 'underline' | 'strike';
    color: string;
    note?: string;
    text?: string;
    chapter?: string;
    // For PDF visual highlighting: relative coordinates (0-100%)
    rects?: { x: number; y: number; w: number; h: number }[];
}

// Per-book data stored in localStorage
export interface BookData {
    notes: Note[];
    annotations: Annotation[];
    chatSessions: ChatSession[];
    currentSessionId: string | null;
    tagUsageFrequency: Record<string, number>;
    readingProgress: {
        currentCfi: string;
        lastRead: number;
        scale?: number;
        progressPercent?: number;
    };
    // RSVP speed reading position
    rsvpProgress?: {
        chunkIndex: number;      // Page/chapter index
        wordIndex: number;       // Word position within chunk
        wpm: number;             // Words per minute setting
        fontSize: number;        // Font size (vw units)
        lastUpdated: number;
    };
}

// Create default book data
const createDefaultBookData = (): BookData => ({
    notes: [],
    annotations: [],
    chatSessions: [],
    currentSessionId: null,
    tagUsageFrequency: {},
    readingProgress: {
        currentCfi: '',
        lastRead: Date.now(),
    },
    rsvpProgress: undefined,
});

// Helper to reliably parse backend note (handles snake_case/camelCase and date conversion)
const mapBackendNote = (n: any): Note => {
    // Backend might return snake_case (REST/Go) or camelCase (ProtoJSON/WS)
    // Handle dates which might be ISO strings or timestamps
    const getTimestamp = (val: any): number => {
        if (!val) return Date.now();
        if (typeof val === 'number') return val;
        // Try parsing string (ISO 8601)
        const d = new Date(val);
        return !isNaN(d.getTime()) ? d.getTime() : Date.now();
    };

    return {
        id: n.id,
        title: n.title || 'Untitled',
        content: n.content || '',
        createdAt: getTimestamp(n.created_at || n.createdAt),
        updatedAt: getTimestamp(n.updated_at || n.updatedAt)
    };
};

const mapBackendAnnotation = (a: any): Annotation => {
    return {
        id: a.id,
        cfiRange: a.cfi_range || a.cfiRange,
        type: a.type || 'highlight',
        text: a.text || '',
        color: a.color || 'yellow',
        note: a.note || '',
        rects: a.rects_json ? (typeof a.rects_json === 'string' ? JSON.parse(a.rects_json) : a.rects_json) : (a.rects || []),
    };
};

// ============ Store Interface ============

interface BookStore {
    // All books' data, keyed by bookId
    books: Record<string, BookData>;

    // Currently active book
    currentBookId: string | null;

    // ============ Book Selection ============
    setCurrentBook: (bookId: string) => void;
    getCurrentBookData: () => BookData | null;

    // ============ Notes ============
    addNote: (bookId: string, note: Note, skipApi?: boolean) => void;
    updateNote: (bookId: string, noteId: string, updates: Partial<Note>, skipApi?: boolean) => void;
    deleteNote: (bookId: string, noteId: string, skipApi?: boolean) => void;
    getNotes: (bookId: string) => Note[];
    handleNoteSync: (bookId: string, action: string, note: any) => void;
    handleNoteAck: (bookId: string, tempId: string, realNote: Note) => void;

    // ============ Global Sync ============
    handleUnifiedSync: (message: any) => void;

    // ============ Annotations ============
    addAnnotation: (bookId: string, annotation: Annotation) => void;
    updateAnnotation: (bookId: string, cfiRange: string, updates: Partial<Annotation>) => void;
    deleteAnnotation: (bookId: string, cfiRange: string) => void;
    getAnnotations: (bookId: string) => Annotation[];
    handleAnnotationSync: (bookId: string, action: string, annotation: any) => void;

    // ============ Chat Sessions ============
    addChatSession: (bookId: string, session: ChatSession) => void;
    updateChatSession: (bookId: string, sessionId: string, updates: Partial<ChatSession>) => Promise<void>;
    deleteChatSession: (bookId: string, sessionId: string) => void;
    getChatSessions: (bookId: string) => ChatSession[];
    createSession: (bookId: string, title?: string) => Promise<ChatSession>;
    setCurrentSessionId: (bookId: string, sessionId: string | null) => void;
    getCurrentSessionId: (bookId: string) => string | null;

    // ============ Messages ============
    addMessage: (bookId: string, sessionId: string, message: Message) => void;
    addLocalMessage: (bookId: string, sessionId: string, message: Message) => void;
    updateMessage: (bookId: string, sessionId: string, messageId: string, updates: Partial<Message>) => void;
    getMessages: (bookId: string, sessionId: string) => Message[];

    // ============ Tag Usage ============
    incrementTagUsage: (bookId: string, tag: string) => void;
    getTagUsageFrequency: (bookId: string) => Record<string, number>;

    // ============ Reading Progress ============
    updateReadingProgress: (bookId: string, cfi: string, scale?: number, progressPercent?: number) => void;
    flushReadingProgress: (bookId: string) => void;
    getReadingProgress: (bookId: string) => { currentCfi: string; lastRead: number; scale?: number } | null;

    // ============ RSVP Progress ============
    updateRsvpProgress: (bookId: string, progress: { chunkIndex: number; wordIndex: number; wpm: number; fontSize: number }) => void;
    getRsvpProgress: (bookId: string) => { chunkIndex: number; wordIndex: number; wpm: number; fontSize: number; lastUpdated: number } | null;

    // ============ Initialization ============
    initializeBook: (bookId: string) => Promise<void>;
    loadBookData: (bookId: string) => Promise<void>;
}

const saveTimeouts: Record<string, ReturnType<typeof setTimeout>> = {};

// ============ Store Implementation ============

export const useBookStore = create<BookStore>((set, get) => ({
    books: {},
    currentBookId: null,

    // ============ Book Selection ============
    setCurrentBook: (bookId) => {
        set({ currentBookId: bookId });
        // Trigger load
        get().loadBookData(bookId);
    },

    getCurrentBookData: () => {
        const { books, currentBookId } = get();
        return currentBookId ? books[currentBookId] : null;
    },

    // ============ Initialization & Loading ============
    initializeBook: async (bookId) => {
        // Just ensure structure exists
        const { books } = get();
        if (!books[bookId]) {
            set((state) => ({
                books: { ...state.books, [bookId]: createDefaultBookData() }
            }));
        }
    },

    loadBookData: async (bookId) => {
        // Ensure initialized
        get().initializeBook(bookId);

        try {
            // Parallel fetch
            const [annotationsRes, chatRes, progressRes] = await Promise.all([
                fetchAnnotations(bookId).catch(() => ({ annotations: [] })),
                fetchChatHistory(bookId).catch(() => ({ sessions: [] })),
                fetchReadingProgress(bookId).catch(() => null)
            ]);

            set((state) => ({
                books: {
                    ...state.books,
                    [bookId]: {
                        ...state.books[bookId],
                        annotations: (annotationsRes.annotations || []).map((a: any) => ({
                            ...a,
                            // Handle both snake_case (legacy/DB?) and camelCase (proto JSON default)
                            rects: (a.rectsJson || a.rects_json) ? JSON.parse(a.rectsJson || a.rects_json) : undefined,
                            cfiRange: a.cfiRange || a.cfi_range // Ensure cfiRange is mapped if backend returns snake_case
                        })),
                        // Merge chat sessions: preserve local messages AND local-only sessions
                        chatSessions: (() => {
                            const backendSessions = chatRes.sessions || [];
                            const localSessions = state.books[bookId]?.chatSessions || [];

                            // Start with merged backend sessions (preserving local messages)
                            const mergedSessions = backendSessions.map((backendSession: any) => {
                                const localSession = localSessions.find(s => s.id === backendSession.id);
                                return {
                                    id: backendSession.id,
                                    title: backendSession.title,
                                    createdAt: backendSession.createdAt ? new Date(backendSession.createdAt).getTime() : Date.now(),
                                    updatedAt: backendSession.updatedAt ? new Date(backendSession.updatedAt).getTime() : Date.now(),
                                    // Preserve local messages if they exist (important for streaming!)
                                    messages: localSession?.messages || backendSession.messages || []
                                };
                            });

                            // Also include any local-only sessions that don't exist in backend yet
                            const backendSessionIds = new Set(backendSessions.map((s: any) => s.id));
                            const localOnlySessions = localSessions.filter(s => !backendSessionIds.has(s.id));

                            return [...mergedSessions, ...localOnlySessions];
                        })(),
                        readingProgress: (() => {
                            const existing = state.books[bookId]?.readingProgress;
                            // Never clobber an active in-memory/unsaved local reading position with
                            // a potentially stale backend fetch (e.g. when ChatSidebar mounts during
                            // the 2s progress save debounce).
                            if (saveTimeouts[bookId] || existing?.currentCfi) {
                                return existing;
                            }
                            return progressRes ? {
                                currentCfi: progressRes.current_cfi,
                                lastRead: progressRes.last_read_at ? new Date(progressRes.last_read_at).getTime() : Date.now(),
                                scale: progressRes.scale,
                                progressPercent: progressRes.progress_percent
                            } : existing;
                        })(),
                    }
                }
            }));
        } catch (e) {
            console.error("Failed to load book data", e);
        }
    },

    // ============ Notes ============
    addNote: async (bookId, note, skipApi = false) => {
        // Optimistic update: Add note locally first
        set((state) => {
            const bookData = state.books[bookId] || createDefaultBookData();
            // Avoid duplicates if already added
            if (bookData.notes.find(n => n.id === note.id)) return state;

            return {
                books: {
                    ...state.books,
                    [bookId]: {
                        ...bookData,
                        notes: [...bookData.notes, note]
                    }
                }
            };
        });

        if (skipApi) return;
    },

    updateNote: async (bookId, noteId, updates, _skipApi = false) => {
        // Optimistic update
        set((state) => {
            const bookData = state.books[bookId];
            if (!bookData) return state;
            return {
                books: {
                    ...state.books,
                    [bookId]: {
                        ...bookData,
                        notes: bookData.notes.map(n =>
                            n.id === noteId ? { ...n, ...updates, updatedAt: Date.now() } : n
                        )
                    }
                }
            };
        });
    },

    deleteNote: async (bookId, noteId, _skipApi = false) => {
        // Optimistic update
        set((state) => {
            const bookData = state.books[bookId];
            if (!bookData) return state;
            return {
                books: {
                    ...state.books,
                    [bookId]: {
                        ...bookData,
                        notes: bookData.notes.filter(n => n.id !== noteId)
                    }
                }
            };
        });
    },

    getNotes: (bookId) => {
        const { books } = get();
        return books[bookId]?.notes || [];
    },

    // Handle incoming WebSocket sync for notes (from other tabs/devices)
    handleNoteSync: (bookId, action, note) => {
        set((state) => {
            const bookData = state.books[bookId];
            if (!bookData) return state;

            let updatedNotes = [...bookData.notes];
            const parsedNote = mapBackendNote(note);

            switch (action) {
                case 'create':
                    // Only add if not already present (avoid duplicates)
                    if (!updatedNotes.find(n => n.id === parsedNote.id)) {
                        updatedNotes.push(parsedNote);
                    }
                    break;
                case 'update':
                    updatedNotes = updatedNotes.map(n =>
                        n.id === parsedNote.id
                            ? { ...n, ...parsedNote, updatedAt: Date.now() }
                            : n
                    );
                    break;
                case 'delete':
                    updatedNotes = updatedNotes.filter(n => n.id !== note.id);
                    break;
            }

            return {
                books: {
                    ...state.books,
                    [bookId]: {
                        ...bookData,
                        notes: updatedNotes
                    }
                }
            };
        });
    },

    // Handle WebSocket Ack for creation (replace temp ID with real ID)
    handleNoteAck: async (bookId, tempId, realNote) => {
        const parsedRealNote = mapBackendNote(realNote);
        set((state) => {
            const bookData = state.books[bookId];
            if (!bookData) return state;

            return {
                books: {
                    ...state.books,
                    [bookId]: {
                        ...bookData,
                        notes: bookData.notes.map(n =>
                            n.id === tempId ? {
                                ...n, // Keep local fields (title, content) to preserve optimistic updates
                                id: parsedRealNote.id, // Update ID (handles creation tempId -> realId)
                                createdAt: parsedRealNote.createdAt,
                                updatedAt: parsedRealNote.updatedAt
                            } : n
                        )
                    }
                }
            };
        });

        // Update active note ID if needed
        const { useUIStore } = await import('./uiStore');
        if (useUIStore.getState().activeNoteId === tempId) {
            useUIStore.getState().setActiveNoteId(parsedRealNote.id);
        }
    },

    handleAnnotationSync: (bookId, action, annotation) => {
        console.log('[handleAnnotationSync] Called:', { bookId, action, annotation });
        set((state) => {
            const bookData = state.books[bookId];
            if (!bookData) {
                console.log('[handleAnnotationSync] No bookData for:', bookId);
                return state;
            }

            let updatedAnnotations = [...bookData.annotations];

            if (action === 'delete') {
                // Delete by ID. Note: existing local-only annotations might not have ID? 
                // If we sync, they should have ID.
                if (annotation.id) {
                    updatedAnnotations = updatedAnnotations.filter(a => a.id !== annotation.id);
                }
            } else {
                const parsed = mapBackendAnnotation(annotation);
                if (action === 'create') {
                    // Check for existing by ID or cfiRange (to merge with optimistic local version)
                    const existingIdx = updatedAnnotations.findIndex(a =>
                        (a.id && a.id === parsed.id) ||
                        (a.cfiRange === parsed.cfiRange && !a.id)
                    );

                    if (existingIdx >= 0) {
                        // Merge server data (including ID) into existing local annotation
                        updatedAnnotations[existingIdx] = { ...updatedAnnotations[existingIdx], ...parsed };
                    } else {
                        updatedAnnotations.push(parsed);
                    }
                } else if (action === 'update') {
                    updatedAnnotations = updatedAnnotations.map(a => a.id === parsed.id ? { ...a, ...parsed } : a);
                }
            }

            return {
                books: {
                    ...state.books,
                    [bookId]: {
                        ...bookData,
                        annotations: updatedAnnotations
                    }
                }
            };
        });
    },

    // ============ Annotations ============
    addAnnotation: async (bookId, annotation) => {
        // Optimistic update: Add locally first
        set((state) => {
            const bookData = state.books[bookId] || createDefaultBookData();
            // Check for potential duplicate by range
            if (bookData.annotations.find(a => a.cfiRange === annotation.cfiRange)) {
                return state;
            }
            return {
                books: {
                    ...state.books,
                    [bookId]: {
                        ...bookData,
                        annotations: [...bookData.annotations, annotation]
                    }
                }
            };
        });

        try {
            const newAnnotation = await createAnnotation(bookId, {
                cfiRange: annotation.cfiRange,
                type: annotation.type,
                text: annotation.text || '',
                color: annotation.color,
                note: annotation.note,
                rectsJson: annotation.rects ? JSON.stringify(annotation.rects) : "[]"
            });

            // Update with server ID
            set((state) => {
                const bookData = state.books[bookId];
                if (!bookData) return state;

                // We might have already received the annotation via WS sync
                const existing = bookData.annotations.find(a => a.id === newAnnotation.id);
                if (existing) {
                    // Just update our local one to match server if needed (e.g. if we had extra local fields)
                    // But actually, we just want to ensure our optimistic one (which has no ID) gets the ID.
                    // If WS sync came first, it added a NEW entry with ID.
                    // So we should find the one with matching cfiRange and NO ID, and update it.
                    // OR, if WS added one with ID, we should remove our optimistic one if it's a duplicate?
                    // handleAnnotationSync merges if it finds matching cfiRange with !id.

                    // Let's just update the one with matching cfiRange
                    return {
                        books: {
                            ...state.books,
                            [bookId]: {
                                ...bookData,
                                annotations: bookData.annotations.map(a =>
                                    (a.cfiRange === annotation.cfiRange && !a.id)
                                        ? { ...a, id: newAnnotation.id }
                                        : a
                                )
                            }
                        }
                    };
                }

                // Normal case: update our optimistic entry with real ID
                return {
                    books: {
                        ...state.books,
                        [bookId]: {
                            ...bookData,
                            annotations: bookData.annotations.map(a =>
                                a.cfiRange === annotation.cfiRange
                                    ? { ...a, ...mapBackendAnnotation(newAnnotation) }
                                    : a
                            )
                        }
                    }
                };
            });
        } catch (e) {
            console.error("Failed to add annotation", e);
            // Revert optimistic update
            set((state) => {
                const bookData = state.books[bookId];
                if (!bookData) return state;
                return {
                    books: {
                        ...state.books,
                        [bookId]: {
                            ...bookData,
                            annotations: bookData.annotations.filter(a => a.cfiRange !== annotation.cfiRange)
                        }
                    }
                };
            });
        }
    },

    updateAnnotation: async (bookId, cfiRange, updates) => {
        set((state) => {
            const bookData = state.books[bookId];
            if (!bookData) return state;
            return {
                books: {
                    ...state.books,
                    [bookId]: {
                        ...bookData,
                        annotations: bookData.annotations.map(a =>
                            a.cfiRange === cfiRange ? { ...a, ...updates } : a
                        )
                    }
                }
            };
        });

        // No individual update API for annotations? We might need to delete/create or just local.
        // Assuming local only for now unless there's an API.
    },

    deleteAnnotation: async (bookId, cfiRange) => {
        set((state) => {
            const bookData = state.books[bookId];
            if (!bookData) return state;
            return {
                books: {
                    ...state.books,
                    [bookId]: {
                        ...bookData,
                        annotations: bookData.annotations.filter(a => a.cfiRange !== cfiRange)
                    }
                }
            };
        });
    },

    getAnnotations: (bookId) => {
        const { books } = get();
        return books[bookId]?.annotations || [];
    },

    // ============ Chat Sessions ============
    addChatSession: (bookId, session) => {
        set((state) => {
            const bookData = state.books[bookId] || createDefaultBookData();
            if (bookData.chatSessions.find(s => s.id === session.id)) return state;
            return {
                books: {
                    ...state.books,
                    [bookId]: {
                        ...bookData,
                        chatSessions: [session, ...bookData.chatSessions]
                    }
                }
            };
        });
    },

    updateChatSession: async (bookId, sessionId, updates) => {
        set((state) => {
            const bookData = state.books[bookId];
            if (!bookData) return state;
            return {
                books: {
                    ...state.books,
                    [bookId]: {
                        ...bookData,
                        chatSessions: bookData.chatSessions.map(s =>
                            s.id === sessionId ? { ...s, ...updates, updatedAt: Date.now() } : s
                        )
                    }
                }
            };
        });
    },

    deleteChatSession: (bookId, sessionId) => {
        set((state) => {
            const bookData = state.books[bookId];
            if (!bookData) return state;
            return {
                books: {
                    ...state.books,
                    [bookId]: {
                        ...bookData,
                        chatSessions: bookData.chatSessions.filter(s => s.id !== sessionId),
                        currentSessionId: state.currentBookId === bookId && state.books[bookId].currentSessionId === sessionId ? null : state.books[bookId].currentSessionId
                    }
                }
            };
        });
    },

    getChatSessions: (bookId) => {
        const { books } = get();
        return books[bookId]?.chatSessions || [];
    },

    createSession: async (bookId, title = 'New Chat') => {
        // Optimistic
        const newSession: ChatSession = {
            id: crypto.randomUUID(),
            title,
            messages: [],
            createdAt: Date.now(),
            updatedAt: Date.now()
        };

        get().addChatSession(bookId, newSession);

        try {
            const session = await createChatSession(bookId, title);
            // Replace ID or just sync fields
            set((state) => {
                const bookData = state.books[bookId];
                return {
                    books: {
                        ...state.books,
                        [bookId]: {
                            ...bookData,
                            chatSessions: bookData.chatSessions.map(s =>
                                s.id === newSession.id ? { ...s, id: session.id, createdAt: new Date(session.createdAt || Date.now()).getTime() } : s
                            )
                        }
                    }
                };
            });
            // Also need to update current session ID if it was set
            if (get().books[bookId].currentSessionId === newSession.id) {
                get().setCurrentSessionId(bookId, session.id);
            }

            return session;
        } catch (e) {
            console.error("Failed to create chat session", e);
            return newSession;
        }
    },

    setCurrentSessionId: (bookId, sessionId) => {
        set((state) => ({
            books: {
                ...state.books,
                [bookId]: {
                    ...state.books[bookId] || createDefaultBookData(),
                    currentSessionId: sessionId
                }
            }
        }));

        // Fetch messages for this session
        if (sessionId) {
            fetchChatMessages(sessionId).then((res: any) => {
                const messages = res.messages || [];
                set((state) => {
                    const bookData = state.books[bookId];
                    if (!bookData) return state;
                    const sessionIndex = bookData.chatSessions.findIndex(s => s.id === sessionId);
                    if (sessionIndex === -1) return state;

                    const updatedSessions = [...bookData.chatSessions];

                    // Merge strategy: Keep all backend messages (authoritative).
                    // Also keep local messages that are NOT in the backend set (optimistic/pending).
                    const backendIds = new Set(messages.map((m: any) => m.id));
                    const currentMessages = updatedSessions[sessionIndex].messages || [];
                    const localOnlyMessages = currentMessages.filter(m => !backendIds.has(m.id));

                    // Combine: Backend Metadata + Local Pending. 
                    // Note: If a message was confirmed by backend, it's in 'messages'.
                    // If we want to preserve local state (like isStreaming), we might need deeper merge,
                    // but usually backend doesn't return streaming state.
                    // For now, simple append of local-only to backend result.
                    // Sort by createdAt to ensure correct order.
                    // Backend rows are already ordered (created_at, rowid); pending local-only
                    // messages (e.g. currently streaming) always belong at the end.
                    const mergedMessages = [...messages, ...localOnlyMessages];

                    updatedSessions[sessionIndex] = {
                        ...updatedSessions[sessionIndex],
                        messages: mergedMessages
                    };

                    return {
                        books: {
                            ...state.books,
                            [bookId]: {
                                ...bookData,
                                chatSessions: updatedSessions
                            }
                        }
                    };
                });
            }).catch((err: any) => {
                console.error("Failed to fetch messages for session", sessionId, err);
            });
        }
    },

    getCurrentSessionId: (bookId) => {
        return get().books[bookId]?.currentSessionId || null;
    },

    // ============ Messages ============
    addMessage: (bookId, sessionId, message) => {
        set((state) => {
            const bookData = state.books[bookId];
            if (!bookData) return state;

            const sessionIndex = bookData.chatSessions.findIndex(s => s.id === sessionId);
            if (sessionIndex === -1) return state; // Should create session first

            const updatedSessions = [...bookData.chatSessions];
            updatedSessions[sessionIndex] = {
                ...updatedSessions[sessionIndex],
                messages: [...updatedSessions[sessionIndex].messages, message]
            };

            return {
                books: {
                    ...state.books,
                    [bookId]: {
                        ...bookData,
                        chatSessions: updatedSessions
                    }
                }
            };
        });
    },

    addLocalMessage: (bookId, sessionId, message) => {
        get().addMessage(bookId, sessionId, message);
    },

    updateMessage: (bookId, sessionId, messageId, updates) => {
        set((state) => {
            const bookData = state.books[bookId];
            if (!bookData) return state;

            const sessionIndex = bookData.chatSessions.findIndex(s => s.id === sessionId);
            if (sessionIndex === -1) return state;

            const updatedSessions = [...bookData.chatSessions];
            const msgs = updatedSessions[sessionIndex].messages;
            updatedSessions[sessionIndex] = {
                ...updatedSessions[sessionIndex],
                messages: msgs.map(m => m.id === messageId ? { ...m, ...updates } : m)
            };

            return {
                books: {
                    ...state.books,
                    [bookId]: {
                        ...bookData,
                        chatSessions: updatedSessions
                    }
                }
            };
        });
    },

    getMessages: (bookId, sessionId) => {
        const { books } = get();
        const session = books[bookId]?.chatSessions.find(s => s.id === sessionId);
        return session?.messages || [];
    },

    // ============ Tag Usage ============
    incrementTagUsage: (bookId, tag) => {
        set((state) => {
            const bookData = state.books[bookId] || createDefaultBookData();
            const currentCount = bookData.tagUsageFrequency[tag] || 0;
            return {
                books: {
                    ...state.books,
                    [bookId]: {
                        ...bookData,
                        tagUsageFrequency: {
                            ...bookData.tagUsageFrequency,
                            [tag]: currentCount + 1
                        }
                    }
                }
            };
        });
    },

    getTagUsageFrequency: (bookId) => {
        return get().books[bookId]?.tagUsageFrequency || {};
    },

    // ============ Global Sync ============
    handleUnifiedSync: (message: any) => {
        const { bookId, entity, action, data, entityId, type } = message;
        console.log('[handleUnifiedSync] Received:', { type, entity, action, bookId, entityId, hasData: !!data });

        // Handle job_progress without requiring bookId
        if (entity === 'job_progress') {
            console.log('[handleUnifiedSync] Job progress update:', data);
            // Emit custom event for job progress listeners (e.g., Library.tsx)
            if (typeof window !== 'undefined' && data) {
                window.dispatchEvent(new CustomEvent('job_progress', { detail: data }));
            }
            return;
        }

        if (!bookId) {
            console.log('[handleUnifiedSync] No bookId, ignoring');
            return;
        }

        const store = get();
        // Ensure structure exists
        if (!store.books[bookId]) {
            console.log('[handleUnifiedSync] Initializing book:', bookId);
            store.initializeBook(bookId);
        }

        // Helper to reliably parse backend note update (only includes present fields)
        const mapBackendNoteUpdate = (n: any): Partial<Note> => {
            const update: Partial<Note> = {};
            if (n.title !== undefined) update.title = n.title;
            if (n.content !== undefined) update.content = n.content;

            // Handle dates
            const getTimestamp = (val: any): number => {
                if (!val) return Date.now();
                if (typeof val === 'number') return val;
                const d = new Date(val);
                return !isNaN(d.getTime()) ? d.getTime() : Date.now();
            };

            if (n.created_at || n.createdAt) update.createdAt = getTimestamp(n.created_at || n.createdAt);
            if (n.updated_at || n.updatedAt) update.updatedAt = getTimestamp(n.updated_at || n.updatedAt);

            return update;
        };

        switch (entity) {
            case 'progress':
                if ((type === 'update' || action === 'update') && data) {
                    const now = Date.now();
                    set((state) => {
                        const bookData = state.books[bookId] || createDefaultBookData();
                        return {
                            books: {
                                ...state.books,
                                [bookId]: {
                                    ...bookData,
                                    readingProgress: {
                                        currentCfi: data.currentCfi || data.current_cfi,
                                        lastRead: now,
                                        scale: data.scale,
                                        progressPercent: data.progressPercent || data.progress_percent
                                    }
                                }
                            }
                        };
                    });
                }
                break;

            case 'note':
                if (type === 'create' || action === 'create') {
                    const note = mapBackendNote(data);
                    store.addNote(bookId, note, true);
                } else if (type === 'update' || action === 'update') {
                    const updates = mapBackendNoteUpdate(data);
                    const updateId = entityId || data.id;
                    if (updateId) {
                        store.updateNote(bookId, updateId, updates, true);
                    }
                } else if (type === 'delete' || action === 'delete') {
                    store.deleteNote(bookId, entityId, true);

                } else if (type === 'ack') {
                    // Handle ack if needed, usually optimistic update is enough unless we need real ID
                    // Currently addNote adds with temp ID?
                    // If note.id is temp, we need to swap.
                    // Existing handleNoteAck logic:
                    if (data && entityId) {
                        const realNote = mapBackendNote(data);
                        store.handleNoteAck(bookId, entityId, realNote);
                    }
                }
                break;

            case 'annotation':
                // Delegate to specialized handler which supports create/update/delete and optimistic merging
                // Note: 'action' contains the operation (create/update/delete), 'type' contains message type (sync/ack)
                store.handleAnnotationSync(bookId, action, data);
                break;
        }
    },

    // ============ Reading Progress ============
    updateReadingProgress: (bookId, cfi, scale, progressPercent) => {
        const now = Date.now();
        const existingBook = get().books[bookId];
        const resolvedProgress =
            progressPercent !== undefined
                ? progressPercent
                : existingBook?.readingProgress?.progressPercent;
        const resolvedScale = scale || existingBook?.readingProgress?.scale;

        set((state) => {
            const bookData = state.books[bookId] || createDefaultBookData();
            return {
                books: {
                    ...state.books,
                    [bookId]: {
                        ...bookData,
                        readingProgress: {
                            currentCfi: cfi,
                            lastRead: now,
                            scale: resolvedScale,
                            progressPercent: resolvedProgress
                        }
                    }
                }
            };
        });

        // Debounce API call
        if (saveTimeouts[bookId]) clearTimeout(saveTimeouts[bookId]);
        saveTimeouts[bookId] = setTimeout(() => {
            delete saveTimeouts[bookId];
            updateReadingProgressApi(bookId, {
                current_cfi: cfi,
                progress_percent: resolvedProgress ?? 0,
                scale: resolvedScale || 1
            });
        }, 2000);
    },

    flushReadingProgress: (bookId) => {
        if (saveTimeouts[bookId]) {
            clearTimeout(saveTimeouts[bookId]);
            delete saveTimeouts[bookId];
            const prog = get().books[bookId]?.readingProgress;
            if (prog?.currentCfi) {
                void updateReadingProgressApi(bookId, {
                    current_cfi: prog.currentCfi,
                    progress_percent: prog.progressPercent ?? 0,
                    scale: prog.scale || 1,
                });
            }
        }
    },

    getReadingProgress: (bookId) => {
        return get().books[bookId]?.readingProgress || null;
    },

    updateRsvpProgress: () => {},
    getRsvpProgress: () => null
}));
