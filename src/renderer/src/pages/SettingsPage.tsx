import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FiArrowLeft, FiBook, FiBookmark, FiCheck, FiCpu, FiMessageCircle, FiRefreshCw, FiServer, FiSettings, FiSun, FiWifi } from 'react-icons/fi';
import { Highlighter } from 'lucide-react';
import { THEME_PALETTES, applyThemePalette, getActivePalette, ThemePalette } from '@/lib/themes';
import { LLMSettingsSection } from '@/components/settings/LLMSettingsModal';
import { MCPSettingsSection } from '@/components/settings/MCPSettingsSection';
import { SyncSettingsSection } from '@/components/settings/SyncSettingsSection';
import { UpdateSettingsSection } from '@/components/settings/UpdateSettingsSection';

type SettingsTab = 'appearance' | 'ai' | 'sync' | 'mcp' | 'updates';

const TABS: { id: SettingsTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'appearance', label: 'Appearance', icon: FiSun },
    { id: 'ai', label: 'AI & Models', icon: FiCpu },
    { id: 'sync', label: 'Local Sync', icon: FiWifi },
    { id: 'mcp', label: 'MCP Server', icon: FiServer },
    { id: 'updates', label: 'Updates', icon: FiRefreshCw },
];

export function SettingsPage() {
    const navigate = useNavigate();
    const [activePaletteId, setActivePaletteId] = useState<string>(() => getActivePalette().id);
    const handleSelectPalette = (palette: ThemePalette) => {
        applyThemePalette(palette.id);
        setActivePaletteId(palette.id);
    };
    const lightPalettes = THEME_PALETTES.filter((p) => p.mode === 'light');
    const darkPalettes = THEME_PALETTES.filter((p) => p.mode === 'dark');
    const [activeTab, setActiveTab] = useState<SettingsTab>('appearance');

    return (
        <div className="min-h-screen bg-background text-foreground flex">
            {/* Left Sidebar */}
            <aside className="w-[clamp(140px,14vw,220px)] border-r border-border bg-background flex flex-col shrink-0">
                <div className="h-14 flex items-center justify-center px-4 gap-2.5">
                    <img
                        src="./gnoril.png"
                        alt="Gnoril Logo"
                        className="h-7 w-auto cursor-pointer dark:invert"
                        onClick={() => navigate('/dashboard')}
                    />
                    <h1 className="text-base font-bold tracking-tight">gnoril</h1>
                </div>

                <nav className="flex-1 py-3 px-2 space-y-1 overflow-y-auto">
                    <button
                        onClick={() => navigate('/chat')}
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium text-muted-foreground hover:bg-muted/30 hover:text-foreground transition-colors"
                    >
                        <FiMessageCircle className="w-4 h-4 shrink-0" />
                        <span>Chat</span>
                    </button>
                    <button
                        onClick={() => navigate('/dashboard')}
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium text-muted-foreground hover:bg-muted/30 hover:text-foreground transition-colors"
                    >
                        <FiBook className="w-4 h-4 shrink-0" />
                        <span>Library</span>
                    </button>
                    <button
                        onClick={() => navigate('/highlights')}
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium text-muted-foreground hover:bg-muted/30 hover:text-foreground transition-colors"
                    >
                        <Highlighter className="w-4 h-4 shrink-0" />
                        <span>Highlights</span>
                    </button>
                    <button
                        onClick={() => navigate('/bookmarks')}
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium text-muted-foreground hover:bg-muted/30 hover:text-foreground transition-colors"
                    >
                        <FiBookmark className="w-4 h-4 shrink-0" />
                        <span>Bookmarks</span>
                    </button>
                    <button
                        onClick={() => navigate('/processing')}
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium text-muted-foreground hover:bg-muted/30 hover:text-foreground transition-colors"
                    >
                        <FiCpu className="w-4 h-4 shrink-0" />
                        <span>Processing</span>
                    </button>
                </nav>

                <div className="p-2">
                    <div className="w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium bg-primary/10 text-primary">
                        <FiSettings className="w-4 h-4 shrink-0" />
                        <span>Settings</span>
                    </div>
                </div>
            </aside>

            <div className="flex-1 flex flex-col min-w-0">
                <header className="border-b border-border/50 px-6 py-4 flex items-center gap-4">
                    <button
                        onClick={() => navigate('/')}
                        className="p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
                        title="Back to Library"
                    >
                        <FiArrowLeft className="w-4 h-4" />
                    </button>
                    <div>
                        <h1 className="text-lg font-semibold">Settings</h1>
                        <p className="text-xs text-muted-foreground">Manage appearance, AI providers, MCP server, and updates</p>
                    </div>
                </header>

                <div className="flex-1 max-w-4xl w-full mx-auto px-6 py-8 flex flex-col md:flex-row gap-8">
                <nav className="w-full md:w-52 flex md:flex-col gap-1 overflow-x-auto pb-2 md:pb-0 flex-shrink-0">
                    {TABS.map(({ id, label, icon: Icon }) => {
                        const isActive = activeTab === id;
                        return (
                            <button
                                key={id}
                                onClick={() => setActiveTab(id)}
                                className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                                    isActive
                                        ? 'bg-muted text-foreground'
                                        : 'text-muted-foreground hover:text-foreground hover:bg-muted/40'
                                }`}
                            >
                                <Icon className="w-4 h-4 flex-shrink-0" />
                                <span>{label}</span>
                            </button>
                        );
                    })}
                </nav>

                <main className="flex-1 min-w-0">
                    {activeTab === 'appearance' && (
                        <div className="space-y-6">
                            <div>
                                <h2 className="text-sm font-medium mb-3 text-muted-foreground uppercase tracking-wider text-[11px]">Light Themes</h2>
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                    {lightPalettes.map((palette) => {
                                        const selected = activePaletteId === palette.id;
                                        return (
                                            <button
                                                key={palette.id}
                                                onClick={() => handleSelectPalette(palette)}
                                                className={`text-left p-3 rounded-xl border transition-all ${
                                                    selected
                                                        ? 'border-primary ring-1 ring-primary bg-muted/40'
                                                        : 'border-border/60 hover:border-border bg-card/50'
                                                }`}
                                            >
                                                <div className="flex items-center gap-1.5 mb-2.5">
                                                    {palette.swatches.map((hex, i) => (
                                                        <span
                                                            key={i}
                                                            className="w-4 h-4 rounded-full border border-black/10"
                                                            style={{ backgroundColor: hex }}
                                                        />
                                                    ))}
                                                    {selected && <FiCheck className="w-3.5 h-3.5 ml-auto text-primary" />}
                                                </div>
                                                <p className="text-xs font-medium truncate">{palette.name}</p>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            <div>
                                <h2 className="text-sm font-medium mb-3 text-muted-foreground uppercase tracking-wider text-[11px]">Dark Themes</h2>
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                    {darkPalettes.map((palette) => {
                                        const selected = activePaletteId === palette.id;
                                        return (
                                            <button
                                                key={palette.id}
                                                onClick={() => handleSelectPalette(palette)}
                                                className={`text-left p-3 rounded-xl border transition-all ${
                                                    selected
                                                        ? 'border-primary ring-1 ring-primary bg-muted/40'
                                                        : 'border-border/60 hover:border-border bg-card/50'
                                                }`}
                                            >
                                                <div className="flex items-center gap-1.5 mb-2.5">
                                                    {palette.swatches.map((hex, i) => (
                                                        <span
                                                            key={i}
                                                            className="w-4 h-4 rounded-full border border-white/10"
                                                            style={{ backgroundColor: hex }}
                                                        />
                                                    ))}
                                                    {selected && <FiCheck className="w-3.5 h-3.5 ml-auto text-primary" />}
                                                </div>
                                                <p className="text-xs font-medium truncate">{palette.name}</p>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        </div>
                    )}

                    {activeTab === 'ai' && <LLMSettingsSection />}
                    {activeTab === 'sync' && <SyncSettingsSection />}
                    {activeTab === 'mcp' && <MCPSettingsSection />}
                    {activeTab === 'updates' && <UpdateSettingsSection />}
                </main>
            </div>
            </div>
        </div>
    );
}
