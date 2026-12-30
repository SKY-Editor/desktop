const {contextBridge, ipcRenderer} = require('electron');

contextBridge.exposeInMainWorld('EditorPreload', {
  isInitiallyFullscreen: () => ipcRenderer.sendSync('is-initially-fullscreen'),
  getInitialFile: () => ipcRenderer.invoke('get-initial-file'),
  getFile: (id) => ipcRenderer.invoke('get-file', id),
  openedFile: (id) => ipcRenderer.invoke('opened-file', id),
  closedFile: () => ipcRenderer.invoke('closed-file'),
  dropPermissions: () => ipcRenderer.invoke('drop-permissions'),
  showSaveFilePicker: (suggestedName) => ipcRenderer.invoke('show-save-file-picker', suggestedName),
  showOpenFilePicker: () => ipcRenderer.invoke('show-open-file-picker'),
  setLocale: (locale) => ipcRenderer.sendSync('set-locale', locale),
  setChanged: (changed) => ipcRenderer.invoke('set-changed', changed),
  openNewWindow: () => ipcRenderer.invoke('open-new-window'),
  openAddonSettings: (search) => ipcRenderer.invoke('open-addon-settings', search),
  openPackager: () => ipcRenderer.invoke('open-packager'),
  openDesktopSettings: () => ipcRenderer.invoke('open-desktop-settings'),
  openPrivacy: () => ipcRenderer.invoke('open-privacy'),
  openAbout: () => ipcRenderer.invoke('open-about'),
  getPreferredMediaDevices: () => ipcRenderer.invoke('get-preferred-media-devices'),
  getAdvancedCustomizations: () => ipcRenderer.invoke('get-advanced-customizations'),
  getDesktopSettings: () => ipcRenderer.sendSync('get-desktop-settings'),
  setDesktopSetting: (key, value) => ipcRenderer.invoke('set-desktop-setting', key, value),
  enumerateMediaDevices: () => ipcRenderer.invoke('enumerate-media-devices'),
  openUserData: () => ipcRenderer.invoke('open-user-data'),
  openCrashDumps: () => ipcRenderer.invoke('open-crash-dumps'),
  setExportForPackager: (callback) => {
    exportForPackager = callback;
  },
  setIsFullScreen: (isFullScreen) => ipcRenderer.invoke('set-is-full-screen', isFullScreen)
});

let exportForPackager = () => Promise.reject(new Error('exportForPackager missing'));

ipcRenderer.on('export-project-to-port', (e) => {
  const port = e.ports[0];
  exportForPackager()
    .then(({data, name}) => {
      port.postMessage({ data, name });
    })
    .catch((error) => {
      console.error(error);
      port.postMessage({ error: true });
    });
});

window.addEventListener('message', (e) => {
  if (e.source === window) {
    const data = e.data;
    if (data && typeof data.ipcStartWriteStream === 'string') {
      ipcRenderer.postMessage('start-write-stream', data.ipcStartWriteStream, e.ports);
    }
  }
});

ipcRenderer.on('enumerate-media-devices', (e) => {
  navigator.mediaDevices.enumerateDevices()
    .then((devices) => {
      e.sender.send('enumerated-media-devices', {
        devices: devices.map((device) => ({
          deviceId: device.deviceId,
          kind: device.kind,
          label: device.label
        }))
      });
    })
    .catch((error) => {
      console.error(error);
      e.sender.send('enumerated-media-devices', {
        error: `${error}`
      });
    });
});

contextBridge.exposeInMainWorld('PromptsPreload', {
  alert: (message) => ipcRenderer.sendSync('alert', message),
  confirm: (message) => ipcRenderer.sendSync('confirm', message),
});

// 无边框窗口的窗口控制（最小化 / 最大化 / 关闭）。
contextBridge.exposeInMainWorld('SkyWindowControls', {
  minimize: () => ipcRenderer.send('sky-window:minimize'),
  toggleMaximize: () => ipcRenderer.send('sky-window:toggle-maximize'),
  close: () => ipcRenderer.send('sky-window:close'),
  isMaximized: () => ipcRenderer.invoke('sky-window:is-maximized'),
  isFullscreen: () => ipcRenderer.invoke('sky-window:is-fullscreen'),
  onMaximizedChange: (callback) => {
    ipcRenderer.on('sky-window:maximized', (event, value) => callback(value));
  },
  onFullscreenChange: (callback) => {
    ipcRenderer.on('sky-window:fullscreen', (event, value) => callback(value));
  }
});

// SKYEditor Agent v3（R5）：桌面宿主桥。
// 统一走 'sky-agent:invoke' 通道 + 主进程 'sky-agent:event' 广播；渲染进程不直接碰 Node / Electron。
contextBridge.exposeInMainWorld('skyAgentHost', {
  isDesktop: true,
  version: 1,
  invoke: (channel, payload) => ipcRenderer.invoke('sky-agent:invoke', channel, payload),
  on: (callback) => {
    const listener = (event, message) => {
      try {
        callback(message);
      } catch (error) {
        console.error('[sky-agent-host] event handler error', error);
      }
    };
    ipcRenderer.on('sky-agent:event', listener);
    return () => ipcRenderer.removeListener('sky-agent:event', listener);
  },
  secrets: {
    get: (ref) => ipcRenderer.invoke('sky-agent:invoke', 'host:secret:get', {ref}),
    set: (ref, value) => ipcRenderer.invoke('sky-agent:invoke', 'host:secret:set', {ref, value}),
    delete: (ref) => ipcRenderer.invoke('sky-agent:invoke', 'host:secret:delete', {ref})
  },
  windows: {
    list: () => ipcRenderer.invoke('sky-agent:invoke', 'window:list', {}),
    open: (options) => ipcRenderer.invoke('sky-agent:invoke', 'window:open', options || {}),
    focus: (id) => ipcRenderer.invoke('sky-agent:invoke', 'window:focus', {id}),
    close: (id) => ipcRenderer.invoke('sky-agent:invoke', 'window:close', {id})
  }
});

// In some Linux environments, people may try to drag & drop files that we don't have access to.
// Remove when https://github.com/electron/electron/issues/30650 is fixed.
if (navigator.userAgent.includes('Linux')) {
  document.addEventListener('drop', (e) => {
    if (e.isTrusted) {
      for (const file of e.dataTransfer.files) {
        // Using webUtils is safe as we don't have a legacy build for Linux
        const {webUtils} = require('electron');
        const path = webUtils.getPathForFile(file);
        ipcRenderer.invoke('check-drag-and-drop-path', path);
      }
    }
  }, {
    capture: true
  });
}
