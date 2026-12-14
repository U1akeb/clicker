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
