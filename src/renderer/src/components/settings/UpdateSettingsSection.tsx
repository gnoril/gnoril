import React, { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { FiDownload, FiRefreshCw, FiCheckCircle, FiAlertCircle } from 'react-icons/fi';

interface UpdaterStatus {
  state: 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error';
  version?: string;
  progress?: number;
  error?: string;
}

interface UpdaterAPI {
  getState: () => Promise<{ currentVersion: string; autoUpdate: boolean; status: UpdaterStatus }>;
  setAutoUpdate: (enabled: boolean) => Promise<{ autoUpdate: boolean }>;
  checkForUpdates: () => Promise<{ ok: boolean; dev?: boolean; error?: string }>;
  downloadUpdate: () => Promise<{ ok: boolean; error?: string }>;
  installUpdate: () => Promise<void>;
  onStatus: (callback: (status: UpdaterStatus) => void) => () => void;
}

function getUpdaterApi(): UpdaterAPI | undefined {
  return (window as any).gnorilDesktop?.updater;
}

export const UpdateSettingsSection: React.FC = () => {
  const [currentVersion, setCurrentVersion] = useState<string>('');
  const [autoUpdate, setAutoUpdate] = useState<boolean>(true);
  const [status, setStatus] = useState<UpdaterStatus>({ state: 'idle' });

  useEffect(() => {
    const api = getUpdaterApi();
    if (!api) return;

    api.getState().then((res) => {
      setCurrentVersion(res.currentVersion);
      setAutoUpdate(res.autoUpdate);
      setStatus(res.status);
    });

    const unsubscribe = api.onStatus((nextStatus) => {
      setStatus(nextStatus);
    });

    return () => {
      unsubscribe();
    };
  }, []);

  const api = getUpdaterApi();
  if (!api) return null;

  const handleToggleAutoUpdate = async (checked: boolean) => {
    setAutoUpdate(checked);
    await api.setAutoUpdate(checked);
  };

  const handleCheck = async () => {
    await api.checkForUpdates();
  };

  const handleDownload = async () => {
    await api.downloadUpdate();
  };

  const handleInstall = async () => {
    await api.installUpdate();
  };

  return (
    <div className="space-y-4 pt-6 border-t border-border/60">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold text-foreground">App Updates</h3>
          <p className="text-xs text-muted-foreground">
            Current version: <span className="font-mono text-foreground">{currentVersion ? `v${currentVersion}` : '...'}</span>
          </p>
        </div>

        <div className="flex items-center gap-2">
          {status.state === 'available' && (
            <Button size="sm" onClick={handleDownload} className="gap-1.5">
              <FiDownload className="w-3.5 h-3.5" />
              Download v{status.version}
            </Button>
          )}
          {status.state === 'downloaded' && (
            <Button size="sm" onClick={handleInstall} className="gap-1.5">
              <FiRefreshCw className="w-3.5 h-3.5" />
              Restart &amp; Update
            </Button>
          )}
          {(status.state === 'idle' || status.state === 'not-available' || status.state === 'error' || status.state === 'checking') && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleCheck}
              disabled={status.state === 'checking'}
              className="gap-1.5"
            >
              <FiRefreshCw className={`w-3.5 h-3.5 ${status.state === 'checking' ? 'animate-spin' : ''}`} />
              {status.state === 'checking' ? 'Checking...' : 'Check for Updates'}
            </Button>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between rounded-lg border border-border/60 bg-muted/20 px-3.5 py-2.5">
        <div>
          <p className="text-xs font-medium text-foreground">Automatic updates</p>
          <p className="text-[11px] text-muted-foreground">
            Automatically check and download new versions on startup.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={autoUpdate}
          onClick={() => handleToggleAutoUpdate(!autoUpdate)}
          className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
            autoUpdate ? 'bg-primary' : 'bg-muted-foreground/30'
          }`}
        >
          <span
            className={`pointer-events-none block h-4 w-4 rounded-full bg-background shadow-sm transition-transform ${
              autoUpdate ? 'translate-x-4' : 'translate-x-0'
            }`}
          />
        </button>
      </div>

      {status.state === 'not-available' && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <FiCheckCircle className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          <span>You&apos;re on the latest version.</span>
        </div>
      )}

      {status.state === 'downloading' && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Downloading update{status.version ? ` v${status.version}` : ''}...</span>
            <span className="font-mono">{status.progress ?? 0}%</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
            <div
              className="h-full bg-primary transition-all duration-200"
              style={{ width: `${status.progress ?? 0}%` }}
            />
          </div>
        </div>
      )}

      {status.state === 'downloaded' && (
        <div className="flex items-center gap-2 text-xs text-emerald-600 dark:text-emerald-400">
          <FiCheckCircle className="w-3.5 h-3.5 shrink-0" />
          <span>Update v{status.version} downloaded and ready to install.</span>
        </div>
      )}

      {status.state === 'error' && (
        <div className="flex items-center gap-2 text-xs text-destructive">
          <FiAlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{status.error || 'Failed to check for updates.'}</span>
        </div>
      )}
    </div>
  );
};
