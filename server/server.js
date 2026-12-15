import './net-setup.js';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FrameDecoder, computeAcceptKey, encodeFrame } from './ws-codec.js';
import {
  appendChatMessage,
  createConversation,
  deleteConversation,
  listConversations,
  readChatStore,
  findApproval,
  resolveApprovalMessage,
  updateChatMessage
} from './chat-store.js';
import { ensureAlertsTopic, notifyPhone } from './notify.js';
import { ensureAuthToken, loadConfig, saveConfig, verifyBearerToken, verifyToken } from './config.js';
import { CATALOG } from './briefings/catalog.js';
import { ensureBeaconTopic, startBeacon } from './beacon.js';
import { closeApp, findAppByName, iconPath, launchApp, listApps, runningApps } from './desktop/apps.js';
import { screenHub } from './desktop/screen.js';
import { activateWindow, closeWindow, listWindows } from './desktop/windows.js';
import { openTerminal } from './desktop/terminal.js';
import { acceptWebSocket } from './ws-session.js';
import { execFile } from 'node:child_process';
import { describeAgent, enqueueAgentTurn, runAgentTurn } from './agents.js';
import {
  briefingSettings,
  briefingStatus,
  formatBriefingForChat,
  nextRunTime,
  runBriefing,
  startBriefingScheduler
} from './briefings/index.js';
import {
  addFeedback,
  addSource,
  getBriefing,
  listBriefings,
  listSources,
  loadState,
  removeSource,
  updateSource
} from './briefings/store.js';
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

const config = await loadConfig();
const HOST = process.env.CLICKER_HOST || config.server.host;
const PORT = Number(process.env.CLICKER_PORT || config.server.port);
const COMMAND_TIMEOUT_MS = Number(process.env.CLICKER_TIMEOUT_MS || 30000);
const PING_INTERVAL_MS = 12000;
const STALE_TIMEOUT_MS = 28000;
const WS_AUTH_TIMEOUT_MS = 5000;

function isExtensionConnected() {
  return Boolean(activeClient && !activeClient.socket.destroyed);
}

async function handleAgentTurn(userMsg) {
  const conversationId = userMsg.conversationId;
  await updateChatMessage(userMsg.id, { status: 'running' });
  try {
    const history = await readChatStore(undefined, conversationId);
    // Re-read config each turn so `clicker agent set ...` works without a restart.
    const { agent } = await loadConfig();
    const { reply } = await runAgentTurn({
      agent,
      userMsg,
      history: history.filter((m) => m.id !== userMsg.id),
      serverUrl: `http://127.0.0.1:${PORT}`,
      token: authToken
    });
    if (reply) {
      await appendChatMessage({ conversationId, role: 'assistant', text: reply });
    }
    await updateChatMessage(userMsg.id, { status: 'done' });
  } catch (err) {
    await updateChatMessage(userMsg.id, { status: 'failed' }).catch(() => {});
    await appendChatMessage({ conversationId, role: 'system', text: err.message }).catch(() => {});
  }
}

let authToken = '';
let activeClient = null;
const pending = new Map();

// Browsers always send Origin; only our own Chrome extension may talk to the server from a browser.
// The phone app and CLI send no Origin header.
function isAllowedOrigin(origin) {
  return !origin || origin.startsWith('chrome-extension://');
}

function isAuthorized(req) {
  return verifyBearerToken(req.headers.authorization || '', authToken);
}

// Serves a file or buffer with HTTP Range support, so an interrupted download can continue where it stopped.
// If-Range carries the ETag the client saw: when the file changed meanwhile, the whole file is sent again.
function parseRange(header, size) {
  const m = /^bytes=(\d+)-(\d*)$/.exec(header || '');
  if (!m) return null;
  const start = Number(m[1]);
  const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (start >= size || start > end) return 'invalid';
  return { start, end };
}

