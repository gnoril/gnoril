import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    FiBook,
    FiBookmark,
    FiCpu,
    FiHelpCircle,
    FiMessageCircle,
    FiSearch,
    FiSettings,
    FiX,
} from 'react-icons/fi';
import { Highlighter } from 'lucide-react';
import { fetchBooks } from '@/services/api';
import { isEditableTarget } from '@/hooks/useKeybindings';

interface PaletteAction {
    id: string;
    label: string;
    subtitle?: string;
    section: 'Navigation' | 'Books';
    icon: React.ReactNode;
    onSelect: () => void;
}

const SHORTCUTS = [
    { group: 'Global', items: [['Ctrl/Cmd + K', 'Quick search & command palette'], ['?', 'Toggle shortcuts cheat-sheet'], ['Esc', 'Close active modal / popover']] },
    { group: 'Reader (EPUB & PDF)', items: [['h / ←', 'Previous page'], ['l / →', 'Next page'], ['j / k', 'Scroll down / up (PDF)'], ['gg / G', 'Jump to start / end of book'], ['/', 'Find in book'], ['m', 'Toggle bookmarks'], ['t', 'Toggle Table of Contents'], ['c', 'Toggle Chat sidebar'], ['s', 'Toggle Appearance Settings (EPUB)'], ['Ctrl/Cmd + = / - / 0', 'Zoom in / out / reset font size']] },
];

