import React, { useState, useEffect } from 'react';
import { useBookStore, useUIStore } from '@/stores';

import type { TOCItem } from '@/types/book';
import type { Annotation } from '@/types/annotation';
import type { Message } from '@/types/chat';
import { generateUUID } from '@/lib/utils';
import { fetchWithAuth } from '@/services/api';
import { ChatView } from './ChatView';
import { HighlightsView } from './HighlightsView';
import { MessageSquare, Highlighter, Eye, EyeOff } from 'lucide-react';

interface ChatSidebarProps {
    isOpen: boolean;
    onClose: () => void;
    // Selection props
    selectedSegments: { text: string; cfiRange: string }[];
    onRemoveSegment: (index: number) => void;
    onClearSegments: () => void;

    // Core Data
    toc: TOCItem[];
    annotations: Annotation[];
    bookKey: string;
    availableBooks?: {
        id: string;
        title: string;
        lastOpened: number;
        author?: string;
        isbn?: string;
        coverImage?: string;
    }[];

    // Navigation Callbacks
    width?: number;
    onNavigate?: (cfiRange: string, snippet?: string) => void;
    onSwitchBook?: (bookId: string, context?: { type: 'note' | 'highlight'; id?: string }) => void;

    // Routing Props (Controlled State)
    currentSessionId?: string | null;
    viewMode?: 'chat' | 'highlights';

    // Route Change Callbacks
    onSessionChange?: (sessionId: string) => void;
    onViewModeChange?: (mode: 'chat' | 'highlights') => void;
}

