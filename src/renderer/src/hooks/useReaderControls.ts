import { useEffect, useCallback } from 'react';

interface UseReaderControlsOptions {
    onPrevPage: () => void;
    onNextPage: () => void;
    onClose: () => void;
    onZoomIn?: () => void;
    onZoomOut?: () => void;
    enabled?: boolean;
}

/**
 * Hook to handle keyboard navigation in readers.
 * Automatically ignores key events when focus is on input elements.
 * 
 * @example
 * useReaderControls({
 *   onPrevPage: () => rendition.prev(),
 *   onNextPage: () => rendition.next(),
 *   onClose: () => navigate('/library'),
 * });
 */
export function useReaderControls({
    onPrevPage,
    onNextPage,
    onClose,
    onZoomIn,
    onZoomOut,
    enabled = true,
}: UseReaderControlsOptions) {
    const handleKeyDown = useCallback((e: KeyboardEvent) => {
        // Ignore if typing in an input field
        const target = e.target as HTMLElement;
        if (
            ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
            target.isContentEditable
        ) {
            return;
        }

        switch (e.key) {
            case 'ArrowLeft':
            case 'ArrowUp':
                onPrevPage();
                break;
            case 'ArrowRight':
            case 'ArrowDown':
            case ' ': // Spacebar
                e.preventDefault();
                onNextPage();
                break;
            case 'Escape':
                onClose();
                break;
            case '+':
            case '=':
                onZoomIn?.();
                break;
            case '-':
                onZoomOut?.();
                break;
        }
    }, [onPrevPage, onNextPage, onClose, onZoomIn, onZoomOut]);

    useEffect(() => {
        if (!enabled) return;

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [handleKeyDown, enabled]);
}
