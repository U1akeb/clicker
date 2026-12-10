import crypto from 'node:crypto';

const WS_MAGIC_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/**
 * Compute RFC 6455 Sec-WebSocket-Accept header value.
 */
export function computeAcceptKey(secWebSocketKey) {
  return crypto
    .createHash('sha1')
    .update(`${secWebSocketKey}${WS_MAGIC_GUID}`)
    .digest('base64');
}

/**
 * Encode an unmasked server-to-client WebSocket frame.
 */
export function encodeFrame(opcode, payload = Buffer.alloc(0)) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
  const len = data.length;
  let header;

  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }

  return Buffer.concat([header, data]);
}

/**
 * Stateful WebSocket frame decoder supporting fragmented messages and large frames.
 */
export class FrameDecoder {
  constructor() {
    this.buffer = Buffer.alloc(0);
    this.fragmentOpcode = null;
    this.fragmentChunks = [];
  }

  push(chunk) {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    const frames = [];

    while (this.buffer.length >= 2) {
      const firstByte = this.buffer[0];
      const secondByte = this.buffer[1];
      const fin = (firstByte & 0x80) !== 0;
      const opcode = firstByte & 0x0f;
      const masked = (secondByte & 0x80) !== 0;
      let payloadLen = secondByte & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < 4) break;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) break;
        const bigLen = this.buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(Number.MAX_SAFE_INTEGER)) {
          throw new Error('WebSocket frame exceeds max safe length.');
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      if (this.buffer.length < offset + maskLen + payloadLen) {
        break;
      }

      let payload = this.buffer.subarray(offset + maskLen, offset + maskLen + payloadLen);
      if (masked) {
        const mask = this.buffer.subarray(offset, offset + 4);
        const unmasked = Buffer.allocUnsafe(payloadLen);
        for (let i = 0; i < payloadLen; i += 1) {
          unmasked[i] = payload[i] ^ mask[i & 3];
        }
        payload = unmasked;
      } else {
        payload = Buffer.from(payload);
      }

      this.buffer = this.buffer.subarray(offset + maskLen + payloadLen);

      // Control frames (ping/pong/close) can arrive between fragments.
      if (opcode >= 0x8) {
        frames.push({ opcode, payload });
        continue;
      }

      if (opcode !== 0x0) {
        this.fragmentOpcode = opcode;
        this.fragmentChunks = [payload];
      } else {
        this.fragmentChunks.push(payload);
      }

      if (fin) {
        const fullPayload =
          this.fragmentChunks.length === 1
            ? this.fragmentChunks[0]
            : Buffer.concat(this.fragmentChunks);
        frames.push({ opcode: this.fragmentOpcode ?? 0x1, payload: fullPayload });
        this.fragmentOpcode = null;
        this.fragmentChunks = [];
      }
    }

    return frames;
  }
}

