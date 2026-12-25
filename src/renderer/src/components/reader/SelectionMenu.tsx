import React from 'react';
import {
    FiArrowLeft,
    FiBookOpen,
    FiEdit2,
    FiExternalLink,
    FiFileText,
    FiGlobe,
    FiLoader,
    FiMessageSquare,
    FiMinus,
    FiType,
    FiUnderline,
    FiX,
} from 'react-icons/fi';
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

interface SelectionMenuProps {
    x: number;
    y: number;
    selectedText?: string;
    onHighlight: (color: string, style: 'background' | 'text' | 'underline' | 'strike') => void;
    onAddNote: (note: string, color: string) => void;
    onAddToChat: () => void;
    onClose: () => void;
    isPdf?: boolean;
}

// Softer, monochromatic but distinctive highlight colors
const COLORS = [
    'rgba(255, 220, 120, 0.85)',   // Soft Gold
    'rgba(180, 220, 180, 0.85)',   // Sage Green
    'rgba(180, 200, 240, 0.85)',   // Soft Blue
    'rgba(220, 180, 210, 0.85)',   // Dusty Rose
    'rgba(200, 200, 200, 0.85)'    // Soft Gray
];

type HighlightStyle = 'background' | 'text' | 'underline' | 'strike';
type ActiveView = 'menu' | 'note' | 'dictionary' | 'wikipedia';

interface DictionaryEntry {
    word: string;
    phonetic?: string;
    meanings: {
        partOfSpeech: string;
        definitions: { definition: string; example?: string }[];
    }[];
}

interface WikipediaSummary {
    title: string;
    description?: string;
    extract: string;
    thumbnailUrl?: string;
    pageUrl?: string;
}

