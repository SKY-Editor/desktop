// SKYEditor Agent v3（R46）：第三方插件宿主 / DSH Cordis 兼容层。
//
// 运行在 Electron 主进程，负责：
//   - 安装：npm 包（镜像源 / 自定义 registry）、GitHub 仓库（git clone）、本地目录（复制）
//   - 校验：读取 package.json / cordis.patch.yml，解析入口并动态 import
//   - 兼容：提供最小 Cordis 风格 ctx（tools / skills / on / inject / effect / logger），
//           支持 ctx.tools.register(defineTool(...))、tools/pre-execute 拒绝钩子、技能注册
//   - 持久化：<dataDir>/installed.json + <dataDir>/plugins/<dirName>
//   - 调用：启用中的插件工具通过 invokeTool 执行，禁用的插件不加载也不会暴露工具
//
// 说明：第三方插件以当前用户权限运行，没有沙箱；本模块只负责生命周期与协议适配，
// 不模拟 DSH 的 webServer / connection / sessions / agents 等完整服务。

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const {pathToFileURL} = require('url');
const {execFile} = require('child_process');

const DEFAULT_REGISTRY = 'https://registry.npmmirror.com';
const NPM_NAME_RE = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i;
const NPM_VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const GH_PART_RE = /^[A-Za-z0-9_.-]+$/;
const LOCAL_PATH_RE = /^(?:[A-Za-z]:[\\/]|\\\\|\.{1,2}[\\/]|\/|~[\\/])/;
const MAX_DOWNLOAD_BYTES = 60 * 1024 * 1024;
const MAX_TOOL_TIMEOUT_MS = 120000;
const SUPPORTED_INJECT = new Set(['tools', 'skills', 'logger', 'config', 'commands', 'slots']);

let loadSequence = 0;

const pluginError = (code, message, details) => {
  const error = new Error(message);
  error.code = code;
  if (details !== undefined) error.details = details;
  return error;
};

const toErrorPayload = (error, fallbackCode = 'E_PLUGIN_FAILED') => ({
  code: (error && error.code) || fallbackCode,
  message: error && error.message ? error.message : String(error),
  ...(error && error.details !== undefined ? {details: error.details} : {})
});

const safeJsonValue = (value, depth = 0) => {
  if (value === undefined) return null;
  if (value === null) return null;
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'function' || typeof value === 'symbol') return undefined;
  if (depth > 8) return '[MaxDepth]';
  if (Array.isArray(value)) {
    return value.slice(0, 500).map(item => safeJsonValue(item, depth + 1)).filter(item => item !== undefined);
  }
  if (typeof value === 'object') {
    const out = {};
    let count = 0;
    for (const key of Object.keys(value)) {
      if (count >= 200) break;
      const item = safeJsonValue(value[key], depth + 1);
      if (item === undefined) continue;
      out[key] = item;
      count += 1;
    }
    return out;
  }
  return String(value);
};

/* ── 安装输入解析 ─────────────────────────────────────────── */

const splitNpmSpec = raw => {
  let name = raw;
  let version = '';
  if (raw.startsWith('@')) {
    const slash = raw.indexOf('/');
    if (slash < 0) return null;
    const at = raw.indexOf('@', slash);
    if (at > 0) {
      name = raw.slice(0, at);
      version = raw.slice(at + 1);
      if (!version) return null;
    }
  } else {
    const at = raw.indexOf('@');
    if (at > 0) {
      name = raw.slice(0, at);
      version = raw.slice(at + 1);
      if (!version) return null;
    }
  }
  if (!NPM_NAME_RE.test(name)) return null;
  if (version && !NPM_VERSION_RE.test(version)) return null;
  return {name, version};
};

const normalizeRegistry = value => {
  const raw = String(value || '').trim() || DEFAULT_REGISTRY;
  if (!/^https?:\/\/\S+$/i.test(raw)) {
    throw pluginError('E_PLUGIN_INPUT_INVALID', '安装源地址必须以 http:// 或 https:// 开头');
  }
  return raw.replace(/\/+$/, '');
};

/**
 * 解析安装输入：npm 包名（可带 @version/tag）、GitHub 仓库（URL / SSH / github: / owner/repo）、本地目录
 */