export const ChatSidebar: React.FC<ChatSidebarProps> = ({
    isOpen,
    selectedSegments,
    onClearSegments,
    toc,
    annotations,
    width = 400,
    onNavigate,
    bookKey,
    availableBooks = [],
    onSwitchBook,
    currentSessionId: urlSessionId,
    viewMode: urlViewMode,
    onSessionChange,
    onViewModeChange
}) => {

    // --- Store Hooks ---
    const {
        createSession,
        addMessage,
        addLocalMessage,
        updateChatSession,
        deleteChatSession,
        setCurrentSessionId,
        loadBookData,
    } = useBookStore();

    const {
        viewMode: storeViewMode,
        setViewMode,
    } = useUIStore();



    // --- State Resolution ---

    const effectiveBookId = bookKey || 'default-book';

    // Load book data (sessions) when book changes
    useEffect(() => {
        if (effectiveBookId) {
            loadBookData(effectiveBookId);
        }
    }, [effectiveBookId, loadBookData]);

    // Priority: URL Prop > Store State > Default
    const effectiveViewMode = urlViewMode || (storeViewMode === 'highlights' ? 'highlights' : 'chat');

    const [currentSessionIdLocal, setCurrentSessionIdLocal] = useState<string | null>(null);
    const [spoilerFree, setSpoilerFree] = useState<boolean>(false);
    const effectiveSessionId = urlSessionId || currentSessionIdLocal;

    // Data Selection - Subscribe directly to session messages for reactivity
    const sessions = useBookStore(state => state.books[effectiveBookId]?.chatSessions) || [];

    // Direct subscription to current session's messages for reactive streaming updates
    // Use the session's actual messages array to maintain stable reference
    const currentSession = sessions.find(s => s.id === effectiveSessionId);
    const messages = (currentSession?.messages || []) as Message[];

    // Trigger message fetch when session changes (setCurrentSessionId fetches from API if empty)
    useEffect(() => {
        if (effectiveBookId && effectiveSessionId) {
            setCurrentSessionId(effectiveBookId, effectiveSessionId);
        }
    }, [effectiveBookId, effectiveSessionId, setCurrentSessionId]);

    // --- Handlers ---

    const handleSetViewMode = (mode: 'chat' | 'highlights') => {
        setViewMode(mode);
        if (onViewModeChange) onViewModeChange(mode);
    };

    const handleSetSessionId = (id: string | null) => {
        setCurrentSessionIdLocal(id);
        if (onSessionChange && id) onSessionChange(id);
    }

    const createNewSession = async () => {
        try {
            const newSession = await createSession(effectiveBookId, 'New Chat');
            handleSetSessionId(newSession.id);
            return newSession;
        } catch (e) {
            console.error("Failed to create new session", e);
        }
    }

    // Chat Message Handler
    const handleSendMessage = async (text: string, _images: string[], segments: { text: string; cfiRange: string }[], refs: Record<string, string>) => {
        let activeId = effectiveSessionId;

        // 1. Create Session if needed
        if (!activeId || !sessions.find(s => s.id === activeId)) {
            const newSession = await createNewSession();
            if (!newSession) return;
            activeId = newSession.id;
        }

        // 2. Add User Message
        const userMsg: Message = {
            id: generateUUID(),
            role: 'user',
            content: text,
            refs: refs || {},
            segments: segments.length > 0 ? segments : undefined
        };

        if (selectedSegments.length > 0) {
            onClearSegments();
        }

        // 3. Update session title to first message (if this is the first message)
        // 3. Update session title to first message (if this is the first message)
        // Use activeId to find session, but if we just created it, sessions array might be stale.
        // We know if we created 'newSession' it is empty.
        const sessionToUpdate = sessions.find(s => s.id === activeId);
        // If we just created it (and activeId matches), we assume it's empty.
        // Or if we can't find it (stale), but we have activeId, and it's a new chat flow.

        // Better check: If we created a new session above, or if the current session has no messages.
        const isNewSession = !sessionToUpdate || !sessionToUpdate.messages || sessionToUpdate.messages.length === 0;

        if (isNewSession) {
            // Truncate to 50 chars for title - use first message as temporary title
            // The AI service will generate a better title after the first response
            const title = text.length > 50 ? text.substring(0, 47) + '...' : text;
            await updateChatSession(effectiveBookId, activeId, { title });
        }

        // 4. Update Store (Optimistic)
        await addMessage(effectiveBookId, activeId, userMsg);

        // 4. Call Streaming API
        try {

            // Create initial assistant message placeholder (use addLocalMessage to preserve client-generated ID)
            const assistantMsgId = generateUUID();
            const initialAssistantMsg: Message = {
                id: assistantMsgId,
                role: 'assistant',
                content: '', // Empty initially
                refs: {},
                isStreaming: true
            };
            addLocalMessage(effectiveBookId, activeId!, initialAssistantMsg);

            // Build the full query with all context included
            let fullQuery = text;
            const contextBlocks: string[] = [];

            // Add selected text segments
            if (segments.length > 0) {
                const selectedTextBlock = segments.map(s => s.text).join('\n');
                contextBlocks.push(`[Selected Text from Book]\n${selectedTextBlock}\n[End Selected Text]`);
            }

            // Expand tag references to full content
            // refs format: { "@ShortText...": "cfiRange", "#ChapterName": "href", "%NoteName": "noteId", "&BookName": "bookId" }
            if (refs && Object.keys(refs).length > 0) {
                const expandedRefs: string[] = [];

                for (const [tagText, refValue] of Object.entries(refs)) {
                    const tagType = tagText.charAt(0);

                    if (tagType === '@') {
                        // Highlight - find by cfiRange
                        const highlight = annotations.find(a => a.cfiRange === refValue);
                        if (highlight && highlight.text) {
                            expandedRefs.push(`[Referenced Highlight]\n"${highlight.text}"\n[End Highlight]`);
                        }
                    } else if (tagType === '#') {
                        // Chapter - find by href in TOC
                        const findChapter = (items: TOCItem[]): TOCItem | undefined => {
                            for (const item of items) {
                                if (item.href === refValue) return item;
                                if (item.subitems) {
                                    const found = findChapter(item.subitems);
                                    if (found) return found;
                                }
                            }
                            return undefined;
                        };
                        const chapter = findChapter(toc);
                        if (chapter) {
                            expandedRefs.push(`[Referenced Chapter: ${chapter.label}]`);
                        }
                    } else if (tagType === '&') {
                        // Book - find in availableBooks
                        const book = availableBooks.find(b => b.id === refValue);
                        if (book) {
                            expandedRefs.push(`[Referenced Book: ${book.title}${book.author ? ` by ${book.author}` : ''}]`);
                        }
                    }
                }

                if (expandedRefs.length > 0) {
                    contextBlocks.push(expandedRefs.join('\n\n'));
                }
            }

            // Combine context with query
            if (contextBlocks.length > 0) {
                fullQuery = `${contextBlocks.join('\n\n')}\n\nQuestion: ${text}`;
            }

            console.log('[Chat] Sending message to stream:', { activeId, effectiveBookId, queryLength: fullQuery.length, hasRefs: Object.keys(refs || {}).length > 0 });

            // Fetch with streaming (use fetchWithAuth to include credentials)
            const response = await fetchWithAuth('/chat/stream', {
                method: 'POST',
                body: JSON.stringify({
                    session_id: activeId,
                    book_id: effectiveBookId,
                    query: fullQuery,
                    user_message_id: userMsg.id,
                    user_message_text: text,
                    user_refs_json: JSON.stringify(refs || {}),
                    assistant_message_id: assistantMsgId,
                    spoiler_free: spoilerFree
                })
            });

            if (!response.ok || !response.body) {
                console.error('Chat stream failed:', {
                    status: response.status,
                    statusText: response.statusText,
                    hasBody: !!response.body,
                    url: response.url
                });
                throw new Error(`Failed to fetch response: ${response.status} ${response.statusText}`);
            }

            console.log('Chat stream started, reading response body...');
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let accumulatedContent = '';
            let currentReferences: any[] = [];

            // Buffer for incomplete lines
            let buffer = '';

            while (true) {
                const { value, done } = await reader.read();
                if (done) break;

                const chunk = decoder.decode(value, { stream: true });
                buffer += chunk;
                const lines = buffer.split('\n');

                // Keep the last line in the buffer as it might be incomplete
                // If the chunk ended with \n, the last element is empty string, which is fine to keep as buffer
                buffer = lines.pop() || '';

                for (const line of lines) {
                    if (line.startsWith('data: ')) {
                        try {
                            const jsonStr = line.slice(6);
                            if (jsonStr.trim() === '{"done": true}') continue;

                            const data = JSON.parse(jsonStr);

                            if (data.error) {
                                throw new Error(data.error);
                            }

                            if (data.delta) {
                                accumulatedContent += data.delta;
                                useBookStore.getState().updateMessage(effectiveBookId, activeId!, assistantMsgId, {
                                    content: accumulatedContent
                                });
                            }

                            if (data.references) {
                                // Extract useful info from metadata without storing the massive JSON
                                const newRefs = data.references.map((ref: any) => {
                                    let text = '';
                                    let location: string | undefined;
                                    try {
                                        if (ref.metadata_json) {
                                            const meta = JSON.parse(ref.metadata_json);
                                            // Extract a text snippet (first 100 chars)
                                            if (meta.text) text = meta.text.substring(0, 150) + (meta.text.length > 150 ? '...' : '');
                                            // Where to jump when the citation is clicked
                                            const coords = meta.coordinates || {};
                                            if (Array.isArray(coords.page_range) && coords.page_range[0]) {
                                                location = `page_${coords.page_range[0]}`;
                                            } else if (coords.epub_cfi_start) {
                                                location = coords.epub_cfi_start;
                                            }
                                        }
                                    } catch (e) {
                                        // Ignore metadata parse error
                                    }
                                    return {
                                        id: ref.id,
                                        score: ref.score,
                                        text: text,
                                        location,
                                    };
                                });

                                currentReferences = [...currentReferences, ...newRefs];

                                // Update message with structured references
                                // Note: We need to cast or update type definition. For now using any or extending type.
                                useBookStore.getState().updateMessage(effectiveBookId, activeId!, assistantMsgId, {
                                    references: currentReferences
                                } as any);
                            }

                        } catch (e) {
                            console.warn("Failed to parse SSE line:", line, e);
                        }
                    }
                }
            }

            // Stream complete - turn off cursor
            useBookStore.getState().updateMessage(effectiveBookId, activeId!, assistantMsgId, {
                isStreaming: false
            } as any);

            // Refresh book data to get the auto-generated title from backend
            useBookStore.getState().loadBookData(effectiveBookId);

        } catch (error) {
            console.error("Chat API Error:", error);
            const errorMsg: Message = {
                id: generateUUID(),
                role: 'assistant',
                content: "I'm having trouble connecting to the knowledge base right now. Please try again later."
            };
            await addMessage(effectiveBookId, activeId!, errorMsg);
        }
    };

    // --- Render ---

    return (
        <div
            className={`shrink-0 text-foreground flex flex-col h-full transition-[width,opacity] duration-300 ease-in-out overflow-hidden border-l border-foreground/5 bg-background ${isOpen ? 'opacity-100' : 'w-0 opacity-0 border-none'}`}
            style={{ width: isOpen ? width : 0 }}
        >
            {/* Main Navigation Toggles */}
            <div className="flex items-center gap-1 p-2 border-b border-border bg-background shrink-0 justify-center">
                <button
                    onClick={() => handleSetViewMode('chat')}
                    className={`flex-1 flex items-center justify-center gap-2 py-1.5 px-2 rounded-md text-xs font-medium transition-colors ${effectiveViewMode === 'chat' ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'}`}
                >
                    <MessageSquare size={14} />
                    Chat
                </button>
                <button
                    onClick={() => handleSetViewMode('highlights')}
                    className={`flex-1 flex items-center justify-center gap-2 py-1.5 px-2 rounded-md text-xs font-medium transition-colors ${effectiveViewMode === 'highlights' ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'}`}
                >
                    <Highlighter size={14} />
                    Highlights
                </button>
                <button
                    onClick={() => setSpoilerFree((prev) => !prev)}
                    aria-pressed={spoilerFree}
                    title={
                        spoilerFree
                            ? 'Spoiler-Free ON: restricting chat answers to your current reading position'
                            : 'Spoiler-Free OFF: click to restrict chat answers to your current reading position'
                    }
                    className={`flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-md text-xs font-medium transition-colors shrink-0 ${
                        spoilerFree
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'
                    }`}
                >
                    {spoilerFree ? <EyeOff size={14} /> : <Eye size={14} />}
                    <span className="hidden sm:inline">No Spoilers</span>
                </button>
            </div>

            {/* Content Area */}
            <div className="flex-1 min-h-0 overflow-hidden relative flex flex-col">
                {effectiveViewMode === 'highlights' ? (
                    <HighlightsView
                        annotations={annotations}
                        toc={toc}
                        onNavigate={onNavigate}
                    />
                ) : (
                    <ChatView
                        messages={messages}
                        sessions={sessions}
                        currentSessionId={effectiveSessionId}

                        // Data
                        toc={toc}
                        annotations={annotations}
                        notes={[]}
                        availableBooks={availableBooks}
                        bookId={effectiveBookId}

                        // Selection
                        initialSelectedSegments={selectedSegments}

                        // Handlers
                        onSendMessage={handleSendMessage}
                        onSessionChange={handleSetSessionId}
                        onNewSession={createNewSession}
                        onDeleteAllSessions={() => {
                            sessions.forEach(s => deleteChatSession(effectiveBookId, s.id));
                            handleSetSessionId(null);
                        }}

                        // Navigation
                        onNavigate={onNavigate || (() => { })}
                        onSwitchBook={onSwitchBook || (() => { })}
                        onOpenNote={() => { }}
                    />
                )}
            </div>
        </div>
    );
};
