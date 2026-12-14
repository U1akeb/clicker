import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FrameDecoder } from '../server/ws-codec.js';

const SERVER = fileURLToPath(new URL('../server/server.js', import.meta.url));
const TOKEN = 'test-key-1234567890';

async function freePort() {
  return new Promise((resolve) => {
    const srv = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function startServer() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'clicker-home-'));
  const port = await freePort();
  const child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, CLICKER_HOME: home, CLICKER_PORT: String(port), CLICKER_AUTH_TOKEN: TOKEN, CLICKER_DISABLE_SCHEDULER: '1' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  await new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => d.toString().includes('Listening') && resolve());
    child.on('exit', (code) => reject(new Error(`server exited ${code}`)));
  });
  return {
    base: `http://127.0.0.1:${port}`,
    port,
    stop() {
      child.kill();
      fs.rmSync(home, { recursive: true, force: true });
    }
  };
}

// Minimal WebSocket client: handshake, send one masked text frame, collect replies until close.
function wsHello({ port, origin, key }) {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    const decoder = new FrameDecoder();
    const messages = [];
    let upgraded = false;
    let buffer = Buffer.alloc(0);
    socket.on('connect', () => {
      socket.write(
        [
          'GET /ws HTTP/1.1',
          `Host: 127.0.0.1:${port}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${crypto.randomBytes(16).toString('base64')}`,
          'Sec-WebSocket-Version: 13',
          ...(origin ? [`Origin: ${origin}`] : []),
          '\r\n'
        ].join('\r\n')
      );
    });
    socket.on('data', (chunk) => {
      if (!upgraded) {
        buffer = Buffer.concat([buffer, chunk]);
        const end = buffer.indexOf('\r\n\r\n');
        if (end === -1) return;
        if (!buffer.toString('utf8', 0, end).startsWith('HTTP/1.1 101')) {
          resolve({ upgraded: false, messages });
          socket.destroy();
          return;
        }
        upgraded = true;
        const payload = Buffer.from(JSON.stringify({ type: 'hello', agent: 'test', key }));
        const mask = crypto.randomBytes(4);
        const masked = Buffer.from(payload.map((b, i) => b ^ mask[i % 4]));
        socket.write(Buffer.concat([Buffer.from([0x81, 0x80 | payload.length]), mask, masked]));
        chunk = buffer.subarray(end + 4);
        if (!chunk.length) return;
      }
      for (const frame of decoder.push(chunk)) {
        if (frame.opcode === 0x1) {
          const msg = JSON.parse(frame.payload.toString('utf8'));
          messages.push(msg);
          if (msg.type === 'welcome') socket.destroy();
        }
      }
    });
    socket.on('close', () => resolve({ upgraded, messages }));
    socket.on('error', () => {});
  });
}

test('server requires the key and blocks web pages', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());

  const health = await fetch(`${srv.base}/health`);
  assert.equal(health.status, 200);

  const noKey = await fetch(`${srv.base}/api/conversations`);
  assert.equal(noKey.status, 401, 'requests from this PC still need the key');

  const withKey = await fetch(`${srv.base}/api/conversations`, { headers: { Authorization: `Bearer ${TOKEN}` } });
  assert.equal(withKey.status, 200);

  const fromWebsite = await fetch(`${srv.base}/api/command`, {
    method: 'POST',
    headers: { Origin: 'https://evil.example', Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'text/plain' },
    body: JSON.stringify({ action: 'list_tabs' })
  });
  assert.equal(fromWebsite.status, 403);
  assert.equal(fromWebsite.headers.get('access-control-allow-origin'), null);
});

test('extension WebSocket must send the right key', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());

  const bad = await wsHello({ port: srv.port, origin: 'chrome-extension://abc', key: 'wrong' });
  assert.equal(bad.messages[0]?.type, 'auth_error');

  const web = await wsHello({ port: srv.port, origin: 'https://evil.example', key: TOKEN });
  assert.equal(web.upgraded, false);

  const good = await wsHello({ port: srv.port, origin: 'chrome-extension://abc', key: TOKEN });
  assert.equal(good.messages[0]?.type, 'welcome');
});

test('slash commands reply even when Chrome is disconnected', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());

  const res = await fetch(`${srv.base}/api/chat`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: '/tabs' })
  });
  const data = await res.json();
  assert.match(data.reply.text, /not connected/);
});

test('topic catalog: pick topics + sources, untick removes only catalog sources', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const api = (method, path, body) =>
    fetch(`${srv.base}${path}`, {
      method,
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    }).then((r) => r.json());

  const catalog = await api('GET', '/api/catalog');
  const movies = catalog.topics.find((x) => x.id === 'movies');
  assert.ok(movies.sources.length >= 3);

  await api('POST', '/api/sources', { url: 'https://my-own-site.example/feed' });
  const applied = await api('POST', '/api/catalog', { topics: ['movies'], sources: [movies.sources[0].url, movies.sources[1].url] });
  assert.equal(applied.added.length, 2);

  await api('POST', '/api/catalog', { topics: ['movies'], sources: [movies.sources[0].url] });
  const { sources } = await api('GET', '/api/sources');
  assert.deepEqual(sources.map((s) => s.name).sort(), [movies.sources[0].name, 'my-own-site.example'].sort());
  const after = await api('GET', '/api/catalog');
  assert.deepEqual(after.selectedTopics, ['movies']);
});