export function CommandPalette() {
    const navigate = useNavigate();
    const [isOpen, setIsOpen] = useState(false);
    const [showHelp, setShowHelp] = useState(false);
    const [query, setQuery] = useState('');
    const [selectedIdx, setSelectedIdx] = useState(0);
    const [books, setBooks] = useState<{ id: string; title: string; author?: string }[]>([]);
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                setShowHelp(false);
                setIsOpen((prev) => !prev);
                return;
            }
            if (e.key === 'Escape') {
                if (isOpen) setIsOpen(false);
                if (showHelp) setShowHelp(false);
                return;
            }
            if (e.key === '?' && !isEditableTarget(e.target) && !isOpen) {
                e.preventDefault();
                setShowHelp((prev) => !prev);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isOpen, showHelp]);

    useEffect(() => {
        if (!isOpen) return;
        setQuery('');
        setSelectedIdx(0);
        setTimeout(() => inputRef.current?.focus(), 15);
        fetchBooks()
            .then((res: any) => {
                const list = (res?.books || []).map((b: any) => ({
                    id: b.id,
                    title: b.title || 'Untitled Book',
                    author: b.author || '',
                }));
                setBooks(list);
            })
            .catch(() => {});
    }, [isOpen]);

    const actions = useMemo<PaletteAction[]>(() => {
        const go = (path: string) => () => {
            setIsOpen(false);
            navigate(path);
        };

        const navActions: PaletteAction[] = [
            { id: 'nav-library', label: 'Library', subtitle: 'Browse books & Continue Reading', section: 'Navigation', icon: <FiBook className="w-4 h-4" />, onSelect: go('/dashboard') },
            { id: 'nav-chat', label: 'Global Chat', subtitle: 'Ask across your entire library', section: 'Navigation', icon: <FiMessageCircle className="w-4 h-4" />, onSelect: go('/chat') },
            { id: 'nav-highlights', label: 'Highlights', subtitle: 'View saved highlights & notes', section: 'Navigation', icon: <Highlighter className="w-4 h-4" />, onSelect: go('/highlights') },
            { id: 'nav-bookmarks', label: 'Bookmarks', subtitle: 'Jump to saved bookmarked pages', section: 'Navigation', icon: <FiBookmark className="w-4 h-4" />, onSelect: go('/bookmarks') },
            { id: 'nav-processing', label: 'Processing', subtitle: 'Check book indexing status', section: 'Navigation', icon: <FiCpu className="w-4 h-4" />, onSelect: go('/processing') },
            { id: 'nav-settings', label: 'Settings', subtitle: 'Models, API keys, MCP, theme', section: 'Navigation', icon: <FiSettings className="w-4 h-4" />, onSelect: go('/settings') },
            {
                id: 'nav-shortcuts',
                label: 'Keyboard Shortcuts',
                subtitle: 'View Neovim & navigation bindings (?)',
                section: 'Navigation',
                icon: <FiHelpCircle className="w-4 h-4" />,
                onSelect: () => {
                    setIsOpen(false);
                    setShowHelp(true);
                },
            },
        ];

        const bookActions: PaletteAction[] = books.map((b) => ({
            id: `book-${b.id}`,
            label: b.title,
            subtitle: b.author || 'Open book',
            section: 'Books',
            icon: <FiBook className="w-4 h-4" />,
            onSelect: go(`/book/${b.id}`),
        }));

        const all = [...navActions, ...bookActions];
        const q = query.trim().toLowerCase();
        if (!q) return all;
        return all.filter(
            (a) =>
                a.label.toLowerCase().includes(q) ||
                (a.subtitle || '').toLowerCase().includes(q)
        );
    }, [books, navigate, query]);

    useEffect(() => {
        setSelectedIdx(0);
    }, [query]);

    const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'ArrowDown' || (e.ctrlKey && e.key.toLowerCase() === 'n')) {
            e.preventDefault();
            setSelectedIdx((i) => Math.min(actions.length - 1, i + 1));
        } else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key.toLowerCase() === 'p')) {
            e.preventDefault();
            setSelectedIdx((i) => Math.max(0, i - 1));
        } else if (e.key === 'Enter' && actions[selectedIdx]) {
            e.preventDefault();
            actions[selectedIdx].onSelect();
        }
    };

    return (
        <>
            {isOpen && (
                <div
                    className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-sm flex items-start justify-center pt-[14vh] px-4"
                    onClick={() => setIsOpen(false)}
                >
                    <div
                        className="w-full max-w-lg rounded-2xl border border-border bg-background/95 shadow-2xl overflow-hidden flex flex-col max-h-[65vh]"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-border">
                            <FiSearch className="w-4 h-4 text-muted-foreground shrink-0" />
                            <input
                                ref={inputRef}
                                type="text"
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                onKeyDown={handleInputKeyDown}
                                placeholder="Search books or jump to…"
                                className="flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
                            />
                            <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground border border-border">
                                Esc
                            </kbd>
                        </div>

                        <div className="flex-1 overflow-y-auto p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                            {actions.length === 0 ? (
                                <div className="px-4 py-8 text-center text-xs text-muted-foreground">
                                    No matches for “{query.trim()}”.
                                </div>
                            ) : (
                                actions.map((action, idx) => (
                                    <button
                                        key={action.id}
                                        type="button"
                                        onMouseEnter={() => setSelectedIdx(idx)}
                                        onClick={action.onSelect}
                                        className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left transition-colors ${
                                            idx === selectedIdx
                                                ? 'bg-primary/10 text-foreground'
                                                : 'text-foreground/80 hover:bg-muted/40'
                                        }`}
                                    >
                                        <span className="shrink-0 text-muted-foreground">{action.icon}</span>
                                        <div className="min-w-0 flex-1">
                                            <div className="text-sm font-medium truncate">{action.label}</div>
                                            {action.subtitle && (
                                                <div className="text-[11px] text-muted-foreground truncate">
                                                    {action.subtitle}
                                                </div>
                                            )}
                                        </div>
                                        <span className="shrink-0 text-[10px] uppercase tracking-wider text-muted-foreground/70">
                                            {action.section}
                                        </span>
                                    </button>
                                ))
                            )}
                        </div>
                    </div>
                </div>
            )}

            {showHelp && (
                <div
                    className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
                    onClick={() => setShowHelp(false)}
                >
                    <div
                        className="w-full max-w-md rounded-2xl border border-border bg-background shadow-2xl overflow-hidden"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between px-5 py-3.5 border-b border-border">
                            <h2 className="text-sm font-semibold text-foreground">Keyboard Shortcuts</h2>
                            <button
                                type="button"
                                onClick={() => setShowHelp(false)}
                                className="p-1 rounded text-muted-foreground hover:text-foreground"
                            >
                                <FiX className="w-4 h-4" />
                            </button>
                        </div>
                        <div className="p-5 space-y-5 max-h-[70vh] overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                            {SHORTCUTS.map((group) => (
                                <div key={group.group} className="space-y-2">
                                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                                        {group.group}
                                    </h3>
                                    <div className="space-y-1.5">
                                        {group.items.map(([key, desc]) => (
                                            <div key={key} className="flex items-center justify-between gap-4 text-xs">
                                                <span className="text-foreground/85">{desc}</span>
                                                <kbd className="shrink-0 font-mono text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground border border-border">
                                                    {key}
                                                </kbd>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
