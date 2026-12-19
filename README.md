# AGY 维护中心（agy-toolbox）

面向 Windows 平台 Antigravity 客户端的零第三方依赖维护插件。内置 MCP 服务、交互式维护面板、生命周期检查钩子与归档会话恢复技能，帮助你一站式管理客户端中文汉化、已归档会话、本地/开源插件注册与更新、CDP 快捷方式参数及进程内存快照。

## 核心功能

- **中文汉化安全管理**
  - 按本机 Antigravity `app.asar` 精确版本匹配上游 `antigravity-cn-community/Antigravity-Chinese-Localization` Release，版本不一致时自动拦截防白屏。
  - 双重 SHA-256 校验（`default.zip` 与 `app.asar.ready`）与原版 `app.asar.bak` 自动备份。
  - 零强杀退出替换队列：通过独立后台守护任务等待 Antigravity 正常退出后再替换、复验哈希并重新启动，并支持一键排队还原英文原版。
  - 附带极速只读 `SessionStart` 钩子（零联网、零写盘），当官方自动更新将客户端覆盖回英文原版时温和提醒。
- **已归档会话搜索与恢复**
  - 提供独立「已归档会话」辅助栏入口与 `agy-archived-conversations` 技能。
  - 严格通过宿主官方 `ConversationService` 同步与恢复会话元数据，不在缓存中保存对话正文或认证令牌。
- **声明式插件注册表与一键更新**
  - 自动扫描 `~/.gemini/config/plugins/` 下的已安装插件，并与持久化注册表 `registry.json` 融合展示。
  - 支持输入 GitHub 仓库或本地目录自动探测分支、清单文件、版本来源与安装脚本。
  - 支持 3 种版本探测方式（`json` / `regex` / `git_sha`）与 5 种更新策略（`git_pull` / `repo_pull_and_run` / `clone_and_run` / `command` / `readonly`）。
  - 联网检查走 `github.com/releases/latest` 重定向、`raw.githubusercontent.com` 与 `git ls-remote`，避免 GitHub API 匿名限流；内置「本地补丁保护」「更新前二次确认」「排除一键更新全部」等防误操作开关。
- **快捷方式 CDP 参数检查与修复**
  - 检查桌面与开始菜单 `Antigravity.lnk` 快捷方式是否带有仅本机回环的远程调试参数（`--remote-debugging-port` 与 `--remote-debugging-address=127.0.0.1`），并可调用本地 `~/agy-capsule/scripts/enable-cdp.ps1` 一键修复。
- **进程与内存按需快检**
  - 零后台常驻轮询，按需采样当前 Antigravity 主进程、渲染进程、GPU、语言服务及插件进程的 Private / Working Set 内存与 CPU 占用。

## 目录结构

```text
agy-toolbox/
├── plugin.json                              # Antigravity 插件清单
├── mcp_config.json                          # MCP Server 启动配置（使用 ${PLUGIN_ROOT} / ${PLUGIN_DATA}）
├── hooks.json                               # SessionStart 汉化失效提醒钩子配置
├── assets/
│   └── logo.svg                             # 插件图标
├── hooks/
│   └── session-check.mjs                    # 极速只读 app.asar 汉化状态检查脚本
├── server/
│   ├── index.mjs                            # 零依赖 Node.js MCP Server（JSON-RPC 2.0 over stdio）
│   └── app.html                             # 内嵌交互式维护中心 UI（MCP App）
└── skills/
    └── archived-conversations/
        └── SKILL.md                         # 已归档会话同步与恢复技能说明
```

## 环境要求

- **操作系统**：Windows（当前汉化替换队列、快捷方式检查与内存采样基于 PowerShell / `schtasks` / WScript）。
- **运行时**：Node.js 18+（内置 `node:*` 模块即可运行，无需安装任何 npm 依赖）。
- **可选**：`git`（用于插件版本 SHA 比对、拉取或克隆更新）。

## 安装方式

将本仓库直接克隆到 Antigravity 全局插件目录即可，无需额外构建或安装依赖：

```powershell
git clone https://github.com/YeRongfeng/agy-toolbox.git "$HOME\.gemini\config\plugins\agy-toolbox"
```

重启 Antigravity 或刷新插件/MCP 列表后，即可在左侧栏 / 辅助栏中打开 **「AGY 维护中心」** 或 **「已归档会话」** 面板。

> 运行期生成的 `registry.json`、`archived-cache.json` 与退出替换临时脚本均保存在 Antigravity 分配的 `${PLUGIN_DATA}` 目录中，不会污染插件源码目录。

## 暴露的 MCP 工具

| 工具名 | 说明 |
| --- | --- |
| `open_toolbox` | 打开 AGY 维护中心主面板并返回当前状态摘要 |
| `open_archived_conversations` | 打开已归档会话恢复面板 |
| `archived_cache_get` | 读取本地已归档会话元数据缓存（面板内部调用） |
| `archived_cache_sync` | 将通过官方接口同步或恢复后的已归档会话元数据写入缓存 |
| `toolbox_status` | 检查本地客户端版本、汉化/备份状态、CDP 快捷方式及插件状态（可选联网比对） |
| `zh_download_and_stage` | 下载匹配当前客户端版本的汉化包并校验双重 SHA-256 |
| `zh_queue_apply` | 启动退出自动替换队列（`localize` 汉化 / `restore` 还原英文） |
| `zh_cancel_queue` | 取消当前挂起的退出替换排队 |
| `plugin_update` | 按注册表声明策略更新指定插件或全部非保护插件 |
| `registry_list` | 查看当前托管注册表、自动发现插件与隐藏列表 |
| `registry_probe` | 自动探测 GitHub 仓库或本地目录并生成推荐插件配置 |
| `registry_upsert` | 新增或更新注册表中的插件条目 |
| `registry_remove` | 移除托管条目，或隐藏/恢复自动发现插件（不删除磁盘文件） |
| `fix_cdp_shortcuts` | 检查并修复快捷方式 CDP 调试参数（依赖 `~/agy-capsule/scripts/enable-cdp.ps1`） |
| `resource_snapshot` | 采样当前 Antigravity 核心进程与插件的实时内存与 CPU 占用 |

## 注意事项

- 首次运行会自动在 `${PLUGIN_DATA}/registry.json` 中初始化一份社区常用插件示例注册表（`agy-capsule`、`agy-memory`、`context-mode`），你可在面板中自由增删、隐藏或自定义。
- `fix_cdp_shortcuts` 会调用 `~/agy-capsule/scripts/enable-cdp.ps1`；若本机未克隆 `agy-capsule`，点击修复时会给出明确提示，不影响其他功能正常使用。

## 许可证

本项目基于 [MIT License](./LICENSE) 开源。
