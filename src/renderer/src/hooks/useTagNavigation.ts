import { useCallback } from 'react';
import type { TOCItem, Annotation, Note } from '@/types';

interface UseTagNavigationProps {
    toc: TOCItem[];
    annotations: Annotation[];
    notes: Note[];
    onNavigate?: (ref: string) => void;
    onSwitchBook?: (bookId: string, context?: { type: 'note' | 'highlight'; id?: string }) => void;
    onOpenNote?: (noteId: string) => void;
    bookId: string;
}

// Helper to flatten TOC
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

export function useTagNavigation({
    toc,
    annotations,
    notes,
    onNavigate,
    onSwitchBook,
    onOpenNote,
    bookId
}: UseTagNavigationProps) {

    const getTagTooltip = useCallback((tag: string, refs?: Record<string, string>): string => {
        const content = tag.substring(1).replace(/\u00A0/g, ' ').trim().toLowerCase();

        // 1. Check external refs first
        if (refs) {
            const normalizedTag = tag.replace(/\u00A0/g, ' ').trim();
            const matchingKey = Object.keys(refs).find(k =>
                k.replace(/\u00A0/g, ' ').trim() === normalizedTag
            );

            if (matchingKey) {
                const messageRef = refs[matchingKey];
                if (messageRef.startsWith('{')) {
                    try {
                        const data = JSON.parse(messageRef);
                        if (data.type === 'highlight' && data.bookId && data.bookId !== bookId) {
                            return `External Highlight`;
                        }
                        if (data.type === 'external_highlight') {
                            const chapterLine = data.chapter ? `📖 ${data.chapter}\n` : '';
                            return `📚 ${data.bookTitle || 'External Book'}\n${chapterLine}🖍️ "${data.highlightText || ''}"`;
                        }
                        if (data.type === 'external_note') {
                            return `📚 ${data.bookTitle || 'External Book'}\n📝 ${data.noteTitle || 'Note'}`;
                        }
                    } catch { /* ignore malformed JSON */ }
                }
            }
        }

        // 2. Local Tags
        if (tag.startsWith('#')) {
            return `Chapter: ${tag.substring(1)}`;
        } else if (tag.startsWith('@')) {
            // Find local highlight
            const highlight = annotations.find(a => {
                if (!a.text) return false;
                const aText = a.text.toLowerCase();
                return aText.includes(content) || content.includes(aText.substring(0, 10));
            });

            if (highlight) {
                return `🖍️ "${highlight.text?.trim() || ''}"`;
            }
            return `Highlight: ${tag.substring(1)}`;
        } else if (tag.startsWith('%')) {
            return `Note: ${tag.substring(1)}`;
        }

        return tag;
    }, [annotations, bookId]);

    const handleTagClick = useCallback((tag: string, messageRefs?: Record<string, string>) => {
        console.log('handleTagClick:', { tag, messageRefs });

        // 1. Check Refs (Exact or Flexible)
        let refVal: string | undefined;
        if (messageRefs) {
            refVal = messageRefs[tag];
            if (!refVal) {
                const normalizedTag = tag.replace(/\u00A0/g, ' ').trim();
                const matchingKey = Object.keys(messageRefs).find(k =>
                    k.replace(/\u00A0/g, ' ').trim() === normalizedTag
                );
                if (matchingKey) refVal = messageRefs[matchingKey];
            }
        }

        // 2. Handle JSON Refs (External)
        if (refVal && refVal.startsWith('{')) {
            try {
                const data = JSON.parse(refVal);
                if ((data.type === 'external_highlight' || data.type === 'highlight') && data.bookId && onSwitchBook) {
                    onSwitchBook(data.bookId, { type: 'highlight' });
                    return;
                }
                if ((data.type === 'external_note' || data.type === 'note') && data.bookId && onSwitchBook) {
                    onSwitchBook(data.bookId, { type: 'note', id: data.noteId });
                    return;
                }
            } catch { /* ignore malformed JSON */ }
        }

        // 3. Handle Direct Refs (Local)
        if (refVal && !refVal.startsWith('{')) {
            if (tag.startsWith('%')) {
                // Note ID
                onOpenNote?.(refVal);
                return;
            }
            // Chapter/Highlight CFI
            onNavigate?.(refVal);
            return;
        }

        // 4. Fallback: Fuzzy Search
        const content = tag.substring(1).replace(/\u00A0/g, ' ').trim();
        const lowerContent = content.toLowerCase();

        if (tag.startsWith('#')) {
            const allChapters = flattenTOC(toc);
            const chapter = allChapters.find(c => c.label.toLowerCase().trim() === lowerContent) ||
                allChapters.find(c => c.label.toLowerCase().trim().startsWith(lowerContent)) ||
                allChapters.find(c => c.label.toLowerCase().includes(lowerContent));

            if (chapter?.href) onNavigate?.(chapter.href);

        } else if (tag.startsWith('@')) {
            const highlight = annotations.find(a => a.text?.toLowerCase().trim() === lowerContent) ||
                annotations.find(a => a.text?.toLowerCase().includes(lowerContent));

            if (highlight?.cfiRange) onNavigate?.(highlight.cfiRange);

        } else if (tag.startsWith('%')) {
            // Note search by title
            const note = notes.find(n => n.title.toLowerCase().includes(lowerContent));
            if (note) onOpenNote?.(note.id);
        }

    }, [toc, annotations, notes, onNavigate, onSwitchBook, onOpenNote]);

    return {
        getTagTooltip,
        handleTagClick
    };
}
