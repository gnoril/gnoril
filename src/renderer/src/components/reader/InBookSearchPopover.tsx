import { useEffect, useRef, useState } from 'react';
import { FiSearch, FiX } from 'react-icons/fi';
import { searchInBook, type InBookSearchHit } from '@/services/api';

interface InBookSearchPopoverProps {
    bookId: string | undefined;
    isOpen: boolean;
    onClose: () => void;
    onSelectResult: (hit: InBookSearchHit) => void;
}

function highlightMatch(text: string, query: string) {
    const q = query.trim();
    if (!q) return text;
    const idx = text.toLowerCase().indexOf(q.toLowerCase());
    if (idx === -1) return text;
    return (
        <>
            {text.slice(0, idx)}
            <mark className="bg-amber-300/60 dark:bg-amber-500/40 text-foreground rounded px-0.5">
                {text.slice(idx, idx + q.length)}
            </mark>
            {text.slice(idx + q.length)}
        </>
    );
}

export function InBookSearchPopover({
    bookId,
    isOpen,
    onClose,
    onSelectResult,
}: InBookSearchPopoverProps) {
    const [query, setQuery] = useState('');
    const [results, setResults] = useState<InBookSearchHit[]>([]);
    const [loading, setLoading] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (isOpen) {
            setTimeout(() => inputRef.current?.focus(), 20);
        }
    }, [isOpen]);

    useEffect(() => {
        if (!isOpen || !bookId) return;
        const trimmed = query.trim();
        if (trimmed.length < 2) {
            setResults([]);
            setLoading(false);
            return;
        }

        let cancelled = false;
        setLoading(true);
        const timer = setTimeout(() => {
            searchInBook(bookId, trimmed, 40)
                .then((res) => {
                    if (!cancelled) setResults(res.results || []);
                })
                .catch(() => {
                    if (!cancelled) setResults([]);
                })
                .finally(() => {
                    if (!cancelled) setLoading(false);
                });
        }, 180);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [query, bookId, isOpen]);

    if (!isOpen) return null;

    return (
        <div
            className="fixed top-16 right-4 z-50 w-80 sm:w-96 max-h-[65vh] flex flex-col rounded-xl border border-border bg-background/95 backdrop-blur-md shadow-2xl overflow-hidden"
            onKeyDown={(e) => {
                if (e.key === 'Escape') onClose();
            }}
        >
            <div className="flex items-center gap-2 px-3 py-2.5 border-b border-border">
                <FiSearch className="w-4 h-4 text-muted-foreground shrink-0" />
                <input
                    ref={inputRef}
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Find in book…"
                    className="flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
                />
                {query && (
                    <button
                        type="button"
                        onClick={() => setQuery('')}
                        className="p-1 text-muted-foreground hover:text-foreground rounded"
                        title="Clear"
                    >
                        <FiX className="w-3.5 h-3.5" />
                    </button>
                )}
                <button
                    type="button"
                    onClick={onClose}
                    className="p-1 text-muted-foreground hover:text-foreground rounded"
                    title="Close search (Esc)"
                >
                    <FiX className="w-4 h-4" />
                </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-border/50 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {query.trim().length < 2 ? (
                    <div className="px-4 py-6 text-center text-xs text-muted-foreground">
                        Type at least 2 characters to search this book.
                    </div>
                ) : loading ? (
                    <div className="px-4 py-6 text-center text-xs text-muted-foreground">
                        Searching…
                    </div>
                ) : results.length === 0 ? (
                    <div className="px-4 py-6 text-center text-xs text-muted-foreground">
                        No matches for “{query.trim()}”.
                    </div>
                ) : (
                    results.map((hit) => (
                        <button
                            key={hit.chunk_id}
                            type="button"
                            onClick={() => onSelectResult(hit)}
                            className="w-full text-left px-3.5 py-2.5 hover:bg-muted/50 transition-colors space-y-1"
                        >
                            <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                                <span className="truncate font-medium">
                                    {hit.chapter_name || `Section ${hit.chunk_id}`}
                                </span>
                                {hit.page ? <span className="shrink-0 font-mono">p. {hit.page}</span> : null}
                            </div>
                            <p className="text-xs text-foreground/85 leading-relaxed line-clamp-3">
                                {highlightMatch(hit.snippet, query)}
                            </p>
                        </button>
                    ))
                )}
            </div>

            {results.length > 0 && (
                <div className="px-3 py-1.5 border-t border-border bg-muted/20 text-[10px] text-muted-foreground">
                    {results.length} {results.length === 1 ? 'match' : 'matches'}
                </div>
            )}
        </div>
    );
}
