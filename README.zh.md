# Linux 上的 DSH Computer Use

[English](README.md) · 简体中文

[![Release](https://img.shields.io/github/v/release/mutucun/dsh-Linux-Computer-Use)](https://github.com/mutucun/dsh-Linux-Computer-Use/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![DSH](https://img.shields.io/badge/DSH-0.3.0--rc.4%2B-blue)](https://github.com/deepseek-ai/deepseek-harness)
[![GitHub stars](https://img.shields.io/github/stars/mutucun/dsh-Linux-Computer-Use)](https://github.com/mutucun/dsh-Linux-Computer-Use)

> **让 DeepSeek Harness 真正住进你的 Linux 桌面：niri / Sway / Hyprland / 通用 Wayland / X11 / xdg-desktop-portal，一个插件全覆盖。**

![功能总览：观察、操作、六种桌面路径、官方 DSH cua provider](assets/demo.gif)

这是一个面向 Linux 的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Computer Use provider。v0.8 在 DSH `0.3.0-rc.4` 及更高版本上注册官方 `cua` provider，同时保留旧版 `niri_*` 工具。它通过原生 Wayland、通用 Wayland、X11 与桌面门户适配器完成截图、点击、输入（含中文）、滚动、拖拽和 AT-SPI 无障碍树读取，默认只读，输入需要显式开启。详见 [CUA 架构](docs/cua.md) 和 [测试说明](docs/testing.md)。

## 为什么选这个插件

| 能力 | 本项目 | stevessr/dsh-niri | portal + uinput 类插件 |
| --- | --- | --- | --- |
| niri 原生适配 | 实机双屏验收通过 | 通过 | 经 portal/uinput |
| Sway / Hyprland 原生适配 | 隔离会话全链路验收通过 | — | 经 portal/uinput |
| 通用 Wayland（foreign-toplevel） | 隔离 Sway 验收通过 | — | — |
| X11（EWMH / RandR） | 隔离 Xwayland 验收通过 | — | — |
| GNOME / KDE 门户 | 已实现；真实授权对话框仍需手动验收 | — | 支持 |
| 官方 DSH `cua` provider | v0.8 支持 | — | 视项目而定 |
| AT-SPI 控件树与动作 | 支持 | 支持 | 支持 |
| 默认只读、单次截图句柄 | 支持 | 支持 | 视项目而定 |

- **一个插件，六种桌面路径。** `compositor: auto` 依次识别 niri、Sway、Hyprland、GNOME/KDE 门户，最后尝试通用 Wayland。
- **官方 DSH CUA provider。** `cua.listApps()`、`getApp()`、`getWindows()`、`getScreenshot()`、无障碍树和结构化输入，共用 DSH 的授权与 Agent 生命周期。
- **默认安全。** 未显式开启前保持只读；输入要求当前前台窗口的新截图；每个 `snapshotId` 只能使用一次。
- **测试覆盖。** 常规检查包含 78 个 TypeScript 测试、35 个 Python 测试，另有 Sway、通用 Wayland、Hyprland、X11 隔离验收脚本。
- **MIT 开源，保留上游署名。** niri 基础实现来自 [stevessr/dsh-niri](https://github.com/stevessr/dsh-niri/tree/2fa34ea7b97059b10c115b4a69194d5c53b9d2f2)，沿用其 MIT 许可。

## 安装

### 1. 系统依赖

在 Linux 会话里先装对应系统包。Wayland 原生后端需要：

```sh
sudo pacman -S --needed niri grim wtype python-gobject at-spi2-core
```

X11 需要 `xdotool`、ImageMagick 的 `import` 和 `xrandr`。GNOME、KDE 及没有 wlroots 专用输入协议的 Wayland 桌面使用 `xdg-desktop-portal`、PipeWire、GStreamer 和 `python-gobject`，首次选择屏幕或输入设备时会显示系统授权对话框。

`python-gobject` 和 `at-spi2-core` 供无障碍工具使用；只要截图和坐标输入时可跳过，并设 `accessibility: false`。后端还需要 `python-wayland`，Arch 没有这个包，系统 `pip` 又被 PEP 668 拦住。首次启动时插件会在 `~/.local/share/dsh-linux-computer-use/venv` 自建虚拟环境、从 PyPI 安装 `python-wayland==1.0.0`，之后直接复用，因此**首次启动需要联网**。可用 `pipIndexUrl` 换镜像，或用 `autoProvision: false` 自行管理环境。

### 2. 安装插件

从 npm 安装：

```sh
dsh plugin --profile web add dsh-linux-computer-use
```

或下载 Release 附件后，在安装包所在目录执行：

```sh
curl -fLO https://github.com/mutucun/dsh-Linux-Computer-Use/releases/download/v0.11.2/dsh-linux-computer-use-0.11.2.tgz
dsh plugin --profile web add "$PWD/dsh-linux-computer-use-0.11.2.tgz"
```

也可以在 [dsh-market](https://github.com/dsh-market/dsh-market) 中打开 **Plugins → Discover**，搜索 `dsh-Linux-Computer-Use` 安装。从源码构建可执行 `pnpm install --frozen-lockfile` 和 `pnpm pack --pack-destination .`。

> npm 包名是 `dsh-linux-computer-use`（v0.10.0 从 `dsh-computer-use-archlinux` 改名）。插件支持所有 Linux 桌面，不只限于 Arch。

### 3. 重启与配置

从当前桌面会话重启 DSH。`pythonCommand` 默认为 `auto`，原生 Wayland 后端无需填写 Python 路径，X11 与门户后端使用系统 `python3`。首次保持 `readOnly: true`，确认可用后再开启输入。

## 可以这样问 DSH

- 「看一眼屏幕上这个报错，告诉我哪里有问题。」
- 「在浏览器里打开 github.com/mutucun/dsh-Linux-Computer-Use，点 Star。」
- 「把设置窗口里的深色模式打开。」
- 「在终端里输入 `你好 sway`，确认中文输入正常。」

## 支持的合成器

| 合成器 | 状态 |
| --- | --- |
| niri | 实机双屏验收通过 |
| Sway | 已在隔离无头 Sway 1.12 会话完整验收（识别、截图、聚焦、中文输入、点击、AT-SPI） |
| Hyprland | 已在隔离链路完整验收（识别、聚焦、截图、中文输入、点击、AT-SPI） |
| 通用 Wayland | 在隔离 Sway 上验收 `wlr-foreign-toplevel-management`、整屏截图、聚焦、中文输入、点击和 AT-SPI |
| X11 | 隔离 Xwayland + EWMH 验收通过；无窗口管理器时保留可见窗口回退 |
| GNOME / KDE / 其他桌面 | 通过 xdg-desktop-portal 提供屏幕与输入授权；需要用户在系统对话框确认，真实桌面授权流程仍需按会话手动验收 |

`compositor` 默认 `auto`，优先识别 niri、Sway 和 Hyprland，再识别 GNOME/KDE 桌面门户，最后尝试通用 Wayland。通用 Wayland 要求 `wlr-foreign-toplevel-management` 或 `ext-foreign-toplevel-list` 以及 `wlr-screencopy`，没有窗口几何时只能使用 `area: output`。桌面门户的截图与输入必须经过系统授权。工具名沿用 `niri_*`，表示 Linux 桌面操作，不代表必须使用 niri。完整参数见 [配置参考](docs/configuration.md)。

## 工具

| 工具 | 用途 |
| --- | --- |
| `niri_observe` | 列出窗口、工作区、输出和探测到的协议。 |
| `niri_capture` | 截取可见窗口，或显式选择整个输出。 |
| `niri_window` | 按稳定的工作区 ID 聚焦、浮动、平铺或移动窗口。 |
| `niri_input` | 基于新截图点击、移动、拖拽、滚动、按键或输入文本。 |
| `niri_accessibility` | 读取有界、按 PID/标题匹配的 AT-SPI 树。 |
| `niri_activate` | 调用该树中元素声明的动作。 |
| `computer_session_start` | 启动按 Agent 隔离的最新帧桌面会话。 |
| `computer_session_frame` | 返回实时会话的最新截图。 |
| `computer_session_action` | 在当前帧上按顺序执行动作批次，并返回下一帧。 |
| `computer_session_stop` | 停止实时会话并释放刷新定时器。 |

输入需要显式开启。开启后建议先在临时应用中验证。整屏截图可能包含其他窗口，整屏上的坐标也可以点到它们。截图返回的 `snapshotId` 只允许一次输入，操作后应重新观察当前状态。截图附件由 DSH profile 保留。

## 实时桌面会话

用 `computer_session_start` 创建按 Agent 隔离的会话，用 `computer_session_frame` 读取最新帧，调用 `computer_session_action` 执行动作，最后用 `computer_session_stop` 停止。会话空闲 30 秒后自动释放。后台刷新时画面和窗口不变可沿用 `frameId`，每次采集仍会更新一次性 `snapshotId`。操作后请使用返回的新帧，采集失败时先确认当前状态再继续输入。详见[实时桌面会话](docs/live-session.md)。语音、连续 Agent 循环和屏幕标注见[宿主集成说明](docs/skydive-host.md)。

## 官方 DSH CUA

在 DSH `0.3.0-rc.4` 及更高版本上，插件还会注册官方 `cua` provider。它通过 DSH 共享的授权和 Agent 生命周期提供 `cua.listApps()`、`cua.getApp()`、`app.getWindows()`、`window.getScreenshot()`、无障碍树和结构化键鼠输入。Linux 适配器把 `getState` 映射为带元素 ID 的 AT-SPI 树，并支持 `listActions`、`invoke`、`performAction`，以及基于截图坐标的点击、滚动和拖拽。旧版 `niri_*` 工具继续保留，已有提示词无需修改。

只有宿主提供官方 CUA 服务时才会启用 `cua` 接口。旧版 DSH 继续使用旧工具，v0.8 的包兼容声明目标是 DSH 0.3.0 版本线。

## 配置

默认不需要任何配置。要调整行为时，把下面条目加入 `$DSH_HOME/profiles/web/cordis.patch.yml`（默认 `DSH_HOME` 为 `~/.dsh`），已有同 ID 条目时编辑它：

```yaml
- id: computer-use-archlinux
  config:
    readOnly: false
    # pipIndexUrl: https://pypi.tuna.tsinghua.edu.cn/simple
    # pythonCommand: /自定义/解释器/bin/python
```

从桌面会话重启 DSH。初次用 `niri_observe` 确认能列出窗口和显示器，再用 `niri_capture` 取图。应用窗口位置缺失时，可指定 `area: output` 截取它所在的显示器。要操作真实桌面，在配置中设 `readOnly: false`。建议按[实机步骤](docs/testing.md#物理桌面手动验收)先在临时应用中验证。

输入要求使用当前前台窗口的新截图。截图返回的 `snapshotId` 只允许一次输入，坐标以 DSH 返回的图片为准。整屏截图可能包含其他窗口，整屏上的坐标也可以点到它们。AT-SPI 的可用性取决于应用。完整参数见[配置参考](docs/configuration.md)。

关闭输入可改回 `readOnly: true`。卸载组合包可执行 `dsh plugin --profile web remove dsh-linux-computer-use`。

## 支持范围与署名

原生适配器覆盖 niri、Sway 和 Hyprland。通用 Wayland 适配器覆盖暴露 foreign-toplevel 和 wlroots 截图/输入协议的合成器。X11 在有 EWMH/RandR 时提供完整窗口列表和多桌面动作，没有窗口管理器时保留较小的可见窗口回退。桌面门户适配器覆盖提供 ScreenCast/RemoteDesktop 的桌面环境。

各后端分别验证截图、窗口定位和输入。GNOME/KDE 的真实系统授权对话框仍需要在对应会话手动确认，能力报告会明确列出降级项。发行及市场收录流程见[发布清单](docs/releasing.md)。

上游 [stevessr/dsh-niri](https://github.com/stevessr/dsh-niri/tree/2fa34ea7b97059b10c115b4a69194d5c53b9d2f2) **只支持 niri**。本项目参考并复用了它的 niri 实现——窗口与坐标模型、命令执行、工具定义和 Python Wayland helper 都源自该项目，原 [MIT 许可与署名](LICENSE) 一并保留——并在其上扩展了 Sway、Hyprland、通用 Wayland、X11 和桌面门户适配器，以及 Python 环境自动准备、DSH 组合包封装和 Linux 能力探测。
