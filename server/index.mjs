import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT_DIR = path.resolve(__dirname, '..');
const APP_URI = 'ui://agy-toolbox/app.html';
const SERVER_INFO = { name: 'agy-toolbox', version: '1.4.0' };

const HOME = os.homedir();
const LOCAL_APPDATA = process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local');
const APPDATA = process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming');

function isValidDirPath(val) {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!trimmed) return false;
  // 拒绝未展开的 ${PLUGIN_DATA} / %VAR% 模板字符串
  if (/\$\{[^}]*\}|\$\{|%[^%]+%/.test(trimmed)) return false;
  return true;
}

const AGY_DIR = path.join(LOCAL_APPDATA, 'Programs', 'antigravity');
const AGY_EXE = path.join(AGY_DIR, 'Antigravity.exe');
const AGY_RES_DIR = path.join(AGY_DIR, 'resources');
const ASAR_PATH = path.join(AGY_RES_DIR, 'app.asar');
const ASAR_BAK_PATH = path.join(AGY_RES_DIR, 'app.asar.bak');
const CDP_PORT_FILE = path.join(APPDATA, 'Antigravity', 'DevToolsActivePort');

const GEMINI_DIR = isValidDirPath(process.env.GEMINI_HOME)
  ? path.resolve(process.env.GEMINI_HOME.trim())
  : path.join(HOME, '.gemini');
const PLUGINS_DIR = path.join(GEMINI_DIR, 'config', 'plugins');
const GLOBAL_MCP_CONFIG = path.join(GEMINI_DIR, 'config', 'mcp_config.json');
const ZH_DIR = path.join(HOME, 'Antigravity-Chinese-Localization');

const DATA_DIR = (() => {
  const arg = process.argv.find((a) => a.startsWith('--data-dir='));
  const argVal = arg ? arg.slice('--data-dir='.length) : '';
  const envVal = process.env.PLUGIN_DATA || '';
  const candidates = [
    isValidDirPath(argVal) ? argVal.trim() : null,
    isValidDirPath(envVal) ? envVal.trim() : null,
    path.join(GEMINI_DIR, 'antigravity', 'plugin_data', 'agy-toolbox'),
    path.join(os.tmpdir(), 'agy-toolbox-data')
  ].filter(Boolean);
  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      return dir;
    } catch {}
  }
  return os.tmpdir();
})();

const REGISTRY_FILE = path.join(DATA_DIR, 'registry.json');
const ARCHIVED_CACHE_FILE = path.join(DATA_DIR, 'archived-cache.json');
const PENDING_FILE = path.join(DATA_DIR, 'pending-apply.json');
const LAST_RESULT_FILE = path.join(DATA_DIR, 'last-apply-result.json');
const WATCHER_SCRIPT_PATH = path.join(DATA_DIR, 'apply-on-exit.ps1');
const WATCHER_VBS_PATH = path.join(DATA_DIR, 'apply-on-exit.vbs');
const WATCHER_LOG_PATH = path.join(DATA_DIR, 'apply-on-exit.log');
const WATCHER_TASK_NAME = 'AGYToolboxApplyOnExit';

const SHORTCUTS = [
  path.join(HOME, 'Desktop', 'Antigravity.lnk'),
  path.join(APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Antigravity.lnk')
];

const PS_UTF8_PRELUDE = '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $OutputEncoding = [System.Text.UTF8Encoding]::new($false); $ProgressPreference = "SilentlyContinue"; [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12';

const VALID_UPDATER_TYPES = new Set(['git_pull', 'repo_pull_and_run', 'clone_and_run', 'command', 'readonly']);
const VALID_VERSION_TYPES = new Set(['json', 'regex', 'git_sha']);

// ---------------- Default Seed Registry ----------------

function buildDefaultRegistry() {
  return {
    schemaVersion: 1,
    hiddenAutoIds: [],
    plugins: [
      {
        id: 'agy-capsule',
        name: 'agy-capsule',
        role: '窗口内置底栏/侧栏 HUD',
        suite: 'core',
        optional: false,
        repo: 'Lumidarin/agy-capsule',
        branch: 'main',
        versionSource: {
          type: 'json',
          localFile: '~/.gemini/config/plugins/agy-capsule/plugin.json',
          remoteFile: 'agy-capsule/plugin.json',
          field: 'version'
        },
        updater: {
          type: 'repo_pull_and_run',
          repoDir: '~/agy-capsule',
          postCommands: [
            {
              file: 'powershell.exe',
              args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', '{repoDir}/scripts/manage-plugin.ps1', '-Action', 'install', '-PluginsDirectory', '{pluginsDir}'],
              cwd: '{repoDir}'
            },
            {
              file: 'powershell.exe',
              args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', '{repoDir}/scripts/enable-cdp.ps1'],
              cwd: '{repoDir}'
            }
          ]
        }
      },
      {
        id: 'agy-memory',
        name: 'agy-memory',
        role: '跨会话轻量记忆黑板',
        suite: 'core',
        optional: false,
        repo: 'maxLWS/agy-memory',
        branch: 'main',
        versionSource: {
          type: 'json',
          localFile: '~/.gemini/config/plugins/agy-memory/plugin.json',
          remoteFile: 'plugin.json',
          field: 'version'
        },
        updater: {
          type: 'clone_and_run',
          postCommands: [
            { file: 'node', args: ['{repoDir}/scripts/install.mjs', 'install'] }
          ],
          verifyCommand: {
            file: 'node',
            args: ['{pluginsDir}/agy-memory/scripts/install.mjs', 'doctor']
          }
        }
      },
      {
        id: 'context-mode',
        name: 'context-mode',
        role: '单会话防上下文膨胀',
        suite: 'core',
        optional: false,
        repo: 'Domush/antigravity-plugin-context-mode',
        branch: 'main',
        versionSource: {
          type: 'json',
          localFile: '~/.gemini/config/plugins/context-mode/plugin.json',
          remoteFile: 'plugin.json',
          field: 'version'
        },
        updater: {
          type: 'git_pull',
          repoDir: '~/.gemini/config/plugins/context-mode',
          verifyCommand: {
            file: 'node',
            args: ['--test', 'tests/test_mcp.js', 'tests/test_store.js'],
            cwd: '{repoDir}'
          }
        }
      },
      {
        id: 'codex-castor',
        name: 'codex-castor',
        role: 'Codex 异步编排与监控（可选，需 Python 与 Codex CLI）',
        suite: 'optional',
        optional: true,
        repo: 'JAY201368/codex-castor',
        branch: 'main',
        versionSource: {
          type: 'regex',
          localFile: '~/.gemini/config/codex-castor/server.py',
          remoteFile: 'mcp/server.py',
          pattern: 'SERVER_VERSION\\s*=\\s*["\']([^"\']+)["\']'
        },
        updater: {
          type: 'clone_and_run',
          postCommands: [
            {
              file: '{pythonFromMcp:codex-castor}',
              args: [
                '{repoDir}/scripts/install.py',
                '--python', '{pythonFromMcp:codex-castor}',
                '--codex-bin', '{existingEnvFromMcp:codex-castor:CODEX_BIN}'
              ]
            }
          ],
          verifyCommand: {
            file: '{pythonFromMcp:codex-castor}',
            args: ['{repoDir}/scripts/doctor.py']
          },
          confirmBeforeUpdate: true,
          confirmWarning: '将拉取上游官方版 codex-castor 并运行安装与自检脚本（需本机已安装 Python 与 Codex CLI）；请确认当前没有正在运行的 Codex 任务，完成后刷新 MCP 生效。',
          excludeFromUpdateAll: true
        }
      }
    ]
  };
}

// ---------------- Utility Helpers ----------------

function quoteCmdArg(arg) {
  const s = String(arg ?? '');
  if (s === '') return '""';
  if (!/[\s"&|<>^()!%*]/.test(s)) return s;
  return '"' + s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"';
}

function buildBatchCommandLine(file, args) {
  const parts = [quoteCmdArg(file), ...(Array.isArray(args) ? args : []).map(quoteCmdArg)];
  return `"${parts.join(' ')}"`;
}

function execFileAsync(file, args, opts = {}) {
  return new Promise((resolve) => {
    const mergedEnv = opts.env ? { ...process.env, ...opts.env } : process.env;
    const isBatch = process.platform === 'win32' && /\.(cmd|bat)$/i.test(String(file || '').trim());
    const targetFile = isBatch ? (process.env.ComSpec || 'cmd.exe') : file;
    const targetArgs = isBatch ? ['/d', '/s', '/c', buildBatchCommandLine(file, args)] : (Array.isArray(args) ? args : []);
    const execOpts = {
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
      timeout: opts.timeout ?? 60000,
      cwd: opts.cwd,
      env: mergedEnv,
      ...(isBatch ? { windowsVerbatimArguments: true } : {})
    };
    try {
      execFile(targetFile, targetArgs, execOpts, (error, stdout, stderr) => {
        resolve({
          ok: !error,
          code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
          error: error ? error.message : ''
        });
      });
    } catch (syncErr) {
      const msg = syncErr instanceof Error ? syncErr.message : String(syncErr);
      resolve({ ok: false, code: 1, stdout: '', stderr: msg, error: msg });
    }
  });
}

function hasExecutableOnPath(names) {
  const pathEnv = process.env.PATH || process.env.Path || '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const name of names) {
      try {
        const full = path.join(dir, name);
        if (fs.existsSync(full) && fs.statSync(full).isFile()) return full;
      } catch {}
    }
  }
  return null;
}

function resolveNodeRuntime() {
  const onPath = hasExecutableOnPath(process.platform === 'win32' ? ['node.exe', 'node.cmd'] : ['node']);
  if (onPath) return { file: onPath, env: null };
  // Antigravity 客户端通过 agy-node.cmd / ELECTRON_RUN_AS_NODE=1 启动时，直接复用当前 Node/Electron 解释器
  return { file: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } };
}

function findAgyCli() {
  const onPath = hasExecutableOnPath(process.platform === 'win32' ? ['agy.exe', 'agy.cmd'] : ['agy']);
  if (onPath) return onPath;
  const fallback = path.join(LOCAL_APPDATA, 'agy', 'bin', 'agy.exe');
  if (fs.existsSync(fallback)) return fallback;
  return null;
}

async function tryEnableAgyPlugin(pluginId, logs) {
  const manifestPath = path.join(PLUGINS_DIR, pluginId, 'plugin.json');
  if (!fs.existsSync(manifestPath)) return { attempted: false, ok: false };
  const agyBin = findAgyCli();
  if (!agyBin) {
    logs.push(`提示：未检测到 agy CLI，请在 Antigravity 的 Plugins 面板中确认启用「${pluginId}」。`);
    return { attempted: false, ok: false };
  }
  const r = await execFileAsync(agyBin, ['plugin', 'enable', pluginId], { timeout: 15000 });
  if (r.ok) {
    logs.push(`已自动启用插件：agy plugin enable ${pluginId}`);
  } else {
    const detail = (r.stderr || r.stdout || r.error || '').trim();
    logs.push(`提示：自动启用「${pluginId}」未完成（${detail || '可稍后在 Plugins 面板手动开启'}）。`);
  }
  return { attempted: true, ok: r.ok };
}

