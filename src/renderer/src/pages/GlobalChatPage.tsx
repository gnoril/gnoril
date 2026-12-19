import { useEffect, useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    FiBook,
    FiBookmark,
    FiCpu,
    FiMessageSquare,
    FiPlus,
    FiSend,
    FiSettings,
    FiExternalLink,
    FiX,
} from 'react-icons/fi';
import {
    GLOBAL_CHAT_BOOK_ID,
    fetchChatSessions,
    createChatSession,
    fetchChatMessages,
    type LibrarySearchChunk,
} from '@/services/api';
import { fetchWithAuth } from '@/stores/kratosAuthStore';
import { MarkdownRenderer } from '@/components/chat/MarkdownRenderer';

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

function parseCitations(refsJson?: string | Record<string, string>): LibrarySearchChunk[] {
    if (!refsJson) return [];
    try {
        const parsed = typeof refsJson === 'string' ? JSON.parse(refsJson) : refsJson;
        if (Array.isArray(parsed)) return parsed;
        return [];
    } catch {
        return [];
    }
}

export function GlobalChatPage() {
    const navigate = useNavigate();
    const [sessions, setSessions] = useState<GlobalSession[]>([]);
    const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
    const [messages, setMessages] = useState<GlobalMessage[]>([]);
    const [input, setInput] = useState('');
    const [loading, setLoading] = useState(false);
    const [selectedChunk, setSelectedChunk] = useState<LibrarySearchChunk | null>(null);
    const bottomRef = useRef<HTMLDivElement>(null);

    // Load dedicated global chat sessions (isolated from per-book sessions)
    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const res = await fetchChatSessions(GLOBAL_CHAT_BOOK_ID);
                const list: GlobalSession[] = res.sessions || [];
                if (cancelled) return;
                setSessions(list);
                if (list.length > 0) {
                    setActiveSessionId(list[0].id);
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
                    citations: parseCitations(m.refs_json || m.refsJson),
                }));
                setMessages(loaded);
            } catch (err) {
                console.error('Failed to load messages:', err);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [activeSessionId]);

    useEffect(() => {
        bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages]);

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
            let accumulated = '';
            let citations: LibrarySearchChunk[] = [];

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
                            accumulated += evt.error;
                            setMessages((prev) =>
                                prev.map((m) =>
                                    m.id === assistantMsgId ? { ...m, content: accumulated } : m
                                )
                            );
                            continue;
                        }
                        if (typeof evt.delta === 'string') {
                            accumulated += evt.delta;
                            setMessages((prev) =>
                                prev.map((m) =>
                                    m.id === assistantMsgId ? { ...m, content: accumulated } : m
                                )
                            );
                        }
                        if (Array.isArray(evt.references)) {
                            citations = evt.references.map((c: any) => {
                                let text = c.content || c.text || '';
                                let location = c.location || c.cfi_range;
                                let chapterName = c.chapter_name || c.chapterName || '';
                                let pageNumber = c.page_number || c.pageNumber;
                                let bookId = c.book_id || c.bookId || '';
                                let bookTitle = c.book_title || c.bookTitle || 'Book';
                                if (c.metadata_json) {
                                    try {
                                        const meta = JSON.parse(c.metadata_json);
                                        if (!text && meta.text) text = meta.text;
                                        if (!location && meta.location) location = meta.location;
                                        if (!chapterName && meta.chapter_name) chapterName = meta.chapter_name;
                                        if (!pageNumber && meta.page_number) pageNumber = meta.page_number;
                                        if (!bookId && meta.book_id) bookId = meta.book_id;
                                        if (bookTitle === 'Book' && meta.book_title) bookTitle = meta.book_title;
                                    } catch {
                                        // ignore bad metadata_json
                                    }
                                }
                                return {
                                    chunk_id: c.chunk_id || c.id,
                                    book_id: bookId,
                                    book_title: bookTitle,
                                    chapter_name: chapterName,
                                    page_number: pageNumber,
                                    content: text,
                                    score: c.score,
                                    location,
                                };
                            });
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
                <div className="h-14 flex items-center border-b border-border px-4 gap-3">
                    <img
                        src="./gnoril.png"
                        alt="Gnoril Logo"
                        className="h-6 w-auto cursor-pointer dark:invert"
                        onClick={() => navigate('/dashboard')}
                    />
                    <h1 className="text-sm font-bold tracking-tight">Gnoril</h1>
                </div>

                <nav className="flex-1 py-3 px-2 space-y-1 overflow-y-auto">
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
                        <FiBookmark className="w-4 h-4 shrink-0" />
                        <span>Highlights</span>
                    </button>
                    <button
                        onClick={() => navigate('/processing')}
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium text-muted-foreground hover:bg-muted/30 hover:text-foreground transition-colors"
                    >
                        <FiCpu className="w-4 h-4 shrink-0" />
                        <span>Processing</span>
                    </button>
                    <div className="w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium bg-primary/10 text-primary">
                        <FiMessageSquare className="w-4 h-4 shrink-0" />
                        <span>Chat</span>
                    </div>
                </nav>

                <div className="p-2 border-t border-border">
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
                <header className="h-14 px-6 border-b border-border flex items-center justify-between shrink-0">
                    <div>
                        <h2 className="text-sm font-semibold">Library Chat</h2>
                        <p className="text-[11px] text-muted-foreground">
                            Search facts across all your books and preview cited chunks
                        </p>
                    </div>
                </header>

                <div className="flex-1 overflow-y-auto p-6 space-y-4 scrollbar-none">
                    {messages.length === 0 ? (
                        <div className="h-full flex flex-col items-center justify-center text-center space-y-3 text-muted-foreground">
                            <img
                                src="./gnoril.png"
                                alt="Gnoril"
                                className="w-16 h-16 object-contain opacity-80 dark:invert"
                            />
                            <p className="text-sm font-medium text-foreground/70">
                                Ask across your entire library
                            </p>
                            <p className="text-xs max-w-xs text-muted-foreground/80">
                                Facts are retrieved with clickable citations. Click any citation to view only that chunk on the right.
                            </p>
                        </div>
                    ) : (
                        messages.map((msg) => (
                            <div
                                key={msg.id}
                                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                            >
                                <div
                                    className={`max-w-2xl rounded-xl px-4 py-2.5 text-sm leading-relaxed ${
                                        msg.role === 'user'
                                            ? 'bg-primary text-primary-foreground'
                                            : 'bg-muted/40 border border-border text-foreground'
                                    }`}
                                >
                                    {msg.role === 'assistant' ? (
                                        <MarkdownRenderer content={msg.content} />
                                    ) : (
                                        msg.content
                                    )}
                                </div>
                                {msg.citations && msg.citations.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5 mt-2 max-w-2xl">
                                        {msg.citations.map((c, idx) => {
                                            const active =
                                                selectedChunk?.chunk_id === c.chunk_id &&
                                                selectedChunk?.content === c.content;
                                            return (
                                                <button
                                                    key={c.chunk_id || idx}
                                                    onClick={() => {
                                                        if (c.book_id) {
                                                            const params = new URLSearchParams();
                                                            if (c.location) params.set('cfi', c.location);
                                                            if (c.page_number) params.set('page', String(c.page_number));
                                                            const qs = params.toString();
                                                            navigate(`/read/${c.book_id}${qs ? `?${qs}` : ''}`);
                                                        } else {
                                                            setSelectedChunk(c);
                                                        }
                                                    }}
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
                        ))
                    )}
                    {loading && (
                        <div className="text-xs text-muted-foreground">Searching across your library...</div>
                    )}
                    <div ref={bottomRef} />
                </div>

                <div className="p-4 border-t border-border shrink-0">
                    <form
                        onSubmit={(e) => {
                            e.preventDefault();
                            handleSend();
                        }}
                        className="flex items-center gap-2 max-w-3xl mx-auto"
                    >
                        <input
                            type="text"
                            value={input}
                            onChange={(e) => setInput(e.target.value)}
                            placeholder="Ask a question across your books..."
                            className="flex-1 px-4 py-2.5 rounded-lg bg-muted/20 border border-border text-sm focus:outline-none focus:border-primary/50"
                        />
                        <button
                            type="submit"
                            disabled={!input.trim() || loading}
                            className="p-2.5 rounded-lg bg-primary text-primary-foreground disabled:opacity-40 hover:opacity-90 transition-opacity"
                            title="Send"
                        >
                            <FiSend className="w-4 h-4" />
                        </button>
                    </form>
                </div>
            </main>

            {/* Right-hand Chunk Preview Panel (only shows cited chunk, not the full book) */}
            {selectedChunk && (
                <aside className="w-[clamp(280px,28vw,420px)] border-l border-border bg-muted/5 flex flex-col shrink-0">
                    <div className="h-14 px-4 border-b border-border flex items-center justify-between gap-2 shrink-0">
                        <div className="min-w-0">
                            <p className="text-xs font-semibold truncate">
                                {selectedChunk.book_title || 'Passage Preview'}
                            </p>
                            {(selectedChunk.chapter_name || selectedChunk.page_number) && (
                                <p className="text-[11px] text-muted-foreground truncate">
                                    {selectedChunk.chapter_name}
                                    {selectedChunk.chapter_name && selectedChunk.page_number ? ' · ' : ''}
                                    {selectedChunk.page_number ? `Page ${selectedChunk.page_number}` : ''}
                                </p>
                            )}
                        </div>
                        <button
                            onClick={() => setSelectedChunk(null)}
                            className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors"
                            title="Close Preview"
                        >
                            <FiX className="w-4 h-4" />
                        </button>
                    </div>

                    <div className="flex-1 overflow-y-auto p-5 scrollbar-none">
                        <blockquote className="text-sm leading-relaxed text-foreground/90 whitespace-pre-wrap border-l-2 border-primary/40 pl-3">
                            {selectedChunk.content}
                        </blockquote>
                    </div>

                    {selectedChunk.book_id && (
                        <div className="p-3 border-t border-border shrink-0">
                            <button
                                onClick={() => navigate(`/read/${selectedChunk.book_id}`)}
                                className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-md text-xs font-medium border border-border hover:bg-muted/40 transition-colors"
                            >
                                <FiExternalLink className="w-3.5 h-3.5" />
                                Open in Book
                            </button>
                        </div>
                    )}
                </aside>
            )}

            {/* Separate Global Chat Sessions List (right side) */}
            <aside className="w-56 border-l border-border bg-muted/10 flex flex-col shrink-0">
                <div className="h-14 px-3 border-b border-border flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Sessions
                    </span>
                    <button
                        onClick={handleNewSession}
                        className="p-1.5 rounded-md hover:bg-muted/40 text-muted-foreground hover:text-foreground transition-colors"
                        title="New Library Chat"
                    >
                        <FiPlus className="w-4 h-4" />
                    </button>
                </div>
                <div className="flex-1 overflow-y-auto p-2 space-y-1 scrollbar-none">
                    {sessions.length === 0 ? (
                        <p className="text-xs text-muted-foreground/60 px-2 py-4 text-center">
                            No library chats yet.
                        </p>
                    ) : (
                        sessions.map((s) => (
                            <button
                                key={s.id}
                                onClick={() => {
                                    setActiveSessionId(s.id);
                                    setSelectedChunk(null);
                                }}
                                className={`w-full text-left px-2.5 py-2 rounded-md text-xs truncate transition-colors ${
                                    activeSessionId === s.id
                                        ? 'bg-primary/15 text-primary font-medium'
                                        : 'text-foreground/70 hover:bg-muted/30'
                                }`}
                            >
                                {s.title || 'Untitled Chat'}
                            </button>
                        ))
                    )}
                </div>
            </aside>
        </div>
    );
}
