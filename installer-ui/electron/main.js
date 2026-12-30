const {app, BrowserWindow, ipcMain, dialog, shell} = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const {spawn, execFile} = require('child_process');

const WINDOW_WIDTH = 780;
const WINDOW_HEIGHT = 520;
const CORE_INSTALLER_NAME = 'SKYEditor-Setup-core.exe';
const PRODUCT_NAME = 'SKYEditor';
const EXE_NAME = 'SKYEditor.exe';
const SYSTEM32_DIR = 'C:\\Windows\\System32';
const REG_EXE = path.join(SYSTEM32_DIR, 'reg.exe');
const TASKLIST_EXE = path.join(SYSTEM32_DIR, 'tasklist.exe');
const TASKKILL_EXE = path.join(SYSTEM32_DIR, 'taskkill.exe');

let installerWindow = null;
let installJob = null;
let lastInstall = null;

app.setName('SKYEditor Installer');
app.setAppUserModelId('org.skyeditor.installer');

// The installer must not scatter profile data across the system drive.
// Prefer a data folder next to the setup executable; fall back to temp.
function configureDataPaths() {
  const base = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath);
  const candidates = [];
  if (process.env.SKYEDITOR_INSTALLER_USER_DATA) {
    candidates.push(process.env.SKYEDITOR_INSTALLER_USER_DATA);
  }
  candidates.push(path.join(base, 'SKYEditor-Installer-Data'));
  candidates.push(path.join(os.tmpdir(), 'skyeditor-installer-data'));
  for (const candidate of candidates) {
    try {
      fs.mkdirSync(candidate, {recursive: true});
      app.setPath('userData', candidate);
      app.setPath('sessionData', candidate);
      return candidate;
    } catch (error) {
      // try the next candidate
    }
  }
  return null;
}

function resolvePayloadDir() {
  const candidates = [
    path.join(process.resourcesPath, 'installer'),
    path.join(__dirname, '..', 'payload')
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, CORE_INSTALLER_NAME))) {
      return candidate;
    }
  }
  return candidates[candidates.length - 1];
}

function readManifest() {
  const file = path.join(resolvePayloadDir(), 'manifest.json');
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch (error) {
    return {version: '1.0.0', displayVersion: 'Distant 1.0.0 内测版', expectedBytes: 0};
  }
}

function getSystemLanguages() {
  const preferred = typeof app.getPreferredSystemLanguages === 'function'
    ? app.getPreferredSystemLanguages()
    : [];
  const languages = preferred.length ? preferred : [app.getLocale()];
  return languages.filter((language) => typeof language === 'string' && language.trim());
}

function environmentInfo() {
  const hasEDrive = fs.existsSync('E:\\');
  const localAppData = process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local');
  const manifest = readManifest();
  return {
    version: manifest.version || '1.0.0',
    displayVersion: manifest.displayVersion || 'Distant 1.0.0 内测版',
    expectedBytes: manifest.expectedBytes || 0,
    perUserPath: hasEDrive ? 'E:\\SKYEditor' : path.join(localAppData, 'Programs', PRODUCT_NAME),
    allUsersPath: path.join(process.env.ProgramFiles || 'C:\\Program Files', PRODUCT_NAME)
  };
}

function createWindow() {
  const systemLanguages = getSystemLanguages();

  installerWindow = new BrowserWindow({
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT,
    useContentSize: true,
    frame: false,
    thickFrame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    minimizable: true,
    closable: true,
    show: false,
    backgroundColor: '#00000000',
    title: 'SKYEditor 安装程序',
    roundedCorners: true,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      devTools: true
    }
  });

  const manifest = readManifest();
  installerWindow.loadFile(path.join(__dirname, '..', 'index.html'), {
    query: {
      systemLocale: systemLanguages[0] || '',
      systemLanguages: systemLanguages.join(','),
      displayVersion: manifest.displayVersion || 'Distant 1.0.0 内测版',
      version: manifest.version || '1.0.0'
    }
  });
  installerWindow.once('ready-to-show', () => {
    installerWindow.show();
    installerWindow.setContentSize(WINDOW_WIDTH, WINDOW_HEIGHT);
    installerWindow.focus();
  });
  installerWindow.on('close', () => {
    if (installJob && installJob.child && installJob.child.exitCode === null) {
      try {
        installJob.child.kill();
      } catch (error) {
        // ignore
      }
    }
  });
  installerWindow.on('closed', () => {
    installerWindow = null;
  });
}

