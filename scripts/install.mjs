#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import readline from 'node:readline';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const PLUGIN_NAME = 'agy-toolbox';

const RUNTIME_ITEMS = [
  'plugin.json',
  'mcp_config.json',
  'hooks.json',
  'assets',
  'hooks',
  'server',
  'skills',
  'LICENSE',
  'README.md'
];

const CORE_SUITE = [
  {
    id: 'agy-capsule',
    name: 'agy-capsule',
    repo: 'Lumidarin/agy-capsule',
    branch: 'main',
    kind: 'capsule'
  },
  {
    id: 'agy-memory',
    name: 'agy-memory',
    repo: 'maxLWS/agy-memory',
    branch: 'main',
    kind: 'memory'
  },
  {
    id: 'context-mode',
    name: 'context-mode',
    repo: 'Domush/antigravity-plugin-context-mode',
    branch: 'main',
    kind: 'context-mode'
  }
];

function getGeminiHome() {
  const envHome = process.env.GEMINI_HOME;
  if (envHome && envHome.trim() && !/\$\{|\$\{[^}]*\}/.test(envHome)) {
    return path.resolve(envHome.trim());
  }
  return path.join(os.homedir(), '.gemini');
}

function defaultPluginsDir() {
  return path.join(getGeminiHome(), 'config', 'plugins');
}

function hasExecutableOnPath(names) {
  const pathEnv = process.env.PATH || process.env.Path || '';
  for (const dir of pathEnv.split(path.delimiter).filter(Boolean)) {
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
  if (onPath) return { file: onPath, env: process.env };
  return { file: process.execPath, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } };
}

function findAgyCli() {
  const onPath = hasExecutableOnPath(process.platform === 'win32' ? ['agy.exe', 'agy.cmd'] : ['agy']);
  if (onPath) return onPath;
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const fallback = path.join(localAppData, 'agy', 'bin', 'agy.exe');
  if (fs.existsSync(fallback)) return fallback;
  return null;
}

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

function spawnCommandSync(file, args, options = {}) {
  const isBatch = process.platform === 'win32' && /\.(cmd|bat)$/i.test(String(file || '').trim());
  const targetFile = isBatch ? (process.env.ComSpec || 'cmd.exe') : file;
  const targetArgs = isBatch ? ['/d', '/s', '/c', buildBatchCommandLine(file, args)] : (Array.isArray(args) ? args : []);
  try {
    return spawnSync(targetFile, targetArgs, {
      encoding: 'utf8',
      ...options,
      ...(isBatch ? { windowsVerbatimArguments: true } : {})
    });
  } catch (err) {
    return { status: 1, stdout: '', stderr: err instanceof Error ? err.message : String(err), error: err };
  }
}

