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
