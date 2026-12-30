// SKYEditor Agent v3（R5）：Electron 主进程侧的桌面宿主桥。
//
// 渲染进程通过 preload 暴露的 window.skyAgentHost 调用：
//   sky-agent:invoke → 本文件 dispatch（窗口列表 / 开关 / 聚焦、safeStorage 密钥、跨窗口广播）
// 主进程把 session:broadcast 的消息转发到其它编辑器窗口的 sky-agent:event 通道。
//
// 只处理白名单通道；未知通道返回 E_NOT_SUPPORTED，不执行任意代码。

const fs = require('fs');
const path = require('path');
const {app, safeStorage} = require('electron');
const AbstractWindow = require('./windows/abstract');
const {createPluginManager, toErrorPayload} = require('./plugin-manager');

const SECRETS_FILE = 'sky-agent-secrets.json';

/** @type {ReturnType<typeof createPluginManager>|null} */
let pluginManager = null;
const getPluginManager = () => {
  if (!pluginManager) {
    pluginManager = createPluginManager({
      dataDir: path.join(app.getPath('userData'), 'sky-agent-plugins')
    });
  }
  return pluginManager;
};

/** @type {Map<string, string>} */
const memorySecrets = new Map();
/** @type {{version: number, encrypted: boolean, entries: Record<string, {data: string}>}|null} */
let secretsCache = null;

const encryptionAvailable = () => {
  try {
    return Boolean(safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable());
  } catch (error) {
    return false;
  }
};

const secretsPath = () => path.join(app.getPath('userData'), SECRETS_FILE);

const readSecretsFile = () => {
  if (secretsCache) return secretsCache;
  try {
    const raw = fs.readFileSync(secretsPath(), 'utf8');
    const parsed = JSON.parse(raw);
    secretsCache = parsed && typeof parsed === 'object' && parsed.entries && typeof parsed.entries === 'object'
      ? {version: 1, encrypted: Boolean(parsed.encrypted), entries: parsed.entries}
      : {version: 1, encrypted: false, entries: {}};
  } catch (error) {
    secretsCache = {version: 1, encrypted: false, entries: {}};
  }
  return secretsCache;
};

const writeSecretsFile = () => {
  if (!secretsCache) return false;
  try {
    const target = secretsPath();
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(secretsCache));
    fs.renameSync(tmp, target);
    return true;
  } catch (error) {
    return false;
  }
};

const secretSet = (ref, value) => {
  if (!ref || typeof ref !== 'string') return false;
  const text = String(value === undefined || value === null ? '' : value);
  memorySecrets.set(ref, text);
  if (!encryptionAvailable()) return true;
  const file = readSecretsFile();
  try {
    file.entries[ref] = {data: safeStorage.encryptString(text).toString('base64')};
    file.encrypted = true;
  } catch (error) {
    return true;
  }
  writeSecretsFile();
  return true;
};

const secretGet = ref => {
  if (!ref || typeof ref !== 'string') return null;
  if (memorySecrets.has(ref)) return memorySecrets.get(ref);
  if (!encryptionAvailable()) return null;
  const file = readSecretsFile();
  const entry = file.entries[ref];
  if (!entry || !entry.data) return null;
  try {
    const value = safeStorage.decryptString(Buffer.from(entry.data, 'base64'));
    memorySecrets.set(ref, value);
    return value;
  } catch (error) {
    return null;
  }
};

const secretDelete = ref => {
  if (!ref || typeof ref !== 'string') return false;
  memorySecrets.delete(ref);
  const file = readSecretsFile();
  if (file.entries[ref]) {
    delete file.entries[ref];
    writeSecretsFile();
  }
  return true;
};

const getEditorWindowClass = () => require('./windows/editor');

const getEditorWindows = () => {
  try {
    return AbstractWindow.getWindowsByClass(getEditorWindowClass());
  } catch (error) {
    return [];
  }
};

const describeWindow = win => {
  const webContentsId = win && win.window && !win.window.isDestroyed() ? win.window.webContents.id : null;
  return {
    id: webContentsId,
    title: win && win.window && !win.window.isDestroyed() ? win.window.getTitle() : '',
    projectTitle: win ? (win.projectTitle || '') : '',
    focused: win && win.window && !win.window.isDestroyed() ? win.window.isFocused() : false
  };
};

