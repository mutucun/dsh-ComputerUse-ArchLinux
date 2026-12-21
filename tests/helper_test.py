"""Deterministic helper tests without a desktop, D-Bus or installed GI bindings."""
import importlib.util
import io
import json
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("desktop", Path(__file__).parents[1] / "helper/desktop.py")
desktop = importlib.util.module_from_spec(spec)
spec.loader.exec_module(desktop)


class Node:
    def __init__(self, name, children=(), actions=(), pid=42):
        self.name, self.children, self.actions, self.pid = name, children, actions, pid
        self.activated = []

    def get_name(self): return self.name
    def get_role_name(self): return "fixture"
    def get_child_count(self): return len(self.children)
    def get_child_at_index(self, index): return self.children[index]
    def get_process_id(self): return self.pid
    def get_action_iface(self): return self
    def get_n_actions(self): return len(self.actions)
    def get_action_name(self, index): return self.actions[index]
    def do_action(self, index):
        self.activated.append(index)
        return True


class HelperTests(unittest.TestCase):
    def test_accessibility_inventory_keeps_only_unique_pid_title_pairs(self):
        desktop_node = Node('Desktop', children=[Node('App', children=[Node('Repeated'), Node('Unique'), Node('Repeated')]),
                                                Node('Other', children=[Node('Unique')], pid=8)])
        atspi = types.SimpleNamespace(get_desktop=lambda _index: desktop_node, set_timeout=lambda *_args: None)
        modules = {'gi': types.SimpleNamespace(require_version=lambda *_args: None), 'gi.repository': types.SimpleNamespace(Atspi=atspi)}
        with patch.dict(sys.modules, modules):
            result = desktop.accessibility(dict(operation='list_accessible', maxNodes=20, timeoutMs=1000, maxTextLength=100))
            self.assertEqual(result['targets'], [{'pid': 42, 'title': 'Unique'}, {'pid': 8, 'title': 'Unique'}])

    def test_window_action_uses_niri_socket_and_checks_acknowledgement(self):
        action = {"FocusWindow": {"id": 7}}
        with patch.dict(desktop.os.environ, {"NIRI_SOCKET": "/tmp/niri-fixture.sock"}), patch.object(desktop.socket, "socket") as socket:
            client = socket.return_value.__enter__.return_value
            for reply in (b'{"Err":"missing window"}\n', b'{"Ok":"Handled"}', b'{"Ok":"Handled"}\n'):
                with self.subTest(reply=reply):
                    client.makefile.return_value = io.BytesIO(reply)
                    if reply == b'{"Ok":"Handled"}\n':
                        self.assertEqual(desktop.window_action(action), {"dispatched": True})
                    else:
                        with self.assertRaises(RuntimeError):
                            desktop.window_action(action)
            client.connect.assert_called_with("/tmp/niri-fixture.sock")
            message = client.sendall.call_args.args[0]
            self.assertTrue(message.endswith(b"\n"))
            self.assertEqual(json.loads(message), {"Action": action})
            socket.reset_mock()
            with self.assertRaises(ValueError):
                desktop.window_action({"Quit": {}})
            socket.assert_not_called()

    def test_termination_uses_exception_unwinding(self):
        with self.assertRaisesRegex(InterruptedError, "cancelled"):
            desktop.cancel(None, None)

    def test_inverse_coordinates_for_all_eight_output_transforms(self):
        expected = {
            "Normal": (0.2, 0.3), "90": (0.3, 0.8), "180": (0.8, 0.7),
            "270": (0.7, 0.2), "Flipped": (0.8, 0.3), "Flipped90": (0.3, 0.2),
            "Flipped180": (0.2, 0.7), "Flipped270": (0.7, 0.8),
        }
        for transform, point in expected.items():
            with self.subTest(transform=transform):
                self.assertEqual(desktop.untransform(0.2, 0.3, transform), point)
        with self.assertRaises(KeyError): desktop.untransform(0, 0, "unknown")

    def test_releases_button_and_destroys_device_after_failed_drag(self):
        events = []
        class Device:
            def motion_absolute(self, *_args): pass
            def frame(self): pass
            def button(self, _stamp, code, state): events.append((code, state))
            def destroy(self): events.append("destroy")
        objects = {"zwlr_virtual_pointer_manager_v1": (types.SimpleNamespace(create_virtual_pointer_with_output=lambda *_args: Device()), 2), "wl_seat": (object(), 1)}
        with patch.object(desktop, "wayland_session", return_value=(objects, {"output": object()}, lambda: None)):
            with self.assertRaisesRegex(ValueError, "outside"):
                desktop.pointer(dict(output="output", width=100, height=100, transform="Normal", kind="drag", x=10, y=20, toX=500, toY=20))
        self.assertEqual(events, [(272, 1), (272, 0), "destroy"])

    def test_bounded_pid_scoped_tree_and_stale_node_rejection(self):
        button = Node("Click", actions=["click"])
        window = Node("Target", children=[button, Node("More")])
        tree = Node("Desktop", children=[Node("Wrong app", children=[Node("Target")], pid=99), Node("App", children=[window])])
        atspi = types.SimpleNamespace(get_desktop=lambda _index: tree, set_timeout=lambda *_args: None)
        modules = {"gi": types.SimpleNamespace(require_version=lambda *_args: None), "gi.repository": types.SimpleNamespace(Atspi=atspi)}
        request = dict(pid=42, title="Target", timeoutMs=1000, maxTextLength=100, maxNodes=2, maxDepth=12, operation="tree")
        with patch.dict(sys.modules, modules):
            result = desktop.accessibility(request)
            self.assertEqual([node["name"] for node in result["nodes"]], ["Target", "Click"])
            self.assertTrue(result["truncated"])
            node = result["nodes"][1]
            action = dict(request, operation="act", node=node, action="click")
            self.assertEqual(desktop.accessibility(action), {"dispatched": True})
            button.name = "Changed"
            with self.assertRaisesRegex(RuntimeError, "node changed"): desktop.accessibility(action)
            self.assertEqual(button.activated, [0])
            with self.assertRaisesRegex(RuntimeError, "absent or ambiguous"):
                desktop.accessibility(dict(request, pid=100))

    def test_set_value_prefers_editable_text_then_numeric_value(self):
        class Editable(Node):
            def __init__(self):
                super().__init__("Editor")
                self.text = ""

            def get_editable_text_iface(self): return self
            def set_text_contents(self, text): self.text = text; return True
            def get_value_iface(self): return None

        class Numeric(Node):
            def __init__(self):
                super().__init__("Slider")
                self.value = None

            def get_editable_text_iface(self): return None
            def get_value_iface(self): return self
            def set_current_value(self, value): self.value = value; return True

        editable, numeric = Editable(), Numeric()
        window = Node("Target", children=[editable, numeric])
        tree = Node("Desktop", children=[Node("App", children=[window])])
        atspi = types.SimpleNamespace(get_desktop=lambda _index: tree, set_timeout=lambda *_args: None)
        modules = {"gi": types.SimpleNamespace(require_version=lambda *_args: None), "gi.repository": types.SimpleNamespace(Atspi=atspi)}
        request = dict(pid=42, title="Target", timeoutMs=1000, maxTextLength=100, maxNodes=20, maxDepth=12, operation="tree")
        with patch.dict(sys.modules, modules):
            nodes = desktop.accessibility(request)["nodes"]
            self.assertEqual(desktop.accessibility(dict(request, operation="set_value", node=nodes[1], value="hello")), {"dispatched": True})
            self.assertEqual(editable.text, "hello")
            self.assertEqual(desktop.accessibility(dict(request, operation="set_value", node=nodes[2], value=4.5)), {"dispatched": True})
            self.assertEqual(numeric.value, 4.5)

    def test_select_text_locates_exact_range_and_supports_caret(self):
        class TextNode(Node):
            def __init__(self):
                super().__init__("Text")
                self.text = "before hello after hello"
                self.selection = None
                self.caret = None

            def get_text_iface(self): return self
            def get_character_count(self): return len(self.text)
            def get_text(self, start, end): return self.text[start:end]
            def set_selection(self, index, start, end): self.selection = (start, end); return True
            def get_selection(self, index): return self.selection
            def set_caret_offset(self, offset): self.caret = offset; return True

        text = TextNode()
        window = Node("Target", children=[text])
        tree = Node("Desktop", children=[Node("App", children=[window])])
        text_api = types.SimpleNamespace(
            get_text=lambda node, start, end: node.get_text(start, end),
            set_selection=lambda node, index, start, end: node.set_selection(index, start, end),
            get_selection=lambda node, index: node.get_selection(index),
            set_caret_offset=lambda node, offset: node.set_caret_offset(offset),
        )
        atspi = types.SimpleNamespace(get_desktop=lambda _index: tree, set_timeout=lambda *_args: None, Text=text_api)
        modules = {"gi": types.SimpleNamespace(require_version=lambda *_args: None), "gi.repository": types.SimpleNamespace(Atspi=atspi)}
        request = dict(pid=42, title="Target", timeoutMs=1000, maxTextLength=100, maxNodes=20, maxDepth=12, operation="tree")
        with patch.dict(sys.modules, modules):
            node = desktop.accessibility(request)["nodes"][1]
            with self.assertRaisesRegex(RuntimeError, "ambiguous"): desktop.accessibility(dict(request, operation="select_text", node=node, text="hello"))
            self.assertEqual(desktop.accessibility(dict(request, operation="select_text", node=node, text="hello", suffix=" after")), {"dispatched": True})
            self.assertEqual(text.selection, (7, 12))
            self.assertEqual(desktop.accessibility(dict(request, operation="select_text", node=node, text="hello", suffix=" after", selectionType="cursor_after")), {"dispatched": True})
            self.assertEqual(text.caret, 12)

    def test_key_event_and_toggle_mouse_use_atspi_synthesis(self):
        events = []
        class KeySynthType:
            PRESS = 0
            RELEASE = 1
        atspi = types.SimpleNamespace(KeySynthType=KeySynthType,
            generate_keyboard_event=lambda k, s, m: events.append(("key", k, m)) or True,
            generate_mouse_event=lambda x, y, n: events.append(("mouse", x, y, n)) or True)
        fake_xkb = types.SimpleNamespace(xkb_keysym_from_name=lambda name, flags: 0xff0d if name == b"Return" else 0)
        modules = {"gi": types.SimpleNamespace(require_version=lambda *_args: None), "gi.repository": types.SimpleNamespace(Atspi=atspi)}
        with patch.dict(sys.modules, modules), patch("ctypes.CDLL", return_value=fake_xkb):
            self.assertEqual(desktop.key_event({"key": "Return", "direction": "down"}), {"dispatched": True})
            self.assertEqual(desktop.toggle_mouse({"button": "left", "direction": "down", "x": 12, "y": 34}), {"dispatched": True})
        self.assertEqual(events, [("key", 0xff0d, 0), ("mouse", 12, 34, "b1p")])


if __name__ == "__main__":
    unittest.main()
