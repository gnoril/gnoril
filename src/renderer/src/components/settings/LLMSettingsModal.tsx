import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Check, Sparkles } from 'lucide-react';
import { fetchSettings, updateSettings } from '@/services/api';

interface LLMConfig {
    baseUrl: string;
    apiKey: string;
    model: string;
}

const PRESETS: { label: string; baseUrl: string; model: string }[] = [
    { label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b' },
    { label: 'Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/', model: 'gemini-2.5-flash' },
    { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
    { label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini' },
    { label: 'Local (Ollama)', baseUrl: 'http://host.docker.internal:11434/v1', model: 'llama3.1' },
];

export const LLMSettingsSection: React.FC = () => {
    const [baseUrl, setBaseUrl] = useState('');
    const [apiKey, setApiKey] = useState('');
    const [model, setModel] = useState('');
    const [summarizeChapters, setSummarizeChapters] = useState(false);
    const [showRouting, setShowRouting] = useState(false);
    const [subAgentModel, setSubAgentModel] = useState('');
    const [subAgentBaseUrl, setSubAgentBaseUrl] = useState('');
    const [indexingModel, setIndexingModel] = useState('');
    const [indexingBaseUrl, setIndexingBaseUrl] = useState('');
    const [showKey, setShowKey] = useState(false);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [fusionEnabled, setFusionEnabled] = useState<boolean>(() => {
        try {
            return localStorage.getItem('gnoril_fusion_enabled') === '1';
        } catch {
            return false;
        }
    });
    const [fusionStats, setFusionStats] = useState<{
        plan?: string;
        ai_quota?: { enabled?: boolean; pct_5h?: number; pct_week?: number };
    } | null>(null);

    useEffect(() => {
        const cloud = (window as any).gnorilDesktop?.cloud;
        if (!cloud?.getStats) return;
        cloud.getStats().then((s: any) => {
            if (s) setFusionStats(s);
        }).catch(() => {});
    }, []);

    const [rawSettings, setRawSettings] = useState<{
        theme?: string;
        sidebar_collapsed?: boolean;
        reader_config_json?: string;
        version?: number;
    }>({});

    useEffect(() => {
        setLoading(true);
        setError(null);
        fetchSettings()
            .then((settings) => {
                setRawSettings(settings || {});
                if (settings?.reader_config_json) {
                    try {
                        const parsed = JSON.parse(settings.reader_config_json);
                        const llm: Partial<LLMConfig> = parsed?.llm || {};
                        setBaseUrl(llm.baseUrl || '');
                        setApiKey(llm.apiKey || '');
                        setModel(llm.model || '');
                        setSummarizeChapters(Boolean(parsed?.indexing?.summarizeChapters));
                        const roles = (parsed?.llm as any)?.roles || {};
                        setSubAgentModel(roles?.sub_agent?.model || '');
                        setSubAgentBaseUrl(roles?.sub_agent?.baseUrl || '');
                        setIndexingModel(roles?.indexing?.model || '');
                        setIndexingBaseUrl(roles?.indexing?.baseUrl || '');
                    } catch {
                        // ignore malformed JSON
                    }
                }
            })
            .catch((err) => {
                setError(err instanceof Error ? err.message : 'Failed to load settings');
            })
            .finally(() => setLoading(false));
    }, []);

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);
        setError(null);
        setSaved(false);

        try {
            let existingConfig: Record<string, unknown> = {};
            if (rawSettings.reader_config_json) {
                try {
                    existingConfig = JSON.parse(rawSettings.reader_config_json);
                } catch {
                    existingConfig = {};
                }
            }

            const nextConfig = {
                ...existingConfig,
                llm: {
                    baseUrl: baseUrl.trim(),
                    apiKey: apiKey.trim(),
                    model: model.trim(),
                    roles: {
                        sub_agent: {
                            baseUrl: subAgentBaseUrl.trim(),
                            model: subAgentModel.trim(),
                        },
                        indexing: {
                            baseUrl: indexingBaseUrl.trim(),
                            model: indexingModel.trim(),
                        },
                    },
                },
                indexing: {
                    ...(typeof existingConfig.indexing === 'object' && existingConfig.indexing ? existingConfig.indexing : {}),
                    summarizeChapters,
                },
            };

            const updated = await updateSettings({
                theme: rawSettings.theme || (document.documentElement.classList.contains('dark') ? 'dark' : 'light'),
                sidebar_collapsed: rawSettings.sidebar_collapsed ?? false,
                reader_config_json: JSON.stringify(nextConfig),
                current_version: rawSettings.version || 1,
            });
            setRawSettings(updated || { ...rawSettings, reader_config_json: JSON.stringify(nextConfig) });
            setSaved(true);
            setTimeout(() => setSaved(false), 2000);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to save settings');
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="space-y-4">
        <form onSubmit={handleSave} className="p-4 border border-border rounded-lg space-y-3">
            <div className="flex items-center gap-2">
                <Sparkles size={15} className="text-primary" />
                <h3 className="font-medium text-sm">AI Model (OpenAI-Compatible)</h3>
            </div>

            <div className="flex flex-wrap gap-1.5">
                {PRESETS.map((preset) => (
                    <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                            setBaseUrl(preset.baseUrl);
                            setModel(preset.model);
                        }}
                        className="px-2 py-1 text-[11px] rounded-md border border-border bg-muted/40 hover:bg-muted text-foreground transition-colors"
                    >
                        {preset.label}
                    </button>
                ))}
            </div>

            <div>
                <label className="block text-xs font-medium mb-1">Base URL</label>
                <input
                    type="text"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="https://api.groq.com/openai/v1"
                    disabled={loading}
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
            </div>

            <div>
                <label className="block text-xs font-medium mb-1">API Key</label>
                <div className="relative">
                    <input
                        type={showKey ? 'text' : 'password'}
                        value={apiKey}
                        onChange={(e) => setApiKey(e.target.value)}
                        placeholder="sk-... / gsk_... / AIza..."
                        disabled={loading}
                        className="w-full pl-3 pr-9 py-1.5 text-xs rounded-lg border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                    />
                    <button
                        type="button"
                        onClick={() => setShowKey((s) => !s)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                        aria-label={showKey ? 'Hide API key' : 'Show API key'}
                    >
                        {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                </div>
            </div>

            <div>
                <label className="block text-xs font-medium mb-1">Model</label>
                <input
                    type="text"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder="openai/gpt-oss-120b"
                    disabled={loading}
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
                <p className="mt-1 text-[11px] text-muted-foreground">
                    Leave blank to use server .env defaults.
                </p>
            </div>

            <div className="pt-2 border-t border-border/60 space-y-2.5">
                <button
                    type="button"
                    onClick={() => setShowRouting((prev) => !prev)}
                    className="text-xs font-medium text-foreground/85 hover:text-foreground transition-colors flex items-center gap-1.5"
                >
                    <span>{showRouting ? '▾' : '▸'}</span>
                    Per-Role Model Routing (Optional)
                </button>
                {showRouting && (
                    <div className="space-y-3 pl-3 border-l border-border/70">
                        <div className="space-y-1.5">
                            <div className="text-[11px] font-medium text-muted-foreground">Sub Search Agents (Research Mode)</div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                    type="text"
                                    value={subAgentModel}
                                    onChange={(e) => setSubAgentModel(e.target.value)}
                                    placeholder="Model (default: Main)"
                                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                                />
                                <input
                                    type="text"
                                    value={subAgentBaseUrl}
                                    onChange={(e) => setSubAgentBaseUrl(e.target.value)}
                                    placeholder="Base URL (default: Main)"
                                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                                />
                            </div>
                        </div>
                        <div className="space-y-1.5">
                            <div className="text-[11px] font-medium text-muted-foreground">Indexing & Chapter Summaries</div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                    type="text"
                                    value={indexingModel}
                                    onChange={(e) => setIndexingModel(e.target.value)}
                                    placeholder="Model (default: Main)"
                                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                                />
                                <input
                                    type="text"
                                    value={indexingBaseUrl}
                                    onChange={(e) => setIndexingBaseUrl(e.target.value)}
                                    placeholder="Base URL (default: Main)"
                                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                                />
                            </div>
                        </div>
                    </div>
                )}
            </div>

            <label className="flex items-start gap-2.5 pt-2 border-t border-border/60 cursor-pointer select-none">
                <input
                    type="checkbox"
                    checked={summarizeChapters}
                    onChange={(e) => setSummarizeChapters(e.target.checked)}
                    disabled={loading}
                    className="mt-0.5 h-3.5 w-3.5 rounded border-border accent-primary cursor-pointer"
                />
                <span className="text-xs leading-snug">
                    <span className="font-medium block">Summarize each chapter on indexing</span>
                    <span className="text-[11px] text-muted-foreground">
                        Generates LLM summaries per chapter when uploading a book (slower, uses extra tokens).
                    </span>
                </span>
            </label>

            {error && (
                <div className="text-xs text-red-600 dark:text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-1.5">
                    {error}
                </div>
            )}

            <div className="flex justify-end pt-1">
                <button
                    type="submit"
                    disabled={saving || loading}
                    className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-50 flex items-center gap-1.5 transition-opacity"
                >
                    {saved ? (
                        <>
                            <Check size={14} /> Saved
                        </>
                    ) : saving ? (
                        'Saving...'
                    ) : (
                        'Save AI Settings'
                    )}
                </button>
            </div>
        </form>

        {/* Gnoril Fusion — hosted compute integration */}
        <div className="p-4 border border-border rounded-lg space-y-2.5">
            <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                    <Sparkles size={15} className="text-primary" />
                    <h3 className="font-medium text-sm">Gnoril Fusion</h3>
                </div>
                <span className="inline-flex items-center text-[11px] font-medium px-2 py-0.5 rounded-full border bg-muted text-muted-foreground border-border">
                    {fusionStats?.plan ? fusionStats.plan.toUpperCase() : 'Hosted Compute'}
                </span>
            </div>
            <p className="text-xs text-muted-foreground">
                Use Gnoril&apos;s hosted AI for Chat, Research Mode, and chapter summaries with rolling 5-hour and weekly quotas — no API key needed.
            </p>
            {fusionStats?.ai_quota?.enabled && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div className="space-y-1">
                        <div className="flex justify-between text-[11px] text-muted-foreground">
                            <span>5-Hour AI Quota</span>
                            <span>{Math.round(fusionStats.ai_quota.pct_5h ?? 0)}%</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                            <div
                                className="h-full rounded-full bg-primary transition-all"
                                style={{ width: `${Math.min(100, fusionStats.ai_quota.pct_5h ?? 0)}%` }}
                            />
                        </div>
                    </div>
                    <div className="space-y-1">
                        <div className="flex justify-between text-[11px] text-muted-foreground">
                            <span>Weekly AI Quota</span>
                            <span>{Math.round(fusionStats.ai_quota.pct_week ?? 0)}%</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                            <div
                                className="h-full rounded-full bg-primary transition-all"
                                style={{ width: `${Math.min(100, fusionStats.ai_quota.pct_week ?? 0)}%` }}
                            />
                        </div>
                    </div>
                </div>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-1">
                {fusionStats?.ai_quota?.enabled ? (
                    <button
                        type="button"
                        onClick={() => {
                            const next = !fusionEnabled;
                            setFusionEnabled(next);
                            try {
                                localStorage.setItem('gnoril_fusion_enabled', next ? '1' : '0');
                            } catch {
                                // ignore
                            }
                        }}
                        className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                            fusionEnabled
                                ? 'border-primary bg-primary text-primary-foreground'
                                : 'border-border bg-secondary text-secondary-foreground hover:bg-secondary/80'
                        }`}
                    >
                        {fusionEnabled ? 'Gnoril Fusion · On' : 'Gnoril Fusion'}
                    </button>
                ) : (
                    <a
                        href="https://cloud.gnoril.com/?tab=usage"
                        target="_blank"
                        rel="noreferrer"
                        className="px-3 py-1.5 text-xs font-medium rounded-lg border border-border bg-secondary text-secondary-foreground hover:bg-secondary/80 transition-colors"
                    >
                        Upgrade to Pro
                    </a>
                )}
                <a
                    href="https://cloud.gnoril.com/?tab=usage"
                    target="_blank"
                    rel="noreferrer"
                    className="px-3 py-1.5 text-xs font-medium rounded-lg border border-border text-muted-foreground hover:text-foreground transition-colors"
                >
                    Manage Plan &amp; Usage
                </a>
            </div>
        </div>
        </div>
    );
};
