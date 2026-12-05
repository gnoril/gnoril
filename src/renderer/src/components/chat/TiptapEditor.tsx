
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Mention from '@tiptap/extension-mention';
import { Markdown } from 'tiptap-markdown';
import Image from '@tiptap/extension-image';
import Tippy from '@tippyjs/react';
import { PluginKey } from '@tiptap/pm/state';
import { Table } from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import MathExtension from '@tiptap/extension-mathematics';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { common, createLowlight } from 'lowlight';
import { MermaidExtension } from '../extensions/MermaidExtension';
import { TextStyle } from '@tiptap/extension-text-style';
import { Color } from '@tiptap/extension-color';
import Highlight from '@tiptap/extension-highlight';
// import { useBookStore } from '@/stores';
import type { TOCItem, Annotation, Note } from '@/types';

import {
    Bold, Italic, Strikethrough, Code,
    Heading1, Heading2, Heading3,
    List, ListOrdered, Quote,
    Minus, Undo, Redo,
    Table as TableIcon, Sigma,
    Palette, Highlighter, Network, X
} from 'lucide-react';

const lowlight = createLowlight(common);

export interface TiptapEditorProps {
    content: string;
    onUpdate: (c: string) => void;
    toc: TOCItem[];
    annotations: Annotation[];
    notes: Note[];
    availableBooks: { id: string; title: string; author?: string; coverImage?: string }[];
    onNavigate?: (ref: string) => void;
    onOpenNote?: (noteId: string) => void;
    onSwitchBook?: (bookId: string, context?: { type: 'note' | 'highlight'; id?: string }) => void;
    activeNoteId?: string;
    minimal?: boolean;
    onSubmit?: (content: string) => void;
    bookKey?: string;
}

const ColorSelector = ({ onSelect, isOpen }: { onSelect: (color: string) => void, isOpen: boolean }) => {
    const colors = ['#FFFFFF', '#9CA3AF', '#000000', '#EF4444', '#F59E0B', '#10B981', '#3B82F6', '#6366F1', '#8B5CF6', '#EC4899'];
    if (!isOpen) return null;
    return (
        <div className="p-2 bg-background border border-border rounded-lg grid grid-cols-5 gap-1">
            {colors.map(color => (
                <button
                    key={color}
                    className="w-5 h-5 rounded-sm border border-border hover:border-white transition-colors"
                    style={{ backgroundColor: color }}
                    onClick={() => onSelect(color)}
                />
            ))}
            <button
                className="w-5 h-5 rounded-sm border border-border hover:border-white transition-colors flex items-center justify-center text-foreground/50 bg-transparent"
                onClick={() => onSelect('')}
                title="Clear"
            >
                <X className="w-3 h-3" />
            </button>
        </div>
    );
};

const TableSelector = ({ onSelect }: { onSelect: (rows: number, cols: number) => void }) => {
    const [hovered, setHovered] = useState<{ r: number, c: number } | null>(null);

    return (
        <div className="p-2 w-auto bg-background border border-border rounded-lg">
            <div className="text-xs text-center text-foreground/70 mb-2 font-mono">
                {hovered ? `${hovered.r} x ${hovered.c}` : 'Select table size'}
            </div>
            <div
                className="grid gap-0.5"
                style={{ gridTemplateColumns: 'repeat(10, 1fr)' }}
                onMouseLeave={() => setHovered(null)}
            >
                {Array.from({ length: 100 }).map((_, i) => {
                    const r = Math.floor(i / 10) + 1;
                    const c = (i % 10) + 1;
                    const isActive = hovered && r <= hovered.r && c <= hovered.c;
                    return (
                        <div
                            key={i}
                            className={`w-3 h-3 rounded-sm cursor-pointer border transition-colors ${isActive ? 'bg-primary border-primary' : 'bg-white/5 border-border'}`}
                            onMouseEnter={() => setHovered({ r, c })}
                            onClick={() => onSelect(r, c)}
                        />
                    );
                })}
            </div>
        </div>
    );
};

