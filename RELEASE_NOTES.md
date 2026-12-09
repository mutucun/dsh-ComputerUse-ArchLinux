# v0.3.2

面向 **Arch Linux + Wayland**，在 DSH `0.2.2-rc.5`、Node.js 24+ 上运行。

## 修复

- **Hyprland 0.57 的 dispatcher**：该版本把关键字 dispatcher 换成 Lua 表达式，`hyprctl dispatch focuswindow address:0x...` 现在返回 exit 7。插件改为 `hl.dsp.focus({ window = ... })`、`hl.dsp.window.move({ workspace = N, window = ... })`、`hl.dsp.window.float({ action = "enable"|"disable", window = ... })`，并按 `hyprctl -j version` 在 Lua 与旧式关键字之间切换，0.56 及更早仍走旧路径。
- **Hyprland 输出缩放**：`hyprctl monitors` 报的是模式分辨率（物理像素），而窗口布局与客户端几何是逻辑坐标。原实现直接使用物理尺寸，在 `scale = 2` 的输出上点击会偏移整整一半。现在按 `width / scale` 计算逻辑矩形。

## 验证

- 隔离链路 headless Sway → niri → Hyprland（Hyprland 0.57 需要 `xdg_wm_base` v6，sway 1.12 只给 v5，由中间 niri 提供）。
- Hyprland 实测通过：识别为 `hyprland`、`niri_observe`、聚焦、窗口截图、中文输入 `你好 sway`、指针点击（计数器 +1）。
- AT-SPI 在该隔离链路未通过（`org.a11y.Status.IsEnabled` 为 false），需真实桌面补验。
- 编译、类型检查、lint、27 个 TypeScript 测试、5 个 Python 测试通过。

## 已知限制

- Hyprland 仍为实验性：AT-SPI 未验证，物理多屏与缩放组合未覆盖。
- Sway 的验收在隔离无头会话完成，未在物理多显示器桌面上验证。
- GNOME、KDE、X11 未支持。
- 工具名沿用 `niri_*`。

## 升级

```sh
dsh plugin --profile web remove dsh-computer-use-archlinux
dsh plugin --profile web add ./dsh-computer-use-archlinux-0.3.2.tgz
```
