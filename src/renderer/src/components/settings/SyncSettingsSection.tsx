import React, { useEffect, useState } from 'react';
import { Check, Cloud, Copy, RefreshCw, Smartphone, Trash2, Wifi } from 'lucide-react';
import QRCode from 'qrcode';
import {
    fetchLanSyncStatus,
    revokeLanSyncDevice,
    rotateLanSyncCode,
    updateLanSyncConfig,
    type LanSyncStatus,
} from '@/services/api';

export const SyncSettingsSection: React.FC = () => {
    const [status, setStatus] = useState<LanSyncStatus | null>(null);
    const [portInput, setPortInput] = useState('43116');
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [copied, setCopied] = useState<'url' | 'code' | null>(null);
    const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [cloudConnected, setCloudConnected] = useState(false);
    const [cloudSyncing, setCloudSyncing] = useState(false);
    const [cloudSyncMsg, setCloudSyncMsg] = useState<string | null>(null);

    useEffect(() => {
        const cloud = (window as any).gnorilDesktop?.cloud;
        if (!cloud) return;
        cloud.getStatus().then((s: { connected: boolean }) => setCloudConnected(Boolean(s?.connected))).catch(() => {});
        return cloud.onAuthChanged((s: { connected: boolean }) => setCloudConnected(Boolean(s?.connected)));
    }, []);

    const loadStatus = async () => {
        try {
            const s = await fetchLanSyncStatus();
            setStatus(s);
            setPortInput(String(s.port || 43116));
            setError(s.error);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to load Local Sync status');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadStatus();
    }, []);

    useEffect(() => {
        const isRunningNow = Boolean(status?.running);
        if (!isRunningNow || !status?.pairingCode) {
            setQrDataUrl(null);
            return;
        }
        const endpointNow = status.endpoint || `http://127.0.0.1:${portInput || '43116'}`;
        const payload = JSON.stringify({
            url: endpointNow,
            code: status.pairingCode,
            serverName: status.serverName,
        });
        let cancelled = false;
        QRCode.toDataURL(payload, { width: 128, margin: 1 })
            .then((url) => {
                if (!cancelled) setQrDataUrl(url);
            })
            .catch(() => {
                if (!cancelled) setQrDataUrl(null);
            });
        return () => {
            cancelled = true;
        };
    }, [status?.running, status?.endpoint, status?.pairingCode, status?.serverName, portInput]);

    const handleToggle = async () => {
        if (!status || busy) return;
        setBusy(true);
        setError(null);
        try {
            const portNum = Number(portInput) || 43116;
            const next = await updateLanSyncConfig({ enabled: !status.enabled, port: portNum });
            setStatus(next);
            setPortInput(String(next.port));
            setError(next.error);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to toggle Local Sync server');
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
            const next = await updateLanSyncConfig({ enabled: status.enabled, port: portNum });
            setStatus(next);
            setPortInput(String(next.port));
            setError(next.error);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to update port');
        } finally {
            setBusy(false);
        }
    };

    const handleRotateCode = async () => {
        if (busy) return;
        setBusy(true);
        setError(null);
        try {
            const next = await rotateLanSyncCode();
            setStatus(next);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to generate new code');
        } finally {
            setBusy(false);
        }
    };

    const handleRevoke = async (deviceId: string) => {
        if (busy) return;
        setBusy(true);
        setError(null);
        try {
            const next = await revokeLanSyncDevice(deviceId);
            setStatus(next);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to revoke device');
        } finally {
            setBusy(false);
        }
    };

    const copyText = async (kind: 'url' | 'code', text: string) => {
        try {
            await navigator.clipboard.writeText(text);
            setCopied(kind);
            setTimeout(() => setCopied((cur) => (cur === kind ? null : cur)), 1800);
        } catch {
            // ignore clipboard failure
        }
    };

    if (loading) {
        return <div className="text-xs text-muted-foreground">Loading Local Sync status...</div>;
    }

    const isRunning = Boolean(status?.running);
    const endpoint = status?.endpoint || `http://127.0.0.1:${portInput || '43116'}`;
    const formattedCode = (status?.pairingCode || '------').replace(/^(\d{3})(\d{3})$/, '$1 $2');

    return (
        <div className="space-y-6">
            <div className="flex items-start justify-between gap-4">
                <div>
                    <div className="flex items-center gap-2 mb-1">
                        <Wifi className="w-4 h-4 text-primary" />
                        <h3 className="font-medium text-sm">Local Wi-Fi Sync</h3>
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
                            {isRunning ? 'Listening on LAN' : 'Stopped'}
                        </span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                        Sync your books, reading progress, highlights, bookmarks, collections, and reading streaks directly with Gnoril Mobile on the same Wi-Fi network—100% local, no cloud required.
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
                    {busy ? 'Updating...' : status?.enabled ? 'Stop Sync' : 'Enable Local Sync'}
                </button>
            </div>

            {error && (
                <div className="text-xs text-destructive bg-destructive/10 border border-destructive/20 rounded-md px-3 py-2">
                    {error}
                </div>
            )}

            {/* Address & Port */}
            <form onSubmit={handlePortSave} className="space-y-2">
                <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
                    Desktop Address
                </div>
                <div className="flex items-center gap-2">
                    <div className="flex-1 flex items-center gap-2 bg-muted/40 border border-border rounded-md px-3 py-1.5">
                        <code className="text-xs font-mono text-foreground truncate flex-1">{endpoint}</code>
                        <button
                            type="button"
                            onClick={() => copyText('url', endpoint)}
                            className="text-muted-foreground hover:text-foreground transition-colors p-0.5"
                            title="Copy Desktop address"
                        >
                            {copied === 'url' ? (
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                            ) : (
                                <Copy className="w-3.5 h-3.5" />
                            )}
                        </button>
                    </div>
                    <input
                        type="number"
                        min={1024}
                        max={65535}
                        value={portInput}
                        onChange={(e) => setPortInput(e.target.value)}
                        className="w-20 px-2.5 py-1.5 text-xs font-mono bg-background border border-border rounded-md focus:outline-none focus:ring-1 focus:ring-primary"
                        title="LAN Sync port"
                    />
                    <button
                        type="submit"
                        disabled={busy || Number(portInput) === status?.port}
                        className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-border hover:bg-muted transition-colors disabled:opacity-40 inline-flex items-center gap-1"
                    >
                        <RefreshCw className="w-3 h-3" />
                        Apply
                    </button>
                </div>
                {status?.lanIps && status.lanIps.length > 1 && (
                    <p className="text-[11px] text-muted-foreground">
                        Other local IPs: {status.lanIps.slice(1).map((ip) => `${ip}:${status.port}`).join(', ')}
                    </p>
                )}
            </form>

            {/* 6-Digit Pairing Code & QR Code */}
            <div className="p-4 rounded-xl border border-border bg-card/50 flex flex-wrap items-center justify-between gap-4">
                {isRunning && qrDataUrl && (
                    <div className="shrink-0 p-1.5 rounded-lg bg-white border border-border">
                        <img
                            src={qrDataUrl}
                            alt="LAN Sync Pairing QR Code"
                            className="w-24 h-24 block"
                        />
                    </div>
                )}
                <div className="flex-1 min-w-[180px]">
                    <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider mb-1">
                        One-Time Pairing Code
                    </div>
                    <div className="text-2xl font-mono font-bold tracking-[0.2em] text-foreground">
                        {isRunning ? formattedCode : '— — —  — — —'}
                    </div>
                    <p className="text-[11px] text-muted-foreground mt-1">
                        Scan the QR code or enter the Desktop Address and 6-digit code in Gnoril Mobile → Settings → Local Wi-Fi Sync.
                    </p>
                </div>
                <div className="flex flex-col gap-1.5 shrink-0">
                    <button
                        type="button"
                        disabled={!isRunning}
                        onClick={() => copyText('code', status?.pairingCode || '')}
                        className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-border hover:bg-muted transition-colors disabled:opacity-40 inline-flex items-center justify-center gap-1.5"
                    >
                        {copied === 'code' ? (
                            <>
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                                Copied
                            </>
                        ) : (
                            <>
                                <Copy className="w-3.5 h-3.5" />
                                Copy
                            </>
                        )}
                    </button>
                    <button
                        type="button"
                        disabled={!isRunning || busy}
                        onClick={handleRotateCode}
                        className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-border hover:bg-muted transition-colors disabled:opacity-40 inline-flex items-center justify-center gap-1.5"
                    >
                        <RefreshCw className="w-3 h-3" />
                        New Code
                    </button>
                </div>
            </div>

            {/* Paired Devices */}
            <div className="space-y-2.5">
                <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
                    Paired Devices ({status?.devices.length || 0})
                </div>
                {!status?.devices.length ? (
                    <div className="text-xs text-muted-foreground border border-dashed border-border rounded-lg px-4 py-5 text-center">
                        No mobile devices paired yet. Enable Local Sync above, then pair from Gnoril Mobile on the same Wi-Fi.
                    </div>
                ) : (
                    <div className="divide-y divide-border border border-border rounded-lg overflow-hidden">
                        {status.devices.map((dev) => (
                            <div
                                key={dev.id}
                                className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-card/40"
                            >
                                <div className="flex items-center gap-2.5 min-w-0">
                                    <Smartphone className="w-4 h-4 text-muted-foreground shrink-0" />
                                    <div className="min-w-0">
                                        <div className="text-xs font-medium truncate">{dev.name}</div>
                                        <div className="text-[11px] text-muted-foreground">
                                            {dev.lastSyncAt
                                                ? `Last synced ${new Date(dev.lastSyncAt).toLocaleString()}`
                                                : `Paired ${new Date(dev.pairedAt).toLocaleDateString()}`}
                                        </div>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleRevoke(dev.id)}
                                    className="px-2 py-1 text-[11px] font-medium rounded border border-border text-muted-foreground hover:text-destructive hover:border-destructive/40 transition-colors inline-flex items-center gap-1"
                                >
                                    <Trash2 className="w-3 h-3" />
                                    Revoke
                                </button>
                            </div>
                        ))}
                    </div>
                )}
            </div>
            {/* Gnoril Cloud Sync (optional, disabled by default) */}
            <div className="pt-4 border-t border-border flex items-start justify-between gap-4">
                <div>
                    <div className="flex items-center gap-2 mb-1">
                        <Cloud className="w-4 h-4 text-primary" />
                        <h3 className="font-medium text-sm">Gnoril Cloud Sync</h3>
                        <span className="inline-flex items-center text-[11px] font-medium px-2 py-0.5 rounded-full border bg-muted text-muted-foreground border-border">
                            {cloudConnected ? 'On' : 'Off'}
                        </span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                        Sync across your devices.
                    </p>
                    {cloudSyncMsg && (
                        <p className="text-[11px] text-muted-foreground mt-1">{cloudSyncMsg}</p>
                    )}
                </div>
                {cloudConnected ? (
                    <div className="flex items-center gap-2 shrink-0">
                        <button
                            type="button"
                            disabled={cloudSyncing}
                            onClick={async () => {
                                setCloudSyncing(true);
                                setCloudSyncMsg(null);
                                try {
                                    const res = await (window as any).gnorilDesktop?.cloud?.syncNow();
                                    setCloudSyncMsg(
                                        `Synced (${res?.uploadedBooks ?? 0} books, ${res?.uploadedEmbeddings ?? 0} embeddings)`
                                    );
                                } catch (err) {
                                    setCloudSyncMsg(err instanceof Error ? err.message : 'Sync failed');
                                } finally {
                                    setCloudSyncing(false);
                                }
                            }}
                            className="px-3 py-1.5 rounded-md text-xs font-medium transition-colors border border-border bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-60 inline-flex items-center gap-1.5"
                        >
                            <RefreshCw className={`w-3.5 h-3.5 ${cloudSyncing ? 'animate-spin' : ''}`} />
                            {cloudSyncing ? 'Syncing…' : 'Sync now'}
                        </button>
                        <button
                            type="button"
                            onClick={() => void (window as any).gnorilDesktop?.cloud?.signOut()}
                            className="px-3 py-1.5 rounded-md text-xs font-medium transition-colors border border-border bg-secondary text-secondary-foreground hover:bg-secondary/80"
                        >
                            Sign out
                        </button>
                    </div>
                ) : (
                    <button
                        type="button"
                        onClick={() => window.open('https://cloud.gnoril.com/login?client=desktop', '_blank', 'noopener,noreferrer')}
                        className="shrink-0 px-3 py-1.5 rounded-md text-xs font-medium transition-colors border border-border bg-secondary text-secondary-foreground hover:bg-secondary/80"
                    >
                        Sign in
                    </button>
                )}
            </div>
        </div>
    );
};