function readJsonSafe(p) {
  if (!p || !fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}

// Only cache display metadata supplied by the agent.
function archivedString(value) {
  return typeof value === 'string' ? value.trim() || null : null;
}

function archivedTime(value) {
  const time = archivedString(value);
  return time && Number.isFinite(Date.parse(time)) ? time : null;
}

function normalizeArchivedItem(item) {
  const id = archivedString(item?.id);
  if (!id || id.length > 128) return null;
  return {
    id,
    title: archivedString(item.title) || '(无标题会话)',
    updateTime: archivedTime(item.updateTime),
    createTime: archivedTime(item.createTime),
    projectId: archivedString(item.projectId),
    tags: Array.isArray(item.tags) ? item.tags.map(archivedString).filter(Boolean) : []
  };
}

function normalizeArchivedCache({ items, totalConversations, syncedAt }) {
  const byId = new Map();
  for (const raw of Array.isArray(items) ? items : []) {
    const item = normalizeArchivedItem(raw);
    if (item) byId.set(item.id, item);
  }
  const timestamp = (item) => item.updateTime ? Date.parse(item.updateTime) : -Infinity;
  return {
    syncedAt: archivedTime(syncedAt),
    totalConversations: Number.isSafeInteger(totalConversations) && totalConversations >= 0 ? totalConversations : null,
    items: [...byId.values()].sort((a, b) => timestamp(b) - timestamp(a))
  };
}

function readArchivedCache() {
  return normalizeArchivedCache(readJsonSafe(ARCHIVED_CACHE_FILE) || {});
}

function writeArchivedCache({ items, totalConversations, syncedAt = new Date().toISOString() }) {
  const cache = normalizeArchivedCache({ items, totalConversations, syncedAt });
  const temp = `${ARCHIVED_CACHE_FILE}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(cache, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(temp, ARCHIVED_CACHE_FILE);
  } finally {
    fs.rmSync(temp, { force: true });
  }
  return cache;
}

function removeArchivedFromCache(conversationId) {
  const cache = readArchivedCache();
  const items = cache.items.filter((item) => item.id !== conversationId);
  // A single recovery does not change the last full sync time or overall count.
  return items.length === cache.items.length ? cache : writeArchivedCache({ ...cache, items });
}

function normalizeGitHubRepo(input) {
  if (!input) return null;
  let s = typeof input === 'object' ? String(input.url || '') : String(input);
  s = s.trim();
  if (!s) return null;
  const m = s.match(/(?:github\.com[:/])?([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?(?:[/?#].*)?$/i);
  if (m && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(m[1])) {
    return m[1].replace(/\.git$/i, '');
  }
  return null;
}

function expandPath(raw, ctx = {}) {
  if (!raw || typeof raw !== 'string') return '';
  let s = raw.trim();
  if (s === '~') s = HOME;
  else if (s.startsWith('~/') || s.startsWith('~\\')) s = path.join(HOME, s.slice(2));
  s = s
    .replace(/\{home\}/gi, HOME)
    .replace(/\{geminiDir\}/gi, GEMINI_DIR)
    .replace(/\{pluginsDir\}/gi, PLUGINS_DIR);
  if (ctx.repoDir) s = s.replace(/\{repoDir\}/gi, ctx.repoDir);
  if (ctx.pluginDir) s = s.replace(/\{pluginDir\}/gi, ctx.pluginDir);
  return path.normalize(s);
}

function readGlobalMcpServer(serverName) {
  const cfg = readJsonSafe(GLOBAL_MCP_CONFIG);
  return cfg?.mcpServers?.[serverName] || null;
}

function resolveTemplateString(raw, ctx = {}) {
  if (typeof raw !== 'string') return String(raw ?? '');
  let s = raw;
  // 模板路径与占位符展开
  s = s.replace(/\{pythonFromMcp:([^}]+)\}/g, (_, srv) => {
    const entry = readGlobalMcpServer(srv.trim());
    return entry?.command ? String(entry.command) : 'python';
  });
  s = s.replace(/\{envFromMcp:([^:}]+):([^}]+)\}/g, (_, srv, key) => {
    const entry = readGlobalMcpServer(srv.trim());
    const val = entry?.env?.[key.trim()];
    return val ? String(val) : '';
  });
  s = s.replace(/\{existingEnvFromMcp:([^:}]+):([^}]+)\}/g, (_, srv, key) => {
    const entry = readGlobalMcpServer(srv.trim());
    const val = entry?.env?.[key.trim()];
    return (val && fs.existsSync(String(val))) ? String(val) : '';
  });
  s = s
    .replace(/\{home\}/gi, HOME)
    .replace(/\{geminiDir\}/gi, GEMINI_DIR)
    .replace(/\{pluginsDir\}/gi, PLUGINS_DIR);
  if (ctx.repoDir) s = s.replace(/\{repoDir\}/gi, ctx.repoDir);
  if (ctx.pluginDir) s = s.replace(/\{pluginDir\}/gi, ctx.pluginDir);
  if (s === '~' || s.startsWith('~/') || s.startsWith('~\\')) {
    s = path.join(HOME, s.slice(2));
  }
  return s;
}

function resolveCommandSpec(spec, ctx = {}) {
  if (!spec) return null;
  if (typeof spec === 'string') {
    // PowerShell 单行脚本命令
    return {
      file: 'powershell.exe',
      args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', resolveTemplateString(spec, ctx)],
      cwd: ctx.repoDir || undefined,
      timeout: 90000
    };
  }
  if (Array.isArray(spec) && spec.length > 0) {
    spec = { file: spec[0], args: spec.slice(1) };
  }
  if (spec.shell === 'powershell' && spec.script) {
    return {
      file: 'powershell.exe',
      args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', resolveTemplateString(spec.script, ctx)],
      cwd: spec.cwd ? expandPath(spec.cwd, ctx) : (ctx.repoDir || undefined),
      timeout: spec.timeout ?? 90000
    };
  }
  let file = resolveTemplateString(spec.file || '', ctx);
  if (!file) return null;
  let extraEnv = spec.env && typeof spec.env === 'object' ? { ...spec.env } : null;
  if (/^node(\.exe)?$/i.test(file.trim())) {
    const rt = resolveNodeRuntime();
    file = rt.file;
    if (rt.env) extraEnv = { ...(extraEnv || {}), ...rt.env };
  }
  const rawArgs = Array.isArray(spec.args) ? spec.args : [];
  const args = [];
  for (let i = 0; i < rawArgs.length; i++) {
    const curRaw = String(rawArgs[i]);
    const curVal = resolveTemplateString(curRaw, ctx);
    // 如果当前是 --flag 且下一个参数是占位符但解析为空，跳过整对 flag + 空值
    if (curRaw.startsWith('--') && i + 1 < rawArgs.length) {
      const nextRaw = String(rawArgs[i + 1]);
      if (/\{[^}]+\}/.test(nextRaw)) {
        const nextVal = resolveTemplateString(nextRaw, ctx);
        if (!nextVal) {
          i++;
          continue;
        }
      }
    }
    args.push(curVal);
  }
  return {
    file,
    args,
    cwd: spec.cwd ? expandPath(spec.cwd, ctx) : undefined,
    timeout: spec.timeout ?? 90000,
    env: extraEnv
  };
}

function normalizeComparableVersion(v) {
  if (!v) return '';
  return String(v).trim().replace(/^v/i, '').replace(/-agy\.[0-9a-f]+$/i, '');
}

function getJsonField(obj, fieldPath = 'version') {
  if (!obj || typeof obj !== 'object') return null;
  const parts = String(fieldPath || 'version').split('.');
  let cur = obj;
  for (const k of parts) {
    if (cur == null || typeof cur !== 'object') return null;
    cur = cur[k];
  }
  return cur == null ? null : String(cur).trim();
}

function extractVersionFromText(text, versionSource) {
  if (!text) return null;
  const vs = versionSource || { type: 'json', field: 'version' };
  const clean = String(text).replace(/^\uFEFF/, '');
  if (vs.type === 'regex') {
    if (!vs.pattern) return null;
    try {
      const re = new RegExp(vs.pattern, 'm');
      const m = clean.match(re);
      return m && m[1] ? m[1].trim() : null;
    } catch {
      return null;
    }
  }
  if (vs.type === 'git_sha') return null;
  try {
    return getJsonField(JSON.parse(clean), vs.field || 'version');
  } catch {
    return null;
  }
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(256 * 1024);
    let bytesRead;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex').toLowerCase();
}

function inspectAsar(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const st = fs.statSync(filePath);
  const fd = fs.openSync(filePath, 'r');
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

    return {
      path: filePath,
      version,
      localized,
      sizeMB: Number((st.size / 1048576).toFixed(2)),
      mtime: st.mtime.toISOString(),
      preloadKB: Math.round(preloadSize / 1024)
    };
  } catch {
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

async function fetchText(url, timeoutMs = 15000) {
  const ps = [
    PS_UTF8_PRELUDE,
    '$ErrorActionPreference = "Stop"',
    `$r = Invoke-WebRequest -Uri '${url.replace(/'/g, "''")}' -Headers @{'User-Agent'='agy-toolbox/${SERVER_INFO.version}'} -UseBasicParsing -TimeoutSec ${Math.max(5, Math.round(timeoutMs / 1000))}`,
    'if ($r.StatusCode -lt 200 -or $r.StatusCode -ge 300) { throw "HTTP $($r.StatusCode)" }',
    '$text = if ($r.Content -is [byte[]]) { [System.Text.Encoding]::UTF8.GetString($r.Content) } else { [string]$r.Content }',
    'Write-Output $text'
  ].join('; ');
  const res = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: timeoutMs + 5000 });
  if (!res.ok) throw new Error(res.stderr.trim() || res.error || '下载文本失败');
  return res.stdout;
}

async function getLatestZhReleaseTag(timeoutMs = 12000) {
  // 通过 github.com/releases/latest 官方重定向解析最新 tag，免 api.github.com 匿名 403 限流
  const url = 'https://github.com/antigravity-cn-community/Antigravity-Chinese-Localization/releases/latest';
  const ps = `
${PS_UTF8_PRELUDE}
Add-Type -AssemblyName System.Net.Http
$client = New-Object System.Net.Http.HttpClient
$client.Timeout = [TimeSpan]::FromMilliseconds(${Math.max(5000, timeoutMs)})
$client.DefaultRequestHeaders.Add('User-Agent', 'agy-toolbox/${SERVER_INFO.version}')
try {
  $req = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Head, '${url}')
  $resp = $client.SendAsync($req).GetAwaiter().GetResult()
  $finalUri = $resp.RequestMessage.RequestUri.AbsoluteUri
  @{ ok = $true; status = [int]$resp.StatusCode; finalUri = $finalUri } | ConvertTo-Json -Compress
} catch {
  @{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress
} finally {
  $client.Dispose()
}
`;
  const res = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: timeoutMs + 5000 });
  if (!res.ok || !res.stdout.trim()) return { ok: false, error: res.stderr.trim() || res.error || '查询最新版本失败' };
  const obj = JSON.parse(res.stdout.trim().replace(/^\uFEFF/, ''));
  if (!obj.ok) return { ok: false, error: obj.error || '查询最新版本失败' };
  const m = String(obj.finalUri || '').match(/\/releases\/tag\/([^/?#]+)/i);
  if (!m) return { ok: false, error: '未能从重定向解析最新 Release 标签' };
  const tag = decodeURIComponent(m[1]);
  return { ok: true, tag, version: tag.replace(/^v/i, '') };
}

async function readRemoteGitBranchSha(repo, branch = 'main') {
  const r = await execFileAsync('git', ['-c', 'http.sslBackend=schannel', 'ls-remote', `https://github.com/${repo}.git`, `refs/heads/${branch}`], { timeout: 15000 });
  if (!r.ok || !r.stdout.trim()) return null;
  const sha = r.stdout.trim().split(/\s+/)[0];
  return sha && /^[0-9a-f]{7,40}$/i.test(sha) ? sha.slice(0, 7) : null;
}

async function readRemoteGitDefaultBranch(repo) {
  const r = await execFileAsync('git', ['-c', 'http.sslBackend=schannel', 'ls-remote', '--symref', `https://github.com/${repo}.git`, 'HEAD'], { timeout: 15000 });
  if (!r.ok || !r.stdout.trim()) return 'main';
  const m = r.stdout.match(/ref:\s+refs\/heads\/([^\s]+)\s+HEAD/);
  return m ? m[1] : 'main';
}

async function fetchTextBatch(urlMap, timeoutMs = 15000) {
  // 单 PowerShell 进程内使用 .NET HttpClient 并发拉取所有 raw 文本，免 API 限流且低内存
  const entries = Object.entries(urlMap);
  if (!entries.length) return {};
  const b64 = Buffer.from(JSON.stringify(urlMap), 'utf8').toString('base64');
  const ps = `
${PS_UTF8_PRELUDE}
Add-Type -AssemblyName System.Net.Http
$raw = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))
$urls = $raw | ConvertFrom-Json
$client = New-Object System.Net.Http.HttpClient
$client.Timeout = [TimeSpan]::FromMilliseconds(${Math.max(5000, timeoutMs)})
$client.DefaultRequestHeaders.Add('User-Agent', 'agy-toolbox/${SERVER_INFO.version}')
$tasks = @{}
foreach ($prop in $urls.PSObject.Properties) {
  $tasks[$prop.Name] = $client.GetAsync([string]$prop.Value)
}
$out = @{}
foreach ($k in $tasks.Keys) {
  try {
    $resp = $tasks[$k].GetAwaiter().GetResult()
    $body = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    if ($resp.IsSuccessStatusCode -and $body) {
      $out[$k] = @{ ok = $true; text = $body }
    } else {
      $out[$k] = @{ ok = $false; status = [int]$resp.StatusCode; error = ("HTTP " + [int]$resp.StatusCode) }
    }
  } catch {
    $out[$k] = @{ ok = $false; error = $_.Exception.Message }
  }
}
$client.Dispose()
$out | ConvertTo-Json -Depth 4 -Compress
`;
  const res = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: timeoutMs + 10000 });
  if (!res.ok || !res.stdout.trim()) {
    const errMsg = res.stderr.trim() || res.error || '批量联网请求失败';
    return Object.fromEntries(entries.map(([k]) => [k, { ok: false, error: errMsg }]));
  }
  const rawObj = JSON.parse(res.stdout.trim().replace(/^\uFEFF/, ''));
  const parsed = {};
  for (const [k] of entries) {
    const item = rawObj[k];
    if (item?.ok && typeof item.text === 'string') {
      parsed[k] = { ok: true, text: item.text };
    } else {
      parsed[k] = { ok: false, status: item?.status || 0, error: item?.error || '请求失败' };
    }
  }
  return parsed;
}

async function downloadFile(url, outFile, timeoutMs = 60000) {
  const ps = [
    PS_UTF8_PRELUDE,
    '$ErrorActionPreference = "Stop"',
    `Invoke-WebRequest -Uri '${url.replace(/'/g, "''")}' -OutFile '${outFile.replace(/'/g, "''")}' -Headers @{'User-Agent'='agy-toolbox/${SERVER_INFO.version}'} -UseBasicParsing -TimeoutSec ${Math.max(15, Math.round(timeoutMs / 1000))}`
  ].join('; ');
  const res = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: timeoutMs + 10000 });
  if (!res.ok) throw new Error(res.stderr.trim() || res.error || '下载文件失败');
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function deleteWatcherTask() {
  await execFileAsync('schtasks.exe', ['/Delete', '/F', '/TN', WATCHER_TASK_NAME], { timeout: 8000 });
}

