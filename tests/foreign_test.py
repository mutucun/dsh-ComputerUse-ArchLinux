"""Pure event tests by default. Pass --headless-sway for isolated protocol checks."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

with patch.object(sys, "path", [str(Path(__file__).parents[1] / "helper"), *sys.path]):
    import foreign


def session(protocol="none", windows=()):
    output = foreign.Output()
    output.geometry(x=-900, y=100, transform=5)
    output.mode(flags=1, width=2400, height=1800, refresh=60000)
    output.mode(flags=2, width=1920, height=1080, refresh=60000)
    output.scale(factor=2)
    output.name(name="DP-1")
    return SimpleNamespace(protocol=protocol, outputs={9: output}, windows=windows,
                           seats=[object()], sync=Mock())


def window(title="文档", app="org.test.Editor"):
    item = foreign.Toplevel(Mock())
    item.title(title=title)
    item.app_id(app_id=app)
    item.output_enter(output=9)
    item.state(state=[0, 2])
    item.done()
    return item


class ForeignTests(unittest.TestCase):
    def test_focus_rejects_unknown_identity_or_ambiguous_seat(self):
        for seats, item in (([], window()), ([object(), object()], window()),
                            ([object()], window(title=None, app=None))):
            current = session("wlr", [item])
            current.seats = seats
            key = foreign.inventory(session=current)["windows"][0]["key"]
            with self.assertRaisesRegex(RuntimeError, "seat|identity"):
                foreign.focus(key, session=current)
            item.handle.activate.assert_not_called()

    def test_unnamed_and_incomplete_outputs_are_not_capture_targets(self):
        current = session()
        current.outputs[9].name(name="")
        current.outputs[10] = foreign.Output()
        current.outputs[10].name(name="Incomplete")
        self.assertEqual(foreign.inventory(session=current)["outputs"], {})

    def test_ext_preserves_real_identifier_and_only_wlr_can_activate(self):
        item = foreign.Toplevel(Mock())
        item.identifier(identifier="id-17")
        item.title(title="Notes")
        item.app_id(app_id="org.test.Notes")
        item.done()
        ext = session("ext", [item])
        self.assertEqual(foreign.inventory(session=ext)["windows"], [dict(
            key="id-17", title="Notes", appId="org.test.Notes", focused=False, output=None)])
        for current in (ext, session()):
            with self.assertRaisesRegex(RuntimeError, "requires wlr"):
                foreign.focus("id-17", session=current)
        item.handle.activate.assert_not_called()

    def test_focus_rechecks_identity_independent_of_order_and_focus_state(self):
        key = foreign.inventory(session=session("wlr", [window()]))["windows"][0]["key"]
        other, target = window("Other"), window()
        target.state(state=[])
        target.done()
        current = session("wlr", [other, target])
        self.assertEqual(foreign.focus(key, session=current), {"dispatched": True})
        target.handle.activate.assert_called_once_with(current.seats[0])
        current.sync.assert_called_once_with()
        other.handle.activate.assert_not_called()
        for windows in ([window(), window()], [window("New")], [window(app="other")], []):
            with self.assertRaisesRegex(RuntimeError, "absent or ambiguous"):
                foreign.focus(key, session=session("wlr", windows))
            for item in windows:
                item.handle.activate.assert_not_called()

    def test_wlr_window_state_tracks_outputs_and_closed_windows(self):
        first, second = window(), window("Closed")
        current = session("wlr", [first, second])
        second.closed()
        row, = foreign.inventory(session=current)["windows"]
        self.assertTrue(row["key"])
        self.assertEqual(row, dict(key=row["key"], title="文档", appId="org.test.Editor",
                                   focused=True, output="DP-1"))
        first.state(state=[0, 1, 3])
        first.output_enter(output=10)
        first.done()
        changed, = foreign.inventory(session=current)["windows"]
        self.assertFalse(changed["focused"])
        self.assertIsNone(changed["output"])
        first.output_leave(output=10)
        first.done()
        self.assertEqual(foreign.inventory(session=current)["windows"][0]["key"], row["key"])

    def test_xdg_logical_geometry_overrides_rounded_scale_and_core_position(self):
        current = session()
        output = current.outputs[9]
        output.logical_position(x=-1200, y=-30)
        output.logical_size(width=1200, height=1600)
        output.geometry(x=0, y=0, transform=5)
        self.assertEqual(foreign.inventory(session=current)["outputs"]["DP-1"]["logical"],
                         dict(x=-1200, y=-30, width=1200, height=1600, scale=1.5, transform="Flipped90"))

    def test_current_mode_rotation_and_integer_scale_without_extensions(self):
        self.assertEqual(foreign.inventory(session=session()), {
            "outputs": {"DP-1": {"logical": {"x": -900, "y": 100, "width": 900,
                         "height": 1200, "scale": 2, "transform": "Flipped90"}}},
            "protocol": "none", "windows": [],
        })


def headless_sway():
    from fixtures.acceptance import PROJECT, isolated

    with tempfile.TemporaryDirectory(prefix="foreign-", dir="/tmp") as logs, isolated(logs) as private:
        env = dict(private.sway(), GTK_A11Y="none", GDK_BACKEND="wayland", GSK_RENDERER="cairo")

        def helper(operation="foreign_inventory", **args):
            result = subprocess.run([sys.executable, "-B", PROJECT / "helper/desktop.py"],
                                    input=json.dumps(dict(operation=operation, **args)), env=env,
                                    text=True, capture_output=True, timeout=5)
            if result.returncode:
                raise RuntimeError(result.stderr)
            return json.loads(result.stdout)

        def launch(title, count):
            script = """
