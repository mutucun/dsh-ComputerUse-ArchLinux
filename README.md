# Computer Use for DSH on Linux

English · [简体中文](README.zh.md)

[![Release](https://img.shields.io/github/v/release/mutucun/dsh-Linux-Computer-Use)](https://github.com/mutucun/dsh-Linux-Computer-Use/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![DSH](https://img.shields.io/badge/DSH-0.3.0--rc.4%2B-blue)](https://github.com/deepseek-ai/deepseek-harness)
[![GitHub stars](https://img.shields.io/github/stars/mutucun/dsh-Linux-Computer-Use)](https://github.com/mutucun/dsh-Linux-Computer-Use)

> **Let DeepSeek Harness see and control your Linux desktop — niri, Sway, Hyprland, generic Wayland, X11 and xdg-desktop-portal in one plugin.**

![Feature overview: observe, act, six desktop paths, official DSH cua provider](assets/demo.gif)

A native Linux Computer Use provider for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). v0.8 registers the official `cua` provider on DSH `0.3.0-rc.4` and newer while keeping the legacy `niri_*` tools. It captures screenshots, clicks, types (including CJK), scrolls, drags and reads AT-SPI accessibility trees across native Wayland, generic Wayland, X11 and xdg-desktop-portal adapters. Read-only by default; input is opt-in. See [CUA architecture](docs/cua.md) and [verification status](docs/testing.md).

## Why this plugin

| Capability | This plugin | stevessr/dsh-niri | portal + uinput plugins |
| --- | --- | --- | --- |
| niri native adapter | Verified on a real dual-monitor session | Verified | via portal/uinput |
| Sway / Hyprland native adapters | Verified end to end in isolated sessions | — | via portal/uinput |
| Generic Wayland (foreign-toplevel) | Verified on isolated Sway | — | — |
| X11 (EWMH / RandR) | Verified on isolated Xwayland | — | — |
| GNOME / KDE portal | Implemented; real consent dialogs still need manual checks | — | Yes |
| Official DSH `cua` provider | v0.8 | — | Varies |
| AT-SPI tree and actions | Yes | Yes | Yes |
| Read-only default, single-use screenshots | Yes | Yes | Varies |

- **One plugin, six desktop paths.** `compositor: auto` detects niri, Sway and Hyprland first, then GNOME/KDE portals, then generic Wayland.
- **Official DSH CUA provider.** `cua.listApps()`, `getApp()`, `getWindows()`, `getScreenshot()`, accessibility trees and typed input share DSH's authorization and Agent lifecycle.
- **Safety by default.** Read-only until you opt in, input requires a fresh foreground screenshot, and each `snapshotId` is single-use.
- **Test coverage.** The standard checks include 78 TypeScript tests and 35 Python tests. Separate acceptance scripts cover Sway, generic Wayland, Hyprland and X11.
- **MIT, with upstream credit.** The niri foundation comes from [stevessr/dsh-niri](https://github.com/stevessr/dsh-niri/tree/2fa34ea7b97059b10c115b4a69194d5c53b9d2f2) under the MIT license.

## Install

### 1. System packages

Install the packages for the desktop session once. Native Wayland needs:

```sh
sudo pacman -S --needed niri grim wtype python-gobject at-spi2-core
```

X11 needs `xdotool`, ImageMagick `import` and `xrandr`. GNOME, KDE and Wayland desktops without wlroots input protocols use `xdg-desktop-portal`, PipeWire, GStreamer and `python-gobject`. The first portal capture or input request opens a system consent dialog.

`python-gobject` and `at-spi2-core` serve the accessibility tools; skip them and set `accessibility: false` if you only need screenshots and pointer input. The helper also needs `python-wayland`, which Arch does not package and system `pip` refuses to install (PEP 668). On first start the plugin creates its own virtual environment under `~/.local/share/dsh-linux-computer-use/venv`, installs `python-wayland==1.0.0` from PyPI and reuses it afterwards, so that first start needs network access. Set `pipIndexUrl` to use a mirror, or `autoProvision: false` to manage the environment yourself.

### 2. Install the plugin

Install from npm:

```sh
dsh plugin --profile web add dsh-linux-computer-use
```

Or download the release tarball and install it from the directory that contains it:

```sh
curl -fLO https://github.com/mutucun/dsh-Linux-Computer-Use/releases/download/v0.11.2/dsh-linux-computer-use-0.11.2.tgz
dsh plugin --profile web add "$PWD/dsh-linux-computer-use-0.11.2.tgz"
```

You can also install it from [dsh-market](https://github.com/dsh-market/dsh-market): open **Plugins → Discover** and search for `dsh-Linux-Computer-Use`. To build the tarball from source, run `pnpm install --frozen-lockfile` and `pnpm pack --pack-destination .`.

> The npm package is `dsh-linux-computer-use` (renamed from `dsh-computer-use-archlinux` in v0.10.0). The plugin supports all Linux desktops, not only Arch.

### 3. Restart and configure

Restart the profile in the current desktop session. `pythonCommand` defaults to `auto` for native Wayland and uses the system `python3` for X11 and portal adapters. Keep `readOnly: true` for the first start and enable input afterwards.

## Try asking DSH

- “Look at the error on screen and tell me what is wrong.”
- “Open github.com/mutucun/dsh-Linux-Computer-Use in the browser and click Star.”
- “Turn on dark mode in the settings window.”
- “Type `你好 sway` in the terminal and confirm CJK input works.”

## Supported compositors

| Compositor | Status |
| --- | --- |
| niri | Verified on a real dual-monitor session |
| Sway | Verified end to end in an isolated headless Sway 1.12 session: discovery, capture, focus, CJK typing, click and AT-SPI |
| Hyprland | Verified end to end in an isolated chain: discovery, focus, capture, CJK typing, click and AT-SPI |
| Generic Wayland | Verified on isolated Sway through foreign-toplevel inventory, output capture, focus, CJK typing, click and AT-SPI |
| X11 | Verified on isolated Xwayland with EWMH; no-WM visible-window fallback remains available |
| GNOME / KDE / other desktops | Uses xdg-desktop-portal for user-authorized screen and input; real per-desktop consent still needs manual session verification |

`compositor` defaults to `auto` and detects niri, Sway, Hyprland, desktop portals, then generic Wayland. Generic Wayland needs a foreign-toplevel protocol and `wlr-screencopy`. It reports output-only capture when window geometry is unavailable. Portal sessions require explicit user consent. Tool names keep the `niri_` prefix and describe Linux desktop operations. See the [settings reference](docs/configuration.md).

## Tools

| Tool | Use |
| --- | --- |
| `niri_observe` | List windows, workspaces, outputs and detected protocols. |
| `niri_capture` | Capture a visible window or explicitly select its whole output. |
| `niri_window` | Focus, float, tile or move a window by stable workspace ID. |
| `niri_input` | Click, move, drag, scroll, press a key or type text using a fresh screenshot. |
| `niri_accessibility` | Read a bounded, PID/title-matched AT-SPI tree. |
| `niri_activate` | Invoke an action advertised for an element in that tree. |
| `computer_session_start` | Start an Agent-owned latest-frame desktop session. |
| `computer_session_frame` | Return the newest frame of a live session. |
| `computer_session_action` | Run an ordered action batch on the current frame and return the next frame. |
| `computer_session_stop` | Stop a live session and release its timer. |

Input is opt-in. When enabling it, start with a disposable application. An output screenshot can include other windows and permit clicks anywhere on that output. Screenshot references are single-use for input. Check the current state again after acting. Screenshot attachments are retained by the DSH profile.

## Live desktop sessions

Use `computer_session_start` to open an Agent-owned session, `computer_session_frame` to read its newest frame, `computer_session_action` to act on it and `computer_session_stop` to finish. Idle sessions expire after 30 seconds. An unchanged background refresh can retain `frameId` while issuing a fresh single-use `snapshotId`. After input, use the returned frame. If capture fails, check the current state before sending further input. See [live desktop sessions](docs/live-session.md) for recovery and [host integration](docs/skydive-host.md) for voice, continuous Agent loops and screen annotations.

## Official DSH CUA

On DSH `0.3.0-rc.4` or newer, the plugin also registers the official `cua` provider. It exposes `cua.listApps()`, `cua.getApp()`, `app.getWindows()`, `window.getScreenshot()`, accessibility trees and typed input through DSH's shared authorization and Agent lifecycle. The Linux adapter maps `getState` to an AT-SPI tree with element ids and supports `listActions`, `invoke` and `performAction`, plus screenshot-coordinate click, scroll and drag. The legacy `niri_*` tools remain available for existing prompts.

The official CUA surface is enabled only when the host provides the DSH CUA services. Older DSH versions continue to use the legacy tools, while v0.8's package compatibility declaration targets the 0.3.0 release line.

## Configuration

No configuration is required by default. To change behavior, add the following entry to `$DSH_HOME/profiles/web/cordis.patch.yml` (default `DSH_HOME` is `~/.dsh`), or edit it if an entry with the same ID already exists:

```yaml
- id: computer-use-archlinux
  config:
    readOnly: false
    # pipIndexUrl: https://pypi.tuna.tsinghua.edu.cn/simple
    # pythonCommand: /custom/interpreter/bin/python
```

Restart DSH from the desktop session. Start with `niri_observe` to confirm windows and outputs are listed, then use `niri_capture` to take a screenshot. If an application window has no position, capture its output with `area: output`. To control the real desktop, set `readOnly: false`. Follow the [manual steps](docs/testing.md#物理桌面手动验收) and try a disposable application first.

Input requires a fresh screenshot of the current foreground window. A `snapshotId` returned by capture is valid for one input only, and coordinates follow the image returned by DSH. Output screenshots can include other windows and clicks on that output can reach them. AT-SPI availability depends on the application. See the full [configuration reference](docs/configuration.md).

## Scope and credits

- Native adapters cover niri, Sway and Hyprland. The generic Wayland adapter covers compositors exposing foreign-toplevel and wlroots capture/input protocols. X11 uses EWMH/RandR where available and has a smaller no-window-manager fallback.
- The portal adapter covers desktop environments that expose ScreenCast and RemoteDesktop through xdg-desktop-portal. GNOME and KDE still need a manual check of their real consent dialogs on the target session.
- Platform claims follow protocol capabilities and tested behavior. A distribution is supported when it provides the selected desktop's dependencies and session services. See the [release checklist](docs/releasing.md) for packaging.

Upstream [stevessr/dsh-niri](https://github.com/stevessr/dsh-niri/tree/2fa34ea7b97059b10c115b4a69194d5c53b9d2f2) **supports niri only**. This project references and reuses its niri implementation — the window and coordinate model, command execution, tool definitions and the Python Wayland helper all come from that project, and its MIT notice is kept in [LICENSE](LICENSE) — while adding Sway, Hyprland, generic Wayland, X11 and portal adapters, Python provisioning, DSH bundle packaging and Linux capability detection.
