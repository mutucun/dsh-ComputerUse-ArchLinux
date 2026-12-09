# Computer Use for DSH on Arch Linux

English · [简体中文](README.zh.md)

A native DeepSeek Harness plugin for the current niri desktop. It discovers windows and outputs, returns screenshots to vision-capable models, and uses niri IPC, Wayland virtual input and AT-SPI to operate the desktop. The initial target is DSH `0.2.2-rc.5` on Arch Linux with niri `26.04` and Node.js 24 or newer. See [verification status](docs/testing.md).

## Install

Run from the local niri session. System prerequisites are `niri`, `grim`, `wtype` and Python 3. The default configuration also needs `python-gobject` and `at-spi2-core`. Set `accessibility: false` in the profile patch if you want to use screenshots and input without the accessibility stack. Create the virtual environment with the system Python so it can import the distribution’s GI bindings.

```sh
python3 -m venv --system-site-packages ~/.local/share/dsh-computer-use-archlinux/venv
~/.local/share/dsh-computer-use-archlinux/venv/bin/python -m pip install 'python-wayland==1.0.0'
```

Run the install command from the directory containing the prebuilt tarball. In the local checkout it is under `release/`. To build the tarball from source, use `pnpm install --frozen-lockfile` followed by `pnpm pack --pack-destination .`.

```sh
dsh plugin --profile web add "$PWD/dsh-computer-use-archlinux-0.1.0.tgz"
```

Add a profile patch with `id: computer-use-archlinux` with `config.pythonCommand` set to the virtual environment’s **absolute** Python path. Keep `readOnly: true` for initial setup. See the [configuration example](README.zh.md#配置) and [settings reference](docs/configuration.md). Restart the chosen profile in the niri session.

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

Based on [stevessr/dsh-niri](https://github.com/stevessr/dsh-niri/tree/2fa34ea7b97059b10c115b4a69194d5c53b9d2f2), with its original MIT notices in [LICENSE](LICENSE). This port targets the stock DSH tool executor, packages the plugin as a DSH bundle, and sends niri 26.04 window actions through its IPC socket.