const send = (channel, payload) => {
  if (installerWindow && !installerWindow.isDestroyed()) {
    installerWindow.webContents.send(channel, payload);
  }
};

ipcMain.on('installer:minimize', () => {
  if (installerWindow && !installerWindow.isDestroyed()) {
    installerWindow.minimize();
  }
});

ipcMain.on('installer:restore', () => {
  if (installerWindow && !installerWindow.isDestroyed()) {
    installerWindow.restore();
    installerWindow.focus();
  }
});

ipcMain.on('installer:close', () => {
  if (installerWindow && !installerWindow.isDestroyed()) {
    installerWindow.close();
  }
});

ipcMain.handle('installer:window-state', () => {
  if (!installerWindow || installerWindow.isDestroyed()) {
    return {available: false};
  }
  return {
    available: true,
    isMinimized: installerWindow.isMinimized(),
    isVisible: installerWindow.isVisible(),
    isFocused: installerWindow.isFocused(),
    bounds: installerWindow.getBounds()
  };
});

ipcMain.handle('installer:environment', () => environmentInfo());

ipcMain.handle('installer:choose-directory', async (event, currentPath) => {
  const result = await dialog.showOpenDialog(installerWindow, {
    title: '选择 SKYEditor 安装目录',
    properties: ['openDirectory', 'createDirectory'],
    defaultPath: typeof currentPath === 'string' && currentPath ? currentPath : environmentInfo().perUserPath
  });
  if (result.canceled || !result.filePaths.length) {
    return {ok: false, canceled: true};
  }
  return {ok: true, path: result.filePaths[0]};
});

ipcMain.handle('installer:open-folder', async (event, targetPath) => {
  if (typeof targetPath !== 'string' || !targetPath.trim()) {
    return {ok: false, error: '安装目录为空'};
  }
  if (!fs.existsSync(targetPath)) {
    return {ok: false, error: '安装目录不存在'};
  }
  const error = await shell.openPath(targetPath);
  return error ? {ok: false, error} : {ok: true};
});

ipcMain.handle('installer:ensure-directory', async (event, targetPath) => {
  if (typeof targetPath !== 'string' || !targetPath.trim()) {
    return {ok: false, error: '安装目录为空'};
  }
  const requestedPath = targetPath.trim();
  if (!path.isAbsolute(requestedPath)) {
    return {ok: false, error: '安装目录必须是绝对路径'};
  }
  const normalizedPath = path.normalize(requestedPath);
  try {
    const existed = fs.existsSync(normalizedPath);
    fs.mkdirSync(normalizedPath, {recursive: true});
    return {ok: true, created: !existed, simulated: false, path: normalizedPath};
  } catch (error) {
    return {ok: false, error: error.message};
  }
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function directorySize(dir) {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = await fsp.readdir(current, {withFileTypes: true});
    } catch (error) {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        try {
          const stat = await fsp.stat(full);
          total += stat.size;
        } catch (error) {
          // file vanished mid-scan
        }
      }
    }
  }
  return total;
}

function runCoreInstaller(targetDir, perUser) {
  const payloadDir = resolvePayloadDir();
  const corePath = path.join(payloadDir, CORE_INSTALLER_NAME);
  const tempDir = path.join(path.dirname(payloadDir), 'nsis-temp');
  try {
    fs.mkdirSync(tempDir, {recursive: true});
  } catch (error) {
    // ignore - fall back to inherited temp
  }
  const args = ['/S', perUser ? '/CURRENTUSER' : '/ALLUSERS', `/D=${targetDir}`];
  return spawn(corePath, args, {
    windowsHide: true,
    // NSIS requires the /D= path to stay unquoted and to be the final argument
    windowsVerbatimArguments: true,
    env: Object.assign({}, process.env, {TMP: tempDir, TEMP: tempDir})
  });
}

