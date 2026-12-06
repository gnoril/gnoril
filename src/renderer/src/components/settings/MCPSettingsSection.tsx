import React, { useEffect, useState } from 'react';
import { Check, Copy, Plug, RefreshCw } from 'lucide-react';
import { fetchMcpStatus, updateMcpConfig, type McpStatus } from '@/services/api';

type CopyTarget = 'url' | 'claude-code' | 'cursor' | 'claude-desktop';

export const MCPSettingsSection: React.FC = () => {
    const [status, setStatus] = useState<McpStatus | null>(null);
    const [portInput, setPortInput] = useState('43115');
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [copied, setCopied] = useState<CopyTarget | null>(null);
    const [error, setError] = useState<string | null>(null);

    const loadStatus = async () => {
        try {
            const s = await fetchMcpStatus();
            setStatus(s);
            setPortInput(String(s.port || 43115));
            setError(s.error);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to load MCP status');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadStatus();
    }, []);

    const handleToggle = async () => {
        if (!status || busy) return;
        setBusy(true);
        setError(null);
        try {
            const portNum = Number(portInput) || 43115;
            const next = await updateMcpConfig({ enabled: !status.enabled, port: portNum });
            setStatus(next);
            setPortInput(String(next.port));
            setError(next.error);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to toggle MCP server');
        } finally {
            setBusy(false);
        }
    };

    const handlePortSave = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!status || busy) return;
        const portNum = Number(portInput);
        if (!Number.isInteger(portNum) || portNum < 1024 || portNum > 65535) {
            setError('Port must be between 1024 and 65535');
            return;
        }
        setBusy(true);
        setError(null);
        try {
            const next = await updateMcpConfig({ enabled: status.enabled, port: portNum });
            setStatus(next);
            setPortInput(String(next.port));
            setError(next.error);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to update port');
        } finally {
            setBusy(false);
        }
    };

    const endpoint = status?.endpoint || `http://127.0.0.1:${portInput || '43115'}/mcp`;

    const snippets: Record<CopyTarget, string> = {
        url: endpoint,
        'claude-code': `claude mcp add --transport http gnoril ${endpoint}`,
        cursor: JSON.stringify(
            {
                mcpServers: {
                    gnoril: {
                        url: endpoint,
                    },
                },
            },
            null,
            2
        ),
        'claude-desktop': JSON.stringify(
            {
                mcpServers: {
                    gnoril: {
                        command: 'npx',
                        args: ['-y', 'mcp-remote', endpoint],
                    },
                },
            },
            null,
            2
        ),
    };

    const copySnippet = async (target: CopyTarget) => {
        try {
            await navigator.clipboard.writeText(snippets[target]);
            setCopied(target);
            setTimeout(() => setCopied((cur) => (cur === target ? null : cur)), 1800);
        } catch {
            // ignore clipboard failure
        }
    };

    if (loading) {
        return (
            <div className="pt-4 border-t border-border text-xs text-muted-foreground">
                Loading MCP server status...
            </div>
        );
    }

    const isRunning = Boolean(status?.running);

    return (
        <div className="pt-5 border-t border-border space-y-4">
            <div className="flex items-start justify-between gap-4">
                <div>
                    <div className="flex items-center gap-2 mb-1">
                        <Plug className="w-4 h-4 text-primary" />
                        <h3 className="font-medium text-sm">Local MCP Server</h3>
                        <span
                            className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-full border ${
                                isRunning
                                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                                    : 'bg-muted text-muted-foreground border-border'
                            }`}
                        >
                            <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                    isRunning ? 'bg-emerald-500' : 'bg-muted-foreground/50'
                                }`}
                            />
                            {isRunning ? 'Running' : 'Stopped'}
                        </span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                        Connect Claude Desktop, Claude Code, Cursor, or any MCP client to search your books, highlights, and notes locally.
                    </p>
                </div>

                <button
                    type="button"
                    onClick={handleToggle}
                    disabled={busy}
                    className={`shrink-0 px-3 py-1.5 rounded-md text-xs font-medium transition-colors border ${
                        status?.enabled
                            ? 'bg-destructive/10 text-destructive border-destructive/30 hover:bg-destructive/20'
                            : 'bg-primary text-primary-foreground border-primary hover:bg-primary/90'
                    } disabled:opacity-50`}
                >
                    {busy ? 'Updating...' : status?.enabled ? 'Stop Server' : 'Enable MCP'}
                </button>
            </div>

            {error && (
                <div className="text-xs text-destructive bg-destructive/10 border border-destructive/20 rounded-md px-3 py-2">
                    {error}
                </div>
            )}

            {/* Port + Endpoint */}
            <form onSubmit={handlePortSave} className="flex items-center gap-2">
                <div className="flex-1 flex items-center gap-2 bg-muted/40 border border-border rounded-md px-3 py-1.5">
                    <span className="text-[11px] text-muted-foreground shrink-0">Endpoint</span>
                    <code className="text-xs font-mono text-foreground truncate flex-1">{endpoint}</code>
                    <button
                        type="button"
                        onClick={() => copySnippet('url')}
                        className="text-muted-foreground hover:text-foreground transition-colors p-0.5"
                        title="Copy endpoint URL"
                    >
                        {copied === 'url' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                </div>
                <input
                    type="number"
                    min={1024}
                    max={65535}
                    value={portInput}
                    onChange={(e) => setPortInput(e.target.value)}
                    className="w-20 px-2.5 py-1.5 text-xs font-mono bg-background border border-border rounded-md focus:outline-none focus:ring-1 focus:ring-primary"
                    title="Localhost port"
                />
                <button
                    type="submit"
                    disabled={busy || Number(portInput) === status?.port}
                    className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-border hover:bg-muted transition-colors disabled:opacity-40 inline-flex items-center gap-1"
                    title="Apply port"
                >
                    <RefreshCw className="w-3 h-3" />
                    Apply
                </button>
            </form>

            {/* Quick Copy Client Configs */}
            <div className="space-y-2">
                <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
                    Quick Connect Config
                </div>
                <div className="grid grid-cols-3 gap-2">
                    {(
                        [
                            { id: 'claude-code', label: 'Claude Code' },
                            { id: 'cursor', label: 'Cursor' },
                            { id: 'claude-desktop', label: 'Claude Desktop' },
                        ] as { id: CopyTarget; label: string }[]
                    ).map((item) => (
                        <button
                            key={item.id}
                            type="button"
                            onClick={() => copySnippet(item.id)}
                            className="flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-md border border-border bg-background hover:bg-muted transition-colors"
                        >
                            {copied === item.id ? (
                                <>
                                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                                    <span className="text-emerald-600 dark:text-emerald-400">Copied</span>
                                </>
                            ) : (
                                <>
                                    <Copy className="w-3.5 h-3.5 text-muted-foreground" />
                                    <span>{item.label}</span>
                                </>
                            )}
                        </button>
                    ))}
                </div>
                <p className="text-[11px] text-muted-foreground">
                    Bound strictly to <code className="font-mono">127.0.0.1</code> (localhost only). Exposes 11 tools: library search, book search, exact quote lookup, TOC, chapter/range reading, reading progress, highlights, and notes.
                </p>
            </div>
        </div>
    );
};
