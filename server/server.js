import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FrameDecoder, computeAcceptKey, encodeFrame } from './ws-codec.js';
import {
  appendChatMessage,
  createConversation,
  deleteConversation,
  ensureAuthToken,
  listConversations,
  readChatStore,
  resolveApprovalMessage,
  verifyBearerToken
} from './chat-store.js';
import { ALLOWED_APPS, launchAllowedApp } from './launcher.js';
import { createApkPatch, loadApkWithIndex } from './apk-patch.js';

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));
const APK_PATH = path.join(ROOT_DIR, 'clicker.apk');
const APKS_DIR = path.join(ROOT_DIR, 'apks');
const PUBSPEC_PATH = path.join(ROOT_DIR, 'mobile', 'pubspec.yaml');

const ALLOWED_ABIS = new Set(['arm64-v8a', 'armeabi-v7a', 'x86_64']);

async function resolveApkPath(abi) {
  if (abi && ALLOWED_ABIS.has(abi)) {
    const abiPath = path.join(APKS_DIR, `clicker-${abi}.apk`);
    try {
      await fs.access(abiPath);
      return abiPath;
    } catch {
      // Fallback to default clicker.apk
    }
  }
  return APK_PATH;
}

const HOST = process.env.CLICKER_HOST || '0.0.0.0';
const PORT = Number(process.env.CLICKER_PORT || 3847);
const COMMAND_TIMEOUT_MS = Number(process.env.CLICKER_TIMEOUT_MS || 30000);
const PING_INTERVAL_MS = 12000;
const STALE_TIMEOUT_MS = 28000;

async function triggerAntigravityRemoteTurn(userMsg) {
  const lsAddress = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN;
  const projectId = process.env.ANTIGRAVITY_PROJECT_ID;
  if (!lsAddress || !csrfToken) {
    await appendChatMessage({
      role: 'system',
      text: 'Auto-reply unavailable: ANTIGRAVITY_LS_ADDRESS / ANTIGRAVITY_CSRF_TOKEN not set in server environment.'
    });
    return;
  }

  const history = (await readChatStore(undefined, userMsg.conversationId))
    .slice(-8)
    .map((m) => `${m.role}: ${m.text}`)
    .join('\n');

  const convIdFlag = userMsg.conversationId
    ? `"conversationId": "${userMsg.conversationId}", `
    : '';

  const promptText = [
    'You are handling a remote message sent from the user\'s Clicker mobile app.',
    `Clicker workspace: /home/ulakeb/learn/clicker (CLI: ./bin/clicker, bridge: http://127.0.0.1:${PORT}).`,
    '',
    'Recent mobile chat:',
    history,
    '',
    `Latest user message: ${userMsg.text}`,
    '',
    'Instructions:',
    '1. Complete the user\'s request (you can run commands or control Chrome via Clicker if asked).',
    '2. When done (or if blocked/need input), you MUST send your reply back to the user\'s phone by running:',
    `   curl -sS -X POST http://127.0.0.1:${PORT}/api/chat/reply -H 'Content-Type: application/json' -d '{${convIdFlag}"text": "<your concise reply>"}'`,
    '3. Keep the reply concise and readable on a phone screen.'
  ].join('\n');

  const payload = {
    title: `Mobile: ${userMsg.text.slice(0, 48)}`,
    tags: ['clicker-remote'],
    model: 'flash',
    prompt: [{ text: promptText }]
  };
  if (projectId) payload.projectId = projectId;

  const response = await fetch(`http://${lsAddress}/product.v1.ConversationService/CreateConversation`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1',
      'x-antigravity-csrf-token': csrfToken
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw new Error(`ConversationService HTTP ${response.status}: ${bodyText}`);
  }
}

let authToken = '';
let activeClient = null;
const pending = new Map();

function isLoopbackAddress(addr = '') {
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function isAuthorized(req, url) {
  const hasProxyHeaders = Boolean(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']);
  const requireToken = process.env.CLICKER_REQUIRE_TOKEN === '1';
  if (!requireToken && !hasProxyHeaders && isLoopbackAddress(req.socket?.remoteAddress)) {
    return true;
  }
  if (url?.pathname === '/apk' && url.searchParams.get('token')) {
    return verifyBearerToken(`Bearer ${url.searchParams.get('token')}`, authToken);
  }
  return verifyBearerToken(req.headers.authorization || '', authToken);
}

function sendJson(res, statusCode, body) {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload)
  });
  res.end(payload);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 4 * 1024 * 1024) {
        reject(new Error('Request body too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(new Error(`Invalid JSON body: ${err.message}`));
      }
    });
    req.on('error', reject);
  });
}

function rejectAllPending(reason) {
  for (const [id, entry] of pending.entries()) {
    clearTimeout(entry.timer);
    entry.reject(new Error(reason));
    pending.delete(id);
  }
}

