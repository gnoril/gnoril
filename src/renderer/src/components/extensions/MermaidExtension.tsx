import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer, NodeViewWrapper } from '@tiptap/react';
import React, { useState, useEffect, useRef } from 'react';
import mermaid from 'mermaid';

mermaid.initialize({
    startOnLoad: false,
    theme: 'dark',
});

const MermaidComponent = (props: any) => {
    const [code, setCode] = useState(props.node.attrs.code || 'graph TD\nA[Start] --> B[End]');
    const [svg, setSvg] = useState('');
    const [error, setError] = useState('');
    const [isEditing, setIsEditing] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);

    const renderDiagram = async (currentCode: string) => {
        try {
            const id = `mermaid-${Math.random().toString(36).substr(2, 9)}`;
            const { svg } = await mermaid.render(id, currentCode);
            setSvg(svg);
            setError('');
        } catch (e) {
            console.error('Mermaid error:', e);
            // Keep previous SVG if possible, or show error
            setError('Syntax error in Mermaid diagram');
        }
    };

    useEffect(() => {
        renderDiagram(code);
    }, [code]);

    const handleCodeChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
        const newCode = e.target.value;
        setCode(newCode);
        props.updateAttributes({ code: newCode });
    };

    return (
        <NodeViewWrapper className="mermaid-component my-4 p-2 border border-white/10 rounded bg-white/5 relative group">
            <div className="flex justify-between items-center mb-2">
                <span className="text-xs text-white/50 font-mono">Mermaid Diagram</span>
                <button
                    className="text-xs bg-white/10 hover:bg-white/20 px-2 py-1 rounded text-white transition-colors"
                    onClick={() => setIsEditing(!isEditing)}
                >
                    {isEditing ? 'Hide Source' : 'Edit Source'}
                </button>
            </div>

            {isEditing && (
                <textarea
                    className="w-full h-32 bg-black/50 text-white font-mono text-sm p-2 rounded border border-white/10 mb-2 focus:outline-none focus:border-white/30"
                    value={code}
                    onChange={handleCodeChange}
                />
            )}

            {error && <div className="text-red-400 text-xs mb-2">{error}</div>}

            <div
                ref={containerRef}
                className="mermaid-preview overflow-x-auto p-4 bg-white/90 rounded text-center min-h-[100px] flex items-center justify-center"
                dangerouslySetInnerHTML={{ __html: svg }}
            />
        </NodeViewWrapper>
    );
};

export const MermaidExtension = Node.create({
    name: 'mermaid',

    group: 'block',

    atom: true,

    addAttributes() {
        return {
            code: {
                default: 'graph TD\nA[Client] --> B[Load Balancer]\nB --> C[Server01]\nB --> D[Server02]',
            },
        };
    },

    parseHTML() {
        return [
            {
                tag: 'mermaid-diagram',
            },
        ];
    },

    renderHTML({ HTMLAttributes }) {
        return ['mermaid-diagram', mergeAttributes(HTMLAttributes)];
    },

    addNodeView() {
        return ReactNodeViewRenderer(MermaidComponent);
    },
});
