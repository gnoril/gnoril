import React, { useMemo, useState } from 'react';
import { FiChevronRight, FiChevronDown, FiSearch, FiX, FiCheck } from 'react-icons/fi';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { TOCItem } from '@/types';

interface TOCSidebarProps {
    toc: TOCItem[];
    isOpen: boolean;
    currentSpineIndex: number;
    getSpineIndexByHref: (href: string) => number;
    onNavigate: (href: string) => void;
    onToggle: () => void;
}

function containsCurrent(
    item: TOCItem,
    currentSpineIndex: number,
    getSpineIndexByHref: (href: string) => number
): boolean {
    if (getSpineIndexByHref(item.href) === currentSpineIndex) return true;
    if (!item.subitems) return false;
    return item.subitems.some((sub) => containsCurrent(sub, currentSpineIndex, getSpineIndexByHref));
}

function filterTOC(items: TOCItem[], query: string): TOCItem[] {
    if (!query) return items;
    const q = query.toLowerCase();
    const result: TOCItem[] = [];
    for (const item of items) {
        const filteredSubs = item.subitems ? filterTOC(item.subitems, query) : [];
        if (item.label.toLowerCase().includes(q) || filteredSubs.length > 0) {
            result.push({ ...item, subitems: filteredSubs });
        }
    }
    return result;
}

const TOCItemView: React.FC<{
    item: TOCItem;
    depth: number;
    currentSpineIndex: number;
    getSpineIndexByHref: (href: string) => number;
    onNavigate: (href: string) => void;
    forceExpand?: boolean;
}> = ({ item, depth, currentSpineIndex, getSpineIndexByHref, onNavigate, forceExpand }) => {
    const hasSubitems = Boolean(item.subitems && item.subitems.length > 0);
    const hasActiveChild = useMemo(
        () => hasSubitems && containsCurrent(item, currentSpineIndex, getSpineIndexByHref),
        [hasSubitems, item, currentSpineIndex, getSpineIndexByHref]
    );
    const [isExpanded, setIsExpanded] = useState(hasActiveChild);

    const expanded = forceExpand || isExpanded;
    const itemSpineIndex = getSpineIndexByHref(item.href);
    const isCurrent = itemSpineIndex >= 0 && currentSpineIndex === itemSpineIndex;
    const isFinished = itemSpineIndex >= 0 && currentSpineIndex > itemSpineIndex;

    return (
        <div className="w-full">
            <div
                className={`group relative flex items-center gap-1.5 mx-2 px-2.5 py-2 rounded-md text-[13px] leading-snug transition-colors ${
                    isCurrent
                        ? 'bg-muted text-foreground font-medium'
                        : isFinished
                            ? 'text-muted-foreground/65 hover:text-foreground hover:bg-muted/50'
                            : 'text-foreground/80 hover:text-foreground hover:bg-muted/50'
                }`}
                style={{ paddingLeft: `${depth * 14 + 10}px` }}
            >
                {isCurrent && (
                    <span className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-primary" />
                )}

                {hasSubitems ? (
                    <button
                        type="button"
                        className="h-4 w-4 shrink-0 flex items-center justify-center rounded text-muted-foreground hover:text-foreground transition-colors"
                        onClick={(e) => {
                            e.stopPropagation();
                            setIsExpanded(!expanded);
                        }}
                        aria-label={expanded ? 'Collapse section' : 'Expand section'}
                    >
                        {expanded ? <FiChevronDown size={12} /> : <FiChevronRight size={12} />}
                    </button>
                ) : (
                    <span className="w-4 shrink-0" />
                )}

                <button
                    type="button"
                    onClick={() => onNavigate(item.href)}
                    className="flex-1 text-left truncate min-w-0"
                    title={item.label}
                >
                    {item.label}
                </button>

                {isFinished && (
                    <FiCheck className="shrink-0 text-muted-foreground/50" size={12} />
                )}
            </div>

            {hasSubitems && expanded && (
                <div className="mt-0.5 space-y-0.5">
                    {item.subitems!.map((sub) => (
                        <TOCItemView
                            key={sub.id}
                            item={sub}
                            depth={depth + 1}
                            currentSpineIndex={currentSpineIndex}
                            getSpineIndexByHref={getSpineIndexByHref}
                            onNavigate={onNavigate}
                            forceExpand={forceExpand}
                        />
                    ))}
                </div>
            )}
        </div>
    );
};

export const TOCSidebar: React.FC<TOCSidebarProps> = ({
    toc,
    isOpen,
    onToggle,
    onNavigate,
    currentSpineIndex,
    getSpineIndexByHref,
}) => {
    const [query, setQuery] = useState('');
    const filteredToc = useMemo(() => filterTOC(toc, query.trim()), [toc, query]);

    return (
        <Sheet open={isOpen} onOpenChange={onToggle}>
            <SheetContent
                side="left"
                className="p-0 w-80 bg-background border-r border-border text-foreground shadow-xl flex flex-col"
            >
                <SheetHeader className="px-4 pt-4 pb-3 border-b border-border/60 space-y-3">
                    <div className="flex items-center justify-between pr-6">
                        <SheetTitle className="text-sm font-semibold tracking-tight text-foreground">
                            Contents
                        </SheetTitle>
                        {toc.length > 0 && (
                            <span className="text-[11px] text-muted-foreground tabular-nums">
                                {toc.length}
                            </span>
                        )}
                    </div>

                    {toc.length > 6 && (
                        <div className="relative">
                            <FiSearch
                                size={13}
                                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
                            />
                            <input
                                type="text"
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                placeholder="Filter chapters..."
                                className="w-full pl-8 pr-7 py-1.5 text-xs rounded-md bg-muted/50 border border-transparent focus:border-border focus:bg-background text-foreground placeholder:text-muted-foreground focus:outline-none transition-colors"
                            />
                            {query && (
                                <button
                                    type="button"
                                    onClick={() => setQuery('')}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                                    aria-label="Clear filter"
                                >
                                    <FiX size={12} />
                                </button>
                            )}
                        </div>
                    )}
                </SheetHeader>

                <ScrollArea className="flex-1 min-h-0">
                    <div className="py-2 space-y-0.5">
                        {filteredToc.length > 0 ? (
                            filteredToc.map((item) => (
                                <TOCItemView
                                    key={item.id}
                                    item={item}
                                    depth={0}
                                    currentSpineIndex={currentSpineIndex}
                                    getSpineIndexByHref={getSpineIndexByHref}
                                    onNavigate={onNavigate}
                                    forceExpand={Boolean(query.trim())}
                                />
                            ))
                        ) : (
                            <div className="px-4 py-8 text-xs text-muted-foreground text-center">
                                {query ? 'No matching chapters.' : 'No table of contents available.'}
                            </div>
                        )}
                    </div>
                </ScrollArea>
            </SheetContent>
        </Sheet>
    );
};
