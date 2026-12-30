// SKYEditor R46 — 第三方插件宿主 / DSH Cordis 兼容层 Node 集成测试
// 运行：node --test desktop/test/plugin-manager.test.cjs
// 所有临时文件都放在 E:\豆包下载\_agent_ui_audit 下，并在结束时清理。

'use strict';

const {test, after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const {
  createPluginManager,
  parsePluginSource,
  normalizeToolParameters,
  normalizeToolDefinition,
  slugifyTool,
  extractTarGz,
  parseSimpleYaml,
  DEFAULT_REGISTRY
} = require('../src-main/plugin-manager.js');

const TEST_BASE = 'E:\\豆包下载\\_agent_ui_audit\\r46';
const TEMP_ROOT = path.join(TEST_BASE, `tmp-pm-test-${process.pid}-${Date.now()}`);
fs.mkdirSync(TEMP_ROOT, {recursive: true});

after(() => {
  try { fs.rmSync(TEMP_ROOT, {recursive: true, force: true}); } catch (error) { /* ignore */ }
});

const writeFile = (file, content) => {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, content, 'utf8');
};

const writeJson = (file, value) => writeFile(file, JSON.stringify(value, null, 2));

const makeTempDir = label => {
  const dir = path.join(TEMP_ROOT, label);
  fs.mkdirSync(dir, {recursive: true});
  return dir;
};

/* ── 构造测试插件目录 ───────────────────────────────────── */

const ESM_PLUGIN_SOURCE = `export const inject = ['tools'];
export function apply(ctx, config) {
  ctx.logger.info('fixture loaded', {prefix: config.prefix});
  ctx.tools.register({
    name: 'echo_text',
    description: '原样返回文本',
    parameters: {
      text: {type: 'string', required: true, description: '要返回的文本'},
      meta: {type: 'json', description: '任意 JSON'}
    },
    execute(args, exec) {
      return {echoed: \`\${config.prefix || 'echo'}:\${args.text}\`, sessionId: exec.sessionId || ''};
    }
  });
  ctx.tools.register({
    name: 'sum_numbers',
    description: '计算两个数字之和',
    parameters: {
      type: 'object',
      properties: {a: {type: 'number'}, b: {type: 'number'}},
      required: ['a', 'b']
    },
    execute: ({a, b}) => a + b
  });
  ctx.skills.register({name: 'demo-skill', description: '演示技能'});
  ctx.on('tools/pre-execute', (call, next) => {
    if (call.args && call.args.blocked) return {kind: 'deny', reason: '被权限钩子拒绝'};
    return next();
  });
}
`;

const createEsmPluginDir = (root) => {
  writeJson(path.join(root, 'package.json'), {
    name: 'dsh-test-tools',
    version: '1.0.0',
    description: 'R46 测试插件',
    type: 'module',
    main: 'lib/index.js',
    exports: {'.': {default: './lib/index.js'}},
    dsh: {
      title: '测试工具集',
      bundle: {patch: './cordis.patch.yml'}
    }
  });
  writeFile(path.join(root, 'cordis.patch.yml'), [
    '# test patch',
    '- insert:',
    '    - id: dsh-test-tools',
    '      name: "./lib/index.js"',
    '      config:',
    '        prefix: pong'
  ].join('\n'));
  writeFile(path.join(root, 'lib/index.js'), ESM_PLUGIN_SOURCE);
  return root;
};

const createCjsPluginDir = root => {
  writeJson(path.join(root, 'package.json'), {
    name: 'dsh-cjs-demo',
    version: '0.2.0',
    main: 'index.js',
    dsh: {title: 'CJS 插件'}
  });
  writeFile(path.join(root, 'index.js'), `module.exports = {
  apply(ctx) {
    ctx.tools.register({
      name: 'hello',
      description: 'say hello',
      parameters: {who: {type: 'string', required: true}},
      execute({who}) { return 'hello ' + who; }
    });
  }
};
`);
  return root;
};

