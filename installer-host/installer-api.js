/* WebView2 shim: exposes the same window.installerAPI contract used by the
   Electron installer.  The native host owns all privileged operations. */
(function () {
  'use strict';
  if (!window.chrome || !window.chrome.webview) {
    return;
  }

  function markElectron() {
    if (document.documentElement) {
      document.documentElement.classList.add('is-electron');
    } else {
      document.addEventListener('DOMContentLoaded', markElectron, {once: true});
    }
  }
  markElectron();

  // WebView2 does not move a frameless WinForms window from CSS app-region
  // alone, so forward title-bar drags to the native host.
  document.addEventListener('mousedown', function (event) {
    if (event.button !== 0) {
      return;
    }
    var topbar = event.target && event.target.closest ? event.target.closest('.topbar') : null;
    if (!topbar) {
      return;
    }
    if (event.target.closest('button, .tabs, input, select, a')) {
      return;
    }
    window.chrome.webview.postMessage({type: 'drag-window'});
  }, true);

  var seq = 0;
  var pending = Object.create(null);
  var progressHandler = null;

  window.chrome.webview.addEventListener('message', function (event) {
    var message = event.data;
    if (!message || typeof message !== 'object') {
      return;
    }
    if (message.type === 'progress') {
      if (progressHandler) {
        progressHandler(message.payload || {});
      }
      return;
    }
    if (message.id && pending[message.id]) {
      var entry = pending[message.id];
      delete pending[message.id];
      if (message.error) {
        entry.reject(new Error(message.error));
      } else {
        entry.resolve(message.result);
      }
    }
  });

  function request(type, payload) {
    return new Promise(function (resolve, reject) {
      var id = 'r' + (++seq);
      pending[id] = {resolve: resolve, reject: reject};
      window.chrome.webview.postMessage({id: id, type: type, payload: payload || {}});
    });
  }

  function send(type, payload) {
    window.chrome.webview.postMessage({type: type, payload: payload || {}});
  }

  window.installerAPI = {
    minimize: function () { send('minimize'); },
    restore: function () { send('restore'); },
    close: function () { send('close'); },
    getWindowState: function () { return request('windowState'); },
    openFolder: function (targetPath) { return request('openFolder', {path: targetPath}); },
    ensureDirectory: function (targetPath) { return request('ensureDirectory', {path: targetPath}); },
    getEnvironment: function () { return request('environment'); },
    chooseDirectory: function (currentPath) { return request('chooseDirectory', {path: currentPath}); },
    install: function (options) { return request('install', options); },
    onProgress: function (callback) {
      progressHandler = typeof callback === 'function' ? callback : null;
      return function () { progressHandler = null; };
    },
    finish: function (payload) { send('finish', payload); }
  };
})();
