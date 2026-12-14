import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeAcceptKey, encodeFrame, FrameDecoder } from '../server/ws-codec.js';

function maskFrame(opcode, text, fin = true) {
  const payload = Buffer.from(text, 'utf8');
  const mask = crypto.randomBytes(4);
  const len = payload.length;
  let header;

  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = (fin ? 0x80 : 0x00) | (opcode & 0x0f);
    header[1] = 0x80 | len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = (fin ? 0x80 : 0x00) | (opcode & 0x0f);
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = (fin ? 0x80 : 0x00) | (opcode & 0x0f);
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }

  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i += 1) {
    masked[i] = payload[i] ^ mask[i & 3];
  }

  return Buffer.concat([header, mask, masked]);
}

test('computeAcceptKey matches RFC 6455 example', () => {
  const accept = computeAcceptKey('dGhlIHNhbXBsZSBub25jZQ==');
  assert.equal(accept, 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=');
});

test('encodeFrame and FrameDecoder roundtrip small, medium, and large payloads', () => {
  const decoder = new FrameDecoder();
  for (const size of [5, 500, 70000]) {
    const msg = 'A'.repeat(size);
    const frame = encodeFrame(0x1, msg);
    const decoded = decoder.push(frame);
    assert.equal(decoded.length, 1);
    assert.equal(decoded[0].opcode, 0x1);
    assert.equal(decoded[0].payload.toString('utf8'), msg);
  }
});

test('FrameDecoder handles masked, fragmented, and partial-chunk frames with interleaved ping', () => {
  const decoder = new FrameDecoder();
  const part1 = maskFrame(0x1, 'Hello, ', false);
  const ping = maskFrame(0x9, 'hb', true);
  const part2 = maskFrame(0x0, 'Clicker!', true);

  const combined = Buffer.concat([part1, ping, part2]);
  const frames = [];
  for (let i = 0; i < combined.length; i += 3) {
    frames.push(...decoder.push(combined.subarray(i, i + 3)));
  }

  assert.equal(frames.length, 2);
  assert.equal(frames[0].opcode, 0x9);
  assert.equal(frames[0].payload.toString('utf8'), 'hb');
  assert.equal(frames[1].opcode, 0x1);
  assert.equal(frames[1].payload.toString('utf8'), 'Hello, Clicker!');
});

test('Server WebSocket upgrade and command roundtrip', async () => {
  const port = 3987;
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, ['server/server.js'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: {
      ...process.env,
      CLICKER_PORT: String(port),
      CLICKER_AUTH_TOKEN: 'ws-test-key',
      CLICKER_DISABLE_SCHEDULER: '1',
      CLICKER_HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'clicker-ws-'))
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Server failed to start in time')), 4000);
      child.stdout.on('data', (d) => {
        if (d.toString().includes('Listening on')) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.stderr.on('data', (d) => {
        clearTimeout(timer);
        reject(new Error(d.toString()));
      });
    });

    const healthBeforeRes = await fetch(`http://127.0.0.1:${port}/health`);
    const healthBefore = await healthBeforeRes.json();
    assert.equal(healthBefore.ok, true);
    assert.equal(healthBefore.connected, false);

    // Connect a mock WebSocket extension client
    const socket = net.createConnection({ host: '127.0.0.1', port });
    const wsKey = crypto.randomBytes(16).toString('base64');
    const decoder = new FrameDecoder();

    await new Promise((resolve, reject) => {
      socket.once('error', reject);
      socket.once('connect', () => {
        socket.write(
          [
            'GET /ws HTTP/1.1',
            `Host: 127.0.0.1:${port}`,
            'Upgrade: websocket',
            'Connection: Upgrade',
            `Sec-WebSocket-Key: ${wsKey}`,
            'Sec-WebSocket-Version: 13',
            '\r\n'
          ].join('\r\n')
        );
      });
      socket.once('data', (chunk) => {
        const str = chunk.toString('utf8');
        assert.match(str, /101 Switching Protocols/);
        assert.ok(str.includes(computeAcceptKey(wsKey)));
        resolve();
      });
    });

    socket.write(maskFrame(0x1, JSON.stringify({ type: 'hello', agent: 'test', version: '0.1.0', key: 'ws-test-key' })));
    await new Promise((r) => setTimeout(r, 30));

    const healthDuringRes = await fetch(`http://127.0.0.1:${port}/health`);
    const healthDuring = await healthDuringRes.json();
    assert.equal(healthDuring.connected, true);

    socket.on('data', (chunk) => {
      const frames = decoder.push(chunk);
      for (const frame of frames) {
        if (frame.opcode === 0x1) {
          const msg = JSON.parse(frame.payload.toString('utf8'));
          if (msg.type === 'command') {
            socket.write(
              maskFrame(
                0x1,
                JSON.stringify({ type: 'response', id: msg.id, ok: true, result: { pong: msg.action } })
              )
            );
          }
        }
      }
    });

    const cmdHttpRes = await fetch(`http://127.0.0.1:${port}/api/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ws-test-key' },
      body: JSON.stringify({ action: 'list_tabs', params: {} })
    });
    const cmdRes = await cmdHttpRes.json();

    assert.equal(cmdRes.ok, true);
    assert.deepEqual(cmdRes.result, { pong: 'list_tabs' });

    const batchHttpRes = await fetch(`http://127.0.0.1:${port}/api/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ws-test-key' },
      body: JSON.stringify({ steps: [{ action: 'click', params: {} }] })
    });
    const batchRes = await batchHttpRes.json();
    assert.equal(batchRes.ok, true);
    assert.deepEqual(batchRes.result, { pong: 'batch' });

    socket.destroy();
  } finally {
    child.kill('SIGTERM');
  }
});