const parsePluginSource = (rawInput, registry) => {
  const text = String(rawInput === null || rawInput === undefined ? '' : rawInput).trim();
  if (!text) throw pluginError('E_PLUGIN_INPUT_INVALID', '请输入 npm 包名、GitHub 仓库地址或本地目录路径');
  if (text.length > 500) throw pluginError('E_PLUGIN_INPUT_INVALID', '插件来源过长，请控制在 500 个字符以内');

  if (LOCAL_PATH_RE.test(text)) {
    let target = text;
    if (target.startsWith('~/') || target.startsWith('~\\')) {
      target = path.join(os.homedir(), target.slice(2));
    }
    return {kind: 'local', source: text, path: path.resolve(target)};
  }

  const parseGithub = value => {
    let rest = value;
    let ref = '';
    const hash = rest.indexOf('#');
    if (hash >= 0) {
      ref = rest.slice(hash + 1).trim();
      rest = rest.slice(0, hash);
    }
    if (ref && (!/^[A-Za-z0-9._/-]+$/.test(ref) || ref.startsWith('-') || ref.includes('..'))) {
      throw pluginError('E_PLUGIN_INPUT_INVALID', 'GitHub 分支或标签名称不合法');
    }
    let owner = '';
    let repo = '';
    let match = rest.match(/^https?:\/\/(?:www\.)?github\.com\/([^/]+)\/([^/?#]+?)(?:\/)?$/i);
    if (!match) match = rest.match(/^git@github\.com:([^/]+)\/([^/?#]+?)(?:\.git)?$/i);
    if (!match) match = rest.match(/^github:([^/]+)\/([^/?#]+?)(?:\.git)?$/i);
    if (!match) match = rest.match(/^([^/@:\s]+)\/([^/@:\s]+?)(?:\.git)?$/);
    if (!match) return null;
    owner = match[1];
    repo = match[2].replace(/\.git$/i, '');
    if (!GH_PART_RE.test(owner) || !GH_PART_RE.test(repo) || owner.startsWith('-') || repo.startsWith('-')) return null;
    const cloneUrl = `https://github.com/${owner}/${repo}.git`;
    return {
      kind: 'github',
      source: text,
      owner,
      repo,
      ref,
      cloneUrl
    };
  };

  if (/^https?:\/\//i.test(text) && !/^https?:\/\/github\.com\//i.test(text)) {
    throw pluginError('E_PLUGIN_INPUT_INVALID', '目前 GitHub 仓库仅支持 github.com 地址');
  }
  const gh = parseGithub(text);
  if (gh) return {...gh, ...(registry ? {registry: normalizeRegistry(registry)} : {})};

  const npm = splitNpmSpec(text);
  if (npm) {
    return {
      kind: 'npm',
      source: text,
      packageName: npm.name,
      version: npm.version,
      registry: normalizeRegistry(registry)
    };
  }

  throw pluginError('E_PLUGIN_INPUT_INVALID', '请输入有效的 npm 包名、GitHub 仓库地址或本地目录路径');
};

/* ── 下载 / 解压 ─────────────────────────────────────────── */

const fetchBuffer = async (fetchImpl, url, {timeoutMs = 60000, maxBytes = MAX_DOWNLOAD_BYTES} = {}) => {
  let response;
  try {
    response = await fetchImpl(url, {
      headers: {'user-agent': 'SKYEditor-PluginManager/1.0', accept: '*/*'},
      signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(timeoutMs)
        : undefined
    });
  } catch (error) {
    throw pluginError('E_PLUGIN_DOWNLOAD_FAILED', `网络请求失败：${error && error.message ? error.message : String(error)}`, {url});
  }
  if (!response || !response.ok) {
    throw pluginError(
      'E_PLUGIN_DOWNLOAD_FAILED',
      `下载失败（HTTP ${response ? response.status : '无响应'}）：${url}`,
      {url, status: response ? response.status : 0}
    );
  }
  const declared = Number(response.headers && response.headers.get ? response.headers.get('content-length') : 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw pluginError('E_PLUGIN_TOO_LARGE', `插件包超过大小上限（${Math.round(maxBytes / 1024 / 1024)} MB）`, {size: declared});
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > maxBytes) {
    throw pluginError('E_PLUGIN_TOO_LARGE', `插件包超过大小上限（${Math.round(maxBytes / 1024 / 1024)} MB）`, {size: buffer.length});
  }
  return buffer;
};

const readTarString = (buffer, start, length) => {
  let end = start;
  const limit = Math.min(buffer.length, start + length);
  while (end < limit && buffer[end] !== 0) end += 1;
  return buffer.toString('utf8', start, end);
};

const parseTarNumber = (buffer, start, length) => {
  const text = buffer.toString('ascii', start, start + length).replace(/\0/g, '').trim();
  if (!text) return 0;
  const value = parseInt(text, 8);
  return Number.isFinite(value) && value >= 0 ? value : 0;
};

const safeJoin = (root, rel) => {
  const normalized = path.posix.normalize(String(rel || '').replace(/\\/g, '/'));
  if (!normalized || normalized === '.' || normalized === '..' || normalized.startsWith('../') || path.posix.isAbsolute(normalized)) {
    return null;
  }
  const target = path.resolve(root, ...normalized.split('/'));
  const base = path.resolve(root) + path.sep;
  return target.startsWith(base) ? target : null;
};

/**
 * 递归复制目录（纯 readdir/stat/copyFile 实现）。
 * 不使用 fs.cpSync：Node 22 在 Windows 上复制真实 DSH 插件包时出现过原生崩溃（0xC0000409）。
 * - 跳过 .git / .github；目录符号链接不跟随（避免链接环或复制插件目录外内容）
 * - 文件符号链接按其指向的文件内容复制
 */
const copyDirectoryTree = (source, dest, {skipNames = []} = {}) => {
  const skip = new Set(skipNames);
  const walk = (from, to) => {
    fs.mkdirSync(to, {recursive: true});
    const entries = fs.readdirSync(from, {withFileTypes: true});
    for (const entry of entries) {
      if (skip.has(entry.name)) continue;
      const srcPath = path.join(from, entry.name);
      const dstPath = path.join(to, entry.name);
      if (entry.isSymbolicLink()) {
        let targetStat;
        try {
          targetStat = fs.statSync(srcPath);
        } catch (error) {
          continue; // 悬空链接
        }
        if (targetStat.isFile()) fs.copyFileSync(srcPath, dstPath);
        continue;
      }
      if (entry.isDirectory()) {
        walk(srcPath, dstPath);
      } else if (entry.isFile()) {
        fs.copyFileSync(srcPath, dstPath);
      }
    }
  };
  walk(source, dest);
};

const parsePaxPath = data => {
  const text = data.toString('utf8');
  for (const record of text.split('\n')) {
    const space = record.indexOf(' ');
    if (space < 0) continue;
    const keyValue = record.slice(space + 1);
    const eq = keyValue.indexOf('=');
    if (eq < 0) continue;
    const key = keyValue.slice(0, eq);
    const value = keyValue.slice(eq + 1);
    if (key === 'path') return value;
  }
  return '';
};

/**
 * 解压 npm tarball（.tgz / tar），去掉首层 package/ 目录并拒绝越界路径。
 */
const extractTarGz = (buffer, destDir) => {
  let tar = buffer;
  if (buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b) {
    try {
      tar = zlib.gunzipSync(buffer);
    } catch (error) {
      throw pluginError('E_PLUGIN_EXTRACT_FAILED', `插件包解压失败：${error.message}`);
    }
  }
  fs.mkdirSync(destDir, {recursive: true});
  let offset = 0;
  let pendingLongName = '';
  let files = 0;
  let stripFirst = null;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0)) break;
    const name = readTarString(header, 0, 100);
    const prefix = readTarString(header, 345, 155);
    let fullName = pendingLongName || (prefix ? `${prefix}/${name}` : name);
    pendingLongName = '';
    const size = parseTarNumber(header, 124, 12);
    const typeFlag = String.fromCharCode(header[156] || 48);
    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    if (dataEnd > tar.length) throw pluginError('E_PLUGIN_EXTRACT_FAILED', '插件包数据损坏（tar 截断）');
    const data = tar.subarray(dataStart, dataEnd);

    if (typeFlag === 'L') {
      pendingLongName = data.toString('utf8').replace(/\0+$/, '');
    } else if (typeFlag === 'x') {
      const pax = parsePaxPath(data);
      if (pax) pendingLongName = pax;
    } else if (typeFlag === 'g') {
      // 全局 PAX 头，忽略
    } else {
      const rawParts = fullName.replace(/\\/g, '/').split('/').filter(Boolean);
      if (rawParts.some(part => part === '..')) {
        throw pluginError('E_PLUGIN_EXTRACT_FAILED', `插件包包含不安全路径：${fullName}`);
      }
      const parts = rawParts.filter(part => part !== '.');
      if (parts.length) {
        if (stripFirst === null) stripFirst = parts[0] === 'package' || parts.length > 1;
        const rel = stripFirst && parts.length > 1 ? parts.slice(1).join('/') : (stripFirst ? '' : parts.join('/'));
        if (rel) {
          const target = safeJoin(destDir, rel);
          if (!target) throw pluginError('E_PLUGIN_EXTRACT_FAILED', `插件包包含不安全路径：${fullName}`);
          if (typeFlag === '5') {
            fs.mkdirSync(target, {recursive: true});
          } else if (typeFlag === '0' || typeFlag === '\0') {
            fs.mkdirSync(path.dirname(target), {recursive: true});
            fs.writeFileSync(target, data);
            files += 1;
            if (files > 12000) throw pluginError('E_PLUGIN_TOO_LARGE', '插件包文件数量超过上限（12000）');
          }
        }
      }
    }
    offset = dataStart + Math.ceil(size / 512) * 512;
  }
  if (!files) throw pluginError('E_PLUGIN_EXTRACT_FAILED', '插件包为空或不是有效的 tar 包');
};

const runProcess = (file, args, {cwd, timeoutMs = 180000, env, execFn} = {}) => new Promise((resolve, reject) => {
  const exec = typeof execFn === 'function' ? execFn : execFile;
  exec(
    file,
    args,
    {
      cwd,
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
      shell: process.platform === 'win32' && /\.cmd$/i.test(file),
      env: {...process.env, ...env}
    },
    (error, stdout, stderr) => {
      if (error) {
        const detail = String(stderr || stdout || error.message || '').trim().slice(-800);
        reject(new Error(detail || error.message));
        return;
      }
      resolve({stdout: String(stdout || ''), stderr: String(stderr || '')});
    }
  );
});

/* ── 插件包信息 / YAML / 入口解析 ─────────────────────────── */

const readJsonFile = (file, label) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw pluginError('E_PLUGIN_INVALID', `${label} 不是合法 JSON：${error.message}`, {file});
  }
};

const parseYamlScalar = text => {
  let value = String(text || '').trim();
  if (!value) return '';
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (value === 'null' || value === '~') return null;
  if (/^-?\d+(?:\.\d+)?$/.test(value)) return Number(value);
  try {
    if ((value.startsWith('[') && value.endsWith(']')) || (value.startsWith('{') && value.endsWith('}'))) {
      return JSON.parse(value.replace(/([{,]\s*)([A-Za-z_][\w-]*)\s*:/g, '$1"$2":').replace(/'/g, '"'));
    }
  } catch (error) { /* 保留原字符串 */ }
  return value;
};

const stripYamlComment = line => {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i).trimEnd();
    }
  }
  return line;
};

const parseYamlBlock = (lines, state, indent) => {
  if (state.i >= lines.length) return null;
  const first = lines[state.i];
  if (first.indent < indent) return null;
  if (first.content.startsWith('-')) {
    const list = [];
    while (state.i < lines.length && lines[state.i].indent === first.indent && lines[state.i].content.startsWith('-')) {
      const line = lines[state.i];
      const rest = line.content.slice(1).trim();
      state.i += 1;
      if (!rest) {
        if (state.i < lines.length && lines[state.i].indent > line.indent) {
          list.push(parseYamlBlock(lines, state, lines[state.i].indent));
        } else {
          list.push(null);
        }
        continue;
      }
      const kv = rest.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
      if (kv) {
        const obj = {};
        const key = kv[1];
        const val = kv[2].trim();
        if (val) {
          obj[key] = parseYamlScalar(val);
        } else if (state.i < lines.length && lines[state.i].indent > line.indent) {
          obj[key] = parseYamlBlock(lines, state, lines[state.i].indent);
        } else {
          obj[key] = null;
        }
        while (state.i < lines.length && lines[state.i].indent > line.indent) {
          const next = lines[state.i];
          const nextKv = next.content.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
          if (!nextKv) break;
          state.i += 1;
          if (nextKv[2].trim()) {
            obj[nextKv[1]] = parseYamlScalar(nextKv[2]);
          } else if (state.i < lines.length && lines[state.i].indent > next.indent) {
            obj[nextKv[1]] = parseYamlBlock(lines, state, lines[state.i].indent);
          } else {
            obj[nextKv[1]] = null;
          }
        }
        list.push(obj);
      } else {
        list.push(parseYamlScalar(rest));
      }
    }
    return list;
  }
  const map = {};
  while (state.i < lines.length) {
    const line = lines[state.i];
    if (line.indent < indent || line.indent === first.indent && line.content.startsWith('-')) break;
    if (line.indent > indent) {
      state.i += 1;
      continue;
    }
    const kv = line.content.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
    if (!kv) {
      state.i += 1;
      continue;
    }
    state.i += 1;
    if (kv[2].trim()) {
      map[kv[1]] = parseYamlScalar(kv[2]);
    } else if (state.i < lines.length && lines[state.i].indent > indent) {
      map[kv[1]] = parseYamlBlock(lines, state, lines[state.i].indent);
    } else {
      map[kv[1]] = null;
    }
  }
  return map;
};

const parseSimpleYaml = text => {
  const lines = [];
  String(text || '').split(/\r?\n/).forEach(raw => {
    const cleaned = stripYamlComment(raw);
    if (!cleaned.trim() || cleaned.trim() === '---') return;
    const indent = cleaned.match(/^\s*/)[0].replace(/\t/g, '  ').length;
    lines.push({indent, content: cleaned.trim()});
  });
  if (!lines.length) return null;
  try {
    return parseYamlBlock(lines, {i: 0}, lines[0].indent);
  } catch (error) {
    return null;
  }
};

const readCordisPatchInfo = (dir, pkg) => {
  const patchRel = pkg && pkg.dsh && pkg.dsh.bundle && pkg.dsh.bundle.patch;
  if (!patchRel || typeof patchRel !== 'string') return null;
  const patchPath = path.resolve(dir, patchRel);
  const base = path.resolve(dir) + path.sep;
  if (!patchPath.startsWith(base) || !fs.existsSync(patchPath)) return null;
  let text = '';
  try {
    text = fs.readFileSync(patchPath, 'utf8');
  } catch (error) {
    return null;
  }
  const parsed = parseSimpleYaml(text);
  const rows = [];
  const collectRows = node => {
    if (Array.isArray(node)) {
      node.forEach(item => collectRows(item));
    } else if (node && typeof node === 'object') {
      if (Array.isArray(node.insert)) node.insert.forEach(item => collectRows(item));
      else if (typeof node.id === 'string' || typeof node.name === 'string') rows.push(node);
      else Object.keys(node).forEach(key => {
        if (key !== 'config' && node[key] && typeof node[key] === 'object') collectRows(node[key]);
      });
    }
  };
  collectRows(parsed);
  const row = rows.find(item => item && typeof item.name === 'string') || null;
  return {patchPath, patchDir: path.dirname(patchPath), rows, row, config: row && row.config && typeof row.config === 'object' ? row.config : {}};
};

const resolveExportsTarget = (exportsField, subpath = '.') => {
  if (!exportsField) return '';
  if (typeof exportsField === 'string') return subpath === '.' ? exportsField : '';
  if (typeof exportsField !== 'object' || Array.isArray(exportsField)) return '';
  const key = subpath === '.' ? '.' : (subpath.startsWith('./') ? subpath : `./${subpath}`);
  let target;
  if (Object.prototype.hasOwnProperty.call(exportsField, key)) target = exportsField[key];
  else if (subpath === '.' && (exportsField.import || exportsField.node || exportsField.default || exportsField.require)) target = exportsField;
  if (!target) return '';
  if (typeof target === 'string') return target;
  if (target && typeof target === 'object' && !Array.isArray(target)) {
    for (const field of ['import', 'node', 'default', 'require']) {
      if (typeof target[field] === 'string') return target[field];
      if (target[field] && typeof target[field] === 'object') {
        for (const nested of ['import', 'node', 'default', 'require']) {
          if (typeof target[field][nested] === 'string') return target[field][nested];
        }
      }
    }
  }
  return '';
};

const resolvePluginEntry = (dir, pkg, patchInfo) => {
  const candidates = [];
  if (patchInfo && patchInfo.row && typeof patchInfo.row.name === 'string') {
    const rowName = patchInfo.row.name.trim();
    if (rowName.startsWith('./') || rowName.startsWith('../')) {
      candidates.push(path.resolve(patchInfo.patchDir, rowName));
    } else if (path.isAbsolute(rowName)) {
      candidates.push(rowName);
    } else if (rowName === pkg.name) {
      const target = resolveExportsTarget(pkg.exports, '.');
      if (target) candidates.push(path.resolve(dir, target));
    } else if (pkg.name && rowName.startsWith(`${pkg.name}/`)) {
      const subpath = rowName.slice(pkg.name.length + 1);
      const target = resolveExportsTarget(pkg.exports, `./${subpath}`);
      if (target) candidates.push(path.resolve(dir, target));
    }
  }
  const exportTarget = resolveExportsTarget(pkg.exports, '.');
  if (exportTarget) candidates.push(path.resolve(dir, exportTarget));
  if (typeof pkg.module === 'string' && pkg.module) candidates.push(path.resolve(dir, pkg.module));
  if (typeof pkg.main === 'string' && pkg.main) candidates.push(path.resolve(dir, pkg.main));
  candidates.push(path.resolve(dir, 'index.js'), path.resolve(dir, 'lib', 'index.js'), path.resolve(dir, 'dist', 'index.js'));
  const base = path.resolve(dir) + path.sep;
  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);
    if (!resolved.startsWith(base)) continue;
    try {
      if (fs.statSync(resolved).isFile()) return resolved;
    } catch (error) { /* 继续尝试下一个候选 */ }
  }
  return '';
};

const readPluginMeta = (dir, pkg) => {
  let localeTitle = '';
  let localeDesc = '';
  for (const file of [path.join('locale', 'zh.json'), path.join('locale', 'zh-CN.json'), path.join('locale', 'en.json')]) {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      const meta = data && (data.meta || data);
      if (meta && typeof meta.title === 'string' && !localeTitle) localeTitle = meta.title;
      if (meta && typeof meta.description === 'string' && !localeDesc) localeDesc = meta.description;
    } catch (error) { /* 无 locale 文件 */ }
  }
  const dsh = pkg && pkg.dsh && typeof pkg.dsh === 'object' ? pkg.dsh : {};
  return {
    title: String(dsh.title || pkg.displayName || localeTitle || pkg.name || '未命名插件').trim().slice(0, 80),
    description: String(dsh.description || localeDesc || pkg.description || '').trim().slice(0, 240),
    version: String(pkg.version || '').trim().slice(0, 32)
  };
};

/* ── 工具 schema 规范化 ───────────────────────────────────── */

const SCHEMA_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array', 'null']);

const normalizeSchemaNode = (node, depth = 0) => {
  if (!node || typeof node !== 'object' || Array.isArray(node) || depth > 8) return {};
  const out = {};
  const rawType = node.type;
  if (rawType === 'json') {
    // DSH 参数 DSL 的任意 JSON 类型：不输出 type 约束，交由模型自由传值
  } else if (typeof rawType === 'string' && SCHEMA_TYPES.has(rawType)) out.type = rawType;
  else if (Array.isArray(rawType)) {
    const allowed = rawType.filter(item => SCHEMA_TYPES.has(item));
    if (allowed.length === 1) out.type = allowed[0];
    else if (allowed.length > 1) out.type = allowed;
  }
  if (typeof node.description === 'string' && node.description) out.description = node.description.slice(0, 1200);
  if (typeof node.title === 'string' && node.title) out.title = node.title.slice(0, 200);
  if (Array.isArray(node.enum)) {
    const values = node.enum.filter(item => item === null || ['string', 'number', 'boolean'].includes(typeof item));
    if (values.length) out.enum = values;
  }
  if (typeof node.minimum === 'number') out.minimum = node.minimum;
  if (typeof node.maximum === 'number') out.maximum = node.maximum;
  if (typeof node.minLength === 'number') out.minLength = node.minLength;
  if (typeof node.maxLength === 'number') out.maxLength = node.maxLength;
  if (out.type === 'object' || (node.properties && typeof node.properties === 'object')) {
    out.type = 'object';
    out.properties = {};
    Object.keys(node.properties || {}).slice(0, 120).forEach(key => {
      out.properties[key] = normalizeSchemaNode(node.properties[key], depth + 1);
    });
    if (Array.isArray(node.required)) {
      const required = node.required.filter(key => typeof key === 'string' && Object.prototype.hasOwnProperty.call(out.properties, key));
      if (required.length) out.required = required;
    }
    if (typeof node.additionalProperties === 'boolean') out.additionalProperties = node.additionalProperties;
  }
  if (out.type === 'array' && node.items) out.items = normalizeSchemaNode(node.items, depth + 1);
  return out;
};

/**
 * 兼容两种参数声明：标准 JSON Schema（type: object）与 DSH 的 ValueSchemaSpec 属性表。
 */
const normalizeToolParameters = parameters => {
  if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters)) {
    return {type: 'object', properties: {}};
  }
  if (parameters.type === 'object' || (parameters.properties && typeof parameters.properties === 'object')) {
    const schema = normalizeSchemaNode(parameters);
    schema.type = 'object';
    schema.properties = schema.properties || {};
    return schema;
  }
  const properties = {};
  const required = [];
  Object.keys(parameters).slice(0, 120).forEach(key => {
    const spec = parameters[key];
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return;
    if (spec.required === true) required.push(key);
    properties[key] = normalizeSchemaNode(spec);
  });
  return {
    type: 'object',
    properties,
    ...(required.length ? {required} : {})
  };
};

