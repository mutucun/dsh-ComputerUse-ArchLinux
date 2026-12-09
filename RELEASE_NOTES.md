# v0.3.1

面向 **Arch Linux + Wayland**，在 DSH `0.2.2-rc.5`、Node.js 24+ 上运行。

## 修复

- **键盘首字丢失**：`wtype` 创建虚拟键盘后，合成器异步应用键位表，首个按键常被丢弃。实测 Sway 1.12 无延迟时 5 次丢 3 次；加入 `keyboardSettleMs`（默认 150ms，即 `wtype -s 150`）后 5 次全部完整。
- **非 ASCII 输入在缺少 locale 时静默失败**：`wtype` 用进程 locale 解码文本，没有 UTF-8 locale 时中文直接丢失。现在插件透传 `LANG`/`LC_ALL`/`LC_CTYPE`，都缺失时补 `LC_CTYPE=C.UTF-8`。
- **Sway 解析错误**：工作区名是 `1` 且输出在独立的 `output` 字段（原按 niri 的 `output::num` 解析会得到 0 个窗口）；Sway 只把 `focused` 标在容器上，改为「含聚焦容器的工作区才算激活」。

## 新增验证

- 新增 `tests/fixtures/sway-acceptance.py`：在隔离的无头 Sway 会话中跑完整工具流程，不触碰操作者的桌面。
- Sway 1.12 实测全部通过：合成器识别、`niri_observe`、`con_id` 聚焦、窗口截图（1920×1053）、中文输入（`你好 sway` 完整到达）、指针点击（计数器 +1）、AT-SPI 树与控件激活（再 +1）。
- 编译、类型检查、lint、25 个 TypeScript 测试、5 个 Python 测试通过。

## 已知限制

- Hyprland 仍未在真实会话验收，仅夹具测试。
- Sway 的验收在隔离无头会话完成，未在物理多显示器 Sway 桌面上验证缩放与多屏坐标。
- GNOME、KDE、X11 未支持；GNOME/KDE 需要 portal `RemoteDesktop` 与 `ScreenCast`，属独立后端。
- 工具名沿用 `niri_*`。
- 拖拽、滚动未做实机验收。

## 升级

```sh
dsh plugin --profile web remove dsh-computer-use-archlinux
dsh plugin --profile web add ./dsh-computer-use-archlinux-0.3.1.tgz
```
