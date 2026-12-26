# 变更日志

按版本倒序。每版都经过 `pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm test:helper`。

## 0.11.2

- 实时会话空闲 30 秒后自动回收，停止、到期和卸载都会取消采集并释放快照。
- 静止画面在后台刷新时可保留有效的 `frameId` 并复用图片附件，每次采集仍签发新快照。画面或窗口变化、执行输入、采集失败后，旧帧失效。
- 普通工具、实时刷新与官方 CUA 共用桌面队列。后台刷新只使用原 Portal 授权，支持取消待执行的 CUA 请求。
- 补齐四项 AT-SPI 写操作的只读检查，统一四种桌面验收的三次输入判定。

## 0.11.1

- 采纳 PR #1 的滚动修复：Portal `NotifyPointerAxisDiscrete` 离散滚轮、KWin 6.8.80 前后步数补偿、`Input.amount` 统一 scroll pixels（100 = 一行）、CUA `deltaLines` 方向/轴修正、X11 步数换算。

## 0.11.0

- 新增 `FrameStream` 单飞持续帧流：最新帧、`droppedFrames` 背压计数、`pause()/resume()` 避免自动刷新与动作批次争用 snapshot。
- 会话限流：总 session、每 Agent session、每分钟 start 与 action 批次。
- 可靠性回归：多显示器缩放/旋转坐标、窗口移动后旧快照失效、帧 token 过期拒绝。
- 共享验收脚本 `sway-acceptance.mjs` 增加 computer_session_* 全流程，覆盖 Sway / Hyprland / X11。
- 新增 `docs/skydive-host.md`：语音输入、连续 Agent loop、Web UI 标注的宿主集成边界。

## 0.10.2

- 切换到 npm Trusted Publishing（OIDC）发布，移除 `NPM_TOKEN` 认证；用于验证新的 Trusted Publisher 连接，无功能变化。

## 0.10.1

- 修复 ESM 循环依赖：`live-session.ts` 顶层读取 `Input` 导致 dsh 启动时出现 TDZ 错误。将 `Input` schema 移到 `src/input.ts`，`backend.ts` 重新导出；新增 `tests/module-load.spec.ts` 回归测试。

## 0.10.0

- npm 包名改为 `dsh-linux-computer-use`（原 `dsh-computer-use-archlinux`）。
- 更新 locale `meta.title` 显示名为 `Linux Computer Use`，描述补充官方 DSH cua provider 与实时桌面会话。

## 0.9.0

- 新增 Linux Skydive-style runtime：`computer_session_start`、`computer_session_frame`、`computer_session_action`、`computer_session_stop`。
- 每个会话按 Agent 隔离，只保留最新 frame，动作批次顺序执行，frame token 过期、会话超时和 stop 都会阻止旧坐标继续输入。
- 复用现有 Wayland、X11、Portal、snapshotId 和输入清理机制。

## 0.8.3

- 官方 CUA 适配器补全剩余四个方法：`setValue`（EditableText/Value）、`selectText`（Text, prefix/suffix, cursor_before/cursor_after）、`sendKeyEvent` 和 `toggleMouse`（AT-SPI 合成事件）。
- 能力声明加入 `setValue`、`selectText`、`sendKeyEvent`、`toggleMouse`。

## 0.8.2

- 官方 CUA 适配器补全元素级操作：`getState` 返回带元素 ID 的 AT-SPI 树，并支持 `listActions`、`invoke`、`performAction`。
- 支持 `relative: true` 窗口千分比坐标，以及官方 modifier 名称映射。
- 修复 `findApps` 返回 `displayName` 字段；`mouseMove` 返回官方 `HoverResult`。

## 0.8.1

- 文档补充 npm 安装方式：`dsh plugin --profile web add dsh-computer-use-archlinux`。
- 新增 GitHub Actions Trusted Publishing 工作流（`.github/workflows/publish.yml`），推送 `v*` 标签时通过 OIDC 自动测试并发布到 npm。
- 功能代码与 v0.8.0 相同。

## 0.8.0

- 接入 DSH 官方 `@deepseek-ai/dsh-cua` provider，提供 Linux App/Window 对象和 `cua` 工具，同时保留 `niri_*` 兼容工具。
- 复用现有 Wayland、X11、Portal 和 AT-SPI 适配器，加入 Agent 级 CUA channel 和官方生命周期。


