import { contextBridge, ipcRenderer } from 'electron';

// Sandbox-safe preload: exposes only the typed core bridge (window.niu).
// No Node APIs leak into the renderer.
contextBridge.exposeInMainWorld('niu', {
  // Core command bridge
  call: (req: unknown) => ipcRenderer.invoke('niu:call', req),
  
  // Scene save/load
  saveScene: () => ipcRenderer.invoke('niu:saveScene'),
  loadScenePath: () => ipcRenderer.invoke('niu:loadScenePath'),
  
  // Window controls
  winMinimize: () => ipcRenderer.invoke('niu:winMinimize'),
  winToggleMaximize: () => ipcRenderer.invoke('niu:winToggleMaximize'),
  winToggleFullscreen: () => ipcRenderer.invoke('niu:winToggleFullscreen'),
  winClose: () => ipcRenderer.invoke('niu:winClose'),
  winIsMaximized: () => ipcRenderer.invoke('niu:winIsMaximized'),
  
  // Player mode snapshots
  playSnapshotSave: () => ipcRenderer.invoke('niu:playSnapshotSave'),
  playSnapshotLoad: () => ipcRenderer.invoke('niu:playSnapshotLoad'),
  
  // Project export/import
  exportProject: (meta: unknown) => ipcRenderer.invoke('niu:exportProject', meta),
  importProject: () => ipcRenderer.invoke('niu:importProject'),
  exportGame: () => ipcRenderer.invoke('niu:exportGame'),
  
  // Plugin management
  installPlugin: () => ipcRenderer.invoke('niu:installPlugin'),
  
  // Asset management
  saveAssetBytes: (name: unknown, bytes: unknown) => ipcRenderer.invoke('niu:saveAssetBytes', name, bytes),
  listAssets: () => ipcRenderer.invoke('niu:listAssets'),
  setAssetSettings: (name: unknown, settings: unknown) => ipcRenderer.invoke('niu:setAssetSettings', name, settings),
  assetDataUrl: (name: unknown) => ipcRenderer.invoke('niu:assetDataUrl', name),
  saveThumb: (guid: unknown, bytes: unknown) => ipcRenderer.invoke('niu:saveThumb', guid, bytes),
  
  // Network info
  netInfo: () => ipcRenderer.invoke('niu:netInfo'),
  
  // Player mode flag
  playerMode: () => ipcRenderer.invoke('niu:playerMode'),
  
  // Window maximized event listener
  onWinMaximized: (callback: (maximized: boolean) => void) => {
    const listener = (_e: Electron.IpcRendererEvent, maximized: boolean) => callback(maximized);
    ipcRenderer.on('niu:winMaximized', listener);
    return () => ipcRenderer.off('niu:winMaximized', listener);
  },
});