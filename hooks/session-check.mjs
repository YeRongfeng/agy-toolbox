import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

/**
 * 极速只读 SessionStart 钩子（零联网、零写盘、<30ms）：
 * 仅在检测到官方自动更新将中文汉化覆盖回英文原版时，通过 user_markdown 输出柔和提醒。
 */

function inspectAsarQuick(asarPath) {
  const fd = fs.openSync(asarPath, 'r');
  try {
    const pre = Buffer.alloc(16);
    fs.readSync(fd, pre, 0, 16, 0);
    const headerSize = pre.readUInt32LE(12);
    if (!headerSize || headerSize > 16 * 1024 * 1024) return null;
    const hBuf = Buffer.alloc(headerSize);
    fs.readSync(fd, hBuf, 0, headerSize, 16);
    const header = JSON.parse(hBuf.toString('utf8'));
    const dataStart = 16 + ((headerSize + 3) & ~3);

    const readEntry = (entry, maxBytes = 65536) => {
      if (!entry || entry.offset === undefined || !entry.size) return '';
      const len = Math.min(Number(entry.size), maxBytes);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, dataStart + Number(entry.offset));
      return buf.toString('utf8');
    };

    let version = '';
    const pkgEntry = header?.files?.['package.json'];
    if (pkgEntry) {
      try { version = JSON.parse(readEntry(pkgEntry, pkgEntry.size)).version || ''; } catch {}
    }

    const distFiles = header?.files?.dist?.files || {};
    const preloadEntry = distFiles['preload.js'];
    const menuEntry = distFiles['menu.js'];
    const preloadSize = Number(preloadEntry?.size || 0);
    const menuText = menuEntry ? readEntry(menuEntry, 32768) : '';
    const hasCjkMenu = /[\u4e00-\u9fff]{2,}/.test(menuText);
    const localized = hasCjkMenu || preloadSize > 250 * 1024;

    return { version, localized, preloadSize };
  } finally {
    fs.closeSync(fd);
  }
}

function main() {
  try {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const asarPath = path.join(localAppData, 'Programs', 'antigravity', 'resources', 'app.asar');
    const zhDir = path.join(os.homedir(), 'Antigravity-Chinese-Localization');
    if (!fs.existsSync(asarPath) || !fs.existsSync(zhDir)) {
      process.stdout.write('{}\n');
      return;
    }

    const info = inspectAsarQuick(asarPath);
    if (!info || info.localized) {
      process.stdout.write('{}\n');
      return;
    }

    const verLabel = info.version ? `v${info.version}` : '新版本';
    const output = {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: '',
            metadata: {
              user_markdown: `> 🔔 **检测到 Antigravity（${verLabel}）当前为官方英文原版**（可能刚完成自动更新覆盖了汉化）。点击左侧 **「AGY 维护中心」** 即可一键检查下载并排队恢复中文界面。`
            }
          }
        }
      ]
    };
    process.stdout.write(JSON.stringify(output) + '\n');
  } catch {
    process.stdout.write('{}\n');
  }
}

main();
