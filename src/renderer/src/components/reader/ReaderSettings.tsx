import React from 'react';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Slider } from "@/components/ui/slider";
import { ScrollArea } from "@/components/ui/scroll-area";
import { FiAlignLeft, FiAlignCenter, FiAlignRight, FiAlignJustify, FiRotateCcw, FiCheck } from 'react-icons/fi';
import {
    DEFAULT_READING_FONT,
    READING_FONTS,
    preloadAllReadingFontPreviews,
    resolveReadingFontOption,
} from '@/lib/readingFonts';

export interface ReaderStyle {
    fontSize: number;
    fontFamily: string;
    margin: number;
    flow: 'paginated' | 'scrolled';
    spread: 'auto' | 'none' | 'always';
    lineHeight: number;
    wordSpacing: number;
    textAlign: 'left' | 'center' | 'right' | 'justify';
    removeParagraphIndent?: boolean;
    paragraphSpacing?: number;
    layoutLocked?: boolean;
    highlightRounded?: boolean;
    invertColors?: boolean;
}

interface ReaderSettingsProps {
    settings: ReaderStyle;
    onSettingsChange: (settings: ReaderStyle) => void;
    isOpen: boolean;
    onOpenChange: (open: boolean) => void;
}

const DEFAULT_STYLE: ReaderStyle = {
    fontSize: 100,
    fontFamily: DEFAULT_READING_FONT,
    margin: 40,
    flow: 'paginated',
    spread: 'none',
    lineHeight: 1.6,
    wordSpacing: 0,
    textAlign: 'left',
    removeParagraphIndent: true,
    paragraphSpacing: 0.8,
    layoutLocked: false,
    highlightRounded: false,
    invertColors: true,
};

const ALIGN_OPTIONS: { value: ReaderStyle['textAlign']; label: string; icon: React.ReactNode }[] = [
    { value: 'left', label: 'Left', icon: <FiAlignLeft size={14} /> },
    { value: 'center', label: 'Center', icon: <FiAlignCenter size={14} /> },
    { value: 'right', label: 'Right', icon: <FiAlignRight size={14} /> },
    { value: 'justify', label: 'Justify', icon: <FiAlignJustify size={14} /> },
];

