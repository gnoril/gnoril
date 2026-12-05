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
});
