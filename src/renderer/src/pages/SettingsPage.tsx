import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FiArrowLeft, FiCpu, FiMoon, FiRefreshCw, FiServer, FiSun } from 'react-icons/fi';
import { LLMSettingsSection } from '@/components/settings/LLMSettingsModal';
import { MCPSettingsSection } from '@/components/settings/MCPSettingsSection';
import { UpdateSettingsSection } from '@/components/settings/UpdateSettingsSection';

type SettingsTab = 'appearance' | 'ai' | 'mcp' | 'updates';

const TABS: { id: SettingsTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'appearance', label: 'Appearance', icon: FiSun },
    { id: 'ai', label: 'AI & Models', icon: FiCpu },
    { id: 'mcp', label: 'MCP Server', icon: FiServer },
    { id: 'updates', label: 'Updates', icon: FiRefreshCw },
];

export function SettingsPage() {
    const navigate = useNavigate();
    const [theme, setTheme] = useState<'light' | 'dark'>(() =>
        document.documentElement.classList.contains('dark') ? 'dark' : 'light'
    );
    const toggleTheme = () => {
        const next = theme === 'dark' ? 'light' : 'dark';
        setTheme(next);
        localStorage.setItem('gnoril-theme', next);
        document.documentElement.classList.toggle('dark', next === 'dark');
    };
    const [activeTab, setActiveTab] = useState<SettingsTab>('appearance');

    return (
        <div className="min-h-screen bg-background text-foreground flex flex-col">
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
                        <div className="flex items-center justify-between p-4 rounded-xl bg-muted/40 border border-border/50">
                            <div>
                                <p className="font-medium text-sm">Theme</p>
                                <p className="text-xs text-muted-foreground">
                                    {theme === 'dark' ? 'Dark Mode' : 'Light Mode'}
                                </p>
                            </div>
                            <button
                                onClick={toggleTheme}
                                className="p-3 rounded-lg border border-border hover:bg-muted transition-colors"
                                title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
                            >
                                {theme === 'dark' ? (
                                    <FiMoon className="w-5 h-5 text-purple-400" />
                                ) : (
                                    <FiSun className="w-5 h-5 text-orange-500" />
                                )}
                            </button>
                        </div>
                    )}

                    {activeTab === 'ai' && <LLMSettingsSection />}
                    {activeTab === 'mcp' && <MCPSettingsSection />}
                    {activeTab === 'updates' && <UpdateSettingsSection />}
                </main>
            </div>
        </div>
    );
}
