"""Drive the plugin against a disposable Hyprland session.

Layering keeps the operator's desktop untouched: a private headless Sway is the
outermost compositor, niri runs nested inside it, and Hyprland runs nested inside
niri. Hyprland needs xdg_wm_base v6, which sway 1.12 does not advertise, so niri
provides it. A headless output is then created and the host-backed output removed.
"""
import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[2]


def helper_python():
    """First interpreter that can actually import the helper's dependencies."""
    override = os.environ.get('DSH_ACCEPTANCE_PYTHON')
    candidates = [override] if override else []
    candidates += [str(PROJECT / '.venv/bin/python'), str(PROJECT / '.venv-host/bin/python')]
    for candidate in candidates:
        if not candidate or not Path(candidate).exists():
            continue
        if subprocess.run([candidate, '-c', 'import wayland, gi'], capture_output=True).returncode == 0:
            return candidate
    raise SystemExit('Set DSH_ACCEPTANCE_PYTHON to a Python that can import wayland and gi')
ROOT = Path(sys.argv[1])
procs = []


def start(argv, env, log):
    proc = subprocess.Popen(argv, env=env, stdout=log.open('w'), stderr=subprocess.STDOUT, start_new_session=True)
    procs.append(proc)
    return proc


def stop_all():
    for proc in reversed(procs):
        if proc.poll() is None:
            try:
                os.killpg(proc.pid, signal.SIGTERM)
                proc.wait(timeout=8)
            except (ProcessLookupError, subprocess.TimeoutExpired):
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass


def wait_for(predicate, timeout, what):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        value = predicate()
        if value:
            return value
        time.sleep(0.2)
    raise SystemExit(f'timed out waiting for {what}')


def wayland_socket(directory):
    names = sorted(p.name for p in directory.iterdir() if p.name.startswith('wayland-') and not p.name.endswith('.lock'))
    return names[0] if names else None


# Short paths keep Hyprland's socket names under the 108-byte sun_path limit.
OUTER_RT, NIRI_RT, HYPR_RT = ROOT / 'o', ROOT / 'n', ROOT / 'h'
HOME = ROOT / 'home'
for directory in (OUTER_RT, NIRI_RT, HYPR_RT, HOME):
    directory.mkdir(parents=True)
    os.chmod(directory, 0o700)

bus = subprocess.run(['dbus-daemon', '--session', '--fork', '--print-address=1', '--print-pid=2'],
                     capture_output=True, text=True, check=True)
bus_address = bus.stdout.strip().splitlines()[0]
bus_pid = bus.stderr.strip().splitlines()[-1]

base = {
    'PATH': os.environ['PATH'],
    'HOME': str(HOME),
    'DBUS_SESSION_BUS_ADDRESS': bus_address,
    'LIBGL_ALWAYS_SOFTWARE': '1',
    'WLR_RENDERER_ALLOW_SOFTWARE': '1',
    'GSETTINGS_BACKEND': 'memory',
    'ATSPI_DBUS_IMPLEMENTATION': 'dbus-daemon',
}

# Level 1: headless sway, invisible to the operator.
sway_config = ROOT / 'sway.conf'
sway_config.write_text('output HEADLESS-1 resolution 1920x1080\n')
start(['sway', '-c', str(sway_config)], dict(base, XDG_RUNTIME_DIR=str(OUTER_RT), WLR_BACKENDS='headless',
                                            WLR_LIBINPUT_NO_DEVICES='1', WLR_HEADLESS_OUTPUTS='1'), ROOT / 'sway.log')
wait_for(lambda: wayland_socket(OUTER_RT) and list(OUTER_RT.glob('sway-ipc.*.sock')), 20, 'outer sway')
outer_display = str(OUTER_RT / wayland_socket(OUTER_RT))
print('outer sway display:', outer_display)

# Level 2: niri, which advertises xdg_wm_base v6 for the nested Hyprland.
start(['niri'], dict(base, XDG_RUNTIME_DIR=str(NIRI_RT), WAYLAND_DISPLAY=outer_display), ROOT / 'niri.log')
wait_for(lambda: wayland_socket(NIRI_RT) and list(NIRI_RT.glob('niri*.sock')), 40, 'nested niri')
niri_display = str(NIRI_RT / wayland_socket(NIRI_RT))
print('nested niri display:', niri_display)

# Level 3: Hyprland, with a headless output replacing the host-backed one.
config_dir = ROOT / 'cfg'
config_dir.mkdir()
(config_dir / 'hyprland.lua').write_text(
    'hl.config({ misc = { disable_hyprland_logo = true, disable_splash_rendering = true },'
    ' animations = { enabled = false } })\n'
)
hypr_env = dict(base, XDG_RUNTIME_DIR=str(HYPR_RT), WAYLAND_DISPLAY=niri_display, HYPRLAND_NO_SD_NOTIFY='1')
start(['Hyprland', '-c', str(config_dir / 'hyprland.lua')], hypr_env, ROOT / 'hyprland.log')


def signature():
    directory = HYPR_RT / 'hypr'
    entries = sorted(p.name for p in directory.iterdir()) if directory.exists() else []
    return entries[0] if entries else None