const createUnsupportedInjectDir = root => {
  writeJson(path.join(root, 'package.json'), {
    name: 'dsh-web-only',
    version: '1.0.0',
    type: 'module',
    main: 'index.js'
  });
  writeFile(path.join(root, 'index.js'), `export const inject = ['webServer', 'connection'];
export function apply() {
  throw new Error('不应被调用：声明了未支持的必需服务');
}
`);
  return root;
};

/* ── 极简 tar 打包（用于 npm tarball 测试） ────────────────── */

const tarHeader = (name, size, type) => {
  const buf = Buffer.alloc(512);
  buf.write(name, 0, 100, 'utf8');
  buf.write('0000644\0', 100, 8, 'ascii');
  buf.write('0000000\0', 108, 8, 'ascii');
  buf.write('0000000\0', 116, 8, 'ascii');
  buf.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii');
  buf.write('00000000000\0', 136, 12, 'ascii');
  buf.fill(0x20, 148, 156);
  buf.write(type, 156, 1, 'ascii');
  buf.write('ustar\0', 257, 6, 'ascii');
  buf.write('00', 263, 2, 'ascii');
  let sum = 0;
  for (let i = 0; i < 512; i += 1) sum += buf[i];
  buf.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
  return buf;
};

const buildTar = entries => {
  const chunks = [];
  for (const entry of entries) {
    const data = entry.type === '5' ? Buffer.alloc(0) : Buffer.from(entry.content || '', 'utf8');
    chunks.push(tarHeader(entry.name, data.length, entry.type || '0'));
    if (data.length) {
      chunks.push(data);
      const pad = (512 - (data.length % 512)) % 512;
      if (pad) chunks.push(Buffer.alloc(pad));
    }
  }
  chunks.push(Buffer.alloc(1024));
  return Buffer.concat(chunks);
};

/* ── 测试 ─────────────────────────────────────────────────── */

test('R46 工具：来源解析、schema 规范化、slug 与 YAML 解析', () => {
  assert.deepEqual(parsePluginSource('dsh-3d-whale-pet'), {
    kind: 'npm', source: 'dsh-3d-whale-pet', packageName: 'dsh-3d-whale-pet', version: '', registry: DEFAULT_REGISTRY
  });
  const scoped = parsePluginSource('@scope/sky-plugin@1.2.3', 'https://registry.example.test/');
  assert.equal(scoped.kind, 'npm');
  assert.equal(scoped.packageName, '@scope/sky-plugin');
  assert.equal(scoped.version, '1.2.3');
  assert.equal(scoped.registry, 'https://registry.example.test');

  const gh = parsePluginSource('https://github.com/owner/repo.git#v1.0');
  assert.equal(gh.kind, 'github');
  assert.equal(gh.owner, 'owner');
  assert.equal(gh.repo, 'repo');
  assert.equal(gh.ref, 'v1.0');
  assert.equal(gh.cloneUrl, 'https://github.com/owner/repo.git');
  assert.equal(parsePluginSource('github:owner/repo').kind, 'github');
  assert.equal(parsePluginSource('owner/repo').kind, 'github');

  const local = parsePluginSource('E:\\plugins\\demo');
  assert.equal(local.kind, 'local');
  assert.equal(local.path, path.resolve('E:\\plugins\\demo'));
  assert.throws(() => parsePluginSource(''), /请输入/);
  assert.throws(() => parsePluginSource('https://gitlab.com/a/b'), /仅支持 github\.com/);
  assert.throws(() => parsePluginSource('https://github.com/owner/repo#-bad'), /分支或标签/);
  assert.throws(() => parsePluginSource('dsh-plugin@bad version'), /有效的 npm/);

  const jsonSchema = normalizeToolParameters({
    type: 'object',
    properties: {q: {type: 'string', enum: ['a', 'b']}},
    required: ['q', 'missing']
  });
  assert.deepEqual(jsonSchema, {
    type: 'object',
    properties: {q: {type: 'string', enum: ['a', 'b']}},
    required: ['q']
  });
  const dsl = normalizeToolParameters({
    text: {type: 'string', required: true, description: '文本'},
    count: {type: 'integer', minimum: 1},
    payload: {type: 'json'}
  });
  assert.equal(dsl.type, 'object');
  assert.deepEqual(dsl.required, ['text']);
  assert.equal(dsl.properties.text.type, 'string');
  assert.equal(dsl.properties.text.required, undefined);
  assert.equal(dsl.properties.count.minimum, 1);
  assert.equal(dsl.properties.payload.type, undefined);
  assert.deepEqual(normalizeToolParameters(null), {type: 'object', properties: {}});

  const def = normalizeToolDefinition('dsh-test-tools', {
    name: 'echo_text',
    description: '原样返回',
    parameters: {text: {type: 'string', required: true}},
    execute: () => 'ok'
  });
  assert.match(def.slug, /^echo_text_[0-9a-f]{6}$/);
  assert.equal(def.slug, slugifyTool('dsh-test-tools', 'echo_text'));
  assert.notEqual(slugifyTool('a', 'echo_text'), slugifyTool('b', 'echo_text'));
  assert.doesNotMatch(slugifyTool('a', 'hello world!!'), /__/);
  assert.match(slugifyTool('a', '123'), /^t_123_/);
  assert.throws(() => normalizeToolDefinition('a', {name: 'bad name', execute: () => {}}), /工具名称不合法/);
  assert.throws(() => normalizeToolDefinition('a', {name: 'x'}), /缺少 execute/);

  const patch = parseSimpleYaml([
    '# comment',
    '- insert:',
    '    - id: dsh-whale',
    '      name: "./lib/index.js"',
    '      config:',
    '        prefix: pong',
    '        count: 3',
    '        enabled: true'
  ].join('\n'));
  assert.equal(Array.isArray(patch), true);
  assert.deepEqual(patch[0].insert[0], {
    id: 'dsh-whale',
    name: './lib/index.js',
    config: {prefix: 'pong', count: 3, enabled: true}
  });
});

