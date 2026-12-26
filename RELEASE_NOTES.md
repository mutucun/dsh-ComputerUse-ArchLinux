# v0.11.2

实时桌面会话现在会在空闲 30 秒后停止采集并释放名额。静止画面后台刷新时，Agent 可继续使用有效的 `frameId`。相同 PNG 可复用上一张附件，操作后仍须使用返回的新帧。

- 刷新失败时返回错误并撤销旧快照。动作批次出错后，请先确认哪些操作已生效。
- 官方 CUA、普通工具与后台采集共用队列。Portal 共享被撤销后，后台不会再次打开授权窗口。
- 只读模式下保留控件树读取，拒绝 `setValue`、`selectText`、`sendKeyEvent` 和 `toggleMouse`。
- 修正 Sway、通用 Wayland、Hyprland 和 X11 验收脚本对最后一次点击的判定。

工具名和配置项保持不变。无界面测试覆盖会话、CUA 和模拟 Portal 授权。新版图形会话的验收步骤见 [测试说明](https://github.com/mutucun/dsh-Linux-Computer-Use/blob/v0.11.2/docs/testing.md)。

---

# v0.11.1

采纳 PR #1 的滚动修复并重新打包。

- portal 使用 NotifyPointerAxisDiscrete
- KWin 6.8.80 前后步数补偿
- Input.amount 统一为 scroll pixels
- CUA 方向/轴修正与 X11 换算

---

# v0.11.0

持续帧流、会话限流和更多桌面验收。

## 新增

- `FrameStream` 单飞 latest-frame 流：丢到期 tick 计数，不堆积背压。
- `computer_session_*` 会话限流与暂停式动作批次。
- 共享验收脚本覆盖 Sway / Hyprland / X11 的 live session 流程。

---

# v0.10.2

切换到 npm Trusted Publishing（OIDC）发布，验证新的 Trusted Publisher 连接；无功能变化。

---

# v0.10.1

修复 v0.10.0 更新后 `dsh web` 启动失败的 ESM 循环依赖。

## 修复

- 将 `Input` 输入 schema 抽到 `src/input.ts`，解除 `backend.ts` ↔ `live-session.ts` 的循环导入和顶层 TDZ 求值。
- 新增 `tests/module-load.spec.ts`，用 Node 直接加载构建产物验证。

---

# v0.10.0

npm 包名改为 `dsh-linux-computer-use`，并更新插件显示名为 `Linux Computer Use`。

## 变化

- `.npm` 包名：`dsh-computer-use-archlinux` → `dsh-linux-computer-use`（旧包停止更新，留在 0.9.0）。
- `cordis.patch.yml` bundle 名、默认数据目录、文档和 release 文件名同步改名。
- locale 显示名：`Linux 桌面操控` → `Linux Computer Use`；描述补充官方 DSH cua provider 与实时桌面会话。

---

# v0.9.0

新增 Linux Skydive-style 实时桌面会话。

## 新增

- `computer_session_start`：绑定一个窗口/输出并启动 Agent-owned latest-frame session。
- `computer_session_frame`：获取该会话的最新截图。
- `computer_session_action`：在当前 frame token 上顺序执行最多 16 个动作，并返回下一帧。
- `computer_session_stop`：停止会话并释放刷新定时器。
- Frame token、Agent owner、过期时间和动作取消校验。

## 设计

- 当前实现是插件侧的实时桌面 runtime。它提供最新帧缓存和动作批处理，复用 Linux 的 Wayland、X11 与 Portal 适配器。
- DSH 宿主的 Agent loop、语音识别、实时 UI 标注仍是独立后续工作。

## 验证

- 58 个 TypeScript 测试、30 个 Python 测试、typecheck 和 lint 通过。

---

# v0.8.3

官方 CUA 适配器补全剩余四个方法。

## 变化

- `setValue`：优先 EditableText.set_text_contents，其次 Value.set_current_value。
- `selectText`：Text 接口唯一性匹配，支持 prefix/suffix 与 cursor_before/cursor_after。
- `sendKeyEvent`：AT-SPI 合成 key down/key up。
- `toggleMouse`：AT-SPI 合成鼠标按钮按下/释放（使用窗口中心点）。
- 能力声明加入这四个方法；新增 helper 与 cua-linux 单元测试。

## 验证

- 56 个 TypeScript 测试、30 个 Python 测试、typecheck、lint 通过。

---

# v0.8.2

官方 CUA 适配器补全元素级无障碍操作。

## 变化

- `getState` 返回带元素 ID 的 AT-SPI 树，支持 `listActions`、`invoke`、`performAction`。
- 支持 `relative: true` 窗口千分比坐标。
- 修复 `findApps` 的 `displayName` 字段和 `mouseMove` 的 `HoverResult` 返回结构。
- 官方 modifier 名称正确映射到 Linux 输入。

## 验证

- 55 个 TypeScript 测试、27 个 Python 测试、类型检查与 lint 通过。
- 新增官方 CuaApi facade 端到端测试和元素操作测试。

---

# v0.8.1

文档与发布流程更新，功能代码与 v0.8.0 相同。

## 变化

- 文档补充 npm 安装方式：`dsh plugin --profile web add dsh-computer-use-archlinux`。
- 新增 `.github/workflows/publish.yml`：推送 `v*` 标签时通过 npm Trusted Publishing (OIDC) 自动测试并发布，无需长期 token。
- 更新 README 与市场条目中的 Release 附件链接到 v0.8.1。

## 验证

- 沿用 v0.8.0：52 个 TypeScript 测试、27 个 Python 测试、类型检查与 lint 通过。

---

# v0.8.0

接入 DSH 官方 `@deepseek-ai/dsh-cua` provider。

## 新增

- DSH `0.3.0-rc.4` 及更高版本注册官方 `cua` provider，支持应用发现、应用选择、窗口列表、截图、激活、文本、按键、点击、移动、拖拽和滚动的统一接口。
- 保留全部 `niri_*` 工具，旧提示词继续可用。
- 官方 CUA channel 复用 Linux 的 niri、Sway、Hyprland、generic Wayland、X11 和 Portal 后端，并按 Agent 独立隔离。
- 新增 `docs/cua.md` 记录官方对象模型与 Linux 适配映射。

## 验证

- 52 个 TypeScript 测试（含 2 个官方 CUA 协议映射测试）、27 个 helper/foreign/portal Python 测试、类型检查与 lint 通过。
- 官方 CUA 包改为仅在宿主提供 0.3 服务时按需加载，旧 DSH 组合和单元测试不依赖其 peer 依赖图。

## 限制

- Linux 细粒度 `performAction`、`invoke`、`setValue` 和 `selectText` 仍优先通过 `niri_accessibility` / `niri_activate` 使用，官方 CUA 元素对象将在后续版本继续对齐。
- v0.8 目标是 DSH `0.3.0-rc.4` 版本线。旧 DSH 使用 v0.7.x。

---

# v0.7.2

修正不同 Linux 发行版的 xdg-desktop-portal RemoteDesktop 接口签名差异。

## 修复

- `NotifyPointerButton` 改用两个 `uint32` 参数，兼容 Ubuntu 及其他当前 Portal 接口实现。
- Portal 测试优先使用仓库内 introspection 夹具，避免系统 XML 版本差异导致 CI 假失败。

## 验证

- 50 个 TypeScript 测试、27 个 helper/foreign/portal Python 测试、类型检查与 lint 通过。
- v0.7.1 的功能代码不变，只有 Portal 输入协议兼容性修复和测试夹具修正。

---

# v0.7.1

仓库已迁移到 `mutucun/dsh-Linux-Computer-Use`。包名保持 `dsh-computer-use-archlinux`，用于兼容已经安装的 DSH profile。

## 变化

- 更新 `package.json` 的 repository URL、Linux 桌面描述和市场 Release 链接。
- 功能代码与 v0.7.0 相同。

## 验证

- 50 个 TypeScript 测试、27 个 helper/foreign/portal Python 测试、类型检查与 lint 已通过。
- 新包仅包含仓库元数据变化，适合直接替换现有 v0.7.0 安装。

---

# v0.7.0

扩展 Linux 桌面支持，兼容现有 DSH 0.2.2-rc.5 至 0.3.0-rc.4 版本线。

## 新增

- 通用 Wayland foreign-toplevel 适配器，支持 `wlr-foreign-toplevel-management` 的列表/聚焦与 `ext-foreign-toplevel-list` 的只读列表。缺少窗口几何时明确降级为输出截图。
- xdg-desktop-portal 适配器，支持 ScreenCast 和 RemoteDesktop 的用户授权、PipeWire 单帧 PNG、键盘/指针输入、撤销、EOF、SIGTERM、EOS 和空闲回收。
- X11 EWMH/RandR 多屏窗口归属、活动桌面与无窗口管理器回退，Xwayland 首次输入的 XTest 初始化。
- `accessibilityTargets` 独立语义目标列表，generic Wayland 没有窗口 PID 时仍可用唯一 PID/标题组合进行 AT-SPI 操作。

## 验证

- 50 个 TypeScript 测试、27 个 helper/foreign/portal Python 测试、类型检查与 lint 通过。
- 通用 Wayland 私有 Sway 验收通过：识别、聚焦、1920×1080 输出截图、中文输入、点击、AT-SPI 目标和激活，最终 count 2。
- X11 私有 Xwayland + EWMH 验收通过：识别、聚焦、1916×1051 窗口截图、中文输入、点击和 AT-SPI 激活，最终 count 2。
- GNOME/KDE 的真实系统授权窗口仍需在对应桌面手动确认，当前标记为待实测。

## 已知限制

- 通用 Wayland 协议没有可靠窗口几何，默认只能使用 `area: output`。ext foreign-toplevel 只读，不能聚焦。
- Portal 只分享用户在系统对话框选择的一个显示器，不管理应用窗口；输入需要 `readOnly: false` 和 RemoteDesktop 授权。
- X11 无窗口管理器时只能发现可见且有标题的窗口；浮动/平铺没有可移植语义。

## 升级

```sh
dsh plugin --profile web add ./dsh-computer-use-archlinux-0.7.0.tgz
```
