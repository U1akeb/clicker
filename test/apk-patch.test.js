import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createApkPatch, indexApkBuffer } from '../server/apk-patch.js';

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));
const APK_PATH = path.join(ROOT_DIR, 'clicker.apk');

function applyPatchInJs(baseBuf, gzippedPatch) {
  const raw = zlib.gunzipSync(gzippedPatch);
  assert.equal(raw.subarray(0, 4).toString('ascii'), 'CPAT');
  assert.equal(raw.readUInt8(4), 1);
  const targetSha256 = raw.subarray(5, 37);
  const targetSize = Number(raw.readBigUInt64BE(37));

  const chunks = [];
  let ptr = 45;
  while (ptr < raw.length) {
    const op = raw.readUInt8(ptr++);
    if (op === 0x00) break;
    if (op === 0x01) {
      const baseOffset = Number(raw.readBigUInt64BE(ptr));
      const length = raw.readUInt32BE(ptr + 8);
      ptr += 12;
      chunks.push(baseBuf.subarray(baseOffset, baseOffset + length));
    } else if (op === 0x02) {
      const length = raw.readUInt32BE(ptr);
      ptr += 4;
      chunks.push(raw.subarray(ptr, ptr + length));
      ptr += length;
    } else {
      assert.fail(`Unknown opcode ${op}`);
    }
  }

  const out = Buffer.concat(chunks);
  assert.equal(out.length, targetSize);
  const actualSha = crypto.createHash('sha256').update(out).digest();
  assert.deepEqual(actualSha, targetSha256);
  return out;
}

test('APK delta patch reproduces identical APK and skips unchanged entries', async () => {
  const buf = await fs.readFile(APK_PATH);
  const index = indexApkBuffer(buf);
  assert.ok(index.entries.length > 10, 'Expected multiple ZIP entries in APK');

  // Simulate a base APK that has all entries except libapp.so (the one that changed)
  const partialClientEntries = index.entries.filter((e) => !e.name.includes('libapp.so'));
  const patch = createApkPatch(buf, index, partialClientEntries);

  assert.ok(patch.copiedBytes > buf.length * 0.5, 'Expected >50% of bytes copied from base APK');
  assert.ok(patch.patchBytes < buf.length * 0.5, 'Expected patch to be much smaller than full APK');

  const reconstructed = applyPatchInJs(buf, patch.patchBuffer);
  assert.equal(reconstructed.equals(buf), true);
});

