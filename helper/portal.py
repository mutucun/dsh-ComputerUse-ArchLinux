"""Private, line-delimited portal client. Only open can request a desktop session."""
from contextlib import ExitStack, contextmanager
import ctypes
import json
import os
import re
import secrets
import select
import signal
import sys
import time

try:
    import gi
    from gi.repository import Gio, GLib
    V = GLib.Variant
    GI_ERROR = None
except ImportError as exc:
    GI_ERROR = str(exc)


DESKTOP = 'org.freedesktop.portal.Desktop'
ROOT = '/org/freedesktop/portal/desktop'
SC = 'org.freedesktop.portal.ScreenCast'
RD = 'org.freedesktop.portal.RemoteDesktop'
SESSION = 'org.freedesktop.portal.Session'
REQUEST = 'org.freedesktop.portal.Request'
KEYBOARD, POINTER = 1, 2
MODIFIERS = {'ctrl': 'Control_L', 'shift': 'Shift_L', 'alt': 'Alt_L',
             'logo': 'Super_L', 'altgr': 'ISO_Level3_Shift'}
SCROLL_UNITS_PER_LINE = 100
# xdg-desktop-portal-kde 6.8 and older translates each discrete step into one
# fake-input wheel-axis unit, where ten units make one wheel click. KWin 6.8.80+
# uses libei, where one discrete step is one wheel click.
# RustDesk PR #17295 applies the same KWin version check for its portal scroll.
KWIN_LEGACY_STEPS_PER_LINE = 10
KWIN_LIBEI_VERSION = (6, 8, 80)


def kwin_version(support_information):
    """Extract the KWin version from `org.kde.KWin.supportInformation`, if present."""
    for line in support_information.splitlines():
        key, separator, value = line.partition(':')
        if not separator or key.strip() != 'KWin version':
            continue
        parts = value.strip().split('.')
        if len(parts) < 2:
            return None
        try:
            major, minor = int(parts[0]), int(parts[1])
        except ValueError:
            return None
        match = re.match(r'\d+', parts[2]) if len(parts) > 2 else None
        return (major, minor, int(match.group()) if match else 0)
    return None


def kwin_legacy_portal(version):
    """Whether KWin's fake-input portal backend needs ten discrete steps per wheel line."""
    return version is not None and version < KWIN_LIBEI_VERSION


def scroll_steps(amount, legacy_kwin=False):
    """Translate scroll pixels (100 per wheel line) into signed discrete wheel steps."""
    if amount == 0:
        return 0
    lines = max(1, int(abs(amount) / SCROLL_UNITS_PER_LINE + 0.5))
    steps = lines * (KWIN_LEGACY_STEPS_PER_LINE if legacy_kwin else 1)
    return -steps if amount < 0 else steps


def pipewire_source(fd, node, serial):
    from gi.repository import Gst
    source = Gst.ElementFactory.make('pipewiresrc')
    source.set_property('fd', fd)
    # ScreenCast v6 serials survive node ID reuse. Older portals only send IDs.
    if serial and source.find_property('target-object'):
        source.set_property('target-object', str(serial))
    else:
        source.set_property('path', str(node))
    if source.find_property('on-disconnect'):
        source.set_property('on-disconnect', 2)  # report error instead of retaining a stale frame
    return source


def write_png(sample, path, limit):
    from gi.repository import Gst
    if not isinstance(path, str) or not os.path.isabs(path) or type(limit) is not int or limit <= 0:
        raise ValueError('Expected an absolute capture path and positive maxBytes')
    # Encode only the requested frame, not a full-rate stream of PNG files.
    encoder = Gst.parse_launch('appsrc name=input ! videoconvert ! pngenc compression-level=1 '
                               '! appsink name=output sync=false')
    try:
        encoder.set_state(Gst.State.PLAYING)
        if encoder.get_by_name('input').emit('push-sample', sample) != Gst.FlowReturn.OK:
            raise RuntimeError('Cannot submit frame to PNG encoder')
        png = encoder.get_by_name('output').emit('try-pull-sample', 3 * Gst.SECOND)
        if png is None:
            raise RuntimeError('PNG encoding failed')
        buffer = png.get_buffer()
        size = buffer.get_size()
        if size > limit:
            raise ValueError('PNG exceeds maxBytes')
        with open(path, 'xb', opener=lambda p, flags: os.open(p, flags, 0o600)) as output:
            output.write(buffer.extract_dup(0, size))
    finally:
        encoder.set_state(Gst.State.NULL)


