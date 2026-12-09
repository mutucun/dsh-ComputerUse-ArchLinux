# v0.3.0

第三个预览版。面向 **Arch Linux + niri 26.04**，在 DSH `0.2.2-rc.5`、Node.js 24+ 上运行。

## 新增

- **窗口层接缝**：窗口枚举与语义动作从 niri 专属实现中拆出，niri 行为保持不变。
- **Sway 支持**：`swaymsg` 读取输出、工作区与容器树，按 `con_id` 执行聚焦、浮动、平铺与移动。
- **Hyprland 支持**：`hyprctl -j` 读取显示器与客户端，按十六进制地址执行 `focuswindow`、`movetoworkspace`、按需 `togglefloating`。
- 新增 `compositor`（`auto`/`niri`/`sway`/`hyprland`）、`swayCommand`、`hyprctlCommand`。
- 合成器校验泛化：`NIRI_SOCKET` 或 `SWAYSOCK` 与 Wayland socket 必须属于同一进程；缺失时跳过该检查。
- 截图与输入仍共用 wlroots 虚拟指针/键盘与 `grim`；缺少所需协议时启动即失败，不静默降级。

## 已验证

- niri：接缝重构后实机回归通过，6 个工具注册、`niri_observe` 返回 `DP-1`/`eDP-1` 与 11 个窗口，`readOnly: true`。
- Sway / Hyprland：7 个夹具测试覆盖树解析、坐标换算、动作参数、地址往返与变换归一化。
- 编译、类型检查、lint、18 个 TypeScript 测试、5 个 Python 测试通过。

## 已知限制

- Sway 与 Hyprland **未在真实会话验收**，仅夹具测试。
- GNOME、KDE、X11 未支持；GNOME/KDE 需要 portal `RemoteDesktop` 与 `ScreenCast`，属独立后端。
- 工具名沿用 `niri_*`。
- 首次启动需要网络（自动准备 Python 环境）。
- 拖拽、滚动、AT-SPI 控件动作未做实机验收。

## 升级

```sh
dsh plugin --profile web remove dsh-computer-use-archlinux
dsh plugin --profile web add ./dsh-computer-use-archlinux-0.3.0.tgz
```