async function trackProgress(job) {
  const expected = Math.max(1, job.expectedBytes);
  while (!job.finished) {
    if (Date.now() - job.startedAt > 8 * 60 * 1000) {
      job.timeout = true;
      try {
        job.child.kill();
      } catch (error) {
        // ignore
      }
      break;
    }
    const size = await directorySize(job.targetDir);
    if (job.finished) {
      break;
    }
    const ratio = Math.min(1, size / expected);
    const percent = 3 + ratio * 82;
    send('installer:progress', {
      percent,
      stage: 'extract',
      bytes: size,
      expectedBytes: expected
    });
    await sleep(400);
  }
}

function execReg(args) {
  return new Promise((resolve) => {
    execFile(REG_EXE, args, {windowsHide: true}, (error, stdout) => {
      resolve({ok: !error, stdout: stdout || ''});
    });
  });
}

function execTool(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, {windowsHide: true}, (error, stdout) => {
      resolve({ok: !error, stdout: stdout || ''});
    });
  });
}

async function isEditorRunning() {
  const result = await execTool(TASKLIST_EXE, ['/FI', `IMAGENAME eq ${EXE_NAME}`, '/NH']);
  return result.stdout.includes(EXE_NAME);
}

// NSIS refuses to continue while the target app is running, so close it first:
// try a normal window close, then force after a grace period.
async function closeRunningEditor() {
  if (!(await isEditorRunning())) {
    return false;
  }
  await execTool(TASKKILL_EXE, ['/IM', EXE_NAME]);
  for (let attempt = 0; attempt < 12; attempt += 1) {
    await sleep(500);
    if (!(await isEditorRunning())) {
      return true;
    }
  }
  await execTool(TASKKILL_EXE, ['/IM', EXE_NAME, '/F']);
  await sleep(600);
  return true;
}

async function removeShortcuts() {
  const candidates = [
    path.join(app.getPath('desktop'), `${PRODUCT_NAME}.lnk`),
    path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', `${PRODUCT_NAME}.lnk`),
    path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', PRODUCT_NAME, `${PRODUCT_NAME}.lnk`)
  ];
  for (const file of candidates) {
    try {
      await fsp.rm(file, {force: true});
    } catch (error) {
      // ignore
    }
  }
}

// Remove only the associations this install created. Extension keys are shared
// with other apps, so we never delete them wholesale.
async function removeAssociations(targetDir) {
  const entries = [
    {ext: 'sb3', name: 'Scratch 3 Project'},
    {ext: 'sb2', name: 'Scratch 2 Project'},
    {ext: 'sb', name: 'Scratch 1 Project'}
  ];
  const exeName = EXE_NAME.toLowerCase();

  for (const entry of entries) {
    const progIdKey = `HKCU\\Software\\Classes\\${entry.name}`;
    const commandKey = `${progIdKey}\\shell\\open\\command`;
    const command = await execReg(['query', commandKey, '/ve']);
    // reg.exe output is decoded as UTF-8 while it writes OEM text, so non-ASCII
    // paths come back mangled; the executable name alone is enough to identify
    // the association as ours.
    if (!command.ok || !command.stdout.toLowerCase().includes(exeName)) {
      continue;
    }

    const extensionKey = `HKCU\\Software\\Classes\\.${entry.ext}`;
    const extensionValue = await execReg(['query', extensionKey, '/ve']);
    const match = extensionValue.stdout.match(/REG_SZ\s+(\S.*)$/m);
    if (match && match[1].trim() === entry.name) {
      await execReg(['delete', extensionKey, '/ve', '/f']);
    }
    await execReg(['delete', `${extensionKey}\\OpenWithProgids`, '/v', entry.name, '/f']);
    await execReg([
      'delete',
      `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.${entry.ext}\\OpenWithProgids`,
      '/v',
      entry.name,
      '/f'
    ]);
    await execReg(['delete', progIdKey, '/f']);
  }
}

