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
