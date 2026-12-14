import { FrameDecoder, computeAcceptKey, encodeFrame } from './ws-codec.js';

const PING_MS = 15_000;
const STALE_MS = 40_000;

/**
 * Completes a WebSocket handshake on a raw upgrade socket and returns a small session object.
 * Used for the phone's live channels (screen, terminal). The caller has already checked the key.
 */
export function acceptWebSocket(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return null;
  }
  socket.setNoDelay(true);
  socket.setKeepAlive(true, 10_000);
  socket.write(
    ['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${computeAcceptKey(key)}`, '\r\n'].join('\r\n')
  );

  const decoder = new FrameDecoder();
  const handlers = { text: () => {}, binary: () => {}, close: () => {} };
  let closed = false;
  let lastSeen = Date.now();

  const close = () => {
    if (closed) return;
    closed = true;
    clearInterval(pinger);
    try {
      socket.end(encodeFrame(0x8));
    } catch {
      // already gone
    }
    socket.destroy();
    handlers.close();
  };

  const pinger = setInterval(() => {
    if (Date.now() - lastSeen > STALE_MS) return close();
    try {
      socket.write(encodeFrame(0x9));
    } catch {
      close();
    }
  }, PING_MS);

  socket.on('data', (chunk) => {
    lastSeen = Date.now();
    let frames;
    try {
      frames = decoder.push(chunk);
    } catch {
      return close();
    }
    for (const frame of frames) {
      if (frame.opcode === 0x8) return close();
      if (frame.opcode === 0x9) socket.write(encodeFrame(0xa, frame.payload));
      else if (frame.opcode === 0x1) handlers.text(frame.payload.toString('utf8'));
      else if (frame.opcode === 0x2) handlers.binary(frame.payload);
    }
  });
  socket.on('close', close);
  socket.on('error', close);

  return {
    get closed() {
      return closed;
    },
    /** Bytes waiting to be sent; use it to skip video frames on a slow connection. */
    get backlog() {
      return socket.writableLength;
    },
    sendText: (text) => !closed && socket.write(encodeFrame(0x1, text)),
    sendJson: (obj) => !closed && socket.write(encodeFrame(0x1, JSON.stringify(obj))),
    sendBinary: (buffer) => !closed && socket.write(encodeFrame(0x2, buffer)),
    onText: (fn) => (handlers.text = fn),
    onBinary: (fn) => (handlers.binary = fn),
    onClose: (fn) => (handlers.close = fn),
    close
  };
}