## 0.7.2

- 修正 xdg-desktop-portal RemoteDesktop 的 `NotifyPointerButton` 参数签名，兼容 Ubuntu 等使用两个 `uint32` 参数的实现。
- Portal D-Bus 测试夹具改为优先使用仓库内接口定义，避免不同发行版接口 XML 版本差异影响 CI。

## 0.7.1

- 仓库重命名为 `mutucun/dsh-Linux-Computer-Use`，包名保持 `dsh-computer-use-archlinux` 以兼容现有 profile。
- 更新 package repository 元数据和市场 Release 链接，功能代码不变。

## 0.7.0

- 扩展到通用 Linux 桌面路径：X11 EWMH/RandR 多屏、通用 Wayland foreign-toplevel、xdg-desktop-portal ScreenCast/RemoteDesktop。
- 新增门户用户授权、PipeWire 截帧、输入会话撤销/EOF/EOS/超时回收。
- Xwayland 首次 XTest 输入增加零位移初始化，避免首字丢失。
- 通用 Wayland 在缺少窗口几何时降级为输出截图，并通过独立 AT-SPI PID/标题目标继续语义激活。

## 0.6.1

- `engines.dsh` 与 `peerDependencies` 改为显式预发布分支范围，避免 pnpm/npm 默认 semver 排除 `0.3.0-rc.1`。

## 0.6.0

- 兼容 DSH `0.3.0-rc.1`：放宽 `engines.dsh` 与 `peerDependencies` 范围；移除对内部子路径 `@deepseek-ai/dsh-computer-use/brand` 的依赖。

## 0.5.2

- 验收脚本改为路径自推导与解释器自动挑选，补「隔离验收的复现」文档。

## 0.5.1

- 修复 `desktop`/`compositor` 的 `auto` 探测忽略显式配置（`waylandDisplay`、`display`、`socketPath`）的问题。
- 新增 CI（GitHub Actions）与变更日志。

## 0.5.0

- 新增 X11 后端：`xdotool` 枚举与 XTest 输入、`import` 截图、`xprop` 读窗口属性、`xrandr` 取输出几何。
- 新增 `desktop`、`display` 与 X11 命令配置；`auto` 优先 Wayland，否则用 `DISPLAY`。
- X11 隔离会话（headless Sway + Xwayland）全流程验收通过。

## 0.4.0

- 抽出 `Desktop` 接缝：截图、指针、键盘、无障碍与窗口动作统一，`backend.ts` 只保留快照、校验、队列与附件。
- Wayland 成为接缝的一个实现，合成器差异下沉到 `WindowLayer`。
- 新增 `docs/architecture.md`。

## 0.3.4 / 0.3.3 / 0.3.2

- 0.3.2：支持 Hyprland 0.57 的 Lua dispatcher；修正 Hyprland 输出缩放（`monitors` 报物理尺寸）。
- 0.3.3：Hyprland 隔离链路验收通过，记录 AT-SPI 在隔离会话中的启动方式。
- 0.3.4：明确上游只支持 niri，本项目是多合成器扩展而非等价移植。

## 0.3.1

- 修复键盘首字丢失：`wtype` 建键位表后合成器异步应用，首个按键常被丢弃，加入 `keyboardSettleMs`（默认 150 ms）。
- 修复缺少 UTF-8 locale 时非 ASCII 输入静默失败：透传 `LANG`/`LC_ALL`/`LC_CTYPE`，都缺失时补 `LC_CTYPE=C.UTF-8`。
- 修复 Sway 工作区名与 `output` 字段解析、工作区激活判定。

## 0.3.0

- 抽出窗口层接缝，新增 Sway 与 Hyprland 后端。
- 新增 `compositor`、`swayCommand`、`hyprctlCommand`。

## 0.2.0

- `pythonCommand` 默认改为 `auto`：自动准备 `python-wayland` 虚拟环境，首次启动需联网。
- 新增 `autoProvision`、`dataDir`、`pipIndexUrl`、`provisionTimeoutMs`。

## 0.1.0

- 首个预览版：niri 后端，六个原生工具，默认只读。
