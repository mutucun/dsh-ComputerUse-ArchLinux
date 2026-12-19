"""Run X11 acceptance on rootful Xwayland or headless Sway's managed Xwayland."""
import argparse
import os
import secrets
import select
import subprocess
from pathlib import Path

from acceptance import isolated


def xwayland(session, env):
    cookie = secrets.token_hex(16)
    server_auth = session.runtime / 'xauth'
    client_auth = Path(env['HOME']) / '.Xauthority'

    def authorize(path, display):
        path.touch(mode=0o600)
        subprocess.run(['xauth', '-f', str(path), 'source', '-'], env=env,
                       input=f'add {display} . {cookie}\n', text=True, check=True, timeout=5)

    # X servers read the cookie regardless of the entry's display number. Clients
    # get a separate record for the actual display only after the server binds it.
    authorize(server_auth, ':0')
    read_fd, write_fd = os.pipe()
    with os.fdopen(read_fd, 'rb') as reader:
        try:
            server = session.start(['Xwayland', '-displayfd', str(write_fd), '-auth', str(server_auth),
                                    '-nolisten', 'tcp', '-noreset'], env, 'xwayland.log', pass_fds=(write_fd,))
        finally:
            os.close(write_fd)
        if not select.select([reader], [], [], 30)[0]:
            raise SystemExit('Xwayland display allocation timed out, see xwayland.log')
        number = os.read(read_fd, 32).strip()
        if not number.isdigit() or server.poll() is not None:
            raise SystemExit('Xwayland did not allocate a display, see xwayland.log')
    display = ':' + number.decode('ascii')
    authorize(client_auth, display)
    client = dict(env, DISPLAY=display, XAUTHORITY=str(client_auth))
    client.pop('WAYLAND_DISPLAY')
    session.wait_for(lambda: subprocess.run(['xdpyinfo'], env=client, capture_output=True,
                                            timeout=5).returncode == 0, 10, 'authenticated Xwayland')
    if subprocess.run(['xdpyinfo'], env=dict(client, XAUTHORITY=os.devnull),
                      capture_output=True, timeout=5).returncode == 0:
        raise SystemExit('Xwayland unexpectedly allowed access without its private cookie')
    return client


def managed_xwayland(session, env):
    path = session.runtime / 'display'
    display = session.wait_for(lambda: path.is_file() and path.read_text().strip(), 15, 'Sway X11 display')
    if not display.startswith(':') or not display[1:].isascii() or not display[1:].isdigit():
        raise SystemExit('unexpected Sway X11 display')
    client = dict(env, DISPLAY=display, SWAY_ACCEPTANCE_MANAGED='1')
    client.pop('WAYLAND_DISPLAY')
    subprocess.run(['xdpyinfo'], env=client, capture_output=True, check=True, timeout=15)
    return client


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('directory', help='empty directory for the verdict and logs')
parser.add_argument('--managed', action='store_true', help='require the EWMH inventory of Sway’s Xwayland')
args = parser.parse_args()

with isolated(args.directory) as session:
    host = session.sway(managed=args.managed)
    host.pop('SWAYSOCK')
    env = managed_xwayland(session, host) if args.managed else xwayland(session, host)
    session.run(env, 'x11', {'desktop': 'x11', 'display': env['DISPLAY']})
