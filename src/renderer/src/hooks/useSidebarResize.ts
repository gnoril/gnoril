import { useState, useCallback, useEffect } from 'react';

interface UseSidebarResizeOptions {
    initialWidth?: number;
    minWidth?: number;
    maxWidthRatio?: number;
}

interface UseSidebarResizeReturn {
    width: number;
    isResizing: boolean;
    startResizing: () => void;
    setWidth: (width: number) => void;
}

/**
 * Hook to handle sidebar resize via drag.
 * 
 * @example
 * const { width, isResizing, startResizing } = useSidebarResize({
 *   initialWidth: 400,
 *   minWidth: 250,
 *   maxWidthRatio: 0.6,
 * });
 * 
 * <div style={{ width }} onMouseDown={startResizing}>
 *   Resize Handle
 * </div>
 */
export function useSidebarResize({
    initialWidth,
    minWidth = 250,
    maxWidthRatio = 0.6,
}: UseSidebarResizeOptions = {}): UseSidebarResizeReturn {
    const [width, setWidth] = useState(() => {
        if (initialWidth) return initialWidth;
        return typeof window !== 'undefined' ? window.innerWidth * 0.44 : 400;
    });
    const [isResizing, setIsResizing] = useState(false);

    const startResizing = useCallback(() => {
        setIsResizing(true);
    }, []);

    const stopResizing = useCallback(() => {
        setIsResizing(false);
    }, []);

    const resize = useCallback((e: MouseEvent) => {
        if (!isResizing) return;

        const newWidth = window.innerWidth - e.clientX;
        const maxWidth = window.innerWidth * maxWidthRatio;

        if (newWidth > minWidth && newWidth < maxWidth) {
            setWidth(newWidth);
        }
    }, [isResizing, minWidth, maxWidthRatio]);

    useEffect(() => {
        if (isResizing) {
            window.addEventListener('mousemove', resize);
            window.addEventListener('mouseup', stopResizing);
        }
        return () => {
            window.removeEventListener('mousemove', resize);
            window.removeEventListener('mouseup', stopResizing);
        };
    }, [isResizing, resize, stopResizing]);

    return {
        width,
        isResizing,
        startResizing,
        setWidth,
    };
}
