/**
 * 版本同步脚本：编辑器所有正式版本号只认 scratch-gui/src/lib/brand.js。
 * 构建桌面壳前运行，把品牌版本写入：
 *  - desktop/package.json / package-lock.json 的 semver 核心版本（安装包与系统条目使用）
 *  - desktop/src-main/app-version.json（原生关于页使用完整展示版本）
 * 这样安装器、系统“应用和功能”、桌面关于页不会再各自写死版本。
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(desktopRoot, '..');
const brandPath = path.join(repoRoot, 'scratch-gui', 'src', 'lib', 'brand.js');

const source = fs.readFileSync(brandPath, 'utf8');
const match = source.match(/APP_VERSION\s*:\s*['"]([^'"]+)['"]/);
if (!match) {
    throw new Error(`无法从 ${brandPath} 读取 APP_VERSION`);
}
const displayVersion = match[1].trim();
const numericMatch = displayVersion.match(/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/);
if (!numericMatch) {
    throw new Error(`APP_VERSION 中没有可用的 semver 数字版本：${displayVersion}`);
}
const numericVersion = numericMatch[1];

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJson = (file, data) => fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);

const packagePath = path.join(desktopRoot, 'package.json');
const packageData = readJson(packagePath);
if (packageData.version !== numericVersion) {
    packageData.version = numericVersion;
    writeJson(packagePath, packageData);
}

const lockPath = path.join(desktopRoot, 'package-lock.json');
if (fs.existsSync(lockPath)) {
    const lockData = readJson(lockPath);
    if (lockData.version !== numericVersion) lockData.version = numericVersion;
    if (lockData.packages && lockData.packages[''] && lockData.packages[''].version !== numericVersion) {
        lockData.packages[''].version = numericVersion;
    }
    writeJson(lockPath, lockData);
}

const appVersionPath = path.join(desktopRoot, 'src-main', 'app-version.json');
writeJson(appVersionPath, {
    display: displayVersion,
    numeric: numericVersion
});

// 自定义安装器也使用同一份品牌版本，避免首页/摘要写死 1.16.0 或“测试版”。
const installerRoot = path.join(desktopRoot, 'installer-ui');
const installerPackagePath = path.join(installerRoot, 'package.json');
if (fs.existsSync(installerPackagePath)) {
    const installerPackage = readJson(installerPackagePath);
    installerPackage.version = numericVersion;
    writeJson(installerPackagePath, installerPackage);

    const installerLockPath = path.join(installerRoot, 'package-lock.json');
    if (fs.existsSync(installerLockPath)) {
        const installerLock = readJson(installerLockPath);
        installerLock.version = numericVersion;
        if (installerLock.packages && installerLock.packages['']) {
            installerLock.packages[''].version = numericVersion;
        }
        writeJson(installerLockPath, installerLock);
    }

    const corePath = path.join(installerRoot, 'payload', 'SKYEditor-Setup-core.exe');
    const expectedBytes = fs.existsSync(corePath) ? fs.statSync(corePath).size : 0;
    writeJson(path.join(installerRoot, 'payload', 'manifest.json'), {
        version: numericVersion,
        displayVersion,
        expectedBytes
    });
}

console.log(`版本已同步：${displayVersion}（semver ${numericVersion}）`);
console.log(`  ${path.relative(repoRoot, packagePath)}`);
console.log(`  ${path.relative(repoRoot, appVersionPath)}`);
