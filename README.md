# Computer Use for DSH on Arch Linux

English · [简体中文](README.zh.md)

A native DeepSeek Harness plugin for the current niri desktop. It discovers windows and outputs, returns screenshots to vision-capable models, and uses niri IPC, Wayland virtual input and AT-SPI to operate the desktop. It targets DSH `0.2.2-rc.5` and `0.3.0-rc.1` on Arch Linux with niri `26.04` and Node.js 24 or newer. See [verification status](docs/testing.md).

## Install

Run from the local niri session. Install the system packages once:

```sh
sudo pacman -S --needed niri grim wtype python-gobject at-spi2-core
```

`python-gobject` and `at-spi2-core` serve the accessibility tools; skip them and set `accessibility: false` if you only need screenshots and pointer input. The helper also needs `python-wayland`, which Arch does not package and system `pip` refuses to install (PEP 668). On first start the plugin creates its own virtual environment under `~/.local/share/dsh-computer-use-archlinux/venv`, installs `python-wayland==1.0.0` from PyPI and reuses it afterwards, so that first start needs network access. Set `pipIndexUrl` to use a mirror, or `autoProvision: false` to manage the environment yourself.

Install the prebuilt tarball from the directory that contains it. In this checkout it is under `release/`. To build it from source, run `pnpm install --frozen-lockfile` and `pnpm pack --pack-destination .`.

```sh
dsh plugin --profile web add "$PWD/dsh-computer-use-archlinux-0.2.0.tgz"
```

Restart the profile in the niri session. `pythonCommand` defaults to `auto`, so no Python path is needed. Keep `readOnly: true` for the first start and enable input afterwards.

## Supported compositors

| Compositor | Status |
| --- | --- |
| niri | Verified on a real session |
| Sway | Verified end to end in an isolated headless Sway 1.12 session: discovery, capture, focus, CJK typing, click and AT-SPI |
| Hyprland | Verified end to end in an isolated chain: discovery, focus, capture, CJK typing, click and AT-SPI |
| X11 | Verified end to end in an isolated Xwayland session |
| GNOME / KDE | Not supported; needs a portal backend |

`compositor` defaults to `auto` and is detected from `NIRI_SOCKET`, `SWAYSOCK` or `HYPRLAND_INSTANCE_SIGNATURE`. Capture and input use the wlroots virtual pointer and keyboard protocols plus `grim`, so the compositor must expose them. Tool names keep the `niri_` prefix and mean the same on Sway and Hyprland. See the [configuration example](README.zh.md#配置) and [settings reference](docs/configuration.md).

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

## Roadmap and credits

- Validate the niri backend on physical outputs and fractional scaling.
- Add and test compositor-specific Wayland backends, then add a separate X11 backend. Platform claims will follow tested capture, input and window behavior.
- Publish a versioned release archive and submit the market entry using the [release checklist](docs/releasing.md).

Upstream [stevessr/dsh-niri](https://github.com/stevessr/dsh-niri/tree/2fa34ea7b97059b10c115b4a69194d5c53b9d2f2) **supports niri only**. This project references and reuses its niri implementation — the window and coordinate model, command execution, tool definitions and the Python Wayland helper all come from that project, and its MIT notice is kept in [LICENSE](LICENSE) — but the scope differs: the niri backend was extracted behind a window-layer seam, Sway and Hyprland backends were added, Python provisioning and DSH bundle packaging are new, and window actions now go over the niri 26.04 IPC socket. An X11 backend is planned as a separate implementation alongside the Wayland ones, so this is a multi-compositor extension rather than an equivalent port.
