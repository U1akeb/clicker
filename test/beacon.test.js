import test from 'node:test';
import assert from 'node:assert/strict';
import { publishBeacon, quickTunnelUrl } from '../server/beacon.js';

test('quickTunnelUrl reads the hostname from the first cloudflared metrics port that answers', async () => {
  const fetchFn = async (url) => {
    if (url.includes(':20242/')) return new Response(JSON.stringify({ hostname: 'abc-def.trycloudflare.com' }));
    throw new Error('refused');
  };
  assert.equal(await quickTunnelUrl(fetchFn), 'https://abc-def.trycloudflare.com');
  assert.equal(await quickTunnelUrl(async () => { throw new Error('down'); }), '');
});

test('publishBeacon posts the address as JSON to the private topic', async () => {
  let sent;
  await publishBeacon('pocketpc-123', 'https://x.trycloudflare.com', async (url, opts) => {
    sent = { url, body: JSON.parse(opts.body) };
    return new Response('{}');
  });
  assert.equal(sent.url, 'https://ntfy.sh/pocketpc-123');
  assert.equal(sent.body.url, 'https://x.trycloudflare.com');
});

test('tunnel watchdog restarts a dead quick tunnel, but not on a single hiccup', async () => {
  const { createTunnelWatchdog } = await import('../server/beacon.js');
  let up = false;
  let restarts = 0;
  let clock = 1_000_000;
  const check = createTunnelWatchdog({
    fetchFn: async () => ({ ok: up }),
    restart: async () => {
      restarts += 1;
    },
    log: {},
    now: () => clock
  });
  assert.equal(await check('https://x'), 'failing');
  assert.equal(await check('https://x'), 'failing');
  up = true;
  assert.equal(await check('https://x'), 'ok'); // a hiccup resets the count
  up = false;
  for (let i = 0; i < 3; i++) assert.equal(await check('https://x'), 'failing');
  assert.equal(await check('https://x'), 'restarted');
  assert.equal(restarts, 1);
  // Still dead right after: wait before restarting again.
  for (let i = 0; i < 4; i++) await check('https://x');
  assert.equal(restarts, 1);
  clock += 6 * 60_000;
  for (let i = 0; i < 4; i++) await check('https://x');
  assert.equal(restarts, 2);
});
