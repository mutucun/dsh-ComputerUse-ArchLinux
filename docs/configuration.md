# Configuration reference

These settings belong to the `computer-use-archlinux` Cordis entry. `readOnly` can update live when the profile loader supports it. Reload the entry after changing desktop paths or other deployment settings.

| Field | Default | Meaning |
| --- | --- | --- |
| `readOnly` | `true` | Reject focus/layout changes and all input; observations remain available |
| `desktop` | `auto` | `auto`, `wayland` or `x11`; explicit `x11` avoids Wayland detection |
| `display` | `$DISPLAY` | X11 display name |
| `compositor` | `auto` | `auto` detects niri, Sway, Hyprland, a desktop portal or generic Wayland; also accepts `generic` and `portal` |
| `niriCommand` / `swayCommand` / `hyprctlCommand` | `niri` / `swaymsg` / `hyprctl` | Compositor IPC clients; PATH names or absolute paths, never shell fragments |
| `grimCommand` / `wtypeCommand` | `grim` / `wtype` | Native Wayland capture and keyboard tools |
| `xdotoolCommand` / `xpropCommand` / `xrandrCommand` / `importCommand` | `xdotool` / `xprop` / `xrandr` / `import` | X11 inventory, input and capture commands |
| `pythonCommand` | `auto` | `auto` tries the managed environment, then `python3`, then provisions once. Any other value is used as written and must already import the helper dependencies |
| `autoProvision` | `true` | Allow `auto` to create the managed virtual environment and install `python-wayland==1.0.0` |
| `dataDir` | `$XDG_DATA_HOME/dsh-computer-use-archlinux` | Directory holding `venv/`; falls back to `~/.local/share` |
| `pipIndexUrl` | unset | `--index-url` for the provisioning `pip install`, for a mirror |
| `provisionTimeoutMs` | `180000` | Budget for creating the environment and installing the dependency |
| `socketPath` | `NIRI_SOCKET` | Absolute niri IPC socket path |
| `waylandDisplay` | `WAYLAND_DISPLAY` | Wayland socket name or absolute path |
| `runtimeDir` | `XDG_RUNTIME_DIR` | Absolute directory for the chosen Wayland session |
| `dbusAddress` | `DBUS_SESSION_BUS_ADDRESS` | Matching session bus for AT-SPI; not the accessibility bus itself |
| `portalTimeoutMs` / `portalIdleMs` | `90000` / `120000` | Consent and idle session budgets |
| `allowOutputInput` | `false` | Allow generic Wayland output targets to receive input; portal input always requires consent |
| `accessibility` | `true` | Enable AT-SPI tools; `false` avoids the GI dependency but still exposes explicit unavailable-tool errors |
| `allowedAppIds` | `[]` | Exact app IDs allowed for window selection; empty means all, not a pixel/input sandbox |
| `commandTimeoutMs` | `15000` | Startup and complete queued-call deadline, including queue wait |
| `terminationGraceMs` | `1000` | Grace before the managed subprocess runtime escalates termination |
| `maxOutputBytes` | `1048576` | Per-command stdout/stderr retention; truncated stdout rejects |
| `maxImageBytes` | `16777216` | PNG file size limit before attachment normalization |
| `maxSnapshots` | `16` | In-memory observation capabilities; oldest evicted first |
| `snapshotTtlMs` | `30000` | Capability lifetime from observation completion |
| `maxPendingCalls` | `32` | Running plus queued calls; overflow rejects |
| `maxTreeNodes` | `256` | Bounded accessibility traversal; result reports truncation |
| `maxTreeDepth` | `12` | Maximum accessibility path depth |
| `maxTextLength` | `16384` | Typed text length and per-node accessible-name limit |

The plugin reserves the shared `computerUse` slot and creates an isolated **local** subprocess provider. A profile's SSH subprocess provider never receives desktop commands. Commands receive scrubbed environment variables through Harness; text and helper requests travel over stdin, not a shell command line. Startup verifies compositor socket ownership, protocol versions and niri IPC version output. Missing external executables fail when first invoked.

Window inventory and semantic actions come from the selected layer: niri IPC, `swaymsg`, `hyprctl`, the generic foreign-toplevel protocols, EWMH/X11, or the desktop portal. Generic Wayland can list and focus through `wlr-foreign-toplevel-management`, or list read-only windows through `ext-foreign-toplevel-list`; it uses output capture when window geometry is unavailable. Portal capture and input are user-mediated and persist only for the selected monitor session.

Before any desktop command, startup resolves an interpreter that can import `wayland` (and GI when accessibility is enabled). With `pythonCommand: auto`, a failure creates `venv/` with `--system-site-packages` so distribution GI stays visible, installs the pinned dependency, and probes again; later starts reuse it. Provisioning is the only step that writes to the machine or uses the network, and it reports the failing command rather than continuing with a partially prepared environment.

Native Wayland screenshots use `grim -s 1`; X11 uses ImageMagick `import`; portal screenshots use one PipeWire frame and encode a bounded PNG. Image coordinates are remapped after attachment normalization. Output-local logical coordinates are inverse-transformed before virtual-pointer input. Unknown transforms reject rather than guessing.