function readPendingQueue() {
  if (!fs.existsSync(PENDING_FILE)) return null;
  try {
    const obj = JSON.parse(fs.readFileSync(PENDING_FILE, 'utf8').replace(/^\uFEFF/, ''));
    if (obj?.watcherPid && isPidAlive(Number(obj.watcherPid))) {
      return obj;
    }
    const queuedAtMs = obj?.queuedAt ? Date.parse(obj.queuedAt) : 0;
    if (!obj?.watcherPid && queuedAtMs && (Date.now() - queuedAtMs) < 8000) {
      return obj;
    }
    try { fs.unlinkSync(PENDING_FILE); } catch {}
    return null;
  } catch {
    return null;
  }
}

function readLastApplyResult() {
  return readJsonSafe(LAST_RESULT_FILE);
}

async function readGitHead(dir) {
  if (!dir || !fs.existsSync(path.join(dir, '.git'))) return null;
  const r = await execFileAsync('git', ['-C', dir, 'rev-parse', '--short', 'HEAD'], { timeout: 5000 });
  return r.ok ? r.stdout.trim() : null;
}

async function readGitOrigin(dir) {
  if (!dir || !fs.existsSync(path.join(dir, '.git'))) return null;
  const r = await execFileAsync('git', ['-C', dir, 'remote', 'get-url', 'origin'], { timeout: 5000 });
  return r.ok ? r.stdout.trim() : null;
}

async function readGitBranch(dir) {
  if (!dir || !fs.existsSync(path.join(dir, '.git'))) return 'main';
  const r = await execFileAsync('git', ['-C', dir, 'symbolic-ref', '--short', 'HEAD'], { timeout: 5000 });
  return (r.ok && r.stdout.trim()) ? r.stdout.trim() : 'main';
}

async function inspectShortcuts() {
  const ps = `
${PS_UTF8_PRELUDE}
$sh = New-Object -ComObject WScript.Shell
$paths = @('${SHORTCUTS[0].replace(/'/g, "''")}', '${SHORTCUTS[1].replace(/'/g, "''")}')
$out = foreach ($p in $paths) {
  if (Test-Path -LiteralPath $p) {
    $l = $sh.CreateShortcut($p)
    $linkArgs = [string]$l.Arguments
    [PSCustomObject]@{
      path = $p
      exists = $true
      hasCdp = ($linkArgs -match '--remote-debugging-port')
      loopbackOnly = ($linkArgs -match '--remote-debugging-address=127\\.0\\.0\\.1')
      arguments = $linkArgs
    }
  } else {
    [PSCustomObject]@{ path = $p; exists = $false; hasCdp = $false; loopbackOnly = $false; arguments = '' }
  }
}
$out | ConvertTo-Json -Compress
`;
  const r = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 8000 });
  if (!r.ok || !r.stdout.trim()) return [];
  try {
    const parsed = JSON.parse(r.stdout.trim().replace(/^\uFEFF/, ''));
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch { return []; }
}

// ---------------- Registry Persistence & Auto-Discovery ----------------

function loadRegistry() {
  let reg = readJsonSafe(REGISTRY_FILE);
  if (!reg || !Array.isArray(reg.plugins)) {
    reg = buildDefaultRegistry();
    saveRegistry(reg);
  }
  if (!Array.isArray(reg.hiddenAutoIds)) reg.hiddenAutoIds = [];
  const defaultMeta = new Map(buildDefaultRegistry().plugins.map((p) => [p.id, { suite: p.suite, optional: Boolean(p.optional) }]));
  reg.plugins = reg.plugins.map((p) => {
    const dm = defaultMeta.get(String(p?.id || '').toLowerCase());
    if (!dm) return p;
    return {
      ...p,
      suite: p.suite || dm.suite,
      optional: typeof p.optional === 'boolean' ? p.optional : dm.optional
    };
  });
  return reg;
}

function saveRegistry(reg) {
  fs.mkdirSync(path.dirname(REGISTRY_FILE), { recursive: true });
  const payload = {
    schemaVersion: 1,
    hiddenAutoIds: Array.isArray(reg.hiddenAutoIds) ? [...new Set(reg.hiddenAutoIds)] : [],
    plugins: Array.isArray(reg.plugins) ? reg.plugins : []
  };
  fs.writeFileSync(REGISTRY_FILE, JSON.stringify(payload, null, 2), 'utf8');
  return payload;
}

function sanitizePluginEntry(input) {
  if (!input || typeof input !== 'object') throw new Error('插件配置必须为 JSON 对象');
  const rawId = String(input.id || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(rawId)) {
    throw new Error('插件 id 仅允许小写字母、数字、点、横线或下划线（如 my-plugin）');
  }
  if (rawId === 'agy-toolbox' || rawId === 'all' || rawId === 'suite') {
    throw new Error(`插件 id 不能使用保留名 "${rawId}"`);
  }

  const name = String(input.name || rawId).trim();
  const role = String(input.role || '').trim() || '自定义托管插件';
  const rawSuite = String(input.suite || '').trim().toLowerCase();
  const suite = (rawSuite === 'core' || rawSuite === 'optional' || rawSuite === 'custom')
    ? rawSuite
    : (input.optional ? 'optional' : undefined);
  const optional = typeof input.optional === 'boolean' ? input.optional : (suite === 'optional' ? true : undefined);
  const repo = normalizeGitHubRepo(input.repo) || null;
  const branch = String(input.branch || 'main').trim() || 'main';

  const vsIn = input.versionSource && typeof input.versionSource === 'object' ? input.versionSource : {};
  const vsType = VALID_VERSION_TYPES.has(vsIn.type) ? vsIn.type : 'json';
  const versionSource = {
    type: vsType,
    localFile: String(vsIn.localFile || `~/.gemini/config/plugins/${rawId}/plugin.json`).trim(),
    remoteFile: vsIn.remoteFile ? String(vsIn.remoteFile).trim().replace(/^\/+/, '') : (vsType === 'json' ? 'plugin.json' : ''),
    field: vsType === 'json' ? (String(vsIn.field || 'version').trim() || 'version') : undefined,
    pattern: vsType === 'regex' ? String(vsIn.pattern || '').trim() : undefined
  };
  if (vsType === 'regex' && versionSource.pattern) {
    // 提前校验正则合法性
    new RegExp(versionSource.pattern, 'm');
  }

  const upIn = input.updater && typeof input.updater === 'object' ? input.updater : {};
  const upType = VALID_UPDATER_TYPES.has(upIn.type) ? upIn.type : 'readonly';
  const updater = { type: upType };
  if (upIn.repoDir) updater.repoDir = String(upIn.repoDir).trim();
  if (Array.isArray(upIn.postCommands) && upIn.postCommands.length > 0) {
    updater.postCommands = upIn.postCommands;
  } else if (typeof upIn.postCommand === 'string' && upIn.postCommand.trim()) {
    updater.postCommands = [upIn.postCommand.trim()];
  } else if (upIn.postCommand && typeof upIn.postCommand === 'object') {
    updater.postCommands = [upIn.postCommand];
  }
  if (upIn.verifyCommand) {
    if (typeof upIn.verifyCommand === 'string' && upIn.verifyCommand.trim()) {
      updater.verifyCommand = upIn.verifyCommand.trim();
    } else if (typeof upIn.verifyCommand === 'object') {
      updater.verifyCommand = upIn.verifyCommand;
    }
  }
  if (upIn.confirmBeforeUpdate) updater.confirmBeforeUpdate = true;
  if (upIn.confirmWarning) updater.confirmWarning = String(upIn.confirmWarning).trim();
  if (upIn.excludeFromUpdateAll) updater.excludeFromUpdateAll = true;
  if (upIn.patchProtected) {
    updater.patchProtected = true;
    updater.excludeFromUpdateAll = true;
  }
  if (upIn.patchNote) updater.patchNote = String(upIn.patchNote).trim();

  if ((upType === 'git_pull' || upType === 'repo_pull_and_run') && !updater.repoDir) {
    updater.repoDir = `~/.gemini/config/plugins/${rawId}`;
  }
  if (upType === 'clone_and_run' && !repo) {
    throw new Error('clone_and_run 策略必须提供有效的 GitHub repo（如 owner/repo）');
  }

  const out = { id: rawId, name, role, repo, branch, versionSource, updater };
  if (suite) out.suite = suite;
  if (typeof optional === 'boolean') out.optional = optional;
  return out;
}

function inferLocalDirFromMcpEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const candidates = [];
  if (Array.isArray(entry.args)) {
    for (const arg of entry.args) {
      if (typeof arg !== 'string') continue;
      const trimmed = arg.trim();
      if (!trimmed || trimmed.startsWith('-')) continue;
      if (path.isAbsolute(trimmed) || trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
        candidates.push(expandPath(trimmed));
      }
    }
  }
  if (typeof entry.command === 'string' && (path.isAbsolute(entry.command) || entry.command.startsWith('~/') || entry.command.startsWith('~\\'))) {
    candidates.push(expandPath(entry.command));
  }
  for (const cand of candidates) {
    try {
      if (!fs.existsSync(cand)) continue;
      const st = fs.statSync(cand);
      const dir = st.isDirectory() ? cand : path.dirname(cand);
      // 跳过纯解释器目录（如 python.exe / node.exe 所在目录），仅识别脚本/插件目录
      if (fs.existsSync(path.join(dir, 'plugin.json')) || fs.existsSync(path.join(dir, 'package.json')) || fs.existsSync(path.join(dir, '.git')) || fs.existsSync(path.join(dir, 'server.py')) || fs.existsSync(path.join(dir, 'server.js')) || fs.existsSync(path.join(dir, 'index.mjs'))) {
        return { dir, entryFile: st.isFile() ? cand : '' };
      }
      const parent = path.dirname(dir);
      if (parent && parent !== dir && (fs.existsSync(path.join(parent, 'plugin.json')) || fs.existsSync(path.join(parent, 'package.json')) || fs.existsSync(path.join(parent, '.git')))) {
        return { dir: parent, entryFile: st.isFile() ? cand : '' };
      }
      if (st.isFile() && /\.(mjs|cjs|js|py|exe)$/i.test(cand) && !/^(node|python|python3|powershell|cmd)(\.exe)?$/i.test(path.basename(cand))) {
        return { dir, entryFile: cand };
      }
    } catch {}
  }
  return null;
}

async function discoverAutoPlugins(registry) {
  const registeredIds = new Set((registry.plugins || []).map((p) => p.id.toLowerCase()));
  const hiddenIds = new Set((registry.hiddenAutoIds || []).map((x) => String(x).toLowerCase()));
  const seenIds = new Set([...registeredIds, ...hiddenIds]);
  const discovered = [];
  const selfRootNorm = path.resolve(PLUGIN_ROOT_DIR).toLowerCase();

  // 1. 扫描 ~/.gemini/config/plugins/*（按真实路径精确防自发现，兼容 ZIP 解压成 agy-toolbox-main）
  if (fs.existsSync(PLUGINS_DIR)) {
    const dirs = fs.readdirSync(PLUGINS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());

    for (const d of dirs) {
      const id = d.name.toLowerCase();
      const fullDir = path.join(PLUGINS_DIR, d.name);
      if (path.resolve(fullDir).toLowerCase() === selfRootNorm) continue;
      if (id === 'agy-toolbox' || seenIds.has(id)) continue;
      const manifestPath = path.join(fullDir, 'plugin.json');
      const manifest = readJsonSafe(manifestPath);
      if (String(manifest?.name || '').trim().toLowerCase() === 'agy-toolbox') continue;
      const hasGit = fs.existsSync(path.join(fullDir, '.git'));
      if (!manifest && !hasGit) continue;

      let repo = normalizeGitHubRepo(manifest?.repository);
      let branch = 'main';
      if (hasGit) {
        const origin = await readGitOrigin(fullDir);
        repo = normalizeGitHubRepo(origin) || repo;
        branch = await readGitBranch(fullDir);
      }

      const desc = String(manifest?.description || '').trim();
      seenIds.add(id);
      discovered.push({
        id,
        name: String(manifest?.displayName || manifest?.name || d.name),
        role: desc ? (desc.length > 44 ? desc.slice(0, 44) + '…' : desc) : '本地自动发现插件',
        repo,
        branch,
        source: 'auto',
        autoKind: 'plugin_dir',
        versionSource: {
          type: manifest ? 'json' : 'git_sha',
          localFile: manifest ? path.join(fullDir, 'plugin.json') : '',
          remoteFile: manifest ? 'plugin.json' : '',
          field: 'version'
        },
        updater: hasGit
          ? { type: 'git_pull', repoDir: fullDir }
          : { type: 'readonly' }
      });
    }
  }

  // 2. 只读扫描全局 ~/.gemini/config/mcp_config.json（自动发现不在 plugins/ 目录下的本地/外部 MCP 服务，绝不泄露 headers/env 敏感值）
  const globalMcp = readJsonSafe(GLOBAL_MCP_CONFIG);
  const servers = globalMcp && typeof globalMcp.mcpServers === 'object' ? globalMcp.mcpServers : null;
  if (servers) {
    for (const [serverName, entry] of Object.entries(servers)) {
      if (!entry || typeof entry !== 'object') continue;
      const id = String(serverName || '').trim().toLowerCase();
      if (!id || id === 'agy-toolbox' || id === 'toolbox' || seenIds.has(id)) continue;

      const isRemote = Boolean(entry.url || entry.serverUrl) && !entry.command;
      const inferred = isRemote ? null : inferLocalDirFromMcpEntry(entry);
      const localDir = inferred?.dir || '';
      const hasGit = Boolean(localDir && fs.existsSync(path.join(localDir, '.git')));
      const manifest = localDir ? (readJsonSafe(path.join(localDir, 'plugin.json')) || readJsonSafe(path.join(localDir, 'package.json'))) : null;

      let repo = normalizeGitHubRepo(manifest?.repository);
      let branch = 'main';
      if (hasGit) {
        const origin = await readGitOrigin(localDir);
        repo = normalizeGitHubRepo(origin) || repo;
        branch = await readGitBranch(localDir);
      }

      let localVersionFile = '';
      let remoteVersionFile = '';
      let versionType = 'git_sha';
      if (localDir && fs.existsSync(path.join(localDir, 'plugin.json'))) {
        localVersionFile = path.join(localDir, 'plugin.json');
        remoteVersionFile = 'plugin.json';
        versionType = 'json';
      } else if (localDir && fs.existsSync(path.join(localDir, 'package.json'))) {
        localVersionFile = path.join(localDir, 'package.json');
        remoteVersionFile = 'package.json';
        versionType = 'json';
      }

      seenIds.add(id);
      discovered.push({
        id,
        name: String(manifest?.displayName || manifest?.name || serverName),
        role: isRemote ? '全局远程 MCP 服务（只读监测）' : '全局 MCP 服务（自动发现）',
        repo,
        branch,
        source: 'auto',
        autoKind: 'global_mcp',
        versionSource: {
          type: versionType,
          localFile: localVersionFile,
          remoteFile: remoteVersionFile,
          field: versionType === 'json' ? 'version' : undefined
        },
        updater: { type: 'readonly', ...(localDir ? { repoDir: localDir } : {}) }
      });
    }
  }

  return discovered;
}

