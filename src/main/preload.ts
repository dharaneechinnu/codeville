import { contextBridge, ipcRenderer } from 'electron';

const arg = (name: string): string => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? '';

contextBridge.exposeInMainWorld('cv', {
  baseUrl: arg('cv-base'),
  token: arg('cv-token'),
  pluginPath: arg('cv-plugin'),
  serverMode: arg('cv-mode') || 'local',
  serverNote: decodeURIComponent(arg('cv-note')),
  getServer: (): Promise<unknown> => ipcRenderer.invoke('server-get'),
  setServer: (choice: unknown): Promise<unknown> => ipcRenderer.invoke('server-set', choice),
  notify: (n: unknown): void => ipcRenderer.send('notify', n),
  onNotice: (on: (id: string) => void): (() => void) => {
    const hear = (_e: unknown, id: string): void => on(id);
    ipcRenderer.on('notice-open', hear);
    return () => void ipcRenderer.removeListener('notice-open', hear);
  },
  badge: (n: number): void => ipcRenderer.send('badge', n),
  theme: (t: unknown): void => ipcRenderer.send('theme', t),
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke('pick-folder'),
  openFile: (root: string, rel: string): Promise<boolean> => ipcRenderer.invoke('open-file', root, rel),
});
