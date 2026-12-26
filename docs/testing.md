# 验证

## 无界面自检

```sh
pnpm typecheck && pnpm lint && pnpm test && pnpm test:helper
```

TypeScript 测试使用 DSH `0.2.2-rc.5` 的真实 Cordis 组合、原生工具执行器、子进程管理和附件存储，外部桌面命令由测试夹具提供。覆盖工具注册、截图附件、窗口动作、只读默认值、快照过期及复用、队列取消和坐标转换。Python 测试检查输出旋转与翻转、指针释放、AT-SPI 树遍历和状态变化。

v0.11.2 用模拟时钟检验空闲释放、静止画面续期、跨工具快照失效、采集失败恢复与繁忙跳帧。模拟 Portal 进程记录授权请求，撤销共享后应只有最初的一次 `open`。Python 的 `acceptance_test.py` 单独检查四种桌面的验收判定，实际桌面流程需要另行运行。

`tests/desktop.spec.ts` 保留可选的隔离 GTK 验证。根据需要在准备好 `Xvfb`、`dbus-run-session`、`niri`、`grim`、`wtype`、GTK 3 GI 和 AT-SPI 后手动执行：

```sh
DSH_NIRI_DESKTOP_TEST=1 DSH_NIRI_PYTHON="$PWD/.venv/bin/python" pnpm test:desktop
```

这个测试启动独立合成器和测试应用。物理显示器的组合、渲染缩放和桌面会话通过下方步骤另行验收。

## 隔离验收的复现

四个隔离验收脚本（Sway、通用 Wayland、Hyprland、X11）都以自身位置推导项目根目录，可在任意目录运行，结束时回收全部进程与临时目录。共同前置：

```sh
sudo pacman -S --needed sway grim wtype python-gobject at-spi2-core xdotool imagemagick xorg-xwayland
# Hyprland 另需：sudo pacman -S --needed hyprland
pnpm install --frozen-lockfile
python3 -m venv --system-site-packages .venv-host
.venv-host/bin/python -m pip install 'python-wayland==1.0.0'
```

脚本按 `DSH_ACCEPTANCE_PYTHON` → `.venv/bin/python` → `.venv-host/bin/python` 的顺序，挑第一个能 `import wayland, gi` 的解释器；都不行就报错退出，不会静默失败。

| 验收 | 命令 |
| --- | --- |
| Sway | `python3 tests/fixtures/sway-acceptance.py "$(mktemp -d)"` |
| 通用 Wayland | `python3 tests/fixtures/sway-acceptance.py "$(mktemp -d)" --compositor generic` |
| Hyprland | `python3 tests/fixtures/hyprland-acceptance.py "$(mktemp -d)"` |
| X11 | `python3 tests/fixtures/x11-acceptance.py "$(mktemp -d)"` |

每个脚本在临时目录里写入 `acceptance.json` 记录逐项结果，并打印 `final app state`。四种桌面均要求 `"ok": true`、提供方与所选桌面一致、文本为 `你好 sway`、`count` 为 3。普通点击、AT-SPI 激活和实时会话点击各增加一次计数。通用 Wayland 没有可靠窗口 PID 时会从独立的 `accessibilityTargets` 选择唯一的 PID/标题组合。失败时请回传失败步骤、最终状态和 `dsh.log`、`sway.log`、`hyprland.log` 或 `xwayland.log` 中相关错误，隐去个人信息。

## Sway

Sway 的窗口层此前只有夹具测试。2026-12-09 用 `tests/fixtures/sway-acceptance.py` 在隔离的无头 Sway 1.12 会话（独立 `XDG_RUNTIME_DIR`、私有 D-Bus、headless 1920×1080 输出）中实测，结果为全部通过：

| 能力 | Sway 实测 |
| --- | --- |
| 合成器识别、`niri_observe` | 通过（识别为 `sway`，列出 `HEADLESS-1`） |
| 窗口定位与 `con_id` 聚焦 | 通过 |
| 窗口截图 | 通过（1920×1053） |
| 键盘中文输入 | 通过（`你好 sway` 完整到达） |
| 指针点击 | 通过（计数器 +1） |
| AT-SPI 树与 `niri_activate` | 通过（计数器再 +1） |

该验收同时暴露并修复了两个缺陷：Sway 工作区名与输出字段的解析错误；以及缺少 UTF-8 locale 时 `wtype` 无法解码非 ASCII 文本（现在插件会在缺失时补 `LC_CTYPE=C.UTF-8`）。验收脚本刻意不设置任何 locale，以此证明兜底生效。