const slugifyTool = (pluginName, toolName) => {
  let clean = String(toolName || '').replace(/[^A-Za-z0-9_]+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  if (!clean) clean = 'tool';
  if (!/^[A-Za-z]/.test(clean)) clean = `t_${clean}`;
  const hash = crypto.createHash('sha1').update(`${pluginName}::${toolName}`).digest('hex').slice(0, 6);
  return `${clean.slice(0, 32)}_${hash}`;
};

const normalizeToolDefinition = (pluginName, definition, fallbackHandler) => {
  if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
    throw pluginError('E_PLUGIN_TOOL_INVALID', 'ctx.tools.register 需要一个工具定义对象');
  }
  const name = String(definition.name || '').trim();
  if (!name || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,80}$/.test(name)) {
    throw pluginError('E_PLUGIN_TOOL_INVALID', `插件工具名称不合法：${name || '(空)'}`);
  }
  const execute = definition.execute || definition.handler || definition.run || definition.call || fallbackHandler;
  if (typeof execute !== 'function') {
    throw pluginError('E_PLUGIN_TOOL_INVALID', `插件工具 ${name} 缺少 execute 函数`);
  }
  const inputSchema = normalizeToolParameters(definition.parameters || definition.inputSchema || definition.input_schema || definition.schema);
  const outputRender = definition.output && typeof definition.output.render === 'function'
    ? definition.output.render
    : (typeof definition.render === 'function' ? definition.render : null);
  return {
    name,
    slug: slugifyTool(pluginName, name),
    description: String(definition.description || '').trim().slice(0, 2000) || name,
    inputSchema,
    execute,
    outputRender,
    timeoutMs: typeof definition.timeoutMs === 'number' && definition.timeoutMs > 0 ? Math.min(definition.timeoutMs, MAX_TOOL_TIMEOUT_MS) : 0
  };
};

