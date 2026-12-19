"""Nest Hyprland in niri on private headless Sway. niri supplies xdg_wm_base v6."""
import json
import subprocess
import sys

from acceptance import isolated, wayland_socket


def nested_hyprland(session):
    outer = session.sway()
    outer.pop('SWAYSOCK')
    niri = session.runtime / 'n'
    hypr = session.runtime / 'h'
    niri.mkdir(mode=0o700)
    hypr.mkdir(mode=0o700)
    outer_display = str(session.runtime / outer['WAYLAND_DISPLAY'])
    # The default niri config launches waybar, which can activate a second AT-SPI bus.
    niri_config = session.root / 'niri.kdl'
    niri_config.write_text('animations { off; }\n')
    session.start(['niri', '-c', str(niri_config)],
                  dict(outer, XDG_RUNTIME_DIR=str(niri), WAYLAND_DISPLAY=outer_display), 'niri.log')
    display = session.wait_for(lambda: any(niri.glob('niri*.sock')) and wayland_socket(niri), 40, 'nested niri')

    config = session.root / 'hyprland.lua'
    config.write_text('hl.config({ misc = { disable_hyprland_logo = true, disable_splash_rendering = true },'
                      ' animations = { enabled = false } })\n')
    env = dict(outer, XDG_RUNTIME_DIR=str(hypr), WAYLAND_DISPLAY=str(niri / display), HYPRLAND_NO_SD_NOTIFY='1')
    session.start(['Hyprland', '-c', str(config)], env, 'hyprland.log')
    sock = session.wait_for(lambda: next((p for p in hypr.glob('hypr/*/.socket.sock') if p.is_socket()), None),
                            120, 'nested Hyprland IPC socket')
    env['HYPRLAND_INSTANCE_SIGNATURE'] = sock.parent.name
    # Only nested launches need absolute paths. The helper uses a relative display.
    env['WAYLAND_DISPLAY'] = session.wait_for(lambda: wayland_socket(hypr), 20, 'nested Hyprland display')

    def hyprctl(*args):
        return subprocess.run(['hyprctl', *args], env=env, capture_output=True, text=True, timeout=10)

    def ready():
        probe = hyprctl('-j', 'monitors')
        return probe.returncode == 0 and json.loads(probe.stdout)

    monitors = session.wait_for(ready, 30, 'nested Hyprland monitors')
    hyprctl('output', 'create', 'headless', 'HEADLESS-1').check_returncode()
    for monitor in monitors:
        if monitor['name'].startswith('WAYLAND-'):
            hyprctl('output', 'remove', monitor['name']).check_returncode()
    session.wait_for(lambda: [m['name'] for m in ready() or []] == ['HEADLESS-1'], 15, 'sole headless output')
    return env


with isolated(sys.argv[1]) as session:
    session.run(nested_hyprland(session), 'hyprland', {'compositor': 'hyprland'})
