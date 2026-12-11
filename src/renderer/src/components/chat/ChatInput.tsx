import React, { useRef, useEffect } from 'react';
import { Send, X, Loader2 } from 'lucide-react';
import { Button } from "@/components/ui/button";
import { TagRenderer } from './TagRenderer';
import type { SelectedSegment } from '@/types/chat';

interface ChatInputProps {
    value: string;
    onChange: (value: string) => void;
    onSend: () => void;
    onKeyDown: (e: React.KeyboardEvent) => void;

    // Attachments
    attachedImages: string[];
    selectedSegments: SelectedSegment[];
    onRemoveImage: (index: number) => void;
    onRemoveSegment: (index: number) => void;
    onDrop: (e: React.DragEvent) => void;
    onPaste?: (e: React.ClipboardEvent) => void;

    // Tag Navigation in Overlay
    onTagClick: (tag: string, refs?: Record<string, string>) => void;
    getTooltip: (tag: string, refs?: Record<string, string>) => React.ReactNode;

    refs?: Record<string, string>;
    placeholder?: string;
    disabled?: boolean;
}

export const ChatInput: React.FC<ChatInputProps> = ({
    value,
    onChange,
    onSend,
    onKeyDown,
    attachedImages,
    selectedSegments,
    onRemoveImage,
    onRemoveSegment,
    onDrop,
    onPaste,
    onTagClick,
    getTooltip,
    refs,
    placeholder = "Type... (# chapters, @ highlights)",
    disabled = false
}) => {
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const overlayRef = useRef<HTMLDivElement>(null);

    // Sync scroll between textarea and overlay
    const handleScroll = () => {
        if (textareaRef.current && overlayRef.current) {
            overlayRef.current.scrollTop = textareaRef.current.scrollTop;
        }
    };

    // Focus the textarea (caret at end) when the input mounts - i.e. when the chat opens or
    // when it comes back after the @/# picker - and again when it becomes enabled after sending.
    useEffect(() => {
        const el = textareaRef.current;
        if (!el || disabled) return;
        el.focus();
        const end = el.value.length;
        el.setSelectionRange(end, end);
    }, [disabled]);

    // Auto-resize textarea
    useEffect(() => {
        if (textareaRef.current) {
            textareaRef.current.style.height = 'auto';
            textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, 150) + 'px';
        }
    }, [value]);

    const handleDragOver = (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        // Handle Backspace for Tags
        if (e.key === 'Backspace' && textareaRef.current) {
            const cursor = textareaRef.current.selectionStart;
            const selectionEnd = textareaRef.current.selectionEnd;

            // Only if no text is selected (cursor is a caret)
            if (cursor === selectionEnd) {
                const textBefore = value.slice(0, cursor);

                // Check if we are immediately after a tag
                // Matches: start char (@#%&) followed by one or more non-whitespace chars (including \u00A0)
                const match = textBefore.match(/([@#%&](?:[^\s]|\u00A0)+)$/);

                if (match) {
                    e.preventDefault();
                    const matchLength = match[1].length;
                    const newValue = value.slice(0, cursor - matchLength) + value.slice(cursor);
                    onChange(newValue);
                    return;
                }
            }
        }

        // Pass through to original handler (e.g. for Enter key)
        onKeyDown(e);
    };

    return (
        <div className="p-4 bg-transparent shrink-0 relative">
            {/* Attached Images/Segments Display */}
            {(selectedSegments.length > 0 || attachedImages.length > 0) && (
                <div className="flex flex-wrap gap-2 mb-3 max-h-32 overflow-y-auto w-full">
                    {attachedImages.map((src, index) => (
                        <div key={`img-${index}`} className="relative group">
                            <img src={src} alt="Attached" className="h-12 w-auto rounded border border-border" />
                            <button
                                onClick={() => onRemoveImage(index)}
                                className="absolute -top-1 -right-1 bg-red-500 rounded-full p-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
                            >
                                <X size={8} className="text-foreground" />
                            </button>
                        </div>
                    ))}
                    {selectedSegments.map((segment, index) => (
                        <div key={`seg-${index}`} className="flex items-center gap-1 py-1 px-2 h-auto whitespace-normal text-left bg-muted text-foreground/85 rounded text-xs border border-border">
                            <span className="line-clamp-2 max-w-[200px] text-xs">"{segment.text}"</span>
                            <button
                                onClick={() => onRemoveSegment(index)}
                                className="ml-1 hover:text-foreground opacity-50 hover:opacity-100"
                            >
                                <X size={12} />
                            </button>
                        </div>
                    ))}
                </div>
            )}

            <div
                className="flex gap-2 items-end p-2 bg-muted/50 border border-border rounded-xl transition-colors hover:border-primary/50 relative group focus-within:ring-1 focus-within:ring-primary/30"
                onDrop={onDrop}
                onDragOver={handleDragOver}
                onPaste={onPaste}
            >
                <div className="relative flex-1 min-h-[40px]">
                    {/* Overlay for Color Highlighting & Tooltips */}
                    <div
                        ref={overlayRef}
                        className="absolute inset-0 bg-transparent whitespace-pre-wrap break-words pointer-events-none p-2 font-sans leading-relaxed text-foreground/90 overflow-hidden z-20"
                        style={{
                            fontFamily: 'inherit',
                            fontSize: '0.875rem',
                            lineHeight: '1.25rem'
                        }}
                        aria-hidden="true"
                    >
                        {/* We use TagRenderer here but with pointer-events-auto on inner spans */}
                        <TagRenderer
                            content={value}
                            refs={refs}
                            onTagClick={onTagClick}
                            getTooltip={getTooltip}
                            className="pointer-events-none"
                        />
                        {/* Ensure a trailing space or char to match textarea height if needed */}
                        {value.endsWith('\n') && <br />}
                    </div>

                    <textarea
                        ref={textareaRef}
                        value={value}
                        onChange={(e) => onChange(e.target.value)}
                        onScroll={handleScroll}
                        onKeyDown={handleKeyDown}
                        placeholder={placeholder}
                        disabled={disabled}
                        className="w-full bg-transparent border-none min-h-[40px] max-h-[150px] resize-none focus:ring-0 focus:outline-none p-2 placeholder:text-foreground/20 text-foreground/90 text-sm font-sans leading-relaxed block"
                        style={{
                            color: 'transparent',
                            caretColor: 'var(--foreground)', // Use CSS variable for caret
                            fontFamily: 'inherit',
                            fontSize: '0.875rem',
                            lineHeight: '1.25rem'
                        }}
                    />
                </div>

                <Button
                    onClick={onSend}
                    size="icon"
                    variant="ghost"
                    disabled={disabled || (!value.trim() && attachedImages.length === 0 && selectedSegments.length === 0)}
                    className="h-10 w-10 shrink-0 hover:bg-muted opacity-70 hover:opacity-100 mb-0.5 z-20"
                >
                    {disabled ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
                </Button>
            </div>

            {/* Helper Text */}
            <div className="absolute bottom-1 right-20 text-[10px] text-foreground/20 pointer-events-none opacity-0 group-focus-within:opacity-100 transition-opacity">
                Type @ for highlights, # for chapters
            </div>
        </div>
    );
};
