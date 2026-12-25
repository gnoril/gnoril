import { useEffect, useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    FiBook,
    FiBookmark,
    FiCpu,
    FiMessageCircle,
    FiPlus,
    FiSend,
    FiSettings,
    FiTrash2,
} from 'react-icons/fi';
import { Highlighter } from 'lucide-react';
import { ResearchPanel, type ResearchRunSummary } from '@/components/chat/ResearchPanel';
import {
    GLOBAL_CHAT_BOOK_ID,
    fetchBooks,
    fetchChatSessions,
    createChatSession,
    fetchChatMessages,
    type LibrarySearchChunk,
} from '@/services/api';
import { fetchWithAuth } from '@/stores/kratosAuthStore';
import { injectReadingFont, normalizeReadingFont, DEFAULT_READING_FONT } from '@/lib/readingFonts';
import { MarkdownRenderer } from '@/components/chat/MarkdownRenderer';
import { CitationPreview } from '@/components/chat/CitationPreview';
import {
    MentionAutocompleteInput,
    type MentionBookOption,
    type MentionCollectionOption,
} from '@/components/chat/MentionAutocompleteInput';

interface GlobalSession {
    id: string;
    title: string;
    updated_at?: string;
}

interface GlobalMessage {
    id: string;
    role: 'user' | 'assistant';
    content: string;
    citations?: LibrarySearchChunk[];
}

function normalizeInlineCitations(content: string): string {
    // Convert OpenAI/gpt-oss citation brackets like 【7†L1-L4】 to [7]
    return (content || '').replace(/【(\d+)[^】]*】/g, '[$1]');
}

function renumberCitations(content: string, citations: LibrarySearchChunk[] = []) {
    const normalized = normalizeInlineCitations(content || '');
    const map = new Map<number, number>();
    const ordered: LibrarySearchChunk[] = [];
    const text = normalized.replace(/\[(\d+)\]/g, (_, numStr) => {
        const orig = parseInt(numStr, 10);
        if (orig < 1 || orig > citations.length) return `[${orig}]`;
        if (!map.has(orig)) {
            map.set(orig, ordered.length + 1);
            ordered.push(citations[orig - 1]);
        }
        return `[${map.get(orig)}]`;
    });
    return {
        text,
        citations: ordered.length > 0 ? ordered : citations,
    };
}

function normalizeCitation(c: any, bookTitles?: Record<string, string>): LibrarySearchChunk {
    let text = c.content || c.text || '';
    let location = c.location || c.cfi_range || '';
    let xhtmlPath = c.xhtml_path || '';
    let chapterName = c.chapter_name || c.chapterName || '';
    let pageNumber = c.page_number || c.pageNumber;
    let bookId = c.book_id || c.bookId || '';
    let bookTitle = c.book_title || c.bookTitle || '';

    if (c.metadata_json) {
        try {
            const meta = JSON.parse(c.metadata_json);
            if (!text && meta.text) text = meta.text;
            if (!location && meta.location) location = meta.location;
            if (!chapterName && meta.chapter_name) chapterName = meta.chapter_name;
            if (!pageNumber && meta.page_number) pageNumber = meta.page_number;
            if (!bookId && meta.book_id) bookId = meta.book_id;
            if (!bookTitle && meta.book_title) bookTitle = meta.book_title;

            const coords = meta.coordinates;
            if (coords) {
                if (!location && coords.epub_cfi_start) location = coords.epub_cfi_start;
                if (!xhtmlPath && Array.isArray(coords.xhtml_paths) && coords.xhtml_paths[0]) {
                    xhtmlPath = coords.xhtml_paths[0];
                }
                if (!pageNumber && Array.isArray(coords.page_range) && coords.page_range[0]) {
                    pageNumber = coords.page_range[0];
                }
            }
        } catch {
            // ignore bad metadata_json
        }
    }

    // Fallback for historical search_library citations where id is "${book_id}_chunk_${n}"
    if (!bookId && typeof c.id === 'string' && c.id.includes('_chunk_')) {
        bookId = c.id.split('_chunk_')[0];
    }

    if (!bookTitle && bookId && bookTitles?.[bookId]) {
        bookTitle = bookTitles[bookId];
    }

    return {
        chunk_id: c.chunk_id || c.id,
        book_id: bookId,
        book_title: bookTitle || 'Book',
        chapter_name: chapterName,
        page_number: pageNumber,
        content: text,
        score: c.score,
        location: location || undefined,
        xhtml_path: xhtmlPath || undefined,
    };
}

