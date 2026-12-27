import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } from 'electron';
import { syncWithGnorilCloud } from './cloudSync';
import fs from 'fs';
import path from 'path';
import { getDb } from './db';
import { startLocalServer } from './localServer';
import { getMcpConfig, startMcpServer, stopMcpServer } from './mcpServer';
import { getLanSyncConfig, startLanSyncServer, stopLanSyncServer } from './lanSync';
import { initUpdater } from './updater';

let mainWindow: BrowserWindow | null = null;
let apiPort = 0;

function getCloudTokenPath(): string {
  return path.join(app.getPath('userData'), 'cloud-session.bin');
}

function saveCloudSessionToken(token: string): void {
  const filePath = getCloudTokenPath();
  if (safeStorage.isEncryptionAvailable()) {
    fs.writeFileSync(filePath, safeStorage.encryptString(token));
  } else {
    fs.writeFileSync(filePath, Buffer.from(token, 'utf8'));
  }
}

function readCloudSessionToken(): string | null {
  const filePath = getCloudTokenPath();
  if (!fs.existsSync(filePath)) return null;
  try {
    const buf = fs.readFileSync(filePath);
    return safeStorage.isEncryptionAvailable()
      ? safeStorage.decryptString(buf)
      : buf.toString('utf8');
  } catch {
    return null;
  }
}

function handleDeepLink(rawUrl: string): void {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'gnoril:') return;
    if (parsed.hostname === 'auth' && parsed.pathname === '/callback') {
      const token = parsed.searchParams.get('token');
      if (token) {
        saveCloudSessionToken(token);
        mainWindow?.webContents.send('gnoril:cloud-auth-changed', { connected: true });
        if (mainWindow) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.focus();
        }
      }
    }
  } catch {
    // ignore malformed deep links
  }
}

ipcMain.handle('gnoril:get-cloud-status', () => {
  return { connected: Boolean(readCloudSessionToken()) };
});

ipcMain.handle('gnoril:cloud-sign-out', () => {
  const filePath = getCloudTokenPath();
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  mainWindow?.webContents.send('gnoril:cloud-auth-changed', { connected: false });
  return { connected: false };
});

ipcMain.handle('gnoril:cloud-sync-now', async () => {
  const token = readCloudSessionToken();
  if (!token) {
    throw new Error('Sign in with Gnoril Cloud first.');
  }
  return await syncWithGnorilCloud(token);
});

ipcMain.handle('gnoril:get-cloud-token', () => {
  return readCloudSessionToken() || '';
});

ipcMain.handle('gnoril:get-cloud-stats', async () => {
  const token = readCloudSessionToken();
  if (!token) return null;
  try {
    const res = await fetch('https://api.gnoril.com/v1/sync/stats', {
      headers: { 'X-Session-Token': token, Accept: 'application/json' },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
});

ipcMain.on('gnoril:get-api-url', (event) => {
  event.returnValue = `http://127.0.0.1:${apiPort}`;
});

ipcMain.handle('gnoril:pick-book-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow || undefined!, {
    title: 'Select a Book',
    properties: ['openFile'],
    filters: [{ name: 'Books (EPUB, PDF)', extensions: ['epub', 'pdf'] }],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const filePath = result.filePaths[0];
  return { filePath, filename: path.basename(filePath) };
});

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 900,
    minHeight: 620,
    title: 'Gnoril',
    icon: path.join(__dirname, '../../build/icon.png'),
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (process.platform !== 'darwin') {
    mainWindow.setMenuBarVisibility(false);
  }

  mainWindow.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    if (level >= 2) {
      console.log(`[Renderer:${level}] ${message} (${sourceId}:${line})`);
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

app.setAsDefaultProtocolClient('gnoril');

app.on('open-url', (event, url) => {
  event.preventDefault();
  handleDeepLink(url);
});

app.on('second-instance', (_event, argv) => {
  const deepUrl = argv.find((arg) => arg.startsWith('gnoril://'));
  if (deepUrl) handleDeepLink(deepUrl);
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  const launchDeepUrl = process.argv.find((arg) => arg.startsWith('gnoril://'));
  if (launchDeepUrl) setTimeout(() => handleDeepLink(launchDeepUrl), 1500);
  getDb();
  apiPort = await startLocalServer();
  console.log(`[Gnoril] Local SQLite + AI backend listening on http://127.0.0.1:${apiPort}`);

  const mcpCfg = getMcpConfig();
  if (mcpCfg.enabled) {
    await startMcpServer(mcpCfg.port);
  }

  const lanCfg = getLanSyncConfig();
  if (lanCfg.enabled) {
    await startLanSyncServer(lanCfg.port);
  }

  createWindow();
  initUpdater(() => mainWindow);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  stopMcpServer().catch(() => {});
  stopLanSyncServer().catch(() => {});
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