test('R46 tar 解包：支持 package/、./package/ 前缀并拒绝越界路径', () => {
  const tarA = buildTar([
    {name: 'package/package.json', content: '{"name":"a"}', type: '0'},
    {name: 'package/lib/index.js', content: 'export default 1;', type: '0'}
  ]);
  const destA = makeTempDir('tar-a');
  extractTarGz(zlib.gzipSync(tarA), destA);
  assert.equal(fs.readFileSync(path.join(destA, 'package.json'), 'utf8'), '{"name":"a"}');
  assert.equal(fs.readFileSync(path.join(destA, 'lib', 'index.js'), 'utf8'), 'export default 1;');

  const tarB = buildTar([
    {name: './', type: '5'},
    {name: './package/', type: '5'},
    {name: './package/package.json', content: '{"name":"b"}', type: '0'},
    {name: './package/lib/index.js', content: 'export default 2;', type: '0'}
  ]);
  const destB = makeTempDir('tar-b');
  extractTarGz(zlib.gzipSync(tarB), destB);
  assert.equal(fs.readFileSync(path.join(destB, 'package.json'), 'utf8'), '{"name":"b"}');
  assert.equal(fs.readFileSync(path.join(destB, 'lib', 'index.js'), 'utf8'), 'export default 2;');

  const malicious = buildTar([{name: '../evil.txt', content: 'x', type: '0'}]);
  assert.throws(
    () => extractTarGz(malicious, makeTempDir('tar-evil')),
    error => error.code === 'E_PLUGIN_EXTRACT_FAILED'
  );
  assert.equal(fs.existsSync(path.join(TEMP_ROOT, 'evil.txt')), false);
});

