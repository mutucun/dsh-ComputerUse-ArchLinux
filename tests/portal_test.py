"""Exercise the JSON protocol on a private bus, never the desktop session bus."""
import importlib.util
import json
import os
from pathlib import Path
import select
import subprocess
import sys
import tempfile
import threading
import time
import unittest

from gi.repository import Gio, GLib


DESKTOP = 'org.freedesktop.portal.Desktop'
ROOT = '/org/freedesktop/portal/desktop'
SC = 'org.freedesktop.portal.ScreenCast'
RD = 'org.freedesktop.portal.RemoteDesktop'
SESSION = 'org.freedesktop.portal.Session'
REQUEST = 'org.freedesktop.portal.Request'
KWIN = 'org.kde.KWin'
HELPER = Path(__file__).resolve().parents[1] / 'helper'
V = GLib.Variant
SYNTHETIC = '''
import os, portal, gi
gi.require_version('Gst', '1.0')
from gi.repository import Gst
def synthetic(fd, node, serial):
    assert os.fstat(fd).st_rdev == os.stat(os.devnull).st_rdev
    assert (node, serial) == (17, 12345678901)
    source = Gst.ElementFactory.make('videotestsrc')
    source.set_property('is-live', True)
    return source
portal.serve(synthetic)
'''


def interface(name):
    fixture = Path(__file__).with_name('portal_interfaces') / (name + '.xml')
    system = Path('/usr/share/dbus-1/interfaces', name + '.xml')
    # Keep CI deterministic across distro portal releases. The repository fixture
    # describes the signatures exercised here and takes precedence over host XML.
    xml = (fixture if fixture.exists() else system).read_text()
    return Gio.DBusNodeInfo.new_for_xml(xml).lookup_interface(name)


class PortalTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.bus = Gio.TestDBus.new(Gio.TestDBusFlags.NONE)
        cls.bus.up()
        cls.addClassCleanup(cls.bus.down)
        cls.connection = Gio.DBusConnection.new_for_address_sync(
            cls.bus.get_bus_address(), Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT |
            Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION, None, None)
        cls.addClassCleanup(cls.connection.close_sync, None)
        cls.connection.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus',
                                 'org.freedesktop.DBus', 'RequestName', V('(su)', (DESKTOP, 0)),
                                 None, Gio.DBusCallFlags.NONE, 1000, None)
        cls.connection.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus',
                                 'org.freedesktop.DBus', 'RequestName', V('(su)', (KWIN, 0)),
                                 None, Gio.DBusCallFlags.NONE, 1000, None)
        loop = GLib.MainLoop()
        worker = threading.Thread(target=loop.run)
        worker.start()
        cls.addClassCleanup(worker.join, 2)
        cls.addClassCleanup(loop.quit)

    def setUp(self):
        self.methods = []
        self.devices = 3
        self.granted = 3
        self.deny = None
        self.fail_on = None
        self.kwin_info = 'KWin version: 6.9.0\n'
        self.pending = False
        self.waiting = threading.Event()
        self.closed = threading.Event()
        self.stop_on_press = False
        self.eof_on_press = False
        self.info = {'size': V('(ii)', (160, 120)), 'pipewire-serial': V('t', 12345678901)}
        self.streams = [(17, self.info)]
        self.registrations = {}
        for name in (SC, RD):
            registration = self.connection.register_object(ROOT, interface(name), self.method, self.prop, None)
            self.registrations[name] = registration
            self.addCleanup(self.unregister, name)
        registration = self.connection.register_object('/KWin', interface(KWIN), self.method, None, None)
        self.addCleanup(self.connection.unregister_object, registration)

    def unregister(self, name):
        if name in self.registrations:
            self.connection.unregister_object(self.registrations.pop(name))

    def launch(self, *args, env=None):
        self.proc = subprocess.Popen(
            [sys.executable, '-B', *args], cwd=HELPER,
            env=dict(os.environ, DBUS_SESSION_BUS_ADDRESS=self.bus.get_bus_address(), **(env or {})),
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        self.addCleanup(self.finish)

    def finish(self):
        try:
            out, err = self.proc.communicate(timeout=3)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.communicate()
            self.fail('helper did not exit at EOF')
        self.assertEqual(self.proc.returncode, 0, err)
        self.assertEqual(out, '')

    def prop(self, connection, sender, path, name, key):
        return V('u', {'AvailableSourceTypes': 3, 'AvailableDeviceTypes': self.devices,
                       'AvailableCursorModes': 1, 'version': 2}[key])

    def method(self, connection, sender, path, name, method, args, invocation):
        values = args.unpack()
        self.methods.append((name, method, values))
        if name == SESSION and method == 'Close':
            self.closed.set()
        if name == KWIN and method == 'supportInformation':
            invocation.return_value(V('(s)', (self.kwin_info,)))
            return
        if self.stop_on_press and method == 'NotifyKeyboardKeysym' and values[-1] == 1:
            self.proc.terminate()
        if self.eof_on_press and method == 'NotifyKeyboardKeysym' and values[-1] == 1:
            self.proc.stdin.close()
        if self.fail_on == (method, values[2:]):
            invocation.return_dbus_error('org.freedesktop.DBus.Error.Failed', 'dispatch failed')
            return
        if method == 'Close' or method.startswith('Notify'):
            invocation.return_value(None)
            return
        if method == 'OpenPipeWireRemote':
            fds = Gio.UnixFDList.new()
            with open(os.devnull, 'rb') as f:
                index = fds.append(f.fileno())
            invocation.return_value_with_unix_fd_list(V('(h)', (index,)), fds)
            return
        options = values[-1]
        result = {}
        if method == 'CreateSession':
            self.session = ROOT + '/session/mock/' + options['session_handle_token']
            registration = connection.register_object(self.session, interface(SESSION), self.method, None, None)
            self.addCleanup(connection.unregister_object, registration)
            result['session_handle'] = V('s', self.session)
        if method == 'Start':
            result['streams'] = V('a(ua{sv})', self.streams)
            if name == RD:
                result['devices'] = V('u', self.granted)
        # Deliberately race the method return and use a server-chosen handle.
        handle = ROOT + '/request/mock/' + options['handle_token']
        if method == 'Start' and self.pending:
            registration = connection.register_object(handle, interface(REQUEST), self.method, None, None)
            self.addCleanup(connection.unregister_object, registration)
            invocation.return_value(V('(o)', (handle,)))
            self.waiting.set()
            return
        code = 1 if method == self.deny else 0
        connection.emit_signal(sender, handle, 'org.freedesktop.portal.Request', 'Response',
                               V('(ua{sv})', (code, result)))
        invocation.return_value(V('(o)', (handle,)))

    def call(self, operation, **kwargs):
        print(json.dumps(dict(operation=operation, **kwargs)), file=self.proc.stdin, flush=True)
        self.assertTrue(select.select([self.proc.stdout], [], [], 4)[0], 'no JSON response')
        line = self.proc.stdout.readline()
        if not line:
            self.fail(self.proc.stderr.read())
        return json.loads(line)

    def test_probe_only_reads_advertised_device_types(self):
        self.launch('portal.py')
        self.devices = 5  # keyboard + touchscreen, no pointer
        self.assertEqual(self.call('probe'), dict(ok=True, result=dict(
            screencast=True, remoteDesktop=True, keyboard=True, pointer=False)))
        self.assertEqual(self.call('status'), dict(ok=True, result=dict(active=False)))
        self.assertFalse(self.call('key', key='a')['ok'])
        self.assertEqual(self.methods, [])

    def test_missing_remote_desktop_preserves_screen_only_mode(self):
        self.unregister(RD)
        self.launch('-c', SYNTHETIC)
        self.assertEqual(self.call('probe'), dict(ok=True, result=dict(
            screencast=True, remoteDesktop=False, keyboard=False, pointer=False)))
        self.assertFalse(self.call('open', input=True)['ok'])
        self.assertEqual(self.methods, [])
        self.assertTrue(self.call('open', input=False)['ok'])
        self.assertTrue(self.call('status')['result']['active'])

    def test_multiple_streams_fail_before_opening_pipewire(self):
        self.streams.append((18, self.info))
        self.launch('-c', SYNTHETIC)
        self.assertFalse(self.call('open', input=False)['ok'])
        self.assertEqual([method for _, method, _ in self.methods],
                         ['CreateSession', 'SelectSources', 'Start', 'Close'])
        self.assertFalse(self.call('status')['result']['active'])

    def test_single_monitor_read_only_capture_and_revoke(self):
        self.launch('-c', SYNTHETIC)
        self.assertEqual(self.call('open', input=False), dict(ok=True, result=dict(
            width=160, height=120, pointer=False, keyboard=False)))
        self.assertEqual([(i, m) for i, m, _ in self.methods], [
            (SC, 'CreateSession'), (SC, 'SelectSources'), (SC, 'Start'), (SC, 'OpenPipeWireRemote')])
        options = self.methods[1][2][1]
        self.assertEqual((options['types'], options['multiple']), (1, False))
        self.assertFalse(self.call('pointer', kind='move', x=1, y=2)['ok'])
        self.assertFalse(self.call('type', text='x')['ok'])
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory, 'frame.png')
            capture = dict(path=str(path), maxBytes=1000000)
            self.assertFalse(self.call('capture', path=str(path), maxBytes=8)['ok'])
            self.assertFalse(path.exists())
            self.assertEqual(self.call('capture', **capture), dict(ok=True, result=dict(captured=True)))
            data = path.read_bytes()
            self.assertEqual(data[:8], b'\x89PNG\r\n\x1a\n')
            self.assertEqual(data[16:24], bytes.fromhex('00000140000000f0'))  # 320x240 pixels
            self.assertFalse(self.call('capture', **capture)['ok'])
            self.assertEqual(path.read_bytes(), data)
            self.connection.emit_signal(None, self.session, SESSION, 'Closed', V('(a{sv})', ({},)))
            self.connection.flush_sync(None)
            self.assertEqual(self.call('status'), dict(ok=True, result=dict(active=False)))
            self.assertFalse(self.call('capture', path=str(path) + '2', maxBytes=1000000)['ok'])

    def test_remote_pointer_uses_granted_devices_and_logical_bounds(self):
        self.launch('-c', SYNTHETIC)
        self.granted = 2
        self.assertEqual(self.call('open', input=True), dict(ok=True, result=dict(
            width=160, height=120, pointer=True, keyboard=False)))
        self.assertEqual([(i, m) for i, m, _ in self.methods], [
            (RD, 'CreateSession'), (RD, 'SelectDevices'), (SC, 'SelectSources'),
            (RD, 'Start'), (SC, 'OpenPipeWireRemote')])
        self.assertEqual(self.methods[1][2][1]['types'], 3)
        self.assertFalse(self.call('key', key='a')['ok'])
        self.assertFalse(self.call('pointer', kind='drag', x=0, y=0, toX=160, toY=0)['ok'])
        self.assertEqual(len(self.methods), 5)
        self.assertEqual(self.call('pointer', kind='click', x=15.5, y=12, button='right'),
                         dict(ok=True, result=dict(dispatched=True)))
        self.assertEqual(self.methods[-3:], [
            (RD, 'NotifyPointerMotionAbsolute', (self.session, {}, 17, 15.5, 12.0)),
            (RD, 'NotifyPointerButton', (self.session, {}, 273, 1)),
            (RD, 'NotifyPointerButton', (self.session, {}, 273, 0))])
        self.assertTrue(self.call('pointer', kind='scroll', x=1, y=2, axis='horizontal', amount=-2.5)['ok'])
        self.assertEqual(self.methods[-1], (RD, 'NotifyPointerAxisDiscrete', (self.session, {}, 1, -1)))
        self.assertTrue(self.call('pointer', kind='scroll', x=1, y=2, amount=300)['ok'])
        self.assertEqual(self.methods[-1], (RD, 'NotifyPointerAxisDiscrete', (self.session, {}, 0, 3)))
        self.assertTrue(self.call('pointer', kind='scroll', x=1, y=2, amount=0)['ok'])
        self.assertEqual(self.methods[-1], (RD, 'NotifyPointerMotionAbsolute', (self.session, {}, 17, 1.0, 2.0)))
        self.fail_on = ('NotifyPointerAxisDiscrete', (0, 3))
        self.assertFalse(self.call('pointer', kind='scroll', x=1, y=2, amount=300)['ok'])
        self.assertEqual(self.methods[-1], (RD, 'NotifyPointerAxisDiscrete', (self.session, {}, 0, 3)))
        self.fail_on = ('NotifyPointerMotionAbsolute', (17, 55, 66))
        self.assertFalse(self.call('pointer', kind='drag', x=1, y=2, toX=55, toY=66)['ok'])
        self.assertEqual(self.methods[-1], (RD, 'NotifyPointerButton', (self.session, {}, 272, 0)))
        self.assertEqual(self.call('close'), dict(ok=True, result=dict(closed=True)))
        self.assertEqual(self.methods[-1], (SESSION, 'Close', ()))

    def test_scroll_compensates_kwin_fake_input_scale(self):
        self.kwin_info = 'KWin version: 6.8.4\nQt version: 6.8.4\n'
        self.launch('-c', SYNTHETIC, env={'XDG_CURRENT_DESKTOP': 'KDE'})
        self.assertEqual(self.call('open', input=True), dict(ok=True, result=dict(
            width=160, height=120, pointer=True, keyboard=True)))
        self.assertTrue(self.call('pointer', kind='scroll', x=1, y=2, amount=100)['ok'])
        self.assertEqual(self.methods[-1], (RD, 'NotifyPointerAxisDiscrete', (self.session, {}, 0, 10)))
        self.assertTrue(self.call('pointer', kind='scroll', x=1, y=2, amount=-300)['ok'])
        self.assertEqual(self.methods[-1], (RD, 'NotifyPointerAxisDiscrete', (self.session, {}, 0, -30)))
        self.assertIn((KWIN, 'supportInformation', ()), self.methods)

    def test_scroll_uses_one_step_per_line_with_kwin_libei(self):
        self.kwin_info = 'KWin version: 6.9.0\n'
        self.launch('-c', SYNTHETIC, env={'XDG_CURRENT_DESKTOP': 'KDE'})
        self.assertEqual(self.call('open', input=True), dict(ok=True, result=dict(
            width=160, height=120, pointer=True, keyboard=True)))
        self.assertTrue(self.call('pointer', kind='scroll', x=1, y=2, amount=100)['ok'])
        self.assertEqual(self.methods[-1], (RD, 'NotifyPointerAxisDiscrete', (self.session, {}, 0, 1)))
        self.assertTrue(self.call('pointer', kind='scroll', x=1, y=2, amount=-300)['ok'])
        self.assertEqual(self.methods[-1], (RD, 'NotifyPointerAxisDiscrete', (self.session, {}, 0, -3)))

    def test_keyboard_without_logical_size_and_failed_chord_releases(self):
        del self.info['size']
        self.launch('-c', SYNTHETIC)
        self.assertTrue(self.call('probe')['result']['pointer'])
        self.assertEqual(self.call('open', input=True), dict(ok=True, result=dict(
            width=320, height=240, pointer=False, keyboard=True)))
        self.assertFalse(self.call('pointer', kind='move', x=1, y=1)['ok'])
        self.assertFalse(self.call('type', text='x\x00')['ok'])
        self.assertFalse(self.call('key', key='ImpossibleKey', modifiers=['ctrl'])['ok'])
        self.assertEqual(len(self.methods), 5)
        self.assertEqual(self.call('type', text='A中\n'), dict(ok=True, result=dict(dispatched=True)))
        self.assertEqual(self.methods[5:], [(RD, 'NotifyKeyboardKeysym', (self.session, {}, code, state))
                                            for code in (65, 0x1004e2d, 0xff0d) for state in (1, 0)])
        self.assertTrue(self.call('key', key='Return', modifiers=['alt'])['ok'])
        self.assertEqual([args[2:] for _, _, args in self.methods[-4:]],
                         [(0xffe9, 1), (0xff0d, 1), (0xff0d, 0), (0xffe9, 0)])
        self.fail_on = ('NotifyKeyboardKeysym', (97, 1))
        self.assertFalse(self.call('key', key='a', modifiers=['ctrl', 'shift'])['ok'])
        self.assertEqual([args[2:] for _, _, args in self.methods[-6:]],
                         [(0xffe3, 1), (0xffe1, 1), (97, 1), (97, 0), (0xffe1, 0), (0xffe3, 0)])

    def test_termination_closes_idle_session(self):
        self.launch('-c', SYNTHETIC)
        self.assertTrue(self.call('open', input=False)['ok'])
        self.proc.terminate()
        self.assertEqual(self.proc.wait(timeout=2), 0)
        self.assertEqual(self.methods[-1], (SESSION, 'Close', ()))

    def test_eof_closes_idle_session(self):
        self.launch('-c', SYNTHETIC)
        self.assertTrue(self.call('open', input=False)['ok'])
        self.proc.stdin.close()
        self.assertEqual(self.proc.wait(timeout=2), 0)
        self.assertEqual(self.methods[-1], (SESSION, 'Close', ()))

    def test_eof_cancels_outstanding_dialog(self):
        self.pending = True
        self.launch('-c', SYNTHETIC)
        print('{"operation":"open","input":false}', file=self.proc.stdin, flush=True)
        self.assertTrue(self.waiting.wait(2))
        self.proc.stdin.close()
        self.assertEqual(self.proc.wait(timeout=2), 0)
        self.assertFalse(json.loads(self.proc.stdout.readline())['ok'])
        self.assertEqual(self.methods[-2:], [(REQUEST, 'Close', ()), (SESSION, 'Close', ())])

    def test_termination_during_chord_releases_held_modifier(self):
        self.launch('-c', SYNTHETIC)
        self.assertTrue(self.call('open', input=True)['ok'])
        self.stop_on_press = True
        print('{"operation":"key","key":"a","modifiers":["ctrl"]}', file=self.proc.stdin, flush=True)
        self.assertEqual(self.proc.wait(timeout=2), 0)
        self.assertEqual(self.methods[-3:], [
            (RD, 'NotifyKeyboardKeysym', (self.session, {}, 0xffe3, 1)),
            (RD, 'NotifyKeyboardKeysym', (self.session, {}, 0xffe3, 0)),
            (SESSION, 'Close', ())])

    def test_eof_stops_typing_after_releasing_current_key(self):
        self.launch('-c', SYNTHETIC)
        self.assertTrue(self.call('open', input=True)['ok'])
        self.eof_on_press = True
        self.assertFalse(self.call('type', text='abc')['ok'])
        self.assertEqual(self.proc.wait(timeout=2), 0)
        self.assertEqual(self.methods[5:], [
            (RD, 'NotifyKeyboardKeysym', (self.session, {}, 97, 1)),
            (RD, 'NotifyKeyboardKeysym', (self.session, {}, 97, 0)),
            (SESSION, 'Close', ())])

    def test_denial_does_not_open_pipewire_or_permit_input(self):
        self.launch('portal.py')
        self.deny = 'Start'
        reply = self.call('open', input=True)
        self.assertFalse(reply['ok'])
        self.assertIn('denied', reply['error'])
        self.assertFalse(self.call('status')['result']['active'])
        self.assertFalse(self.call('key', key='a')['ok'])
        self.assertEqual([method for _, method, _ in self.methods],
                         ['CreateSession', 'SelectDevices', 'SelectSources', 'Start', 'Close'])

    def test_missing_gi_returns_json_and_can_close(self):
        self.launch('-S', 'portal.py')  # no site packages
        reply = self.call('probe')
        self.assertFalse(reply['ok'])
        self.assertIn('gi', reply['error'])
        self.assertEqual(self.call('status'), dict(ok=True, result=dict(active=False)))
        self.assertEqual(self.call('close'), dict(ok=True, result=dict(closed=True)))

    def test_new_frames_arrive_and_idle_stream_end_closes_session(self):
        finite = SYNTHETIC.replace('    return source',
                                   "    source.set_property('num-buffers', 24)\n    return source")
        self.launch('-c', finite)
        self.assertTrue(self.call('open', input=False)['ok'])
        with tempfile.TemporaryDirectory() as directory:
            def capture(name):
                path = Path(directory, name)
                self.assertTrue(self.call('capture', path=str(path), maxBytes=1000000)['ok'])
                return path.read_bytes()

            first = capture('first.png')
            time.sleep(0.1)  # several synthetic frames at 30 fps
            self.assertNotEqual(first, capture('next.png'), 'stale video frame')
        self.assertTrue(self.closed.wait(2), 'no Session.Close after stream ended')
        self.assertFalse(self.call('status')['result']['active'])