### Hyprland

`tests/fixtures/hyprland-acceptance.py` 搭建的隔离链路是 headless Sway → niri → Hyprland：Hyprland 0.57 要求 `xdg_wm_base` v6，而 sway 1.12 只提供 v5，因此由中间的 niri 提供，Hyprland 再在其中创建 `HEADLESS-1` 输出并移除宿主输出。

2026-12-09 实测（Hyprland 0.57.2）全部通过：

| 能力 | 结果 |
| --- | --- |
| 合成器识别、`niri_observe` | 通过（`hyprland`，`HEADLESS-1`） |
| 窗口聚焦 | 通过（`hl.dsp.focus({ window = ... })`） |
| 窗口截图 | 通过（918×498） |
| 键盘中文输入 | 通过（`你好 sway`） |
| 指针点击 | 通过（计数器 +1） |
| AT-SPI 树与 `niri_activate` | 通过（5 个节点，计数器再 +1） |

两处环境要点，供复现参考：

- `hyprctl monitors` 报的是模式分辨率（物理像素），而窗口布局与客户端几何是逻辑坐标，输出矩形必须除以 `scale`。早期版本在 `scale = 2` 上点击偏移一半。
- 隔离会话里 `at-spi2-registryd` 无法经 D-Bus 激活（其服务文件用 systemd 单元，而这里没有用户管理器），需要在私有无障碍总线上手动启动，`AT_SPI_BUS_ADDRESS` 指向 `org.a11y.Bus.GetAddress` 的返回值。

仍未覆盖：物理多显示器与混合缩放组合。Hyprland 在 README 中仍标为实验性。

真实会话请按下列步骤各做一次，未通过前不要对外声明支持：

1. 在对应会话中启动 DSH，确认 `niri_observe` 能列出窗口与显示器，且 `compositor` 自动识别正确（也可显式设 `compositor: sway` 或 `hyprland`）。
2. 对临时编辑器执行 `niri_capture`（`area: output`），确认图像与该显示器一致。
3. 设 `readOnly: false`，聚焦、点击、输入中文，再截图确认。
4. 回传失败时的工具错误文字、`swaymsg -t get_version -r` 或 `hyprctl -j version` 输出。

已知差异：Sway 的平铺容器带边框与间隙，窗口矩形取自实际几何；Hyprland 的窗口 id 由十六进制地址换算，浮动态用 `togglefloating` 按当前状态判定。

## DSH 0.3.0-rc.1 兼容性

2026-12-15 在 DSH `0.3.0-rc.1` 的隔离 profile 中加载 `0.6.0`：六个工具注册成功，`niri_observe` 列出 `eDP-1`、`DP-1` 与 10 个窗口，`niri_capture`（`area: output`）返回 2048×1280 的 PNG。输入动作未在 0.3.0 上重新实测。

## X11

`tests/fixtures/x11-acceptance.py` 在私有 headless Sway 里启动 `Xwayland :97`，不触碰操作者桌面。2026-12-09 实测全部通过：

| 能力 | 结果 |
| --- | --- |
| 桌面识别、`niri_observe` | 通过（provider `x11`） |
| 窗口聚焦 | 通过（`xdotool windowfocus`） |
| 窗口截图 | 通过（640×420，`import -window`） |
| 键盘中文输入 | 通过（`你好 sway`） |
| 指针点击 | 通过（计数器 +1） |
| AT-SPI 树与激活 | 通过（5 个节点，计数器再 +1） |

环境要点：

- 无窗口管理器时 `xdotool getwindowfocus` 会因 `XGetInputFocus` 返回根窗口而报错，实现按「当前无焦点」处理。
- 截图分两路：窗口用 `import -window <id>`，整屏用 `import -window root -crop`。
- `float` 与 `tile` 在 X11 没有可移植语义，会明确报错；`focus` 与 `move` 可用（后者依赖 `_NET_WM_DESKTOP`，需要 EWMH 窗口管理器）。
- 无障碍走同一条 AT-SPI 路径，helper 在 `platform: x11` 时跳过 Wayland socket 校验。

托管 Xwayland 模式可用 `python3 tests/fixtures/x11-acceptance.py "$(mktemp -d)" --managed` 验收独立 Sway 的 EWMH 窗口列表。首次 XTest 输入由 helper 先发一次零位移事件，避免 Xwayland 输入后端把首个字符吃掉。

