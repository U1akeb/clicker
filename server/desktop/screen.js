import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCREEN_PY = fileURLToPath(new URL('./screen.py', import.meta.url));
const IDLE_STOP_MS = 15_000;

export const QUALITY = {
  low: { width: 800, fps: 8, quality: 35 },
  medium: { width: 1024, fps: 10, quality: 45 },
  high: { width: 1440, fps: 12, quality: 60 }
};

/** Splits the helper's stdout into frames: 1 byte kind + uint32 length + payload. */
export class PacketReader {
  constructor(onPacket) {
    this.buffer = Buffer.alloc(0);
    this.onPacket = onPacket;
  }

  push(chunk) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    while (this.buffer.length >= 5) {
      const length = this.buffer.readUInt32BE(1);
      if (this.buffer.length < 5 + length) break;
      this.onPacket(String.fromCharCode(this.buffer[0]), this.buffer.subarray(5, 5 + length));
      this.buffer = this.buffer.subarray(5 + length);
    }
  }
}

/**
 * One shared screen session for all viewers. Starts the helper when the first viewer arrives
 * and stops it shortly after the last one leaves, so the PC is only shared while someone watches.
 */
class ScreenShare {
  constructor(window = '', onChange = () => {}) {
    this.window = window;
    this.viewers = new Set();
    this.child = null;
    this.info = null;
    this.lastFrame = null;
    this.level = 'medium';
    this.stopTimer = null;
    this.onChange = onChange;
  }

  get active() {
    return Boolean(this.child);
  }

  start(level = this.level) {
    this.level = QUALITY[level] ? level : 'medium';
    const q = QUALITY[this.level];
    const args = [SCREEN_PY, `width=${q.width}`, `fps=${q.fps}`, `quality=${q.quality}`];
    if (this.window) args.push(`window=${this.window}`);
    const child = spawn('/usr/bin/python3', args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, DISPLAY: process.env.DISPLAY || ':0', WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY || 'wayland-0' }
    });
    this.child = child;
    this.info = null;
    this.lastFrame = null;
    let stderr = '';
    child.stderr.on('data', (d) => (stderr = (stderr + d).slice(-600)));
    const reader = new PacketReader((kind, payload) => {
      if (kind === 'F') {
        this.lastFrame = Buffer.from(payload);
        for (const viewer of this.viewers) viewer.frame(this.lastFrame);
      } else {
        const msg = JSON.parse(payload.toString('utf8'));
        if (msg.event === 'ready') this.info = msg;
        for (const viewer of this.viewers) viewer.status(msg);
      }
    });
    child.stdout.on('data', (chunk) => reader.push(chunk));
    child.stdin.on('error', () => {});
    child.on('exit', (code) => {
      if (this.child !== child) return;
      this.child = null;
      this.onChange(false);
      if (code && this.viewers.size) {
        const message = stderr.trim().split('\n').pop() || `Screen sharing stopped (code ${code}).`;
        for (const viewer of this.viewers) viewer.status({ event: 'error', message });
      }
    });
    this.onChange(true);
  }

  addViewer(viewer, level) {
    clearTimeout(this.stopTimer);
    this.viewers.add(viewer);
    if (!this.child) this.start(level);
    else {
      if (this.info) viewer.status(this.info);
      if (this.lastFrame) viewer.frame(this.lastFrame);
    }
  }

  removeViewer(viewer) {
    this.viewers.delete(viewer);
    if (!this.viewers.size) {
      clearTimeout(this.stopTimer);
      this.stopTimer = setTimeout(() => !this.viewers.size && this.stop(), IDLE_STOP_MS);
    }
  }

  setQuality(level) {
    if (!QUALITY[level] || level === this.level) return;
    this.level = level;
    if (this.child) {
      const old = this.child;
      this.child = null;
      old.stdin.end('{"t":"stop"}\n');
      setTimeout(() => old.kill('SIGKILL'), 1500).unref();
      this.start(level);
    }
  }

  /** Sends a status message (e.g. "a text box was focused") to everyone watching. */
  broadcast(msg) {
    for (const viewer of this.viewers) viewer.status(msg);
  }

  input(event) {
    if (this.child && event && typeof event.t === 'string' && event.t !== 'stop') {
      this.child.stdin.write(`${JSON.stringify(event)}\n`);
    }
  }

  stop() {
    const child = this.child;
    if (!child) return;
    this.child = null;
    child.stdin.end('{"t":"stop"}\n');
    setTimeout(() => child.kill('SIGKILL'), 1500).unref();
    this.onChange(false);
  }
}

/**
 * All live screen sessions: the whole screen, plus one per pinned window.
 * Viewers of the same target share one session.
 */
class ScreenHub {
  constructor() {
    this.shares = new Map();
    this.onChange = () => {};
  }

  get active() {
    return [...this.shares.values()].some((s) => s.active);
  }

  get(window = '') {
    const key = String(window || '');
    if (!this.shares.has(key)) this.shares.set(key, new ScreenShare(key, () => this.onChange(this.active)));
    return this.shares.get(key);
  }

  /** Sends a status message (e.g. "a text box was focused") to everyone watching anything. */
  broadcast(msg) {
    for (const share of this.shares.values()) share.broadcast(msg);
  }
}

export const screenHub = new ScreenHub();
