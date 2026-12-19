# Computer Use for DSH on Linux

English · [简体中文](README.zh.md)

A native DeepSeek Harness plugin for Linux desktops. It discovers windows and outputs, returns screenshots to vision-capable models, and selects native Wayland, X11 or xdg-desktop-portal adapters for input and capture. It targets DSH `0.2.2-rc.5` through `0.3.0-rc.4` with Node.js 24 or newer. See [verification status](docs/testing.md).

## Install

Install the packages for the desktop session once. Native Wayland needs:

```sh
sudo pacman -S --needed niri grim wtype python-gobject at-spi2-core
```

X11 needs `xdotool`, ImageMagick `import` and `xrandr`. GNOME, KDE and Wayland desktops without wlroots input protocols use `xdg-desktop-portal`, PipeWire, GStreamer and `python-gobject`. The first portal capture or input request opens a system consent dialog.

`python-gobject` and `at-spi2-core` serve the accessibility tools; skip them and set `accessibility: false` if you only need screenshots and pointer input. The helper also needs `python-wayland`, which Arch does not package and system `pip` refuses to install (PEP 668). On first start the plugin creates its own virtual environment under `~/.local/share/dsh-computer-use-archlinux/venv`, installs `python-wayland==1.0.0` from PyPI and reuses it afterwards, so that first start needs network access. Set `pipIndexUrl` to use a mirror, or `autoProvision: false` to manage the environment yourself.

Install the prebuilt tarball from the directory that contains it. In this checkout it is under `release/`. To build it from source, run `pnpm install --frozen-lockfile` and `pnpm pack --pack-destination .`.

```sh
dsh plugin --profile web add "$PWD/release/dsh-computer-use-archlinux-0.7.0.tgz"
```

Restart the profile in the current desktop session. `pythonCommand` defaults to `auto` for native Wayland and uses the system `python3` for X11 and portal adapters. Keep `readOnly: true` for the first start and enable input afterwards.

## Supported compositors

| Compositor | Status |
| --- | --- |
| niri | Verified on a real session |
| Sway | Verified end to end in an isolated headless Sway 1.12 session: discovery, capture, focus, CJK typing, click and AT-SPI |
| Hyprland | Verified end to end in an isolated chain: discovery, focus, capture, CJK typing, click and AT-SPI |
| Generic Wayland | Verified on isolated Sway through foreign-toplevel inventory, output capture, focus, CJK typing, click and AT-SPI |
| X11 | Verified on isolated Xwayland with EWMH; no-WM visible-window fallback remains available |
| GNOME / KDE / other desktops | Uses xdg-desktop-portal for user-authorized screen and input; real per-desktop consent still needs manual session verification |

`compositor` defaults to `auto` and detects niri, Sway, Hyprland, desktop portals, then generic Wayland. Generic Wayland needs a foreign-toplevel protocol and `wlr-screencopy`. It reports output-only capture when window geometry is unavailable. Portal sessions require explicit user consent. Tool names keep the `niri_` prefix and describe Linux desktop operations. See the [configuration example](README.zh.md#配置) and [settings reference](docs/configuration.md).

## Tools

| Tool | Use |
| --- | --- |
| `niri_observe` | List windows, workspaces, outputs and detected protocols. |
| `niri_capture` | Capture a visible window or explicitly select its whole output. |
| `niri_window` | Focus, float, tile or move a window by stable workspace ID. |
| `niri_input` | Click, move, drag, scroll, press a key or type text using a fresh screenshot. |
| `niri_accessibility` | Read a bounded, PID/title-matched AT-SPI tree. |
| `niri_activate` | Invoke an action advertised for an element in that tree. |

Input is opt-in. When enabling it, start with a disposable application. An output screenshot can include other windows and permit clicks anywhere on that output. Screenshot references are single-use for input. Check the current state again after acting. Screenshot attachments are retained by the DSH profile.

## Scope and credits

- Native adapters cover niri, Sway and Hyprland. The generic Wayland adapter covers compositors exposing foreign-toplevel and wlroots capture/input protocols. X11 uses EWMH/RandR where available and has a smaller no-window-manager fallback.
- The portal adapter covers desktop environments that expose ScreenCast and RemoteDesktop through xdg-desktop-portal. GNOME and KDE still need a manual check of their real consent dialogs on the target session.
- Platform claims follow protocol capabilities and tested behavior. A distribution is supported when it provides the selected desktop's dependencies and session services. See the [release checklist](docs/releasing.md) for packaging.

Upstream [stevessr/dsh-niri](https://github.com/stevessr/dsh-niri/tree/2fa34ea7b97059b10c115b4a69194d5c53b9d2f2) **supports niri only**. This project references and reuses its niri implementation — the window and coordinate model, command execution, tool definitions and the Python Wayland helper all come from that project, and its MIT notice is kept in [LICENSE](LICENSE) — while adding Sway, Hyprland, generic Wayland, X11 and portal adapters, Python provisioning, DSH bundle packaging and Linux capability detection.
