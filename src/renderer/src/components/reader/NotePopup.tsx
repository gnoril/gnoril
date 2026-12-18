import React, { useState } from 'react';
import { FiX, FiTrash2, FiEdit2 } from 'react-icons/fi';
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

interface NotePopupProps {
    x: number;
    y: number;
    annotation: {
        text?: string;
        note?: string;
        color: string;
        style?: 'background' | 'text' | 'underline' | 'strike';
        type: 'highlight' | 'note';
    };
    onClose: () => void;
    onDelete: () => void;
    onEdit: (note: string) => void;
    onColorChange: (color: string) => void;
    onStyleChange?: (style: 'background' | 'text' | 'underline' | 'strike') => void;
}

const STYLES: Array<{ id: 'background' | 'text' | 'underline' | 'strike'; label: string; title: string }> = [
    { id: 'background', label: 'Bg', title: 'Highlight background' },
    { id: 'text', label: 'A', title: 'Text color' },
    { id: 'underline', label: 'U', title: 'Underline' },
    { id: 'strike', label: 'S', title: 'Strikethrough' },
];

const COLORS = [
    'rgba(255, 220, 120, 0.85)',   // Soft Gold
    'rgba(180, 220, 180, 0.85)',   // Sage Green
    'rgba(180, 200, 240, 0.85)',   // Soft Blue
    'rgba(220, 180, 210, 0.85)',   // Dusty Rose
    'rgba(200, 200, 200, 0.85)'    // Soft Gray
];

export const NotePopup: React.FC<NotePopupProps> = ({ x, y, annotation, onClose, onDelete, onEdit, onColorChange, onStyleChange }) => {
    const [isEditing, setIsEditing] = useState(false);
    const [noteText, setNoteText] = useState(annotation.note || '');

    const handleSave = () => {
        onEdit(noteText);
        setIsEditing(false);
    };

    return (
        <Card
            className="fixed z-50 w-72 shadow-lg animate-in fade-in zoom-in-95 duration-200"
            style={{
                top: y,
                left: x,
                transform: 'translate(-50%, -100%) translateY(-10px)'
            }}
        >
            <div className="p-3 space-y-3">
                <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <span
                            className="text-xs px-2 py-0.5 rounded-full font-medium transition-colors"
                            style={{ backgroundColor: annotation.color, color: '#1a1a1a' }}
                        >
                            {annotation.type === 'note' ? 'Note' : 'Highlight'}
                        </span>

                        {/* Quick Color Picker */}
                        <div className="flex items-center gap-1">
                            {COLORS.map(color => (
                                <button
                                    key={color}
                                    className={`w-3 h-3 rounded-full border border-border/40 hover:scale-125 transition-transform ${annotation.color === color ? 'ring-1 ring-offset-1 ring-primary' : ''}`}
                                    style={{ backgroundColor: color }}
                                    onClick={() => onColorChange(color)}
                                    title="Change Color"
                                />
                            ))}
                        </div>
                    </div>

                    <div className="flex gap-1 ml-2">
                        {!isEditing && (
                            <>
                                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => setIsEditing(true)} title="Edit">
                                    <FiEdit2 size={12} />
                                </Button>
                                <Button variant="ghost" size="icon" className="h-6 w-6 hover:text-destructive" onClick={onDelete} title="Delete">
                                    <FiTrash2 size={12} />
                                </Button>
                                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={onClose} title="Close">
                                    <FiX size={12} />
                                </Button>
                            </>
                        )}
                    </div>
                </div>

                {onStyleChange && !isEditing && (
                    <div className="flex items-center gap-1">
                        {STYLES.map(s => {
                            const active = (annotation.style || 'background') === s.id;
                            return (
                                <button
                                    key={s.id}
                                    onClick={() => onStyleChange(s.id)}
                                    title={s.title}
                                    className={`px-2 py-0.5 text-[11px] rounded border transition-colors ${
                                        active
                                            ? 'bg-primary/15 border-primary/50 text-primary font-medium'
                                            : 'border-border text-muted-foreground hover:bg-muted/40'
                                    } ${s.id === 'underline' ? 'underline' : s.id === 'strike' ? 'line-through' : ''}`}
                                >
                                    {s.label}
                                </button>
                            );
                        })}
                    </div>
                )}

                {isEditing ? (
                    <div className="space-y-2">
                        <Textarea
                            value={noteText}
                            onChange={(e) => setNoteText(e.target.value)}
                            placeholder="Add your note..."
                            className="min-h-[100px] text-sm resize-none"
                            autoFocus
                        />
                        <div className="flex gap-2 justify-end">
                            <Button variant="ghost" size="sm" onClick={() => setIsEditing(false)}>
                                Cancel
                            </Button>
                            <Button size="sm" onClick={handleSave}>
                                Save
                            </Button>
                        </div>
                    </div>
                ) : (
                    <div className="space-y-2 max-h-[300px] overflow-y-auto">
                        {annotation.note && (
                            <p className="text-sm text-foreground whitespace-pre-wrap">
                                {annotation.note}
                            </p>
                        )}

                        {annotation.text && (
                            <blockquote className="text-xs text-muted-foreground border-l-2 border-primary/20 pl-2 italic">
                                "{annotation.text}"
                            </blockquote>
                        )}
                    </div>
                )}
            </div>
        </Card>
    );
};