const summarizeTools = tools => Array.from(tools.values()).map(tool => ({
  name: tool.name,
  slug: tool.slug,
  description: tool.description,
  inputSchema: tool.inputSchema
}));

/* ── Cordis 兼容上下文 ────────────────────────────────────── */

const createPluginContext = (pluginName, pluginDir, config, instance) => {
  const disposers = [];
  const hooks = new Map();
  const services = new Map();
  let disposed = false;

  const addLog = (level, args) => {
    const text = args.map(item => {
      if (typeof item === 'string') return item;
      try { return JSON.stringify(safeJsonValue(item)); } catch (error) { return String(item); }
    }).join(' ');
    instance.logs.push({level, text: text.slice(0, 500), at: Date.now()});
    if (instance.logs.length > 200) instance.logs.shift();
  };
  const logger = {
    info: (...args) => addLog('info', args),
    warn: (...args) => addLog('warn', args),
    error: (...args) => addLog('error', args),
    debug: (...args) => addLog('debug', args),
    success: (...args) => addLog('info', args),
    log: (...args) => addLog('info', args)
  };

  const disposerOf = fn => {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      try { if (typeof fn === 'function') fn(); } catch (error) { /* 卸载失败不阻断其它清理 */ }
    };
  };

  const on = (event, listener) => {
    if (typeof event !== 'string' || typeof listener !== 'function') return () => {};
    if (!hooks.has(event)) hooks.set(event, []);
    hooks.get(event).push(listener);
    const dispose = disposerOf(() => {
      const list = hooks.get(event);
      if (!list) return;
      const index = list.indexOf(listener);
      if (index >= 0) list.splice(index, 1);
    });
    disposers.push(dispose);
    return dispose;
  };

  const emit = (event, ...args) => {
    const list = (hooks.get(event) || []).slice();
    list.forEach(listener => {
      try { listener(...args); } catch (error) { logger.warn(`事件 ${event} 监听器异常：${error && error.message ? error.message : error}`); }
    });
    return true;
  };

  const toolsService = {
    register: (definition, fallbackHandler) => {
      if (disposed) throw pluginError('E_PLUGIN_DISPOSED', '插件已卸载，不能继续注册工具');
      let def = definition;
      if (typeof definition === 'function') def = {...definition, execute: definition};
      else if (definition && typeof definition === 'object' && !definition.name && typeof definition['default'] === 'object') def = definition['default'];
      const normalized = normalizeToolDefinition(pluginName, def, typeof fallbackHandler === 'function' ? fallbackHandler : null);
      instance.tools.set(normalized.name, normalized);
      return disposerOf(() => {
        if (instance.tools.get(normalized.name) === normalized) instance.tools.delete(normalized.name);
      });
    },
    get: name => instance.tools.get(String(name || '')) || null,
    schemas: () => summarizeTools(instance.tools).map(tool => ({name: tool.name, description: tool.description, parameters: tool.inputSchema})),
    list: () => summarizeTools(instance.tools),
    restrict: () => disposerOf(null),
    guard: listener => on('tools/pre-execute', listener),
    presentAs: () => disposerOf(null),
    execute: async (args, exec = {}) => {
      const name = exec && exec.name ? exec.name : (args && args.name);
      const tool = instance.tools.get(name) || instance.tools.get(String(name || '').replace(/_+[0-9a-f]{6}$/, ''));
      if (!tool) throw pluginError('E_PLUGIN_TOOL_NOT_FOUND', `未找到插件工具：${name || '(空)'}`);
      return tool.execute(args, exec);
    }
  };

  const skillsService = {
    register: definition => {
      if (disposed) return () => {};
      const name = String(definition && definition.name || '').trim();
      if (!name) return () => {};
      instance.skills.set(name, {
        name,
        description: String(definition.description || '').slice(0, 1000),
        content: String(definition.content || '').slice(0, 100000),
        source: String(definition.source || pluginName)
      });
      return disposerOf(() => { instance.skills.delete(name); });
    },
    registerProvider: () => disposerOf(null)
  };

  const noopService = () => {
    const noop = () => disposerOf(null);
    return new Proxy({}, {
      get: (target, prop) => {
        if (prop === 'then') return undefined;
        if (prop === 'register' || prop === 'inject' || prop === 'on' || prop === 'guard' || prop === 'provide') return noop;
        if (prop === 'list' || prop === 'getAll') return () => [];
        return noop;
      }
    });
  };

  const applyChild = async (child, childConfig) => {
    let target = child;
    if (target && typeof target === 'object' && target.default && !target.apply) target = target.default;
    if (typeof target === 'function') {
      const source = Function.prototype.toString.call(target);
      const isClass = /^class\s/.test(source);
      const result = isClass ? new target(ctx, childConfig || {}) : target(ctx, childConfig || {});
      if (result && typeof result.then === 'function') await result;
      if (typeof result === 'function') disposers.push(disposerOf(result));
    } else if (target && typeof target.apply === 'function') {
      const result = target.apply(ctx, childConfig || {});
      if (result && typeof result.then === 'function') await result;
      if (typeof result === 'function') disposers.push(disposerOf(result));
    }
    return {dispose: async () => {}};
  };

  const ctx = {
    pluginName,
    baseDir: pluginDir,
    baseUrl: pathToFileURL(pluginDir).href + '/',
    config: config && typeof config === 'object' ? config : {},
    logger,
    tools: toolsService,
    skills: skillsService,
    slots: noopService(),
    commands: noopService(),
    on,
    once: (event, listener) => {
      const dispose = on(event, (...args) => {
        dispose();
        return listener(...args);
      });
      return dispose;
    },
    off: (event, listener) => {
      const list = hooks.get(event);
      if (!list) return;
      const index = list.indexOf(listener);
      if (index >= 0) list.splice(index, 1);
    },
    emit,
    parallel: async (...args) => Promise.all(args.map(arg => (typeof arg === 'function' ? arg() : arg))),
    serial: async (...args) => {
      const out = [];
      for (const arg of args) out.push(typeof arg === 'function' ? await arg() : arg);
      return out;
    },
    bail: emit,
    effect: callback => {
      if (typeof callback !== 'function') return disposerOf(null);
      const result = callback();
      if (typeof result === 'function') {
        const dispose = disposerOf(result);
        disposers.push(dispose);
        return dispose;
      }
      if (result && typeof result.then === 'function') {
        const dispose = disposerOf(null);
        disposers.push(dispose);
        return dispose;
      }
      return disposerOf(null);
    },
    inject: (deps, callback) => {
      const list = Array.isArray(deps) ? deps : (deps ? [deps] : []);
      const unsupported = list.filter(dep => !SUPPORTED_INJECT.has(dep));
      if (unsupported.length) {
        instance.warnings.push(`跳过依赖未支持服务（${unsupported.join(', ')}）的注入`);
        return disposerOf(null);
      }
      if (typeof callback !== 'function') return disposerOf(null);
      const result = callback(ctx);
      if (typeof result === 'function') {
        const dispose = disposerOf(result);
        disposers.push(dispose);
        return dispose;
      }
      return disposerOf(null);
    },
    provide: (name, value) => {
      if (!name) return disposerOf(null);
      services.set(name, value);
      try {
        Object.defineProperty(ctx, name, {value, configurable: true, writable: true});
      } catch (error) { /* 属性只读时仅存 services */ }
      return disposerOf(() => {
        services.delete(name);
        try { delete ctx[name]; } catch (error) { /* ignore */ }
      });
    },
    get: name => services.get(name),
    set: (name, value) => ctx.provide(name, value)
  };
  ctx.root = ctx;
  ctx.applyChild = applyChild;
  void applyChild;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (let i = disposers.length - 1; i >= 0; i -= 1) {
      try { disposers[i](); } catch (error) { /* ignore */ }
    }
    disposers.length = 0;
    instance.tools.clear();
    instance.skills.clear();
    instance.hooks.clear();
  };

  const addDisposer = fn => {
    if (typeof fn !== 'function') return disposerOf(null);
    const disposeFn = disposerOf(fn);
    disposers.push(disposeFn);
    return disposeFn;
  };

  return {ctx, dispose, hooks, logger, addDisposer};
};

