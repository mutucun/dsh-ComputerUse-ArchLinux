# Linux 上的 DSH Computer Use

[English](README.md) · 简体中文

让 DeepSeek Harness 观察和操作 Linux 桌面。支持 **DSH 0.2.2-rc.5 至 0.3.0-rc.4、Node.js 24+**，在 Wayland、X11 和桌面门户之间按能力选择后端，支持截图、窗口聚焦、点击拖拽、键盘输入以及应用提供的 AT-SPI 控件操作。使用支持图像的模型查看截图。实测范围与限制见[测试说明](docs/testing.md)。

## 安装

在 Linux 会话里先装对应系统包。Wayland 原生后端需要：

```sh
sudo pacman -S --needed niri grim wtype python-gobject at-spi2-core
```

X11 需要 `xdotool`、ImageMagick 的 `import` 和 `xrandr`。GNOME、KDE 及没有 wlroots 专用输入协议的 Wayland 桌面使用 `xdg-desktop-portal`、PipeWire、GStreamer 和 `python-gobject`，首次选择屏幕或输入设备时会显示系统授权对话框。

`python-gobject` 和 `at-spi2-core` 供无障碍工具使用；只要截图和坐标输入时可跳过，并设 `accessibility: false`。后端还需要 `python-wayland`，Arch 没有这个包，系统 `pip` 又被 PEP 668 拦住。首次启动时插件会在 `~/.local/share/dsh-computer-use-archlinux/venv` 自建虚拟环境、从 PyPI 安装 `python-wayland==1.0.0`，之后直接复用，因此**首次启动需要联网**。可用 `pipIndexUrl` 换镜像，或用 `autoProvision: false` 自行管理环境。

从安装包所在目录执行安装。本地交付的安装包位于 `release/`；从源码构建可执行 `pnpm install --frozen-lockfile` 和 `pnpm pack --pack-destination .`。

```sh
dsh plugin --profile web add "$PWD/release/dsh-computer-use-archlinux-0.7.0.tgz"
```

从当前桌面会话重启 DSH。`pythonCommand` 默认为 `auto`，原生 Wayland 后端无需填写 Python 路径，X11 与门户后端使用系统 `python3`。首次保持 `readOnly: true`，确认可用后再开启输入。

## 支持的合成器

| 合成器 | 状态 |
| --- | --- |
| niri | 实机双屏验收通过 |
| Sway | 已在隔离无头 Sway 1.12 会话完整验收（识别、截图、聚焦、中文输入、点击、AT-SPI） |
| Hyprland | 已在隔离链路完整验收（识别、聚焦、截图、中文输入、点击、AT-SPI） |
| 通用 Wayland | 在隔离 Sway 上验收 `wlr-foreign-toplevel-management`、整屏截图、聚焦、中文输入、点击和 AT-SPI |
| X11 | 隔离 Xwayland + EWMH 验收通过；无窗口管理器时保留可见窗口回退 |
| GNOME / KDE / 其他桌面 | 通过 xdg-desktop-portal 提供屏幕与输入授权；需要用户在系统对话框确认，真实桌面授权流程仍需按会话手动验收 |

`compositor` 默认 `auto`，优先识别 niri、Sway 和 Hyprland，再识别 GNOME/KDE 桌面门户，最后尝试通用 Wayland。通用 Wayland 要求 `wlr-foreign-toplevel-management` 或 `ext-foreign-toplevel-list` 以及 `wlr-screencopy`，没有窗口几何时只能使用 `area: output`。桌面门户的截图与输入必须经过系统授权。工具名沿用 `niri_*`，表示 Linux 桌面操作，不代表必须使用 niri。

## 配置

默认不需要任何配置。要调整行为时，把下面条目加入 `$DSH_HOME/profiles/web/cordis.patch.yml`（默认 `DSH_HOME` 为 `~/.dsh`），已有同 ID 条目时编辑它：

```yaml
- id: computer-use-archlinux
  config:
    readOnly: false
    # pipIndexUrl: https://pypi.tuna.tsinghua.edu.cn/simple
    # pythonCommand: /自定义/解释器/bin/python
```

从 niri 会话重启 DSH。初次用 `niri_observe` 确认能列出窗口和显示器，再用 `niri_capture` 取图。应用窗口位置缺失时，可指定 `area: output` 截取它所在的显示器。要操作真实桌面，在配置中设 `readOnly: false`。建议按[实机步骤](docs/testing.md#物理桌面手动验收)先在临时应用中验证。

输入要求使用当前前台窗口的新截图。截图返回的 `snapshotId` 只允许一次输入，坐标以 DSH 返回的图片为准。整屏截图可能包含其他窗口，整屏上的坐标也可以点到它们。AT-SPI 的可用性取决于应用。完整参数见[配置参考](docs/configuration.md)。

关闭输入可改回 `readOnly: true`。卸载组合包可执行 `dsh plugin --profile web remove dsh-computer-use-archlinux`。

## 支持范围与署名

原生适配器覆盖 niri、Sway 和 Hyprland。通用 Wayland 适配器覆盖暴露 foreign-toplevel 和 wlroots 截图/输入协议的合成器。X11 在有 EWMH/RandR 时提供完整窗口列表和多桌面动作，没有窗口管理器时保留较小的可见窗口回退。桌面门户适配器覆盖提供 ScreenCast/RemoteDesktop 的桌面环境。

各后端分别验证截图、窗口定位和输入。GNOME/KDE 的真实系统授权对话框仍需要在对应会话手动确认，能力报告会明确列出降级项。发行及市场收录流程见[发布清单](docs/releasing.md)。

上游 [stevessr/dsh-niri](https://github.com/stevessr/dsh-niri/tree/2fa34ea7b97059b10c115b4a69194d5c53b9d2f2) **只支持 niri**。本项目参考并复用了它的 niri 实现——窗口与坐标模型、命令执行、工具定义和 Python Wayland helper 都源自该项目，原 [MIT 许可与署名](LICENSE) 一并保留——并在其上扩展了 Sway、Hyprland、通用 Wayland、X11 和桌面门户适配器，以及 Python 环境自动准备、DSH 组合包封装和 Linux 能力探测。
