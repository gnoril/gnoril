import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FiBook, FiFolder } from 'react-icons/fi';

export interface MentionBookOption {
    id: string;
    title: string;
    author?: string;
}

export interface MentionCollectionOption {
    id: string;
    name: string;
    book_ids?: string[];
    book_count?: number;
}

interface MentionAutocompleteInputProps {
    value: string;
    onChange: (value: string) => void;
    onSubmit?: () => void;
    placeholder?: string;
    autoFocus?: boolean;
    disabled?: boolean;
    className?: string;
    books: MentionBookOption[];
    collections?: MentionCollectionOption[];
    onSelectBook?: (book: MentionBookOption) => void;
    onSelectCollection?: (collection: MentionCollectionOption) => void;
}

interface ActiveTrigger {
    type: 'book' | 'collection';
    start: number;
    end: number;
    query: string;
}

function detectTrigger(text: string, caretPos: number): ActiveTrigger | null {
    const before = text.slice(0, caretPos);
    const match = before.match(/(?:^|\s)([@#])([^\s@#]*)$/);
    if (!match) return null;
    const symbol = match[1];
    const query = match[2] || '';
    const start = before.length - query.length - 1;
    return {
        type: symbol === '@' ? 'book' : 'collection',
        start,
        end: caretPos,
        query,
    };
}

export const MentionAutocompleteInput: React.FC<MentionAutocompleteInputProps> = ({
    value,
    onChange,
    onSubmit,
    placeholder,
    autoFocus,
    disabled,
    className,
    books,
    collections = [],
    onSelectBook,
    onSelectCollection,
}) => {
    const inputRef = useRef<HTMLInputElement>(null);
    const [trigger, setTrigger] = useState<ActiveTrigger | null>(null);
    const [selectedIndex, setSelectedIndex] = useState(0);

    const items = useMemo(() => {
        if (!trigger) return [];
        const q = trigger.query.trim().toLowerCase();
        if (trigger.type === 'book') {
            return books
                .filter(
                    (b) =>
                        !q ||
                        b.title.toLowerCase().includes(q) ||
                        (b.author || '').toLowerCase().includes(q)
                )
                .slice(0, 8)
                .map((b) => ({ kind: 'book' as const, data: b }));
        }
        return collections
            .filter((c) => !q || c.name.toLowerCase().includes(q))
            .slice(0, 8)
            .map((c) => ({ kind: 'collection' as const, data: c }));
    }, [trigger, books, collections]);

    useEffect(() => {
        setSelectedIndex(0);
    }, [trigger?.type, trigger?.query]);

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const nextVal = e.target.value;
        const caret = e.target.selectionStart ?? nextVal.length;
        onChange(nextVal);
        setTrigger(detectTrigger(nextVal, caret));
    };

    const handleSelect = (idx: number) => {
        const entry = items[idx];
        if (!entry || !trigger) return;

        const label =
            entry.kind === 'book'
                ? `@${entry.data.title} `
                : `#${entry.data.name} `;

        const nextValue = value.slice(0, trigger.start) + label + value.slice(trigger.end);
        const nextCaret = trigger.start + label.length;
        onChange(nextValue);
        setTrigger(null);

        if (entry.kind === 'book') {
            onSelectBook?.(entry.data);
        } else {
            onSelectCollection?.(entry.data);
        }

        requestAnimationFrame(() => {
            if (inputRef.current) {
                inputRef.current.focus();
                inputRef.current.setSelectionRange(nextCaret, nextCaret);
            }
        });
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (trigger && items.length > 0) {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIndex((i) => (i + 1) % items.length);
                return;
            }
            if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIndex((i) => (i - 1 + items.length) % items.length);
                return;
            }
            if (e.key === 'Enter' || e.key === 'Tab') {
                e.preventDefault();
                handleSelect(selectedIndex);
                return;
            }
            if (e.key === 'Escape') {
                e.preventDefault();
                setTrigger(null);
                return;
            }
        } else if (e.key === 'Escape' && trigger) {
            setTrigger(null);
            return;
        }

        if (e.key === 'Enter' && onSubmit) {
            e.preventDefault();
            onSubmit();
        }
    };

    return (
        <div className="relative flex-1 min-w-0">
            {trigger && items.length > 0 && (
                <div className="absolute bottom-full left-0 mb-2 w-full max-w-md max-h-60 overflow-y-auto rounded-xl border border-border bg-background shadow-lg p-1.5 z-50">
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                        {trigger.type === 'book' ? (
                            <>
                                <FiBook className="w-3 h-3" /> Books (@)
                            </>
                        ) : (
                            <>
                                <FiFolder className="w-3 h-3" /> Collections (#)
                            </>
                        )}
                    </div>
                    {items.map((item, idx) => {
                        const active = idx === selectedIndex;
                        if (item.kind === 'book') {
                            return (
                                <button
                                    key={item.data.id}
                                    type="button"
                                    onMouseDown={(e) => {
                                        e.preventDefault();
                                        handleSelect(idx);
                                    }}
                                    className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-xs transition-colors ${
                                        active
                                            ? 'bg-primary/15 text-primary'
                                            : 'text-foreground/90 hover:bg-muted/40'
                                    }`}
                                >
                                    <FiBook className="w-3.5 h-3.5 shrink-0 opacity-70" />
                                    <span className="truncate font-medium flex-1">{item.data.title}</span>
                                    {item.data.author && (
                                        <span className="text-[10px] text-muted-foreground truncate max-w-[140px]">
                                            {item.data.author}
                                        </span>
                                    )}
                                </button>
                            );
                        }
                        return (
                            <button
                                key={item.data.id}
                                type="button"
                                onMouseDown={(e) => {
                                    e.preventDefault();
                                    handleSelect(idx);
                                }}
                                className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-xs transition-colors ${
                                    active
                                        ? 'bg-primary/15 text-primary'
                                        : 'text-foreground/90 hover:bg-muted/40'
                                }`}
                            >
                                <FiFolder className="w-3.5 h-3.5 shrink-0 opacity-70" />
                                <span className="truncate font-medium flex-1">{item.data.name}</span>
                                <span className="text-[10px] text-muted-foreground shrink-0">
                                    {item.data.book_count ?? item.data.book_ids?.length ?? 0} books
                                </span>
                            </button>
                        );
                    })}
                </div>
            )}
            <input
                ref={inputRef}
                autoFocus={autoFocus}
                type="text"
                value={value}
                onChange={handleChange}
                onKeyDown={handleKeyDown}
                onBlur={() => setTimeout(() => setTrigger(null), 120)}
                onClick={(e) => {
                    const target = e.currentTarget;
                    setTrigger(detectTrigger(target.value, target.selectionStart ?? target.value.length));
                }}
                disabled={disabled}
                placeholder={placeholder}
                className={className}
            />
        </div>
    );
};
