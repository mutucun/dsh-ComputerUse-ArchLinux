# Arch Linux 上的 DSH Computer Use

[English](README.md) · 简体中文

让 DeepSeek Harness 观察和操作当前 niri 桌面。面向 **Arch Linux、niri 26.04、DSH 0.2.2-rc.5 / 0.3.0-rc.1、Node.js 24+**，支持截图、窗口聚焦、点击拖拽、键盘输入以及应用提供的 AT-SPI 控件操作。使用支持图像的模型查看截图。实机验收状态见[测试说明](docs/testing.md)。

## 安装

在 niri 会话里先装系统包：

```sh
sudo pacman -S --needed niri grim wtype python-gobject at-spi2-core
```

`python-gobject` 和 `at-spi2-core` 供无障碍工具使用；只要截图和坐标输入时可跳过，并设 `accessibility: false`。后端还需要 `python-wayland`，Arch 没有这个包，系统 `pip` 又被 PEP 668 拦住。首次启动时插件会在 `~/.local/share/dsh-computer-use-archlinux/venv` 自建虚拟环境、从 PyPI 安装 `python-wayland==1.0.0`，之后直接复用，因此**首次启动需要联网**。可用 `pipIndexUrl` 换镜像，或用 `autoProvision: false` 自行管理环境。

从安装包所在目录执行安装。本地交付的安装包位于 `release/`；从源码构建可执行 `pnpm install --frozen-lockfile` 和 `pnpm pack --pack-destination .`。

```sh
dsh plugin --profile web add "$PWD/dsh-computer-use-archlinux-0.2.0.tgz"
```

从 niri 会话重启 DSH。`pythonCommand` 默认为 `auto`，无需填写 Python 路径。首次保持 `readOnly: true`，确认可用后再开启输入。

## 支持的合成器

| 合成器 | 状态 |
| --- | --- |
| niri | 实机验收通过 |
| Sway | 已在隔离无头 Sway 1.12 会话完整验收（识别、截图、聚焦、中文输入、点击、AT-SPI） |
| Hyprland | 已在隔离链路完整验收（识别、聚焦、截图、中文输入、点击、AT-SPI） |
| X11 | 已在隔离 Xwayland 会话完整验收 |
| GNOME / KDE | 未支持，需要 portal 后端 |

`compositor` 默认 `auto`，按 `NIRI_SOCKET`、`SWAYSOCK`、`HYPRLAND_INSTANCE_SIGNATURE` 判断。截图与输入走 wlroots 系的虚拟指针/键盘协议和 `grim`，因此需要合成器暴露这些协议。工具名沿用 `niri_*`，在 Sway、Hyprland 上含义相同。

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

## 路线图与署名

先验收 niri 的物理双屏和分数缩放，再逐个扩展到其他 Wayland 合成器和 X11。各后端分别验证截图、窗口定位和输入。发行及市场收录流程见[发布清单](docs/releasing.md)。

上游 [stevessr/dsh-niri](https://github.com/stevessr/dsh-niri/tree/2fa34ea7b97059b10c115b4a69194d5c53b9d2f2) **只支持 niri**。本项目参考并复用了它的 niri 实现——窗口与坐标模型、命令执行、工具定义和 Python Wayland helper 都源自该项目，原 [MIT 许可与署名](LICENSE) 一并保留——但范围不同：在其 niri 后端之上抽出窗口层接缝，新增 Sway 与 Hyprland 后端、Python 环境自动准备、DSH 组合包封装与安装包，并改为通过 IPC socket 发送 niri 26.04 的窗口动作。X11 后端在规划中，届时会是与 Wayland 并列的独立实现。因此这不是等价移植，而是以上游 niri 实现为起点的多合成器扩展。
