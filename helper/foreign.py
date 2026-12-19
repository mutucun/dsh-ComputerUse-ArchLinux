"""Output and toplevel discovery for the one-request Wayland helper."""
from contextlib import contextmanager
import hashlib
import json
import os
import socket
import time
from types import SimpleNamespace

_TRANSFORMS = ("Normal", "90", "180", "270", "Flipped", "Flipped90", "Flipped180", "Flipped270")


class Output:
    """Prefer xdg-output layout over wl_output's integer buffer scale."""

    def __init__(self):
        self.label = self.position = self.pixels = None
        self.origin = self.size = None
        self.factor = 1
        self.rotation = 0

    def geometry(self, x, y, transform, **_):
        self.position = x, y
        self.rotation = transform

    def mode(self, flags, width, height, **_):
        if flags & 1:  # WL_OUTPUT_MODE_CURRENT
            self.pixels = width, height

    def scale(self, factor):
        self.factor = factor

    def name(self, name):
        self.label = name

    def logical_position(self, x, y):
        self.origin = x, y

    def logical_size(self, width, height):
        self.size = width, height

    def logical(self):
        if not (self.origin or self.position) or not (self.size or self.pixels):
            return None
        if self.factor <= 0 or not 0 <= self.rotation < len(_TRANSFORMS):
            raise RuntimeError("Invalid Wayland output scale or transform")
        if min(self.size or self.pixels) <= 0 or (self.pixels and min(self.pixels) <= 0):
            return None
        x, y = self.origin or self.position
        scale = self.factor
        if self.size:
            width, height = self.size
            if self.pixels:
                # The longer axis is less affected by logical pixel rounding.
                scale = max(self.pixels) / max(self.size)
        else:
            w, h = self.pixels[::-1] if self.rotation % 2 else self.pixels
            width, height = w / scale, h / scale
        return dict(x=x, y=y, width=width, height=height, scale=scale, transform=_TRANSFORMS[self.rotation])


class Toplevel:
    """Collect one server-created handle. Only publish complete event batches."""

    def __init__(self, handle):
        self.handle = handle
        self.caption = self.app = self.uid = None
        self.active = False
        self.outputs = set()
        self.committed = None

    def title(self, title):
        self.caption = title

    def app_id(self, app_id):
        self.app = app_id

    def identifier(self, identifier):
        self.uid = identifier

    def output_enter(self, output):
        self.outputs.add(output)

    def output_leave(self, output):
        self.outputs.discard(output)

    def state(self, state):
        self.active = 2 in state  # ZWLR_FOREIGN_TOPLEVEL_HANDLE_V1_STATE_ACTIVATED

    def done(self):
        self.committed = self.caption, self.app, self.active, self.outputs.copy()

    def closed(self):
        self.committed = None

    def row(self, session):
        title, app_id, focused, refs = self.committed
        if session.protocol == "ext":
            if not self.uid:
                raise RuntimeError("Missing ext-foreign-toplevel identifier")
            return dict(key=self.uid, title=title, appId=app_id, focused=False, output=None)
        outputs = session.outputs
        names = sorted(outputs[ref].label for ref in refs if ref in outputs and outputs[ref].label)
        output = names[0] if len(refs) == len(names) == 1 else None
        # wlr object IDs last only for this connection. Focus may change independently.
        identity = json.dumps([app_id, title, names, len(refs)]).encode()
        key = "wlr:" + hashlib.sha256(identity).hexdigest()
        return dict(key=key, title=title, appId=app_id, focused=focused, output=output)


@contextmanager
def _connected(session):
    if session is not None:
        yield session
        return

    import wayland
    from wayland.proxy import Proxy
    from wayland.state import WaylandState

    # python-wayland 1.0.0 raises NotImplementedError for typed new_id events.
    # Keep a private object table and dispatch each event before decoding the
    # next one, so a server-created handle exists before its first title, etc.
    class Connection(WaylandState):
        _instance = None
        server_id = None

        def _get_socket_path(self):
            path = os.environ["WAYLAND_DISPLAY"]
            return path if os.path.isabs(path) else os.path.join(os.environ["XDG_RUNTIME_DIR"], path)

        def _start_event_monitor(self):
            # The binding's socket reader still runs. sync() drains its queue.
            pass

        def _get_next_object_id(self, prototype):
            if self.server_id is not None:
                return self.server_id
            return super()._get_next_object_id(prototype)

        def new_object(self, prototype, **_):
            name = prototype.__name__
            spec = self._proxy._get_class_details(name)
            return prototype(pyw_name=name, pyw_scope=vars(wayland), pyw_state=self,
                             pyw_requests=spec["requests"], pyw_events=spec["events"])

    connection = Connection(Proxy())
    connection.connect()
    # 1.0.0 disconnect() joins its reader before closing the socket. Wake the
    # blocking recv first, including when a request fails or is interrupted.
    with connection._socket._socket as stream:
        try:
            yield _discover(connection, wayland)
        finally:
            stream.shutdown(socket.SHUT_RDWR)
            connection.disconnect()