class Portal:
    def __init__(self, source):
        self.disconnect = select.poll()
        self.disconnect.register(sys.stdin, select.POLLHUP | select.POLLRDHUP)
        self.source = source
        self.session = self.bus = None
        self.pipeline = self.fd = None
        self.stream_error = None
        self.revoked = False
        self.kwin_legacy = None

    def connect(self):
        if GI_ERROR:
            raise RuntimeError(f'Portal requires python-gobject (gi): {GI_ERROR}')
        self.bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        self.bus.set_exit_on_close(False)
        self.bus.signal_subscribe(DESKTOP, SESSION, 'Closed', None, None,
                                  Gio.DBusSignalFlags.NONE, self.closed)
        self.bus.signal_subscribe('org.freedesktop.DBus', 'org.freedesktop.DBus', 'NameOwnerChanged',
                                  '/org/freedesktop/DBus', DESKTOP, Gio.DBusSignalFlags.NONE,
                                  self.owner_changed)

    def closed(self, connection, sender, path, *args):
        if path == self.session:
            self.revoked = True
            # Make status reflect revocation before the next GLib dispatch cycle.
            self.session = None

    def owner_changed(self, connection, sender, path, interface, member, params):
        if params.unpack()[1]:
            self.revoked = True

    def check_disconnect(self, timeout_ms=0):
        # stdin can be a pipe or Node's Unix socket pair. A parent may go
        # away while the compositor is still displaying a permission dialog.
        if self.disconnect.poll(timeout_ms):
            raise InterruptedError('Portal request cancelled at EOF')

    def check(self):
        context = GLib.MainContext.default()
        while context.iteration(False):
            pass
        if self.revoked or self.bus.is_closed():
            raise RuntimeError('Portal session was closed')
        if self.pipeline:
            from gi.repository import Gst
            message = self.pipeline.get_bus().pop_filtered(Gst.MessageType.ERROR | Gst.MessageType.EOS)
            if message:
                self.stream_error = (message.parse_error()[0].message if message.type == Gst.MessageType.ERROR
                                     else 'Screen stream ended')
            # A failure seen during dispatch must also invalidate the next status.
            if self.stream_error:
                raise RuntimeError(self.stream_error)

    def active(self):
        if self.session:
            try:
                self.check()
            except RuntimeError:
                self.close()
        return self.session is not None

    def call(self, interface, method, params, reply='()', path=ROOT):
        return self.bus.call_sync(DESKTOP, path, interface, method, params,
                                  GLib.VariantType.new(reply), Gio.DBusCallFlags.NONE, 3000, None).unpack()

    def properties(self, interface):
        try:
            return self.call('org.freedesktop.DBus.Properties', 'GetAll',
                             V('(s)', (interface,)), '(a{sv})')[0]
        except GLib.Error as exc:
            if Gio.DBusError.get_remote_error(exc) in (
                    'org.freedesktop.DBus.Error.UnknownInterface', 'org.freedesktop.DBus.Error.InvalidArgs',
                    'org.freedesktop.DBus.Error.ServiceUnknown', 'org.freedesktop.DBus.Error.UnknownMethod'):
                return {}
            raise

    def probe(self):
        screen = self.properties(SC)
        remote = self.properties(RD)
        devices = remote.get('AvailableDeviceTypes', 0)
        return dict(screencast=bool(screen.get('AvailableSourceTypes', 0) & 1),
                    remoteDesktop='AvailableDeviceTypes' in remote,
                    pointer=bool(devices & POINTER), keyboard=bool(devices & KEYBOARD))

    def kwin_legacy_scale(self):
        """Whether KWin's fake-input portal needs ten discrete steps per wheel line."""
        if self.kwin_legacy is None:
            self.kwin_legacy = False
            if 'KDE' in os.environ.get('XDG_CURRENT_DESKTOP', '').split(':'):
                try:
                    reply = self.bus.call_sync('org.kde.KWin', '/KWin', 'org.kde.KWin', 'supportInformation',
                                               None, GLib.VariantType.new('(s)'), Gio.DBusCallFlags.NONE, 1000, None)
                    self.kwin_legacy = kwin_legacy_portal(kwin_version(reply.unpack()[0]))
                except GLib.Error:
                    self.kwin_legacy = False
        return self.kwin_legacy

    def request(self, interface, method, *args, **options):
        # Subscribe before sending. Queue signals until call_sync supplies the
        # actual path, which can differ from the token-based path on old portals.
        responses = {}

        def response(connection, sender, path, iface, member, params):
            responses[path] = params

        subscription = self.bus.signal_subscribe(DESKTOP, REQUEST, 'Response', None, None,
                                                 Gio.DBusSignalFlags.NONE, response)
        handle = None
        try:
            options['handle_token'] = V('s', 'dsh_' + secrets.token_hex(16))
            signature = ('', 'o', 'os')[len(args)]
            params = V('(' + signature + 'a{sv})', (*args, options))
            handle, = self.call(interface, method, params, '(o)')
            while handle not in responses:
                self.check()
                if handle not in responses:
                    self.check_disconnect(10)
            code, result = responses[handle].unpack()
            if code:
                raise PermissionError(f'{method} cancelled or denied by portal (response {code})')
            return result
        finally:
            self.bus.signal_unsubscribe(subscription)
            if handle and handle not in responses:
                self.dismiss(REQUEST, handle)

    def dismiss(self, interface, path):
        try:
            self.call(interface, 'Close', None, path=path)
        except GLib.Error:
            # Already revoked requests/sessions have no Close method anymore.
            # Disconnecting this private helper also ends all its sessions.
            self.bus.close_sync(None)

    def close(self):
        session, self.session = self.session, None
        if self.pipeline:
            from gi.repository import Gst
            self.pipeline.set_state(Gst.State.NULL)
            self.pipeline = self.sink = None
        if self.fd is not None:
            os.close(self.fd)
            self.fd = None
        if session and not self.revoked and not self.bus.is_closed():
            self.dismiss(SESSION, session)
        self.revoked = False
        self.stream_error = None

    def start_stream(self, info):
        from gi.repository import Gst
        reply, fds = self.bus.call_with_unix_fd_list_sync(
            DESKTOP, ROOT, SC, 'OpenPipeWireRemote', V('(oa{sv})', (self.session, {})),
            GLib.VariantType.new('(h)'), Gio.DBusCallFlags.NONE, 3000, None, None)
        index, = reply.unpack()
        if fds is None or not 0 <= index < fds.get_length():
            raise RuntimeError('Portal did not supply a PipeWire file descriptor')
        self.fd = fds.get(index)
        source = self.source(self.fd, self.node, info.get('pipewire-serial'))
        self.pipeline = Gst.Pipeline.new(None)
        sink = Gst.ElementFactory.make('appsink')
        sink.set_property('max-buffers', 1)
        sink.set_property('drop', True)
        sink.set_property('sync', False)
        # We inspect last-sample and intentionally never drain the appsink queue.
        sink.set_property('wait-on-eos', False)
        sink.set_property('caps', Gst.Caps.from_string('video/x-raw'))
        self.pipeline.add(source)
        self.pipeline.add(sink)
        if not source.link(sink) or self.pipeline.set_state(Gst.State.PLAYING) == Gst.StateChangeReturn.FAILURE:
            raise RuntimeError('Cannot start PipeWire video stream')
        self.sink = sink
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            self.check()
            # last-sample also works for an idle desktop that emits no new damage.
            sample = sink.get_property('last-sample')
            if sample:
                caps = sample.get_caps().get_structure(0)
                return caps.get_value('width'), caps.get_value('height')
            self.check_disconnect(10)
        raise TimeoutError('No frames received from PipeWire')

    def open(self, enable_input):
        if type(enable_input) is not bool or self.session:
            raise ValueError('Expected boolean input and no existing portal session')
        gi.require_version('Gst', '1.0')
        from gi.repository import Gst
        Gst.init(None)
        for element in ('pipewiresrc', 'appsink', 'appsrc', 'videoconvert', 'pngenc'):
            if Gst.ElementFactory.find(element) is None:
                raise RuntimeError(f'Missing GStreamer element: {element}')
        try:
            if not self.properties(SC).get('AvailableSourceTypes', 0) & 1:
                raise RuntimeError('Portal does not support monitor sharing')
            interface = RD if enable_input else SC
            devices = 0
            if enable_input:
                devices = self.properties(RD).get('AvailableDeviceTypes', 0) & (KEYBOARD | POINTER)
                if not devices:
                    raise RuntimeError('Portal does not provide pointer or keyboard access')
            created = self.request(interface, 'CreateSession',
                                   session_handle_token=V('s', 'dsh_' + secrets.token_hex(16)))
            self.session = created['session_handle']
            if devices:
                self.request(RD, 'SelectDevices', self.session, types=V('u', devices))
            self.request(SC, 'SelectSources', self.session, types=V('u', 1), multiple=V('b', False))
            result = self.request(interface, 'Start', self.session, '')
            streams = result.get('streams', [])
            if len(streams) != 1 or streams[0][1].get('source_type', 1) != 1:
                raise RuntimeError('Portal must grant one monitor')
            self.node, info = streams[0]
            pixels = self.start_stream(info)
            size = info.get('size')
            if not (isinstance(size, tuple) and len(size) == 2 and
                    all(type(v) is int and v > 0 for v in size)):
                # Pixels are valid for capture but unsafe as logical pointer coordinates.
                size = None
            self.width, self.height = size or pixels
            granted = result.get('devices', 0) & devices
            self.pointer = bool(size and granted & POINTER)
            self.keyboard = bool(granted & KEYBOARD)
            return dict(width=self.width, height=self.height, pointer=self.pointer, keyboard=self.keyboard)
        except BaseException:
            self.close()
            raise

    @contextmanager
    def pressed(self, method, code):
        self.check_disconnect()
        self.check()
        try:
            self.call(RD, method, V('(oa{sv}uu)', (self.session, {}, code, 1)))
            yield
        finally:
            # A cancelled call may already have reached the compositor.
            self.call(RD, method, V('(oa{sv}uu)', (self.session, {}, code, 0)))

    def send_pointer(self, request):
        if not self.pointer:
            raise PermissionError('Pointer not granted or logical monitor size unavailable')

        def position(x, y):
            if not (type(x) in (float, int) and type(y) in (float, int) and
                    0 <= x < self.width and 0 <= y < self.height):
                raise ValueError('Pointer is outside the shared monitor')
            return V('(oa{sv}udd)', (self.session, {}, self.node, x, y))

        kind = request['kind']
        start = position(request['x'], request['y'])
        if kind in ('click', 'drag'):
            button = {'left': 272, 'right': 273, 'middle': 274}[request.get('button', 'left')]
            if kind == 'drag':
                end = position(request['toX'], request['toY'])
        elif kind == 'scroll':
            amount = request['amount']
            axis = request.get('axis', 'vertical')
            if (type(amount) not in (int, float) or not -1000 <= amount <= 1000 or
                    axis not in ('horizontal', 'vertical')):
                raise ValueError('Invalid scroll axis or amount')
            steps = scroll_steps(amount, self.kwin_legacy_scale())
        elif kind != 'move':
            raise ValueError('Unknown pointer action')

        self.check_disconnect()
        self.call(RD, 'NotifyPointerMotionAbsolute', start)
        if kind in ('click', 'drag'):
            with self.pressed('NotifyPointerButton', button):
                if kind == 'drag':
                    self.check_disconnect()
                    self.check()
                    self.call(RD, 'NotifyPointerMotionAbsolute', end)
        elif kind == 'scroll':
            self.check_disconnect()
            self.check()
            if steps:
                # Wheel scrolling uses discrete steps. A single smooth NotifyPointerAxis
                # event is meant for touchpad motion and did not scroll on GNOME 50/Mutter.
                self.call(RD, 'NotifyPointerAxisDiscrete',
                          V('(oa{sv}ui)', (self.session, {}, 1 if axis == 'horizontal' else 0, steps)))

    def send_keyboard(self, request):
        if not self.keyboard:
            raise PermissionError('Keyboard not granted by portal')
        xkb = ctypes.CDLL('libxkbcommon.so.0')
        xkb.xkb_keysym_from_name.argtypes = (ctypes.c_char_p, ctypes.c_int)
        xkb.xkb_utf32_to_keysym.argtypes = (ctypes.c_uint32,)

        def named(key):
            if not isinstance(key, str) or not re.fullmatch(r'[A-Za-z0-9_]{1,64}', key):
                raise ValueError('Invalid key name')
            key = {'enter': 'Return', 'esc': 'Escape'}.get(key.lower(), key).encode('ascii')
            return xkb.xkb_keysym_from_name(key, 0) or xkb.xkb_keysym_from_name(key, 1)

        modifiers = []
        if request['operation'] == 'key':
            names = request.get('modifiers', [])
            if not isinstance(names, list) or len(names) > len(MODIFIERS):
                raise ValueError('Invalid modifiers')
            modifiers = [named(MODIFIERS[name]) for name in dict.fromkeys(names)]
            symbols = [named(request['key'])]
        else:
            text = request['text']
            if not isinstance(text, str) or not text or '\0' in text:
                raise ValueError('Expected nonempty text without NUL')
            text = text.replace('\r\n', '\r').replace('\n', '\r')
            symbols = [xkb.xkb_utf32_to_keysym(ord(char)) for char in text]
        if not all(modifiers) or not all(symbols):
            raise ValueError('Unknown XKB key or invalid Unicode character')
        with ExitStack() as stack:
            for symbol in modifiers:
                stack.enter_context(self.pressed('NotifyKeyboardKeysym', symbol))
            for symbol in symbols:
                with self.pressed('NotifyKeyboardKeysym', symbol):
                    pass

    def handle(self, request):
        operation = request['operation']
        if operation in ('probe', 'open') and self.bus is None:
            self.connect()
        if operation == 'probe':
            return self.probe()
        if operation == 'open':
            return self.open(request['input'])
        if operation == 'close':
            self.close()
            return dict(closed=True)
        if operation == 'status':
            return dict(active=self.active())
        if not self.active():
            raise RuntimeError('No active portal session')
        if operation == 'capture':
            write_png(self.sink.get_property('last-sample'), request['path'], request['maxBytes'])
            self.check()
            return dict(captured=True)
        if operation in ('pointer', 'key', 'type'):
            if operation == 'pointer':
                self.send_pointer(request)
            else:
                self.send_keyboard(request)
            self.check()
            return dict(dispatched=True)
        raise ValueError('Unknown operation')


def lines(portal):
    # Let the main context process Session.Closed and stream failures even if
    # the host sends no further requests. read1 preserves batched JSON lines.
    pending = bytearray()
    while True:
        if portal.session and not select.select([sys.stdin], [], [], 0.2)[0]:
            portal.active()
            continue
        chunk = sys.stdin.buffer.read1(65536)
        if not chunk:
            if pending:
                yield pending
            return
        pending.extend(chunk)
        if b'\n' in chunk:
            *complete, pending = pending.split(b'\n')
            yield from complete


def serve(source=pipewire_source):
    # SystemExit unwinds held keys, outstanding requests and the session, even
    # when blocked on stdin. Do not process a second command after termination.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    portal = Portal(source)
    try:
        for line in lines(portal):
            try:
                request = json.loads(line)
                response = dict(ok=True, result=portal.handle(request))
            except Exception as exc:
                response = dict(ok=False, error=str(exc) or type(exc).__name__)
            print(json.dumps(response), flush=True)
            if response.get('result', {}).get('closed'):
                break
    finally:
        portal.close()


if __name__ == '__main__':
    serve()
