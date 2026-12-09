# v0.3.3

面向 **Arch Linux + Wayland**，在 DSH `0.2.2-rc.5`、Node.js 24+ 上运行。

## 变化

- Hyprland 完成隔离链路验收：识别、聚焦、窗口截图、中文输入、指针点击、AT-SPI 树与控件激活全部通过。本版只更新验证记录与文档，运行代码与 v0.3.2 相同。
- 新增 `tests/fixtures/hyprland-acceptance.py`：headless Sway → niri → Hyprland 三层隔离链路，不触碰操作者桌面。

## 验证

- 27 个 TypeScript 测试、5 个 Python 测试、类型检查与 lint 通过。
- 三条合成器路径的实测记录见 `docs/testing.md`。

## 已知限制

- Hyprland 与 Sway 的验收都在隔离会话完成，未覆盖物理多显示器与混合缩放。
- GNOME、KDE、X11 未支持。
- 工具名沿用 `niri_*`。

## 升级

```sh
dsh plugin --profile web remove dsh-computer-use-archlinux
dsh plugin --profile web add ./dsh-computer-use-archlinux-0.3.3.tgz
```