function serveRanged(req, res, { size, etag, contentType, filename, file, buffer }) {
  const headers = { 'Content-Type': contentType, 'Accept-Ranges': 'bytes', ETag: etag, 'Cache-Control': 'no-store' };
  if (filename) headers['Content-Disposition'] = `attachment; filename="${filename}"`;
  let range = parseRange(req.headers.range, size);
  const ifRange = req.headers['if-range'];
  if (range && ifRange && ifRange !== etag) range = null;
  if (range === 'invalid') {
    res.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}` });
    res.end();
    return;
  }
  const start = range ? range.start : 0;
  const end = range ? range.end : size - 1;
  res.writeHead(range ? 206 : 200, {
    ...headers,
    'Content-Length': end - start + 1,
    ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {})
  });
  if (req.method === 'HEAD') {
    res.end();
  } else if (buffer) {
    res.end(buffer.subarray(start, end + 1));
  } else {
    fsSync.createReadStream(file, { start, end }).pipe(res);
  }
}

// Prepared update patches, kept briefly so the phone can download them in resumable pieces.
const patchCache = new Map();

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
        'Pocket PC Chrome extension is not connected. Load the unpacked extension and open the Pocket PC Side Panel in Chrome.'
      )
    );
  }

  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Pocket PC command "${action}" timed out after ${COMMAND_TIMEOUT_MS}ms.`));
    }, COMMAND_TIMEOUT_MS);

    pending.set(id, { resolve, reject, timer, action, params });
    sendCommandOverClient(activeClient, id, action, params);
  });
}

const BRIEFINGS_CONVERSATION_ID = 'briefings';

async function deliverBriefingToChat(briefing) {
  await appendChatMessage({
    conversationId: BRIEFINGS_CONVERSATION_ID,
    conversationTitle: '📰 Briefings',
    role: 'assistant',
    text: formatBriefingForChat(briefing)
  });
}

function startBriefing(reason) {
  return loadConfig().then((cfg) =>
    runBriefing({
      config: cfg,
      reason,
      callServer: dispatchToExtension,
      deliver: deliverBriefingToChat
    })
  );
}

const SLASH_HELP = [
  '/status — PC + Chrome connection',
  '/tabs — list open Chrome tabs',
  '/screenshot — capture the active tab',
  '/apps — what is running',
  '/open <app> — open any app on your PC',
  '/close <app> — close an app',
  '/brief — make a briefing now'
].join('\n');

async function runSlashCommand(text) {
  const [command, ...restWords] = text.trim().split(/\s+/);
  const arg = restWords.join(' ');
  const needsChrome = ['/tabs', '/screenshot'].includes(command.toLowerCase());
  if (needsChrome && !isExtensionConnected()) {
    return { text: 'Chrome extension is not connected. Open Chrome and check the Pocket PC side panel.' };
  }
  try {
    switch (command.toLowerCase()) {
      case '/status':
        return {
          text: `Pocket PC server is online.\nChrome extension: ${isExtensionConnected() ? 'Connected' : 'Disconnected'}\nAgent: ${describeAgent((await loadConfig()).agent)}`
        };
      case '/tabs': {
        const tabs = await dispatchToExtension('list_tabs', {});
        return { text: tabs.map((t) => `• [${t.id}] ${t.title || t.url}`).join('\n') || 'No open Chrome tabs.' };
      }
      case '/screenshot': {
        const shot = await dispatchToExtension('screenshot', {});
        return {
          text: `Screenshot of ${shot.title || shot.url}`,
          imageBase64: shot.dataUrl.replace(/^data:image\/png;base64,/, '')
        };
      }
      case '/apps': {
        const [apps, running] = await Promise.all([listApps(), runningApps()]);
        const open = apps.filter((a) => running.has(a.id)).map((a) => a.name);
        return { text: `Running: ${open.join(', ') || 'nothing'}\n${apps.length} apps installed.\nUsage: /open chrome · /close chrome` };
      }
      case '/open':
      case '/close': {
        if (!arg) return { text: `Usage: ${command} <app>, for example ${command} chrome` };
        const app = await findAppByName(arg);
        if (!app) return { text: `No installed app matches "${arg}". Send /apps to see what is running.` };
        if (command.toLowerCase() === '/open') {
          await launchApp(app.id);
          return { text: `Opened ${app.name} on your PC.` };
        }
        await closeApp(app.id);
        return { text: `Closed ${app.name}.` };
      }
      case '/brief':
        startBriefing('phone').catch(async (err) => {
          await appendChatMessage({ conversationId: BRIEFINGS_CONVERSATION_ID, role: 'system', text: `Briefing failed: ${err.message}` });
        });
        return { text: 'Making your briefing now… it will appear in 📰 Briefings in a minute or two.' };
      case '/help':
        return { text: SLASH_HELP };
      default:
        return { text: `Unknown command ${command}.\n\n${SLASH_HELP}` };
    }
  } catch (err) {
    return { text: err.message };
  }
}