async function getMergedPluginDefinitions() {
  const reg = loadRegistry();
  const managed = reg.plugins.map((p) => ({ ...p, source: 'registry' }));
  const auto = await discoverAutoPlugins(reg);
  return { registry: reg, definitions: [...managed, ...auto] };
}

// ---------------- Core Business Actions ----------------

async function inspectPluginLocal(def) {
  const vs = def.versionSource || { type: 'json', field: 'version' };
  const localFilePath = vs.localFile ? expandPath(vs.localFile) : '';
  const pluginDir = path.join(PLUGINS_DIR, def.id);
  const repoDir = def.updater?.repoDir ? expandPath(def.updater.repoDir) : (fs.existsSync(path.join(pluginDir, '.git')) ? pluginDir : '');

  let localVersion = null;
  let fileExists = false;
  if (localFilePath && fs.existsSync(localFilePath)) {
    fileExists = true;
    try {
      localVersion = extractVersionFromText(fs.readFileSync(localFilePath, 'utf8'), vs);
    } catch {}
  }

  const localCommit = repoDir ? await readGitHead(repoDir) : null;
  const installed = Boolean(
    fileExists ||
    localCommit ||
    fs.existsSync(pluginDir) ||
    def.autoKind === 'global_mcp'
  );
  const updaterType = def.updater?.type || 'readonly';
  const patchProtected = Boolean(def.updater?.patchProtected);
  const suite = def.suite || (def.optional ? 'optional' : 'custom');
  const optional = Boolean(def.optional || suite === 'optional');

  return {
    id: def.id,
    name: def.name || def.id,
    role: def.role || '',
    suite,
    optional,
    autoKind: def.autoKind || null,
    repo: def.repo || null,
    branch: def.branch || 'main',
    source: def.source || 'registry',
    installed,
    localVersion,
    localCommit,
    updatable: updaterType !== 'readonly' && !patchProtected,
    updaterType,
    patchProtected,
    patchNote: def.updater?.patchNote || '',
    confirmBeforeUpdate: Boolean(def.updater?.confirmBeforeUpdate),
    confirmWarning: def.updater?.confirmWarning || '',
    excludeFromUpdateAll: Boolean(def.updater?.excludeFromUpdateAll || patchProtected),
    config: {
      id: def.id,
      name: def.name,
      role: def.role,
      suite: def.suite,
      optional: def.optional,
      repo: def.repo,
      branch: def.branch || 'main',
      versionSource: def.versionSource,
      updater: def.updater
    },
    remote: null
  };
}

async function getToolboxStatus({ checkRemote = false } = {}) {
  const currentAsar = inspectAsar(ASAR_PATH);
  const backupAsar = inspectAsar(ASAR_BAK_PATH);
  const readyPath = path.join(ZH_DIR, 'app.asar.ready');
  const readyAsar = inspectAsar(readyPath);

  let currentHash = null;
  let readyHash = null;
  if (currentAsar) {
    try { currentHash = sha256File(ASAR_PATH); } catch {}
  }
  if (readyAsar) {
    try { readyHash = sha256File(readyPath); } catch {}
  }

  const [{ registry, definitions }, shortcuts] = await Promise.all([
    getMergedPluginDefinitions(),
    inspectShortcuts()
  ]);

  const plugins = await Promise.all(definitions.map((d) => inspectPluginLocal(d)));

  let zhRemote = null;
  if (checkRemote) {
    // 全部走零 API 限流路径：github.com/releases/latest 跳转 + raw.githubusercontent.com + git ls-remote
    const rawUrls = {};
    const shaTargets = [];
    for (const p of plugins) {
      if (!p.repo) continue;
      shaTargets.push(p);
      const rf = p.config?.versionSource?.remoteFile;
      if (rf && p.config?.versionSource?.type !== 'git_sha') {
        rawUrls[`v_${p.id}`] = `https://raw.githubusercontent.com/${p.repo}/${encodeURIComponent(p.branch || 'main')}/${rf}`;
      }
    }

    const [zhRes, textBatch, remoteShas] = await Promise.all([
      getLatestZhReleaseTag(12000),
      fetchTextBatch(rawUrls, 15000),
      Promise.all(shaTargets.map(async (p) => [p.id, await readRemoteGitBranchSha(p.repo, p.branch || 'main')]))
    ]);

    const shaMap = Object.fromEntries(remoteShas);

    if (zhRes?.ok) {
      zhRemote = {
        ok: true,
        tag: zhRes.tag,
        version: zhRes.version,
        publishedAt: '',
        name: `官方最新 Release ${zhRes.tag}`,
        matchesHost: Boolean(currentAsar?.version && zhRes.version === currentAsar.version)
      };
    } else {
      zhRemote = { ok: false, error: zhRes?.error || '查询最新汉化 Release 失败' };
    }

    for (const p of plugins) {
      if (!p.repo) continue;
      const tRes = textBatch[`v_${p.id}`];
      const remoteSha = shaMap[p.id] || null;
      const remoteVersion = tRes?.ok ? extractVersionFromText(tRes.text, p.config?.versionSource) : null;
      if (!remoteVersion && !remoteSha) {
        p.remote = { ok: false, error: tRes?.error || '无法连接 GitHub' };
        continue;
      }
      const normLocal = normalizeComparableVersion(p.localVersion);
      const normRemote = normalizeComparableVersion(remoteVersion);
      const versionDiff = Boolean(normRemote && normLocal && normRemote !== normLocal);
      const commitDiff = Boolean(remoteSha && p.localCommit && remoteSha !== p.localCommit);
      p.remote = {
        ok: true,
        commit: remoteSha,
        version: remoteVersion,
        hasUpdate: versionDiff || commitDiff
      };
    }
  }

  let cdpActivePort = null;
  if (fs.existsSync(CDP_PORT_FILE)) {
    try { cdpActivePort = fs.readFileSync(CDP_PORT_FILE, 'utf8').split(/\r?\n/)[0].trim(); } catch {}
  }

  return {
    checkedAt: new Date().toISOString(),
    checkRemote: Boolean(checkRemote),
    registryPath: REGISTRY_FILE,
    archived: readArchivedCache(),
    hiddenAutoIds: registry.hiddenAutoIds || [],
    host: {
      version: currentAsar?.version || 'unknown',
      localized: Boolean(currentAsar?.localized),
      asarSizeMB: currentAsar?.sizeMB ?? null,
      preloadKB: currentAsar?.preloadKB ?? null,
      hashShort: currentHash ? currentHash.slice(0, 12) : null,
      matchesStagedReady: Boolean(currentHash && readyHash && currentHash === readyHash)
    },
    backup: {
      exists: Boolean(backupAsar),
      version: backupAsar?.version || null,
      sizeMB: backupAsar?.sizeMB ?? null,
      matchesHostVersion: Boolean(backupAsar?.version && currentAsar?.version && backupAsar.version === currentAsar.version),
      isOriginalEnglish: Boolean(backupAsar && !backupAsar.localized)
    },
    stagedZh: {
      exists: Boolean(readyAsar),
      version: readyAsar?.version || null,
      sizeMB: readyAsar?.sizeMB ?? null,
      matchesHostVersion: Boolean(readyAsar?.version && currentAsar?.version && readyAsar.version === currentAsar.version),
      hashShort: readyHash ? readyHash.slice(0, 12) : null,
      dir: ZH_DIR
    },
    zhRemote,
    pendingQueue: readPendingQueue(),
    lastApply: readLastApplyResult(),
    cdp: {
      activePort: cdpActivePort,
      shortcuts,
      allReady: shortcuts.some((s) => s.exists && s.hasCdp && s.loopbackOnly)
    },
    plugins
  };
}

// ---------------- Generic Strategy Updater Engine ----------------

async function runSingleCommandSpec(spec, ctx, logs, label) {
  const cmd = resolveCommandSpec(spec, ctx);
  if (!cmd) return { ok: true, skipped: true };
  logs.push(`${label}: ${path.basename(cmd.file)} ${cmd.args.join(' ')}`);
  const r = await execFileAsync(cmd.file, cmd.args, { cwd: cmd.cwd, timeout: cmd.timeout, env: cmd.env || undefined });
  const combined = [r.stdout.trim(), r.stderr.trim()].filter(Boolean).join('\n');
  if (combined) logs.push(combined.slice(0, 1200));
  return { ok: r.ok, error: r.ok ? '' : (r.stderr.trim() || r.error || `退出码 ${r.code}`) };
}

