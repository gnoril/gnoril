import { contextBridge, ipcRenderer, webUtils } from 'electron';

const apiBaseUrl: string = ipcRenderer.sendSync('gnoril:get-api-url') || 'http://127.0.0.1:8085';

contextBridge.exposeInMainWorld('gnorilDesktop', {
  apiBaseUrl,
  platform: process.platform,
  pickBookFile: (): Promise<{ filePath: string; filename: string } | null> =>
    ipcRenderer.invoke('gnoril:pick-book-file'),
  getFilePath: (file: File): string => {
    try {
      return webUtils.getPathForFile(file) || '';
    } catch {
      return '';
    }
  },
  updater: {
    getState: () => ipcRenderer.invoke('gnoril:updater-get-state'),
    setAutoUpdate: (enabled: boolean) => ipcRenderer.invoke('gnoril:updater-set-auto', enabled),
    checkForUpdates: () => ipcRenderer.invoke('gnoril:updater-check'),
    downloadUpdate: () => ipcRenderer.invoke('gnoril:updater-download'),
    installUpdate: () => ipcRenderer.invoke('gnoril:updater-install'),
    onStatus: (callback: (status: any) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, status: any) => callback(status);
      ipcRenderer.on('gnoril:updater-status', listener);
      return () => {
        ipcRenderer.removeListener('gnoril:updater-status', listener);
      };
    },
  },
});