import gi, sys
gi.require_version('Gtk', '4.0')
from gi.repository import Gtk, GLib
GLib.set_prgname('org.test.Foreign')
win = Gtk.Window(title=sys.argv[1])
win.present()
GLib.MainLoop().run()
"""
            private.start([sys.executable, "-B", "-c", script, title], env, f"client-{count}.log")

            def mapped():
                rows = helper()["windows"]
                return rows if len(rows) == count else None

            return private.wait_for(mapped, 5, f"{count} mapped clients")

        check = unittest.TestCase()
        result = helper()
        check.assertEqual(result["protocol"], "wlr")
        check.assertEqual(result["outputs"]["HEADLESS-1"]["logical"],
                          dict(x=0, y=0, width=1920, height=1080, scale=1, transform="Normal"))
        # Sway's clockwise setting maps to wl_output's counterclockwise enum.
        subprocess.run(["swaymsg", "output", "HEADLESS-1", "scale", "1.5", "transform", "90"],
                       env=env, check=True, capture_output=True, timeout=5)
        check.assertEqual(helper()["outputs"]["HEADLESS-1"]["logical"],
                          dict(x=0, y=0, width=720, height=1280, scale=1.5, transform="270"))
        first, = launch("One", 1)
        check.assertEqual(first["output"], "HEADLESS-1")
        check.assertTrue(first["appId"])
        rows = launch("Two", 2)
        check.assertEqual([w["title"] for w in rows if w["focused"]], ["Two"])
        check.assertEqual(helper("foreign_focus", key=first["key"]), {"dispatched": True})
        check.assertEqual([w["title"] for w in helper()["windows"] if w["focused"]], ["One"])
        rows = launch("One", 3)
        check.assertEqual(sum(w["key"] == first["key"] for w in rows), 2)
        with check.assertRaisesRegex(RuntimeError, "absent or ambiguous"):
            helper("foreign_focus", key=first["key"])
        with patch.dict(os.environ, env, clear=True):
            before = threading.active_count(), len(os.listdir("/proc/self/fd"))
            for _ in range(3):
                foreign.inventory()
            with check.assertRaisesRegex(RuntimeError, "absent or ambiguous"):
                foreign.focus(first["key"])
            check.assertEqual((threading.active_count(), len(os.listdir("/proc/self/fd"))), before)
        print("Sway geometry, wlr inventory, activation, duplicate rejection and cleanup OK")


if __name__ == "__main__":
    if sys.argv[1:] == ["--headless-sway"]:
        headless_sway()
    else:
        unittest.main()
