"""Drive the plugin against a disposable X11 session.

A private headless Sway hosts Xwayland on a spare display, so the run never
touches the operator's desktop. The GTK fixture is forced onto the X11 backend.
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
DISPLAY = ':97'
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


RT = ROOT / 'run'
HOME = ROOT / 'home'
for directory in (RT, HOME):
    directory.mkdir(parents=True)
    os.chmod(directory, 0o700)

bus = subprocess.run(['dbus-daemon', '--session', '--fork', '--print-address=1', '--print-pid=2'],
                     capture_output=True, text=True, check=True)
bus_address = bus.stdout.strip().splitlines()[0]
bus_pid = bus.stderr.strip().splitlines()[-1]

base = {
    'PATH': os.environ['PATH'],
    'HOME': str(HOME),
    'XDG_RUNTIME_DIR': str(RT),
    'DBUS_SESSION_BUS_ADDRESS': bus_address,
    'LIBGL_ALWAYS_SOFTWARE': '1',
    'GSETTINGS_BACKEND': 'memory',
    'ATSPI_DBUS_IMPLEMENTATION': 'dbus-daemon',
}

# Wayland host for Xwayland only; nothing is rendered on the operator's screen.
sway_config = ROOT / 'sway.conf'
sway_config.write_text('output HEADLESS-1 resolution 1920x1080\n')
start(['sway', '-c', str(sway_config)], dict(base, WLR_BACKENDS='headless',
                                            WLR_LIBINPUT_NO_DEVICES='1', WLR_HEADLESS_OUTPUTS='1'), ROOT / 'sway.log')
wait_for(lambda: list(RT.glob('sway-ipc.*.sock')) and any(p.name.startswith('wayland-') for p in RT.iterdir()),
         20, 'host sway')

x_env = dict(base, WAYLAND_DISPLAY='wayland-1', DISPLAY=DISPLAY)
start(['Xwayland', DISPLAY, '-ac', '-noreset'], x_env, ROOT / 'xwayland.log')
wait_for(lambda: subprocess.run(['xdpyinfo'], env=x_env, capture_output=True).returncode == 0, 30, 'Xwayland')

# Accessibility needs a resident launcher plus a registry it can start itself.
start(['/usr/lib/at-spi-bus-launcher', '--launch-immediately'], x_env, ROOT / 'atspi.log')


def a11y_address():
    result = subprocess.run(['gdbus', 'call', '--session', '--dest', 'org.a11y.Bus',
                             '--object-path', '/org/a11y/bus', '--method', 'org.a11y.Bus.GetAddress'],
                            env=x_env, capture_output=True, text=True)
    return result.stdout.strip().strip('()').strip("',") or None if result.returncode == 0 else None


a11y = wait_for(a11y_address, 15, 'accessibility bus')
start(['/usr/lib/at-spi2-registryd'], dict(x_env, AT_SPI_BUS_ADDRESS=a11y), ROOT / 'registryd.log')

app_dir = ROOT / 'app'
app_dir.mkdir()
app_env = dict(x_env, GDK_BACKEND='x11')
start([sys.executable, str(PROJECT / 'tests/fixtures/desktop.py'), str(app_dir)], app_env, ROOT / 'app.log')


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
    desktop: x11
    display: {DISPLAY}
    pythonCommand: {helper_python()}
    readOnly: false
- insert:
    - id: x11-acceptance
      name: {PROJECT}/tests/fixtures/sway-acceptance.mjs
""")

dsh_env = dict(x_env, DSH_HOME=str(ROOT / 'dsh'), SWAY_ACCEPTANCE_ROOT=str(ROOT),
               SWAY_ACCEPTANCE_BUTTON=json.dumps(state['button']), SWAY_ACCEPTANCE_PROVIDER='x11')
subprocess.run(['dsh', 'plugin', '--profile', 'x11-check', 'add', str(PROJECT)],
               env=dsh_env, check=True, capture_output=True)
start(['dsh', '--profile', 'x11-check', '--patch', str(patch), '--no-open',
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