async function writeEditorLocale(locale) {
  if (!locale || locale === 'system') {
    return false;
  }
  const configDir = path.join(app.getPath('appData'), PRODUCT_NAME);
  const configFile = path.join(configDir, 'tw_config.json');
  try {
    await fsp.mkdir(configDir, {recursive: true});
    let parsed = {};
    try {
      parsed = JSON.parse(await fsp.readFile(configFile, 'utf-8')) || {};
    } catch (error) {
      parsed = {};
    }
    const data = (parsed && typeof parsed.v2 === 'object' && parsed.v2) ? parsed.v2 : {};
    data.locale = locale;
    parsed = {v2: data};
    await fsp.writeFile(configFile, JSON.stringify(parsed, null, 2), 'utf-8');
    return true;
  } catch (error) {
    return false;
  }
}

ipcMain.handle('installer:install', async (event, options) => {
  if (installJob) {
    return {ok: false, error: '安装正在进行中'};
  }
  const payload = options || {};
  const targetPath = typeof payload.targetPath === 'string' ? payload.targetPath.trim() : '';
  if (!targetPath || !path.isAbsolute(targetPath)) {
    return {ok: false, error: '安装目录无效'};
  }

  const targetDir = path.normalize(targetPath);
  const manifest = readManifest();

  try {
    fs.mkdirSync(targetDir, {recursive: true});
  } catch (error) {
    return {ok: false, error: '无法创建安装目录：' + error.message};
  }

  const job = {
    targetDir,
    expectedBytes: manifest.expectedBytes || 0,
    finished: false,
    timeout: false,
    startedAt: Date.now(),
    child: null
  };
  installJob = job;

  send('installer:progress', {percent: 1, stage: 'prepare'});

  try {
    await closeRunningEditor();
  } catch (error) {
    // closing the app is best effort
  }
  send('installer:progress', {percent: 2, stage: 'prepare'});

  try {
    job.child = runCoreInstaller(targetDir, payload.perUser !== false);
  } catch (error) {
    installJob = null;
    return {ok: false, error: '无法启动安装核心：' + error.message};
  }

  const tracker = trackProgress(job);
  const exitCode = await new Promise((resolve) => {
    job.child.once('error', () => resolve(-1));
    job.child.once('exit', (code) => resolve(code === null ? -1 : code));
  });
  job.finished = true;
  await tracker;

  if (exitCode !== 0) {
    installJob = null;
    if (job.timeout) {
      return {ok: false, error: '安装超时，请关闭正在运行的 SKYEditor 后重试'};
    }
    return {ok: false, error: `安装核心返回代码 ${exitCode}`};
  }

  try {
    await fsp.rm(path.join(path.dirname(resolvePayloadDir()), 'nsis-temp'), {recursive: true, force: true});
  } catch (error) {
    // temp cleanup is best effort
  }

  send('installer:progress', {percent: 86, stage: 'shortcut'});
  if (payload.desktopShortcut === false || payload.startMenu === false) {
    await removeShortcuts();
  }

  send('installer:progress', {percent: 92, stage: 'assoc'});
  if (payload.associations === false) {
    await removeAssociations(targetDir);
  }

  send('installer:progress', {percent: 96, stage: 'uninstall'});
  await writeEditorLocale(payload.editorLanguage);

  send('installer:progress', {percent: 100, stage: 'done'});
  installJob = null;

  const exePath = path.join(targetDir, EXE_NAME);
  const exists = fs.existsSync(exePath);
  lastInstall = {
    targetDir,
    exePath,
    exists,
    version: manifest.displayVersion || 'Distant 1.0.0 内测版'
  };
  return {ok: true, targetDir, exePath, exists, version: lastInstall.version};
});

ipcMain.on('installer:finish', (event, payload) => {
  const options = payload || {};
  const target = lastInstall;
  if (target && target.exists && options.launch !== false) {
    try {
      const child = spawn(target.exePath, [], {
        detached: true,
        stdio: 'ignore',
        cwd: target.targetDir
      });
      child.unref();
    } catch (error) {
      // launching is best effort
    }
  }
  if (installerWindow && !installerWindow.isDestroyed()) {
    installerWindow.close();
  }
});

app.whenReady().then(() => {
  configureDataPaths();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  app.quit();
});
