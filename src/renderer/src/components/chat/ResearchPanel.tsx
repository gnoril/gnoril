import { useRef, useState } from 'react';
import { FiBook, FiCheckCircle, FiCompass, FiLoader, FiSend, FiSquare } from 'react-icons/fi';
import { API_BASE_URL } from '@/stores/kratosAuthStore';
import { MarkdownRenderer } from './MarkdownRenderer';

interface ResearchRef {
    index: number;
    id: string;
    book_id: string;
    book_title: string;
    book_author: string;
    chapter_name: string;
    chunk_id: number;
    text: string;
    score: number;
}

interface SubTask {
    id: number;
    question: string;
    done: boolean;
    sourceCount: number;
}

export function ResearchPanel() {
    const [query, setQuery] = useState('');
    const [running, setRunning] = useState(false);
    const [phase, setPhase] = useState<string | null>(null);
    const [tasks, setTasks] = useState<SubTask[]>([]);
    const [brief, setBrief] = useState('');
    const [refs, setRefs] = useState<ResearchRef[]>([]);
    const [citationCheck, setCitationCheck] = useState<{ valid: number; invalid: number[] } | null>(null);
    const [activeRefIndex, setActiveRefIndex] = useState<number | null>(null);
    const abortRef = useRef<AbortController | null>(null);

    const stopResearch = () => {
        abortRef.current?.abort();
        abortRef.current = null;
        setRunning(false);
    };

    const resetResearch = () => {
        stopResearch();
        setQuery('');
        setPhase(null);
        setTasks([]);
        setBrief('');
        setRefs([]);
        setCitationCheck(null);
        setActiveRefIndex(null);
    };

    const startResearch = async (e?: React.FormEvent) => {
        e?.preventDefault();
        const trimmed = query.trim();
        if (!trimmed || running) return;

        abortRef.current?.abort();
        const ac = new AbortController();
        abortRef.current = ac;

        const existingBrief = brief;
        setRunning(true);
        setPhase('planning');
        setTasks([]);
        setBrief('');
        setRefs([]);
        setCitationCheck(null);
        setActiveRefIndex(null);
        setQuery('');

        try {
            const res = await fetch(`${API_BASE_URL}/research/stream`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    query: trimmed,
                    ...(existingBrief ? { previous_brief: existingBrief } : {}),
                }),
                signal: ac.signal,
            });
            if (!res.ok || !res.body) {
                throw new Error(`Research request failed (${res.status})`);
            }

            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';

            while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                const parts = buffer.split('\n\n');
                buffer = parts.pop() || '';

                for (const part of parts) {
                    const line = part.split('\n').find((l) => l.startsWith('data: '));
                    if (!line) continue;
                    try {
                        const evt = JSON.parse(line.slice(6));
                        if (evt.type === 'phase') {
                            setPhase(evt.phase || null);
                        } else if (evt.type === 'plan' && Array.isArray(evt.plan)) {
                            setTasks(
                                evt.plan.map((q: string, i: number) => ({
                                    id: i + 1,
                                    question: q,
                                    done: false,
                                    sourceCount: 0,
                                }))
                            );
                        } else if (evt.type === 'sub_task_start') {
                            setTasks((prev) => {
                                if (prev.some((t) => t.id === evt.task_id)) return prev;
                                return [...prev, { id: evt.task_id, question: evt.question, done: false, sourceCount: 0 }];
                            });
                        } else if (evt.type === 'sub_task_done') {
                            setTasks((prev) =>
                                prev.map((t) =>
                                    t.id === evt.task_id
                                        ? { ...t, done: true, sourceCount: Array.isArray(evt.source_indices) ? evt.source_indices.length : 0 }
                                        : t
                                )
                            );
                        } else if (evt.type === 'references' && Array.isArray(evt.references)) {
                            setRefs(evt.references);
                        } else if (evt.type === 'delta' && evt.delta) {
                            setBrief((prev) => prev + evt.delta);
                        } else if (evt.type === 'citation_check') {
                            setCitationCheck({
                                valid: Number(evt.valid_citations || 0),
                                invalid: Array.isArray(evt.invalid_citations) ? evt.invalid_citations : [],
                            });
                        } else if (evt.type === 'done') {
                            setPhase(null);
                            setRunning(false);
                        }
                    } catch {
                        // ignore malformed SSE frame
                    }
                }
            }
        } catch (err: any) {
            if (err?.name !== 'AbortError') {
                setBrief((prev) => `${prev}\n\n_Error: ${err?.message || String(err)}_`);
            }
        } finally {
            setRunning(false);
            abortRef.current = null;
        }
    };

    const phaseLabel: Record<string, string> = {
        planning: 'Planning sub-questions…',
        searching: 'Searching library in parallel…',
        checking_gaps: 'Checking for evidence gaps…',
        synthesizing: 'Synthesizing research brief…',
    };

    return (
        <div className="flex-1 flex min-h-0 overflow-hidden">
            {/* Left: Research Brief */}
            <div className="flex-1 flex flex-col min-w-0 min-h-0">
                <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                    {!brief && tasks.length === 0 && !running && (
                        <div className="max-w-xl mx-auto text-center py-16 space-y-3">
                            <FiCompass className="w-8 h-8 mx-auto text-muted-foreground/60" />
                            <h2 className="text-base font-semibold text-foreground/90">Deep Research Mode</h2>
                            <p className="text-xs text-muted-foreground leading-relaxed">
                                Breaks complex questions into parallel local library searches, checks for gaps,
                                and synthesizes a cited research brief across your books.
                            </p>
                        </div>
                    )}

                    {/* Phase status */}
                    {phase && running && (
                        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-border bg-muted/30 text-xs text-muted-foreground">
                            <FiLoader className="w-3.5 h-3.5 animate-spin text-primary" />
                            {phaseLabel[phase] || phase}
                        </div>
                    )}

                    {/* Sub-tasks */}
                    {tasks.length > 0 && (
                        <div className="rounded-xl border border-border bg-muted/10 p-3.5 space-y-2">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                                Research Plan
                            </div>
                            <div className="space-y-1.5">
                                {tasks.map((t) => (
                                    <div key={t.id} className="flex items-start gap-2 text-xs">
                                        {t.done ? (
                                            <FiCheckCircle className="w-3.5 h-3.5 mt-0.5 text-emerald-500 shrink-0" />
                                        ) : (
                                            <FiLoader className="w-3.5 h-3.5 mt-0.5 animate-spin text-muted-foreground shrink-0" />
                                        )}
                                        <span className="flex-1 text-foreground/85">{t.question}</span>
                                        {t.done && (
                                            <span className="text-[10px] font-mono text-muted-foreground shrink-0">
                                                {t.sourceCount} src
                                            </span>
                                        )}
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Citation Verification Badge */}
                    {citationCheck && (
                        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                            <FiCheckCircle className="w-3 h-3" />
                            {citationCheck.valid} citations verified
                            {citationCheck.invalid.length > 0 && (
                                <span className="text-amber-500 ml-1">
                                    ({citationCheck.invalid.length} unmapped: {citationCheck.invalid.join(', ')})
                                </span>
                            )}
                        </div>
                    )}

                    {/* Synthesized Brief */}
                    {brief && (
                        <div className="prose prose-sm dark:prose-invert max-w-none">
                            <MarkdownRenderer content={brief} />
                        </div>
                    )}
                </div>

                {/* Query Input */}
                <form
                    onSubmit={startResearch}
                    className="p-4 border-t border-border/60 bg-background/80 backdrop-blur-sm"
                >
                    <div className="flex items-center gap-2 max-w-4xl mx-auto">
                        {brief && !running && (
                            <button
                                type="button"
                                onClick={resetResearch}
                                className="shrink-0 px-3 py-2 rounded-xl border border-border text-xs text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors"
                                title="Start a fresh research brief"
                            >
                                New
                            </button>
                        )}
                        <div className="flex-1 flex items-center gap-2 rounded-xl border border-border bg-muted/20 px-3 py-2 focus-within:border-primary/50 focus-within:bg-background transition-colors">
                            <input
                                autoFocus
                                type="text"
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                placeholder={brief ? 'Ask a follow-up to refine this brief…' : 'Ask a deep cross-book research question…'}
                                className="flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
                            />
                            {running ? (
                                <button
                                    type="button"
                                    onClick={stopResearch}
                                    className="p-1.5 rounded-lg bg-destructive/15 text-destructive hover:bg-destructive/25 transition-colors"
                                    title="Stop research"
                                >
                                    <FiSquare className="w-4 h-4" />
                                </button>
                            ) : (
                                <button
                                    type="submit"
                                    disabled={!query.trim()}
                                    className="p-1.5 rounded-lg bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-40 transition-opacity"
                                    title="Start deep research"
                                >
                                    <FiSend className="w-4 h-4" />
                                </button>
                            )}
                        </div>
                    </div>
                </form>
            </div>

            {/* Right: Source Explorer */}
            {refs.length > 0 && (
                <aside className="hidden lg:flex w-80 xl:w-96 border-l border-border bg-muted/5 flex-col min-h-0 shrink-0">
                    <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                        <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                            <FiBook className="w-3.5 h-3.5" />
                            Sources ({refs.length})
                        </span>
                    </div>
                    <div className="flex-1 overflow-y-auto divide-y divide-border/50 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                        {refs.map((r) => (
                            <button
                                key={r.id}
                                type="button"
                                onClick={() => setActiveRefIndex(activeRefIndex === r.index ? null : r.index)}
                                className={`w-full text-left px-4 py-3 space-y-1 transition-colors ${
                                    activeRefIndex === r.index ? 'bg-primary/10' : 'hover:bg-muted/30'
                                }`}
                            >
                                <div className="flex items-center justify-between gap-2 text-[11px]">
                                    <span className="font-semibold text-foreground truncate">
                                        [{r.index}] {r.book_title}
                                    </span>
                                </div>
                                {r.chapter_name && (
                                    <div className="text-[10px] text-muted-foreground truncate">
                                        {r.chapter_name}
                                    </div>
                                )}
                                <p className={`text-xs text-foreground/75 leading-relaxed ${activeRefIndex === r.index ? '' : 'line-clamp-3'}`}>
                                    {r.text}
                                </p>
                            </button>
                        ))}
                    </div>
                </aside>
            )}
        </div>
    );
}