function tryAgy(args, timeout = 20000) {
  const bin = findAgyCli();
  if (!bin) return { found: false, status: -1, stdout: '', stderr: '' };
  const res = spawnCommandSync(bin, args, {
    timeout,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  return {
    found: true,
    status: res.status ?? 1,
    stdout: res.stdout || '',
    stderr: res.stderr || ''
  };
}

function copyRecursive(src, dst) {
  const st = fs.statSync(src);
  if (st.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      if (entry === '.git' || entry === 'node_modules') continue;
      copyRecursive(path.join(src, entry), path.join(dst, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}

function printHelp() {
  console.log([
    'AGY 维护中心 (agy-toolbox) 零依赖安装与体检脚本',
    '',
    '用法:',
    '  node scripts/install.mjs [install|doctor|uninstall] [选项]',
    '',
    '子命令:',
    '  install                 安装 agy-toolbox 到 Antigravity 插件目录（默认）',
    '  doctor                  全面体检插件文件、MCP 握手、钩子、运行时与严格清单校验',
    '  uninstall               卸载 agy-toolbox 插件目录（保留插件数据目录）',
    '',
    '选项:',
    '  --suite                 同时一键安装核心推荐社区套件（agy-capsule / agy-memory / context-mode）',
    '  --with-codex-castor     可选：同时安装纯上游 codex-castor（需本机已装 Python 与 Codex CLI）',
    '  --plugins-dir <path>    自定义 plugins 根目录（默认 ~/.gemini/config/plugins）',
    '  --dir <path>            直接指定 agy-toolbox 安装目录',
    '  --dry-run               仅预览将要执行的步骤，不修改磁盘',
    '  --no-enable             跳过自动调用 agy plugin enable',
    '  --skip-doctor           安装后跳过自动体检',
    '  -h, --help              显示帮助信息'
  ].join('\n'));
}

function parseArgs(argv) {
  const opts = {
    cmd: 'install',
    suite: false,
    withCodexCastor: false,
    pluginsDir: null,
    targetDir: null,
    dryRun: false,
    noEnable: false,
    skipDoctor: false,
    help: false
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === 'install' || a === 'doctor' || a === 'uninstall' || a === 'interactive') opts.cmd = a;
    else if (a === '--suite') opts.suite = true;
    else if (a === '--with-codex-castor') opts.withCodexCastor = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--no-enable') opts.noEnable = true;
    else if (a === '--skip-doctor') opts.skipDoctor = true;
    else if (a === '--plugins-dir' && argv[i + 1]) opts.pluginsDir = path.resolve(argv[++i]);
    else if (a.startsWith('--plugins-dir=')) opts.pluginsDir = path.resolve(a.slice('--plugins-dir='.length));
    else if (a === '--dir' && argv[i + 1]) opts.targetDir = path.resolve(argv[++i]);
    else if (a.startsWith('--dir=')) opts.targetDir = path.resolve(a.slice('--dir='.length));
  }
  const pluginsDir = opts.pluginsDir || defaultPluginsDir();
  const targetDir = opts.targetDir || path.join(pluginsDir, PLUGIN_NAME);
  return { ...opts, pluginsDir, targetDir };
}

function runCmd(file, args, options = {}) {
  const res = spawnCommandSync(file, args, {
    timeout: options.timeout ?? 120000,
    cwd: options.cwd,
    env: options.env || process.env,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  return {
    ok: res.status === 0 && !res.error,
    status: res.status ?? 1,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
    error: res.error ? res.error.message : ''
  };
}

function installCoreCommunityPlugin(item, pluginsDir, opts) {
  const destDir = path.join(pluginsDir, item.id);
  const alreadyInstalled = fs.existsSync(path.join(destDir, 'plugin.json'));
  if (alreadyInstalled) {
    console.log(`[SKIP] ${item.name} 已安装在 ${destDir}`);
    return true;
  }
  if (opts.dryRun) {
    console.log(`[DRY-RUN] 将拉取并安装核心社区插件 ${item.name} (${item.repo}) -> ${destDir}`);
    return true;
  }
  const gitBin = hasExecutableOnPath(process.platform === 'win32' ? ['git.exe', 'git.cmd'] : ['git']);
  if (!gitBin) {
    console.error(`[FAIL] 安装 ${item.name} 需要 git，但系统 PATH 未找到 git。`);
    return false;
  }
  const nodeRt = resolveNodeRuntime();

  if (item.kind === 'capsule') {
    const repoDir = path.join(os.homedir(), 'agy-capsule');
    if (!fs.existsSync(path.join(repoDir, '.git'))) {
      console.log(`[INFO] 克隆 ${item.repo} -> ${repoDir}`);
      const cl = runCmd(gitBin, ['-c', 'http.sslBackend=schannel', 'clone', '-b', item.branch, `https://github.com/${item.repo}.git`, repoDir]);
      if (!cl.ok) {
        console.error(`[FAIL] 克隆 agy-capsule 失败：${(cl.stderr || cl.error).trim()}`);
        return false;
      }
    }
    const inst = runCmd('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', path.join(repoDir, 'scripts', 'manage-plugin.ps1'),
      '-Action', 'install',
      '-PluginsDirectory', pluginsDir
    ], { cwd: repoDir });
    if (!inst.ok) {
      console.error(`[FAIL] 安装 agy-capsule 失败：${(inst.stderr || inst.stdout || inst.error).trim()}`);
      return false;
    }
    if (!opts.noEnable) tryAgy(['plugin', 'enable', 'agy-capsule']);
    console.log(`[OK]   已安装 ${item.name} -> ${destDir}`);
    return true;
  }

  if (item.kind === 'memory') {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mem-inst-'));
    try {
      console.log(`[INFO] 浅克隆 ${item.repo} ...`);
      const cl = runCmd(gitBin, ['-c', 'http.sslBackend=schannel', 'clone', '--depth', '1', '-b', item.branch, `https://github.com/${item.repo}.git`, tmpDir]);
      if (!cl.ok) {
        console.error(`[FAIL] 克隆 agy-memory 失败：${(cl.stderr || cl.error).trim()}`);
        return false;
      }
      const installArgs = [path.join(tmpDir, 'scripts', 'install.mjs'), 'install', '--dir', destDir];
      if (opts.noEnable) installArgs.push('--no-enable');
      const inst = runCmd(nodeRt.file, installArgs, { env: nodeRt.env });
      if (!inst.ok) {
        console.error(`[FAIL] 安装 agy-memory 失败：${(inst.stderr || inst.stdout || inst.error).trim()}`);
        return false;
      }
      console.log(`[OK]   已安装 ${item.name} -> ${destDir}`);
      return true;
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
  }

  if (item.kind === 'context-mode') {
    fs.mkdirSync(pluginsDir, { recursive: true });
    console.log(`[INFO] 克隆 ${item.repo} -> ${destDir}`);
    const cl = runCmd(gitBin, ['-c', 'http.sslBackend=schannel', 'clone', '-b', item.branch, `https://github.com/${item.repo}.git`, destDir]);
    if (!cl.ok) {
      console.error(`[FAIL] 克隆 context-mode 失败：${(cl.stderr || cl.error).trim()}`);
      return false;
    }
    if (!opts.noEnable) tryAgy(['plugin', 'enable', 'context-mode']);
    console.log(`[OK]   已安装 ${item.name} -> ${destDir}`);
    return true;
  }

  return false;
}

function installOptionalCodexCastor(opts) {
  const castorServer = path.join(getGeminiHome(), 'config', 'codex-castor', 'server.py');
  if (fs.existsSync(castorServer)) {
    console.log(`[SKIP] codex-castor 已安装在 ${path.dirname(castorServer)}`);
    return true;
  }
  if (opts.dryRun) {
    console.log('[DRY-RUN] 将拉取并安装可选纯上游社区插件 codex-castor (JAY201368/codex-castor)');
    return true;
  }
  const gitBin = hasExecutableOnPath(process.platform === 'win32' ? ['git.exe', 'git.cmd'] : ['git']);
  const pyBin = hasExecutableOnPath(process.platform === 'win32' ? ['python.exe', 'python3.exe'] : ['python3', 'python']);
  if (!gitBin || !pyBin) {
    console.warn(`[WARN] 跳过可选插件 codex-castor：缺少 ${!gitBin ? 'git' : ''}${!gitBin && !pyBin ? ' 与 ' : ''}${!pyBin ? 'python' : ''}。`);
    return false;
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-castor-inst-'));
  try {
    console.log('[INFO] 浅克隆上游纯官方版 JAY201368/codex-castor ...');
    const cl = runCmd(gitBin, ['-c', 'http.sslBackend=schannel', 'clone', '--depth', '1', '-b', 'main', 'https://github.com/JAY201368/codex-castor.git', tmpDir]);
    if (!cl.ok) {
      console.error(`[FAIL] 克隆 codex-castor 失败：${(cl.stderr || cl.error).trim()}`);
      return false;
    }
    const inst = runCmd(pyBin, [path.join(tmpDir, 'scripts', 'install.py'), '--python', pyBin]);
    if (!inst.ok) {
      console.error(`[FAIL] 安装 codex-castor 失败：${(inst.stderr || inst.stdout || inst.error).trim()}`);
      return false;
    }
    console.log('[OK]   已安装纯上游官方版 codex-castor');
    return true;
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

function runDoctor(targetDir) {
  let ok = true;
  const lines = [];
  const mark = (level, label, detail) => {
    if (level === 'FAIL') ok = false;
    lines.push(`[${level.padEnd(4)}] ${label}: ${detail}`);
  };

  // 1. 必需文件检查
  const required = [
    'plugin.json',
    'mcp_config.json',
    'hooks.json',
    'assets/logo.svg',
    'hooks/session-check.mjs',
    'server/index.mjs',
    'server/app.html',
    'skills/agy-archived-conversations/SKILL.md'
  ];
  const missing = required.filter((rel) => !fs.existsSync(path.join(targetDir, rel)));
  if (missing.length === 0) {
    const manifest = JSON.parse(fs.readFileSync(path.join(targetDir, 'plugin.json'), 'utf8'));
    mark('OK', 'Plugin files', `${targetDir} (v${manifest.version})`);
  } else {
    mark('FAIL', 'Plugin files', `缺少文件: ${missing.join(', ')}`);
  }

  // 2. JSON 解析检查
  try {
    for (const jf of ['plugin.json', 'mcp_config.json', 'hooks.json']) {
      JSON.parse(fs.readFileSync(path.join(targetDir, jf), 'utf8'));
    }
    mark('OK', 'JSON manifests', 'plugin.json / mcp_config.json / hooks.json 合法');
  } catch (err) {
    mark('FAIL', 'JSON manifests', err.message);
  }

  // 3. 运行时环境检查
  const nodeRt = resolveNodeRuntime();
  const gitBin = hasExecutableOnPath(process.platform === 'win32' ? ['git.exe', 'git.cmd'] : ['git']);
  const agyBin = findAgyCli();
  const nonAsciiProfile = /[^\x00-\x7f]/.test(os.homedir());
  mark('OK', 'Node runtime', `${nodeRt.file} (${process.version}${process.env.ELECTRON_RUN_AS_NODE ? ', ELECTRON_RUN_AS_NODE' : ''})`);
  mark(gitBin ? 'OK' : 'WARN', 'Git', gitBin || '未在 PATH 检测到 git（安装/更新开源插件时需要）');
  mark(agyBin ? 'OK' : 'WARN', 'agy CLI', agyBin || '未检测到 agy CLI（需在 Antigravity Plugins 面板手动确认启用）');
  if (nonAsciiProfile) {
    mark('WARN', 'User path', `检测到用户目录含非 ASCII 字符 (${os.homedir()})，若未装系统 Node.js，请确保系统 PATH 可用 node 或通过官方客户端启动`);
  }

  // 4. MCP stdio 冷启动握手 + app.html 内联 JS 校验
  const serverEntry = path.join(targetDir, 'server', 'index.mjs');
  if (fs.existsSync(serverEntry)) {
    const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-tb-doc-'));
    try {
      const rpcInput = [
        JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {} } }),
        JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
        JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri: 'ui://agy-toolbox/app.html' } })
      ].join('\n') + '\n';
      const run = spawnCommandSync(nodeRt.file, [serverEntry, `--data-dir=${tmpData}`], {
        input: rpcInput,
        timeout: 15000,
        env: nodeRt.env
      });
      if (run.status === 0 && run.stdout.trim()) {
        const resps = run.stdout.trim().split(/\r?\n/).map((l) => JSON.parse(l));
        const initInfo = resps[0]?.result?.serverInfo;
        const tools = resps[1]?.result?.tools || [];
        const hasOpen = tools.some((t) => t.name === 'open_toolbox' && t._meta?.['com.google.antigravity/ui']?.entrypoints?.length === 2);
        const hasArch = tools.some((t) => t.name === 'open_archived_conversations' && t._meta?.['com.google.antigravity/ui']?.entrypoints?.length === 1);
        const html = resps[2]?.result?.contents?.[0]?.text || '';
        const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
        if (scriptMatch) new vm.Script(scriptMatch[1], { filename: 'app.html.inline.js' });
        const cspClean = !/https?:\/\//i.test(html);
        if (initInfo?.version && hasOpen && hasArch && scriptMatch && cspClean) {
          mark('OK', 'MCP stdio + UI', `v${initInfo.version}, ${tools.length} tools, UI entrypoints OK, app.html ${html.length} B (CSP clean)`);
        } else {
          mark('FAIL', 'MCP stdio + UI', `握手返回不完整 (tools=${tools.length}, hasOpen=${hasOpen}, hasArch=${hasArch}, cspClean=${cspClean})`);
        }
      } else {
        mark('FAIL', 'MCP stdio + UI', `exit=${run.status} ${(run.stderr || '').trim().slice(0, 200)}`);
      }
    } catch (err) {
      mark('FAIL', 'MCP stdio + UI', err.message);
    } finally {
      try { fs.rmSync(tmpData, { recursive: true, force: true }); } catch {}
    }
  }

  // 5. SessionStart 钩子实跑校验
  const hooksFile = path.join(targetDir, 'hooks.json');
  if (fs.existsSync(hooksFile)) {
    try {
      const hooksObj = JSON.parse(fs.readFileSync(hooksFile, 'utf8'));
      const cmd = hooksObj?.['agy-toolbox-zh-check']?.SessionStart?.[0]?.command;
      if (cmd) {
        const hkRun = process.platform === 'win32'
          ? spawnSync(cmd, { cwd: os.tmpdir(), shell: true, encoding: 'utf8', timeout: 8000, env: { ...process.env, PLUGIN_ROOT: targetDir } })
          : spawnSync('sh', ['-c', cmd], { cwd: os.tmpdir(), encoding: 'utf8', timeout: 8000, env: { ...process.env, PLUGIN_ROOT: targetDir } });
        const out = (hkRun.stdout || '').trim();
        const parsed = out ? JSON.parse(out) : null;
        if (hkRun.status === 0 && parsed && typeof parsed === 'object') {
          mark('OK', 'SessionStart hook', `exit=0, valid JSON (${out.length} B)`);
        } else {
          mark('FAIL', 'SessionStart hook', `exit=${hkRun.status}, stdout=${out.slice(0, 120)}, stderr=${(hkRun.stderr || '').slice(0, 120)}`);
        }
      }
    } catch (err) {
      mark('FAIL', 'SessionStart hook', err.message);
    }
  }

  // 6. agy plugin validate --strict
  const val = tryAgy(['plugin', 'validate', targetDir, '--strict']);
  if (val.found) {
    const valOut = `${val.stdout}\n${val.stderr}`.trim();
    const onlyNodePathWarn = val.status !== 0
      && /validation failed in strict mode: 1 warning/i.test(valOut)
      && /command "node", used by server "toolbox", isn't on this machine's PATH/i.test(valOut);
    if (val.status === 0) {
      mark('OK', 'agy validate --strict', '0 warnings, passed');
    } else if (onlyNodePathWarn) {
      mark('WARN', 'agy validate --strict', '清单零错误（仅提示系统 PATH 无独立 node；Antigravity 客户端会自动回退内置 agy-node.cmd 启动 MCP）');
    } else {
      mark('FAIL', 'agy validate --strict', valOut);
    }
  }

  console.log(lines.join('\n'));
  return ok;
}

function runInstall(opts) {
  const { targetDir, pluginsDir } = opts;
  const sameDir = path.resolve(REPO_ROOT).toLowerCase() === path.resolve(targetDir).toLowerCase();

  if (opts.dryRun) {
    console.log(`[DRY-RUN] 目标插件目录: ${targetDir}`);
    if (!sameDir) {
      console.log(`[DRY-RUN] 将复制运行时文件: ${RUNTIME_ITEMS.join(', ')}, scripts/install.mjs`);
    } else {
      console.log('[DRY-RUN] 源目录与目标目录一致，跳过文件复制');
    }
    if (!opts.noEnable) console.log('[DRY-RUN] 将执行 agy plugin validate --strict 与 agy plugin enable agy-toolbox');
  } else {
    if (!sameDir) {
      fs.mkdirSync(targetDir, { recursive: true });
      // 清理旧目录名（若升级自 v1.3.0）
      const oldSkillDir = path.join(targetDir, 'skills', 'archived-conversations');
      if (fs.existsSync(oldSkillDir)) {
        fs.rmSync(oldSkillDir, { recursive: true, force: true });
      }
      for (const item of RUNTIME_ITEMS) {
        const src = path.join(REPO_ROOT, item);
        const dst = path.join(targetDir, item);
        if (!fs.existsSync(src)) continue;
        if (fs.existsSync(dst)) fs.rmSync(dst, { recursive: true, force: true });
        copyRecursive(src, dst);
      }
      const dstScripts = path.join(targetDir, 'scripts');
      fs.mkdirSync(dstScripts, { recursive: true });
      fs.copyFileSync(path.join(REPO_ROOT, 'scripts', 'install.mjs'), path.join(dstScripts, 'install.mjs'));
    }
    console.log(`[OK]   已安装 ${PLUGIN_NAME} 到 ${targetDir}`);

    if (!opts.noEnable) {
      const en = tryAgy(['plugin', 'enable', PLUGIN_NAME]);
      if (en.found && en.status === 0) {
        console.log(`[OK]   已自动启用 ${PLUGIN_NAME}`);
      } else if (en.found) {
        console.warn(`[WARN] agy plugin enable 返回 ${en.status}: ${(en.stderr || en.stdout).trim()}`);
      } else {
        console.log('[INFO] 未检测到 agy CLI；重启 Antigravity 后在 Plugins 面板确认启用「AGY 维护中心」即可。');
      }
    }
  }

  let suiteOk = true;
  if (opts.suite) {
    console.log('\n--- 安装核心推荐社区套件 (agy-capsule / agy-memory / context-mode) ---');
    for (const item of CORE_SUITE) {
      if (!installCoreCommunityPlugin(item, pluginsDir, opts)) suiteOk = false;
    }
  }

  if (opts.withCodexCastor) {
    console.log('\n--- 安装可选纯上游社区插件 (codex-castor) ---');
    installOptionalCodexCastor(opts);
  }

  if (!opts.dryRun && !opts.skipDoctor) {
    console.log('\n--- 运行安装体检 (doctor) ---');
    const docOk = runDoctor(targetDir);
    if (!docOk) process.exitCode = 1;
  }

  if (!suiteOk) process.exitCode = 1;
  console.log('\n完成！重启 Antigravity 或刷新插件/MCP 列表后，可在左侧栏「AGY 维护中心」或右上角「+ → 已归档会话」中使用。');
}

function runUninstall(opts) {
  if (opts.dryRun) {
    console.log(`[DRY-RUN] 将删除插件目录: ${opts.targetDir}（保留插件数据目录）`);
    return;
  }
  if (fs.existsSync(opts.targetDir)) {
    fs.rmSync(opts.targetDir, { recursive: true, force: true });
    console.log(`[OK]   已卸载 ${PLUGIN_NAME} (${opts.targetDir})，用户数据目录已保留。`);
  } else {
    console.log(`[INFO] 未找到已安装的 ${PLUGIN_NAME} (${opts.targetDir})。`);
  }
}

async function runInteractive(opts) {
  console.log('============================================================');
  console.log('  AGY 维护中心 (agy-toolbox) Windows 一键安装向导');
  console.log('============================================================');
  console.log('');
  console.log('请选择安装模式：');
  console.log('  [1] 仅安装 AGY 维护中心 (agy-toolbox)');
  console.log('  [2] 一键安装 AGY 维护中心 + 核心推荐社区套件');
  console.log('      (agy-capsule + agy-memory + context-mode)');
  console.log('  [3] 一键安装核心套件 + 可选纯上游 codex-castor');
  console.log('      (需本机已安装 Python 与 Codex CLI)');
  console.log('  [4] 运行现有安装体检 (doctor)');
  console.log('  [0] 退出');
  console.log('');
  if (process.env.ELECTRON_RUN_AS_NODE) {
    console.log('[提示] 当前通过 Antigravity 内置 Node 运行时执行。');
    if (/[^\x00-\x7f]/.test(os.homedir())) {
      console.log('[提示] 检测到当前 Windows 用户名包含非 ASCII 字符，建议安装官方 Node.js LTS 以获最佳兼容性。');
    }
    console.log('');
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise((resolve) => rl.question('请输入序号 [默认 2]: ', (ans) => { rl.close(); resolve(ans); }));
  const choice = (answer || '').trim() || '2';
  console.log('');
  if (choice === '0') return;
  if (choice === '1') { runInstall({ ...opts, suite: false, withCodexCastor: false }); return; }
  if (choice === '2') { runInstall({ ...opts, suite: true, withCodexCastor: false }); return; }
  if (choice === '3') { runInstall({ ...opts, suite: true, withCodexCastor: true }); return; }
  if (choice === '4') { if (!runDoctor(opts.targetDir)) process.exitCode = 1; return; }
  console.error(`[FAIL] 无效选项: ${choice}`);
  process.exitCode = 1;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }
  if (opts.cmd === 'interactive') {
    await runInteractive(opts);
    return;
  }
  if (opts.cmd === 'doctor') {
    const ok = runDoctor(opts.targetDir);
    if (!ok) process.exitCode = 1;
    return;
  }
  if (opts.cmd === 'uninstall') {
    runUninstall(opts);
    return;
  }
  runInstall(opts);
}

void main();
