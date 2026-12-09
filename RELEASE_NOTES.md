# v0.3.4

面向 **Arch Linux + Wayland**，在 DSH `0.2.2-rc.5`、Node.js 24+ 上运行。

## 变化

- 修正 README 的署名表述：上游 `stevessr/dsh-niri` **只支持 niri**，本项目在其 niri 实现之上扩展为多合成器（niri、Sway、Hyprland，X11 规划中），因此不是等价移植。窗口与坐标模型、命令执行、工具定义与 Python helper 源自上游，MIT 许可与署名保留在 `LICENSE`。
- 本版只改文档，运行代码与 v0.3.2 相同。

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
dsh plugin --profile web add ./dsh-computer-use-archlinux-0.3.4.tgz
```
