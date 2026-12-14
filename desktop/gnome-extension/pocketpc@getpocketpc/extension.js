import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

// D-Bus API on the session bus (name org.gnome.Shell, path /app/pocketpc/Windows), used by the Pocket PC server.
const IFACE = `
<node>
  <interface name="app.pocketpc.Windows">
    <method name="List"><arg type="s" direction="out" name="json"/></method>
    <method name="Activate"><arg type="s" direction="in" name="id"/><arg type="b" direction="out" name="ok"/></method>
    <method name="Close"><arg type="s" direction="in" name="id"/><arg type="b" direction="out" name="ok"/></method>
    <method name="Minimize"><arg type="s" direction="in" name="id"/><arg type="b" direction="out" name="ok"/></method>
    <method name="Version"><arg type="s" direction="out" name="version"/></method>
  </interface>
</node>`;

export default class PocketPcExtension extends Extension {
    enable() {
        this._dbus = Gio.DBusExportedObject.wrapJSObject(IFACE, this);
        this._dbus.export(Gio.DBus.session, '/app/pocketpc/Windows');
    }

    disable() {
        this._dbus?.flush();
        this._dbus?.unexport();
        this._dbus = null;
    }

    _windows() {
        return global.display.get_tab_list(Meta.TabList.NORMAL_ALL, null);
    }

    _find(id) {
        return this._windows().find(w => String(w.get_id()) === String(id)) ?? null;
    }

    List() {
        const tracker = Shell.WindowTracker.get_default();
        const focus = global.display.focus_window;
        return JSON.stringify(this._windows().map(w => {
            const app = tracker.get_window_app(w);
            const rect = w.get_frame_rect();
            return {
                id: String(w.get_id()),
                title: w.get_title() ?? '',
                app: app?.get_name() ?? w.get_wm_class() ?? '',
                appId: (app?.get_id() ?? '').replace(/\.desktop$/, ''),
                focused: w === focus,
                minimized: w.minimized,
                width: rect.width,
                height: rect.height,
            };
        }));
    }

    Activate(id) {
        const w = this._find(id);
        if (!w)
            return false;
        Main.activateWindow(w);
        return true;
    }

    Close(id) {
        const w = this._find(id);
        if (!w)
            return false;
        w.delete(global.get_current_time());
        return true;
    }

    Minimize(id) {
        const w = this._find(id);
        if (!w)
            return false;
        w.minimize();
        return true;
    }

    Version() {
        return String(this.metadata.version ?? 1);
    }
}
