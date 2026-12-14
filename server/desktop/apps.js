import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { clickerHome } from '../config.js';

const run = promisify(execFile);
const PYTHON = '/usr/bin/python3';
const APPS_PY = fileURLToPath(new URL('./apps.py', import.meta.url));
const LIST_TTL_MS = 60_000;

let cache = { at: 0, apps: [] };

const sessionEnv = () => ({
  ...process.env,
  DISPLAY: process.env.DISPLAY || ':0',
  WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY || 'wayland-0'
});

export async function listApps({ fresh = false } = {}) {
  if (!fresh && Date.now() - cache.at < LIST_TTL_MS) return cache.apps;
  const { stdout } = await run(PYTHON, [APPS_PY, 'list'], { maxBuffer: 8 * 1024 * 1024, env: sessionEnv() });
  cache = { at: Date.now(), apps: JSON.parse(stdout) };
  return cache.apps;
}

async function findApp(id) {
  const apps = await listApps();
  const app = apps.find((a) => a.id === id);
  if (!app) throw new Error(`App "${id}" is not installed.`);
  return app;
}

export async function iconPath(id) {
  await findApp(id);
  const file = path.join(clickerHome(), 'cache', 'icons', `${id.replace(/[^\w.-]/g, '_')}.png`);
  try {
    await fs.access(file);
  } catch {
    await run(PYTHON, [APPS_PY, 'icon', id, file], { env: sessionEnv() });
  }
  return file;
}

// systemd escapes unit names ("google\x2dchrome"); turn them back into plain text.
export function unescapeUnit(name) {
  return name.replace(/\\x([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

// Every app the desktop starts lives in its own systemd unit named after the app, e.g.
// "app-gnome-google\x2dchrome-6094.scope". That gives us "what is running" without any window-manager access.
export function matchRunning(units, apps) {
  const byLength = [...apps].sort((a, b) => b.id.length - a.id.length);
  const running = new Map();
  for (const unit of units) {
    const plain = unescapeUnit(unit).replace(/\.(scope|service)$/, '');
    const app = byLength.find((a) => {
      const i = plain.indexOf(a.id);
      if (i === -1) return false;
      const before = plain[i - 1];
      const after = plain[i + a.id.length];
      return (before === undefined || before === '-') && (after === undefined || after === '-' || after === '@');
    });
    if (!app) continue;
    if (!running.has(app.id)) running.set(app.id, []);
    running.get(app.id).push(unit);
  }
  return running;
}

async function runningUnits() {
  const { stdout } = await run('systemctl', [
    '--user', 'list-units', '--type=scope,service', '--state=running', '--no-legend', '--plain', 'app-*', 'dbus-*'
  ]);
  return stdout.split('\n').map((l) => l.trim().split(/\s+/)[0]).filter(Boolean);
}

export async function runningApps() {
  return matchRunning(await runningUnits(), await listApps());
}

export async function launchApp(id) {
  const app = await findApp(id);
  // Run it in its own systemd scope (like the desktop does), so it shows up as running and can be closed later.
  const unit = `app-pocketpc-${id.replace(/[^\w.]/g, '_')}-${Date.now()}.scope`;
  const child = spawn('systemd-run', ['--user', '--quiet', '--collect', '--scope', `--unit=${unit}`, 'gio', 'launch', app.file], {
    detached: true,
    stdio: 'ignore',
    env: sessionEnv()
  });
  child.unref();
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('spawn', resolve);
  });
  return { id, name: app.name };
}

export async function closeApp(id) {
  const app = await findApp(id);
  const units = (await runningApps()).get(id) || [];
  if (!units.length) throw new Error(`${app.name} is not running.`);
  // SIGTERM lets the app close its windows and save state, like choosing Quit.
  for (const unit of units) {
    await run('systemctl', ['--user', 'kill', '--signal=TERM', unit]).catch(() => {});
  }
  return { id, name: app.name, closed: units.length };
}

const ALIASES = { vscode: 'code', 'vs code': 'code', browser: 'chrome', files: 'nautilus', terminal: 'gnome.terminal', agy: 'antigravity' };

/** Finds an installed app from what a person would type: "chrome", "VS Code", "files"... */
export async function findAppByName(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return null;
  const want = ALIASES[q] || q;
  const apps = await listApps();
  const score = (a) => {
    const id = a.id.toLowerCase();
    const name = a.name.toLowerCase();
    if (id === want || name === want) return 0;
    if (name.startsWith(want)) return 1;
    if (id.split(/[._-]/).includes(want)) return 2;
    if (name.includes(want)) return 3;
    if (id.includes(want)) return 4;
    return 99;
  };
  const best = apps.map((a) => [score(a), a]).filter(([n]) => n < 99).sort((x, y) => x[0] - y[0] || x[1].name.length - y[1].name.length)[0];
  return best ? best[1] : null;
}