async function handleCatalog(req, res) {
  const cfg = await loadConfig();
  const settings = briefingSettings(cfg);
  if (req.method === 'GET') {
    const following = new Set((await listSources()).map((s) => s.url));
    sendJson(res, 200, {
      ok: true,
      selectedTopics: settings.topics,
      topics: CATALOG.map((t) => ({
        ...t,
        sources: t.sources.map((s) => ({ ...s, following: following.has(new URL(s.url).href) }))
      }))
    });
    return;
  }
  if (req.method === 'POST') {
    const body = await readJsonBody(req);
    const topics = (Array.isArray(body.topics) ? body.topics : []).filter((id) => CATALOG.some((t) => t.id === id));
    const wanted = new Set(Array.isArray(body.sources) ? body.sources : []);
    const existing = await listSources();
    const existingUrls = new Set(existing.map((s) => s.url));
    const added = [];
    for (const topic of CATALOG) {
      for (const src of topic.sources) {
        const href = new URL(src.url).href;
        if (!wanted.has(src.url) || existingUrls.has(href)) continue;
        added.push(await addSource({ url: src.url, name: src.name, topic: topic.id }));
        existingUrls.add(href);
      }
    }
    // Catalog sources the user unticked are removed; sources they added by hand are kept.
    const catalogUrls = new Set(CATALOG.flatMap((t) => t.sources.map((s) => new URL(s.url).href)));
    const wantedHrefs = new Set([...wanted].map((u) => { try { return new URL(u).href; } catch { return u; } }));
    const removed = [];
    for (const src of existing) {
      if (catalogUrls.has(src.url) && !wantedHrefs.has(src.url)) {
        await removeSource(src.id);
        removed.push(src.name);
      }
    }
    cfg.briefings = { ...(cfg.briefings || {}), topics };
    await saveConfig(cfg);
    sendJson(res, 200, { ok: true, added: added.map((s) => s.name), removed, topics });
    return;
  }
  sendJson(res, 405, { ok: false, error: 'Method not allowed' });
}