// Suggestion List
const SuggestionList = React.forwardRef((props: any, ref) => {
    const [selectedIndex, setSelectedIndex] = useState(0);

    const selectItem = (index: number) => {
        const item = props.items[index];
        if (item) {
            props.command(item);
        }
    };

    React.useImperativeHandle(ref, () => ({
        onKeyDown: ({ event }: { event: KeyboardEvent }) => {
            if (event.key === 'ArrowUp') {
                setSelectedIndex((selectedIndex + props.items.length - 1) % props.items.length);
                return true;
            }
            if (event.key === 'ArrowDown') {
                setSelectedIndex((selectedIndex + 1) % props.items.length);
                return true;
            }
            if (event.key === 'Enter') {
                selectItem(selectedIndex);
                return true;
            }
            return false;
        },
    }));

    useEffect(() => {
        setSelectedIndex(0);
    }, [props.items]);

    return (
        <div className="bg-popover text-popover-foreground border border-border rounded-xl p-2 shadow-xl max-h-48 overflow-y-auto w-64">
            {props.items.length ? (
                props.items.map((item: any, index: number) => (
                    <button
                        className={`block w-full text-left px-3 py-2 text-xs rounded cursor-pointer truncate transition-colors ${index === selectedIndex ? 'bg-accent text-accent-foreground font-medium' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}
                        key={index}
                        onClick={() => selectItem(index)}
                    >
                        {item.renderLabel ? item.renderLabel(item) : (item.label || item)}
                    </button>
                ))
            ) : (
                <div className="px-3 py-2 text-xs text-muted-foreground italic">No results</div>
            )}
        </div>
    );
});

// Helper for Tiptap
const flattenTOC = (items: TOCItem[]): TOCItem[] => {
    let result: TOCItem[] = [];
    items.forEach(item => {
        result.push(item);
        if (item.subitems) {
            result = result.concat(flattenTOC(item.subitems));
        }
    });
    return result;
};

// Editor Toolbar
const EditorToolbar = ({ editor }: { editor: any }) => {
    const [isTableOpen, setIsTableOpen] = useState(false);
    const [isColorOpen, setIsColorOpen] = useState(false);
    const [isHighlightOpen, setIsHighlightOpen] = useState(false);
    if (!editor) return null;

    return (
        <div className="border-b border-white/5 p-1 mb-2 flex flex-wrap gap-0.5 items-center bg-white/5 rounded-t-lg">
            {/* History */}
            <div className="flex gap-0.5 border-r border-border pr-1 mr-1">
                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => editor.chain().focus().undo().run()} disabled={!editor.can().undo()}>
                    <Undo className="h-3 w-3" />
                </Button>
                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => editor.chain().focus().redo().run()} disabled={!editor.can().redo()}>
                    <Redo className="h-3 w-3" />
                </Button>
            </div>

            {/* Headings */}
            <div className="flex gap-0.5 border-r border-border pr-1 mr-1">
                {[1, 2, 3].map(level => (
                    <Button
                        key={level}
                        variant="ghost"
                        size="icon"
                        className={`h-6 w-6 ${editor.isActive('heading', { level }) ? 'bg-white/20 text-foreground' : 'text-foreground/50 hover:text-foreground'}`}
                        onClick={() => editor.chain().focus().toggleHeading({ level: level as any }).run()}
                        title={`Heading ${level}`}
                    >
                        {level === 1 ? <Heading1 className="h-3 w-3" /> : level === 2 ? <Heading2 className="h-3 w-3" /> : <Heading3 className="h-3 w-3" />}
                    </Button>
                ))}
            </div>

            {/* Formatting */}
            <div className="flex gap-0.5 border-r border-border pr-1 mr-1">
                <Button variant="ghost" size="icon" className={`h-6 w-6 ${editor.isActive('bold') ? 'bg-white/20' : 'text-foreground/50'}`} onClick={() => editor.chain().focus().toggleBold().run()}><Bold className="h-3 w-3" /></Button>
                <Button variant="ghost" size="icon" className={`h-6 w-6 ${editor.isActive('italic') ? 'bg-white/20' : 'text-foreground/50'}`} onClick={() => editor.chain().focus().toggleItalic().run()}><Italic className="h-3 w-3" /></Button>
                <Button variant="ghost" size="icon" className={`h-6 w-6 ${editor.isActive('strike') ? 'bg-white/20' : 'text-foreground/50'}`} onClick={() => editor.chain().focus().toggleStrike().run()}><Strikethrough className="h-3 w-3" /></Button>
                <Button variant="ghost" size="icon" className={`h-6 w-6 ${editor.isActive('code') ? 'bg-white/20' : 'text-foreground/50'}`} onClick={() => editor.chain().focus().toggleCode().run()}><Code className="h-3 w-3" /></Button>

                {/* Color Popovers */}
                <Popover open={isColorOpen} onOpenChange={setIsColorOpen}>
                    <PopoverTrigger asChild>
                        <Button variant="ghost" size="icon" className="h-6 w-6"><Palette className="h-3 w-3" style={{ color: editor.getAttributes('textStyle').color }} /></Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0 border-none bg-transparent shadow-none" side="bottom" align="start">
                        <ColorSelector isOpen={true} onSelect={(color) => { if (color) editor.chain().focus().setColor(color).run(); else editor.chain().focus().unsetColor().run(); setIsColorOpen(false); }} />
                    </PopoverContent>
                </Popover>

                <Popover open={isHighlightOpen} onOpenChange={setIsHighlightOpen}>
                    <PopoverTrigger asChild>
                        <Button variant="ghost" size="icon" className="h-6 w-6"><Highlighter className="h-3 w-3" style={{ color: editor.getAttributes('highlight').color }} /></Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0 border-none bg-transparent shadow-none" side="bottom" align="start">
                        <ColorSelector isOpen={true} onSelect={(color) => { if (color) editor.chain().focus().toggleHighlight({ color }).run(); else editor.chain().focus().unsetHighlight().run(); setIsHighlightOpen(false); }} />
                    </PopoverContent>
                </Popover>
            </div>

            {/* Lists etc. */}
            <div className="flex gap-0.5 border-r border-border pr-1 mr-1">
                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => editor.chain().focus().toggleBulletList().run()}><List className="h-3 w-3" /></Button>
                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => editor.chain().focus().toggleOrderedList().run()}><ListOrdered className="h-3 w-3" /></Button>
            </div>

            <div className="flex gap-0.5 border-r border-border pr-1 mr-1">
                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => editor.chain().focus().toggleBlockquote().run()}><Quote className="h-3 w-3" /></Button>
                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => editor.chain().focus().setHorizontalRule().run()}><Minus className="h-3 w-3" /></Button>
            </div>

            {/* Tables & Mermaid */}
            <div className="flex gap-0.5">
                <Popover open={isTableOpen} onOpenChange={setIsTableOpen}>
                    <PopoverTrigger asChild>
                        <Button variant="ghost" size="icon" className="h-6 w-6"><TableIcon className="h-3 w-3" /></Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0 border-none bg-transparent shadow-none" side="bottom" align="start">
                        <TableSelector onSelect={(rows, cols) => { editor.chain().focus().insertTable({ rows, cols, withHeaderRow: true }).run(); setIsTableOpen(false); }} />
                    </PopoverContent>
                </Popover>

                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => editor.chain().focus().toggleMath().run()}><Sigma className="h-3 w-3" /></Button>
                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => editor.chain().focus().insertContent({ type: 'mermaid' }).run()}><Network className="h-3 w-3" /></Button>
            </div>
        </div>
    );
};


export const TiptapEditor: React.FC<TiptapEditorProps> = (props) => {
    // State for suggestion popup
    const [suggestionProps, setSuggestionProps] = useState<any>(null);
    const suggestionListRef = useRef<any>(null);
    const instanceId = useRef(`editor_${Math.random().toString(36).substr(2, 9)}`).current;

    // Global data
    // const books = useBookStore(state => state.books);

    // Refs for extensions
    const tocRef = useRef(props.toc);
    const annotationsRef = useRef(props.annotations);
    const notesRef = useRef(props.notes);
    const availableBooksRef = useRef(props.availableBooks);

    useEffect(() => {
        tocRef.current = props.toc;
        annotationsRef.current = props.annotations;
        notesRef.current = props.notes;
        availableBooksRef.current = props.availableBooks;
    }, [props.toc, props.annotations, props.notes, props.availableBooks]);

    const extensions = useMemo(() => {
        return [
            StarterKit.configure({
                codeBlock: false, // Lowlight used
            }),
            Markdown,
            TextStyle,
            Color,
            Highlight.configure({ multicolor: true }),
            Image,
            Table.configure({ resizable: true }),
            TableRow,
            TableHeader,
            TableCell,
            MathExtension,
            CodeBlockLowlight.configure({ lowlight }),
            MermaidExtension,
            // Chapter Mention (#)
            Mention.extend({
                name: 'chapterMention',
                addOptions() {
                    return {
                        ...this.parent?.(),
                        HTMLAttributes: { class: 'chapter-mention' },
                        suggestion: {
                            ...this.parent?.().suggestion,
                            allowSpaces: true,
                            char: '#',
                            pluginKey: new PluginKey(`chapterMention-${instanceId}`),
                            items: ({ query }: { query: string }) => {
                                // Use flat TOC
                                const flatTOC = flattenTOC(tocRef.current);
                                return flatTOC.filter((t: TOCItem) => t.label.toLowerCase().includes(query.toLowerCase())).slice(0, 10)
                                    .map((t: TOCItem) => ({ id: t.href, label: t.label }));
                            },
                            render: () => ({
                                onStart: (props: any) => setSuggestionProps(props),
                                onUpdate: (props: any) => setSuggestionProps(props),
                                onKeyDown: (props: any) => {
                                    if (props.event.key === 'Escape') { setSuggestionProps(null); return true; }
                                    return suggestionListRef.current?.onKeyDown(props);
                                },
                                onExit: () => setSuggestionProps(null),
                            })
                        }
                    } as any;
                },
                renderLabel({ node }: any) { return `#${node.attrs.label}`; }
            }),

            // Highlight Mention (@)
            Mention.extend({
                name: 'highlightMention',
                addOptions() {
                    return {
                        ...this.parent?.(),
                        HTMLAttributes: { class: 'highlight-mention' },
                        suggestion: {
                            ...this.parent?.().suggestion,
                            allowSpaces: true,
                            char: '@',
                            pluginKey: new PluginKey(`highlightMention-${instanceId}`),
                            items: ({ query }: { query: string }) => {
                                return (annotationsRef.current || []).filter(a => (a.text || '').toLowerCase().includes(query.toLowerCase())).slice(0, 10)
                                    .map(a => ({ id: `${props.bookKey || ''}::${a.cfiRange}`, label: (a.text || 'Highlight').substring(0, 30) }));
                            },
                            render: () => ({
                                onStart: (props: any) => setSuggestionProps(props),
                                onUpdate: (props: any) => setSuggestionProps(props),
                                onKeyDown: (props: any) => {
                                    if (props.event.key === 'Escape') { setSuggestionProps(null); return true; }
                                    return suggestionListRef.current?.onKeyDown(props);
                                },
                                onExit: () => setSuggestionProps(null),
                            })
                        }
                    } as any;
                },
                renderLabel({ node }: any) { return `@${node.attrs.label}`; }
            }),

            // Note Mention (%)
            Mention.extend({
                name: 'noteMention',
                addOptions() {
                    return {
                        ...this.parent?.(),
                        HTMLAttributes: { class: 'note-mention' },
                        suggestion: {
                            ...this.parent?.().suggestion,
                            allowSpaces: true,
                            char: '%',
                            pluginKey: new PluginKey(`noteMention-${instanceId}`),
                            items: ({ query }: { query: string }) => {
                                return (notesRef.current || []).filter(n => (n.title || '').toLowerCase().includes(query.toLowerCase())).slice(0, 10)
                                    .map(n => ({ id: `${props.bookKey || ''}::${n.id}`, label: n.title || 'Untitled' }));
                            },
                            render: () => ({
                                onStart: (props: any) => setSuggestionProps(props),
                                onUpdate: (props: any) => setSuggestionProps(props),
                                onKeyDown: (props: any) => {
                                    if (props.event.key === 'Escape') { setSuggestionProps(null); return true; }
                                    return suggestionListRef.current?.onKeyDown(props);
                                },
                                onExit: () => setSuggestionProps(null),
                            })
                        }
                    } as any;
                },
                renderLabel({ node }: any) { return `%${node.attrs.label}`; }
            }),

            // Book Mention (&)
            Mention.extend({
                name: 'bookMention',
                addOptions() {
                    return {
                        ...this.parent?.(),
                        HTMLAttributes: { class: 'book-mention' },
                        suggestion: {
                            ...this.parent?.().suggestion,
                            allowSpaces: true,
                            char: '&',
                            pluginKey: new PluginKey(`bookMention-${instanceId}`),
                            items: ({ query }: { query: string }) => {
                                return (availableBooksRef.current || []).filter(b => (b.title || '').toLowerCase().includes(query.toLowerCase())).slice(0, 10)
                                    .map(b => ({ id: b.id, label: b.title }));
                            },
                            render: () => ({
                                onStart: (props: any) => setSuggestionProps(props),
                                onUpdate: (props: any) => setSuggestionProps(props),
                                onKeyDown: (props: any) => {
                                    if (props.event.key === 'Escape') { setSuggestionProps(null); return true; }
                                    return suggestionListRef.current?.onKeyDown(props);
                                },
                                onExit: () => setSuggestionProps(null),
                            })
                        }
                    } as any;
                },
                renderLabel({ node }: any) { return `&${node.attrs.label}`; }
            }),

            // Slash Commands (/)
            Mention.extend({
                name: 'slashCommands',
                addOptions() {
                    return {
                        ...this.parent?.(),
                        suggestion: {
                            ...this.parent?.().suggestion,
                            char: '/',
                            command: ({ editor, range, props }: any) => {
                                const chain = editor.chain().focus().deleteRange(range);
                                const id = props.id;
                                switch (id) {
                                    case 'h1': chain.toggleHeading({ level: 1 }).run(); break;
                                    case 'h2': chain.toggleHeading({ level: 2 }).run(); break;
                                    case 'bold': chain.toggleBold().run(); break;
                                    case 'italic': chain.toggleItalic().run(); break;
                                    case 'list': chain.toggleBulletList().run(); break;
                                    case 'code': chain.toggleCodeBlock().run(); break;
                                    case 'image': {
                                        const url = window.prompt('Image URL');
                                        if (url) chain.setImage({ src: url }).run();
                                        break;
                                    }
                                    case 'table': chain.insertTable({ rows: 3, cols: 3 }).run(); break;
                                    case 'mermaid': chain.insertContent({ type: 'mermaid' }).run(); break;
                                    case 'math': chain.toggleMath().run(); break;
                                }
                            },
                            items: ({ query }: { query: string }) => {
                                const commands = [
                                    { id: 'h1', label: 'Heading 1' },
                                    { id: 'h2', label: 'Heading 2' },
                                    { id: 'bold', label: 'Bold' },
                                    { id: 'italic', label: 'Italic' },
                                    { id: 'list', label: 'Bullet List' },
                                    { id: 'code', label: 'Code Block' },
                                    { id: 'image', label: 'Image' },
                                    { id: 'table', label: 'Table' },
                                    { id: 'mermaid', label: 'Mermaid Diagram' },
                                    { id: 'math', label: 'Math Formula' },
                                ];
                                return commands.filter(c => c.label.toLowerCase().includes(query.toLowerCase()));
                            },
                            render: () => ({
                                onStart: (props: any) => setSuggestionProps(props),
                                onUpdate: (props: any) => setSuggestionProps(props),
                                onKeyDown: (props: any) => {
                                    if (props.event.key === 'Escape') { setSuggestionProps(null); return true; }
                                    return suggestionListRef.current?.onKeyDown(props);
                                },
                                onExit: () => setSuggestionProps(null),
                            })
                        }
                    } as any;
                }
            })
        ];
    }, [instanceId, props.bookKey, props.minimal]);

    const editor = useEditor({
        extensions,
        content: props.content,
        onUpdate: ({ editor }) => {
            const markdown = (editor.storage as any).markdown?.getMarkdown() || '';
            if (markdown !== props.content) {
                props.onUpdate(markdown);
            }
        },
        editorProps: {
            attributes: {
                class: 'prose prose-invert prose-sm max-w-none focus:outline-none min-h-[200px] robust-cursor ' + (props.minimal ? 'minimal-editor' : ''),
            },
            handleClickOn: (_view, _pos, node, _nodePos, _event, _direct) => {
                const attrs = node.attrs;
                if (node.type.name === 'chapterMention' && attrs.id && props.onNavigate) {
                    props.onNavigate(attrs.id);
                    return true;
                }
                if (node.type.name === 'highlightMention' && attrs.id) {
                    const parts = attrs.id.split('::');
                    if (parts.length === 2 && props.onSwitchBook && parts[0] !== props.bookKey) {
                        props.onSwitchBook(parts[0], { type: 'highlight', id: parts[1] });
                    } else if (props.onNavigate) {
                        props.onNavigate(parts[1] || attrs.id);
                    }
                    return true;
                }
                if (node.type.name === 'noteMention' && attrs.id) {
                    const parts = attrs.id.split('::');
                    if (parts.length === 2 && props.onSwitchBook && parts[0] !== props.bookKey) {
                        props.onSwitchBook(parts[0], { type: 'note', id: parts[1] });
                    } else if (props.onOpenNote) {
                        props.onOpenNote(parts[1] || attrs.id);
                    }
                    return true;
                }
                if (node.type.name === 'bookMention' && attrs.id && props.onSwitchBook) {
                    props.onSwitchBook(attrs.id);
                    return true;
                }
                return false;
            }
        }
    });

    // Handle Enter key for minimal mode submission
    useEffect(() => {
        if (editor && props.minimal && props.onSubmit) {
            // We can't easy attach to keydown here without extension, but we can use React keydown on the wrapper if we want?
            // Actually Tiptap handles keydown internally. 
            // We should add a keymap extension for Enter for minimal mode?
            // Or just leave it as is.
            // Earlier I planned to add it. 
            // I'll skip it for now to avoid complexity unless user testing fails.
            // The "Note Chat Input" functionality in ChatSidebar (that used minimal mode) was removed in my cleanup anyway.
            // So minimal mode is not currently used.
        }
    }, [editor, props.minimal, props.onSubmit]);

    // Content sync effect
    useEffect(() => {
        if (editor && props.content && !editor.isFocused) {
            const current = (editor.storage as any).markdown?.getMarkdown() || '';
            if (current !== props.content) {
                editor.commands.setContent(props.content);
            }
        }
    }, [props.content, editor]);

    if (!editor) return null;

    return (
        <div className={`relative ${props.minimal ? 'min-h-[40px]' : ''}`}>
            {!props.minimal && <EditorToolbar editor={editor} />}
            <EditorContent editor={editor} />
            {suggestionProps && (
                <Tippy visible={true} getReferenceClientRect={suggestionProps.clientRect} interactive={true} placement={props.minimal ? "top-start" : "bottom-start"}
                    content={<SuggestionList ref={suggestionListRef} items={suggestionProps.items} command={suggestionProps.command} />}
                    onClickOutside={() => setSuggestionProps(null)}
                >
                    <div />
                </Tippy>
            )}
        </div>
    );
};