/* ── 插件管理器 ───────────────────────────────────────────── */

const createPluginManager = options => {
  const opts = options || {};
  const dataDir = path.resolve(opts.dataDir || path.join(os.homedir(), '.skyeditor-agent-plugins'));
  const pluginsRoot = path.join(dataDir, 'plugins');
  const tmpRoot = path.join(dataDir, 'tmp');
  const registryFile = path.join(dataDir, 'installed.json');
  const fetchImpl = opts.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  const execImpl = opts.execFileImpl || execFile;
  const logs = [];

  const addLog = (level, message) => {
    logs.push({level, message: String(message || '').slice(0, 600), at: Date.now()});
    if (logs.length > 200) logs.shift();
  };

  /** @type {Map<string, object>} */
  const records = new Map();
  /** @type {Map<string, object>} */
  const instances = new Map();
  let readyPromise = null;
  let queue = Promise.resolve();

  const readRecordsFile = () => {
    try {
      const raw = fs.readFileSync(registryFile, 'utf8');
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(item => item && typeof item === 'object' && typeof item.name === 'string');
    } catch (error) {
      return [];
    }
  };

  const persist = () => {
    fs.mkdirSync(dataDir, {recursive: true});
    const list = Array.from(records.values()).map(record => ({
      name: record.name,
      title: record.title,
      description: record.description,
      version: record.version,
      source: record.source,
      sourceKind: record.sourceKind,
      enabled: record.enabled !== false,
      installedAt: record.installedAt || Date.now(),
      dirName: record.dirName,
      tools: record.tools || [],
      skills: record.skills || [],
      error: record.error || '',
      warnings: record.warnings || []
    }));
    const tmp = `${registryFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf8');
    fs.renameSync(tmp, registryFile);
  };

  const publicRecord = record => ({
    name: record.name,
    title: record.title || record.name,
    description: record.description || '',
    version: record.version || '',
    source: record.source || '',
    sourceKind: record.sourceKind || '',
    enabled: record.enabled !== false,
    installedAt: record.installedAt || 0,
    tools: Array.isArray(record.tools) ? record.tools : [],
    skills: Array.isArray(record.skills) ? record.skills : [],
    error: record.error || '',
    warnings: Array.isArray(record.warnings) ? record.warnings : []
  });

  const list = () => Array.from(records.values())
    .sort((a, b) => (a.installedAt || 0) - (b.installedAt || 0))
    .map(publicRecord);

  const resolveRecordDir = record => {
    if (!record || !record.dirName) return '';
    const target = path.resolve(pluginsRoot, record.dirName);
    const base = path.resolve(pluginsRoot) + path.sep;
    return target.startsWith(base) ? target : '';
  };

  const unloadInstance = name => {
    const instance = instances.get(name);
    if (!instance) return;
    try {
      if (instance.disposeContext) instance.disposeContext();
    } catch (error) {
      addLog('warn', `卸载插件 ${name} 时出错：${error && error.message ? error.message : error}`);
    }
    instances.delete(name);
  };

  const loadPluginFromDir = async (record, dir, configOverride) => {
    const pkg = readJsonFile(path.join(dir, 'package.json'), '插件 package.json');
    const patchInfo = readCordisPatchInfo(dir, pkg);
    if (!pkg.name) throw pluginError('E_PLUGIN_INVALID', '插件 package.json 缺少 name 字段');
    if (!patchInfo && !pkg.main && !pkg.exports && !pkg.module) {
      throw pluginError('E_PLUGIN_INVALID', '不是有效的 DSH 插件：package.json 缺少 dsh.bundle.patch 与入口文件（main / exports）');
    }
    const entryPath = resolvePluginEntry(dir, pkg, patchInfo);
    if (!entryPath) {
      throw pluginError('E_PLUGIN_INVALID', `未找到插件入口文件（package.json main/exports 或 cordis.patch.yml 中声明的入口）`);
    }
    const displayName = String(pkg.name || record.name);
    const config = configOverride && typeof configOverride === 'object'
      ? configOverride
      : ((patchInfo && patchInfo.config) || {});
    const instance = {
      name: displayName,
      dir,
      entryPath,
      tools: new Map(),
      skills: new Map(),
      hooks: new Map(),
      logs: [],
      warnings: [],
      loadError: '',
      disposeContext: null
    };
    const {ctx, dispose, hooks, logger, addDisposer} = createPluginContext(displayName, dir, config, instance);
    instance.disposeContext = dispose;
    instance.hooks = hooks;
    instance.logger = logger;
    instance.addDisposer = addDisposer;
    let mod;
    try {
      const ext = path.extname(entryPath).toLowerCase();
      if (ext === '.cjs' || (ext === '.js' && pkg.type !== 'module')) {
        try { delete require.cache[require.resolve(entryPath)]; } catch (error) { /* ignore */ }
      }
      loadSequence += 1;
      const url = `${pathToFileURL(entryPath).href}?sky_plugin=${Date.now()}_${loadSequence}`;
      mod = await import(url);
    } catch (error) {
      dispose();
      throw pluginError('E_PLUGIN_LOAD_FAILED', `加载插件入口失败（${path.relative(dir, entryPath)}）：${error && error.message ? error.message : String(error)}`);
    }
    try {
      let plugin = mod;
      if (plugin && typeof plugin.apply !== 'function' && typeof plugin !== 'function' && plugin.default) plugin = plugin.default;
      if (plugin && typeof plugin.default === 'function' && typeof plugin !== 'function' && typeof plugin.apply !== 'function') {
        plugin = plugin.default;
      }
      // Cordis 插件可在模块上声明 `export const inject = [...]`（必需服务）。
      // 若声明了兼容层未提供的服务（如 webServer / connection），跳过该插件入口并记录兼容提示，
      // 避免插件在 apply 中访问不存在的宿主服务而崩溃。
      const injectMeta = (plugin && plugin.inject) || (mod && mod.inject) || null;
      const requiredDeps = Array.isArray(injectMeta)
        ? injectMeta.filter(dep => typeof dep === 'string')
        : (typeof injectMeta === 'string' ? [injectMeta] : (injectMeta && Array.isArray(injectMeta.required) ? injectMeta.required.filter(dep => typeof dep === 'string') : []));
      const unsupportedRequired = requiredDeps.filter(dep => !SUPPORTED_INJECT.has(dep));
      if (unsupportedRequired.length) {
        instance.warnings.push(`跳过依赖未支持服务（${unsupportedRequired.join(', ')}）的插件入口`);
        if (instance.warnings.length) addLog('warn', `${displayName}: ${instance.warnings.join('；')}`);
        return instance;
      }
      if (typeof plugin === 'function') {
        const source = Function.prototype.toString.call(plugin);
        const isClass = /^class\s/.test(source);
        const result = isClass ? new plugin(ctx, config) : plugin(ctx, config);
        if (result && typeof result.then === 'function') await result;
        if (typeof result === 'function') addDisposer(result);
      } else if (plugin && typeof plugin.apply === 'function') {
        const result = plugin.apply(ctx, config);
        if (result && typeof result.then === 'function') await result;
        if (typeof result === 'function') addDisposer(result);
      } else {
        throw pluginError('E_PLUGIN_INVALID', '插件入口未导出 apply 函数或插件函数');
      }
      if (instance.warnings.length) addLog('warn', `${displayName}: ${instance.warnings.join('；')}`);
    } catch (error) {
      dispose();
      throw pluginError('E_PLUGIN_LOAD_FAILED', `插件初始化失败：${error && error.message ? error.message : String(error)}`);
    }
    return instance;
  };

  const enableRecord = async record => {
    const dir = resolveRecordDir(record);
    if (!dir || !fs.existsSync(path.join(dir, 'package.json'))) {
      record.error = '插件目录不存在，请重新安装或移除该插件';
      record.tools = [];
      record.skills = [];
      return false;
    }
    unloadInstance(record.name);
    try {
      const instance = await loadPluginFromDir(record, dir);
      instances.set(record.name, instance);
      record.error = '';
      record.warnings = instance.warnings.slice();
      record.tools = summarizeTools(instance.tools);
      record.skills = Array.from(instance.skills.values()).map(skill => ({
        name: skill.name,
        description: skill.description
      }));
      record.title = record.title || record.name;
      addLog('info', `已加载插件 ${record.name}（${record.tools.length} 个工具）`);
      return true;
    } catch (error) {
      record.error = error && error.message ? error.message : String(error);
      record.tools = [];
      record.skills = [];
      record.warnings = [];
      addLog('error', `加载插件 ${record.name} 失败：${record.error}`);
      return false;
    }
  };

  const installDependencies = async (dir, pkg, stage) => {
    const deps = pkg && pkg.dependencies && typeof pkg.dependencies === 'object' ? Object.keys(pkg.dependencies) : [];
    if (!deps.length) return;
    if (fs.existsSync(path.join(dir, 'node_modules'))) return;
    const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    addLog('info', `安装 ${pkg.name || '插件'} 的运行依赖（${deps.length} 项）`);
    try {
      await runProcess(
        npmCommand,
        ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock', '--loglevel=error'],
        {
          cwd: dir,
          timeoutMs: 180000,
          execFn: execImpl,
          env: {
            npm_config_cache: path.join(dataDir, 'npm-cache'),
            npm_config_update_notifier: 'false',
            NODE_ENV: 'production'
          }
        }
      );
    } catch (error) {
      throw pluginError('E_PLUGIN_DEPENDENCY_FAILED', `插件运行依赖安装失败（可尝试在插件目录手动 npm install 后重新以本地目录安装）：${error.message}`);
    }
  };

  const downloadNpmPackage = async (spec, stage) => {
    if (!fetchImpl) throw pluginError('E_PLUGIN_DOWNLOAD_FAILED', '当前运行环境不支持网络下载');
    const registry = spec.registry || DEFAULT_REGISTRY;
    const encodedName = spec.packageName.startsWith('@')
      ? `@${encodeURIComponent(spec.packageName.slice(1))}`
      : encodeURIComponent(spec.packageName);
    const manifestUrl = `${registry}/${encodedName}/${encodeURIComponent(spec.version || 'latest')}`;
    const manifestBuffer = await fetchBuffer(fetchImpl, manifestUrl, {timeoutMs: 30000, maxBytes: 4 * 1024 * 1024});
    let manifest;
    try {
      manifest = JSON.parse(manifestBuffer.toString('utf8'));
    } catch (error) {
      throw pluginError('E_PLUGIN_REGISTRY_INVALID', `安装源返回的数据不是合法 JSON：${registry}`);
    }
    const tarball = manifest && manifest.dist && manifest.dist.tarball;
    if (!tarball || typeof tarball !== 'string' || !/^https?:\/\//i.test(tarball)) {
      throw pluginError('E_PLUGIN_NOT_FOUND', `在安装源中未找到插件：${spec.packageName}${spec.version ? `@${spec.version}` : ''}`);
    }
    addLog('info', `下载 ${spec.packageName}@${manifest.version || spec.version || 'latest'}`);
    const tarBuffer = await fetchBuffer(fetchImpl, tarball, {timeoutMs: 120000, maxBytes: MAX_DOWNLOAD_BYTES});
    extractTarGz(tarBuffer, stage);
    if (!fs.existsSync(path.join(stage, 'package.json'))) {
      throw pluginError('E_PLUGIN_EXTRACT_FAILED', '下载的插件包中缺少 package.json');
    }
  };

  const downloadGithubRepo = async (spec, stage) => {
    fs.mkdirSync(stage, {recursive: true});
    const args = ['clone', '--depth', '1', '--no-tags'];
    if (spec.ref) args.push('--branch', spec.ref);
    args.push(spec.cloneUrl, stage);
    addLog('info', `克隆 GitHub 仓库 ${spec.owner}/${spec.repo}${spec.ref ? `#${spec.ref}` : ''}`);
    try {
      await runProcess('git', args, {
        timeoutMs: 180000,
        execFn: execImpl,
        env: {GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1'}
      });
    } catch (error) {
      throw pluginError('E_PLUGIN_DOWNLOAD_FAILED', `克隆 GitHub 仓库失败：${error.message}`);
    }
    const gitDir = path.join(stage, '.git');
    try { fs.rmSync(gitDir, {recursive: true, force: true}); } catch (error) { /* ignore */ }
    if (!fs.existsSync(path.join(stage, 'package.json'))) {
      throw pluginError('E_PLUGIN_INVALID', 'GitHub 仓库根目录缺少 package.json（暂不支持仓库子目录）');
    }
  };

  const copyLocalDirectory = async (spec, stage) => {
    const source = spec.path;
    let stat;
    try {
      stat = fs.statSync(source);
    } catch (error) {
      throw pluginError('E_PLUGIN_NOT_FOUND', `本地插件目录不存在：${source}`);
    }
    if (!stat.isDirectory()) throw pluginError('E_PLUGIN_INPUT_INVALID', `本地插件路径不是目录：${source}`);
    if (!fs.existsSync(path.join(source, 'package.json'))) {
      throw pluginError('E_PLUGIN_INVALID', `本地目录缺少 package.json：${source}`);
    }
    try {
      copyDirectoryTree(source, stage, {skipNames: ['.git', '.github']});
    } catch (error) {
      throw pluginError('E_PLUGIN_COPY_FAILED', `复制本地插件目录失败：${error.message}`);
    }
  };

  const dirNameForPackage = name => {
    const slug = String(name || 'plugin').replace(/^@/, '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) || 'plugin';
    const hash = crypto.createHash('sha1').update(String(name)).digest('hex').slice(0, 8);
    return `${slug}-${hash}`;
  };

  const ensureReady = () => {
    if (readyPromise) return readyPromise;
    readyPromise = (async () => {
      fs.mkdirSync(pluginsRoot, {recursive: true});
      fs.mkdirSync(tmpRoot, {recursive: true});
      records.clear();
      const saved = readRecordsFile();
      for (const item of saved) {
        const record = {
          name: String(item.name || '').trim(),
          title: String(item.title || item.name || '').trim(),
          description: String(item.description || ''),
          version: String(item.version || ''),
          source: String(item.source || ''),
          sourceKind: String(item.sourceKind || ''),
          enabled: item.enabled !== false,
          installedAt: Number(item.installedAt) || Date.now(),
          dirName: String(item.dirName || ''),
          tools: Array.isArray(item.tools) ? item.tools : [],
          skills: Array.isArray(item.skills) ? item.skills : [],
          error: String(item.error || ''),
          warnings: Array.isArray(item.warnings) ? item.warnings : []
        };
        if (!record.name || !record.dirName) continue;
        records.set(record.name, record);
      }
      for (const record of records.values()) {
        if (record.enabled !== false) await enableRecord(record);
      }
      // 清理遗留临时目录
      try {
        for (const entry of fs.readdirSync(tmpRoot)) {
          fs.rmSync(path.join(tmpRoot, entry), {recursive: true, force: true});
        }
      } catch (error) { /* ignore */ }
      persist();
    })();
    return readyPromise;
  };

  const enqueue = task => {
    const run = queue.then(async () => {
      await ensureReady();
      return task();
    });
    queue = run.catch(() => {});
    return run;
  };

  const install = rawSpec => enqueue(async () => {
    const spec = typeof rawSpec === 'string' ? parsePluginSource(rawSpec) : parsePluginSource(rawSpec && rawSpec.input, rawSpec && rawSpec.registry);
    if (!fetchImpl && spec.kind === 'npm') throw pluginError('E_PLUGIN_DOWNLOAD_FAILED', '当前运行环境不支持网络下载');
    fs.mkdirSync(tmpRoot, {recursive: true});
    const stage = path.join(tmpRoot, `install-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`);
    fs.mkdirSync(stage, {recursive: true});
    try {
      if (spec.kind === 'local') await copyLocalDirectory(spec, stage);
      else if (spec.kind === 'npm') await downloadNpmPackage(spec, stage);
      else if (spec.kind === 'github') await downloadGithubRepo(spec, stage);
      else throw pluginError('E_PLUGIN_INPUT_INVALID', '不支持的插件来源类型');

      const pkg = readJsonFile(path.join(stage, 'package.json'), '插件 package.json');
      if (!pkg.name || typeof pkg.name !== 'string') throw pluginError('E_PLUGIN_INVALID', '插件 package.json 缺少有效的 name');
      await installDependencies(stage, pkg, spec);
      // 预加载校验：在提交安装前确认入口可加载、工具可注册
      const probeRecord = {name: pkg.name, source: spec.source};
      let probe;
      try {
        probe = await loadPluginFromDir(probeRecord, stage);
      } catch (error) {
        throw error;
      }
      const tools = summarizeTools(probe.tools);
      const skills = Array.from(probe.skills.values()).map(skill => ({name: skill.name, description: skill.description}));
      const warnings = probe.warnings.slice();
      probe.disposeContext();

      const meta = readPluginMeta(stage, pkg);
      const dirName = dirNameForPackage(pkg.name);
      const finalDir = path.join(pluginsRoot, dirName);
      const existing = records.get(pkg.name);
      if (existing) unloadInstance(pkg.name);
      let oldBackup = '';
      if (fs.existsSync(finalDir)) {
        oldBackup = path.join(tmpRoot, `old-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`);
        fs.renameSync(finalDir, oldBackup);
      }
      try {
        fs.renameSync(stage, finalDir);
      } catch (error) {
        // 跨盘符时 rename 可能失败，退回递归复制
        try {
          copyDirectoryTree(stage, finalDir);
          fs.rmSync(stage, {recursive: true, force: true});
        } catch (copyError) {
          if (oldBackup && fs.existsSync(oldBackup)) {
            try { fs.renameSync(oldBackup, finalDir); } catch (restoreError) { /* ignore */ }
          }
          throw pluginError('E_PLUGIN_INSTALL_FAILED', `写入插件目录失败：${copyError.message}`);
        }
      }
      if (oldBackup) {
        try { fs.rmSync(oldBackup, {recursive: true, force: true}); } catch (error) { /* ignore */ }
      }
      const record = existing || {name: pkg.name, installedAt: Date.now()};
      Object.assign(record, {
        name: pkg.name,
        title: meta.title,
        description: meta.description,
        version: meta.version,
        source: spec.kind === 'local' ? spec.path : spec.source,
        sourceKind: spec.kind,
        enabled: true,
        installedAt: existing && existing.installedAt ? existing.installedAt : Date.now(),
        dirName,
        tools,
        skills,
        error: '',
        warnings
      });
      records.set(record.name, record);
      const loaded = await enableRecord(record);
      persist();
      addLog('info', `已安装插件 ${record.name}（来源：${spec.kind}）`);
      return {
        ok: true,
        plugin: publicRecord(record),
        plugins: list(),
        ...(loaded ? {} : {warnings: [record.error]})
      };
    } catch (error) {
      try { fs.rmSync(stage, {recursive: true, force: true}); } catch (cleanupError) { /* ignore */ }
      throw error;
    }
  });

  const setEnabled = (name, enabled) => enqueue(async () => {
    const record = records.get(String(name || ''));
    if (!record) throw pluginError('E_PLUGIN_NOT_FOUND', `未安装插件：${String(name || '')}`);
    record.enabled = !!enabled;
    if (record.enabled) {
      await enableRecord(record);
    } else {
      unloadInstance(record.name);
      record.error = '';
      record.warnings = [];
    }
    persist();
    return {ok: true, plugin: publicRecord(record), plugins: list()};
  });

  const remove = name => enqueue(async () => {
    const record = records.get(String(name || ''));
    if (!record) throw pluginError('E_PLUGIN_NOT_FOUND', `未安装插件：${String(name || '')}`);
    unloadInstance(record.name);
    const dir = resolveRecordDir(record);
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, {recursive: true, force: true});
    }
    records.delete(record.name);
    persist();
    addLog('info', `已移除插件 ${record.name}`);
    return {ok: true, plugins: list()};
  });

  const runPreHooks = async (instance, call) => {
    const list = ((instance.hooks && instance.hooks.get('tools/pre-execute')) || []).slice();
    const run = async index => {
      const listener = list[index];
      if (!listener) return {kind: 'allow'};
      let nextCalled = false;
      let nextResult;
      const next = async () => {
        nextCalled = true;
        nextResult = await run(index + 1);
        return nextResult;
      };
      const result = await listener(call, next);
      if (result !== undefined) return result;
      return nextCalled ? nextResult : {kind: 'allow'};
    };
    return run(0);
  };

  const invokeTool = async payload => {
    await ensureReady();
    const name = String(payload && payload.name || '');
    const toolName = String(payload && payload.tool || '');
    const args = payload && payload.args && typeof payload.args === 'object' && !Array.isArray(payload.args) ? payload.args : {};
    const record = records.get(name);
    if (!record) throw pluginError('E_PLUGIN_NOT_FOUND', `未安装插件：${name || '(空)'}`);
    if (record.enabled === false) throw pluginError('E_PLUGIN_DISABLED', `插件已停用：${name}`);
    const instance = instances.get(name);
    if (!instance) {
      throw pluginError('E_PLUGIN_NOT_LOADED', record.error ? `插件加载失败：${record.error}` : `插件尚未加载：${name}`);
    }
    let tool = instance.tools.get(toolName);
    if (!tool) {
      tool = Array.from(instance.tools.values()).find(item => item.slug === toolName.replace(/^plugin\./, ''));
    }
    if (!tool) throw pluginError('E_PLUGIN_TOOL_NOT_FOUND', `插件 ${name} 未注册工具：${toolName}`);
    const call = {
      name: tool.name,
      args,
      sessionId: payload && payload.sessionId || '',
      toolCallId: payload && payload.toolCallId || '',
      plugin: name
    };
    try {
      const hookResult = await runPreHooks(instance, call);
      if (hookResult && (hookResult.kind === 'deny' || hookResult.decision === 'deny' || hookResult.allow === false)) {
        return {
          ok: false,
          error: {
            code: 'E_PLUGIN_DENIED',
            message: String(hookResult.reason || hookResult.message || `插件 ${name} 的权限钩子拒绝了工具调用 ${tool.name}`),
            details: {plugin: name, tool: tool.name}
          }
        };
      }
    } catch (error) {
      return {
        ok: false,
        error: {
          code: 'E_PLUGIN_HOOK_FAILED',
          message: `插件权限钩子执行失败：${error && error.message ? error.message : String(error)}`,
          details: {plugin: name, tool: tool.name}
        }
      };
    }
    const exec = {
      name: tool.name,
      sessionId: call.sessionId,
      toolCallId: call.toolCallId,
      logger: instance.logger
    };
    const timeoutMs = tool.timeoutMs || MAX_TOOL_TIMEOUT_MS;
    let timer;
    try {
      const execution = Promise.resolve().then(() => tool.execute(args, exec));
      const value = await Promise.race([
        execution,
        new Promise((resolve, reject) => {
          timer = setTimeout(() => reject(pluginError('E_PLUGIN_TIMEOUT', `插件工具 ${tool.name} 执行超时（${Math.round(timeoutMs / 1000)} 秒）`)), timeoutMs);
          if (timer && typeof timer.unref === 'function') timer.unref();
        })
      ]);
      clearTimeout(timer);
      const safeValue = safeJsonValue(value === undefined ? null : value);
      let content = [];
      let text = '';
      if (tool.outputRender) {
        try {
          const rendered = tool.outputRender(args, value);
          if (Array.isArray(rendered)) content = rendered.map(block => safeJsonValue(block)).filter(Boolean);
          else if (typeof rendered === 'string') text = rendered;
        } catch (error) {
          addLog('warn', `插件 ${name} 工具 ${tool.name} 的 output.render 失败：${error && error.message ? error.message : error}`);
        }
      }
      if (!text && content.length) {
        text = content.map(block => (block && typeof block.text === 'string' ? block.text : '')).filter(Boolean).join('\n');
      }
      if (!text) {
        if (typeof value === 'string') text = value;
        else {
          try { text = JSON.stringify(safeValue); } catch (error) { text = String(safeValue); }
        }
      }
      try {
        const post = ((instance.hooks && instance.hooks.get('tools/post-execute')) || []).slice();
        post.forEach(listener => {
          try { listener({...call, result: safeValue}); } catch (error) { /* ignore */ }
        });
      } catch (error) { /* ignore */ }
      return {ok: true, value: safeValue, text: String(text || '').slice(0, 200000), content};
    } catch (error) {
      clearTimeout(timer);
      return {
        ok: false,
        error: {
          code: error && error.code ? error.code : 'E_PLUGIN_TOOL_FAILED',
          message: error && error.message ? error.message : String(error),
          details: {plugin: name, tool: tool.name}
        }
      };
    }
  };

  const disposeAll = () => {
    for (const name of Array.from(instances.keys())) unloadInstance(name);
  };

  return {
    dataDir,
    pluginsRoot,
    registryFile,
    ready: ensureReady,
    list,
    install,
    setEnabled,
    remove,
    invokeTool,
    disposeAll,
    getLogs: () => logs.slice(),
    // 供测试/诊断使用
    _internal: {records, instances, parsePluginSource, extractTarGz, parseSimpleYaml}
  };
};

module.exports = {
  createPluginManager,
  parsePluginSource,
  normalizeToolParameters,
  normalizeToolDefinition,
  slugifyTool,
  extractTarGz,
  parseSimpleYaml,
  DEFAULT_REGISTRY,
  toErrorPayload
};