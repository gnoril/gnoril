import { app, BrowserWindow, ipcMain } from 'electron';
import { autoUpdater } from 'electron-updater';
import fs from 'fs';
import path from 'path';

export interface UpdaterStatus {
  state: 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error';
  version?: string;
  progress?: number;
  error?: string;
}

const NETWORK_ERROR_CODES = new Set([
  'ERR_INTERNET_DISCONNECTED', 'ERR_NAME_NOT_RESOLVED', 'ERR_NETWORK', 'ERR_NETWORK_CHANGED',
  'ERR_CONNECTION_RESET', 'ERR_CONNECTION_REFUSED', 'ERR_CONNECTION_TIMED_OUT', 'ERR_TIMED_OUT',
  'ENOTFOUND', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN',
]);

type UpdateOperation = 'check' | 'download';

interface UpdaterConfig {
  autoUpdate: boolean;
}

let currentStatus: UpdaterStatus = { state: 'idle' };
let getMainWindow: () => BrowserWindow | null = () => null;

function getConfigPath(): string {
  return path.join(app.getPath('userData'), 'updater-config.json');
}

function readConfig(): UpdaterConfig {
  try {
    const raw = fs.readFileSync(getConfigPath(), 'utf-8');
    const parsed = JSON.parse(raw);
    return { autoUpdate: parsed.autoUpdate !== false };
  } catch {
    return { autoUpdate: true };
  }
}

function writeConfig(config: UpdaterConfig): void {
  try {
    fs.writeFileSync(getConfigPath(), JSON.stringify(config, null, 2), 'utf-8');
  } catch (err) {
    console.error('[Updater] Failed to save config:', err);
  }
}

function emitStatus(status: UpdaterStatus): void {
  currentStatus = status;
  const win = getMainWindow();
  if (win && !win.isDestroyed()) {
    win.webContents.send('gnoril:updater-status', status);
  }
}

function formatUpdaterError(error: unknown, operation: UpdateOperation): string {
  const { code, statusCode, message } = typeof error === 'object' && error !== null
    ? error as { code?: string; statusCode?: number; message?: string }
    : {};

  if (code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' || (statusCode === 404 && operation === 'check')) {
    return "Update metadata isn't ready yet. Please try again in a few minutes.";
  }
  if (code && NETWORK_ERROR_CODES.has(code)) {
    return 'Unable to reach the update server. Check your internet connection and try again.';
  }
  if (statusCode === 429 || (statusCode === 403 && /rate limit/i.test(message ?? ''))) {
    return 'The update server is rate-limiting requests. Please try again later.';
  }

  return operation === 'download'
    ? 'Failed to download the update. Please try again later.'
    : 'Failed to check for updates. Please try again later.';
}

function emitUpdaterError(err: unknown, operation: UpdateOperation): string {
  const error = formatUpdaterError(err, operation);
  emitStatus({ state: 'error', error });
  return error;
}

export function initUpdater(windowGetter: () => BrowserWindow | null): void {
  getMainWindow = windowGetter;
  const config = readConfig();

  autoUpdater.autoDownload = config.autoUpdate;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => {
    emitStatus({ state: 'checking' });
  });

  autoUpdater.on('update-available', (info) => {
    emitStatus({ state: 'available', version: info.version });
  });

  autoUpdater.on('update-not-available', (info) => {
    emitStatus({ state: 'not-available', version: info.version });
  });

  autoUpdater.on('download-progress', (progressObj) => {
    emitStatus({
      state: 'downloading',
      version: currentStatus.version,
      progress: Math.round(progressObj.percent),
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    emitStatus({ state: 'downloaded', version: info.version, progress: 100 });
  });

  autoUpdater.on('error', (err) => {
    const downloading = currentStatus.state === 'available' || currentStatus.state === 'downloading';
    emitUpdaterError(err, downloading ? 'download' : 'check');
  });

  ipcMain.handle('gnoril:updater-get-state', () => {
    const cfg = readConfig();
    return {
      currentVersion: app.getVersion(),
      autoUpdate: cfg.autoUpdate,
      status: currentStatus,
    };
  });

  ipcMain.handle('gnoril:updater-set-auto', (_event, enabled: boolean) => {
    const next = { autoUpdate: Boolean(enabled) };
    writeConfig(next);
    autoUpdater.autoDownload = next.autoUpdate;
    return next;
  });

  ipcMain.handle('gnoril:updater-check', async () => {
    if (!app.isPackaged) {
      emitStatus({
        state: 'not-available',
        version: app.getVersion(),
      });
      return { ok: true, dev: true };
    }
    try {
      await autoUpdater.checkForUpdates();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: emitUpdaterError(err, 'check') };
    }
  });

  ipcMain.handle('gnoril:updater-download', async () => {
    if (!app.isPackaged) return { ok: false };
    try {
      await autoUpdater.downloadUpdate();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: emitUpdaterError(err, 'download') };
    }
  });

  ipcMain.handle('gnoril:updater-install', () => {
    if (!app.isPackaged) return;
    autoUpdater.quitAndInstall();
  });

  if (app.isPackaged && config.autoUpdate) {
    setTimeout(() => {
      autoUpdater.checkForUpdatesAndNotify().catch((err) => {
        console.warn('[Updater] Startup check failed:', formatUpdaterError(err, 'check'));
      });
    }, 3000);
  }
}