async function runPluginUpdater(def) {
  const logs = [];
  const up = def.updater || { type: 'readonly' };
  const branch = def.branch || 'main';
  const pluginDir = path.join(PLUGINS_DIR, def.id);

  if (up.patchProtected) {
    return {
      id: def.id,
      ok: false,
      error: `安全拦截：${def.name} 已开启「本地补丁保护」${up.patchNote ? '（' + up.patchNote + '）' : ''}，拒绝直接覆盖更新；请先三方合并或手动在配置中解除保护。`,
      logs
    };
  }

  if (up.type === 'readonly') {
    return { id: def.id, ok: false, error: '当前插件为只读模式，请在「配置」中选择更新策略后再执行更新。', logs };
  }

  if (up.type === 'git_pull' || up.type === 'repo_pull_and_run') {
    const repoDir = expandPath(up.repoDir || `~/.gemini/config/plugins/${def.id}`);
    const ctx = { repoDir, pluginDir };

    if (!fs.existsSync(path.join(repoDir, '.git'))) {
      if (def.repo) {
        let backupDir = null;
        if (fs.existsSync(repoDir)) {
          backupDir = `${repoDir}.bak-${Date.now()}`;
          logs.push(`检测到现有目录不含 .git，先安全备份 → ${backupDir}`);
          try {
            fs.renameSync(repoDir, backupDir);
          } catch (err) {
            return { id: def.id, ok: false, error: `备份旧目录失败：${err.message}`, logs };
          }
        }
        fs.mkdirSync(path.dirname(repoDir), { recursive: true });
        logs.push(`正在克隆 https://github.com/${def.repo}.git (${branch}) → ${repoDir}`);
        const cl = await execFileAsync('git', ['-c', 'http.sslBackend=schannel', 'clone', '-b', branch, `https://github.com/${def.repo}.git`, repoDir], { timeout: 90000 });
        if (!cl.ok) {
          logs.push((cl.stdout + '\n' + cl.stderr).trim());
          if (backupDir && fs.existsSync(backupDir)) {
            try {
              if (fs.existsSync(repoDir)) fs.rmSync(repoDir, { recursive: true, force: true });
              fs.renameSync(backupDir, repoDir);
              logs.push('克隆失败，已自动还原原有目录。');
            } catch {}
          }
          return { id: def.id, ok: false, error: cl.stderr.trim() || 'git clone 失败', logs };
        }
        if (backupDir && fs.existsSync(backupDir)) {
          try { fs.rmSync(backupDir, { recursive: true, force: true }); } catch {}
        }
      } else {
        return { id: def.id, ok: false, error: `未找到有效的 Git 仓库目录：${repoDir}`, logs };
      }
    } else {
      const pull = await execFileAsync('git', ['-c', 'http.sslBackend=schannel', '-C', repoDir, 'pull', '--ff-only', 'origin', branch], { timeout: 60000 });
      logs.push((pull.stdout + '\n' + pull.stderr).trim() || 'git pull ok');
      if (!pull.ok) {
        return { id: def.id, ok: false, error: pull.stderr.trim() || 'git pull 失败', logs };
      }
    }

    for (const cmdSpec of (up.postCommands || [])) {
      const res = await runSingleCommandSpec(cmdSpec, ctx, logs, '执行安装/后置步骤');
      if (!res.ok) return { id: def.id, ok: false, error: res.error, logs };
    }
    if (up.verifyCommand) {
      const vRes = await runSingleCommandSpec(up.verifyCommand, ctx, logs, '运行自检');
      if (!vRes.ok) return { id: def.id, ok: false, error: `自检未通过：${vRes.error}`, logs };
    }
    await tryEnableAgyPlugin(def.id, logs);
    return { id: def.id, ok: true, logs, error: '' };
  }

  if (up.type === 'clone_and_run') {
    if (!def.repo) return { id: def.id, ok: false, error: '未配置 GitHub repo', logs };
    const tmpDir = path.join(os.tmpdir(), `agy-upd-${def.id}-${Date.now()}`);
    const ctx = { repoDir: tmpDir, pluginDir };
    try {
      logs.push(`正在浅克隆 https://github.com/${def.repo}.git (${branch}) ...`);
      const cl = await execFileAsync('git', ['-c', 'http.sslBackend=schannel', 'clone', '--depth', '1', '-b', branch, `https://github.com/${def.repo}.git`, tmpDir], { timeout: 90000 });
      if (!cl.ok) {
        logs.push((cl.stdout + '\n' + cl.stderr).trim());
        throw new Error(cl.stderr.trim() || 'git clone 失败');
      }
      const postList = Array.isArray(up.postCommands) ? up.postCommands : [];
      if (!postList.length) {
        throw new Error('clone_and_run 策略未配置安装命令 (postCommands)');
      }
      for (const cmdSpec of postList) {
        const res = await runSingleCommandSpec(cmdSpec, ctx, logs, '执行安装脚本');
        if (!res.ok) throw new Error(res.error);
      }
      if (up.verifyCommand) {
        const vRes = await runSingleCommandSpec(up.verifyCommand, ctx, logs, '运行自检');
        if (!vRes.ok) throw new Error(`自检未通过：${vRes.error}`);
      }
      await tryEnableAgyPlugin(def.id, logs);
      return { id: def.id, ok: true, logs, error: '' };
    } catch (err) {
      return { id: def.id, ok: false, error: err.message, logs };
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
  }

  if (up.type === 'command') {
    const ctx = { repoDir: up.repoDir ? expandPath(up.repoDir) : pluginDir, pluginDir };
    const postList = Array.isArray(up.postCommands) ? up.postCommands : [];
    if (!postList.length) return { id: def.id, ok: false, error: 'command 策略未配置执行命令', logs };
    for (const cmdSpec of postList) {
      const res = await runSingleCommandSpec(cmdSpec, ctx, logs, '执行自定义命令');
      if (!res.ok) return { id: def.id, ok: false, error: res.error, logs };
    }
    if (up.verifyCommand) {
      const vRes = await runSingleCommandSpec(up.verifyCommand, ctx, logs, '运行自检');
      if (!vRes.ok) return { id: def.id, ok: false, error: `自检未通过：${vRes.error}`, logs };
    }
    await tryEnableAgyPlugin(def.id, logs);
    return { id: def.id, ok: true, logs, error: '' };
  }

  return { id: def.id, ok: false, error: `不支持的更新策略类型：${up.type}`, logs };
}

async function updatePlugin(id = 'all') {
  const { definitions } = await getMergedPluginDefinitions();
  const mode = String(id || 'all').trim().toLowerCase();
  let targets = [];
  const skippedNotes = [];

  if (mode === 'suite') {
    const inspected = await Promise.all(definitions.map(async (def) => ({ def, info: await inspectPluginLocal(def) })));
    for (const { def, info } of inspected) {
      if (info.suite !== 'core' || info.optional) continue;
      if (info.installed) {
        skippedNotes.push(`${def.name}（已安装）`);
        continue;
      }
      if (!info.updatable) continue;
      targets.push(def);
    }
    if (!targets.length) {
      return {
        ok: true,
        results: [],
        skipped: skippedNotes,
        message: '核心推荐社区套件（agy-capsule、agy-memory、context-mode）均已安装。',
        status: await getToolboxStatus({ checkRemote: false })
      };
    }
  } else if (mode === 'all') {
    const inspected = await Promise.all(definitions.map(async (def) => ({ def, info: await inspectPluginLocal(def) })));
    for (const { def, info } of inspected) {
      const upType = def.updater?.type || 'readonly';
      if (def.updater?.patchProtected) {
        skippedNotes.push(`${def.name}（本地补丁保护，拒绝覆写）`);
        continue;
      }
      if (upType === 'readonly') continue;
      if (def.updater?.excludeFromUpdateAll || info.optional) {
        skippedNotes.push(`${def.name}（可选/独立更新，请单独操作）`);
        continue;
      }
      if (!info.installed) {
        skippedNotes.push(`${def.name}（未安装，请用「一键安装推荐套件」或单独安装）`);
        continue;
      }
      targets.push(def);
    }
  } else {
    const found = definitions.find((d) => d.id === mode);
    if (!found) {
      return {
        ok: false,
        results: [],
        message: `未在注册表或本地插件目录中找到 "${id}"。`,
        status: await getToolboxStatus({ checkRemote: false })
      };
    }
    targets = [found];
  }

  const results = [];
  for (const def of targets) {
    results.push(await runPluginUpdater(def));
  }

  const allOk = results.length > 0 && results.every((r) => r.ok);
  const doneNames = targets.map((t) => t.name).join('、');
  const skipSuffix = skippedNotes.length ? `；已跳过：${skippedNotes.join('、')}` : '';
  const verb = mode === 'suite' ? '安装' : '更新/安装';

  return {
    ok: allOk,
    results,
    skipped: skippedNotes,
    message: results.length === 0
      ? `没有可执行${verb}的插件${skipSuffix}。`
      : (allOk ? `已完成${verb}：${doneNames}${skipSuffix}。` : `部分插件${verb}失败，请查看下方日志${skipSuffix}。`),
    status: await getToolboxStatus({ checkRemote: false })
  };
}

// ---------------- Registry Management APIs ----------------

async function probePluginSource({ repo: rawRepo, localDir: rawLocalDir } = {}) {
  let repo = normalizeGitHubRepo(rawRepo);
  const localDir = rawLocalDir ? expandPath(rawLocalDir) : '';
  let branch = 'main';
  let localManifest = null;
  let localHasGit = false;

  if (localDir && fs.existsSync(localDir)) {
    localHasGit = fs.existsSync(path.join(localDir, '.git'));
    if (localHasGit) {
      const origin = await readGitOrigin(localDir);
      repo = repo || normalizeGitHubRepo(origin);
      branch = await readGitBranch(localDir);
    }
    localManifest = readJsonSafe(path.join(localDir, 'plugin.json')) || readJsonSafe(path.join(localDir, 'package.json'));
    if (!repo && localManifest?.repository) {
      repo = normalizeGitHubRepo(localManifest.repository);
    }
  }

  if (!repo && !localDir) {
    return { ok: false, error: '请至少填写 GitHub 仓库（如 owner/repo）或本地目录路径。' };
  }

  let repoSlug = repo ? repo.split('/')[1] : path.basename(localDir);
  let guessedId = String(localManifest?.name || repoSlug || 'new-plugin')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'new-plugin';

  let remoteManifest = null;
  let remoteFile = 'plugin.json';
  let versionType = 'json';
  let versionPattern = '';
  let detectedInstaller = null;

  if (repo) {
    branch = await readRemoteGitDefaultBranch(repo);
    const base = `https://raw.githubusercontent.com/${repo}/${encodeURIComponent(branch)}`;
    const probeMap = {
      rootPlugin: `${base}/plugin.json`,
      subPlugin: `${base}/${repoSlug}/plugin.json`,
      rootPkg: `${base}/package.json`,
      mcpServerPy: `${base}/mcp/server.py`,
      instMjs: `${base}/scripts/install.mjs`,
      instPy: `${base}/scripts/install.py`,
      instPs1: `${base}/scripts/manage-plugin.ps1`,
      rootInstPs1: `${base}/install.ps1`
    };
    const res = await fetchTextBatch(probeMap, 12000);

    if (res.rootPlugin?.ok) {
      try { remoteManifest = JSON.parse(res.rootPlugin.text.replace(/^\uFEFF/, '')); } catch {}
      remoteFile = 'plugin.json';
    } else if (res.subPlugin?.ok) {
      try { remoteManifest = JSON.parse(res.subPlugin.text.replace(/^\uFEFF/, '')); } catch {}
      remoteFile = `${repoSlug}/plugin.json`;
    } else if (res.rootPkg?.ok) {
      try { remoteManifest = JSON.parse(res.rootPkg.text.replace(/^\uFEFF/, '')); } catch {}
      remoteFile = 'package.json';
    } else if (res.mcpServerPy?.ok && /SERVER_VERSION\s*=/.test(res.mcpServerPy.text)) {
      versionType = 'regex';
      remoteFile = 'mcp/server.py';
      versionPattern = 'SERVER_VERSION\\s*=\\s*["\']([^"\']+)["\']';
    } else {
      versionType = 'git_sha';
      remoteFile = '';
    }

    if (remoteManifest?.name) {
      guessedId = String(remoteManifest.name).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || guessedId;
    }

    if (res.instMjs?.ok) detectedInstaller = { kind: 'node', cmd: { file: 'node', args: ['{repoDir}/scripts/install.mjs', 'install'] } };
    else if (res.instPs1?.ok) detectedInstaller = { kind: 'ps1', cmd: { file: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', '{repoDir}/scripts/manage-plugin.ps1', '-Action', 'install', '-PluginsDirectory', '{pluginsDir}'], cwd: '{repoDir}' } };
    else if (res.instPy?.ok) detectedInstaller = { kind: 'py', cmd: { file: 'python', args: ['{repoDir}/scripts/install.py'] } };
    else if (res.rootInstPs1?.ok) detectedInstaller = { kind: 'ps1', cmd: { file: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', '{repoDir}/install.ps1'], cwd: '{repoDir}' } };
  }

  const defaultLocalPluginDir = `~/.gemini/config/plugins/${guessedId}`;
  const effectiveLocalFile = localDir
    ? (fs.existsSync(path.join(localDir, 'plugin.json')) ? path.join(localDir, 'plugin.json') : (versionType === 'regex' ? path.join(localDir, 'server.py') : path.join(localDir, 'package.json')))
    : `${defaultLocalPluginDir}/plugin.json`;

  let updater;
  if (localHasGit) {
    updater = detectedInstaller
      ? { type: 'repo_pull_and_run', repoDir: rawLocalDir, postCommands: [detectedInstaller.cmd] }
      : { type: 'git_pull', repoDir: rawLocalDir };
  } else if (repo && detectedInstaller) {
    updater = { type: 'clone_and_run', postCommands: [detectedInstaller.cmd] };
  } else if (fs.existsSync(path.join(PLUGINS_DIR, guessedId, '.git'))) {
    updater = { type: 'git_pull', repoDir: defaultLocalPluginDir };
  } else {
    updater = { type: 'readonly' };
  }

  const manifest = remoteManifest || localManifest;
  const desc = String(manifest?.description || '').trim();
  const suggestion = {
    id: guessedId,
    name: String(manifest?.displayName || manifest?.name || guessedId),
    role: desc ? (desc.length > 42 ? desc.slice(0, 42) + '…' : desc) : '自定义插件',
    repo,
    branch,
    versionSource: {
      type: versionType,
      localFile: effectiveLocalFile,
      remoteFile,
      field: versionType === 'json' ? 'version' : undefined,
      pattern: versionType === 'regex' ? versionPattern : undefined
    },
    updater
  };

  return {
    ok: true,
    detected: {
      repo,
      branch,
      hasRemoteManifest: Boolean(remoteManifest),
      remoteVersion: remoteManifest?.version || null,
      installerKind: detectedInstaller?.kind || null,
      localHasGit
    },
    suggestion
  };
}

async function upsertRegistryPlugin(pluginInput) {
  try {
    const clean = sanitizePluginEntry(pluginInput);
    const reg = loadRegistry();
    const idx = reg.plugins.findIndex((p) => p.id === clean.id);
    const isEdit = idx >= 0;
    if (isEdit) reg.plugins[idx] = clean;
    else reg.plugins.push(clean);
    reg.hiddenAutoIds = (reg.hiddenAutoIds || []).filter((x) => x !== clean.id);
    saveRegistry(reg);
    return {
      ok: true,
      action: isEdit ? 'updated' : 'added',
      plugin: clean,
      message: isEdit ? `已更新插件「${clean.name}」的注册配置。` : `已将「${clean.name}」加入 AGY 维护中心注册表。`,
      status: await getToolboxStatus({ checkRemote: false })
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function removeRegistryPlugin({ id, hideAuto = false, unhide = false } = {}) {
  const cleanId = String(id || '').trim().toLowerCase();
  if (!cleanId) return { ok: false, error: '请提供要操作的插件 id。' };
  const reg = loadRegistry();

  if (unhide) {
    reg.hiddenAutoIds = (reg.hiddenAutoIds || []).filter((x) => x !== cleanId);
    saveRegistry(reg);
    return {
      ok: true,
      message: `已恢复显示插件「${cleanId}」。`,
      status: await getToolboxStatus({ checkRemote: false })
    };
  }

  const beforeLen = reg.plugins.length;
  reg.plugins = reg.plugins.filter((p) => p.id !== cleanId);
  const removedManaged = reg.plugins.length !== beforeLen;
  if (hideAuto || !removedManaged) {
    reg.hiddenAutoIds = [...new Set([...(reg.hiddenAutoIds || []), cleanId])];
  }
  saveRegistry(reg);
  return {
    ok: true,
    message: removedManaged
      ? `已从注册表移除「${cleanId}」（仅移除管理配置，不删除插件文件）。`
      : `已在面板隐藏自动发现插件「${cleanId}」（随时可一键恢复显示）。`,
    status: await getToolboxStatus({ checkRemote: false })
  };
}

// ---------------- Localization & System Maintenance ----------------

async function downloadAndStageLocalization() {
  const logs = [];
  const currentAsar = inspectAsar(ASAR_PATH);
  if (!currentAsar?.version) {
    return { ok: false, error: '无法读取本地 app.asar 版本，中止下载。', logs };
  }
  const hostVer = currentAsar.version;
  logs.push(`本地客户端版本：v${hostVer}（当前状态：${currentAsar.localized ? '已汉化' : '官方英文原版'}）`);

  if (!currentAsar.localized) {
    const curBak = inspectAsar(ASAR_BAK_PATH);
    if (!curBak || curBak.version !== hostVer || curBak.localized) {
      const origHash = sha256File(ASAR_PATH);
      fs.copyFileSync(ASAR_PATH, ASAR_BAK_PATH);
      if (sha256File(ASAR_BAK_PATH) !== origHash) {
        return { ok: false, error: '原版 app.asar.bak 备份哈希校验失败，中止。', logs };
      }
      logs.push(`已自动备份原版 v${hostVer} → app.asar.bak（SHA-256 校验通过）`);
    }
  }

  const baseDownload = `https://github.com/antigravity-cn-community/Antigravity-Chinese-Localization/releases/download/v${hostVer}`;
  const sumUrl = `${baseDownload}/SHA256SUMS.txt`;
  const zipUrl = `${baseDownload}/default.zip`;

  let sumsText;
  try {
    sumsText = await fetchText(sumUrl, 15000);
  } catch {
    const latest = await getLatestZhReleaseTag(12000).catch(() => null);
    return {
      ok: false,
      versionMismatch: true,
      error: `未找到与本机 v${hostVer} 完全匹配的汉化 Release（上游最新为 ${latest?.ok ? latest.tag : '未知'}），为防白屏已安全拦截。`,
      logs
    };
  }

  const parseSum = (fname) => {
    const line = sumsText.replace(/^\uFEFF/, '').split(/\r?\n/).find((l) => new RegExp(`\\s+\\*?${fname.replace(/\./g, '\\.')}\\s*$`).test(l));
    const hash = line ? line.trim().split(/\s+/)[0].toLowerCase() : null;
    return hash && /^[0-9a-f]{64}$/.test(hash) ? hash : null;
  };
  const expectedZip = parseSum('default.zip');
  const expectedReady = parseSum('app.asar.ready');
  if (!expectedZip || !expectedReady) {
    return { ok: false, error: '解析 SHA256SUMS.txt 失败，中止。', logs };
  }

  const tmpZip = path.join(os.tmpdir(), `agy-zh-v${hostVer}-${Date.now()}.zip`);
  try {
    logs.push(`正在下载官方 v${hostVer} 汉化包 default.zip ...`);
    await downloadFile(zipUrl, tmpZip, 90000);
    const actualZip = sha256File(tmpZip);
    if (actualZip !== expectedZip) {
      throw new Error(`default.zip SHA-256 不一致（预期 ${expectedZip.slice(0, 12)}，实际 ${actualZip.slice(0, 12)}）`);
    }
    logs.push(`default.zip SHA-256 校验通过 (${actualZip.slice(0, 12)})`);

    const extractPs = [
      PS_UTF8_PRELUDE,
      `$dest = '${ZH_DIR.replace(/'/g, "''")}'`,
      'if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest -Recurse -Force }',
      `Expand-Archive -LiteralPath '${tmpZip.replace(/'/g, "''")}' -DestinationPath $dest -Force`
    ].join('; ');
    const exRes = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', extractPs], { timeout: 60000 });
    if (!exRes.ok) throw new Error(exRes.stderr.trim() || exRes.error || '解压失败');

    const readyPath = path.join(ZH_DIR, 'app.asar.ready');
    if (!fs.existsSync(readyPath)) throw new Error('解压后未找到 app.asar.ready');
    const actualReady = sha256File(readyPath);
    if (actualReady !== expectedReady) throw new Error('app.asar.ready SHA-256 校验失败');
    const readyInfo = inspectAsar(readyPath);
    if (!readyInfo || readyInfo.version !== hostVer) {
      throw new Error(`内部版本校验失败（期望 ${hostVer}，实际 ${readyInfo?.version || '未知'}）`);
    }
    logs.push(`已校验并就绪：app.asar.ready (v${readyInfo.version}, ${readyInfo.sizeMB} MB, SHA-256 ${actualReady.slice(0, 12)})`);
    return {
      ok: true,
      message: `v${hostVer} 汉化包下载与双重 SHA-256 校验通过！现在可点击「排队替换汉化（退出即生效）」。`,
      logs,
      status: await getToolboxStatus({ checkRemote: false })
    };
  } catch (err) {
    return { ok: false, error: err.message, logs };
  } finally {
    try { if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip); } catch {}
  }
}

async function queueApplyOnExit({ mode = 'localize' } = {}) {
  const isRestore = mode === 'restore';
  const currentAsar = inspectAsar(ASAR_PATH);
  if (!currentAsar?.version) return { ok: false, error: '无法读取当前 app.asar 版本。' };

  const sourcePath = isRestore ? ASAR_BAK_PATH : path.join(ZH_DIR, 'app.asar.ready');
  const sourceInfo = inspectAsar(sourcePath);
  if (!sourceInfo) {
    return { ok: false, error: isRestore ? '未找到原版备份 app.asar.bak。' : '未找到已就绪的 app.asar.ready，请先点击「检查并下载匹配汉化」。' };
  }
  if (sourceInfo.version !== currentAsar.version) {
    return {
      ok: false,
      error: `安全拦截：目标文件版本 (v${sourceInfo.version}) 与当前客户端版本 (v${currentAsar.version}) 不一致，拒绝替换以防白屏。`
    };
  }

  await cancelApplyQueue();

  if (!isRestore && !currentAsar.localized) {
    const bakInfo = inspectAsar(ASAR_BAK_PATH);
    if (!bakInfo || bakInfo.version !== currentAsar.version || bakInfo.localized) {
      fs.copyFileSync(ASAR_PATH, ASAR_BAK_PATH);
    }
  }

  const expectedHash = sha256File(sourcePath);
  const relaunchShortcut = SHORTCUTS.find((p) => fs.existsSync(p)) || '';

  const psScript = `
$ErrorActionPreference = 'Stop'
$source = '${sourcePath.replace(/'/g, "''")}'
$target = '${ASAR_PATH.replace(/'/g, "''")}'
$expectedHash = '${expectedHash}'
$pendingFile = '${PENDING_FILE.replace(/'/g, "''")}'
$resultFile = '${LAST_RESULT_FILE.replace(/'/g, "''")}'
$logFile = '${WATCHER_LOG_PATH.replace(/'/g, "''")}'
$shortcut = '${relaunchShortcut.replace(/'/g, "''")}'
$exePath = '${AGY_EXE.replace(/'/g, "''")}'
$mode = '${isRestore ? 'restore' : 'localize'}'

function Write-Log($msg) {
  try {
    $line = "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff')] $msg\`r\`n"
    [System.IO.File]::AppendAllText($logFile, $line, [System.Text.UTF8Encoding]::new($false))
  } catch {}
}

function Save-Result($ok, $msg) {
  Write-Log "RESULT ok=$ok msg=$msg"
  $obj = [PSCustomObject]@{
    ok = $ok
    mode = $mode
    message = $msg
    finishedAt = (Get-Date).ToString('o')
  }
  $json = $obj | ConvertTo-Json -Compress
  [System.IO.File]::WriteAllText($resultFile, $json, [System.Text.UTF8Encoding]::new($false))
  if (Test-Path -LiteralPath $pendingFile) { Remove-Item -LiteralPath $pendingFile -Force -ErrorAction SilentlyContinue }
}

try {
  [System.IO.File]::WriteAllText($logFile, "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff')] STARTED pid=$PID mode=$mode\`r\`n", [System.Text.UTF8Encoding]::new($false))
} catch {}

if (-not (Test-Path -LiteralPath $pendingFile)) {
  Write-Log 'pendingFile missing at startup, exiting.'
  exit 0
}

try {
  $rawPending = [System.IO.File]::ReadAllText($pendingFile, [System.Text.UTF8Encoding]::new($false))
  $pendingObj = $rawPending | ConvertFrom-Json
  $pendingObj | Add-Member -NotePropertyName 'watcherPid' -NotePropertyValue $PID -Force
  $pendingObj | Add-Member -NotePropertyName 'detached' -NotePropertyValue $true -Force
  $updatedJson = $pendingObj | ConvertTo-Json -Depth 4
  [System.IO.File]::WriteAllText($pendingFile, $updatedJson, [System.Text.UTF8Encoding]::new($false))
  Write-Log "Registered detached watcherPid=$PID into pendingFile"
} catch {
  Write-Log ("Failed to update pendingFile with PID: " + $_.Exception.Message)
}

Start-Sleep -Milliseconds 400
$deadline = (Get-Date).AddMinutes(30)
while ((Get-Date) -lt $deadline) {
  if (-not (Test-Path -LiteralPath $pendingFile)) {
    Write-Log 'pendingFile removed (cancelled), exiting.'
    exit 0
  }
  $running = @(Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue)
  if ($running.Count -eq 0) {
    Write-Log 'Detected 0 Antigravity processes; proceeding to apply.'
    break
  }
  Start-Sleep -Milliseconds 400
}

$stillRunning = @(Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue)
if ($stillRunning.Count -gt 0) {
  Save-Result $false '等待 30 分钟超时，未检测到 Antigravity 完全退出，已自动取消排队。'
  exit 0
}

Start-Sleep -Milliseconds 400
$copied = $false
$lastErr = ''
for ($i = 0; $i -lt 30; $i++) {
  try {
    Copy-Item -LiteralPath $source -Destination $target -Force
    $actual = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLower()
    if ($actual -eq $expectedHash) {
      $copied = $true
      Write-Log "Copy & SHA-256 verified on attempt $($i + 1): $actual"
      break
    }
    $lastErr = "哈希不一致: $actual"
    Write-Log "Attempt $($i + 1) hash mismatch: $actual"
  } catch {
    $lastErr = $_.Exception.Message
    Write-Log "Attempt $($i + 1) copy error: $lastErr"
  }
  Start-Sleep -Milliseconds 500
}

if (-not $copied) {
  Save-Result $false ("替换失败: " + $lastErr)
  exit 1
}

Save-Result $true ($(if ($mode -eq 'restore') { '已无损还原官方英文原版并重新启动。' } else { '已完成中文汉化替换（SHA-256 复验通过）并自动重新启动。' }))

if ($shortcut -and (Test-Path -LiteralPath $shortcut)) {
  Write-Log "Relaunching via shortcut: $shortcut"
  Start-Process -FilePath $shortcut
} elseif (Test-Path -LiteralPath $exePath) {
  Write-Log "Relaunching via exe: $exePath"
  Start-Process -FilePath $exePath -ArgumentList '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1'
}
`;

  fs.writeFileSync(WATCHER_SCRIPT_PATH, '\uFEFF' + psScript, 'utf8');

  const vbsEscapedPs = WATCHER_SCRIPT_PATH.replace(/"/g, '""');
  const vbsScript = [
    'Set sh = CreateObject("WScript.Shell")',
    `sh.Run "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File ""${vbsEscapedPs}""", 0, False`,
    ''
  ].join('\r\n');
  fs.writeFileSync(WATCHER_VBS_PATH, '\uFEFF' + vbsScript, 'utf16le');

  const pendingMeta = {
    mode: isRestore ? 'restore' : 'localize',
    version: currentAsar.version,
    watcherPid: null,
    detached: true,
    launchMethod: 'schtasks',
    queuedAt: new Date().toISOString(),
    relaunchVia: relaunchShortcut || AGY_EXE
  };
  fs.writeFileSync(PENDING_FILE, JSON.stringify(pendingMeta, null, 2), 'utf8');

  const taskCmd = `wscript.exe //B //Nologo "${WATCHER_VBS_PATH}"`;
  const createRes = await execFileAsync('schtasks.exe', [
    '/Create', '/F',
    '/SC', 'DAILY',
    '/ST', '04:00',
    '/TN', WATCHER_TASK_NAME,
    '/TR', taskCmd
  ], { timeout: 15000 });
  if (!createRes.ok) {
    try { fs.unlinkSync(PENDING_FILE); } catch {}
    return {
      ok: false,
      error: `创建独立后台守护任务失败（无法脱离进程树）：${(createRes.stderr || createRes.stdout || createRes.error).trim()}`
    };
  }

  const runRes = await execFileAsync('schtasks.exe', ['/Run', '/TN', WATCHER_TASK_NAME], { timeout: 15000 });
  if (!runRes.ok) {
    await deleteWatcherTask();
    try { fs.unlinkSync(PENDING_FILE); } catch {}
    return {
      ok: false,
      error: `启动独立后台守护任务失败：${(runRes.stderr || runRes.stdout || runRes.error).trim()}`
    };
  }

  let verifiedPending = null;
  for (let i = 0; i < 40; i++) {
    await sleepMs(150);
    if (!fs.existsSync(PENDING_FILE)) break;
    try {
      const cur = JSON.parse(fs.readFileSync(PENDING_FILE, 'utf8').replace(/^\uFEFF/, ''));
      if (cur?.watcherPid && isPidAlive(Number(cur.watcherPid))) {
        verifiedPending = cur;
        break;
      }
    } catch {}
  }

  // 任务定义只需用于脱离 Job Object 拉起，拉起完成后立即删除避免定时重复触发
  await deleteWatcherTask();

  if (!verifiedPending) {
    try { fs.unlinkSync(PENDING_FILE); } catch {}
    return {
      ok: false,
      error: '独立后台守护进程启动超时（未能在 6 秒内确认脱离进程树），已安全中止排队。请检查 apply-on-exit.log。'
    };
  }

  return {
    ok: true,
    message: isRestore
      ? `已进入「等待退出自动还原」队列（独立守护进程 PID ${verifiedPending.watcherPid}，已脱离 Antigravity 进程树）。现在请正常完全退出 Antigravity，退出后将自动还原英文原版并重新打开。`
      : `已进入「等待退出自动汉化」队列（独立守护进程 PID ${verifiedPending.watcherPid}，已脱离 Antigravity 进程树）。现在请正常完全退出 Antigravity，退出后 1～2 秒内将自动替换 app.asar、复验哈希并重开。`,
    pendingQueue: verifiedPending,
    status: await getToolboxStatus({ checkRemote: false })
  };
}

async function cancelApplyQueue() {
  const pending = readPendingQueue();
  if (fs.existsSync(PENDING_FILE)) {
    try { fs.unlinkSync(PENDING_FILE); } catch {}
  }
  if (pending?.watcherPid && isPidAlive(Number(pending.watcherPid))) {
    try { process.kill(Number(pending.watcherPid)); } catch {}
  }
  await deleteWatcherTask();
  return {
    ok: true,
    message: pending ? '已取消待执行的退出替换排队。' : '当前没有排队任务。',
    status: await getToolboxStatus({ checkRemote: false })
  };
}

async function fixCdpShortcuts({ shortcutDirs } = {}) {
  const customDirs = Array.isArray(shortcutDirs)
    ? shortcutDirs.map((d) => (typeof d === 'string' && d.trim() ? expandPath(d) : null)).filter(Boolean)
    : [];
  const dirsB64 = Buffer.from(JSON.stringify(customDirs), 'utf8').toString('base64');

  const ps = `
${PS_UTF8_PRELUDE}
$ErrorActionPreference = 'Stop'
$parsedDirs = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${dirsB64}')) | ConvertFrom-Json
$customDirs = @()
foreach ($d in $parsedDirs) { if ($d) { $customDirs += [string]$d } }
if ($customDirs.Count -gt 0) {
  $dirs = $customDirs
} else {
  $dirs = @(
    [Environment]::GetFolderPath('Desktop'),
    [Environment]::GetFolderPath('CommonDesktopDirectory'),
    [Environment]::GetFolderPath('StartMenu'),
    [Environment]::GetFolderPath('CommonStartMenu'),
    (Join-Path $env:APPDATA 'Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar')
  )
}
$dirs = @($dirs | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -Unique)

$portPattern = '(^|\\s)--remote-debugging-port(=\\S*)?(?=\\s|$)'
$addrAnyPattern = '(^|\\s)--remote-debugging-address(=|\\s|$)'
function Test-NonLoopback([string]$arguments) {
  $flags = [regex]::Matches($arguments, '(?i)(^|\\s)--remote-debugging-address(?=\\s|=|$)')
  $vals = [regex]::Matches($arguments, '(?i)(^|\\s)--remote-debugging-address(?:=|\\s+)([^\\s]+)')
  if ($flags.Count -ne $vals.Count) { return $true }
  foreach ($m in $vals) {
    $v = $m.Groups[2].Value.Trim([char[]]@([char]34, [char]39)).ToLowerInvariant()
    if ($v -notin @('127.0.0.1', 'localhost', '::1', '[::1]')) { return $true }
  }
  return $false
}

$shell = New-Object -ComObject WScript.Shell
$updated = [Collections.Generic.List[string]]::new()
$unchanged = [Collections.Generic.List[string]]::new()
$skippedUnsafe = [Collections.Generic.List[string]]::new()
$errors = [Collections.Generic.List[string]]::new()
$details = [Collections.Generic.List[object]]::new()

foreach ($dir in $dirs) {
  foreach ($file in Get-ChildItem -LiteralPath $dir -Recurse -Filter *.lnk -ErrorAction SilentlyContinue) {
    try {
      $link = $shell.CreateShortcut($file.FullName)
      if (-not $link.TargetPath) { continue }
      $leaf = Split-Path -Leaf $link.TargetPath
      if ($leaf -ine 'Antigravity.exe') { continue }
      $linkArgs = [string]$link.Arguments
      $hasPort = ($linkArgs -match $portPattern)
      $hasAddr = ($linkArgs -match $addrAnyPattern)
      if (Test-NonLoopback $linkArgs) {
        $skippedUnsafe.Add($file.FullName)
        $details.Add([PSCustomObject]@{ path = $file.FullName; action = 'skipped_unsafe'; arguments = $linkArgs })
        continue
      }
      if ($hasPort -and $hasAddr) {
        $unchanged.Add($file.FullName)
        $details.Add([PSCustomObject]@{ path = $file.FullName; action = 'unchanged'; arguments = $linkArgs })
        continue
      }
      $next = $linkArgs.Trim()
      if (-not $hasPort) { $next = ($next + ' --remote-debugging-port=0').Trim() }
      if (-not $hasAddr) { $next = ($next + ' --remote-debugging-address=127.0.0.1').Trim() }
      $link.Arguments = $next
      $link.Save()
      $updated.Add($file.FullName)
      $details.Add([PSCustomObject]@{ path = $file.FullName; action = 'updated'; arguments = $next })
    } catch {
      $errors.Add("$($file.FullName): $($_.Exception.Message)")
      $details.Add([PSCustomObject]@{ path = $file.FullName; action = 'error'; error = $_.Exception.Message })
    }
  }
}

[PSCustomObject]@{
  found = $details.Count
  updated = @($updated)
  unchanged = @($unchanged)
  skippedUnsafe = @($skippedUnsafe)
  errors = @($errors)
  details = @($details)
} | ConvertTo-Json -Depth 4 -Compress
`;
  const r = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 25000 });
  if (!r.ok || !r.stdout.trim()) {
    return {
      ok: false,
      error: (r.stderr || r.error || '执行快捷方式检查脚本失败').trim(),
      status: await getToolboxStatus({ checkRemote: false })
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(r.stdout.trim().replace(/^\uFEFF/, ''));
  } catch (err) {
    return {
      ok: false,
      error: `解析快捷方式修复结果失败：${err.message}`,
      output: r.stdout.trim(),
      status: await getToolboxStatus({ checkRemote: false })
    };
  }
  const found = Number(parsed.found || 0);
  const updatedList = Array.isArray(parsed.updated) ? parsed.updated : [];
  const unchangedList = Array.isArray(parsed.unchanged) ? parsed.unchanged : [];
  const unsafeList = Array.isArray(parsed.skippedUnsafe) ? parsed.skippedUnsafe : [];
  const errList = Array.isArray(parsed.errors) ? parsed.errors : [];

  const summaryLines = [];
  if (found === 0) {
    summaryLines.push('未找到指向 Antigravity.exe 的快捷方式（.lnk）。');
  } else {
    if (updatedList.length) summaryLines.push(`已补齐本机回环 CDP 参数（${updatedList.length}）：${updatedList.join('；')}`);
    if (unchangedList.length) summaryLines.push(`已就绪无需改动（${unchangedList.length}）：${unchangedList.join('；')}`);
    if (unsafeList.length) summaryLines.push(`安全跳过非回环地址（${unsafeList.length}）：${unsafeList.join('；')}`);
    if (errList.length) summaryLines.push(`写入失败（${errList.length}，公共目录可能需要管理员权限）：${errList.join('；')}`);
  }
  const ok = found > 0 && errList.length === 0;
  return {
    ok,
    found,
    updated: updatedList,
    unchanged: unchangedList,
    skippedUnsafe: unsafeList,
    errors: errList,
    details: Array.isArray(parsed.details) ? parsed.details : [],
    output: summaryLines.join('\n'),
    error: ok ? '' : (summaryLines.join('；') || '未找到可修复的快捷方式'),
    status: customDirs.length ? undefined : await getToolboxStatus({ checkRemote: false })
  };
}

async function getResourceSnapshot() {
  const ps = `
${PS_UTF8_PRELUDE}
$sys = Get-CimInstance Win32_OperatingSystem
$procs = Get-CimInstance Win32_Process | Where-Object {
  $_.Name -match '^Antigravity\\.exe$|^language_server\\.exe$' -or
  ($_.Name -match '^node\\.exe$|^python\\.exe$|^cua-driver\\.exe$' -and $_.CommandLine -match 'agy-capsule|agy-memory|context-mode|agy-toolbox|sidecars/|cua-driver|server\\.js')
}
$items = foreach ($p in $procs) {
  $cmd = [string]$p.CommandLine
  $role = $p.Name
  if ($p.Name -eq 'Antigravity.exe') {
    if ($cmd -match '--type=renderer') { $role = 'AGY-Renderer' }
    elseif ($cmd -match '--type=gpu-process') { $role = 'AGY-GPU' }
    elseif ($cmd -match 'sidecar_sdk') { $role = 'AGY-Sidecar' }
    elseif ($cmd -match '--type=utility') { $role = 'AGY-Utility' }
    else { $role = 'AGY-Main' }
  } elseif ($cmd -match 'agy-toolbox') { $role = 'MCP:agy-toolbox' }
  elseif ($cmd -match 'agy-memory') { $role = 'MCP:agy-memory' }
  elseif ($cmd -match 'context-mode|server\\.js') { $role = 'MCP:context-mode' }
  elseif ($cmd -match 'sidecars/') { $role = 'MCP:sci-lit' }
  [PSCustomObject]@{
    pid = $p.ProcessId
    role = $role
    wsMB = [math]::Round($p.WorkingSetSize/1MB, 1)
    privMB = [math]::Round($p.PrivatePageCount/1MB, 1)
    cpuSec = [math]::Round(($p.KernelModeTime+$p.UserModeTime)/1e7, 1)
  }
}
$sorted = @($items | Sort-Object privMB -Descending)
[PSCustomObject]@{
  capturedAt = (Get-Date).ToString('o')
  sysTotalGB = [math]::Round($sys.TotalVisibleMemorySize/1MB, 1)
  sysFreeGB = [math]::Round($sys.FreePhysicalMemory/1MB, 1)
  count = $sorted.Count
  totalWsGB = [math]::Round((($sorted | Measure-Object wsMB -Sum).Sum)/1024, 2)
  totalPrivGB = [math]::Round((($sorted | Measure-Object privMB -Sum).Sum)/1024, 2)
  top = @($sorted | Select-Object -First 12)
} | ConvertTo-Json -Depth 4 -Compress
`;
  const r = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 15000 });
  if (!r.ok) return { ok: false, error: r.stderr.trim() || r.error };
  try {
    return { ok: true, ...JSON.parse(r.stdout.trim().replace(/^\uFEFF/, '')) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ---------------- MCP Tool Definitions ----------------

const TOOLS = [
  {
    name: 'open_toolbox',
    title: 'AGY 维护中心',
    description: '打开 AGY 维护中心，管理中文汉化、恢复已归档会话、注册与更新插件、检查 CDP 快捷方式及进程内存。',
    inputSchema: { type: 'object', properties: {} },
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'AGY 维护中心' },
          { type: 'global', title: 'AGY 维护中心' }
        ]
      }
    }
  },
  {
    name: 'open_archived_conversations',
    title: '已归档会话',
    description: '打开已归档会话恢复面板（查看、搜索并通过官方 ConversationService 一键恢复被归档会话到侧边栏）。',
    inputSchema: { type: 'object', properties: {} },
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [{ type: 'aux_pane', title: '已归档会话' }]
      }
    }
  },
  {
    name: 'archived_cache_get',
    title: '读取已归档会话缓存',
    description: '供 UI 面板读取本地持久化的已归档会话缓存。',
    inputSchema: { type: 'object', properties: {} },
    _meta: { ui: { visibility: ['app'] } }
  },
  {
    name: 'archived_cache_sync',
    title: '同步已归档会话列表到面板缓存',
    description: '由 Agent 调用官方 ConversationService 查询或恢复归档会话后，将最新已归档列表写入面板缓存。',
    inputSchema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          description: '最新已归档会话数组（每项含 id, title, updateTime?, createTime?, projectId?, tags?）',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              title: { type: 'string' },
              updateTime: { type: 'string' },
              createTime: { type: 'string' },
              projectId: { type: 'string' },
              tags: { type: 'array', items: { type: 'string' } }
            },
            required: ['id']
          }
        },
        totalConversations: { type: 'number', description: '含未归档在内的总会话数（可选）' },
        unarchivedId: { type: 'string', description: '若刚恢复单条会话且未传全量 items，可仅传此 ID 从缓存移除' }
      }
    },
    _meta: { ui: { visibility: ['app', 'model'] } }
  },
  {
    name: 'toolbox_status',
    title: '检查汉化与插件状态',
    description: '检查本地 Antigravity 版本、中文汉化状态、原版备份、快捷方式 CDP 参数及全部注册/自动发现插件状态（可选免限流联网比对上游版本）。',
    inputSchema: {
      type: 'object',
      properties: {
        checkRemote: { type: 'boolean', description: '是否联网查询 GitHub 最新 Release 与插件版本/提交' }
      }
    },
    _meta: { ui: { visibility: ['app', 'model'] } }
  },
  {
    name: 'zh_download_and_stage',
    title: '检查并下载匹配汉化包',
    description: '按本机 Antigravity 精确版本拉取 Antigravity-Chinese-Localization 官方 Release 并校验双重 SHA-256。',
    inputSchema: { type: 'object', properties: {} },
    _meta: { ui: { visibility: ['app'] } }
  },
  {
    name: 'zh_queue_apply',
    title: '排队替换汉化或还原英文（退出即生效）',
    description: '启动零强杀等候脚本：待用户正常完全退出 Antigravity 后自动替换 app.asar、复验 SHA-256 并通过快捷方式重开。',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['localize', 'restore'] }
      },
      required: ['mode']
    },
    _meta: { ui: { visibility: ['app'] } }
  },
  {
    name: 'zh_cancel_queue',
    title: '取消退出替换排队',
    description: '取消当前挂起的退出自动替换等候脚本。',
    inputSchema: { type: 'object', properties: {} },
    _meta: { ui: { visibility: ['app'] } }
  },
  {
    name: 'plugin_update',
    title: '按声明式策略一键安装或更新插件',
    description: '根据注册表声明的策略一键安装或更新指定插件 ID（支持传 "suite" 一键安装未装的核心推荐社区套件，或传 "all" 更新全部已装非保护插件）。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '插件 id（任意已注册或自动发现的插件 id）、"suite"（安装未装核心推荐套件）或 "all"（更新全部已装插件）' }
      },
      required: ['id']
    },
    _meta: { ui: { visibility: ['app', 'model'] } }
  },
  {
    name: 'registry_list',
    title: '查看插件注册表与自动发现列表',
    description: '读取 registry.json 声明配置、本地自动发现插件及隐藏列表。',
    inputSchema: { type: 'object', properties: {} },
    _meta: { ui: { visibility: ['app', 'model'] } }
  },
  {
    name: 'registry_probe',
    title: '自动探测 GitHub 仓库或本地插件目录',
    description: '输入 GitHub 仓库（owner/repo 或 URL）和/或本地目录，自动探测分支、清单文件、版本来源与安装脚本并生成推荐注册配置。',
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'GitHub 仓库（如 owner/repo 或 https://github.com/owner/repo）' },
        localDir: { type: 'string', description: '可选本地插件或源码仓库路径' }
      }
    },
    _meta: { ui: { visibility: ['app', 'model'] } }
  },
  {
    name: 'registry_upsert',
    title: '新增或更新插件注册表条目',
    description: '向 registry.json 写入或修改一条声明式插件配置（支持 json/regex/git_sha 版本探测与 5 种通用更新策略）。',
    inputSchema: {
      type: 'object',
      properties: {
        plugin: {
          type: 'object',
          description: '插件声明对象：{ id, name?, role?, repo?, branch?, versionSource?, updater? }'
        }
      },
      required: ['plugin']
    },
    _meta: { ui: { visibility: ['app', 'model'] } }
  },
  {
    name: 'registry_remove',
    title: '移除或隐藏/恢复注册表插件',
    description: '从注册表移除托管条目，或隐藏/恢复自动发现插件（不删除磁盘上的实际插件文件）。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '插件 id' },
        hideAuto: { type: 'boolean', description: '移除后是否同时隐藏同名自动发现插件' },
        unhide: { type: 'boolean', description: '设为 true 时恢复显示此前隐藏的自动发现插件' }
      },
      required: ['id']
    },
    _meta: { ui: { visibility: ['app', 'model'] } }
  },
  {
    name: 'fix_cdp_shortcuts',
    title: '修复快捷方式 CDP 调试参数',
    description: '内置原生检查并补齐桌面/开始菜单/任务栏 Antigravity 快捷方式的仅本机回环调试参数（零外部脚本依赖，自动保护非回环地址）。',
    inputSchema: {
      type: 'object',
      properties: {
        shortcutDirs: {
          type: 'array',
          items: { type: 'string' },
          description: '可选：自定义要扫描的快捷方式目录列表（缺省扫描桌面、开始菜单与任务栏）'
        }
      }
    },
    _meta: { ui: { visibility: ['app'] } }
  },
  {
    name: 'resource_snapshot',
    title: 'Antigravity 内存与进程快检',
    description: '快速采样当前 Antigravity 主进程、渲染进程、GPU、语言服务与插件的内存及 CPU 占用。',
    inputSchema: { type: 'object', properties: {} },
    _meta: { ui: { visibility: ['app', 'model'] } }
  }
];

