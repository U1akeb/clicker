import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { clickerHome, loadConfig, saveConfig } from './config.js';

// The phone app finds this PC's current address through a private ntfy topic ("beacon").
// Free Cloudflare quick tunnels get a new random address on every restart; the beacon lets the app follow it.
// The address alone is useless to anyone else: every request still needs the secret key.

const NTFY = 'https://ntfy.sh';
const CHECK_EVERY_MS = 30_000;
const REPUBLISH_EVERY_MS = 6 * 3600_000; // ntfy keeps messages for ~12h

const statePath = () => path.join(clickerHome(), 'beacon.json');

export async function ensureBeaconTopic() {
  const config = await loadConfig();
  if (config.server.beacon) return config.server.beacon;
  config.server.beacon = `pocketpc-${crypto.randomBytes(12).toString('hex')}`;
  await saveConfig(config);
  return config.server.beacon;
}

// cloudflared serves its quick-tunnel hostname on its local metrics port (20241–20245).
export async function quickTunnelUrl(fetchFn = fetch) {
  for (let port = 20241; port <= 20245; port++) {
    try {
      const res = await fetchFn(`http://127.0.0.1:${port}/quicktunnel`, { signal: AbortSignal.timeout(1500) });
      if (!res.ok) continue;
      const { hostname } = await res.json();
      if (hostname) return `https://${hostname}`;
    } catch {
      // try the next port
    }
  }
  return '';
}

export async function currentPublicUrl(fetchFn = fetch) {
  const config = await loadConfig();
  return config.server.publicUrl || (await quickTunnelUrl(fetchFn));
}

export async function publishBeacon(topic, url, fetchFn = fetch) {
  const res = await fetchFn(`${NTFY}/${topic}`, {
    method: 'POST',
    headers: { Title: 'Pocket PC address', Tags: 'computer' },
    body: JSON.stringify({ url, at: new Date().toISOString() }),
    signal: AbortSignal.timeout(10_000)
  });
  if (!res.ok) throw new Error(`ntfy HTTP ${res.status}`);
}

// Free quick tunnels can be deleted by Cloudflare (e.g. after a network outage). cloudflared then keeps
// retrying the dead address forever ("Tunnel not found") and the phone can't reach the PC.
// The watchdog notices that the PC can't be reached through its own address and restarts the tunnel,
// which gets a fresh address that the beacon then publishes.
const TUNNEL_FAILS_BEFORE_RESTART = 4; // checks run every 30 s
const TUNNEL_RESTART_GAP_MS = 5 * 60_000;

export function createTunnelWatchdog({ fetchFn = fetch, restart = restartTunnel, log = console, now = Date.now } = {}) {
  let fails = 0;
  let lastRestart = 0;
  return async function check(url) {
    let ok = false;
    try {
      const res = await fetchFn(`${url}/health`, { signal: AbortSignal.timeout(15_000) });
      ok = res.ok;
    } catch {
      ok = false;
    }
    if (ok) {
      fails = 0;
      return 'ok';
    }
    fails += 1;
    if (fails < TUNNEL_FAILS_BEFORE_RESTART || now() - lastRestart < TUNNEL_RESTART_GAP_MS) return 'failing';
    fails = 0;
    lastRestart = now();
    log.log?.(`[clicker-beacon] ${url} is unreachable; restarting the tunnel for a fresh address`);
    await restart().catch((err) => log.error?.(`[clicker-beacon] tunnel restart failed: ${err.message}`));
    return 'restarted';
  };
}

const run = (cmd, args) => new Promise((resolve, reject) => execFile(cmd, args, (err, stdout) => (err ? reject(err) : resolve(stdout))));

// The tunnel's systemd unit is "clicker-tunnel" on older setups and "pocket-pc-tunnel" from the installer.
export async function restartTunnel() {
  for (const unit of ['pocket-pc-tunnel.service', 'clicker-tunnel.service']) {
    const state = await run('systemctl', ['--user', 'is-enabled', unit]).catch(() => '');
    if (state.trim() === 'enabled') {
      await run('systemctl', ['--user', 'restart', unit]);
      return unit;
    }
  }
  throw new Error('no tunnel service found');
}

export function startBeacon({ fetchFn = fetch, log = console } = {}) {
  let running = false;
  const watchdog = createTunnelWatchdog({ fetchFn, log });
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const topic = await ensureBeaconTopic();
      const config = await loadConfig();
      const url = await currentPublicUrl(fetchFn);
      if (!url) return;
      // Only quick tunnels get replaced; a permanent address (publicUrl) is managed by its owner.
      if (!config.server.publicUrl && (await watchdog(url)) === 'restarted') return;
      let state = {};
      try {
        state = JSON.parse(await fs.readFile(statePath(), 'utf8'));
      } catch {
        // first run
      }
      const stale = !state.at || Date.now() - Date.parse(state.at) > REPUBLISH_EVERY_MS;
      if (state.url === url && state.topic === topic && !stale) return;
      await publishBeacon(topic, url, fetchFn);
      await fs.writeFile(statePath(), JSON.stringify({ topic, url, at: new Date().toISOString() }), { mode: 0o600 });
      log.log?.(`[clicker-beacon] Published address ${url}`);
    } catch (err) {
      log.error?.(`[clicker-beacon] ${err.message}`);
    } finally {
      running = false;
    }
  };
  setTimeout(tick, 3000);
  const timer = setInterval(tick, CHECK_EVERY_MS);
  return () => clearInterval(timer);
}