function ToggleSwitch({ checked, onChange, label }: { checked: boolean; onChange: (next: boolean) => void; label: string }) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={checked}
            aria-label={label}
            onClick={() => onChange(!checked)}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-primary/30 ${
                checked ? 'bg-primary' : 'bg-muted-foreground/25'
            }`}
        >
            <span
                className={`inline-block h-3.5 w-3.5 rounded-full bg-background shadow-xs transition-transform ${
                    checked ? 'translate-x-[18px]' : 'translate-x-[3px]'
                }`}
            />
        </button>
    );
}

export const ReaderSettings: React.FC<ReaderSettingsProps> = ({
    settings,
    onSettingsChange,
    isOpen,
    onOpenChange,
}) => {
    const [localSettings, setLocalSettings] = React.useState<ReaderStyle>(settings);

    React.useEffect(() => {
        setLocalSettings(settings);
    }, [settings]);

    React.useEffect(() => {
        if (isOpen) {
            void preloadAllReadingFontPreviews(document);
        }
    }, [isOpen]);

    const activeFontId = resolveReadingFontOption(localSettings.fontFamily).id;

    const handleLocalChange = <K extends keyof ReaderStyle>(key: K, value: ReaderStyle[K]) => {
        setLocalSettings((prev) => ({ ...prev, [key]: value }));
    };

    const handleCommit = <K extends keyof ReaderStyle>(key: K, value: ReaderStyle[K]) => {
        const next = { ...localSettings, [key]: value };
        setLocalSettings(next);
        onSettingsChange(next);
    };

    const stepFontSize = (delta: number) => {
        const next = Math.min(350, Math.max(50, localSettings.fontSize + delta));
        handleCommit('fontSize', next);
    };

    const handleReset = () => {
        setLocalSettings(DEFAULT_STYLE);
        onSettingsChange(DEFAULT_STYLE);
    };

    return (
        <Sheet open={isOpen} onOpenChange={onOpenChange}>
            <SheetContent
                side="right"
                className="p-0 w-80 bg-background border-l border-border text-foreground shadow-xl flex flex-col"
            >
                <SheetHeader className="px-5 pt-4 pb-3 border-b border-border/60">
                    <div className="flex items-center justify-between pr-6">
                        <SheetTitle className="text-sm font-semibold tracking-tight text-foreground">
                            Appearance
                        </SheetTitle>
                        <button
                            type="button"
                            onClick={handleReset}
                            title="Reset to defaults"
                            className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
                        >
                            <FiRotateCcw size={11} />
                            Reset
                        </button>
                    </div>
                    <SheetDescription className="sr-only">
                        Customize font, spacing, and reading layout.
                    </SheetDescription>
                </SheetHeader>

                <ScrollArea className="flex-1 min-h-0">
                    <div className="px-5 py-5 space-y-6">
                        {/* Typography */}
                        <section className="space-y-4">
                            <h3 className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                                Typography
                            </h3>

                            {/* Reading-engineered Font Family picker */}
                            <div className="space-y-1">
                                {READING_FONTS.map((opt) => {
                                    const active = activeFontId === opt.id;
                                    return (
                                        <button
                                            key={opt.id}
                                            type="button"
                                            onClick={() => handleCommit('fontFamily', opt.fontFamily)}
                                            className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-left transition-all ${
                                                active
                                                    ? 'bg-primary/8 border-primary/40 text-foreground'
                                                    : 'bg-transparent border-transparent hover:bg-muted/50 text-foreground/85'
                                            }`}
                                        >
                                            <div className="min-w-0">
                                                <div
                                                    style={{ fontFamily: opt.fontFamily }}
                                                    className="text-sm leading-tight truncate"
                                                >
                                                    {opt.name}
                                                </div>
                                                <div className="text-[10px] text-muted-foreground mt-0.5 truncate">
                                                    {opt.descriptor}
                                                </div>
                                            </div>
                                            {active && (
                                                <FiCheck size={14} className="shrink-0 text-primary" />
                                            )}
                                        </button>
                                    );
                                })}
                            </div>

                            {/* Font Size stepper + slider */}
                            <div className="space-y-2.5">
                                <div className="flex items-center justify-between">
                                    <span className="text-xs text-foreground/80">Size</span>
                                    <div className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/30 p-0.5">
                                        <button
                                            type="button"
                                            onClick={() => stepFontSize(-10)}
                                            disabled={localSettings.fontSize <= 50}
                                            className="px-2 py-0.5 text-xs font-medium text-muted-foreground hover:text-foreground disabled:opacity-30 transition-colors"
                                            aria-label="Decrease font size"
                                        >
                                            A−
                                        </button>
                                        <span className="text-[11px] tabular-nums text-foreground/80 min-w-[36px] text-center">
                                            {localSettings.fontSize}%
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => stepFontSize(10)}
                                            disabled={localSettings.fontSize >= 350}
                                            className="px-2 py-0.5 text-xs font-medium text-muted-foreground hover:text-foreground disabled:opacity-30 transition-colors"
                                            aria-label="Increase font size"
                                        >
                                            A+
                                        </button>
                                    </div>
                                </div>
                                <Slider
                                    min={50}
                                    max={350}
                                    step={10}
                                    value={[localSettings.fontSize]}
                                    onValueChange={(vals) => handleLocalChange('fontSize', vals[0])}
                                    onValueCommit={(vals) => handleCommit('fontSize', vals[0])}
                                />
                            </div>

                            {/* Text Alignment */}
                            <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-muted/60">
                                {ALIGN_OPTIONS.map((opt) => {
                                    const active = localSettings.textAlign === opt.value;
                                    return (
                                        <button
                                            key={opt.value}
                                            type="button"
                                            title={opt.label}
                                            aria-label={opt.label}
                                            onClick={() => handleCommit('textAlign', opt.value)}
                                            className={`py-1.5 flex items-center justify-center rounded-md transition-all ${
                                                active
                                                    ? 'bg-background text-foreground shadow-xs'
                                                    : 'text-muted-foreground hover:text-foreground'
                                            }`}
                                        >
                                            {opt.icon}
                                        </button>
                                    );
                                })}
                            </div>
                        </section>

                        <div className="h-px bg-border/60" />

                        {/* Spacing */}
                        <section className="space-y-4">
                            <h3 className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                                Spacing
                            </h3>

                            <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                    <span className="text-xs text-foreground/80">Line Height</span>
                                    <span className="text-xs text-muted-foreground tabular-nums">
                                        {localSettings.lineHeight.toFixed(1)}
                                    </span>
                                </div>
                                <Slider
                                    min={1}
                                    max={2.5}
                                    step={0.1}
                                    value={[localSettings.lineHeight]}
                                    onValueChange={(vals) => handleLocalChange('lineHeight', vals[0])}
                                    onValueCommit={(vals) => handleCommit('lineHeight', vals[0])}
                                />
                            </div>

                            <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                    <span className="text-xs text-foreground/80">Side Margins</span>
                                    <span className="text-xs text-muted-foreground tabular-nums">
                                        {localSettings.margin}px
                                    </span>
                                </div>
                                <Slider
                                    min={0}
                                    max={100}
                                    step={5}
                                    value={[localSettings.margin]}
                                    onValueChange={(vals) => handleLocalChange('margin', vals[0])}
                                    onValueCommit={(vals) => handleCommit('margin', vals[0])}
                                />
                            </div>

                            <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                    <span className="text-xs text-foreground/80">Word Spacing</span>
                                    <span className="text-xs text-muted-foreground tabular-nums">
                                        {localSettings.wordSpacing}px
                                    </span>
                                </div>
                                <Slider
                                    min={0}
                                    max={10}
                                    step={1}
                                    value={[localSettings.wordSpacing]}
                                    onValueChange={(vals) => handleLocalChange('wordSpacing', vals[0])}
                                    onValueCommit={(vals) => handleCommit('wordSpacing', vals[0])}
                                />
                            </div>

                            <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                    <span className="text-xs text-foreground/80">Paragraph Spacing</span>
                                    <span className="text-xs text-muted-foreground tabular-nums">
                                        {(localSettings.paragraphSpacing ?? 0.8).toFixed(1)}em
                                    </span>
                                </div>
                                <Slider
                                    min={0}
                                    max={2}
                                    step={0.1}
                                    value={[localSettings.paragraphSpacing ?? 0.8]}
                                    onValueChange={(vals) => handleLocalChange('paragraphSpacing', vals[0])}
                                    onValueCommit={(vals) => handleCommit('paragraphSpacing', vals[0])}
                                />
                            </div>

                            <div className="flex items-center justify-between pt-1">
                                <span className="text-xs text-foreground/80">Remove Paragraph Indent</span>
                                <ToggleSwitch
                                    label="Remove Paragraph Indent"
                                    checked={localSettings.removeParagraphIndent !== false}
                                    onChange={(val) => handleCommit('removeParagraphIndent', val)}
                                />
                            </div>
                        </section>

                        <div className="h-px bg-border/60" />

                        {/* Layout */}
                        <section className="space-y-3.5">
                            <h3 className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                                Layout
                            </h3>

                            {/* Flow */}
                            <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-muted/60">
                                {(
                                    [
                                        { label: 'Paged', value: 'paginated' },
                                        { label: 'Scrolled', value: 'scrolled' },
                                    ] as const
                                ).map((opt) => {
                                    const active = localSettings.flow === opt.value;
                                    return (
                                        <button
                                            key={opt.value}
                                            type="button"
                                            onClick={() => handleCommit('flow', opt.value)}
                                            className={`py-1.5 text-xs rounded-md transition-all ${
                                                active
                                                    ? 'bg-background text-foreground font-medium shadow-xs'
                                                    : 'text-muted-foreground hover:text-foreground'
                                            }`}
                                        >
                                            {opt.label}
                                        </button>
                                    );
                                })}
                            </div>

                            {/* Columns (when paged) */}
                            {localSettings.flow === 'paginated' && (
                                <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-muted/60">
                                    {(
                                        [
                                            { label: 'Single', value: 'none' },
                                            { label: 'Auto', value: 'auto' },
                                            { label: 'Double', value: 'always' },
                                        ] as const
                                    ).map((opt) => {
                                        const active = localSettings.spread === opt.value;
                                        return (
                                            <button
                                                key={opt.value}
                                                type="button"
                                                onClick={() => handleCommit('spread', opt.value)}
                                                className={`py-1.5 text-xs rounded-md transition-all ${
                                                    active
                                                        ? 'bg-background text-foreground font-medium shadow-xs'
                                                        : 'text-muted-foreground hover:text-foreground'
                                                }`}
                                            >
                                                {opt.label}
                                            </button>
                                        );
                                    })}
                                </div>
                            )}

                            {/* Minimal toggle rows */}
                            <div className="space-y-3 pt-1">
                                <div className="flex items-center justify-between">
                                    <span className="text-xs text-foreground/80">Invert PDF Colors</span>
                                    <ToggleSwitch
                                        label="Invert PDF Colors"
                                        checked={localSettings.invertColors !== false}
                                        onChange={(val) => handleCommit('invertColors', val)}
                                    />
                                </div>

                                <div className="flex items-center justify-between">
                                    <span className="text-xs text-foreground/80">Lock Sidebar Width</span>
                                    <ToggleSwitch
                                        label="Lock Sidebar Width"
                                        checked={Boolean(localSettings.layoutLocked)}
                                        onChange={(val) => handleCommit('layoutLocked', val)}
                                    />
                                </div>

                                <div className="flex items-center justify-between">
                                    <span className="text-xs text-foreground/80">Rounded Highlights</span>
                                    <ToggleSwitch
                                        label="Rounded Highlights"
                                        checked={Boolean(localSettings.highlightRounded)}
                                        onChange={(val) => handleCommit('highlightRounded', val)}
                                    />
                                </div>
                            </div>
                        </section>
                    </div>
                </ScrollArea>
            </SheetContent>
        </Sheet>
    );
};