function summarizeStatus(st) {
  const zh = st.host.localized ? `已汉化 (${st.host.asarSizeMB} MB)` : `官方英文原版 (${st.host.asarSizeMB} MB)`;
  const plugins = st.plugins.map((p) => `${p.name}:${p.localVersion || (p.installed ? 'ok' : '未装')}`).join(', ');
  return `Antigravity v${st.host.version} · ${zh} · 备份:${st.backup.exists ? '有' : '无'} · CDP:${st.cdp.activePort ? '活跃' : '未活跃'} · 插件(${st.plugins.length})[${plugins}]`;
}

async function handleToolCall(name, args = {}) {
  switch (name) {
    case 'open_toolbox': {
      const st = await getToolboxStatus({ checkRemote: false });
      return { content: [{ type: 'text', text: summarizeStatus(st) }], structuredContent: st };
    }
    case 'open_archived_conversations': {
      const status = await getToolboxStatus({ checkRemote: false });
      const archived = status.archived;
      const summary = archived.syncedAt ? `已归档会话：${archived.items.length} 条` : '已归档会话尚未同步';
      return { content: [{ type: 'text', text: summary }], structuredContent: { viewMode: 'archived', archived, status } };
    }
    case 'archived_cache_get': {
      const archived = readArchivedCache();
      return {
        content: [{ type: 'text', text: `本地缓存含 ${archived.items.length} 条已归档会话` }],
        structuredContent: { ok: true, archived }
      };
    }
    case 'archived_cache_sync': {
      let cache;
      if (Array.isArray(args.items)) {
        cache = writeArchivedCache({ items: args.items, totalConversations: args.totalConversations });
      } else if (archivedString(args.unarchivedId)) {
        cache = removeArchivedFromCache(args.unarchivedId.trim());
      } else {
        const error = '请提供 items 或 unarchivedId';
        return { content: [{ type: 'text', text: error }], structuredContent: { ok: false, error }, isError: true };
      }
      return {
        content: [{ type: 'text', text: `已同步 ${cache.items.length} 条已归档会话到面板缓存` }],
        structuredContent: { ok: true, archived: cache }
      };
    }
    case 'toolbox_status': {
      const st = await getToolboxStatus({ checkRemote: Boolean(args.checkRemote) });
      return { content: [{ type: 'text', text: summarizeStatus(st) }], structuredContent: st };
    }
    case 'zh_download_and_stage': {
      const res = await downloadAndStageLocalization();
      return { content: [{ type: 'text', text: res.ok ? res.message : res.error }], structuredContent: res, isError: !res.ok };
    }
    case 'zh_queue_apply': {
      const res = await queueApplyOnExit({ mode: args.mode === 'restore' ? 'restore' : 'localize' });
      return { content: [{ type: 'text', text: res.ok ? res.message : res.error }], structuredContent: res, isError: !res.ok };
    }
    case 'zh_cancel_queue': {
      const res = await cancelApplyQueue();
      return { content: [{ type: 'text', text: res.message }], structuredContent: res };
    }
    case 'plugin_update': {
      const res = await updatePlugin(args.id || 'all');
      return { content: [{ type: 'text', text: res.message }], structuredContent: res, isError: !res.ok };
    }
    case 'registry_list': {
      const { registry, definitions } = await getMergedPluginDefinitions();
      const out = { ok: true, registryPath: REGISTRY_FILE, registry, definitions };
      return {
        content: [{ type: 'text', text: `注册表共 ${registry.plugins.length} 个托管插件，自动发现 ${definitions.length - registry.plugins.length} 个插件（文件：${REGISTRY_FILE}）` }],
        structuredContent: out
      };
    }
    case 'registry_probe': {
      const res = await probePluginSource({ repo: args.repo, localDir: args.localDir });
      return {
        content: [{ type: 'text', text: res.ok ? `已探测到 ${res.suggestion.id}（策略建议：${res.suggestion.updater.type}）` : res.error }],
        structuredContent: res,
        isError: !res.ok
      };
    }
    case 'registry_upsert': {
      const res = await upsertRegistryPlugin(args.plugin);
      return {
        content: [{ type: 'text', text: res.ok ? res.message : res.error }],
        structuredContent: res,
        isError: !res.ok
      };
    }
    case 'registry_remove': {
      const res = await removeRegistryPlugin({ id: args.id, hideAuto: Boolean(args.hideAuto), unhide: Boolean(args.unhide) });
      return {
        content: [{ type: 'text', text: res.ok ? res.message : res.error }],
        structuredContent: res,
        isError: !res.ok
      };
    }
    case 'fix_cdp_shortcuts': {
      const res = await fixCdpShortcuts({ shortcutDirs: args.shortcutDirs });
      return { content: [{ type: 'text', text: res.ok ? (res.output || '快捷方式已检查/更新') : res.error }], structuredContent: res, isError: !res.ok };
    }
    case 'resource_snapshot': {
      const res = await getResourceSnapshot();
      const summary = res.ok
        ? `系统剩余 ${res.sysFreeGB}/${res.sysTotalGB} GB · Antigravity 共 ${res.count} 进程，Private ${res.totalPrivGB} GB / WS ${res.totalWsGB} GB`
        : res.error;
      return { content: [{ type: 'text', text: summary }], structuredContent: res, isError: !res.ok };
    }
    default:
      return { content: [{ type: 'text', text: `Unknown tool: ${name}` }], isError: true };
  }
}

