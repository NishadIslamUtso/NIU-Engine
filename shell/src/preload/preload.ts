// Preload bridge: exposes exactly window.niu (see frontend/src/bridge/niuBridge.ts).
// Context-isolated and sandboxed: the renderer gets three promise-returning
// functions and nothing else — no Node, no filesystem, no ports.
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('niu', {
  call: (req: unknown) => ipcRenderer.invoke('niu:call', req),
  saveScene: () => ipcRenderer.invoke('niu:saveScene'),
  loadScenePath: () => ipcRenderer.invoke('niu:loadScenePath'),
  loadScenario: (name: string) => ipcRenderer.invoke('niu:loadScenario', name),
  recoverAutosave: () => ipcRenderer.invoke('niu:recoverAutosave'),
  playSnapshotSave: () => ipcRenderer.invoke('niu:playSnapshotSave'),
  playSnapshotLoad: () => ipcRenderer.invoke('niu:playSnapshotLoad'),
  installPlugin: () => ipcRenderer.invoke('niu:installPlugin'),
  scanDiskPlugins: () => ipcRenderer.invoke('niu:scanDiskPlugins'),
  saveAssetBytes: (name: string, bytes: ArrayBuffer) => ipcRenderer.invoke('niu:saveAssetBytes', name, bytes),
  listAssets: () => ipcRenderer.invoke('niu:listAssets'),
  setAssetSettings: (name: string, settings: unknown) => ipcRenderer.invoke('niu:setAssetSettings', name, settings),
  saveThumb: (guid: string, bytes: ArrayBuffer) => ipcRenderer.invoke('niu:saveThumb', guid, bytes),
  exportProject: (meta: unknown) => ipcRenderer.invoke('niu:exportProject', meta),
  importProject: () => ipcRenderer.invoke('niu:importProject'),
  exportGame: () => ipcRenderer.invoke('niu:exportGame'),
  playerMode: () => ipcRenderer.invoke('niu:playerMode'),
  netInfo: () => ipcRenderer.invoke('niu:netInfo'),
  winMinimize: () => ipcRenderer.invoke('niu:winMinimize'),
  winToggleMaximize: () => ipcRenderer.invoke('niu:winToggleMaximize'),
  winClose: () => ipcRenderer.invoke('niu:winClose'),
  winIsMaximized: () => ipcRenderer.invoke('niu:winIsMaximized'),
  winToggleFullscreen: () => ipcRenderer.invoke('niu:winToggleFullscreen'),
  assetDataUrl: (name: string) => ipcRenderer.invoke('niu:assetDataUrl', name),
  onWinMaximized: (cb: (maximized: boolean) => void) => {
    const listener = (_e: unknown, maximized: boolean) => cb(maximized);
    ipcRenderer.on('niu:winMaximized', listener as never);
    return () => ipcRenderer.removeListener('niu:winMaximized', listener as never);
  },
});
