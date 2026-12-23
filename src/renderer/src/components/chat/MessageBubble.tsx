import React, { useState } from 'react';
import type { Message } from '@/types/chat';
import { TagRenderer } from './TagRenderer';
import { MarkdownRenderer } from './MarkdownRenderer';
import { ChevronDown, ChevronUp, BookOpen } from 'lucide-react';

// Minimal collapsible sources display
const SourcesSection: React.FC<{
    references: { id: string; text: string; score: number; location?: string }[];
    onNavigate?: (location: string, snippet?: string) => void;
}> = ({ references, onNavigate }) => {
    const [expanded, setExpanded] = useState(false);

    return (
        <div className="mt-3 pt-2 border-t border-white/5">
            <button
                onClick={() => setExpanded(!expanded)}
                className="flex items-center gap-2 text-[11px] text-foreground/50 hover:text-foreground/70 transition-colors w-full"
            >
                <BookOpen size={12} className="opacity-60" />
                <span>{references.length} source{references.length !== 1 ? 's' : ''}</span>
                {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </button>

            {expanded && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                    {references.map((ref, idx) => (
                        <div
                            key={ref.id || idx}
                            className="group relative"
                        >
                            <button
                                type="button"
                                disabled={!ref.location || !onNavigate}
                                onClick={() => ref.location && onNavigate?.(ref.location, ref.text)}
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] bg-white/5 text-foreground/60 border border-white/5 hover:bg-white/10 hover:text-foreground/80 transition-colors ${ref.location && onNavigate ? 'cursor-pointer' : 'cursor-default'}`}
                            >
                                [{idx + 1}]
                            </button>
                            {/* Tooltip on hover */}
                            {ref.text && (
                                <div className="absolute bottom-full left-0 mb-1 hidden group-hover:block z-50 w-64 max-w-xs">
                                    <div className="bg-background/95 backdrop-blur border border-white/10 rounded-lg shadow-lg p-2 text-[11px] text-foreground/80 italic">
                                        "{ref.text}"
                                    </div>
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

interface MessageBubbleProps {
    message: Message;
    onTagClick: (tag: string, refs?: Record<string, string>) => void;
    getTooltip: (tag: string, refs?: Record<string, string>) => React.ReactNode;
    onNavigate?: (location: string, snippet?: string) => void;
}

export const MessageBubble: React.FC<MessageBubbleProps> = ({
    message,
    onTagClick,
    getTooltip,
    onNavigate
}) => {
    const isUser = message.role === 'user';

    return (
        <div className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} mb-4`}>
            <div
                className={`max-w-[85%] rounded-2xl px-4 py-3 shadow-sm ${isUser
                    ? 'bg-primary/10 text-foreground rounded-tr-sm'
                    : 'bg-white/5 text-foreground rounded-tl-sm'
                    }`}
            >
                {/* Attached Segments */}
                {message.segments && message.segments.length > 0 && (
                    <div className="flex flex-wrap gap-2 mb-2">
                        {message.segments.map((segment, index) => (
                            <div
                                key={index}
                                className="bg-background/40 backdrop-blur-sm rounded px-2 py-1 text-xs border border-white/5 flex items-center gap-1 max-w-full"
                            >
                                <span className="italic opacity-70 line-clamp-2 border-l-2 border-primary/50 pl-1">
                                    "{segment.text}"
                                </span>
                            </div>
                        ))}
                    </div>
                )}

                {/* Message Content */}
                <div className="text-sm leading-relaxed break-words">
                    {isUser ? (
                        <TagRenderer
                            content={message.content}
                            refs={message.refs}
                            onTagClick={onTagClick}
                            getTooltip={getTooltip}
                        />
                    ) : (
                        <>
                            <MarkdownRenderer content={message.content} references={message.references} onNavigate={onNavigate} />
                            {message.isStreaming && (
                                <>
                                    <style>
                                        {`@keyframes slowBlink { 0%, 100% { opacity: 1; } 50% { opacity: 0; } }`}
                                    </style>
                                    <span
                                        className="inline-block w-2 h-4 bg-primary/70 ml-0.5 align-middle rounded-sm"
                                        style={{ animation: 'slowBlink 1.5s ease-in-out infinite' }}
                                    />
                                </>
                            )}

                            {/* References/Sources Section - Minimal collapsible design */}
                            {message.references && message.references.length > 0 && (
                                <SourcesSection references={message.references} onNavigate={onNavigate} />
                            )}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
};
