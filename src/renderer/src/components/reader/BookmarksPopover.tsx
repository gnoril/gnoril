import { useState } from 'react';
import { FiBookmark, FiPlus, FiTrash2, FiX } from 'react-icons/fi';
import type { BookmarkItem } from '@/services/api';

interface BookmarksPopoverProps {
    isOpen: boolean;
    bookmarks: BookmarkItem[];
    isCurrentBookmarked: boolean;
    onClose: () => void;
    onAddCurrent: (label?: string) => void;
    onSelect: (bookmark: BookmarkItem) => void;
    onDelete: (bookmarkId: string) => void;
}

export function BookmarksPopover({
    isOpen,
    bookmarks,
    isCurrentBookmarked,
    onClose,
    onAddCurrent,
    onSelect,
    onDelete,
}: BookmarksPopoverProps) {
    const [label, setLabel] = useState('');

    if (!isOpen) return null;

    const handleAdd = (e: React.FormEvent) => {
        e.preventDefault();
        onAddCurrent(label.trim() || undefined);
        setLabel('');
    };

    return (
        <div
            className="fixed top-16 right-4 z-50 w-80 max-h-[60vh] flex flex-col rounded-xl border border-border bg-background/95 backdrop-blur-md shadow-2xl overflow-hidden"
            onKeyDown={(e) => {
                if (e.key === 'Escape') onClose();
            }}
        >
            <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-border">
                <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                    <FiBookmark className="w-3.5 h-3.5" />
                    Bookmarks
                    <span className="text-[10px] font-mono text-muted-foreground">({bookmarks.length})</span>
                </div>
                <button
                    type="button"
                    onClick={onClose}
                    className="p-1 text-muted-foreground hover:text-foreground rounded"
                    title="Close bookmarks"
                >
                    <FiX className="w-4 h-4" />
                </button>
            </div>

            <form onSubmit={handleAdd} className="flex items-center gap-2 px-3 py-2.5 border-b border-border bg-muted/15">
                <input
                    type="text"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder={isCurrentBookmarked ? 'Page already bookmarked' : 'Optional note for this page…'}
                    className="flex-1 bg-background border border-border rounded-md px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary/40"
                />
                <button
                    type="submit"
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-primary text-primary-foreground text-xs font-medium hover:opacity-90 transition-opacity"
                    title="Bookmark current page"
                >
                    <FiPlus className="w-3.5 h-3.5" />
                    Add
                </button>
            </form>

            <div className="flex-1 overflow-y-auto divide-y divide-border/50 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {bookmarks.length === 0 ? (
                    <div className="px-4 py-6 text-center text-xs text-muted-foreground">
                        No bookmarks yet. Click Add to save this page.
                    </div>
                ) : (
                    bookmarks.map((bm) => (
                        <div
                            key={bm.id}
                            className="flex items-center gap-2 px-3.5 py-2.5 hover:bg-muted/40 transition-colors group"
                        >
                            <button
                                type="button"
                                onClick={() => onSelect(bm)}
                                className="flex-1 min-w-0 text-left space-y-0.5"
                            >
                                <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs font-medium text-foreground truncate">
                                        {bm.label || bm.chapter_title || 'Bookmark'}
                                    </span>
                                    <span className="shrink-0 text-[10px] font-mono text-muted-foreground">
                                        {Math.round(bm.progress_percent || 0)}%
                                    </span>
                                </div>
                                {bm.label && bm.chapter_title && (
                                    <div className="text-[11px] text-muted-foreground truncate">
                                        {bm.chapter_title}
                                    </div>
                                )}
                            </button>
                            <button
                                type="button"
                                onClick={() => onDelete(bm.id)}
                                className="shrink-0 p-1 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 opacity-0 group-hover:opacity-100 transition-all"
                                title="Delete bookmark"
                            >
                                <FiTrash2 className="w-3.5 h-3.5" />
                            </button>
                        </div>
                    ))
                )}
            </div>
        </div>
    );
}