仍未覆盖：真实 X11 桌面窗口管理器下的多桌面、装饰边框与混合 DPI。无窗口管理器回退只能发现可见、有标题的窗口。

## 通用 Wayland

通用路径使用 `wlr-foreign-toplevel-management` 列表和聚焦窗口，使用 `ext-foreign-toplevel-list` 时仅提供只读列表。`wlr-screencopy` 负责输出截图，缺少窗口几何时只接受 `area: output`。窗口 ID 由协议身份和标题、应用标识、输出集合生成，重名窗口会被拒绝聚焦。2026-12-19 在私有 headless Sway 1.12 上实测：识别、聚焦、1920×1080 输出截图、中文输入、点击和独立 AT-SPI 目标激活全部通过，最终 count 2。

## 桌面门户

`compositor: portal` 使用 xdg-desktop-portal ScreenCast/RemoteDesktop、PipeWire 和 GStreamer。`niri_capture` 对 `windowId: 0, area: output` 首次请求时显示系统授权，选择一个显示器后建立带 owner 的会话；只读配置只建立 ScreenCast，输入需要显式 `readOnly: false` 和系统授权。Portal 的私有 D-Bus 测试覆盖 probe、拒绝、授权、PipeWire 帧、PNG 大小限制、撤销、EOF、SIGTERM、空闲 EOS、组合键释放、缺少 GI 的 JSON 错误、离散滚轮步数换算，以及 KWin 6.8/6.9 的缩放分支。GNOME 50.1（Mutter 50.1、xdg-desktop-portal-gnome 50.0）已实机验收系统授权窗口、指针、键盘和滚轮：单次光滑 `NotifyPointerAxis` 不产生滚动，`NotifyPointerAxisDiscrete` 的离散步数正常。KDE 的真实系统授权窗口尚未实机验收（⏳）；helper 按 KWin 版本对 6.8 及更早的 fake-input 后端每行补偿 10 步。

## 物理桌面手动验收

2026-12-09，操作者在 Arch Linux + niri `26.04 (8ed0da4)` 和 DSH `0.2.2-rc.5` 上，用插件 `0.1.0` 测试了 `eDP-1`、`DP-1` 两块 **125% 缩放**的屏幕。两块屏上的 VS Code 临时文档均完成了截图、聚焦、点击、键盘输入和再次观察，最终显示 `你好 niri`，文档未保存。

其中一次会话出现焦点回到浏览器、首字漏输。操作者确认这是自己当时手动操作桌面造成的，不是插件行为；另一次会话直接完成，没有出现该现象。拖拽、滚动和 AT-SPI 控件激活未包含在这次实机验收中。

复测时先按[安装说明](../README.zh.md#安装)装好系统包和插件（首次启动会自动准备 Python 环境），再用支持图像的模型打开一个可丢弃的图形编辑器文档。

1. 以 `readOnly: true` 启动 DSH。在对话中发「用 `niri_observe` 列出窗口 ID、显示器和 `readOnly`。只观察」。预期列出 `eDP-1`、`DP-1` 和对应的 `logical.scale: 1.25`，并显示 `readOnly: true`。
2. 把测试编辑器放在第一块屏上，请 DSH 对它调用 `niri_capture`，指定 `area: output`。预期结果卡片显示该屏图像并给出 `snapshotId`、宽、高和输出名。第二块屏重复，输出名和图片应对应。请在没有敏感窗口的桌面上操作。
3. 设 `readOnly: false`。在每块屏上分别请 DSH「仅操作这个临时编辑器。先聚焦并截图，点击空白输入区，用新截图确认焦点，输入 `你好 niri`，再截图确认，勿保存」。预期两块屏都点在正确窗口，文本完整出现。点击和输入分别使用新截图。验收后将 `readOnly` 改回 `true`。
4. 若窗口动作失败，请回传对应工具的错误文字及 `niri msg --json version` 输出。若启动时报 Python 或 socket 问题，可在项目根目录执行下方探针。若点偏，请回传工具名、`output`、图片宽高、点击像素坐标和预期落点，并附一张你愿意分享的测试窗口截图。

```sh
niri msg --json version
niri msg --json outputs | jq 'map_values(.logical)'
printf '%s\n' '{"operation":"probe","accessibility":true}' |
  ${XDG_DATA_HOME:-$HOME/.local/share}/dsh-linux-computer-use/venv/bin/python helper/desktop.py
```
