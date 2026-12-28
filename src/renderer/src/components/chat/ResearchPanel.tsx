import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    FiBook,
    FiCheck,
    FiCheckCircle,
    FiChevronDown,
    FiChevronRight,
    FiCompass,
    FiEdit2,
    FiExternalLink,
    FiGitCommit,
    FiLoader,
    FiRotateCcw,
    FiSend,
    FiSquare,
} from 'react-icons/fi';
import { Eye, EyeOff } from 'lucide-react';
import { API_BASE_URL } from '@/stores/kratosAuthStore';
import { injectReadingFont, normalizeReadingFont, DEFAULT_READING_FONT } from '@/lib/readingFonts';
import { fetchBooks, type LibrarySearchChunk } from '@/services/api';
import { MarkdownRenderer } from './MarkdownRenderer';
import { TiptapEditor } from './TiptapEditor';
import { MentionAutocompleteInput, type MentionCollectionOption } from './MentionAutocompleteInput';

export interface ResearchRef {
    index: number;
    id: string;
    book_id: string;
    book_title: string;
    book_author: string;
    chapter_name: string;
    chunk_id: number;
    text: string;
    score: number;
    coordinates?: Record<string, any>;
    metadata_json?: string;
}

interface SubTask {
    id: number;
    question: string;
    done: boolean;
    sourceCount: number;
    finding?: string;
    steps: string[];
}

interface ClarifyQuestion {
    id: string;
    question: string;
    options: string[];
}

interface DiffHunk {
    header: string;
    removed: string[];
    added: string[];
}

interface LibraryBookOption {
    id: string;
    title: string;
    author?: string;
}

interface ResearchSnapshot {
    brief: string;
    refs: ResearchRef[];
}

export interface ResearchRunSummary {
    id: string;
    title: string;
    query: string;
    spoiler_free: boolean;
    book_ids: string[];
    updated_at: string;
}

interface ResearchPanelProps {
    activeRunId?: string | null;
    newRunSignal?: number;
    onRunSaved?: (runId: string) => void;
    onPreviewChunk?: (chunk: LibrarySearchChunk) => void;
    onOpenBook?: (bookId: string, jumpToCfi?: string) => void;
}

function refToPreviewChunk(r: ResearchRef): LibrarySearchChunk {
    let coords = r.coordinates || {};
    if ((!coords || Object.keys(coords).length === 0) && r.metadata_json) {
        try {
            coords = JSON.parse(r.metadata_json)?.coordinates || {};
        } catch {
            coords = {};
        }
    }
    const epubCfi = coords?.epub_cfi_start || undefined;
    const xhtmlPath = Array.isArray(coords?.xhtml_paths) && coords.xhtml_paths[0] ? coords.xhtml_paths[0] : undefined;
    const pageNumber =
        Array.isArray(coords?.page_range) && typeof coords.page_range[0] === 'number'
            ? coords.page_range[0]
            : undefined;

    return {
        chunk_id: String(r.chunk_id),
        book_id: r.book_id,
        book_title: r.book_title,
        chapter_name: r.chapter_name,
        page_number: pageNumber,
        content: r.text,
        score: r.score,
        location: epubCfi,
        xhtml_path: xhtmlPath,
    };
}