async function handleBriefingRoutes(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', 'briefings', ...]
  if (parts[1] === 'sources') {
    if (req.method === 'GET' && parts.length === 2) {
      sendJson(res, 200, { ok: true, sources: await listSources() });
      return true;
    }
    if (req.method === 'POST' && parts.length === 2) {
      const body = await readJsonBody(req);
      sendJson(res, 200, { ok: true, source: await addSource(body) });
      return true;
    }
    if (req.method === 'POST' && parts.length === 3) {
      const body = await readJsonBody(req);
      sendJson(res, 200, { ok: true, source: await updateSource(decodeURIComponent(parts[2]), body) });
      return true;
    }
    if (req.method === 'DELETE' && parts.length === 3) {
      await removeSource(decodeURIComponent(parts[2]));
      sendJson(res, 200, { ok: true });
      return true;
    }
    return false;
  }

  if (req.method === 'GET' && parts.length === 2) {
    const cfg = await loadConfig();
    const settings = briefingSettings(cfg);
    const state = await loadState();
    sendJson(res, 200, {
      ok: true,
      briefings: await listBriefings(Number(url.searchParams.get('limit')) || 30),
      schedule: { enabled: settings.enabled, times: settings.times, nextRunAt: settings.enabled ? nextRunTime(settings.times) : null },
      lastRunAt: state.lastRunAt || null,
      ...briefingStatus()
    });
    return true;
  }
  if (req.method === 'POST' && parts[2] === 'run') {
    startBriefing('manual').catch(() => {});
    sendJson(res, 202, { ok: true, started: true });
    return true;
  }
  if (req.method === 'POST' && parts[2] === 'feedback') {
    const body = await readJsonBody(req);
    sendJson(res, 200, { ok: true, story: await addFeedback(body) });
    return true;
  }
  if (req.method === 'GET' && parts.length === 3) {
    const id = parts[2] === 'latest' ? (await listBriefings(1))[0]?.id : decodeURIComponent(parts[2]);
    if (!id) {
      sendJson(res, 404, { ok: false, error: 'No briefings yet.' });
      return true;
    }
    sendJson(res, 200, { ok: true, briefing: await getBriefing(id) });
    return true;
  }
  return false;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);

  if (!isAllowedOrigin(req.headers.origin)) {
    sendJson(res, 403, { ok: false, error: 'Forbidden origin.' });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/health') {
    sendJson(res, 200, { ok: true, connected: isExtensionConnected() });
    return;
  }

  if (!isAuthorized(req)) {
    sendJson(res, 401, { ok: false, error: 'Unauthorized: valid Bearer token required.' });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/screenshot') {
    try {
      const format = url.searchParams.get('format') === 'jpeg' ? 'jpeg' : 'png';
      const result = await dispatchToExtension('screenshot', {
        format,
        quality: Number(url.searchParams.get('quality')) || undefined,
        quiet: url.searchParams.get('quiet') === '1'
      });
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
      const notes = await fs
        .readFile(path.join(ROOT_DIR, 'mobile', 'release-notes.txt'), 'utf8')
        .then((t) => t.split('\n').map((l) => l.trim()).filter(Boolean))
        .catch(() => []);
      sendJson(res, 200, {
        ok: true,
        versionName,
        versionCode,
        notes,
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
      if (url.searchParams.get('prepare') === '1') {
        // Same phone + same target always gives the same patch, so the id (its hash) survives retries and restarts.
        const id = crypto.createHash('sha256').update(patch.patchBuffer).digest('hex').slice(0, 24);
        patchCache.delete(id);
        patchCache.set(id, patch.patchBuffer);
        while (patchCache.size > 3) patchCache.delete(patchCache.keys().next().value);
        sendJson(res, 200, {
          ok: true,
          id,
          patchBytes: patch.patchBytes,
          targetSize: patch.targetSize,
          targetSha256: patch.targetSha256,
          copiedBytes: patch.copiedBytes
        });
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': patch.patchBuffer.length,
        'X-Target-Size': String(patch.targetSize),
        'X-Target-Sha256': patch.targetSha256,
        'X-Copied-Bytes': String(patch.copiedBytes),
        'X-Patch-Bytes': String(patch.patchBytes)
      });
      res.end(patch.patchBuffer);
    } catch (err) {
      const status = err.code === 'ENOENT' ? 404 : 500;
      sendJson(res, status, { ok: false, error: err.message });
    }
    return;
  }

  if (req.method === 'GET' && url.pathname.startsWith('/api/app-patch/')) {
    const id = url.pathname.slice('/api/app-patch/'.length);
    const patch = patchCache.get(id);
    if (!patch) {
      sendJson(res, 404, { ok: false, error: 'Patch expired. Ask for it again.' });
      return;
    }
    serveRanged(req, res, { size: patch.length, etag: `"${id}"`, contentType: 'application/octet-stream', buffer: patch });
    return;
  }

  if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/apk') {
    try {
      const abi = url.searchParams.get('abi') || '';
      const targetApk = await resolveApkPath(abi);
      const stat = await fs.stat(targetApk);
      serveRanged(req, res, {
        size: stat.size,
        etag: `"${stat.size}-${Math.round(stat.mtimeMs)}"`,
        contentType: 'application/vnd.android.package-archive',
        filename: 'pocket-pc.apk',
        file: targetApk
      });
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
      connected: isExtensionConnected(),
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
      const isCommand = text.startsWith('/');
      const userMsg = await appendChatMessage({
        role: 'user',
        text,
        status: isCommand ? 'sent' : 'queued',
        conversationId
      });
      let autoReply = null;
      if (isCommand) {
        const result = await runSlashCommand(text);
        autoReply = await appendChatMessage({
          conversationId: userMsg.conversationId,
          role: 'assistant',
          text: result.text,
          imageBase64: result.imageBase64 || null
        });
      } else {
        enqueueAgentTurn(() => handleAgentTurn(userMsg));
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
      if (body.approval) {
        notifyPhone({
          kind: 'approval',
          id: body.approval.id || msg.id,
          title: 'Your agent needs your OK',
          body: [body.approval.title, body.approval.details].filter(Boolean).join('\n') || body.text || '',
          priority: 5
        }).catch(() => {});
      }
      sendJson(res, 200, { ok: true, message: msg });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err.message });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/notify/test') {
    const sent = await notifyPhone({ kind: 'info', title: 'Pocket PC alerts work', body: 'This is how briefings and approval requests will reach you.' }).catch(() => false);
    sendJson(res, sent ? 200 : 502, sent ? { ok: true } : { ok: false, error: 'Could not reach the alert relay. Check the PC\'s internet connection.' });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/chat/approval') {
    const found = await findApproval(url.searchParams.get('id') || '');
    if (!found) sendJson(res, 404, { ok: false, error: 'Approval not found.' });
    else sendJson(res, 200, { ok: true, state: found.approval.state, title: found.approval.title });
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
      const app = await findAppByName(body.app || '');
      if (!app) throw new Error(`No installed app matches "${body.app || ''}".`);
      const launched = await launchApp(app.id);
      sendJson(res, 200, { ok: true, app: launched.id, label: launched.name });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/overview') {
    const cfg = await loadConfig();
    const settings = briefingSettings(cfg);
    const [latest] = await listBriefings(1);
    const [load1] = os.loadavg();
    sendJson(res, 200, {
      ok: true,
      pc: {
        name: os.hostname(),
        platform: `${os.type()} ${os.release()}`,
        uptimeSec: Math.round(os.uptime()),
        cpuPercent: Math.min(100, Math.round((load1 / os.cpus().length) * 100)),
        memPercent: Math.round((1 - os.freemem() / os.totalmem()) * 100)
      },
      chrome: { connected: isExtensionConnected() },
      agent: { type: cfg.agent.type, label: describeAgent(cfg.agent) },
      user: { name: settings.name || '' },
      beacon: await ensureBeaconTopic(),
      alerts: await ensureAlertsTopic(),
      features: { desktop: true, terminal: Boolean(cfg.terminal?.enabled), screenShared: screenHub.active },
      briefings: {
        latest: latest || null,
        nextRunAt: settings.enabled ? nextRunTime(settings.times) : null,
        ...briefingStatus()
      }
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/apps') {
    const apps = await listApps();
    sendJson(res, 200, { ok: true, apps: apps.map((a) => ({ id: a.id, label: a.name })) });
    return;
  }

  if (url.pathname.startsWith('/api/desktop/windows')) {
    try {
      if (req.method === 'GET' && url.pathname === '/api/desktop/windows') {
        sendJson(res, 200, { ok: true, windows: await listWindows() });
        return;
      }
      if (req.method === 'POST' && (url.pathname === '/api/desktop/windows/activate' || url.pathname === '/api/desktop/windows/close')) {
        const body = await readJsonBody(req);
        const ok = url.pathname.endsWith('/activate') ? await activateWindow(String(body.id || '')) : await closeWindow(String(body.id || ''));
        sendJson(res, ok ? 200 : 404, ok ? { ok: true } : { ok: false, error: 'That window is gone.' });
        return;
      }
    } catch (err) {
      sendJson(res, err.code === 'EXTENSION_MISSING' ? 503 : 500, { ok: false, error: err.message, needsSetup: err.code === 'EXTENSION_MISSING' });
      return;
    }
  }

  if (url.pathname.startsWith('/api/desktop/apps')) {
    try {
      if (req.method === 'GET' && url.pathname === '/api/desktop/apps') {
        const [apps, running] = await Promise.all([listApps({ fresh: url.searchParams.get('fresh') === '1' }), runningApps()]);
        sendJson(res, 200, {
          ok: true,
          apps: apps.map(({ id, name, description, categories }) => ({ id, name, description, categories, running: running.has(id) }))
        });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/desktop/apps/icon') {
        const file = await iconPath(url.searchParams.get('id') || '');
        const data = await fs.readFile(file);
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': data.length, 'Cache-Control': 'private, max-age=604800' });
        res.end(data);
        return;
      }
      if (req.method === 'POST' && (url.pathname === '/api/desktop/apps/launch' || url.pathname === '/api/desktop/apps/close')) {
        const body = await readJsonBody(req);
        // Accepts an exact id, or a name the way a person (or an agent) would say it.
        const id = body.id ? String(body.id) : (await findAppByName(body.name))?.id;
        if (!id) throw new Error(`No installed app matches "${body.name || ''}" (not installed).`);
        const result = url.pathname.endsWith('/launch') ? await launchApp(id) : await closeApp(id);
        sendJson(res, 200, { ok: true, ...result });
        return;
      }
    } catch (err) {
      sendJson(res, /not installed|not running/.test(err.message) ? 404 : 500, { ok: false, error: err.message });
      return;
    }
  }

  if (url.pathname === '/api/catalog') {
    try {
      await handleCatalog(req, res);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
    return;
  }

  if (url.pathname.startsWith('/api/briefings') || url.pathname.startsWith('/api/sources')) {
    try {
      const handled = await handleBriefingRoutes(req, res, url);
      if (handled) return;
    } catch (err) {
      sendJson(res, /not found/i.test(err.message) ? 404 : 400, { ok: false, error: err.message });
      return;
    }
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

function promoteClient(client) {
  const previousClient = activeClient;
  activeClient = client;
  if (previousClient && previousClient !== client) {
    clearInterval(previousClient.pingTimer);
    try {
      previousClient.socket.destroy();
    } catch {
      // Ignore stale cleanup errors
    }
    // Commands sent to the old socket may or may not have run; never re-send them (a click could happen twice).
    rejectAllPending('Chrome extension reconnected while the command was running. Check the page and retry if needed.');
  }
  console.log(`[clicker-server] Chrome extension connected (${new Date().toISOString()})`);
}

// Let the person at the PC know when the phone starts or stops watching the screen.
screenHub.onChange = (active) => {
  execFile('notify-send', ['-a', 'Pocket PC', '-i', 'video-display', 'Pocket PC', active ? 'Your phone is viewing and controlling this screen.' : 'Your phone stopped viewing this screen.'], () => {});
};

function handleDesktopSocket(req, socket, url) {
  const ws = acceptWebSocket(req, socket);
  if (!ws) return;
  // Flow control: at most 2 frames on their way; the phone acks each frame once it is on screen.
  // A slow phone or connection then always gets the newest picture instead of a growing queue.
  let inFlight = 0;
  let waiting = null;
  const push = (jpeg) => {
    inFlight += 1;
    ws.sendBinary(jpeg);
  };
  const viewer = {
    frame: (jpeg) => {
      if (inFlight < 2 && ws.backlog < 400_000) push(jpeg);
      else waiting = jpeg;
    },
    status: (msg) => ws.sendJson(msg)
  };
  // ?window=<id> pins the view to one window; without it the whole screen is shared.
  const share = screenHub.get(/^\d+$/.test(url.searchParams.get('window') || '') ? url.searchParams.get('window') : '');
  share.addViewer(viewer, url.searchParams.get('quality') || 'medium');
  ws.onText((text) => {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (msg.t === 'ack') {
      inFlight = Math.max(0, inFlight - 1);
      if (waiting && inFlight < 2) {
        const next = waiting;
        waiting = null;
        push(next);
      }
    } else if (msg.t === 'quality') share.setQuality(msg.level);
    else share.input(msg);
  });
  ws.onClose(() => share.removeViewer(viewer));
}

async function handleTerminalSocket(req, socket, url) {
  const ws = acceptWebSocket(req, socket);
  if (!ws) return;
  const cfg = await loadConfig();
  if (!cfg.terminal?.enabled) {
    ws.sendJson({ event: 'error', message: 'The terminal is switched off. On your PC run: pocketpc terminal on' });
    ws.close();
    return;
  }
  const term = openTerminal({ cols: Number(url.searchParams.get('cols')) || 80, rows: Number(url.searchParams.get('rows')) || 24 });
  term.onData((data) => ws.sendBinary(data));
  term.onExit(() => {
    ws.sendJson({ event: 'exit' });
    ws.close();
  });
  ws.onBinary((data) => term.write(data));
  ws.onText((text) => {
    try {
      const msg = JSON.parse(text);
      if (msg.resize) term.resize(Number(msg.resize.cols), Number(msg.resize.rows));
    } catch {
      // ignore malformed control messages
    }
  });
  ws.onClose(() => term.kill());
}

server.on('upgrade', (req, socket) => {
  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);
  const key = req.headers['sec-websocket-key'];
  if (url.pathname === '/ws/desktop' || url.pathname === '/ws/terminal') {
    // The phone's live channels: same rules as every HTTP request (no web pages, key required).
    if (!key || !isAllowedOrigin(req.headers.origin) || !isAuthorized(req)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    if (url.pathname === '/ws/desktop') handleDesktopSocket(req, socket, url);
    else handleTerminalSocket(req, socket, url).catch(() => socket.destroy());
    return;
  }
  if (url.pathname !== '/ws' || !key || !isAllowedOrigin(req.headers.origin)) {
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

  const client = {
    socket,
    decoder: new FrameDecoder(),
    info: null,
    authenticated: false,
    lastSeen: Date.now(),
    pingTimer: null
  };

  const sendJsonFrame = (obj) => socket.write(encodeFrame(0x1, JSON.stringify(obj)));

  // The extension must prove it knows the key in its first message.
  const authTimer = setTimeout(() => {
    if (!client.authenticated) socket.destroy();
  }, WS_AUTH_TIMEOUT_MS);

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
      sendJsonFrame({ type: 'ping', ts: Date.now() });
    } catch {
      clearInterval(client.pingTimer);
      client.socket.destroy();
    }
  }, PING_INTERVAL_MS);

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
      if (frame.opcode !== 0x1) {
        continue;
      }

      let msg;
      try {
        msg = JSON.parse(frame.payload.toString('utf8'));
      } catch {
        continue;
      }

      if (!client.authenticated) {
        if (msg.type === 'hello' && verifyToken(msg.key, authToken)) {
          clearTimeout(authTimer);
          client.authenticated = true;
          client.info = { agent: msg.agent, version: msg.version, connectedAt: new Date().toISOString() };
          sendJsonFrame({ type: 'welcome' });
          promoteClient(client);
        } else {
          clearTimeout(authTimer);
          sendJsonFrame({ type: 'auth_error', error: 'Wrong or missing Pocket PC key.' });
          clearInterval(client.pingTimer);
          socket.end(encodeFrame(0x8));
          socket.destroy();
          return;
        }
        continue;
      }

      if (msg.type === 'ping') {
        sendJsonFrame({ type: 'pong', ts: Date.now() });
      } else if (msg.type === 'focus') {
        // Chrome reports when a text box in the page gains or loses focus; the phone opens its keyboard.
        screenHub.broadcast({ event: 'textFocus', source: 'chrome', editable: Boolean(msg.editable), password: Boolean(msg.password), multiline: Boolean(msg.multiline), app: 'Google Chrome' });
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

  const cleanup = (reason) => {
    clearTimeout(authTimer);
    clearInterval(client.pingTimer);
    if (activeClient === client) {
      activeClient = null;
      rejectAllPending(reason);
      console.log(`[clicker-server] Chrome extension disconnected (${new Date().toISOString()})`);
    }
  };
  socket.on('close', () => cleanup('Chrome extension disconnected.'));
  socket.on('error', () => cleanup('Chrome extension socket error.'));
});

authToken = await ensureAuthToken();
if (process.env.CLICKER_DISABLE_SCHEDULER !== '1') {
  startBriefingScheduler({ getConfig: loadConfig, runScheduled: (slot) => startBriefing(`scheduled ${slot}`) });
  startBeacon();
}
server.listen(PORT, HOST, () => {
  console.log(`[clicker-server] Listening on http://${HOST}:${PORT} (agent: ${describeAgent(config.agent)})`);
  if (HOST !== '127.0.0.1' && HOST !== 'localhost') {
    console.log('[clicker-server] Warning: reachable from other devices on your network. Every request still needs the key.');
  }
});
