import { useState, useCallback } from 'react';
import { useBookStore } from '@/stores/bookStore';
import type { Annotation, SelectionMenuState, ActiveAnnotationState } from '@/types';

interface UseAnnotationsOptions {
    bookId: string;
    getCurrentLocation: () => string; // Returns CFI or page-based location
    getChapterTitle?: () => string;
}

interface UseAnnotationsReturn {
    annotations: Annotation[];
    selectionMenu: SelectionMenuState | null;
    activeAnnotation: ActiveAnnotationState | null;

    // Selection menu handlers
    showSelectionMenu: (state: SelectionMenuState) => void;
    hideSelectionMenu: () => void;

    // Annotation CRUD
    saveHighlight: (color: string, style: Annotation['style']) => void;
    saveNote: (note: string, color: string) => void;
    deleteAnnotation: () => void;
    updateAnnotationNote: (note: string) => void;
    updateAnnotationColor: (color: string) => void;

    // Active annotation popup
    showAnnotationPopup: (x: number, y: number, annotation: Annotation) => void;
    hideAnnotationPopup: () => void;
}

/**
 * Hook to manage annotations (highlights and notes) for a book.
 * 
 * @example
 * const {
 *   annotations,
 *   selectionMenu,
 *   saveHighlight,
 *   saveNote,
 * } = useAnnotations({
 *   bookId: 'book-123',
 *   getCurrentLocation: () => `${currentPage}-${Date.now()}`,
 *   getChapterTitle: () => `Page ${currentPage}`,
 * });
 */
export function useAnnotations({
    bookId,
    getCurrentLocation,
    getChapterTitle,
}: UseAnnotationsOptions): UseAnnotationsReturn {
    const {
        addAnnotation,
        deleteAnnotation: storeDeleteAnnotation,
        updateAnnotation: storeUpdateAnnotation,
        books
    } = useBookStore();

    const annotations = books[bookId]?.annotations || [];

    const [selectionMenu, setSelectionMenu] = useState<SelectionMenuState | null>(null);
    const [activeAnnotation, setActiveAnnotation] = useState<ActiveAnnotationState | null>(null);

    // Selection Menu
    const showSelectionMenu = useCallback((state: SelectionMenuState) => {
        setSelectionMenu(state);
    }, []);

    const hideSelectionMenu = useCallback(() => {
        setSelectionMenu(null);
        window.getSelection()?.removeAllRanges();
    }, []);

    // Create Highlight
    const saveHighlight = useCallback((color: string, style: Annotation['style']) => {
        if (!selectionMenu) return;

        addAnnotation(bookId, {
            cfiRange: getCurrentLocation(),
            type: 'highlight',
            color,
            style,
            text: selectionMenu.text,
            chapter: getChapterTitle?.(),
            rects: selectionMenu.rects,
        });

        hideSelectionMenu();
    }, [bookId, selectionMenu, getCurrentLocation, getChapterTitle, addAnnotation, hideSelectionMenu]);

    // Create Note
    const saveNote = useCallback((note: string, color: string) => {
        if (!selectionMenu) return;

        addAnnotation(bookId, {
            cfiRange: getCurrentLocation(),
            type: 'note',
            color,
            style: 'background',
            text: selectionMenu.text,
            note,
            chapter: getChapterTitle?.(),
            rects: selectionMenu.rects,
        });

        hideSelectionMenu();
    }, [bookId, selectionMenu, getCurrentLocation, getChapterTitle, addAnnotation, hideSelectionMenu]);

    // Delete Annotation
    const deleteAnnotation = useCallback(() => {
        if (!activeAnnotation) return;
        storeDeleteAnnotation(bookId, activeAnnotation.data.cfiRange);
        setActiveAnnotation(null);
    }, [bookId, activeAnnotation, storeDeleteAnnotation]);

    // Update Note
    const updateAnnotationNote = useCallback((note: string) => {
        if (!activeAnnotation) return;
        storeUpdateAnnotation(bookId, activeAnnotation.data.cfiRange, {
            note,
            type: note ? 'note' : 'highlight',
        });
        setActiveAnnotation(null);
    }, [bookId, activeAnnotation, storeUpdateAnnotation]);

    // Update Color
    const updateAnnotationColor = useCallback((color: string) => {
        if (!activeAnnotation) return;
        storeUpdateAnnotation(bookId, activeAnnotation.data.cfiRange, { color });
        setActiveAnnotation(prev => prev ? ({
            ...prev,
            data: { ...prev.data, color },
        }) : null);
    }, [bookId, activeAnnotation, storeUpdateAnnotation]);

    // Annotation Popup
    const showAnnotationPopup = useCallback((x: number, y: number, annotation: Annotation) => {
        setActiveAnnotation({ x, y, data: annotation });
    }, []);

    const hideAnnotationPopup = useCallback(() => {
        setActiveAnnotation(null);
    }, []);

    return {
        annotations,
        selectionMenu,
        activeAnnotation,
        showSelectionMenu,
        hideSelectionMenu,
        saveHighlight,
        saveNote,
        deleteAnnotation,
        updateAnnotationNote,
        updateAnnotationColor,
        showAnnotationPopup,
        hideAnnotationPopup,
    };
}