const findWindowById = id => getEditorWindows().find(win => (
  win && win.window && !win.window.isDestroyed() && win.window.webContents.id === Number(id)
)) || null;

/**
 * 处理渲染进程发起的一次 sky-agent:invoke
 * @param {object} senderWindow EditorWindow 实例
 * @param {string} channel
 * @param {object} payload
 */
const dispatch = async (senderWindow, channel, payload = {}) => {
  switch (channel) {
    case 'host:info':
      return {
        desktop: true,
        platform: process.platform,
        version: app.getVersion(),
        encryption: encryptionAvailable()
      };
    case 'window:list':
      return getEditorWindows().map(describeWindow).filter(item => item.id !== null);
    case 'window:open': {
      const EditorWindow = getEditorWindowClass();
      const created = new EditorWindow(null, false);
      return {id: created.window.webContents.id};
    }
    case 'window:focus': {
      const target = findWindowById(payload && payload.id);
      if (!target) return {ok: false, reason: 'not_found'};
      target.window.show();
      target.window.focus();
      return {ok: true};
    }
    case 'window:close': {
      const target = findWindowById(payload && payload.id);
      if (!target) return {ok: false, reason: 'not_found'};
      target.window.close();
      return {ok: true};
    }
    case 'host:secret:get':
      return secretGet(payload && payload.ref);
    case 'host:secret:set':
      return secretSet(payload && payload.ref, payload && payload.value);
    case 'host:secret:delete':
      return secretDelete(payload && payload.ref);
    case 'plugin:list': {
      try {
        const manager = getPluginManager();
        await manager.ready();
        return {ok: true, plugins: manager.list(), desktop: true};
      } catch (error) {
        return {ok: false, error: toErrorPayload(error, 'E_PLUGIN_LIST_FAILED')};
      }
    }
    case 'plugin:install': {
      try {
        return await getPluginManager().install({
          input: payload && payload.input,
          registry: payload && payload.registry
        });
      } catch (error) {
        return {ok: false, error: toErrorPayload(error, 'E_PLUGIN_INSTALL_FAILED')};
      }
    }
    case 'plugin:set-enabled': {
      try {
        return await getPluginManager().setEnabled(payload && payload.name, !!(payload && payload.enabled));
      } catch (error) {
        return {ok: false, error: toErrorPayload(error, 'E_PLUGIN_TOGGLE_FAILED')};
      }
    }
    case 'plugin:remove': {
      try {
        return await getPluginManager().remove(payload && payload.name);
      } catch (error) {
        return {ok: false, error: toErrorPayload(error, 'E_PLUGIN_REMOVE_FAILED')};
      }
    }
    case 'plugin:invoke': {
      try {
        return await getPluginManager().invokeTool(payload || {});
      } catch (error) {
        return {ok: false, error: toErrorPayload(error, 'E_PLUGIN_INVOKE_FAILED')};
      }
    }
    case 'session:broadcast': {
      // 跨窗口广播：转发给其它编辑器窗口（不回发给自己）
      let delivered = 0;
      getEditorWindows().forEach(win => {
        if (!win || win === senderWindow || !win.window || win.window.isDestroyed()) return;
        win.window.webContents.send('sky-agent:event', payload);
        delivered += 1;
      });
      return {delivered};
    }
    default:
      return {
        ok: false,
        error: {code: 'E_NOT_SUPPORTED', message: `未知的 Agent 宿主通道：${String(channel)}`}
      };
  }
};

/**
 * 在当前编辑器窗口注册 Agent 宿主 IPC（每个窗口只注册一次）
 * @param {object} editorWindow EditorWindow 实例
 */
const attach = editorWindow => {
  if (!editorWindow || editorWindow.__skyAgentHostAttached) return;
  editorWindow.__skyAgentHostAttached = true;
  editorWindow.ipc.handle('sky-agent:invoke', (event, channel, payload) => dispatch(editorWindow, channel, payload));
};

/** 测试 / 诊断用：重置内存里的密钥缓存（不影响磁盘文件） */
const resetSecretsCache = () => {
  secretsCache = null;
  memorySecrets.clear();
};

module.exports = {
  attach,
  dispatch,
  secretGet,
  secretSet,
  secretDelete,
  resetSecretsCache
};