test('R46 本地插件端到端：安装、加载、调用、权限钩子、启停、重启恢复与移除', async () => {
  const sourceDir = createEsmPluginDir(makeTempDir('src-esm'));
  // 嵌套文件与 .git 目录：验证纯 Node 递归复制（不使用 fs.cpSync）并跳过 .git
  fs.mkdirSync(path.join(sourceDir, '.git'), {recursive: true});
  writeFile(path.join(sourceDir, '.git', 'config'), '[core]\n');
  const blob = Buffer.alloc(8192);
  for (let i = 0; i < blob.length; i += 1) blob[i] = (i * 37) % 256;
  fs.mkdirSync(path.join(sourceDir, 'assets', 'nested'), {recursive: true});
  fs.writeFileSync(path.join(sourceDir, 'assets', 'nested', 'blob.bin'), blob);
  writeFile(path.join(sourceDir, 'assets', 'nested', '说明.txt'), '嵌套资源');
  const dataDir = makeTempDir('data-esm');
  const manager = createPluginManager({dataDir});
  try {
    const result = await manager.install({input: sourceDir});
    assert.equal(result.ok, true);
    assert.equal(result.plugin.name, 'dsh-test-tools');
    assert.equal(result.plugin.title, '测试工具集');
    assert.equal(result.plugin.version, '1.0.0');
    assert.equal(result.plugin.sourceKind, 'local');
    assert.equal(result.plugin.enabled, true);
    assert.equal(result.plugin.error, '');
    assert.equal(result.plugin.tools.length, 2);
    assert.equal(result.plugin.skills.length, 1);
    assert.equal(result.plugin.skills[0].name, 'demo-skill');
    const echoTool = result.plugin.tools.find(tool => tool.name === 'echo_text');
    assert.ok(echoTool);
    assert.match(echoTool.slug, /^echo_text_[0-9a-f]{6}$/);
    assert.deepEqual(echoTool.inputSchema.required, ['text']);
    assert.equal(echoTool.inputSchema.properties.meta.type, undefined);
    assert.equal(result.plugins.length, 1);
    assert.equal(fs.existsSync(manager.registryFile), true);
    const installedDirName = 'dsh-test-tools-' + require('crypto').createHash('sha1').update('dsh-test-tools').digest('hex').slice(0, 8);
    const installedDirPath = path.join(manager.pluginsRoot, installedDirName);
    assert.equal(fs.existsSync(installedDirPath), true);
    assert.equal(fs.existsSync(path.join(installedDirPath, '.git')), false);
    assert.deepEqual(fs.readFileSync(path.join(installedDirPath, 'assets', 'nested', 'blob.bin')), blob);
    assert.equal(fs.readFileSync(path.join(installedDirPath, 'assets', 'nested', '说明.txt'), 'utf8'), '嵌套资源');

    const echoed = await manager.invokeTool({
      name: 'dsh-test-tools',
      tool: 'echo_text',
      args: {text: '你好'},
      sessionId: 'sess-1',
      toolCallId: 'call-1'
    });
    assert.equal(echoed.ok, true);
    assert.deepEqual(echoed.value, {echoed: 'pong:你好', sessionId: 'sess-1'});
    assert.match(echoed.text, /pong:你好/);

    const summed = await manager.invokeTool({name: 'dsh-test-tools', tool: 'sum_numbers', args: {a: 2, b: 3}});
    assert.equal(summed.ok, true);
    assert.equal(summed.value, 5);
    assert.equal(summed.text, '5');

    // 用 slug 也能定位工具
    const bySlug = await manager.invokeTool({name: 'dsh-test-tools', tool: echoTool.slug, args: {text: 'slug'}});
    assert.equal(bySlug.ok, true);
    assert.equal(bySlug.value.echoed, 'pong:slug');

    // tools/pre-execute 权限钩子拒绝
    const denied = await manager.invokeTool({name: 'dsh-test-tools', tool: 'echo_text', args: {text: 'x', blocked: true}});
    assert.equal(denied.ok, false);
    assert.equal(denied.error.code, 'E_PLUGIN_DENIED');
    assert.match(denied.error.message, /权限钩子拒绝/);

    await assert.rejects(
      () => manager.invokeTool({name: 'dsh-test-tools', tool: 'missing', args: {}}),
      error => error.code === 'E_PLUGIN_TOOL_NOT_FOUND'
    );

    const disabled = await manager.setEnabled('dsh-test-tools', false);
    assert.equal(disabled.ok, true);
    assert.equal(disabled.plugin.enabled, false);
    assert.equal(disabled.plugin.error, '');
    assert.equal(manager._internal.instances.has('dsh-test-tools'), false);
    await assert.rejects(
      () => manager.invokeTool({name: 'dsh-test-tools', tool: 'echo_text', args: {text: 'x'}}),
      error => error.code === 'E_PLUGIN_DISABLED'
    );

    const savedAfterDisable = JSON.parse(fs.readFileSync(manager.registryFile, 'utf8'));
    assert.equal(savedAfterDisable.length, 1);
    assert.equal(savedAfterDisable[0].enabled, false);

    const enabled = await manager.setEnabled('dsh-test-tools', true);
    assert.equal(enabled.ok, true);
    assert.equal(enabled.plugin.enabled, true);
    assert.equal(enabled.plugin.tools.length, 2);
    const again = await manager.invokeTool({name: 'dsh-test-tools', tool: 'sum_numbers', args: {a: 10, b: 5}});
    assert.equal(again.value, 15);

    manager.disposeAll();
    assert.equal(manager._internal.instances.size, 0);

    // 重启恢复：新管理器实例从 installed.json + 插件目录重新加载
    const restarted = createPluginManager({dataDir});
    try {
      const list = await (restarted.ready().then(() => restarted.list()));
      assert.equal(list.length, 1);
      assert.equal(list[0].name, 'dsh-test-tools');
      assert.equal(list[0].enabled, true);
      assert.equal(list[0].tools.length, 2);
      const afterRestart = await restarted.invokeTool({name: 'dsh-test-tools', tool: 'echo_text', args: {text: '重启'}});
      assert.equal(afterRestart.value.echoed, 'pong:重启');

      const removed = await restarted.remove('dsh-test-tools');
      assert.equal(removed.ok, true);
      assert.deepEqual(removed.plugins, []);
      assert.deepEqual(JSON.parse(fs.readFileSync(restarted.registryFile, 'utf8')), []);
      const pluginDirs = fs.readdirSync(restarted.pluginsRoot);
      assert.equal(pluginDirs.includes('dsh-test-tools-' + require('crypto').createHash('sha1').update('dsh-test-tools').digest('hex').slice(0, 8)), false);
      await assert.rejects(
        () => restarted.invokeTool({name: 'dsh-test-tools', tool: 'echo_text', args: {text: 'x'}}),
        error => error.code === 'E_PLUGIN_NOT_FOUND'
      );
    } finally {
      restarted.disposeAll();
    }
  } finally {
    manager.disposeAll();
  }
});

