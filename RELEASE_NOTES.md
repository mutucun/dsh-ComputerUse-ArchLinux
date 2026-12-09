# v0.4.0

面向 **Arch Linux + Wayland**，在 DSH `0.2.2-rc.5`、Node.js 24+ 上运行。

## 结构变化

- 新增 `Desktop` 接缝（`src/desktop.ts`）：截图、指针、键盘、无障碍与窗口动作统一到一处，`backend.ts` 只保留快照、校验、队列与附件等共享不变量。
- Wayland 成为该接缝的一个实现（`src/desktops/wayland.ts`），合成器差异下沉到第二级接缝 `WindowLayer`（niri / Sway / Hyprland）。
- 目的是给 X11 铺路：X11 的输入、截图与窗口模型都与 Wayland 不同，届时只需新增 `src/desktops/x11.ts`，不改工具层与共享后端。
- 新增 `docs/architecture.md` 说明分层、接缝理由与坐标约定。

## 验证

- 27 个 TypeScript 测试、5 个 Python 测试、类型检查与 lint 通过。
- 重构后回归：Sway 隔离会话全流程通过；Hyprland 隔离链路全流程通过（中文输入、点击 +1、AT-SPI 5 节点与激活 +1）。

## 已知限制

- Hyprland 与 Sway 的验收都在隔离会话完成，未覆盖物理多显示器与混合缩放。
- Hyprland 隔离链路启动偶发失败，重试可过；属测试夹具问题，不影响插件。
- X11 尚未实现。GNOME、KDE 需要 portal 后端。
- 工具名沿用 `niri_*`。

## 升级

```sh
dsh plugin --profile web remove dsh-computer-use-archlinux
dsh plugin --profile web add ./dsh-computer-use-archlinux-0.4.0.tgz
```
