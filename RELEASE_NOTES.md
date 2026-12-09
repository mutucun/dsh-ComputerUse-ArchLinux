# v0.5.2

面向 **Arch Linux**，在 DSH `0.2.2-rc.5`、Node.js 24+ 上运行。

## 文档与可复现性

- 三个隔离验收脚本改为从自身位置推导项目根目录，不再写死作者的家目录；解释器按 `DSH_ACCEPTANCE_PYTHON` → `.venv/bin/python` → `.venv-host/bin/python` 顺序挑选第一个能 `import wayland, gi` 的，找不到就报错退出。
- `docs/testing.md` 新增「隔离验收的复现」：系统包、venv 准备、三条可直接粘贴的命令、判定标准与失败时的日志位置。

## 修复

- **显示服务器与合成器探测忽略显式配置**：`desktop: auto` 与 `compositor: auto` 只看环境变量，忽略了 `waylandDisplay`、`display`、`socketPath`。从 systemd 等未导出 `WAYLAND_DISPLAY` 的环境启动时会被误判为「无法探测」。现在显式配置优先。CI 首次运行即暴露了这个问题。

## 新增

- **X11 后端**（`src/desktops/x11.ts`）：`xdotool` 窗口枚举与 XTest 输入、`import` 截图、`xprop` 读取 `WM_CLASS`/`_NET_WM_PID`/`_NET_WM_DESKTOP`、`xrandr` 输出几何。
- 新增 `desktop`（`auto`/`wayland`/`x11`）、`display` 与 `xdotoolCommand`/`xpropCommand`/`xrandrCommand`/`importCommand` 配置。
- 桌面选择：`auto` 优先 `WAYLAND_DISPLAY`，否则用 `DISPLAY`。
- AT-SPI 在 X11 下复用同一路径，helper 收到 `platform: x11` 时跳过 Wayland socket 校验。

## 验证

- X11 隔离会话（headless Sway + `Xwayland :97`）全流程通过：识别、聚焦、窗口截图 640×420、中文输入、指针点击、AT-SPI 树与激活。
- 34 个 TypeScript 测试、5 个 Python 测试、类型检查与 lint 通过；在清空 `WAYLAND_DISPLAY`/`DISPLAY`/`NIRI_SOCKET` 的环境下同样通过（CI 等价）。

## 已知限制

- X11 的 `float` 与 `tile` 无可移植语义，调用会明确报错；`move` 依赖 EWMH 窗口管理器。
- 未覆盖真实窗口管理器下的多桌面、装饰边框与混合 DPI。
- GNOME、KDE 需要 portal 后端，尚未实现。
- 工具名沿用 `niri_*`。

## 升级

```sh
dsh plugin --profile web remove dsh-computer-use-archlinux
dsh plugin --profile web add ./dsh-computer-use-archlinux-0.5.2.tgz
```