// ---------------- JSON-RPC 2.0 Stdio Transport ----------------

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

async function handleRequest(msg) {
  const { id, method, params } = msg;
  const reply = (result) => { if (id !== undefined) send({ jsonrpc: '2.0', id, result }); };
  const fail = (code, message) => { if (id !== undefined) send({ jsonrpc: '2.0', id, error: { code, message } }); };

  try {
    if (method === 'initialize') {
      return reply({
        protocolVersion: params?.protocolVersion || '2025-06-18',
        capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
        serverInfo: SERVER_INFO
      });
    }
    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      return;
    }
    if (method === 'ping') {
      return reply({});
    }
    if (method === 'tools/list') {
      return reply({ tools: TOOLS });
    }
    if (method === 'tools/call') {
      const out = await handleToolCall(params?.name, params?.arguments || {});
      return reply(out);
    }
    if (method === 'resources/list') {
      return reply({
        resources: [{
          uri: APP_URI,
          name: 'AGY 维护中心',
          description: '中文汉化、归档会话恢复与插件管理面板',
          mimeType: 'text/html;profile=mcp-app',
          _meta: { ui: { prefersBorder: false } }
        }]
      });
    }
    if (method === 'resources/read') {
      if (params?.uri !== APP_URI) return fail(-32602, `Unknown resource URI: ${params?.uri}`);
      const htmlPath = process.env.AGY_TOOLBOX_APP_HTML || path.join(__dirname, 'app.html');
      const html = fs.readFileSync(htmlPath, 'utf8');
      return reply({
        contents: [{
          uri: APP_URI,
          mimeType: 'text/html;profile=mcp-app',
          text: html,
          _meta: { ui: { prefersBorder: false } }
        }]
      });
    }
    return fail(-32601, `Method not found: ${method}`);
  } catch (err) {
    return fail(-32603, err?.message || String(err));
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed;
  try { parsed = JSON.parse(trimmed); } catch { return; }
  void handleRequest(parsed);
});