class ScrollStepTests(unittest.TestCase):
    def test_scroll_units_round_to_discrete_wheel_steps(self):
        spec = importlib.util.spec_from_file_location('portal_helper', HELPER / 'portal.py')
        helper = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(helper)
        expected = {0: 0, 1: 1, 49: 1, 50: 1, 100: 1, 149: 1, 150: 2, 250: 3, 300: 3,
                    -300: -3, 1000: 10, -1000: -10}
        legacy = {0: 0, 1: 10, 49: 10, 100: 10, 149: 10, 150: 20, 250: 30, -300: -30, 1000: 100}
        for amount, steps in expected.items():
            with self.subTest(amount=amount):
                self.assertEqual(helper.scroll_steps(amount), steps)
        for amount, steps in legacy.items():
            with self.subTest(amount=amount, legacy=True):
                self.assertEqual(helper.scroll_steps(amount, True), steps)

    def test_kwin_version_selects_legacy_scale(self):
        spec = importlib.util.spec_from_file_location('portal_helper', HELPER / 'portal.py')
        helper = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(helper)
        versions = {
            'KWin version: 6.8.4\nQt version: 6.8.4\n': (6, 8, 4),
            'KWin version: 6.8.4-git\n': (6, 8, 4),
            'KWin version: 6.9.0\n': (6, 9, 0),
            'KWin version: six.eight\n': None,
            'nothing here\n': None,
        }
        for info, version in versions.items():
            with self.subTest(info=info):
                self.assertEqual(helper.kwin_version(info), version)
        self.assertTrue(helper.kwin_legacy_portal((6, 8, 4)))
        self.assertFalse(helper.kwin_legacy_portal((6, 8, 80)))
        self.assertFalse(helper.kwin_legacy_portal((6, 9, 0)))
        self.assertFalse(helper.kwin_legacy_portal(None))