test('R46 CJS 插件与未支持 inject：CJS 正常加载；声明 webServer 入口跳过并保留兼容提示', async () => {
  const cjsSource = createCjsPluginDir(makeTempDir('src-cjs'));
  const webSource = createUnsupportedInjectDir(makeTempDir('src-web'));
  const dataDir = makeTempDir('data-mixed');
  const manager = createPluginManager({dataDir});
  try {
    const cjs = await manager.install({input: cjsSource});
    assert.equal(cjs.ok, true);
    assert.equal(cjs.plugin.name, 'dsh-cjs-demo');
    assert.equal(cjs.plugin.tools.length, 1);
    const hello = await manager.invokeTool({name: 'dsh-cjs-demo', tool: 'hello', args: {who: 'SKY'}});
    assert.equal(hello.ok, true);
    assert.equal(hello.value, 'hello SKY');
    assert.equal(hello.text, 'hello SKY');

    const web = await manager.install({input: webSource});
    assert.equal(web.ok, true);
    assert.equal(web.plugin.name, 'dsh-web-only');
    assert.equal(web.plugin.enabled, true);
    assert.equal(web.plugin.error, '');
    assert.equal(web.plugin.tools.length, 0);
    assert.equal(web.plugin.warnings.length, 1);
    assert.match(web.plugin.warnings[0], /webServer/);
    assert.match(web.plugin.warnings[0], /connection/);
    await assert.rejects(
      () => manager.invokeTool({name: 'dsh-web-only', tool: 'anything', args: {}}),
      error => error.code === 'E_PLUGIN_TOOL_NOT_FOUND'
    );
    assert.equal(manager.list().length, 2);
  } finally {
    manager.disposeAll();
  }
});

