const {contextBridge, ipcRenderer} = require('electron');

contextBridge.exposeInMainWorld('installerAPI', {
  minimize: () => ipcRenderer.send('installer:minimize'),
  restore: () => ipcRenderer.send('installer:restore'),
  close: () => ipcRenderer.send('installer:close'),
  getWindowState: () => ipcRenderer.invoke('installer:window-state'),
  openFolder: (targetPath) => ipcRenderer.invoke('installer:open-folder', targetPath),
  ensureDirectory: (targetPath) => ipcRenderer.invoke('installer:ensure-directory', targetPath),
  getEnvironment: () => ipcRenderer.invoke('installer:environment'),
  chooseDirectory: (currentPath) => ipcRenderer.invoke('installer:choose-directory', currentPath),
  install: (payload) => ipcRenderer.invoke('installer:install', payload),
  onProgress: (callback) => {
    const handler = (event, payload) => callback(payload);
    ipcRenderer.on('installer:progress', handler);
    return () => ipcRenderer.removeListener('installer:progress', handler);
  },
  finish: (payload) => ipcRenderer.send('installer:finish', payload)
});

// The sandboxed preload can run before <html> exists. Mark the document as
// soon as the root node is available so Electron-only layout and drag regions
// are active before the first paint.
function markElectronDocument() {
  document.documentElement?.classList.add('is-electron');
}

if (document.documentElement) {
  markElectronDocument();
} else {
  document.addEventListener('DOMContentLoaded', markElectronDocument, {once: true});
}