function parseCitations(
    refsJson?: string | Record<string, string>,
    bookTitles?: Record<string, string>
): LibrarySearchChunk[] {
    if (!refsJson) return [];
    try {
        const parsed = typeof refsJson === 'string' ? JSON.parse(refsJson) : refsJson;
        if (Array.isArray(parsed)) return parsed.map((c) => normalizeCitation(c, bookTitles));
        return [];
    } catch {
        return [];
    }
}

export function GlobalChatPage() {
    const navigate = useNavigate();
    const [sessions, setSessions] = useState<GlobalSession[]>([]);
    const [researchRuns, setResearchRuns] = useState<ResearchRunSummary[]>([]);
    const [activeResearchRunId, setActiveResearchRunId] = useState<string | null>(null);
    const [newResearchSignal, setNewResearchSignal] = useState(0);
    const [chatMode, setChatMode] = useState<'chat' | 'research'>('chat');
    const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
    const [messages, setMessages] = useState<GlobalMessage[]>([]);
    const [bookTitles, setBookTitles] = useState<Record<string, string>>({});
    const [libraryBooks, setLibraryBooks] = useState<MentionBookOption[]>([]);
    const [collections, setCollections] = useState<MentionCollectionOption[]>([]);
    const [readingFont, setReadingFont] = useState<string>(DEFAULT_READING_FONT);
    const [input, setInput] = useState('');
    const [loading, setLoading] = useState(false);
    const [selectedChunk, setSelectedChunk] = useState<LibrarySearchChunk | null>(null);
    const bottomRef = useRef<HTMLDivElement>(null);

    // Load book title lookup + dedicated global chat sessions
    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const [booksRes, sessionsRes, runsRes, colsRes, settingsRes] = await Promise.all([
                    fetchBooks().catch(() => ({ books: [] })),
                    fetchChatSessions(GLOBAL_CHAT_BOOK_ID),
                    fetchWithAuth('/research/runs')
                        .then((r) => (r.ok ? r.json() : { runs: [] }))
                        .catch(() => ({ runs: [] })),
                    fetchWithAuth('/collections')
                        .then((r) => (r.ok ? r.json() : { collections: [] }))
                        .catch(() => ({ collections: [] })),
                    fetchWithAuth('/settings')
                        .then((r) => (r.ok ? r.json() : null))
                        .catch(() => null),
                ]);
                if (cancelled) return;
                const savedFont = settingsRes?.reader_config?.fontFamily || settingsRes?.reader_config_json?.fontFamily;
                const normalizedFont = normalizeReadingFont(typeof savedFont === 'string' ? savedFont : undefined);
                setReadingFont(normalizedFont);
                injectReadingFont(document, normalizedFont).catch(() => {});
                const map: Record<string, string> = {};
                const bookOpts: MentionBookOption[] = [];
                for (const b of booksRes.books || []) {
                    if (b.id && b.title) {
                        map[b.id] = b.title;
                        if (b.id !== GLOBAL_CHAT_BOOK_ID) {
                            bookOpts.push({ id: b.id, title: b.title, author: b.author });
                        }
                    }
                }
                setBookTitles(map);
                setLibraryBooks(bookOpts);
                if (Array.isArray(colsRes?.collections)) {
                    setCollections(colsRes.collections);
                }

                const list: GlobalSession[] = sessionsRes.sessions || [];
                setSessions(list);
                if (list.length > 0) {
                    setActiveSessionId(list[0].id);
                }

                const rList: ResearchRunSummary[] = runsRes.runs || [];
                setResearchRuns(rList);
                if (rList.length > 0) {
                    setActiveResearchRunId(rList[0].id);
                }
            } catch (err) {
                console.error('Failed to load global chat sessions:', err);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, []);

    // Load messages when active session changes
    useEffect(() => {
        if (!activeSessionId) {
            setMessages([]);
            return;
        }
        let cancelled = false;
        (async () => {
            try {
                const res = await fetchChatMessages(activeSessionId);
                if (cancelled) return;
                const loaded: GlobalMessage[] = (res.messages || []).map((m: any) => ({
                    id: m.id,
                    role: m.role === 'user' ? 'user' : 'assistant',
                    content: m.content || '',
                    citations: parseCitations(m.refs_json || m.refsJson, bookTitles),
                }));
                setMessages(loaded);
            } catch (err) {
                console.error('Failed to load messages:', err);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [activeSessionId, bookTitles]);

    useEffect(() => {
        bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages]);

    // Keyboard shortcuts: Cmd/Ctrl+N for new session in active mode, Cmd/Ctrl+Shift+N for new research brief
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
            if (e.key.toLowerCase() !== 'n') return;
            e.preventDefault();
            if (e.shiftKey || chatMode === 'research') {
                setChatMode('research');
                setActiveResearchRunId(null);
                setSelectedChunk(null);
                setNewResearchSignal((n) => n + 1);
            } else {
                createChatSession(GLOBAL_CHAT_BOOK_ID, 'New Library Chat')
                    .then((session) => {
                        setSessions((prev) => [session, ...prev]);
                        setActiveSessionId(session.id);
                        setMessages([]);
                        setSelectedChunk(null);
                    })
                    .catch((err) => console.error('Failed to create global chat session:', err));
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [chatMode]);

    const refreshResearchRuns = async (selectId?: string) => {
        try {
            const res = await fetchWithAuth('/research/runs');
            if (!res.ok) return;
            const data = await res.json();
            const list: ResearchRunSummary[] = data.runs || [];
            setResearchRuns(list);
            if (selectId) {
                setActiveResearchRunId(selectId);
            }
        } catch {
            // ignore
        }
    };

    const handleNewResearch = () => {
        setActiveResearchRunId(null);
        setSelectedChunk(null);
        setNewResearchSignal((n) => n + 1);
    };

    const handleDeleteResearchRun = async (runId: string, e: React.MouseEvent) => {
        e.stopPropagation();
        try {
            await fetchWithAuth(`/research/runs/${encodeURIComponent(runId)}`, { method: 'DELETE' });
            setResearchRuns((prev) => {
                const remaining = prev.filter((r) => r.id !== runId);
                if (activeResearchRunId === runId) {
                    if (remaining.length > 0) {
                        setActiveResearchRunId(remaining[0].id);
                    } else {
                        handleNewResearch();
                    }
                }
                return remaining;
            });
        } catch {
            // ignore
        }
    };

    const handleNewSession = async () => {
        try {
            const session = await createChatSession(GLOBAL_CHAT_BOOK_ID, 'New Library Chat');
            setSessions((prev) => [session, ...prev]);
            setActiveSessionId(session.id);
            setMessages([]);
            setSelectedChunk(null);
        } catch (err) {
            console.error('Failed to create global chat session:', err);
        }
    };

    const handleSend = async () => {
        const query = input.trim();
        if (!query || loading) return;

        setInput('');
        setLoading(true);

        try {
            let sessionId = activeSessionId;
            if (!sessionId) {
                const title = query.slice(0, 40) + (query.length > 40 ? '...' : '');
                const session = await createChatSession(GLOBAL_CHAT_BOOK_ID, title);
                setSessions((prev) => [session, ...prev]);
                sessionId = session.id;
                setActiveSessionId(session.id);
            }

            const userMsg: GlobalMessage = {
                id: crypto.randomUUID(),
                role: 'user',
                content: query,
            };
            const assistantMsgId = crypto.randomUUID();
            setMessages((prev) => [
                ...prev,
                userMsg,
                { id: assistantMsgId, role: 'assistant', content: '', citations: [] },
            ]);

            const response = await fetchWithAuth('/chat/stream', {
                method: 'POST',
                body: JSON.stringify({
                    session_id: sessionId,
                    book_id: GLOBAL_CHAT_BOOK_ID,
                    query,
                    user_message_id: userMsg.id,
                    user_message_text: query,
                    user_refs_json: '[]',
                    assistant_message_id: assistantMsgId,
                }),
            });

            if (!response.ok || !response.body) {
                throw new Error(`Chat stream failed: ${response.status} ${response.statusText}`);
            }

            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            let targetContent = '';
            let displayedContent = '';
            let streamDone = false;
            let citations: LibrarySearchChunk[] = [];

            const drainLoop = () => {
                if (displayedContent.length < targetContent.length) {
                    const remaining = targetContent.length - displayedContent.length;
                    // Drain smoothly letter-by-letter, speeding up slightly if buffer grows large
                    const step = remaining > 200 ? 8 : remaining > 80 ? 4 : remaining > 25 ? 2 : 1;
                    displayedContent = targetContent.slice(0, displayedContent.length + step);
                    setMessages((prev) =>
                        prev.map((m) =>
                            m.id === assistantMsgId ? { ...m, content: displayedContent } : m
                        )
                    );
                    requestAnimationFrame(drainLoop);
                } else if (!streamDone) {
                    requestAnimationFrame(drainLoop);
                }
            };
            requestAnimationFrame(drainLoop);

            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split('\n');
                buffer = lines.pop() || '';

                for (const rawLine of lines) {
                    const line = rawLine.trim();
                    if (!line.startsWith('data:')) continue;
                    const payload = line.slice(5).trim();
                    if (!payload || payload === '[DONE]') continue;

                    try {
                        const evt = JSON.parse(payload);
                        if (evt.done) continue;
                        if (evt.error) {
                            targetContent += evt.error;
                            continue;
                        }
                        if (typeof evt.delta === 'string') {
                            targetContent += evt.delta;
                        }
                        if (Array.isArray(evt.references)) {
                            citations = evt.references.map((c: any) => normalizeCitation(c, bookTitles));
                            setMessages((prev) =>
                                prev.map((m) =>
                                    m.id === assistantMsgId ? { ...m, citations } : m
                                )
                            );
                        }
                    } catch {
                        // ignore non-JSON SSE keepalives
                    }
                }
            }
            streamDone = true;
            // Ensure final characters finish rendering cleanly
            if (displayedContent.length < targetContent.length) {
                setMessages((prev) =>
                    prev.map((m) =>
                        m.id === assistantMsgId ? { ...m, content: targetContent } : m
                    )
                );
            }
        } catch (err) {
            console.error('Global chat search failed:', err);
            setMessages((prev) => [
                ...prev,
                {
                    id: crypto.randomUUID(),
                    role: 'assistant',
                    content: 'Something went wrong while chatting with the agent.',
                },
            ]);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="h-screen bg-background text-foreground flex overflow-hidden">
            <style>{`.scrollbar-none::-webkit-scrollbar { display: none; } .scrollbar-none { scrollbar-width: none; -ms-overflow-style: none; }`}</style>
            {/* Left App Sidebar */}
            <aside className="w-[clamp(140px,14vw,220px)] border-r border-border bg-background flex flex-col shrink-0">
                <div className="h-14 flex items-center justify-center px-4 gap-2.5">
                    <img
                        src="./gnoril.png"
                        alt="Gnoril Logo"
                        className="h-7 w-auto cursor-pointer dark:invert"
                        onClick={() => navigate('/dashboard')}
                    />
                    <h1 className="text-base font-bold tracking-tight">gnoril</h1>
                </div>

                <nav className="flex-1 py-3 px-2 flex flex-col min-h-0 overflow-hidden">
                    <div className="space-y-1 shrink-0">
                        <div className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-md text-sm font-medium bg-primary/10 text-primary">
                            <span className="flex items-center gap-3">
                                <FiMessageCircle className="w-4 h-4 shrink-0" />
                                <span>Chat</span>
                            </span>
                            <button
                                onClick={handleNewSession}
                                className="p-0.5 rounded hover:bg-primary/20 text-primary transition-colors"
                                title="New Library Chat"
                            >
                                <FiPlus className="w-3.5 h-3.5" />
                            </button>
                        </div>
                        <button
                            onClick={() => navigate('/dashboard')}
                            className="w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium text-muted-foreground hover:bg-muted/30 hover:text-foreground transition-colors"
                        >
                            <FiBook className="w-4 h-4 shrink-0" />
                            <span>Library</span>
                        </button>
                        <button
                            onClick={() => navigate('/highlights')}
                            className="w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium text-muted-foreground hover:bg-muted/30 hover:text-foreground transition-colors"
                        >
                            <Highlighter className="w-4 h-4 shrink-0" />
                            <span>Highlights</span>
                        </button>
                        <button
                            onClick={() => navigate('/bookmarks')}
                            className="w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium text-muted-foreground hover:bg-muted/30 hover:text-foreground transition-colors"
                        >
                            <FiBookmark className="w-4 h-4 shrink-0" />
                            <span>Bookmarks</span>
                        </button>
                        <button
                            onClick={() => navigate('/processing')}
                            className="w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium text-muted-foreground hover:bg-muted/30 hover:text-foreground transition-colors"
                        >
                            <FiCpu className="w-4 h-4 shrink-0" />
                            <span>Processing</span>
                        </button>
                    </div>

                    {/* Global Chat / Research History */}
                    <div className="mt-4 pt-3 border-t border-border/50 flex-1 flex flex-col min-h-0">
                        <div className="flex items-center justify-between px-2 mb-1.5 shrink-0">
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70">
                                {chatMode === 'research' ? 'Research Briefs' : 'History'}
                            </span>
                            <button
                                onClick={chatMode === 'research' ? handleNewResearch : handleNewSession}
                                className="p-0.5 rounded text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors"
                                title={chatMode === 'research' ? 'New Research Brief' : 'New Library Chat'}
                            >
                                <FiPlus className="w-3 h-3" />
                            </button>
                        </div>
                        <div className="flex-1 overflow-y-auto space-y-0.5 scrollbar-none">
                            {chatMode === 'research' ? (
                                researchRuns.length === 0 ? (
                                    <p className="text-[11px] text-muted-foreground/60 px-2 py-1.5">
                                        No research briefs yet.
                                    </p>
                                ) : (
                                    researchRuns.map((r) => (
                                        <div
                                            key={r.id}
                                            role="button"
                                            tabIndex={0}
                                            onClick={() => {
                                                setActiveResearchRunId(r.id);
                                                setSelectedChunk(null);
                                            }}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter' || e.key === ' ') {
                                                    e.preventDefault();
                                                    setActiveResearchRunId(r.id);
                                                    setSelectedChunk(null);
                                                }
                                            }}
                                            className={`group w-full flex items-center justify-between gap-1 text-left px-2.5 py-1.5 rounded-md text-xs transition-colors cursor-pointer ${
                                                activeResearchRunId === r.id
                                                    ? 'bg-muted/60 text-foreground font-medium'
                                                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/30'
                                            }`}
                                        >
                                            <span className="truncate flex-1">{r.title || 'Research Brief'}</span>
                                            <button
                                                type="button"
                                                onClick={(e) => handleDeleteResearchRun(r.id, e)}
                                                className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-muted-foreground hover:text-destructive transition-opacity shrink-0"
                                                title="Delete brief"
                                            >
                                                <FiTrash2 className="w-3 h-3" />
                                            </button>
                                        </div>
                                    ))
                                )
                            ) : sessions.length === 0 ? (
                                <p className="text-[11px] text-muted-foreground/60 px-2 py-1.5">
                                    No chats yet.
                                </p>
                            ) : (
                                sessions.map((s) => (
                                    <button
                                        key={s.id}
                                        onClick={() => {
                                            setActiveSessionId(s.id);
                                            setSelectedChunk(null);
                                        }}
                                        className={`w-full text-left px-2.5 py-1.5 rounded-md text-xs truncate transition-colors ${
                                            activeSessionId === s.id
                                                ? 'bg-muted/60 text-foreground font-medium'
                                                : 'text-muted-foreground hover:text-foreground hover:bg-muted/30'
                                        }`}
                                    >
                                        {s.title || 'Untitled Chat'}
                                    </button>
                                ))
                            )}
                        </div>
                    </div>
                </nav>

                <div className="p-2">
                    <button
                        onClick={() => navigate('/settings')}
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium text-muted-foreground hover:bg-muted/30 hover:text-foreground transition-colors"
                    >
                        <FiSettings className="w-4 h-4 shrink-0" />
                        <span>Settings</span>
                    </button>
                </div>
            </aside>

            {/* Main Chat Area */}
            <main className="flex-1 flex flex-col min-w-0">
                <div className="shrink-0 flex items-center justify-center pt-3 pb-1 px-4">
                    <div className="inline-flex items-center gap-1 p-1 rounded-lg border border-border bg-muted/30">
                        <button
                            type="button"
                            onClick={() => setChatMode('chat')}
                            className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                                chatMode === 'chat'
                                    ? 'bg-background text-foreground shadow-sm'
                                    : 'text-muted-foreground hover:text-foreground'
                            }`}
                        >
                            Chat
                        </button>
                        <button
                            type="button"
                            onClick={() => setChatMode('research')}
                            className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                                chatMode === 'research'
                                    ? 'bg-background text-foreground shadow-sm'
                                    : 'text-muted-foreground hover:text-foreground'
                            }`}
                        >
                            Research
                        </button>
                    </div>
                </div>
                <div className={chatMode === 'research' ? 'flex-1 flex min-h-0 overflow-hidden' : 'hidden'}>
                    <ResearchPanel
                        activeRunId={activeResearchRunId}
                        newRunSignal={newResearchSignal}
                        onRunSaved={(runId) => refreshResearchRuns(runId)}
                        onPreviewChunk={(chunk) => setSelectedChunk(chunk)}
                        onOpenBook={(bookId, jumpToCfi) =>
                            navigate(`/book/${bookId}`, jumpToCfi ? { state: { jumpToCfi } } : undefined)
                        }
                    />
                </div>
                {chatMode !== 'research' && (messages.length === 0 ? (
                    <div className="flex-1 flex flex-col items-center justify-center p-6">
                        <div className="w-full max-w-6xl flex flex-col items-center text-center space-y-5">
                            <img
                                src="./gnoril.png"
                                alt="Gnoril"
                                className="w-16 h-16 object-contain opacity-80 dark:invert"
                            />
                            <div className="space-y-1">
                                <p className="text-base font-medium text-foreground/85">
                                    Ask across your entire library
                                </p>
                                <p className="text-xs text-muted-foreground/80">
                                    Search facts across your books and preview cited passages on the right.
                                </p>
                            </div>
                            <form
                                onSubmit={(e) => {
                                    e.preventDefault();
                                    handleSend();
                                }}
                                className="relative w-full"
                            >
                                <MentionAutocompleteInput
                                    autoFocus
                                    value={input}
                                    onChange={setInput}
                                    onSubmit={handleSend}
                                    books={libraryBooks}
                                    collections={collections}
                                    placeholder="Ask a question across your books… (@ book, # collection)"
                                    className="w-full pl-4 pr-12 py-3 rounded-xl bg-muted/25 border border-border text-sm focus:outline-none focus:border-primary/50"
                                />
                                <button
                                    type="submit"
                                    disabled={!input.trim() || loading}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 p-2 rounded-lg bg-primary text-primary-foreground disabled:opacity-40 hover:opacity-90 transition-opacity"
                                    title="Send"
                                >
                                    <FiSend className="w-4 h-4" />
                                </button>
                            </form>
                        </div>
                    </div>
                ) : (
                    <>
                        <div className="flex-1 overflow-y-auto p-6 scrollbar-none">
                            <div className="max-w-6xl mx-auto w-full space-y-4">
                            {messages.map((msg) => {
                                const renumbered =
                                    msg.role === 'assistant'
                                        ? renumberCitations(msg.content, msg.citations || [])
                                        : { text: msg.content, citations: msg.citations || [] };
                                return (
                                <div
                                    key={msg.id}
                                    className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                                >
                                    <div
                                        style={msg.role === 'assistant' ? { fontFamily: readingFont } : undefined}
                                        className={`max-w-[85%] leading-relaxed ${
                                            msg.role === 'user'
                                                ? 'rounded-xl px-4 py-2.5 text-sm bg-primary text-primary-foreground'
                                                : 'py-1.5 text-[15px] text-foreground'
                                        }`}
                                    >
                                        {msg.role === 'assistant' ? (
                                            msg.content ? (
                                                <>
                                                    <MarkdownRenderer
                                                        content={renumbered.text}
                                                        references={renumbered.citations.map((_, idx) => ({ location: String(idx) }))}
                                                        onNavigate={(loc) => {
                                                            const idx = parseInt(loc, 10);
                                                            const target = renumbered.citations[idx];
                                                            if (target) setSelectedChunk(target);
                                                        }}
                                                    />
                                                    {loading && msg.id === messages[messages.length - 1]?.id && (
                                                        <span className="inline-block w-1.5 h-3.5 ml-1 bg-primary/70 align-middle animate-pulse rounded-sm" />
                                                    )}
                                                </>
                                            ) : loading && msg.id === messages[messages.length - 1]?.id ? (
                                                <div className="flex items-center gap-1.5 py-1">
                                                    <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground/70 animate-bounce [animation-delay:-0.3s]" />
                                                    <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground/70 animate-bounce [animation-delay:-0.15s]" />
                                                    <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground/70 animate-bounce" />
                                                </div>
                                            ) : null
                                        ) : (
                                            msg.content
                                        )}
                                    </div>
                                    {renumbered.citations.length > 0 && (
                                        <div className="flex flex-wrap gap-1.5 mt-2 max-w-[85%]">
                                            {renumbered.citations.map((c, idx) => {
                                                const active =
                                                    selectedChunk?.chunk_id === c.chunk_id &&
                                                    selectedChunk?.content === c.content;
                                                return (
                                                    <button
                                                        key={c.chunk_id || idx}
                                                        onClick={() => setSelectedChunk(c)}
                                                        className={`text-[11px] px-2.5 py-1 rounded-md border transition-colors text-left ${
                                                            active
                                                                ? 'bg-primary/15 border-primary/50 text-primary font-medium'
                                                                : 'bg-background border-border text-muted-foreground hover:text-foreground hover:bg-muted/30'
                                                        }`}
                                                    >
                                                        [{idx + 1}] {c.book_title}
                                                        {c.chapter_name ? ` · ${c.chapter_name}` : ''}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                                );
                            })}
                            {loading && (
                                <div className="text-xs text-muted-foreground">Searching across your library...</div>
                            )}
                            <div ref={bottomRef} />
                            </div>
                        </div>

                        <div className="px-6 py-5 shrink-0">
                            <form
                                onSubmit={(e) => {
                                    e.preventDefault();
                                    handleSend();
                                }}
                                className="relative max-w-6xl mx-auto"
                            >
                                <MentionAutocompleteInput
                                    autoFocus
                                    value={input}
                                    onChange={setInput}
                                    onSubmit={handleSend}
                                    books={libraryBooks}
                                    collections={collections}
                                    placeholder="Ask a question across your books… (@ book, # collection)"
                                    className="w-full pl-5 pr-14 py-4 rounded-xl bg-muted/25 border border-border text-[15px] focus:outline-none focus:border-primary/50"
                                />
                                <button
                                    type="submit"
                                    disabled={!input.trim() || loading}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 p-2 rounded-lg bg-primary text-primary-foreground disabled:opacity-40 hover:opacity-90 transition-opacity"
                                    title="Send"
                                >
                                    <FiSend className="w-4 h-4" />
                                </button>
                            </form>
                        </div>
                    </>
                ))}
            </main>

            {/* Right-hand Embedded Book Region Preview */}
            {selectedChunk && (
                <CitationPreview
                    chunk={selectedChunk}
                    onClose={() => setSelectedChunk(null)}
                    onOpenBook={(bookId) => {
                        const jumpTarget =
                            selectedChunk.location ||
                            (selectedChunk.page_number ? String(selectedChunk.page_number) : undefined);
                        navigate(`/book/${bookId}`, jumpTarget ? { state: { jumpToCfi: jumpTarget } } : undefined);
                    }}
                />
            )}
        </div>
    );
}
