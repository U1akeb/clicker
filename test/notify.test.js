import test from 'node:test';
import assert from 'node:assert/strict';
import { decryptAlert, encryptAlert } from '../server/notify.js';

test('alerts are encrypted with the Pocket PC key and only that key opens them', () => {
  const payload = { kind: 'approval', id: 'a1', title: 'Your agent needs your OK', body: 'Send the email to Hana' };
  const sealed = encryptAlert(payload, 'secret-key');
  assert.match(sealed, /^pp1:[A-Za-z0-9+/=]+$/);
  assert.ok(!sealed.includes('Hana'));
  assert.deepEqual(decryptAlert(sealed, 'secret-key'), payload);
  assert.throws(() => decryptAlert(sealed, 'wrong-key'));
});

test('a whole briefing can be sealed for the phone and opened with the same key', async () => {
  const { encryptBlob, decryptBlob } = await import('../server/notify.js');
  const briefing = { id: '2026-12-15_080000', headline: 'Big AI day', stories: Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, title: `Story ${i}`, summary: 'x'.repeat(400) })) };
  const sealed = encryptBlob(briefing, 'secret-key');
  assert.match(sealed, /^pp1z:/);
  assert.ok(sealed.length < JSON.stringify(briefing).length, 'compressed');
  assert.deepEqual(decryptBlob(sealed, 'secret-key'), briefing);
  assert.throws(() => decryptBlob(sealed, 'other-key'));
});
