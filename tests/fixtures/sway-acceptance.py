"""Drive the plugin against a disposable headless Sway session.

Everything runs inside a private XDG_RUNTIME_DIR: its own Sway instance, its own
session bus, its own GTK fixture and its own DSH profile. The operator's niri
session is never touched.
"""
import json
import os
import shutil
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
RUNTIME = ROOT / 'run'
HOME = ROOT / 'home'
procs = []


def start(argv, env, log):
    handle = log.open('w')
    proc = subprocess.Popen(argv, env=env, stdout=handle, stderr=subprocess.STDOUT, start_new_session=True)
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


RUNTIME.mkdir(parents=True)
HOME.mkdir(parents=True)
os.chmod(RUNTIME, 0o700)

# Private session bus shared by the fixture and the plugin's AT-SPI access.
bus = subprocess.run(['dbus-daemon', '--session', '--fork', '--print-address=1', '--print-pid=2'],
                     capture_output=True, text=True, check=True)
bus_address = bus.stdout.strip().splitlines()[0]
bus_pid = bus.stderr.strip().splitlines()[-1]
procs.append(type('Bus', (), {'pid': int(bus_pid), 'poll': lambda self: None, 'wait': lambda self, timeout=None: None})())

base = {
    'PATH': os.environ['PATH'],
    'HOME': str(HOME),
    'XDG_RUNTIME_DIR': str(RUNTIME),
    'DBUS_SESSION_BUS_ADDRESS': bus_address,
    'LIBGL_ALWAYS_SOFTWARE': '1',
    'WLR_RENDERER_ALLOW_SOFTWARE': '1',
    'GSETTINGS_BACKEND': 'memory',
    'ATSPI_DBUS_IMPLEMENTATION': 'dbus-daemon',
    # No locale here on purpose: the plugin must supply a UTF-8 default for wtype.
}

config = ROOT / 'sway.conf'
config.write_text('output HEADLESS-1 resolution 1920x1080\n')
sway_env = dict(base, WLR_BACKENDS='headless', WLR_LIBINPUT_NO_DEVICES='1', WLR_HEADLESS_OUTPUTS='1')
sway = start(['sway', '-c', str(config), '-d'], sway_env, ROOT / 'sway.log')


def sway_socket():
    sockets = sorted(RUNTIME.glob('sway-ipc.*.sock'))
    return sockets[0] if sockets else None


sock = wait_for(sway_socket, 20, 'sway IPC socket')
print('sway up:', sock.name)

session = dict(base, WAYLAND_DISPLAY='wayland-1', SWAYSOCK=str(sock))

# Accessibility needs its own bus, which a bare dbus-daemon does not start.
atspi = start(['/usr/lib/at-spi-bus-launcher', '--launch-immediately'], session, ROOT / 'atspi.log')
time.sleep(1.0)
print('at-spi launcher running:', atspi.poll() is None)

# Disposable GTK application: publishes its text, counter and button centre.
app_dir = ROOT / 'app'
app_dir.mkdir()
app = start([sys.executable, str(PROJECT / 'tests/fixtures/desktop.py'), str(app_dir)], session, ROOT / 'app.log')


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

# The plugin runs in its own profile, with the nested session's variables.
patch = ROOT / 'patch.yml'
patch.write_text(f"""- id: computer-use-archlinux
  config:
    pythonCommand: {helper_python()}
    readOnly: false
- insert:
    - id: sway-acceptance
      name: {PROJECT}/tests/fixtures/sway-acceptance.mjs
""")

dsh_home = ROOT / 'dsh'
dsh_env = dict(session, DSH_HOME=str(dsh_home),
               SWAY_ACCEPTANCE_ROOT=str(ROOT),
               SWAY_ACCEPTANCE_BUTTON=json.dumps(state['button']))
subprocess.run(['dsh', 'plugin', '--profile', 'sway-check', 'add', str(PROJECT)],
               env=dsh_env, check=True, capture_output=True)
dsh = start(['dsh', '--profile', 'sway-check', '--patch', str(patch), '--no-open',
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
