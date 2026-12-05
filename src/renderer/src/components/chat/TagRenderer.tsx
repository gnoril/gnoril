import React from 'react';
import {
    Tooltip,
    TooltipContent,
    TooltipTrigger,
    TooltipProvider
} from "@/components/ui/tooltip";

interface TagRendererProps {
    content: string;
    refs?: Record<string, string>;
    onTagClick: (tag: string, refs?: Record<string, string>) => void;
    getTooltip: (tag: string, refs?: Record<string, string>) => React.ReactNode;
    className?: string;
}

export const TagRenderer: React.FC<TagRendererProps> = ({
    content,
    refs,
    onTagClick,
    getTooltip,
    className
}) => {
    // Split content by tags (@, #, %, &) or spaces
    // Regex explanation:
    // (?=[@#%&]) -> Lookahead for start of tag (split before it)
    // (?<=[^@#%&]\s) -> Lookbehind for space after non-tag (split after word end)
    // This isn't perfect but matches logical separation.
    // simpler approach used in legacy code: split by whitespace mostly.

    // We'll use a robust split that preserves delimiters to identify tags,
    // but we explicitly EXCLUDE \u00A0 (non-breaking space) from the split delimiter
    // so that multi-word tags (connected by \u00A0) remain as single tokens.
    const parts = (content ?? '').split(/([ \t\n\r]+)/);

    return (
        <span className={className}>
            {parts.map((part, i) => {
                // Check if part is a tag. Use a regex that allows non-breaking spaces.
                // \S matches non-whitespace (excludes \u00A0). We want to INCLUDE \u00A0.
                const isTag = /^[@#%&](?:[^\s]|\u00A0)+$/.test(part);

                if (isTag) {
                    let typeClass = '';
                    if (part.startsWith('#')) typeClass = 'bg-blue-500/20 text-blue-800 dark:bg-blue-500/20 dark:text-blue-200 hover:bg-blue-500/30 dark:hover:bg-blue-500/30';
                    else if (part.startsWith('@')) typeClass = 'bg-green-500/20 text-green-800 dark:bg-green-500/20 dark:text-green-200 hover:bg-green-500/30 dark:hover:bg-green-500/30';
                    else if (part.startsWith('%')) typeClass = 'bg-yellow-500/20 text-yellow-800 dark:bg-yellow-500/20 dark:text-yellow-200 hover:bg-yellow-500/30 dark:hover:bg-yellow-500/30';
                    else if (part.startsWith('&')) typeClass = 'bg-purple-500/20 text-purple-800 dark:bg-purple-500/20 dark:text-purple-200 hover:bg-purple-500/30 dark:hover:bg-purple-500/30';

                    return (
                        <TooltipProvider key={i}>
                            <Tooltip delayDuration={300}>
                                <TooltipTrigger asChild>
                                    <span
                                        className={`inline-block rounded-sm px-1 mx-0.5 text-xs cursor-pointer hover:underline align-middle pointer-events-auto ${typeClass}`}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            onTagClick(part, refs);
                                        }}
                                    >
                                        {part}
                                    </span>
                                </TooltipTrigger>
                                <TooltipContent className="bg-background text-foreground border border-border max-w-sm p-3 z-50">
                                    <div className="text-sm leading-relaxed whitespace-pre-wrap">
                                        {getTooltip(part, refs)}
                                    </div>
                                </TooltipContent>
                            </Tooltip>
                        </TooltipProvider>
                    );
                }

                return <span key={i}>{part}</span>;
            })}
        </span>
    );
};
