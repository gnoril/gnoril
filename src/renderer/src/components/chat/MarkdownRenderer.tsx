import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { TikzRenderer } from './TikzRenderer';

interface MarkdownRendererProps {
    content: string;
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({ content }) => {
    return (
        <ReactMarkdown
            remarkPlugins={[remarkGfm, remarkMath]}
            rehypePlugins={[rehypeKatex]}
            components={{
                // Compact spacing for paragraphs
                p: ({ children }) => <p className="mb-1 last:mb-0">{children}</p>,
                // Lists
                ul: ({ children }) => <ul className="list-disc list-inside mb-1 ml-2">{children}</ul>,
                ol: ({ children }) => <ol className="list-decimal list-inside mb-1 ml-2">{children}</ol>,
                li: ({ children }) => <li className="mb-0.5">{children}</li>,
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
                        {children}
                    </blockquote>
                ),
                // Links
                a: ({ href, children }) => (
                    <a href={href} className="text-primary hover:underline" target="_blank" rel="noopener noreferrer">
                        {children}
                    </a>
                ),
                // Strong/Bold
                strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
                // Emphasis/Italic
                em: ({ children }) => <em className="italic">{children}</em>,
            }}
        >
            {content ?? ''}
        </ReactMarkdown>
    );
};
