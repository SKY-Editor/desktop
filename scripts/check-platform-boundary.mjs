// 平台边界守卫：共享界面源码里不允许直接引用桌面壳注入的全局对象。
// 唯一例外是 scratch-gui/src/platform/host.js —— 那里负责把差异收口。
//
// 用法：node desktop/scripts/check-platform-boundary.mjs

import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const sharedRoot = path.resolve(here, '../../scratch-gui/src');
const allowedFiles = new Set([
  path.join(sharedRoot, 'platform', 'host.js')
]);

const forbidden = [
  {pattern: /window\.EditorPreload/g, name: 'window.EditorPreload'},
  {pattern: /window\.PromptsPreload/g, name: 'window.PromptsPreload'},
  {pattern: /window\.SkyWindowControls/g, name: 'window.SkyWindowControls'}
];

const collect = (dir, result) => {
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    if (entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collect(full, result);
    } else if (/\.(js|jsx|mjs)$/.test(entry.name)) {
      result.push(full);
    }
  }
  return result;
};

const files = collect(sharedRoot, []);
const violations = [];

for (const file of files) {
  if (allowedFiles.has(file)) continue;
  const source = fs.readFileSync(file, 'utf8');
  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    for (const rule of forbidden) {
      rule.pattern.lastIndex = 0;
      if (rule.pattern.test(lines[i])) {
        violations.push({
          file: path.relative(path.resolve(here, '../..'), file),
          line: i + 1,
          name: rule.name,
          text: lines[i].trim()
        });
      }
    }
  }
}

if (violations.length === 0) {
  console.log(`平台边界检查通过：扫描 ${files.length} 个共享界面文件，未发现桌面全局直连。`);
  process.exit(0);
}

console.error(`平台边界检查失败：发现 ${violations.length} 处共享界面直接引用桌面全局。`);
for (const v of violations) {
  console.error(`  ${v.file}:${v.line}  ${v.name}  ${v.text}`);
}
console.error('请改用 scratch-gui/src/platform/host.js 里的 getDesktopBridge()/isDesktop()。');
process.exit(1);
