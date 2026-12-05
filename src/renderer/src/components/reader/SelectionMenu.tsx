import React from 'react';
import { FiEdit2, FiX, FiMessageSquare, FiType, FiUnderline, FiMinus, FiFileText } from 'react-icons/fi';
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

interface SelectionMenuProps {
    x: number;
    y: number;
    onHighlight: (color: string, style: 'background' | 'text' | 'underline' | 'strike') => void;
    onAddNote: (note: string, color: string) => void;
    onAddToChat: () => void;
    onClose: () => void;
    isPdf?: boolean;
}

// Softer, monochromatic but distinctive highlight colors
// Based on color theory: analogous colors with consistent saturation/lightness
const COLORS = [
    'rgba(255, 220, 120, 0.85)',   // Soft Gold - warm, inviting
    'rgba(180, 220, 180, 0.85)',   // Sage Green - calming, natural
    'rgba(180, 200, 240, 0.85)',   // Soft Blue - serene, trustworthy
    'rgba(220, 180, 210, 0.85)',   // Dusty Rose - gentle, contemplative
    'rgba(200, 200, 200, 0.85)'    // Soft Gray - neutral, minimal
];

type HighlightStyle = 'background' | 'text' | 'underline' | 'strike';

export const SelectionMenu: React.FC<SelectionMenuProps> = (props) => {
    const { x, y, onHighlight, onAddNote, onClose, isPdf } = props;
    const [isEditing, setIsEditing] = React.useState(false);
    const [noteText, setNoteText] = React.useState('');
    const [currentStyle, setCurrentStyle] = React.useState<HighlightStyle>('background');

    const handleSave = () => {
        onAddNote(noteText, 'rgba(255, 255, 0, 1)');
        setIsEditing(false);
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
            {isEditing ? (
                <div className="space-y-2 w-56 p-1">
                    <Textarea
                        value={noteText}
                        onChange={(e) => setNoteText(e.target.value)}
                        placeholder="Add note..."
                        className="min-h-[60px] text-sm resize-none focus-visible:ring-1"
                        autoFocus
                    />
                    <div className="flex gap-1.5 justify-end">
                        <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setIsEditing(false)}>
                            Cancel
                        </Button>
                        <Button size="sm" className="h-7 text-xs" onClick={handleSave}>
                            Save
                        </Button>
                    </div>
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
                    <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => setIsEditing(true)} title="Add Note">
                        <FiFileText size={12} />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-6 w-6" onClick={props.onAddToChat} title="Add to Chat">
                        <FiMessageSquare size={12} />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-6 w-6 hover:text-destructive" onClick={onClose} title="Close">
                        <FiX size={12} />
                    </Button>
                </div>
            )}
        </Card>
    );
};
