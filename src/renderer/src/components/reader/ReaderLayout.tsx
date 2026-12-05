
import React, { useCallback, useEffect, useState } from 'react';

interface ReaderLayoutProps {
    header: React.ReactNode;
    sidebar: React.ReactNode;
    content: React.ReactNode;
    settings?: React.ReactNode;
    toc: React.ReactNode;
    externalDialog?: React.ReactNode;

    // Sidebar State
    isSidebarOpen: boolean;
    sidebarWidth: number;
    onSidebarResize: (width: number) => void;

    className?: string;
}

export const ReaderLayout: React.FC<ReaderLayoutProps> = ({
    header,
    sidebar,
    content,
    settings,
    toc,
    externalDialog,
    isSidebarOpen,
    sidebarWidth,
    onSidebarResize,
    className
}) => {
    const [isResizing, setIsResizing] = useState(false);

    const startResizing = useCallback(() => setIsResizing(true), []);
    const stopResizing = useCallback(() => setIsResizing(false), []);

    const resize = useCallback((e: MouseEvent) => {
        if (isResizing) {
            const newWidth = window.innerWidth - e.clientX;
            // Min/Max constraints
            if (newWidth > 250 && newWidth < window.innerWidth * 0.6) {
                onSidebarResize(newWidth);
            }
        }
    }, [isResizing, onSidebarResize]);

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

    return (
        <div className={`reader-container flex flex-col h-screen w-full bg-background overflow-hidden ${className || ''}`}>
            {header}

            <div className={`flex flex-1 h-full w-full relative overflow-hidden ${isResizing ? 'select-none pointer-events-none' : ''}`}>
                <div className="flex-1 relative h-full min-w-0 transition-all duration-300">
                    {content}
                </div>

                {isSidebarOpen && (
                    <div
                        className="relative shrink-0 h-full transition-all duration-300"
                        style={{ width: sidebarWidth }}
                    >
                        {/* Drag Handle */}
                        <div
                            className="absolute left-0 top-0 bottom-0 w-1 cursor-ew-resize hover:bg-gray-400/20 active:bg-gray-400/30 transition-colors z-50"
                            onMouseDown={startResizing}
                        />
                        {sidebar}
                    </div>
                )}

                {toc}
            </div>

            {settings}
            {externalDialog}
        </div>
    );
};
