// Bridge between the TV renderer and the Electron main process.
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('tvos', {
  info: () => ipcRenderer.invoke('tvos:info'),
  openWindow: (spec: unknown) => ipcRenderer.send('tvos:openWindow', spec),
  closeWindows: (keep?: string[]) => ipcRenderer.send('tvos:closeWindows', keep),
  openAdmin: () => ipcRenderer.send('tvos:openAdmin'),
  focusSelf: () => ipcRenderer.send('tvos:focusSelf'),
  reload: () => ipcRenderer.send('tvos:reload'),
  onChild: (cb: (id: string | null) => void) => {
    ipcRenderer.on('tvos:child', (_e, id: string | null) => cb(id));
  },
});