function cleanLookupTerm(raw?: string): string {
    return (raw || '')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

export const SelectionMenu: React.FC<SelectionMenuProps> = (props) => {
    const { x, y, selectedText, onHighlight, onAddNote, onClose, isPdf } = props;
    const [activeView, setActiveView] = React.useState<ActiveView>('menu');
    const [noteText, setNoteText] = React.useState('');
    const [currentStyle, setCurrentStyle] = React.useState<HighlightStyle>('background');

    const [lookupLoading, setLookupLoading] = React.useState(false);
    const [lookupError, setLookupError] = React.useState<string | null>(null);
    const [dictEntry, setDictEntry] = React.useState<DictionaryEntry | null>(null);
    const [wikiSummary, setWikiSummary] = React.useState<WikipediaSummary | null>(null);

    const lookupTerm = React.useMemo(() => cleanLookupTerm(selectedText), [selectedText]);
    const singleWord = React.useMemo(() => lookupTerm.split(/\s+/)[0] || '', [lookupTerm]);

    const handleSave = () => {
        onAddNote(noteText, 'rgba(255, 255, 0, 1)');
        setActiveView('menu');
    };

    const handleDictionaryLookup = async () => {
        if (!singleWord) return;
        setActiveView('dictionary');
        setLookupLoading(true);
        setLookupError(null);
        setDictEntry(null);
        try {
            const res = await fetch(
                `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(singleWord.toLowerCase())}`
            );
            if (!res.ok) {
                throw new Error(res.status === 404 ? `No definition found for "${singleWord}".` : `Dictionary lookup failed (${res.status}).`);
            }
            const data = await res.json();
            const first = Array.isArray(data) ? data[0] : null;
            if (!first) {
                throw new Error(`No definition found for "${singleWord}".`);
            }
            setDictEntry({
                word: first.word || singleWord,
                phonetic: first.phonetic || first.phonetics?.find((p: any) => p?.text)?.text,
                meanings: (first.meanings || []).slice(0, 3).map((m: any) => ({
                    partOfSpeech: m.partOfSpeech || '',
                    definitions: (m.definitions || []).slice(0, 2).map((d: any) => ({
                        definition: d.definition || '',
                        example: d.example,
                    })),
                })),
            });
        } catch (err: any) {
            setLookupError(err?.message || 'Unable to load definition.');
        } finally {
            setLookupLoading(false);
        }
    };

    const handleWikipediaLookup = async () => {
        if (!lookupTerm) return;
        setActiveView('wikipedia');
        setLookupLoading(true);
        setLookupError(null);
        setWikiSummary(null);
        try {
            const res = await fetch(
                `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(lookupTerm.replace(/\s+/g, '_'))}`
            );
            if (!res.ok) {
                throw new Error(res.status === 404 ? `No Wikipedia article found for "${lookupTerm}".` : `Wikipedia lookup failed (${res.status}).`);
            }
            const data = await res.json();
            setWikiSummary({
                title: data.title || lookupTerm,
                description: data.description,
                extract: data.extract || 'No summary available.',
                thumbnailUrl: data.thumbnail?.source,
                pageUrl: data.content_urls?.desktop?.page,
            });
        } catch (err: any) {
            setLookupError(err?.message || 'Unable to load Wikipedia summary.');
        } finally {
            setLookupLoading(false);
        }
    };

    const styleButtons: { style: HighlightStyle; icon: React.ReactNode; title: string }[] = ([
        { style: 'background', icon: <FiEdit2 size={12} />, title: 'Highlight' },
        { style: 'text', icon: <FiType size={12} />, title: 'Text Color' },
        { style: 'underline', icon: <FiUnderline size={12} />, title: 'Underline' },
        { style: 'strike', icon: <FiMinus size={12} />, title: 'Strikethrough' },
    ] as { style: HighlightStyle; icon: React.ReactNode; title: string }[]).filter(btn => !isPdf || btn.style === 'background');

    return (
        <Card
            id="selection-menu"
            className="fixed z-50 shadow-xl p-1.5 animate-in fade-in zoom-in-95 duration-150 flex flex-col gap-1"
            style={{
                top: y,
                left: x,
                transform: 'translate(-50%, -100%) translateY(-8px)'
            }}
        >
            {activeView === 'note' ? (
                <div className="space-y-2 w-56 p-1">
                    <Textarea
                        value={noteText}
                        onChange={(e) => setNoteText(e.target.value)}
                        placeholder="Add note..."
                        className="min-h-[60px] text-sm resize-none focus-visible:ring-1"
                        autoFocus
                    />
                    <div className="flex gap-1.5 justify-end">
                        <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setActiveView('menu')}>
                            Cancel
                        </Button>
                        <Button size="sm" className="h-7 text-xs" onClick={handleSave}>
                            Save
                        </Button>
                    </div>
                </div>
            ) : activeView === 'dictionary' || activeView === 'wikipedia' ? (
                <div className="w-80 max-h-72 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden p-2 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-1.5">
                        <button
                            type="button"
                            onClick={() => setActiveView('menu')}
                            className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
                        >
                            <FiArrowLeft size={12} />
                            Back
                        </button>
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                            {activeView === 'dictionary' ? 'Dictionary' : 'Wikipedia'}
                        </span>
                        <Button variant="ghost" size="icon" className="h-5 w-5 hover:text-destructive" onClick={onClose} title="Close">
                            <FiX size={12} />
                        </Button>
                    </div>

                    {lookupLoading && (
                        <div className="flex items-center gap-2 py-4 justify-center text-xs text-muted-foreground">
                            <FiLoader size={14} className="animate-spin" />
                            Looking up…
                        </div>
                    )}

                    {lookupError && !lookupLoading && (
                        <div className="text-xs text-muted-foreground py-2">{lookupError}</div>
                    )}

                    {activeView === 'dictionary' && dictEntry && !lookupLoading && (
                        <div className="space-y-2 text-xs">
                            <div className="flex items-baseline gap-2">
                                <span className="font-semibold text-sm text-foreground">{dictEntry.word}</span>
                                {dictEntry.phonetic && (
                                    <span className="text-[11px] font-mono text-muted-foreground">
                                        {dictEntry.phonetic}
                                    </span>
                                )}
                            </div>
                            {dictEntry.meanings.map((m, idx) => (
                                <div key={idx} className="space-y-1">
                                    <div className="text-[10px] font-semibold uppercase tracking-wider text-primary">
                                        {m.partOfSpeech}
                                    </div>
                                    <ul className="list-disc list-outside pl-4 space-y-1 text-foreground/90">
                                        {m.definitions.map((d, dIdx) => (
                                            <li key={dIdx} className="leading-relaxed">
                                                <span>{d.definition}</span>
                                                {d.example && (
                                                    <div className="text-[11px] italic text-muted-foreground mt-0.5">
                                                        “{d.example}”
                                                    </div>
                                                )}
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            ))}
                        </div>
                    )}

                    {activeView === 'wikipedia' && wikiSummary && !lookupLoading && (
                        <div className="space-y-2 text-xs">
                            <div className="flex items-start gap-2.5">
                                {wikiSummary.thumbnailUrl && (
                                    <img
                                        src={wikiSummary.thumbnailUrl}
                                        alt={wikiSummary.title}
                                        className="w-14 h-14 object-cover rounded-md border border-border shrink-0"
                                    />
                                )}
                                <div className="min-w-0">
                                    <div className="font-semibold text-sm text-foreground leading-snug">
                                        {wikiSummary.title}
                                    </div>
                                    {wikiSummary.description && (
                                        <div className="text-[11px] text-muted-foreground">
                                            {wikiSummary.description}
                                        </div>
                                    )}
                                </div>
                            </div>
                            <p className="text-foreground/85 leading-relaxed">{wikiSummary.extract}</p>
                            {wikiSummary.pageUrl && (
                                <a
                                    href={wikiSummary.pageUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline"
                                >
                                    Read on Wikipedia
                                    <FiExternalLink size={11} />
                                </a>
                            )}
                        </div>
                    )}
                </div>
            ) : (
                <div className="flex items-center gap-1">
                    {/* Style Buttons */}
                    <div className="flex items-center bg-muted/50 rounded p-0.5 gap-0.5">
                        {styleButtons.map(({ style, icon, title }) => (
                            <button
                                key={style}
                                className={`p-1.5 rounded transition-colors ${currentStyle === style
                                    ? 'bg-white shadow-sm text-primary'
                                    : 'text-muted-foreground hover:text-foreground hover:bg-white/50'
                                    }`}
                                onClick={() => setCurrentStyle(style)}
                                title={title}
                            >
                                {icon}
                            </button>
                        ))}
                    </div>

                    <div className="w-px h-5 bg-border mx-0.5" />

                    {/* Color Buttons */}
                    <div className="flex items-center gap-1">
                        {COLORS.map(color => (
                            <button
                                key={color}
                                className="w-5 h-5 rounded-full border border-border/60 hover:scale-110 transition-transform shadow-sm"
                                style={{ backgroundColor: color }}
                                onClick={() => onHighlight(color, currentStyle)}
                                title="Apply"
                            />
                        ))}
                    </div>

                    <div className="w-px h-5 bg-border mx-0.5" />

                    {/* Action Buttons */}
                    <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => setActiveView('note')} title="Add Note">
                        <FiFileText size={12} />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-6 w-6" onClick={props.onAddToChat} title="Add to Chat">
                        <FiMessageSquare size={12} />
                    </Button>
                    {singleWord && (
                        <Button variant="ghost" size="icon" className="h-6 w-6" onClick={handleDictionaryLookup} title="Dictionary">
                            <FiBookOpen size={12} />
                        </Button>
                    )}
                    {lookupTerm && (
                        <Button variant="ghost" size="icon" className="h-6 w-6" onClick={handleWikipediaLookup} title="Wikipedia">
                            <FiGlobe size={12} />
                        </Button>
                    )}
                    <Button variant="ghost" size="icon" className="h-6 w-6 hover:text-destructive" onClick={onClose} title="Close">
                        <FiX size={12} />
                    </Button>
                </div>
            )}
        </Card>
    );
};
