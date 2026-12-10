import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import zlib from 'node:zlib';

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

/**
 * Parses an APK (ZIP) buffer and returns its raw local-entry byte ranges with SHA-256 hashes.
 * Each entry covers [localHeaderOffset, localHeaderOffset + recordLength).
 */
export function indexApkBuffer(buf) {
  // Find End of Central Directory (search backwards from end, max comment 65535 + 22)
  const minOffset = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid APK: EOCD signature not found.');
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  const entries = [];
  let ptr = cdOffset;
  for (let idx = 0; idx < totalEntries; idx++) {
    if (ptr + 46 > buf.length || buf.readUInt32LE(ptr) !== CD_SIG) {
      throw new Error(`Invalid APK: Central Directory entry ${idx} corrupt.`);
    }
    const flags = buf.readUInt16LE(ptr + 8);
    const compressedSize = buf.readUInt32LE(ptr + 20);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localHeaderOffset = buf.readUInt32LE(ptr + 42);
    const name = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8');

    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== LFH_SIG) {
      throw new Error(`Invalid APK: Local File Header for ${name} corrupt.`);
    }
    const lfhNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lfhExtraLen = buf.readUInt16LE(localHeaderOffset + 28);

    let dataDescLen = 0;
    if ((flags & 0x0008) !== 0) {
      const afterData = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen + compressedSize;
      // Optional 4-byte signature 0x08074b50 + 12 bytes, or 12 bytes
      if (afterData + 16 <= buf.length && buf.readUInt32LE(afterData) === 0x08074b50) {
        dataDescLen = 16;
      } else {
        dataDescLen = 12;
      }
    }

    const recordLength = 30 + lfhNameLen + lfhExtraLen + compressedSize + dataDescLen;
    const sha256 = crypto
      .createHash('sha256')
      .update(buf.subarray(localHeaderOffset, localHeaderOffset + recordLength))
      .digest('hex');

    entries.push({
      name,
      offset: localHeaderOffset,
      length: recordLength,
      sha256
    });

    ptr += 46 + nameLen + extraLen + commentLen;
  }

  entries.sort((a, b) => a.offset - b.offset);
  const apkSha256 = crypto.createHash('sha256').update(buf).digest('hex');
  return { entries, apkSha256, totalSize: buf.length };
}

/**
 * Generates a gzipped CPAT binary patch transforming a client's base.apk into targetBuf.
 * clientEntries: Array<{ sha256: string, offset: number, length: number }>
 */
export function createApkPatch(targetBuf, targetIndex, clientEntries) {
  const clientBySha = new Map();
  for (const e of clientEntries) {
    if (e && typeof e.sha256 === 'string' && Number.isFinite(e.offset) && Number.isFinite(e.length) && e.length > 0) {
      if (!clientBySha.has(e.sha256)) {
        clientBySha.set(e.sha256, { offset: e.offset, length: e.length });
      }
    }
  }

  const ops = [];
  let cursor = 0;
  let copiedBytes = 0;

  const pushData = (start, end) => {
    if (end <= start) return;
    const prev = ops[ops.length - 1];
    if (prev && prev.type === 'DATA' && prev.end === start) {
      prev.end = end;
    } else {
      ops.push({ type: 'DATA', start, end });
    }
  };

  const pushCopy = (baseOffset, length) => {
    if (length <= 0) return;
    copiedBytes += length;
    const prev = ops[ops.length - 1];
    if (prev && prev.type === 'COPY' && prev.baseOffset + prev.length === baseOffset) {
      prev.length += length;
    } else {
      ops.push({ type: 'COPY', baseOffset, length });
    }
  };

  for (const entry of targetIndex.entries) {
    if (entry.offset < cursor) continue;
    const match = clientBySha.get(entry.sha256);
    if (match && match.length === entry.length) {
      if (entry.offset > cursor) {
        pushData(cursor, entry.offset);
      }
      pushCopy(match.offset, entry.length);
      cursor = entry.offset + entry.length;
    }
  }

  if (cursor < targetBuf.length) {
    pushData(cursor, targetBuf.length);
  }

  // Encode CPAT binary stream:
  // Header: "CPAT" (4) + version=1 (1) + targetSha256 (32) + targetSize uint64_be (8) = 45 bytes
  const chunks = [];
  const header = Buffer.alloc(45);
  header.write('CPAT', 0, 'ascii');
  header.writeUInt8(1, 4);
  Buffer.from(targetIndex.apkSha256, 'hex').copy(header, 5);
  header.writeBigUInt64BE(BigInt(targetBuf.length), 37);
  chunks.push(header);

  for (const op of ops) {
    if (op.type === 'COPY') {
      const rec = Buffer.alloc(13);
      rec.writeUInt8(0x01, 0);
      rec.writeBigUInt64BE(BigInt(op.baseOffset), 1);
      rec.writeUInt32BE(op.length, 9);
      chunks.push(rec);
    } else {
      const len = op.end - op.start;
      const recHeader = Buffer.alloc(5);
      recHeader.writeUInt8(0x02, 0);
      recHeader.writeUInt32BE(len, 1);
      chunks.push(recHeader, targetBuf.subarray(op.start, op.end));
    }
  }

  chunks.push(Buffer.from([0x00]));
  const rawPatch = Buffer.concat(chunks);
  const gzipped = zlib.gzipSync(rawPatch, { level: 6 });

  return {
    patchBuffer: gzipped,
    targetSha256: targetIndex.apkSha256,
    targetSize: targetBuf.length,
    copiedBytes,
    patchBytes: gzipped.length
  };
}

// Simple mtime-keyed cache so repeated patch requests don't re-hash the APK.
const apkCache = new Map();

export async function loadApkWithIndex(apkPath) {
  const stat = await fs.stat(apkPath);
  const cached = apkCache.get(apkPath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached;
  }
  const buffer = await fs.readFile(apkPath);
  const index = indexApkBuffer(buffer);
  const entry = { mtimeMs: stat.mtimeMs, size: stat.size, buffer, index };
  apkCache.set(apkPath, entry);
  return entry;
}

