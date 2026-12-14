import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeQr, renderQrTerminal } from '../lib/qr.js';

test('encodeQr picks the smallest version and draws finder patterns', () => {
  assert.equal(encodeQr('hi').length, 21);
  const m = encodeQr(`clicker://pair?u=${encodeURIComponent('https://pc.example.com')}&k=${'a'.repeat(48)}`);
  assert.ok(m.length > 21 && (m.length - 17) % 4 === 0);
  for (const [x, y] of [[0, 0], [m.length - 7, 0], [0, m.length - 7]]) {
    assert.equal(m[y][x], true);
    assert.equal(m[y + 1][x + 1], false);
    assert.equal(m[y + 3][x + 3], true);
  }
  assert.throws(() => encodeQr('x'.repeat(400)), /too long/);
  assert.match(renderQrTerminal(m), /█/);
});
