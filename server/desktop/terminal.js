import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PTY_PY = fileURLToPath(new URL('./shell_pty.py', import.meta.url));

/**
 * Starts a login shell in a real terminal. Returns { write, resize, kill, onData, onExit }.
 * A full shell is as powerful as sitting at the PC, so the server only offers it when
 * the owner switched it on (`pocketpc terminal on`).
 */
export function openTerminal({ cols = 80, rows = 24 } = {}) {
  const child = spawn('/usr/bin/python3', [PTY_PY], { stdio: ['pipe', 'pipe', 'ignore', 'pipe'], env: process.env });
  const control = child.stdio[3];
  child.stdin.on('error', () => {});
  control.on('error', () => {});
  const resize = (c, r) => {
    if (Number.isFinite(c) && Number.isFinite(r)) control.write(`${JSON.stringify({ cols: c, rows: r })}\n`);
  };
  resize(cols, rows);
  return {
    write: (data) => child.stdin.write(data),
    resize,
    kill: () => {
      child.stdin.end();
      setTimeout(() => child.kill('SIGKILL'), 800).unref();
    },
    onData: (fn) => child.stdout.on('data', fn),
    onExit: (fn) => child.on('exit', fn)
  };
}
