import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import path from 'path';
import { getDb } from './db';
import { startLocalServer } from './localServer';
import { getMcpConfig, startMcpServer, stopMcpServer } from './mcpServer';
import { getLanSyncConfig, startLanSyncServer, stopLanSyncServer } from './lanSync';
import { initUpdater } from './updater';

let mainWindow: BrowserWindow | null = null;
let apiPort = 0;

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

app.whenReady().then(async () => {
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
