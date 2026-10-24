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
  youtube: (action: string, value?: number) => ipcRenderer.send('tvos:youtube', action, value),
  capture: () => ipcRenderer.invoke('tvos:capture'),
  onMedia: (cb: (media: unknown) => void) => {
    ipcRenderer.on('tvos:media', (_e, media: unknown) => cb(media));
  },
  onNav: (cb: (action: string) => void) => {
    ipcRenderer.on('tvos:nav', (_e, action: string) => cb(action));
  },
  widgets: (spec: unknown) => ipcRenderer.send('tvos:widgets', spec),
  onWidgets: (cb: (spec: unknown) => void) => {
    ipcRenderer.on('tvos:widgets', (_e, spec: unknown) => cb(spec));
  },
});