test('R46 npm 包安装：请求 registry 元数据、下载 tarball、解包并加载；失败时回滚', async () => {
  const tar = buildTar([
    {name: 'package/', type: '5'},
    {name: 'package/package.json', content: JSON.stringify({
      name: 'dsh-npm-demo',
      version: '1.0.0',
      type: 'module',
      main: 'lib/index.js',
      dsh: {title: 'NPM 演示插件'}
    }), type: '0'},
    {name: 'package/lib/index.js', content: `export function apply(ctx) {
  ctx.tools.register({
    name: 'ping',
    description: 'ping',
    parameters: {target: {type: 'string', required: true}},
    execute: ({target}) => 'pong:' + target
  });
}
`, type: '0'}
  ]);
  const tgz = zlib.gzipSync(tar);
  const requested = [];
  const fetchImpl = async url => {
    requested.push(url);
    if (url === 'https://registry.example.test/dsh-npm-demo/1.0.0') {
      return new Response(JSON.stringify({
        name: 'dsh-npm-demo',
        version: '1.0.0',
        dist: {tarball: 'https://cdn.example.test/dsh-npm-demo-1.0.0.tgz'}
      }), {status: 200, headers: {'content-type': 'application/json'}});
    }
    if (url === 'https://cdn.example.test/dsh-npm-demo-1.0.0.tgz') {
      return new Response(tgz, {status: 200, headers: {'content-type': 'application/octet-stream'}});
    }
    return new Response('not found', {status: 404});
  };
  const dataDir = makeTempDir('data-npm');
  const manager = createPluginManager({dataDir, fetchImpl});
  try {
    const result = await manager.install({input: 'dsh-npm-demo@1.0.0', registry: 'https://registry.example.test/'});
    assert.equal(result.ok, true);
    assert.equal(result.plugin.name, 'dsh-npm-demo');
    assert.equal(result.plugin.title, 'NPM 演示插件');
    assert.equal(result.plugin.sourceKind, 'npm');
    assert.equal(result.plugin.source, 'dsh-npm-demo@1.0.0');
    assert.equal(result.plugin.tools.length, 1);
    assert.deepEqual(requested.slice(0, 2), [
      'https://registry.example.test/dsh-npm-demo/1.0.0',
      'https://cdn.example.test/dsh-npm-demo-1.0.0.tgz'
    ]);
    const ping = await manager.invokeTool({name: 'dsh-npm-demo', tool: 'ping', args: {target: 'npm'}});
    assert.equal(ping.ok, true);
    assert.equal(ping.value, 'pong:npm');
    assert.equal(manager.list().length, 1);

    // 不存在的包：404 报错且不留下记录/目录
    await assert.rejects(
      () => manager.install({input: 'dsh-missing@1.0.0', registry: 'https://registry.example.test'}),
      error => error.code === 'E_PLUGIN_DOWNLOAD_FAILED'
    );
    assert.equal(manager.list().length, 1);
    assert.equal(fs.readdirSync(manager.pluginsRoot).length, 1);

    // 无效插件（缺入口）安装失败后回滚，不写入 installed.json
    const invalidDir = makeTempDir('src-invalid');
    writeJson(path.join(invalidDir, 'package.json'), {name: 'dsh-invalid', version: '1.0.0'});
    await assert.rejects(
      () => manager.install({input: invalidDir}),
      error => error.code === 'E_PLUGIN_INVALID'
    );
    assert.equal(manager.list().some(item => item.name === 'dsh-invalid'), false);
    assert.equal(fs.readdirSync(manager.pluginsRoot).length, 1);
    assert.equal(JSON.parse(fs.readFileSync(manager.registryFile, 'utf8')).some(item => item.name === 'dsh-invalid'), false);
  } finally {
    manager.disposeAll();
  }
});

