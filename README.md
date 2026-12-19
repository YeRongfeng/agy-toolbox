# AGY 维护中心（agy-toolbox）

面向 Windows 平台 Antigravity 客户端的零第三方依赖维护插件。内置 MCP 服务、交互式维护面板、生命周期检查钩子、归档会话恢复技能与一键社区套件安装器，帮助你一站式管理客户端中文汉化、已归档会话、社区插件一键安装/更新、CDP 快捷方式参数及进程内存快照。

## 核心功能

- **一键安装与管理社区插件套件**
  - 内置推荐核心社区套件预设（`agy-capsule`、`agy-memory`、`context-mode`）以及**可选**纯上游 `codex-castor`（`JAY201368/codex-castor`，默认不强装、需 Python 与 Codex CLI），下载 `agy-toolbox` 后即可通过 `install.bat`、`scripts/install.mjs --suite` 或面板顶部 **「一键安装推荐套件」** 一键拉取并启用。
  - 自动扫描 `~/.gemini/config/plugins/` 与全局 `~/.gemini/config/mcp_config.json`（只读脱敏发现），与持久化注册表 `registry.json` 融合展示，支持输入 GitHub 仓库或本地目录自动探测安装脚本。
  - 自动兼容无全局 `node` 的纯 Antigravity 环境（回退复用 `Antigravity.exe` 内置 Electron-Node 运行时）；联网检查走 `github.com/releases/latest` 重定向、`raw.githubusercontent.com` 与 `git ls-remote`，避免 GitHub API 匿名限流。
- **已归档会话自动同步与恢复**
  - 提供左侧栏「AGY 维护中心」与右侧辅助栏 **`+ → 已归档会话`** 常驻入口，配套 `agy-archived-conversations` 技能。
  - 从右侧辅助栏 **`+ → 已归档会话`** 首次打开且本地缓存为空时，自动向当前对话发送一次同步请求并通过宿主官方 `ConversationService` 拉取全部归档会话；点击 **「恢复到侧栏」** 即可一键取消归档。
  - 严格遵守安全边界：不读取私有数据库，不在缓存中保存对话正文或认证令牌。
- **中文汉化安全管理**
  - 按本机 Antigravity `app.asar` 精确版本匹配上游 `antigravity-cn-community/Antigravity-Chinese-Localization` Release，版本不一致时自动拦截防白屏。
  - 双重 SHA-256 校验（`default.zip` 与 `app.asar.ready`）与原版 `app.asar.bak` 自动备份。
  - 零强杀退出替换队列：通过独立后台守护任务等待 Antigravity 正常退出后再替换、复验哈希并重新启动，并支持一键排队还原英文原版。
  - 附带极速只读 `SessionStart` 钩子（跨工作目录并自动回退 `Antigravity.exe` / `agy-node.cmd`），当官方自动更新将客户端覆盖回英文原版时温和提醒。
- **原生快捷方式 CDP 参数检查与修复（零外部脚本依赖）**
  - 内置原生 PowerShell 逻辑检查并安全补齐桌面、开始菜单与任务栏 `Antigravity.lnk` 快捷方式的仅本机回环调试参数（`--remote-debugging-port=0 --remote-debugging-address=127.0.0.1`），幂等不重复追加，自动保护非回环地址。
- **进程与内存按需快检**
  - 零后台常驻轮询，按需采样当前 Antigravity 主进程、渲染进程、GPU、语言服务及插件进程的 Private / Working Set 内存与 CPU 占用。

## 目录结构

```text
agy-toolbox/
├── plugin.json                                  # Antigravity 插件清单（通过 agy plugin validate --strict）
├── mcp_config.json                              # MCP Server 启动配置
├── hooks.json                                   # SessionStart 汉化失效提醒钩子配置（跨 cwd + 无 node 回退）
├── install.bat                                  # Windows 双击一键安装向导（支持套件安装与体检）
├── scripts/
│   └── install.mjs                              # 零依赖安装 / 套件安装 / 卸载 / doctor 体检脚本
├── assets/
│   └── logo.svg                                 # 插件图标
├── hooks/
│   └── session-check.mjs                        # 极速只读 app.asar 汉化状态检查脚本
├── server/
│   ├── index.mjs                                # 零依赖 Node.js MCP Server（JSON-RPC 2.0 over stdio）
│   └── app.html                                 # 内嵌交互式维护中心 UI（MCP App）
└── skills/
    └── agy-archived-conversations/
        └── SKILL.md                             # 已归档会话同步与恢复技能说明
```

## 环境要求

- **操作系统**：Windows（汉化替换队列、快捷方式检查/修复与内存采样基于 PowerShell / `schtasks` / WScript）。
- **运行时**：Antigravity 客户端（自带内置 Node 运行时）或 Node.js 18+（零外部 npm 依赖）。
- **可选**：`git`（用于一键安装/更新社区开源插件）；若选装纯上游 `codex-castor`，需额外准备 Python 与 Codex CLI。

## 安装方式（任选其一）

### 方式一：双击一键安装（推荐，支持一套装上社区插件）