function sendCommandOverClient(client, id, action, params) {
  const frame = encodeFrame(0x1, JSON.stringify({ type: 'command', id, action, params }));
  client.socket.write(frame);
}

function dispatchToExtension(action, params = {}) {
  if (!activeClient || activeClient.socket.destroyed) {
    return Promise.reject(
      new Error(
        'Clicker Chrome extension is not connected. Load the unpacked extension and open the Clicker Side Panel in Chrome.'
      )
    );
  }

  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Clicker command "${action}" timed out after ${COMMAND_TIMEOUT_MS}ms.`));
    }, COMMAND_TIMEOUT_MS);

    pending.set(id, { resolve, reject, timer, action, params });
    sendCommandOverClient(activeClient, id, action, params);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === 'GET' && url.pathname === '/health') {
    sendJson(res, 200, {
      ok: true,
      connected: Boolean(activeClient && !activeClient.socket.destroyed),
      agent: activeClient?.info || null
    });
    return;
  }

  if (!isAuthorized(req, url)) {
    sendJson(res, 401, { ok: false, error: 'Unauthorized: valid Bearer token required.' });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/screenshot') {
    try {
      const result = await dispatchToExtension('screenshot', {});
      sendJson(res, 200, { ok: true, result });
    } catch (err) {
      const status = err.message.includes('not connected') ? 503 : 500;
      sendJson(res, status, { ok: false, error: err.message });
    }
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/app-version') {
    try {
      const abi = url.searchParams.get('abi') || '';
      const targetApk = await resolveApkPath(abi);
      const pubspec = await fs.readFile(PUBSPEC_PATH, 'utf8');
      const match = pubspec.match(/^version:\s*([^\s+#]+)\+(\d+)/m);
      const versionName = match ? match[1] : '1.0.0';
      const versionCode = match ? Number(match[2]) : 1;
      let apkStat = null;
      try {
        apkStat = await fs.stat(targetApk);
      } catch {
        apkStat = null;
      }
      sendJson(res, 200, {
        ok: true,
        versionName,
        versionCode,
        apkAvailable: Boolean(apkStat),
        patchSupported: true,
        sizeBytes: apkStat ? apkStat.size : 0,
        updatedAt: apkStat ? apkStat.mtime.toISOString() : null
      });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err.message });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/app-patch') {
    try {
      const body = await readJsonBody(req);
      const abi = typeof body.abi === 'string' ? body.abi : '';
      const clientEntries = Array.isArray(body.entries) ? body.entries : [];
      const targetApk = await resolveApkPath(abi);
      const { buffer, index } = await loadApkWithIndex(targetApk);
      const patch = createApkPatch(buffer, index, clientEntries);
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': patch.patchBuffer.length,
        'X-Target-Size': String(patch.targetSize),
        'X-Target-Sha256': patch.targetSha256,
        'X-Copied-Bytes': String(patch.copiedBytes),
        'X-Patch-Bytes': String(patch.patchBytes),
        'Access-Control-Allow-Origin': '*'
      });
      res.end(patch.patchBuffer);
    } catch (err) {
      const status = err.code === 'ENOENT' ? 404 : 500;
      sendJson(res, status, { ok: false, error: err.message });
    }
    return;
  }

  if (req.method === 'GET' && url.pathname === '/apk') {
    try {
      const abi = url.searchParams.get('abi') || '';
      const targetApk = await resolveApkPath(abi);
      const stat = await fs.stat(targetApk);
      res.writeHead(200, {
        'Content-Type': 'application/vnd.android.package-archive',
        'Content-Length': stat.size,
        'Content-Disposition': 'attachment; filename="clicker.apk"',
        'Access-Control-Allow-Origin': '*'
      });
      fsSync.createReadStream(targetApk).pipe(res);
    } catch {
      sendJson(res, 404, { ok: false, error: 'clicker.apk not found on server.' });
    }
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/conversations') {
    const data = await listConversations();
    sendJson(res, 200, { ok: true, ...data });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/conversations') {
    try {
      const body = await readJsonBody(req);
      const conv = await createConversation(String(body.title || 'New Chat').trim() || 'New Chat');
      sendJson(res, 200, { ok: true, conversation: conv });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err.message });
    }
    return;
  }

  if (req.method === 'DELETE' && url.pathname.startsWith('/api/conversations/')) {
    try {
      const id = decodeURIComponent(url.pathname.slice('/api/conversations/'.length));
      const result = await deleteConversation(id);
      sendJson(res, 200, { ok: true, ...result });
    } catch (err) {
      sendJson(res, 404, { ok: false, error: err.message });
    }
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/chat') {
    const conversationId = url.searchParams.get('conversationId') || null;
    const listData = await listConversations();
    const activeId = conversationId || listData.activeConversationId;
    const messages = await readChatStore(undefined, activeId);
    sendJson(res, 200, {
      ok: true,
      conversationId: activeId,
      connected: Boolean(activeClient && !activeClient.socket.destroyed),
      messages
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/chat') {
    try {
      const body = await readJsonBody(req);
      const text = String(body.text || '').trim();
      const conversationId = body.conversationId ? String(body.conversationId) : null;
      if (!text) {
        sendJson(res, 400, { ok: false, error: 'Missing "text" field.' });
        return;
      }
      const userMsg = await appendChatMessage({ role: 'user', text, status: 'queued', conversationId });
      let autoReply = null;

      // Built-in instant slash commands from mobile
      if (text === '/status') {
        const connected = Boolean(activeClient && !activeClient.socket.destroyed);
        autoReply = await appendChatMessage({
          conversationId: userMsg.conversationId,
          role: 'assistant',
          text: `Clicker server is online. Chrome extension: ${connected ? 'Connected' : 'Disconnected'}.`
        });
      } else if (text === '/tabs' && activeClient && !activeClient.socket.destroyed) {
        const tabs = await dispatchToExtension('list_tabs', {});
        const summary = tabs.map((t) => `• [${t.id}] ${t.title || t.url}`).join('\n');
        autoReply = await appendChatMessage({
          conversationId: userMsg.conversationId,
          role: 'assistant',
          text: summary || 'No open Chrome tabs.'
        });
      } else if (text === '/screenshot' && activeClient && !activeClient.socket.destroyed) {
        const shot = await dispatchToExtension('screenshot', {});
        autoReply = await appendChatMessage({
          conversationId: userMsg.conversationId,
          role: 'assistant',
          text: `Screenshot of ${shot.title || shot.url}`,
          imageBase64: shot.dataUrl.replace(/^data:image\/png;base64,/, '')
        });
      } else if (text === '/apps') {
        autoReply = await appendChatMessage({
          conversationId: userMsg.conversationId,
          role: 'assistant',
          text: `Launchable apps: ${Object.keys(ALLOWED_APPS).join(', ')}\nUsage: /open antigravity`
        });
      } else if (/^\/open(?:\s+(.+))?$/i.test(text)) {
        const match = text.match(/^\/open(?:\s+(.+))?$/i);
        const target = (match?.[1] || '').trim();
        if (!target) {
          autoReply = await appendChatMessage({
            conversationId: userMsg.conversationId,
            role: 'assistant',
            text: `Usage: /open <app>\nSupported: ${Object.keys(ALLOWED_APPS).join(', ')}`
          });
        } else {
          try {
            const launched = launchAllowedApp(target);
            autoReply = await appendChatMessage({
              conversationId: userMsg.conversationId,
              role: 'assistant',
              text: `Launched ${launched.label} on your PC (pid ${launched.pid ?? 'started'}).`
            });
          } catch (err) {
            autoReply = await appendChatMessage({
              conversationId: userMsg.conversationId,
              role: 'assistant',
              text: err.message
            });
          }
        }
      } else if (!text.startsWith('/')) {
        triggerAntigravityRemoteTurn(userMsg).catch(async (err) => {
          await appendChatMessage({
            conversationId: userMsg.conversationId,
            role: 'system',
            text: `Failed to start Antigravity agent: ${err.message}`
          }).catch(() => {});
        });
      }

      sendJson(res, 200, { ok: true, conversationId: userMsg.conversationId, message: userMsg, reply: autoReply });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err.message });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/chat/reply') {
    try {
      const body = await readJsonBody(req);
      const msg = await appendChatMessage({
        conversationId: body.conversationId ? String(body.conversationId) : null,
        role: body.role || 'assistant',
        text: body.text || '',
        approval: body.approval || null,
        imageBase64: body.imageBase64 || null
      });
      sendJson(res, 200, { ok: true, message: msg });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err.message });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/chat/approve') {
    try {
      const body = await readJsonBody(req);
      if (!body.id) {
        sendJson(res, 400, { ok: false, error: 'Missing approval "id".' });
        return;
      }
      const resData = await resolveApprovalMessage(body.id, Boolean(body.approved));
      sendJson(res, 200, { ok: true, ...resData });
    } catch (err) {
      sendJson(res, 404, { ok: false, error: err.message });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/launch') {
    try {
      const body = await readJsonBody(req);
      const launched = launchAllowedApp(body.app || '');
      sendJson(res, 200, { ok: true, ...launched });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/command') {
    try {
      const body = await readJsonBody(req);
      if (!body.action) {
        sendJson(res, 400, { ok: false, error: 'Missing "action" field.' });
        return;
      }
      const result = await dispatchToExtension(body.action, body.params || {});
      sendJson(res, 200, { ok: true, result });
    } catch (err) {
      const status = err.message.includes('not connected') ? 503 : 500;
      sendJson(res, status, { ok: false, error: err.message });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/batch') {
    try {
      const body = await readJsonBody(req);
      if (!Array.isArray(body.steps) || body.steps.length === 0) {
        sendJson(res, 400, { ok: false, error: 'Missing non-empty "steps" array.' });
        return;
      }
      const result = await dispatchToExtension('batch', {
        tabId: body.tabId,
        steps: body.steps
      });
      sendJson(res, 200, { ok: true, result });
    } catch (err) {
      const status = err.message.includes('not connected') ? 503 : 500;
      sendJson(res, status, { ok: false, error: err.message });
    }
    return;
  }

  sendJson(res, 404, { ok: false, error: 'Not found' });
});

server.on('upgrade', (req, socket) => {
  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);
  const key = req.headers['sec-websocket-key'];
  if (url.pathname !== '/ws' || !key) {
    socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    socket.destroy();
    return;
  }

  socket.setKeepAlive(true, 10000);
  socket.setNoDelay(true);

  const accept = computeAcceptKey(key);
  socket.write(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '\r\n'
    ].join('\r\n')
  );

  const previousClient = activeClient;
  const client = {
    socket,
    decoder: new FrameDecoder(),
    info: null,
    lastSeen: Date.now(),
    pingTimer: null
  };
  activeClient = client;

  if (previousClient && previousClient.socket !== socket) {
    clearInterval(previousClient.pingTimer);
    try {
      previousClient.socket.destroy();
    } catch {
      // Ignore stale cleanup errors
    }
    // Re-dispatch any in-flight commands that may have been written to a dead socket.
    for (const [id, entry] of pending.entries()) {
      sendCommandOverClient(client, id, entry.action, entry.params);
    }
  }

  client.pingTimer = setInterval(() => {
    if (client.socket.destroyed) {
      clearInterval(client.pingTimer);
      return;
    }
    if (Date.now() - client.lastSeen > STALE_TIMEOUT_MS) {
      clearInterval(client.pingTimer);
      client.socket.destroy();
      return;
    }
    try {
      client.socket.write(encodeFrame(0x9));
      client.socket.write(encodeFrame(0x1, JSON.stringify({ type: 'ping', ts: Date.now() })));
    } catch {
      clearInterval(client.pingTimer);
      client.socket.destroy();
    }
  }, PING_INTERVAL_MS);

  console.log(`[clicker-server] Chrome extension connected (${new Date().toISOString()})`);

  socket.on('data', (chunk) => {
    client.lastSeen = Date.now();
    let frames;
    try {
      frames = client.decoder.push(chunk);
    } catch (err) {
      console.error('[clicker-server] Frame decode error:', err.message);
      socket.destroy();
      return;
    }

    for (const frame of frames) {
      if (frame.opcode === 0x8) {
        clearInterval(client.pingTimer);
        socket.end(encodeFrame(0x8));
        socket.destroy();
        return;
      }
      if (frame.opcode === 0x9) {
        socket.write(encodeFrame(0xA, frame.payload));
        continue;
      }
      if (frame.opcode === 0xA) {
        continue;
      }
      if (frame.opcode !== 0x1) {
        continue;
      }

      let msg;
      try {
        msg = JSON.parse(frame.payload.toString('utf8'));
      } catch {
        continue;
      }

      if (msg.type === 'hello') {
        client.info = { agent: msg.agent, version: msg.version, connectedAt: new Date().toISOString() };
      } else if (msg.type === 'ping') {
        socket.write(encodeFrame(0x1, JSON.stringify({ type: 'pong', ts: Date.now() })));
      } else if (msg.type === 'response' && msg.id) {
        const entry = pending.get(msg.id);
        if (!entry) continue;
        clearTimeout(entry.timer);
        pending.delete(msg.id);
        if (msg.ok) {
          entry.resolve(msg.result);
        } else {
          entry.reject(new Error(msg.error || 'Extension command failed.'));
        }
      }
    }
  });

  socket.on('close', () => {
    clearInterval(client.pingTimer);
    if (activeClient === client) {
      activeClient = null;
      rejectAllPending('Chrome extension disconnected.');
      console.log(`[clicker-server] Chrome extension disconnected (${new Date().toISOString()})`);
    }
  });

  socket.on('error', () => {
    clearInterval(client.pingTimer);
    if (activeClient === client) {
      activeClient = null;
      rejectAllPending('Chrome extension socket error.');
    }
  });
});

authToken = await ensureAuthToken();
server.listen(PORT, HOST, () => {
  console.log(`[clicker-server] Listening on http://${HOST}:${PORT} (WebSocket ws://${HOST}:${PORT}/ws)`);
});