test('R46 GitHub 克隆与运行依赖：通过注入 execFileImpl 校验命令参数、.git 清理与依赖失败回滚', async () => {
  const processCalls = [];
  const githubPluginSource = `export function apply(ctx) {
  ctx.tools.register({
    name: 'gh_ping',
    description: 'github plugin ping',
    parameters: {type: 'object', properties: {}},
    execute: () => 'gh-pong'
  });
}
`;
  const fakeGitExec = (file, args, options, cb) => {
    processCalls.push({file, args, cwd: options && options.cwd});
    if (/git(\.exe)?$/i.test(file)) {
      const stage = args[args.length - 1];
      fs.mkdirSync(path.join(stage, '.git'), {recursive: true});
      writeFile(path.join(stage, '.git', 'HEAD'), 'ref: refs/heads/main\n');
      writeJson(path.join(stage, 'package.json'), {
        name: 'dsh-gh-demo',
        version: '2.0.0',
        type: 'module',
        main: 'index.js',
        dsh: {title: 'GitHub 演示插件'}
      });
      writeFile(path.join(stage, 'index.js'), githubPluginSource);
      cb(null, 'cloned', '');
      return;
    }
    cb(null, '', '');
  };
  const dataDir = makeTempDir('data-gh');
  const manager = createPluginManager({dataDir, execFileImpl: fakeGitExec});
  try {
    const result = await manager.install({input: 'https://github.com/owner/repo#dev'});
    assert.equal(result.ok, true);
    assert.equal(result.plugin.name, 'dsh-gh-demo');
    assert.equal(result.plugin.sourceKind, 'github');
    assert.equal(result.plugin.title, 'GitHub 演示插件');
    assert.equal(result.plugin.tools.length, 1);
    const gitCall = processCalls.find(call => /git(\.exe)?$/i.test(call.file));
    assert.ok(gitCall);
    assert.deepEqual(gitCall.args.slice(0, 5), ['clone', '--depth', '1', '--no-tags', '--branch']);
    assert.equal(gitCall.args[5], 'dev');
    assert.equal(gitCall.args[6], 'https://github.com/owner/repo.git');
    const ping = await manager.invokeTool({name: 'dsh-gh-demo', tool: 'gh_ping', args: {}});
    assert.equal(ping.ok, true);
    assert.equal(ping.value, 'gh-pong');
    const installedGit = path.join(manager.pluginsRoot, fs.readdirSync(manager.pluginsRoot)[0]);
    assert.equal(fs.existsSync(path.join(installedGit, '.git')), false);
  } finally {
    manager.disposeAll();
  }

  // 运行依赖：带 dependencies 的插件先调用 npm install；注入失败时回滚
  const depSource = makeTempDir('src-dep');
  writeJson(path.join(depSource, 'package.json'), {
    name: 'dsh-dep-demo',
    version: '1.0.0',
    main: 'index.js',
    dependencies: {'left-pad': '^1.3.0'}
  });
  writeFile(path.join(depSource, 'index.js'), 'module.exports = { apply(ctx) { ctx.tools.register({ name: "noop", description: "noop", parameters: {}, execute: () => 1 }); } };\n');
  const npmCalls = [];
  const dataDir2 = makeTempDir('data-dep-ok');
  const okManager = createPluginManager({
    dataDir: dataDir2,
    execFileImpl: (file, args, options, cb) => { npmCalls.push({file, args, options}); cb(null, '', ''); }
  });
  try {
    const ok = await okManager.install({input: depSource});
    assert.equal(ok.ok, true);
    assert.equal(ok.plugin.name, 'dsh-dep-demo');
    assert.equal(npmCalls.length, 1);
    assert.match(npmCalls[0].file, /npm(\.cmd)?$/i);
    assert.deepEqual(npmCalls[0].args.slice(0, 3), ['install', '--omit=dev', '--ignore-scripts']);
    assert.equal(npmCalls[0].options.env.npm_config_cache, path.join(dataDir2, 'npm-cache'));
    assert.equal(fs.existsSync(path.join(okManager.pluginsRoot, fs.readdirSync(okManager.pluginsRoot)[0], 'package.json')), true);
  } finally {
    okManager.disposeAll();
  }

  const dataDir3 = makeTempDir('data-dep-fail');
  const failManager = createPluginManager({
    dataDir: dataDir3,
    execFileImpl: (file, args, options, cb) => cb(new Error('npm install exited 1'), '', 'E404 left-pad not found')
  });
  try {
    await assert.rejects(
      () => failManager.install({input: depSource}),
      error => error.code === 'E_PLUGIN_DEPENDENCY_FAILED' && /E404 left-pad not found/.test(error.message)
    );
    assert.deepEqual(failManager.list(), []);
    assert.deepEqual(fs.readdirSync(failManager.pluginsRoot), []);
  } finally {
    failManager.disposeAll();
  }
});