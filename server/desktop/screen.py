#!/usr/bin/python3
"""Shares the whole screen and injects mouse/keyboard input through GNOME's remote-desktop interface.

Protocol with the Node server:
  stdout: frames as  b"F" + uint32 length (big endian) + JPEG bytes,
          and status lines as  b"J" + uint32 length + JSON bytes.
  stdin:  one JSON object per line, e.g. {"t":"move","x":0.5,"y":0.5} (x/y are 0..1 of the screen).
While a session is active GNOME shows its own "screen is being shared" indicator in the top bar.
"""
import json
import struct
import sys
import threading
import time

import gi

gi.require_version("Gst", "1.0")
from gi.repository import Gio, GLib, Gst  # noqa: E402

try:
    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi  # noqa: E402
except (ValueError, ImportError):
    Atspi = None

# Roles that take typed text (GTK4 text views don't always set the EDITABLE state, so check roles too).
TEXT_ROLES = {"text", "entry", "password text", "terminal", "document text", "editbar", "spin button", "paragraph"}

BTN = {"left": 272, "right": 273, "middle": 274}
KEYS = {
    "Enter": 0xFF0D, "Backspace": 0xFF08, "Tab": 0xFF09, "Escape": 0xFF1B, "Delete": 0xFFFF, "Space": 0x20,
    "ArrowLeft": 0xFF51, "ArrowUp": 0xFF52, "ArrowRight": 0xFF53, "ArrowDown": 0xFF54,
    "Home": 0xFF50, "End": 0xFF57, "PageUp": 0xFF55, "PageDown": 0xFF56,
    "Control": 0xFFE3, "Shift": 0xFFE1, "Alt": 0xFFE9, "Super": 0xFFEB,
    **{f"F{n}": 0xFFBD + n for n in range(1, 13)},
}

out = sys.stdout.buffer
out_lock = threading.Lock()


def send(kind, payload):
    with out_lock:
        out.write(kind + struct.pack(">I", len(payload)) + payload)
        out.flush()


def status(**fields):
    send(b"J", json.dumps(fields).encode())


def keysym_for(ch):
    code = ord(ch)
    if ch == "\n":
        return KEYS["Enter"]
    if ch == "\t":
        return KEYS["Tab"]
    return code if code < 0x100 else 0x01000000 + code


