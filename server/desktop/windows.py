#!/usr/bin/python3
"""Talks to the Pocket PC GNOME Shell extension: list windows, bring one to the front, close it.

Usage: windows.py list | activate <id> | close <id> | minimize <id>
Exit code 3 means the extension isn't running yet (log out and back in once after installing it).
"""
import json
import sys

import gi

gi.require_version("Gio", "2.0")
from gi.repository import Gio, GLib  # noqa: E402

PATH = "/app/pocketpc/Windows"
IFACE = "app.pocketpc.Windows"


def call(method, args=None, reply="(s)"):
    bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
    result = bus.call_sync(
        "org.gnome.Shell", PATH, IFACE, method, args, GLib.VariantType.new(reply), Gio.DBusCallFlags.NONE, 5000, None
    )
    return result.unpack()[0]


def main():
    cmd = sys.argv[1]
    try:
        if cmd == "list":
            sys.stdout.write(call("List"))
        else:
            ok = call(cmd.capitalize(), GLib.Variant("(s)", (sys.argv[2],)), "(b)")
            sys.stdout.write(json.dumps({"ok": ok}))
    except GLib.Error as err:
        if "UnknownMethod" in err.message or "No such interface" in err.message or "UnknownObject" in err.message:
            sys.stderr.write("extension-missing")
            sys.exit(3)
        raise


if __name__ == "__main__":
    main()