def _discover(connection, wayland):
    display = connection.new_object(wayland.wl_display)

    def sync():
        done = []
        callback = display.sync()
        callback.events.done += lambda callback_data: done.append(True)
        while not done:
            if connection.get_next_message():
                display.dispatch_pending()
            elif not connection._socket.is_alive():
                raise RuntimeError("Wayland connection closed before sync")
            else:
                time.sleep(0.001)

    registry = display.get_registry()
    advertised = {}
    registry.events.global_ += lambda name, interface, version: advertised.update({name: (interface, version)})
    registry.events.global_remove += lambda name: advertised.pop(name, None)
    sync()

    def bind(interface, version):
        return [registry.bind(name, interface, min(version, supported))
                for name, (kind, supported) in advertised.items() if kind == interface]

    outputs, windows = {}, []
    xdg = bind("zxdg_output_manager_v1", 3)
    for obj in bind("wl_output", 4):
        output = outputs[obj.object_id] = Output()
        obj.events.geometry += output.geometry
        obj.events.name += output.name
        obj.events.mode += output.mode
        obj.events.scale += output.scale
        if xdg:
            logical = xdg[0].get_xdg_output(obj)
            logical.events.name += output.name
            logical.events.logical_position += output.logical_position
            logical.events.logical_size += output.logical_size

    def opened(toplevel):
        connection.server_id = toplevel
        try:
            handle = connection.new_object(handle_type)
        finally:
            connection.server_id = None
        item = Toplevel(handle)
        windows.append(item)
        handle.events.title += item.title
        handle.events.app_id += item.app_id
        handle.events.done += item.done
        handle.events.closed += item.closed
        if protocol == "wlr":
            handle.events.output_enter += item.output_enter
            handle.events.output_leave += item.output_leave
            handle.events.state += item.state
        else:
            handle.events.identifier += item.identifier

    seats = bind("wl_seat", 1)
    protocol = "none"
    managers = bind("zwlr_foreign_toplevel_manager_v1", 3) or bind("ext_foreign_toplevel_list_v1", 1)
    if managers:
        manager, = managers
        event = manager.events.toplevel
        handle_type = getattr(wayland, event.event_args[0]["interface"])
        protocol = "wlr" if handle_type is wayland.zwlr_foreign_toplevel_handle_v1 else "ext"
        # new_id and uint have the same wire type. Only alter this event instance.
        event.event_args = [{"name": "toplevel", "type": "uint"}]
        event += opened
    sync()
    return SimpleNamespace(protocol=protocol, outputs=outputs, windows=windows, seats=seats, sync=sync)


def inventory(*, session=None):
    with _connected(session) as current:
        outputs = {o.label: {"logical": geometry} for o in current.outputs.values()
                   if o.label and (geometry := o.logical())}
        windows = [w.row(current) for w in current.windows if w.committed]
        return {"protocol": current.protocol, "outputs": outputs, "windows": windows}


def focus(key, *, session=None):
    with _connected(session) as current:
        if current.protocol != "wlr":
            raise RuntimeError("Wayland focus requires wlr-foreign-toplevel-management")
        matches = [w for w in current.windows if w.committed and w.row(current)["key"] == key]
        if len(matches) != 1:
            raise RuntimeError("Window is absent or ambiguous; observe again")
        target = matches[0]
        title, app_id, _, _ = target.committed
        if not (title or app_id):
            raise RuntimeError("Missing window identity; observe again")
        if len(current.seats) != 1:
            raise RuntimeError("Wayland focus requires exactly one seat")
        target.handle.activate(current.seats[0])
        current.sync()
        return {"dispatched": True}