def hyprctl(*args, check=False, signature_override=None):
    env = dict(hypr_env, HYPRLAND_INSTANCE_SIGNATURE=signature_override or sig)
    result = subprocess.run(['hyprctl', *args], env=env, capture_output=True, text=True)
    if check and result.returncode != 0:
        raise SystemExit(f'hyprctl {args} failed: {result.stderr.strip()[:300]}')
    return result


last_probe = {'error': 'not attempted'}


def hypr_ready():
    found = signature()
    if not found or not wayland_socket(HYPR_RT):
        return None
    probe = hyprctl('-j', 'monitors', signature_override=found)
    last_probe['error'] = (probe.stderr or probe.stdout or '').strip()[:200]
    return found if probe.returncode == 0 else None


try:
    sig = wait_for(hypr_ready, 120, 'nested Hyprland')
except SystemExit:
    print('hyprctl probe error:', last_probe['error'])
    print('hyprland.log tail:', (ROOT / 'hyprland.log').read_text()[-600:].replace('\n', ' | ')[:600])
    raise
print('nested Hyprland ready:', sig)

hyprctl('output', 'create', 'headless', 'HEADLESS-1', check=True)
for monitor in json.loads(hyprctl('-j', 'monitors').stdout or '[]'):
    if str(monitor.get('name', '')).startswith('WAYLAND-'):
        hyprctl('output', 'remove', monitor['name'])
monitors = json.loads(hyprctl('-j', 'monitors').stdout or '[]')
print('monitors:', [(m['name'], m['width'], m['height']) for m in monitors])

# The helper and wtype resolve WAYLAND_DISPLAY against XDG_RUNTIME_DIR, so this
# one stays relative; only the nested launches above need an absolute path.
inner = dict(hypr_env, WAYLAND_DISPLAY=wayland_socket(HYPR_RT), HYPRLAND_INSTANCE_SIGNATURE=sig)

# Accessibility needs its own bus. The launcher must stay resident: it owns
# org.a11y.Bus and starts the registry on the private accessibility bus, so a
# one-shot invocation leaves clients without a registry to reach.
start(['/usr/lib/at-spi-bus-launcher', '--launch-immediately'], inner, ROOT / 'atspi.log')


def a11y_address():
    result = subprocess.run(['gdbus', 'call', '--session', '--dest', 'org.a11y.Bus',
                             '--object-path', '/org/a11y/bus', '--method', 'org.a11y.Bus.GetAddress'],
                            env=inner, capture_output=True, text=True)
    if result.returncode != 0:
        return None
    return result.stdout.strip().strip('()').strip("',") or None


a11y = wait_for(a11y_address, 15, 'accessibility bus')
# The registry cannot be D-Bus activated here (its service uses a systemd unit and
# this session has no user manager), so start it on the private accessibility bus.
start(['/usr/lib/at-spi2-registryd'], dict(inner, AT_SPI_BUS_ADDRESS=a11y), ROOT / 'registryd.log')
wait_for(lambda: subprocess.run(['gdbus', 'call', '--address', a11y, '--dest', 'org.a11y.atspi.Registry',
                                 '--object-path', '/org/a11y/atspi/registry',
                                 '--method', 'org.freedesktop.DBus.Peer.Ping'],
                                capture_output=True, text=True).returncode == 0,
         15, 'accessibility registry')

app_dir = ROOT / 'app'
app_dir.mkdir()
start([sys.executable, str(PROJECT / 'tests/fixtures/desktop.py'), str(app_dir)], inner, ROOT / 'app.log')


def app_state():
    path = app_dir / 'state.json'
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text())
    except json.JSONDecodeError:
        return None


state = wait_for(app_state, 30, 'fixture window')
print('fixture pid:', state['pid'])

patch = ROOT / 'patch.yml'
patch.write_text(f"""- id: computer-use-archlinux
  config:
    pythonCommand: {helper_python()}
    compositor: hyprland
    readOnly: false
- insert:
    - id: hyprland-acceptance
      name: {PROJECT}/tests/fixtures/sway-acceptance.mjs
""")

dsh_env = dict(inner, DSH_HOME=str(ROOT / 'dsh'), SWAY_ACCEPTANCE_ROOT=str(ROOT),
               SWAY_ACCEPTANCE_BUTTON=json.dumps(state['button']), SWAY_ACCEPTANCE_PROVIDER='hyprland')
subprocess.run(['dsh', 'plugin', '--profile', 'hypr-check', 'add', str(PROJECT)],
               env=dsh_env, check=True, capture_output=True)
start(['dsh', '--profile', 'hypr-check', '--patch', str(patch), '--no-open',
       '--host', '127.0.0.1', '--port', '0'], dsh_env, ROOT / 'dsh.log')


def result():
    path = ROOT / 'acceptance.json'
    if path.exists():
        try:
            return json.loads(path.read_text())
        except json.JSONDecodeError:
            return None
    return None


try:
    outcome = wait_for(result, 120, 'acceptance result')
    print(json.dumps(outcome, ensure_ascii=False, indent=2))
    final = app_state()
    print('final app state:', json.dumps({k: final[k] for k in ('text', 'count')}, ensure_ascii=False))
finally:
    stop_all()
    os.kill(int(bus_pid), signal.SIGTERM)
