
import React from 'react';
import type { Annotation } from '@/types/annotation';
import type { TOCItem } from '@/types/book';
import { Highlighter } from 'lucide-react';

interface HighlightsViewProps {
    annotations: Annotation[];
    toc: TOCItem[];
    onNavigate?: (range: string) => void;
}

const flattenTOC = (items: TOCItem[]): TOCItem[] => {
    let result: TOCItem[] = [];
    items.forEach(item => {
        result.push(item);
        if (item.subitems) {
            result = result.concat(flattenTOC(item.subitems));
        }
    });
    return result;
};

const getChapterFromCfi = (cfiRange: string | undefined | null, toc: TOCItem[]): string => {
    if (!cfiRange) return '';
    const spineMatch = cfiRange.match(/epubcfi\(\/\d+\/(\d+)/);
    if (spineMatch) {
        const spineIndex = parseInt(spineMatch[1], 10);
        const allChapters = flattenTOC(toc);
        // Heuristic based on typical epub spine indexing
        const chapterIdx = Math.floor((spineIndex - 2) / 2);
        if (chapterIdx >= 0 && allChapters[chapterIdx]) {
            return allChapters[chapterIdx].label;
        }
        const altIdx = Math.floor(spineIndex / 2) - 1;
        if (altIdx >= 0 && allChapters[altIdx]) {
            return allChapters[altIdx].label;
        }
    }
    return '';
};

export const HighlightsView: React.FC<HighlightsViewProps> = ({ annotations, toc, onNavigate }) => {
    return (
        <div className="flex-1 flex flex-col overflow-hidden">
            {/* Header */}
            <div className="px-4 py-2 border-b border-white/5">
                <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-foreground/60 uppercase tracking-wider">
                        Highlights
                    </span>
                    <span className="text-xs text-foreground/30">
                        {annotations.filter(a => a.text).length}
                    </span>
                </div>
            </div>

            {/* List */}
            <div
                className="flex-1 overflow-y-auto px-2 py-2 scrollbar-thin type-foreground/20"
                style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
            >
                <style>{`.highlights-list::-webkit-scrollbar { display: none; }`}</style>
                <div className="space-y-1 highlights-list">
                    {annotations.filter(a => a.text).length === 0 ? (
                        <div className="text-center text-foreground/30 py-8">
                            <Highlighter className="mx-auto mb-2 opacity-50" size={24} />
                            <p className="text-sm">No highlights yet</p>
                            <p className="text-xs text-foreground/20 mt-1">Select text in the book to highlight</p>
                        </div>
                    ) : (
                        annotations
                            .filter(a => a.text)
                            .map((annotation, idx) => {
                                const chapterName = annotation.chapter || getChapterFromCfi(annotation.cfiRange, toc);
                                return (
                                    <button
                                        key={idx}
                                        onClick={() => onNavigate && onNavigate(annotation.cfiRange)}
                                        className="w-full text-left p-3 rounded-lg hover:bg-white/5 transition-colors group border border-transparent hover:border-white/5"
                                    >
                                        <div className="flex items-start gap-2">
                                            <div
                                                className="w-1 h-full min-h-[24px] rounded-full shrink-0 mt-0.5"
                                                style={{ backgroundColor: annotation.color || 'rgba(255, 255, 0, 0.6)' }}
                                            />
                                            <div className="flex-1 min-w-0">
                                                {chapterName && (
                                                    <p className="text-[10px] text-foreground/40 truncate mb-0.5">
                                                        {chapterName}
                                                    </p>
                                                )}
                                                <p className="text-sm text-foreground/80 leading-relaxed line-clamp-3">
                                                    "{annotation.text?.trim()}"
                                                </p>
                                            </div>
                                        </div>
                                    </button>
                                );
                            })
                    )}
                </div>
            </div>
        </div>
    );
};
