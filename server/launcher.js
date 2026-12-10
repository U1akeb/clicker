import { spawn } from 'node:child_process';

export const ALLOWED_APPS = {
  antigravity: { cmd: '/usr/local/bin/antigravity', args: [], label: 'Antigravity' },
  chrome: { cmd: '/usr/bin/google-chrome', args: [], label: 'Google Chrome' },
  files: { cmd: '/usr/bin/nautilus', args: [], label: 'Files' },
  terminal: { cmd: '/usr/bin/gnome-terminal', args: [], label: 'Terminal' },
  code: { cmd: '/snap/bin/code', args: [], label: 'VS Code' }
};

export function normalizeAppName(name = '') {
  const key = String(name || '').trim().toLowerCase();
  if (key === 'agy' || key === 'antigravity-ide') return 'antigravity';
  if (key === 'browser' || key === 'google-chrome') return 'chrome';
  if (key === 'vscode' || key === 'vs-code') return 'code';
  return key;
}

export function launchAllowedApp(name, spawnFn = spawn) {
  const key = normalizeAppName(name);
  const spec = ALLOWED_APPS[key];
  if (!spec) {
    const supported = Object.keys(ALLOWED_APPS).join(', ');
    throw new Error(`Unsupported app "${name}". Supported: ${supported}`);
  }

  const child = spawnFn(spec.cmd, spec.args, {
    detached: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      DISPLAY: process.env.DISPLAY || ':0',
      WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY || 'wayland-0'
    }
  });
  if (typeof child?.unref === 'function') child.unref();

  return {
    app: key,
    label: spec.label,
    pid: child?.pid ?? null
  };
}
