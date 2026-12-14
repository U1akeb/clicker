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

export function startBeacon({ fetchFn = fetch, log = console } = {}) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const topic = await ensureBeaconTopic();
      const url = await currentPublicUrl(fetchFn);
      if (!url) return;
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
