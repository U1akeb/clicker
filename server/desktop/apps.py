#!/usr/bin/python3
"""Lists installed desktop apps and renders their icons (uses the system's own app database)."""
import json
import os
import sys

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("GdkPixbuf", "2.0")
from gi.repository import GdkPixbuf, Gio, Gtk  # noqa: E402


def list_apps():
    apps = []
    for info in Gio.AppInfo.get_all():
        if not info.should_show():
            continue
        app_id = info.get_id() or ""
        if not app_id.endswith(".desktop"):
            continue
        desktop = Gio.DesktopAppInfo.new(app_id)
        apps.append(
            {
                "id": app_id[: -len(".desktop")],
                "name": info.get_display_name() or info.get_name(),
                "description": info.get_description() or "",
                "categories": [c for c in (desktop.get_categories() or "").split(";") if c] if desktop else [],
                "file": desktop.get_filename() if desktop else "",
                "wmClass": (desktop.get_startup_wm_class() or "") if desktop else "",
            }
        )
    apps.sort(key=lambda a: a["name"].lower())
    return apps


def render_icon(app_id, out_path, size=96):
    info = Gio.DesktopAppInfo.new(app_id + ".desktop")
    icon = info.get_icon() if info else None
    if icon is None:
        return False
    pixbuf = None
    if isinstance(icon, Gio.FileIcon):
        pixbuf = GdkPixbuf.Pixbuf.new_from_file_at_size(icon.get_file().get_path(), size, size)
    else:
        theme = Gtk.IconTheme.new()
        try:
            name = Gio.Settings.new("org.gnome.desktop.interface").get_string("icon-theme")
            if name:
                theme.set_custom_theme(name)
        except Exception:
            pass
        found = theme.lookup_by_gicon(icon, size, Gtk.IconLookupFlags.FORCE_SIZE)
        if found is None:
            return False
        pixbuf = found.load_icon()
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    pixbuf.savev(out_path, "png", [], [])
    return True


if __name__ == "__main__":
    if sys.argv[1] == "list":
        json.dump(list_apps(), sys.stdout)
    elif sys.argv[1] == "icon":
        sys.exit(0 if render_icon(sys.argv[2], sys.argv[3]) else 1)
