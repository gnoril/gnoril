
import React from 'react';
import { Button } from "@/components/ui/button";
import { FiX, FiSettings, FiMessageSquare, FiBook, FiSearch, FiBookmark } from 'react-icons/fi';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

interface ReaderHeaderProps {
    title: string;
    subtitle?: string;
    progress?: number;
    coverUrl?: string | null;

    // Actions
    onClose: () => void;
    onToggleSettings?: () => void;
    onToggleChat: () => void;
    onToggleTOC?: () => void;
    onToggleSearch?: () => void;
    onToggleBookmarks?: () => void;
    onTitleClick?: () => void;

    // State
    isChatOpen: boolean;
    isTocOpen?: boolean;
    isSearchOpen?: boolean;
    isBookmarksOpen?: boolean;
    isCurrentBookmarked?: boolean;

    // Slots
    leftControls?: React.ReactNode;

    className?: string;
}

export const ReaderHeader: React.FC<ReaderHeaderProps> = ({
    title,
    subtitle,
    progress,
    coverUrl,
    onClose,
    onToggleSettings,
    onToggleChat,
    onToggleTOC,
    onToggleSearch,
    onToggleBookmarks,
    onTitleClick,
    isChatOpen,
    isTocOpen,
    isSearchOpen,
    isBookmarksOpen,
    isCurrentBookmarked,
    leftControls,
    className
}) => {
    return (
        <div className={`group/header w-full flex justify-center items-center pt-4 pb-2 shrink-0 z-40 relative bg-background ${className}`}>

            {/* Left Controls (TOC, Search, Bookmarks + optional slots like PDF zoom) */}
            <div
                className={`absolute left-4 top-4 flex gap-2 items-center transition-opacity duration-200 ${
                    isTocOpen || isSearchOpen || isBookmarksOpen
                        ? 'opacity-100'
                        : leftControls
                        ? 'opacity-100'
                        : 'opacity-0 group-hover/header:opacity-100 hover:opacity-100 focus-within:opacity-100'
                }`}
            >
                <TooltipProvider>
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <Button
                                variant="ghost"
                                size="icon"
                                onClick={onToggleTOC}
                                className={`border border-border hover:bg-accent ${isTocOpen ? 'bg-primary text-primary-foreground' : 'bg-background'}`}
                            >
                                <FiBook size={18} />
                            </Button>
                        </TooltipTrigger>
                        <TooltipContent><p>Table of Contents</p></TooltipContent>
                    </Tooltip>
                </TooltipProvider>

                {onToggleSearch && (
                    <TooltipProvider>
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    onClick={onToggleSearch}
                                    className={`border border-border hover:bg-accent ${isSearchOpen ? 'bg-primary text-primary-foreground' : 'bg-background'}`}
                                >
                                    <FiSearch size={18} />
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent><p>Find in Book (Ctrl/Cmd+F)</p></TooltipContent>
                        </Tooltip>
                    </TooltipProvider>
                )}

                {onToggleBookmarks && (
                    <TooltipProvider>
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    onClick={onToggleBookmarks}
                                    className={`border border-border hover:bg-accent ${
                                        isBookmarksOpen
                                            ? 'bg-primary text-primary-foreground'
                                            : isCurrentBookmarked
                                            ? 'bg-background text-amber-500 border-amber-500/40'
                                            : 'bg-background'
                                    }`}
                                >
                                    <FiBookmark size={18} className={isCurrentBookmarked ? 'fill-current' : ''} />
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent><p>Bookmarks</p></TooltipContent>
                        </Tooltip>
                    </TooltipProvider>
                )}

                {leftControls && (
                    <div className="flex gap-2 items-center pl-1">
                        {leftControls}
                    </div>
                )}
            </div>

            {/* Center Info */}
            <div
                className="flex items-center justify-center gap-3 select-none cursor-pointer hover:opacity-80 transition-opacity"
                onClick={onTitleClick}
                title="View Book Details"
            >
                {coverUrl && (
                    <img
                        src={coverUrl}
                        alt="Cover"
                        className="h-10 w-auto rounded shadow-sm opacity-90 object-cover border border-border"
                    />
                )}
                <div className="flex flex-col items-center justify-center">
                    <h1 className="text-sm font-medium text-foreground truncate max-w-[400px] leading-tight text-center">
                        {title}
                    </h1>
                    <div
                        className="flex items-center justify-center gap-2 max-w-[300px] mt-1 cursor-pointer hover:text-foreground/80 transition-colors"
                        onClick={(e) => {
                            if (onToggleTOC) {
                                e.stopPropagation();
                                onToggleTOC();
                            }
                        }}
                    >
                        <span className="text-xs text-foreground truncate font-light">
                            {subtitle || 'Table of Contents'}
                        </span>
                        {progress !== undefined && progress > 0 && (
                            <span className="text-foreground font-mono text-[10px] shrink-0">{Math.round(progress)}%</span>
                        )}
                    </div>
                </div>
            </div>

            {/* Right Controls (Settings, Chat, Close — revealed on header / top-right hover, focus, or when Chat is open) */}
            <div
                className={`absolute right-4 top-4 flex gap-2 transition-opacity duration-200 ${
                    isChatOpen
                        ? 'opacity-100'
                        : 'opacity-0 group-hover/header:opacity-100 hover:opacity-100 focus-within:opacity-100'
                }`}
            >
                {onToggleSettings && (
                    <TooltipProvider>
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <Button variant="ghost" size="icon" onClick={onToggleSettings} className="bg-background border border-border hover:bg-accent">
                                    <FiSettings size={20} />
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent><p>Appearance Settings</p></TooltipContent>
                        </Tooltip>
                    </TooltipProvider>
                )}

                <TooltipProvider>
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <Button
                                variant="ghost"
                                size="icon"
                                onClick={onToggleChat}
                                className={`border border-border hover:bg-accent ${isChatOpen ? 'bg-primary text-primary-foreground' : 'bg-background'}`}
                            >
                                <FiMessageSquare size={20} />
                            </Button>
                        </TooltipTrigger>
                        <TooltipContent><p>Chat with Book</p></TooltipContent>
                    </Tooltip>
                </TooltipProvider>

                <TooltipProvider>
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <Button variant="ghost" size="icon" onClick={onClose} className="bg-background border border-border hover:bg-destructive/10 hover:text-destructive">
                                <FiX size={20} />
                            </Button>
                        </TooltipTrigger>
                        <TooltipContent><p>Close Book</p></TooltipContent>
                    </Tooltip>
                </TooltipProvider>
            </div>
        </div>
    );
};
