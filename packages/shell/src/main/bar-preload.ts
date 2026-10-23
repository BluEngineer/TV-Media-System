// Preload for the browser toolbar view.
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('bar', {
  go: (url: string) => ipcRenderer.send('bar:go', url),
  back: () => ipcRenderer.send('bar:back'),
  forward: () => ipcRenderer.send('bar:forward'),
  reload: () => ipcRenderer.send('bar:reload'),
  close: () => ipcRenderer.send('bar:close'),
  onUrl: (cb: (url: string, canGoBack: boolean) => void) => ipcRenderer.on('bar:url', (_e, url: string, canGoBack: boolean) => cb(url, canGoBack)),
});
