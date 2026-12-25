import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { TikzRenderer } from './TikzRenderer';

interface MarkdownRendererProps {
    content: string;
    /** Sources for the message, in citation order ([1] = references[0]) */
    references?: { location?: string; text?: string }[];
    onNavigate?: (location: string, snippet?: string) => void;
}

// ReactMarkdown has already separated real links and inline code from text.
const INLINE_TOKENS = /(<br\s*\/?>|【\d+】|\[\d+\])/gi;
const MarkdownLinkContext = React.createContext(false);

type InlineTextProps = Pick<MarkdownRendererProps, 'references' | 'onNavigate'> & {
    children: React.ReactNode;
};

function InlineText({ children, references, onNavigate }: InlineTextProps) {
    const inLink = React.useContext(MarkdownLinkContext);
    return React.Children.map(children, (child) => {
        if (typeof child !== 'string') return child;
        return child.split(INLINE_TOKENS).map((part, i) => {
            if (/^<br\s*\/?>$/i.test(part)) return <br key={i} />;
            const cite = /^(?:【(\d+)】|\[(\d+)\])$/.exec(part);
            if (!cite || inLink) return part;
            const n = Number(cite[1] ?? cite[2]);
            const reference = references?.[n - 1];
            if (cite[2] && !reference) return part;
            const location = reference?.location;
            const clickable = !!location && !!onNavigate;
            return (
                <button
                    key={i}
                    type="button"
                    disabled={!clickable}
                    onClick={() => location && onNavigate?.(location, reference?.text)}
                    title={clickable ? `Go to source ${n}` : `Source ${n}`}
                    className={`inline-flex items-center align-baseline mx-0.5 px-1.5 rounded-full text-[10px] bg-white/5 text-foreground/60 border border-white/10 transition-colors ${clickable ? 'cursor-pointer hover:bg-white/10 hover:text-foreground/90' : 'cursor-default'}`}
                >
                    {n}
                </button>
            );
        });
    });
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({ content, references, onNavigate }) => {
    const enrich = (children: React.ReactNode) => (
        <InlineText references={references} onNavigate={onNavigate}>{children}</InlineText>
    );

    return (
        <ReactMarkdown
            remarkPlugins={[remarkGfm, remarkMath]}
            rehypePlugins={[rehypeKatex]}
            components={{
                // Headings with clear editorial hierarchy (Tailwind preflight resets h1-h4 outside .prose)
                h1: ({ children }) => <h1 className="text-2xl font-bold tracking-tight leading-tight mt-6 mb-3 first:mt-0">{enrich(children)}</h1>,
                h2: ({ children }) => <h2 className="text-xl font-semibold tracking-tight leading-snug mt-5 mb-2.5 pb-1.5 border-b border-border/50 first:mt-0">{enrich(children)}</h2>,
                h3: ({ children }) => <h3 className="text-lg font-semibold leading-snug mt-4 mb-2 first:mt-0">{enrich(children)}</h3>,
                h4: ({ children }) => <h4 className="text-base font-semibold tracking-wide text-foreground/85 mt-3 mb-1.5 first:mt-0">{enrich(children)}</h4>,
                // Generous, readable paragraph spacing
                p: ({ children }) => <p className="mb-3.5 last:mb-0 leading-[1.75]">{enrich(children)}</p>,
                // Lists
                ul: ({ children }) => <ul className="list-disc list-outside mb-3.5 space-y-1.5 pl-6">{children}</ul>,
                ol: ({ children }) => <ol className="list-decimal list-outside mb-3.5 space-y-1.5 pl-6">{children}</ol>,
                li: ({ children }) => <li className="leading-[1.7] [&>p]:inline">{enrich(children)}</li>,
                // Tables
                table: ({ children }) => (
                    <div className="overflow-x-auto my-2">
                        <table className="w-full border-collapse text-xs">{children}</table>
                    </div>
                ),
                thead: ({ children }) => <thead className="bg-white/5">{children}</thead>,
                th: ({ children }) => (
                    <th className="border border-white/10 px-2 py-1 text-left font-semibold align-top">{enrich(children)}</th>
                ),
                td: ({ children }) => (
                    <td className="border border-white/10 px-2 py-1 align-top">{enrich(children)}</td>
                ),
                // Code blocks - detect tikz language for diagram rendering
                code: ({ className, children, ...props }) => {
                    const match = /language-(\w+)/.exec(className || '');
                    const language = match ? match[1] : null;
                    const isInline = !className;

                    // Handle TikZ code blocks
                    if (language === 'tikz' || language === 'tikzpicture') {
                        const code = String(children).replace(/\n$/, '');
                        return <TikzRenderer code={code} />;
                    }

                    return isInline ? (
                        <code className="bg-black/20 px-1 py-0.5 rounded text-xs font-mono" {...props}>
                            {children}
                        </code>
                    ) : (
                        <code className="block bg-black/30 p-2 rounded text-xs font-mono overflow-x-auto mb-1" {...props}>
                            {children}
                        </code>
                    );
                },
                pre: ({ children }) => <pre className="mb-1">{children}</pre>,
                // Blockquotes
                blockquote: ({ children }) => (
                    <blockquote className="border-l-2 border-primary/50 pl-2 italic opacity-80 mb-1">
                        {enrich(children)}
                    </blockquote>
                ),
                // Links
                a: ({ href, children }) => (
                    <a href={href} className="text-primary hover:underline" target="_blank" rel="noopener noreferrer">
                        <MarkdownLinkContext.Provider value={true}>{children}</MarkdownLinkContext.Provider>
                    </a>
                ),
                // Strong/Bold
                strong: ({ children }) => <strong className="font-semibold">{enrich(children)}</strong>,
                // Emphasis/Italic
                em: ({ children }) => <em className="italic">{enrich(children)}</em>,
            }}
        >
            {content ?? ''}
        </ReactMarkdown>
    );
};
