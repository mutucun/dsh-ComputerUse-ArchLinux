# v0.1.0

首个预览版。面向 **Arch Linux + niri 26.04**，在 DSH `0.2.2-rc.5`、Node.js 24+ 上运行。

## 包含

- 六个原生工具：`niri_observe`、`niri_capture`、`niri_window`、`niri_input`、`niri_accessibility`、`niri_activate`。
- 窗口枚举、稳定工作区 ID、显示器逻辑几何与缩放。
- `grim` 截图经 DSH 附件交给视觉模型；截图引用单次使用，输入前重新观察。
- Wayland 虚拟鼠标与 `wtype` 键盘输入：移动、点击、拖拽、滚动、按键、文字。
- 有界 AT-SPI 树与已声明动作的激活。
- 默认 `readOnly: true`；窗口动作通过 niri IPC socket 发送并校验回执。

## 已验证

- Arch Linux + niri `26.04 (8ed0da4)`、DSH `0.2.2-rc.5`、两块 125% 缩放屏幕（`eDP-1`、`DP-1`）。
- 两块屏均完成截图、聚焦、点击、中文输入和再次观察。
- 编译、类型检查、lint、11 个 TypeScript 测试、5 个 Python 测试通过。
- 预构建包在临时 Web profile 安装加载，注册 6 个工具，`niri_observe` 返回两块显示器且 `readOnly: true`。

## 已知限制

- 仅支持 niri；其他 Wayland 合成器和 X11 尚未适配。
- 拖拽、滚动、AT-SPI 控件动作已实现，但未包含本次实机验收。
- 平铺窗口常缺位置坐标，窗口级截图可能失败，可改用 `area: output` 或 AT-SPI。
- 整屏截图包含其他窗口，整屏坐标可点击到它们。
- 未移植上游依赖宿主补丁的 TypeScript-only 模式。

## 安装

见 [README.zh.md](README.zh.md#安装)。本 Release 附带 `dsh-computer-use-archlinux-0.1.0.tgz`。