class Screen:
    def __init__(self, max_width, fps, quality, window=""):
        self.max_width, self.fps, self.quality = max_width, fps, quality
        # A window id from the Pocket PC GNOME extension: share only that window ("pinned").
        self.window = window
        self.last_raise = 0.0
        self.held = None
        self.bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        self.width = self.height = 0
        self.pipeline = None
        self.loop = GLib.MainLoop()

    def call(self, name, path, iface, method, args=None, reply=None):
        return self.bus.call_sync(name, path, iface, method, args, reply, Gio.DBusCallFlags.NONE, -1, None)

    def start(self):
        rd, sc = "org.gnome.Mutter.RemoteDesktop", "org.gnome.Mutter.ScreenCast"
        (self.rd_path,) = self.call(rd, "/org/gnome/Mutter/RemoteDesktop", rd, "CreateSession").unpack()
        session_id = self.call(
            rd, self.rd_path, "org.freedesktop.DBus.Properties", "Get", GLib.Variant("(ss)", (rd + ".Session", "SessionId"))
        ).unpack()[0]
        (sc_path,) = self.call(
            sc, "/org/gnome/Mutter/ScreenCast", sc, "CreateSession",
            GLib.Variant("(a{sv})", ({"remote-desktop-session-id": GLib.Variant("s", session_id)},)),
        ).unpack()
        if self.window:
            (self.stream_path,) = self.call(
                sc, sc_path, sc + ".Session", "RecordWindow",
                GLib.Variant("(a{sv})", ({"window-id": GLib.Variant("t", int(self.window)), "cursor-mode": GLib.Variant("u", 1)},)),
            ).unpack()
        else:
            (self.stream_path,) = self.call(
                sc, sc_path, sc + ".Session", "RecordMonitor",
                GLib.Variant("(sa{sv})", ("", {"cursor-mode": GLib.Variant("u", 1)})),
            ).unpack()
        self.bus.signal_subscribe(
            sc, sc + ".Stream", "PipeWireStreamAdded", self.stream_path, None, Gio.DBusSignalFlags.NONE, self.on_stream
        )
        self.rd = (rd, self.rd_path, rd + ".Session")
        # GNOME ends the session when the shared window closes (or sharing is stopped from the top bar).
        self.bus.signal_subscribe(rd, rd + ".Session", "Closed", self.rd_path, None, Gio.DBusSignalFlags.NONE, self.on_closed)
        self.call(*self.rd, "Start")

    def on_closed(self, *_args):
        status(event="error", message="The pinned window was closed." if self.window else "Screen sharing was stopped on the PC.")
        self.stop()

    def on_stream(self, _bus, _sender, _path, _iface, _signal, params):
        (node_id,) = params.unpack()
        desc = (
            f"pipewiresrc name=src path={node_id} always-copy=true ! "
            "videoconvert ! videoscale name=scale ! capsfilter name=size ! "
            f"jpegenc quality={self.quality} ! appsink name=sink emit-signals=true max-buffers=1 drop=true sync=false"
        )
        self.pipeline = Gst.parse_launch(desc)
        src_pad = self.pipeline.get_by_name("scale").get_static_pad("sink")
        src_pad.add_probe(Gst.PadProbeType.EVENT_DOWNSTREAM, self.on_caps)
        # GNOME only sends a frame when the screen changes; drop extras so we never exceed the wanted frame rate.
        self.last_frame = 0.0
        self.pipeline.get_by_name("src").get_static_pad("src").add_probe(Gst.PadProbeType.BUFFER, self.throttle)
        self.pipeline.get_by_name("sink").connect("new-sample", self.on_sample)
        bus = self.pipeline.get_bus()
        bus.add_signal_watch()
        bus.connect("message::eos", lambda *_: self.on_closed())
        self.pipeline.set_state(Gst.State.PLAYING)

    def throttle(self, _pad, _info):
        now = time.monotonic()
        if now - self.last_frame < 1.0 / self.fps:
            return Gst.PadProbeReturn.DROP
        self.last_frame = now
        return Gst.PadProbeReturn.OK

    def on_caps(self, _pad, info):
        event = info.get_event()
        if event.type == Gst.EventType.CAPS:
            s = event.parse_caps().get_structure(0)
            self.width, self.height = s.get_value("width"), s.get_value("height")
            w = min(self.max_width, self.width)
            h = int(self.height * w / self.width) // 2 * 2
            self.pipeline.get_by_name("size").set_property(
                "caps", Gst.Caps.from_string(f"video/x-raw,width={w},height={h}")
            )
            status(event="ready", width=self.width, height=self.height, frameWidth=w, frameHeight=h)
        return Gst.PadProbeReturn.OK

    def on_sample(self, sink):
        buf = sink.emit("pull-sample").get_buffer()
        ok, info = buf.map(Gst.MapFlags.READ)
        if ok:
            try:
                send(b"F", bytes(info.data))
            finally:
                buf.unmap(info)
        return Gst.FlowReturn.OK

    def notify(self, method, signature, *args):
        self.bus.call(
            *self.rd, method, GLib.Variant(signature, args), None, Gio.DBusCallFlags.NO_AUTO_START, -1, None, None, None
        )

    def key(self, keysym, down):
        self.notify("NotifyKeyboardKeysym", "(ub)", keysym, down)

    def raise_window(self):
        """Pinned window: bring it to the front before clicks or typing, so they land in it."""
        now = time.monotonic()
        if not self.window or now - self.last_raise < 1.5:
            return False
        self.last_raise = now
        self.bus.call(
            "org.gnome.Shell", "/app/pocketpc/Windows", "app.pocketpc.Windows", "Activate",
            GLib.Variant("(s)", (str(self.window),)), None, Gio.DBusCallFlags.NONE, 2000, None, None, None,
        )
        return True

    def handle(self, msg):
        # While a raised window comes to the front, hold events briefly and replay them in order.
        if self.held is not None:
            self.held.append(msg)
            return
        if msg.get("t") in ("down", "key", "text", "scroll", "swipe") and self.raise_window():
            self.held = [msg]
            GLib.timeout_add(150, self.release_held)
            return
        self.apply(msg)

    def release_held(self):
        held, self.held = self.held or [], None
        for msg in held:
            self.apply(msg)
        return False

    def apply(self, msg):
        t = msg.get("t")
        if t == "move" and self.width:
            x = min(max(float(msg["x"]), 0), 1) * self.width
            y = min(max(float(msg["y"]), 0), 1) * self.height
            self.notify("NotifyPointerMotionAbsolute", "(sdd)", self.stream_path, x, y)
        elif t == "moveBy":
            self.notify("NotifyPointerMotionRelative", "(dd)", float(msg["dx"]), float(msg["dy"]))
        elif t in ("down", "up"):
            self.notify("NotifyPointerButton", "(ib)", BTN.get(msg.get("b", "left"), 272), t == "down")
        elif t == "swipe":
            # Smooth scrolling. dx/dy are screen pixels the content should move.
            # "Continuous" source works in both Wayland apps and Chrome (which ignores the "finger" source);
            # one unit scrolls about 12 px (measured in Chrome, where 10 units = one wheel notch).
            flags = 8
            if msg.get("end"):
                self.notify("NotifyPointerAxis", "(ddu)", 0.0, 0.0, flags | 1)
            else:
                self.notify("NotifyPointerAxis", "(ddu)", float(msg.get("dx", 0)) / 12, float(msg.get("dy", 0)) / 12, flags)
        elif t == "scroll":
            if msg.get("dy"):
                self.notify("NotifyPointerAxisDiscrete", "(ui)", 0, int(msg["dy"]))
            if msg.get("dx"):
                self.notify("NotifyPointerAxisDiscrete", "(ui)", 1, int(msg["dx"]))
        elif t == "key":
            name = msg.get("key", "")
            sym = KEYS.get(name) or (keysym_for(name) if len(name) == 1 else None)
            if sym is None:
                return
            mods = [KEYS[m] for m in msg.get("mods", []) if m in KEYS]
            if "down" in msg:
                self.key(sym, bool(msg["down"]))
                return
            for m in mods:
                self.key(m, True)
            self.key(sym, True)
            self.key(sym, False)
            for m in reversed(mods):
                self.key(m, False)
        elif t == "text":
            for ch in str(msg.get("s", "")):
                sym = keysym_for(ch)
                self.key(sym, True)
                self.key(sym, False)
        elif t == "stop":
            self.stop()

    def read_input(self):
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            try:
                msg = json.loads(line)
            except ValueError:
                continue
            GLib.idle_add(self.handle, msg)
        GLib.idle_add(self.stop)

    def stop(self):
        try:
            if self.pipeline:
                self.pipeline.set_state(Gst.State.NULL)
            self.call(*self.rd, "Stop")
        except Exception:
            pass
        self.loop.quit()

    def watch_focus(self):
        """Reports when a text box gets or loses focus on the PC, so the phone can open its keyboard."""
        if Atspi is None:
            return
        try:
            Atspi.init()
            self.focus_listener = Atspi.EventListener.new(self.on_focus)
            self.focus_listener.register("object:state-changed:focused")
        except Exception:  # noqa: BLE001
            pass

    def on_focus(self, event):
        try:
            if not event.detail1:
                return
            acc = event.source
            states = acc.get_state_set()
            role = acc.get_role_name() or ""
            editable = states.contains(Atspi.StateType.EDITABLE) or role in TEXT_ROLES
            if role == "paragraph" and not states.contains(Atspi.StateType.EDITABLE):
                editable = False
            app = acc.get_application()
            status(
                event="textFocus",
                source="desktop",
                editable=bool(editable),
                app=(app.get_name() if app else "") or "",
                password=role == "password text",
                multiline=states.contains(Atspi.StateType.MULTI_LINE),
            )
        except Exception:  # noqa: BLE001
            pass

    def run(self):
        self.start()
        self.watch_focus()
        threading.Thread(target=self.read_input, daemon=True).start()
        self.loop.run()


if __name__ == "__main__":
    Gst.init(None)
    args = dict(a.split("=") for a in sys.argv[1:])
    try:
        Screen(int(args.get("width", 1280)), int(args.get("fps", 12)), int(args.get("quality", 55)), args.get("window", "")).run()
    except Exception as err:  # noqa: BLE001
        status(event="error", message=str(err))
        sys.exit(1)