export function ResearchPanel({
    activeRunId,
    newRunSignal,
    onRunSaved,
    onPreviewChunk,
    onOpenBook,
}: ResearchPanelProps) {
    const [query, setQuery] = useState('');
    const [currentRunId, setCurrentRunId] = useState<string | null>(activeRunId || null);
    const [running, setRunning] = useState(false);
    const [phase, setPhase] = useState<string | null>(null);
    const [tasks, setTasks] = useState<SubTask[]>([]);
    const [expandedTaskIds, setExpandedTaskIds] = useState<Set<number>>(new Set());
    const [brief, setBrief] = useState('');
    const [refs, setRefs] = useState<ResearchRef[]>([]);
    const [citationCheck, setCitationCheck] = useState<{ valid: number; invalid: number[] } | null>(null);
    const [activeRefIndex, setActiveRefIndex] = useState<number | null>(null);

    // Scope & No-Spoilers controls
    const [books, setBooks] = useState<LibraryBookOption[]>([]);
    const [collections, setCollections] = useState<MentionCollectionOption[]>([]);
    const [readingFont, setReadingFont] = useState<string>(DEFAULT_READING_FONT);
    const [selectedBookIds, setSelectedBookIds] = useState<string[]>([]);
    const [scopePopoverOpen, setScopePopoverOpen] = useState(false);
    const [spoilerFree, setSpoilerFree] = useState(false);

    // Pre-plan clarify state (#85)
    const [pendingQuery, setPendingQuery] = useState<string | null>(null);
    const [clarifyQuestions, setClarifyQuestions] = useState<ClarifyQuestion[]>([]);
    const [clarifyAnswers, setClarifyAnswers] = useState<Record<string, string>>({});

    // Surgical patch diff & undo state (#134)
    const [undoStack, setUndoStack] = useState<ResearchSnapshot[]>([]);
    const [lastPatch, setLastPatch] = useState<{ summary: string; diffHunks: DiffHunk[] } | null>(null);
    const [showDiff, setShowDiff] = useState(false);
    const [editingBrief, setEditingBrief] = useState(false);

    const abortRef = useRef<AbortController | null>(null);
    const loadedRunRef = useRef<string | null>(null);

    useEffect(() => {
        fetchBooks()
            .then((res) => {
                const list = (res?.books || [])
                    .filter((b: any) => b?.id && b.id !== '__library__')
                    .map((b: any) => ({ id: b.id, title: b.title || 'Untitled', author: b.author }));
                setBooks(list);
            })
            .catch(() => {});
        fetch(`${API_BASE_URL}/collections`)
            .then((r) => (r.ok ? r.json() : { collections: [] }))
            .then((data) => {
                if (Array.isArray(data?.collections)) setCollections(data.collections);
            })
            .catch(() => {});
        fetch(`${API_BASE_URL}/settings`)
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
                const savedFont = data?.reader_config?.fontFamily || data?.reader_config_json?.fontFamily;
                const normalizedFont = normalizeReadingFont(typeof savedFont === 'string' ? savedFont : undefined);
                setReadingFont(normalizedFont);
                injectReadingFont(document, normalizedFont).catch(() => {});
            })
            .catch(() => {});
    }, []);

    const stopResearch = useCallback(() => {
        abortRef.current?.abort();
        abortRef.current = null;
        setRunning(false);
        setPhase(null);
    }, []);

    const resetResearch = useCallback(() => {
        stopResearch();
        loadedRunRef.current = null;
        setCurrentRunId(null);
        setQuery('');
        setPhase(null);
        setTasks([]);
        setExpandedTaskIds(new Set());
        setBrief('');
        setRefs([]);
        setCitationCheck(null);
        setActiveRefIndex(null);
        setPendingQuery(null);
        setClarifyQuestions([]);
        setClarifyAnswers({});
        setUndoStack([]);
        setLastPatch(null);
        setShowDiff(false);
    }, [stopResearch]);

    useEffect(() => {
        if (newRunSignal && newRunSignal > 0) {
            resetResearch();
        }
    }, [newRunSignal, resetResearch]);

    // Load persisted research run when selected from sidebar
    useEffect(() => {
        if (!activeRunId || activeRunId === loadedRunRef.current || running) return;
        let cancelled = false;
        (async () => {
            try {
                const res = await fetch(`${API_BASE_URL}/research/runs/${encodeURIComponent(activeRunId)}`);
                if (!res.ok || cancelled) return;
                const data = await res.json();
                if (cancelled) return;
                loadedRunRef.current = data.id;
                setCurrentRunId(data.id);
                setBrief(data.brief || '');
                setRefs(Array.isArray(data.references) ? data.references : []);
                setTasks(
                    Array.isArray(data.tasks)
                        ? data.tasks.map((t: any, idx: number) => ({
                              id: t.id || idx + 1,
                              question: t.question || '',
                              done: Boolean(t.done ?? true),
                              sourceCount: Number(t.sourceCount || 0),
                              finding: t.finding,
                              steps: Array.isArray(t.steps) ? t.steps : [],
                          }))
                        : []
                );
                setSelectedBookIds(Array.isArray(data.book_ids) ? data.book_ids : []);
                setSpoilerFree(Boolean(data.spoiler_free));
                setCitationCheck(null);
                setLastPatch(null);
                setShowDiff(false);
                setPendingQuery(null);
                setClarifyQuestions([]);
            } catch {
                // ignore load error
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [activeRunId, running]);

    const executeResearchStream = async (
        targetQuery: string,
        clarifications?: Record<string, string>
    ) => {
        abortRef.current?.abort();
        const ac = new AbortController();
        abortRef.current = ac;

        const existingBrief = brief;
        const existingRefs = refs;
        const isRefinement = Boolean(existingBrief.trim());

        if (isRefinement) {
            setUndoStack((prev) => [...prev, { brief: existingBrief, refs: existingRefs }]);
        } else {
            setRefs([]);
        }

        setPendingQuery(null);
        setClarifyQuestions([]);
        setClarifyAnswers({});
        setRunning(true);
        setPhase(isRefinement ? 'patching' : 'planning');
        if (!isRefinement) {
            setTasks([]);
            setExpandedTaskIds(new Set());
            setBrief('');
        }
        setCitationCheck(null);
        setLastPatch(null);
        setShowDiff(false);

        let streamedDeltaStarted = false;

        try {
            const res = await fetch(`${API_BASE_URL}/research/stream`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    query: targetQuery,
                    run_id: currentRunId || undefined,
                    book_ids: selectedBookIds.length > 0 ? selectedBookIds : undefined,
                    spoiler_free: spoilerFree,
                    clarifications:
                        clarifications && Object.keys(clarifications).length > 0 ? clarifications : undefined,
                    ...(isRefinement
                        ? {
                              previous_brief: existingBrief,
                              previous_references: existingRefs,
                              surgical_patch: true,
                          }
                        : {}),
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
                                    steps: [],
                                }))
                            );
                        } else if (evt.type === 'sub_task_start') {
                            setTasks((prev) => {
                                if (prev.some((t) => t.id === evt.task_id)) return prev;
                                return [
                                    ...prev,
                                    {
                                        id: evt.task_id,
                                        question: evt.question,
                                        done: false,
                                        sourceCount: 0,
                                        steps: [],
                                    },
                                ];
                            });
                        } else if (evt.type === 'sub_task_step' && evt.task_id && evt.step) {
                            setTasks((prev) =>
                                prev.map((t) =>
                                    t.id === evt.task_id ? { ...t, steps: [...t.steps, String(evt.step)] } : t
                                )
                            );
                        } else if (evt.type === 'sub_task_done') {
                            setTasks((prev) =>
                                prev.map((t) =>
                                    t.id === evt.task_id
                                        ? {
                                              ...t,
                                              done: true,
                                              finding: evt.finding || t.finding,
                                              sourceCount: Array.isArray(evt.source_indices)
                                                  ? evt.source_indices.length
                                                  : 0,
                                          }
                                        : t
                                )
                            );
                        } else if (evt.type === 'references' && Array.isArray(evt.references)) {
                            setRefs(evt.references);
                        } else if (evt.type === 'patch' && evt.patched_brief) {
                            setBrief(String(evt.patched_brief));
                            setLastPatch({
                                summary: String(evt.patch_summary || 'Applied surgical edit'),
                                diffHunks: Array.isArray(evt.diff_hunks) ? evt.diff_hunks : [],
                            });
                        } else if (evt.type === 'delta' && evt.delta) {
                            if (isRefinement && !streamedDeltaStarted) {
                                streamedDeltaStarted = true;
                                setBrief(String(evt.delta));
                            } else {
                                setBrief((prev) => prev + evt.delta);
                            }
                        } else if (evt.type === 'citation_check') {
                            setCitationCheck({
                                valid: Number(evt.valid_citations || 0),
                                invalid: Array.isArray(evt.invalid_citations) ? evt.invalid_citations : [],
                            });
                        } else if (evt.type === 'done') {
                            if (evt.run_id) {
                                loadedRunRef.current = evt.run_id;
                                setCurrentRunId(evt.run_id);
                                onRunSaved?.(evt.run_id);
                            }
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

    const startResearch = async (e?: React.FormEvent) => {
        e?.preventDefault();
        const trimmed = query.trim();
        if (!trimmed || running) return;
        setScopePopoverOpen(false);
        setQuery('');

        // Skip pre-plan clarify on follow-up refinements (#85)
        if (brief.trim()) {
            await executeResearchStream(trimmed);
            return;
        }

        abortRef.current?.abort();
        const ac = new AbortController();
        abortRef.current = ac;
        setRunning(true);
        setPhase('clarifying');

        try {
            const clarifyRes = await fetch(`${API_BASE_URL}/research/clarify`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    query: trimmed,
                    book_ids: selectedBookIds.length > 0 ? selectedBookIds : undefined,
                }),
                signal: ac.signal,
            });
            if (ac.signal.aborted) return;
            if (clarifyRes.ok) {
                const data = await clarifyRes.json();
                if (data?.needsClarification && Array.isArray(data.questions) && data.questions.length > 0) {
                    setPendingQuery(trimmed);
                    setClarifyQuestions(data.questions);
                    setClarifyAnswers({});
                    setRunning(false);
                    setPhase(null);
                    return;
                }
            }
        } catch (err: any) {
            if (err?.name === 'AbortError') {
                setRunning(false);
                setPhase(null);
                return;
            }
            // Non-fatal: proceed straight to research stream
        }

        await executeResearchStream(trimmed);
    };

    const handleUndoPatch = () => {
        if (undoStack.length === 0 || running) return;
        const prev = undoStack[undoStack.length - 1];
        setUndoStack((s) => s.slice(0, -1));
        setBrief(prev.brief);
        setRefs(prev.refs);
        setLastPatch(null);
        setShowDiff(false);
    };

    const handleSelectReference = useCallback(
        (refIdxOneBased: number) => {
            const target = refs.find((r) => r.index === refIdxOneBased) || refs[refIdxOneBased - 1];
            if (!target) return;
            setActiveRefIndex(target.index);
            onPreviewChunk?.(refToPreviewChunk(target));
        },
        [refs, onPreviewChunk]
    );

    const handleDeepLinkBook = (r: ResearchRef, e: React.MouseEvent) => {
        e.stopPropagation();
        const chunk = refToPreviewChunk(r);
        const jumpTarget = chunk.location || (chunk.page_number ? String(chunk.page_number) : undefined);
        onOpenBook?.(r.book_id, jumpTarget);
    };

    const toggleTaskExpand = (id: number) => {
        setExpandedTaskIds((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const toggleBookScope = (bookId: string) => {
        setSelectedBookIds((prev) =>
            prev.includes(bookId) ? prev.filter((id) => id !== bookId) : [...prev, bookId]
        );
    };

    const markdownRefs = useMemo(
        () => refs.map((r) => ({ location: String(r.index) })),
        [refs]
    );

    const phaseLabel: Record<string, string> = {
        clarifying: 'Checking scope…',
        planning: 'Planning sub-questions…',
        searching: 'Investigating library with sub-agents…',
        checking_gaps: 'Checking for evidence gaps…',
        patching: 'Applying surgical line edits…',
        synthesizing: 'Synthesizing research brief…',
    };

    return (
        <div className="flex-1 flex min-h-0 overflow-hidden">
            {/* Left: Research Brief */}
            <div className="flex-1 flex flex-col min-w-0 min-h-0">
                <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                    {!brief && tasks.length === 0 && !running && !pendingQuery && (
                        <div className="max-w-xl mx-auto text-center py-16 space-y-3">
                            <FiCompass className="w-8 h-8 mx-auto text-muted-foreground/60" />
                            <div className="inline-flex items-center justify-center gap-2">
                                <h2 className="text-base font-semibold text-foreground/90">Research Mode</h2>
                                <span className="px-1.5 py-0.5 rounded-full text-[9px] font-semibold uppercase tracking-wider bg-muted text-muted-foreground border border-border/60">
                                    Preview
                                </span>
                            </div>
                            <p className="text-xs text-muted-foreground leading-relaxed">
                                Decomposes complex questions into multi-turn sub-agent investigations across your
                                books, verifies evidence gaps, and synthesizes a cited brief you can refine line by line.
                            </p>
                        </div>
                    )}

                    {/* Optional Pre-Plan Clarify Card (#85) */}
                    {pendingQuery && clarifyQuestions.length > 0 && !running && (
                        <div className="max-w-2xl rounded-xl border border-primary/30 bg-muted/15 p-4 space-y-4">
                            <div className="space-y-1">
                                <div className="text-[10px] font-semibold uppercase tracking-wider text-primary">
                                    Clarify Research Scope
                                </div>
                                <p className="text-xs text-foreground/85 font-medium">“{pendingQuery}”</p>
                            </div>

                            <div className="space-y-3">
                                {clarifyQuestions.map((q) => (
                                    <div key={q.id} className="space-y-1.5">
                                        <div className="text-xs font-medium text-foreground/90">{q.question}</div>
                                        {q.options.length > 0 && (
                                            <div className="flex flex-wrap gap-1.5">
                                                {q.options.map((opt) => {
                                                    const active = clarifyAnswers[q.question] === opt;
                                                    return (
                                                        <button
                                                            key={opt}
                                                            type="button"
                                                            onClick={() =>
                                                                setClarifyAnswers((prev) => ({
                                                                    ...prev,
                                                                    [q.question]: active ? '' : opt,
                                                                }))
                                                            }
                                                            className={`px-2.5 py-1 rounded-lg text-xs border transition-colors ${
                                                                active
                                                                    ? 'bg-primary text-primary-foreground border-primary'
                                                                    : 'bg-background border-border text-muted-foreground hover:text-foreground hover:bg-muted/40'
                                                            }`}
                                                        >
                                                            {opt}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        )}
                                        <input
                                            type="text"
                                            value={clarifyAnswers[q.question] || ''}
                                            onChange={(e) =>
                                                setClarifyAnswers((prev) => ({
                                                    ...prev,
                                                    [q.question]: e.target.value,
                                                }))
                                            }
                                            placeholder="Or type a custom focus…"
                                            className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background/70 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary/50"
                                        />
                                    </div>
                                ))}
                            </div>

                            <div className="flex items-center gap-2 pt-1">
                                <button
                                    type="button"
                                    onClick={() => executeResearchStream(pendingQuery, clarifyAnswers)}
                                    className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-medium hover:opacity-90 transition-opacity"
                                >
                                    Start Research
                                </button>
                                <button
                                    type="button"
                                    onClick={() => executeResearchStream(pendingQuery)}
                                    className="px-3 py-1.5 rounded-lg border border-border text-xs text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors"
                                >
                                    Skip & start researching
                                </button>
                            </div>
                        </div>
                    )}

                    {/* Phase status */}
                    {phase && running && (
                        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-border bg-muted/30 text-xs text-muted-foreground">
                            <FiLoader className="w-3.5 h-3.5 animate-spin text-primary" />
                            {phaseLabel[phase] || phase}
                        </div>
                    )}

                    {/* Sub-tasks with live tool steps & collapsible findings */}
                    {tasks.length > 0 && (
                        <div className="rounded-xl border border-border bg-muted/10 p-3.5 space-y-2">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                                Research Plan
                            </div>
                            <div className="space-y-2">
                                {tasks.map((t) => {
                                    const isExpanded = expandedTaskIds.has(t.id);
                                    const latestStep = t.steps[t.steps.length - 1];
                                    const canExpand = Boolean(t.finding || t.steps.length > 0);
                                    return (
                                        <div key={t.id} className="space-y-1">
                                            <button
                                                type="button"
                                                disabled={!canExpand}
                                                onClick={() => canExpand && toggleTaskExpand(t.id)}
                                                className="w-full flex items-start gap-2 text-xs text-left group"
                                            >
                                                {t.done ? (
                                                    <FiCheckCircle className="w-3.5 h-3.5 mt-0.5 text-emerald-500 shrink-0" />
                                                ) : (
                                                    <FiLoader className="w-3.5 h-3.5 mt-0.5 animate-spin text-muted-foreground shrink-0" />
                                                )}
                                                <div className="flex-1 min-w-0">
                                                    <div className="text-foreground/85 group-hover:text-foreground transition-colors">
                                                        {t.question}
                                                    </div>
                                                    {!t.done && latestStep && (
                                                        <div className="text-[11px] text-muted-foreground/80 font-mono truncate mt-0.5">
                                                            ↳ {latestStep}
                                                        </div>
                                                    )}
                                                </div>
                                                {t.done && (
                                                    <span className="text-[10px] font-mono text-muted-foreground shrink-0">
                                                        {t.sourceCount} src
                                                    </span>
                                                )}
                                                {canExpand && (
                                                    <span className="text-muted-foreground/70 mt-0.5 shrink-0">
                                                        {isExpanded ? (
                                                            <FiChevronDown className="w-3.5 h-3.5" />
                                                        ) : (
                                                            <FiChevronRight className="w-3.5 h-3.5" />
                                                        )}
                                                    </span>
                                                )}
                                            </button>

                                            {isExpanded && (
                                                <div className="ml-5 pl-3 border-l border-border/70 space-y-1.5 py-1">
                                                    {t.steps.length > 0 && (
                                                        <div className="space-y-0.5">
                                                            {t.steps.map((st, idx) => (
                                                                <div
                                                                    key={idx}
                                                                    className="text-[10px] font-mono text-muted-foreground"
                                                                >
                                                                    • {st}
                                                                </div>
                                                            ))}
                                                        </div>
                                                    )}
                                                    {t.finding && (
                                                        <p className="text-xs text-foreground/80 leading-relaxed">
                                                            {t.finding}
                                                        </p>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {/* Badges row: Citation check + Surgical patch diff / Undo (#134) */}
                    {(citationCheck || lastPatch || undoStack.length > 0) && (
                        <div className="flex flex-wrap items-center gap-2">
                            {citationCheck && (
                                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                                    <FiCheckCircle className="w-3 h-3" />
                                    {citationCheck.valid} citations verified
                                    {citationCheck.invalid.length > 0 && (
                                        <span className="text-amber-500 ml-1">
                                            ({citationCheck.invalid.length} unmapped:{' '}
                                            {citationCheck.invalid.join(', ')})
                                        </span>
                                    )}
                                </div>
                            )}

                            {lastPatch && (
                                <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-[11px] border border-primary/30 bg-primary/10 text-foreground/90">
                                    <FiGitCommit className="w-3 h-3 text-primary" />
                                    <span>{lastPatch.summary}</span>
                                    {lastPatch.diffHunks.length > 0 && (
                                        <button
                                            type="button"
                                            onClick={() => setShowDiff((v) => !v)}
                                            className="underline text-primary hover:opacity-80 font-medium"
                                        >
                                            {showDiff ? 'Hide diff' : 'View diff'}
                                        </button>
                                    )}
                                </div>
                            )}

                            {undoStack.length > 0 && !running && (
                                <button
                                    type="button"
                                    onClick={handleUndoPatch}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] border border-border bg-muted/30 text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                                    title="Undo last brief refinement"
                                >
                                    <FiRotateCcw className="w-3 h-3" />
                                    Undo
                                </button>
                            )}
                        </div>
                    )}

                    {/* Collapsible Surgical Line Diff Viewer (#134) */}
                    {showDiff && lastPatch && lastPatch.diffHunks.length > 0 && (
                        <div className="rounded-xl border border-border bg-muted/15 p-3.5 space-y-2.5 text-xs font-mono overflow-x-auto">
                            {lastPatch.diffHunks.map((hunk, i) => (
                                <div key={i} className="space-y-1">
                                    <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
                                        @@ {hunk.header} @@
                                    </div>
                                    {hunk.removed.map((line, rIdx) => (
                                        <div
                                            key={`r-${rIdx}`}
                                            className="px-2 py-0.5 rounded bg-destructive/10 text-destructive whitespace-pre-wrap"
                                        >
                                            - {line}
                                        </div>
                                    ))}
                                    {hunk.added.map((line, aIdx) => (
                                        <div
                                            key={`a-${aIdx}`}
                                            className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 whitespace-pre-wrap"
                                        >
                                            + {line}
                                        </div>
                                    ))}
                                </div>
                            ))}
                        </div>
                    )}

                    {/* Synthesized Brief with Clickable Inline Citations & Direct Edit */}
                    {brief && (
                        <div className="w-[85%] mx-auto rounded-xl bg-muted/15 px-6 py-5 space-y-3">
                            <div className="flex items-center justify-between gap-2">
                                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                                    Research Brief
                                </span>
                                {!running && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            if (!editingBrief) {
                                                setUndoStack((prev) => [...prev, { brief, refs }]);
                                            }
                                            setEditingBrief((v) => !v);
                                        }}
                                        title={editingBrief ? 'Done editing' : 'Edit brief'}
                                        aria-label={editingBrief ? 'Done editing' : 'Edit brief'}
                                        className="p-1.5 rounded-md border border-border bg-background/60 text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors"
                                    >
                                        {editingBrief ? <FiCheck className="w-3.5 h-3.5" /> : <FiEdit2 className="w-3.5 h-3.5" />}
                                    </button>
                                )}
                            </div>
                            {editingBrief ? (
                                <div className="pt-1 overflow-hidden">
                                    <TiptapEditor
                                        content={brief}
                                        onUpdate={(nextMd) => setBrief(nextMd)}
                                        toc={[]}
                                        annotations={[]}
                                        notes={[]}
                                        availableBooks={books}
                                    />
                                </div>
                            ) : (
                                <div
                                    style={{ fontFamily: readingFont }}
                                    className="prose prose-lg dark:prose-invert max-w-none leading-relaxed"
                                >
                                    <MarkdownRenderer
                                        content={brief}
                                        references={markdownRefs}
                                        onNavigate={(loc) => {
                                            const num = parseInt(loc, 10);
                                            if (Number.isFinite(num)) handleSelectReference(num);
                                        }}
                                    />
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {/* Query Input + Scope & No Spoilers Bar */}
                <form onSubmit={startResearch} className="px-6 py-5 bg-background/80 backdrop-blur-sm">
                    <div className="max-w-4xl mx-auto space-y-2.5">
                        <div className="flex items-center gap-2 relative">
                            {/* Book Scope Selector */}
                            <div className="relative">
                                <button
                                    type="button"
                                    onClick={() => setScopePopoverOpen((o) => !o)}
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] transition-colors ${
                                        selectedBookIds.length > 0
                                            ? 'border-primary/40 bg-primary/10 text-primary font-medium'
                                            : 'border-border bg-muted/20 text-muted-foreground hover:text-foreground'
                                    }`}
                                    title="Filter which books Deep Research searches"
                                >
                                    <FiBook className="w-3 h-3" />
                                    {selectedBookIds.length === 0
                                        ? 'All books'
                                        : `${selectedBookIds.length} book${selectedBookIds.length > 1 ? 's' : ''}`}
                                </button>

                                {scopePopoverOpen && (
                                    <div className="absolute bottom-full left-0 mb-2 w-72 max-h-60 overflow-y-auto rounded-xl border border-border bg-background shadow-lg p-2 z-30 space-y-1">
                                        <div className="flex items-center justify-between px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                                            <span>Book Scope</span>
                                            {selectedBookIds.length > 0 && (
                                                <button
                                                    type="button"
                                                    onClick={() => setSelectedBookIds([])}
                                                    className="text-primary hover:underline normal-case font-normal"
                                                >
                                                    Reset
                                                </button>
                                            )}
                                        </div>
                                        {books.length === 0 ? (
                                            <div className="px-2 py-1.5 text-xs text-muted-foreground">
                                                No books in library.
                                            </div>
                                        ) : (
                                            books.map((b) => {
                                                const checked = selectedBookIds.includes(b.id);
                                                return (
                                                    <label
                                                        key={b.id}
                                                        className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-muted/40 cursor-pointer text-xs"
                                                    >
                                                        <input
                                                            type="checkbox"
                                                            checked={checked}
                                                            onChange={() => toggleBookScope(b.id)}
                                                            className="rounded border-border"
                                                        />
                                                        <span className="truncate flex-1 text-foreground/90">
                                                            {b.title}
                                                        </span>
                                                    </label>
                                                );
                                            })
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* No Spoilers Toggle */}
                            <button
                                type="button"
                                onClick={() => setSpoilerFree((v) => !v)}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] transition-colors ${
                                    spoilerFree
                                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400 font-medium'
                                        : 'border-border bg-muted/20 text-muted-foreground hover:text-foreground'
                                }`}
                                title="Limit research strictly up to your current reading position in each book"
                            >
                                {spoilerFree ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                                No Spoilers
                            </button>
                        </div>

                        <div className="flex items-center gap-2">
                            <div className="flex-1 flex items-center gap-2 rounded-xl border border-border bg-muted/20 px-4 py-3.5 focus-within:border-primary/50 focus-within:bg-background transition-colors">
                                <MentionAutocompleteInput
                                    autoFocus
                                    value={query}
                                    onChange={setQuery}
                                    onSubmit={() => startResearch()}
                                    books={books}
                                    collections={collections}
                                    onSelectBook={(b) =>
                                        setSelectedBookIds((prev) =>
                                            prev.includes(b.id) ? prev : [...prev, b.id]
                                        )
                                    }
                                    onSelectCollection={(col) => {
                                        const ids = col.book_ids || [];
                                        if (ids.length === 0) return;
                                        setSelectedBookIds((prev) =>
                                            Array.from(new Set([...prev, ...ids]))
                                        );
                                    }}
                                    placeholder={
                                        brief
                                            ? 'Give a follow-up instruction… (@ book, # collection)'
                                            : 'Ask a deep cross-book research question… (@ book, # collection)'
                                    }
                                    className="w-full bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none"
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
                            <div
                                key={`${r.id}_${r.index}`}
                                role="button"
                                tabIndex={0}
                                onClick={() => handleSelectReference(r.index)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault();
                                        handleSelectReference(r.index);
                                    }
                                }}
                                className={`w-full text-left px-4 py-3 space-y-1 transition-colors cursor-pointer group ${
                                    activeRefIndex === r.index ? 'bg-primary/10' : 'hover:bg-muted/30'
                                }`}
                            >
                                <div className="flex items-center justify-between gap-2 text-[11px]">
                                    <span className="font-semibold text-foreground truncate">
                                        [{r.index}] {r.book_title}
                                    </span>
                                    {onOpenBook && (
                                        <button
                                            type="button"
                                            onClick={(e) => handleDeepLinkBook(r, e)}
                                            className="opacity-0 group-hover:opacity-100 focus:opacity-100 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-primary hover:bg-primary/15 transition-all shrink-0"
                                            title="Open exact passage in book"
                                        >
                                            <FiExternalLink className="w-3 h-3" />
                                            Open
                                        </button>
                                    )}
                                </div>
                                {r.chapter_name && (
                                    <div className="text-[10px] text-muted-foreground truncate">
                                        {r.chapter_name}
                                    </div>
                                )}
                                <p
                                    className={`text-xs text-foreground/75 leading-relaxed ${
                                        activeRefIndex === r.index ? '' : 'line-clamp-3'
                                    }`}
                                >
                                    {r.text}
                                </p>
                            </div>
                        ))}
                    </div>
                </aside>
            )}
        </div>
    );
}