1. 克隆本仓库或点击 GitHub 页面 **Code → Download ZIP** 解压到本地任意目录；
2. 双击运行 **`install.bat`**，按提示选择：
   - `[1]` 仅安装 **AGY 维护中心**
   - `[2]` 一键安装 **AGY 维护中心 + 核心推荐社区套件**（`agy-capsule`、`agy-memory`、`context-mode`）
   - `[3]` 一键安装核心套件 + **可选纯上游 `codex-castor`**
   - `[4]` 运行安装体检（`doctor`）

也可直接用命令行执行：

```powershell
# 仅安装 agy-toolbox 并自动校验、启用与体检
node scripts/install.mjs install

# 一键安装 agy-toolbox + 核心 3 个社区插件（agy-capsule / agy-memory / context-mode）
node scripts/install.mjs install --suite

# 如需同时安装纯上游 codex-castor（可选）
node scripts/install.mjs install --suite --with-codex-castor
```

### 方式二：通过 `agy` CLI 直接安装

```powershell
agy plugin install https://github.com/YeRongfeng/agy-toolbox
agy plugin enable agy-toolbox
```

装好后打开左侧栏 **「AGY 维护中心」**，点击面板顶部的 **「一键安装推荐套件」** 同样可以一键拉取并启用 `agy-capsule`、`agy-memory`、`context-mode`。

### 方式三：手动克隆

```powershell
git clone https://github.com/YeRongfeng/agy-toolbox.git "$HOME\.gemini\config\plugins\agy-toolbox"
agy plugin enable agy-toolbox
```

重启 Antigravity 或刷新插件/MCP 列表后，即可在左侧栏打开 **「AGY 维护中心」**，或在右上角辅助栏 **`+ → 已归档会话`** 打开归档恢复面板。

> 运行期生成的 `registry.json`、`archived-cache.json` 与退出替换脚本均保存在 Antigravity 分配的 `PLUGIN_DATA` 目录（未设置时自动回退至 `~/.gemini/antigravity/plugin_data/agy-toolbox`），不会污染插件源码目录。

## 已归档会话使用说明

- **一键自动同步与恢复（推荐）**：在任意对话窗口点击右上角辅助栏 **`+ → 已归档会话`**。首次打开且缓存为空时，面板会自动向当前对话发送一次同步请求，由 `agy-archived-conversations` 技能调用宿主官方 `ConversationService` 写入缓存并自动刷新列表；之后点击会话旁的 **「恢复到侧栏」** 即可一键取消归档。
- **左侧全屏「AGY 维护中心」视图**：因宿主安全策略限制，全屏视图不开放直接发送消息能力；在该视图下可浏览/搜索本地缓存，或点击按钮一键复制触发 `agy-archived-conversations` 技能的指令。

## 暴露的 MCP 工具

| 工具名 | 说明 |
| --- | --- |
| `open_toolbox` | 打开 AGY 维护中心主面板并返回当前状态摘要 |
| `open_archived_conversations` | 打开已归档会话恢复面板（辅助栏入口） |
| `archived_cache_get` | 读取本地已归档会话元数据缓存（面板内部调用） |
| `archived_cache_sync` | 将通过官方接口同步或恢复后的已归档会话元数据写入缓存 |
| `toolbox_status` | 检查本地客户端版本、汉化/备份状态、CDP 快捷方式及插件状态（可选联网比对） |
| `zh_download_and_stage` | 下载匹配当前客户端版本的汉化包并校验双重 SHA-256 |
| `zh_queue_apply` | 启动退出自动替换队列（`localize` 汉化 / `restore` 还原英文） |
| `zh_cancel_queue` | 取消当前挂起的退出替换排队 |
| `plugin_update` | 安装或更新指定插件；传 `"suite"` 一键安装核心推荐套件，传 `"all"` 更新全部已装非保护插件 |
| `registry_list` | 查看当前托管注册表、自动发现插件（含全局 MCP）与隐藏列表 |
| `registry_probe` | 自动探测 GitHub 仓库或本地目录并生成推荐插件配置 |
| `registry_upsert` | 新增或更新注册表中的插件条目 |
| `registry_remove` | 移除托管条目，或隐藏/恢复自动发现插件（不删除磁盘文件） |
| `fix_cdp_shortcuts` | 原生检查并安全补齐桌面/开始菜单/任务栏快捷方式的本机回环 CDP 参数 |
| `resource_snapshot` | 采样当前 Antigravity 核心进程与插件的实时内存与 CPU 占用 |

## 故障排查（Doctor 体检）

若安装后左侧栏或辅助栏未出现「AGY 维护中心」，可运行内置体检定位原因：

```powershell
node "$HOME\.gemini\config\plugins\agy-toolbox\scripts\install.mjs" doctor
```

或运行 `install.bat doctor`。体检会依次核对：
1. 插件清单与必需文件完整性；
2. MCP Server stdio 冷启动握手、UI `entrypoints` 与 `app.html` 内联脚本语法；
3. `SessionStart` 钩子在不同工作目录与运行时下的执行结果；
4. `agy plugin validate --strict` 严格规范校验；
5. 本机 Node / `agy-node` / `git` / `agy` CLI 及非 ASCII 用户名路径提醒。

## 许可证

本项目基于 [MIT License](./LICENSE) 开源。
