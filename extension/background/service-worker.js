const DEFAULT_SETTINGS = {
  wsUrl: 'ws://127.0.0.1:3847/ws',
  authKey: '',
  enabled: true,
  paused: false,
  cursorSpeedMs: 320,
  showHighlight: true,
  useDebugger: true
};

const ALARM_KEEPALIVE = 'clicker-keepalive';
const MAX_LOGS = 80;

const KEY_DEFS = {
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  Backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
  Delete: { key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 },
  Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 }
};

let ws = null;
let wsConnecting = false;
let reconnectTimer = null;
let heartbeatTimer = null;
let authRejected = false;
const sidePanelPorts = new Set();

async function getSettings() {
  const stored = await chrome.storage.local.get(DEFAULT_SETTINGS);
  return { ...DEFAULT_SETTINGS, ...stored };
}

async function getSessionState() {
  const stored = await chrome.storage.session.get({
    connected: false,
    authError: '',
    attachedTabs: []
  });
  return stored;
}

async function setSessionState(patch) {
  await chrome.storage.session.set(patch);
  broadcastState();
}

async function appendLog(level, message) {
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    time: new Date().toLocaleTimeString(),
    level,
    message
  };
  const { logs = [] } = await chrome.storage.local.get({ logs: [] });
  const next = [entry, ...logs].slice(0, MAX_LOGS);
  await chrome.storage.local.set({ logs: next });
  broadcastToPorts({ type: 'CLICKER_LOG', entry });
}

async function updateBadge() {
  const settings = await getSettings();
  const session = await getSessionState();
  if (settings.paused) {
    await chrome.action.setBadgeText({ text: 'PAUS' });
    await chrome.action.setBadgeBackgroundColor({ color: '#d97706' });
  } else if (session.connected) {
    await chrome.action.setBadgeText({ text: 'ON' });
    await chrome.action.setBadgeBackgroundColor({ color: '#16a34a' });
  } else {
    await chrome.action.setBadgeText({ text: 'OFF' });
    await chrome.action.setBadgeBackgroundColor({ color: '#64748b' });
  }
}

function broadcastToPorts(payload) {
  for (const port of sidePanelPorts) {
    try {
      port.postMessage(payload);
    } catch {
      sidePanelPorts.delete(port);
    }
  }
}

async function broadcastState() {
  const [settings, session, { logs = [] }] = await Promise.all([
    getSettings(),
    getSessionState(),
    chrome.storage.local.get({ logs: [] })
  ]);
  await updateBadge();
  broadcastToPorts({
    type: 'CLICKER_STATE',
    settings,
    session,
    logs
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isScriptableUrl(url) {
  if (!url) {
    return false;
  }
  return url.startsWith('http://') || url.startsWith('https://') || url.startsWith('file://');
}

async function resolveTargetTab(requestedTabId) {
  if (typeof requestedTabId === 'number') {
    const tab = await chrome.tabs.get(requestedTabId);
    if (!tab) {
      throw new Error(`Tab ${requestedTabId} not found.`);
    }
    return tab;
  }
  const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!activeTab) {
    throw new Error('No active Chrome tab found.');
  }
  return activeTab;
}

async function ensureContentReady(tabId) {
  const tab = await chrome.tabs.get(tabId);
  if (!isScriptableUrl(tab.url)) {
    throw new Error(`Cannot automate restricted page: ${tab.url || 'unknown URL'}`);
  }
  try {
    const ping = await chrome.tabs.sendMessage(tabId, { type: 'CLICKER_PING' });
    if (ping?.ok) {
      return;
    }
  } catch {
    // Content script not yet injected on an already-open tab; inject now.
  }

  await chrome.scripting.insertCSS({
    target: { tabId },
    files: ['content/content.css']
  });
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['content/content.js']
  });
  const verify = await chrome.tabs.sendMessage(tabId, { type: 'CLICKER_PING' });
  if (!verify?.ok) {
    throw new Error(`Failed to initialize Pocket PC content script on tab ${tabId}.`);
  }
}

async function sendToContent(tabId, type, payload = {}) {
  await ensureContentReady(tabId);
  const res = await chrome.tabs.sendMessage(tabId, { type, payload });
  if (!res?.ok) {
    throw new Error(res?.error || `Content script failed on ${type}.`);
  }
  return res.data;
}

async function markTabAttached(tabId, attached) {
  const { attachedTabs = [] } = await getSessionState();
  const next = attached
    ? Array.from(new Set([...attachedTabs, tabId]))
    : attachedTabs.filter((id) => id !== tabId);
  await setSessionState({ attachedTabs: next });
}

async function ensureDebuggerAttached(tabId) {
  const { attachedTabs = [] } = await getSessionState();
  if (attachedTabs.includes(tabId)) {
    return;
  }
  try {
    await chrome.debugger.attach({ tabId }, '1.3');
    await markTabAttached(tabId, true);
  } catch (err) {
    const msg = err?.message || String(err);
    if (msg.includes('Already attached') || msg.includes('Another debugger')) {
      await markTabAttached(tabId, true);
      return;
    }
    throw err;
  }
}

async function detachDebugger(tabId) {
  try {
    await chrome.debugger.detach({ tabId });
  } catch {
    // Ignore if already detached
  }
  await markTabAttached(tabId, false);
}

async function detachAllDebuggers() {
  const { attachedTabs = [] } = await getSessionState();
  for (const tabId of attachedTabs) {
    await detachDebugger(tabId);
  }
}

async function sendCdp(tabId, method, params = {}) {
  await ensureDebuggerAttached(tabId);
  return chrome.debugger.sendCommand({ tabId }, method, params);
}

async function dispatchTrustedMove(tabId, x, y) {
  await sendCdp(tabId, 'Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x,
    y,
    button: 'none'
  });
}

async function dispatchTrustedClick(tabId, x, y, options = {}) {
  const clickCount = options.double ? 2 : 1;
  const button = options.button === 'right' ? 'right' : 'left';
  const buttons = button === 'right' ? 2 : 1;
  await dispatchTrustedMove(tabId, x, y);
  await sleep(45);
  await sendCdp(tabId, 'Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x,
    y,
    button,
    buttons,
    clickCount
  });
  await sleep(25);
  await sendCdp(tabId, 'Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x,
    y,
    button,
    buttons: 0,
    clickCount
  });
}

async function dispatchTrustedKey(tabId, keyName) {
  const def = KEY_DEFS[keyName] || {
    key: keyName,
    code: keyName.length === 1 ? `Key${keyName.toUpperCase()}` : keyName,
    windowsVirtualKeyCode: keyName.length === 1 ? keyName.toUpperCase().charCodeAt(0) : 0,
    text: keyName.length === 1 ? keyName : undefined
  };
  await sendCdp(tabId, 'Input.dispatchKeyEvent', {
    type: 'rawKeyDown',
    key: def.key,
    code: def.code,
    windowsVirtualKeyCode: def.windowsVirtualKeyCode,
    nativeVirtualKeyCode: def.windowsVirtualKeyCode
  });
  if (def.text) {
    await sendCdp(tabId, 'Input.dispatchKeyEvent', {
      type: 'char',
      text: def.text,
      key: def.key,
      code: def.code,
      windowsVirtualKeyCode: def.windowsVirtualKeyCode
    });
  }
  await sendCdp(tabId, 'Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: def.key,
    code: def.code,
    windowsVirtualKeyCode: def.windowsVirtualKeyCode,
    nativeVirtualKeyCode: def.windowsVirtualKeyCode
  });
}

async function assertNotPaused() {
  const settings = await getSettings();
  if (settings.paused) {
    throw new Error('Pocket PC is currently paused. Resume in the Side Panel first.');
  }
  return settings;
}

async function executeCommand(action, params = {}) {
  switch (action) {
    case 'status': {
      const [settings, session] = await Promise.all([getSettings(), getSessionState()]);
      const { authKey, ...safeSettings } = settings;
      return { settings: { ...safeSettings, hasKey: Boolean(authKey) }, session };
    }

    case 'list_tabs': {
      const tabs = await chrome.tabs.query({});
      return tabs.map((t) => ({
        id: t.id,
        windowId: t.windowId,
        active: t.active,
        title: t.title,
        url: t.url
      }));
    }

    case 'activate_tab': {
      const tab = await resolveTargetTab(params.tabId);
      await chrome.windows.update(tab.windowId, { focused: true });
      await chrome.tabs.update(tab.id, { active: true });
      await appendLog('info', `Activated tab ${tab.id}: ${tab.title || tab.url}`);
      return { id: tab.id, title: tab.title, url: tab.url };
    }

    case 'open_tab': {
      await assertNotPaused();
      if (!params.url) {
        throw new Error('open_tab requires a url parameter.');
      }
      const tab = await chrome.tabs.create({ url: params.url, active: params.active !== false });
      await appendLog('action', `Opened tab ${tab.id}: ${params.url}`);
      if (params.waitForLoad) {
        const deadline = Date.now() + 20000;
        while (Date.now() < deadline) {
          const current = await chrome.tabs.get(tab.id);
          if (current.status === 'complete') break;
          await sleep(250);
        }
        // Give JavaScript-heavy pages a moment to render their content.
        await sleep(1500);
      }
      return { id: tab.id, url: params.url };
    }

    case 'close_tab': {
      if (typeof params.tabId !== 'number') {
        throw new Error('close_tab requires a tabId.');
      }
      await chrome.tabs.remove(params.tabId);
      await appendLog('action', `Closed tab ${params.tabId}`);
      return { closed: params.tabId };
    }

    case 'navigate': {
      await assertNotPaused();
      if (!params.url) {
        throw new Error('navigate requires a url parameter.');
      }
      const tab = await resolveTargetTab(params.tabId);
      await chrome.tabs.update(tab.id, { url: params.url });
      await appendLog('action', `Navigated tab ${tab.id} to ${params.url}`);
      return { id: tab.id, url: params.url };
    }

    case 'snapshot': {
      const tab = await resolveTargetTab(params.tabId);
      const data = await sendToContent(tab.id, 'CLICKER_SNAPSHOT', params);
      return { tabId: tab.id, ...data };
    }

    case 'query_dom': {
      const tab = await resolveTargetTab(params.tabId);
      const data = await sendToContent(tab.id, 'CLICKER_QUERY_DOM', params);
      return { tabId: tab.id, ...data };
    }

    case 'read_text': {
      const tab = await resolveTargetTab(params.tabId);
      const data = await sendToContent(tab.id, 'CLICKER_READ_TEXT', params);
      return { tabId: tab.id, ...data };
    }

    case 'move':
    case 'hover': {
      const settings = await assertNotPaused();
      const tab = await resolveTargetTab(params.tabId);
      await chrome.tabs.update(tab.id, { active: true });
      const prep = await sendToContent(tab.id, 'CLICKER_PREPARE_ACTION', {
        target: params.target || params,
        actionLabel: action === 'hover' ? 'Hover' : 'Move',
        speedMs: params.speedMs ?? settings.cursorSpeedMs,
        showHighlight: settings.showHighlight,
        ripple: false
      });
      if (settings.useDebugger) {
        await dispatchTrustedMove(tab.id, prep.x, prep.y);
      }
      await appendLog(
        'action',
        `${action === 'hover' ? 'Hovered' : 'Moved'} cursor to (${prep.x}, ${prep.y})${
          prep.element?.name ? ` [${prep.element.name}]` : ''
        }`
      );
      return { tabId: tab.id, ...prep };
    }

    case 'click': {
      const settings = await assertNotPaused();
      const tab = await resolveTargetTab(params.tabId);
      await chrome.tabs.update(tab.id, { active: true });
      const button = params.button === 'right' || params.right ? 'right' : 'left';
      const prep = await sendToContent(tab.id, 'CLICKER_PREPARE_ACTION', {
        target: params.target || params,
        actionLabel: button === 'right' ? 'Right Click' : 'Click',
        speedMs: params.speedMs ?? settings.cursorSpeedMs,
        showHighlight: settings.showHighlight,
        ripple: true
      });
      if (settings.useDebugger) {
        await dispatchTrustedClick(tab.id, prep.x, prep.y, {
          double: Boolean(params.double),
          button
        });
      } else {
        if (button === 'right') {
          throw new Error('Right click requires Trusted Debugger Clicks to be enabled.');
        }
        await sendToContent(tab.id, 'CLICKER_DOM_CLICK', {
          x: prep.x,
          y: prep.y,
          ref: prep.element?.ref
        });
      }
      await appendLog(
        'action',
        `${button === 'right' ? 'Right-clicked' : 'Clicked'} (${prep.x}, ${prep.y})${
          prep.element?.name ? ` [${prep.element.name}]` : ''
        }`
      );
      return { tabId: tab.id, ...prep };
    }

    case 'type': {
      const settings = await assertNotPaused();
      const tab = await resolveTargetTab(params.tabId);
      await chrome.tabs.update(tab.id, { active: true });
      const text = params.text ?? '';
      let targetRef = null;
      let targetSelector = params.selector || params.target?.selector || null;

      if (params.target || params.ref || params.selector || params.textTarget) {
        const targetObj = params.target || {
          ref: params.ref,
          selector: params.selector,
          text: params.textTarget
        };
        const prep = await sendToContent(tab.id, 'CLICKER_PREPARE_ACTION', {
          target: targetObj,
          actionLabel: 'Type',
          speedMs: params.speedMs ?? settings.cursorSpeedMs,
          showHighlight: settings.showHighlight,
          ripple: true
        });
        targetRef = prep.element?.ref;
        if (settings.useDebugger) {
          await dispatchTrustedClick(tab.id, prep.x, prep.y, { button: 'left' });
        } else {
          await sendToContent(tab.id, 'CLICKER_DOM_CLICK', {
            x: prep.x,
            y: prep.y,
            ref: targetRef
          });
        }
      }

      if (settings.useDebugger) {
        if (params.clearFirst) {
          await sendCdp(tab.id, 'Input.dispatchKeyEvent', {
            type: 'keyDown',
            key: 'a',
            code: 'KeyA',
            modifiers: 2,
            windowsVirtualKeyCode: 65
          });
          await sendCdp(tab.id, 'Input.dispatchKeyEvent', {
            type: 'keyUp',
            key: 'a',
            code: 'KeyA',
            modifiers: 2,
            windowsVirtualKeyCode: 65
          });
          await dispatchTrustedKey(tab.id, 'Backspace');
        }
        if (text) {
          await sendCdp(tab.id, 'Input.insertText', { text });
        }
        if (params.enter) {
          await sleep(45);
          await dispatchTrustedKey(tab.id, 'Enter');
          if (params.waitClearMs) {
            await sendToContent(tab.id, 'CLICKER_WAIT_CLEAR', {
              ref: targetRef,
              selector: targetSelector,
              timeoutMs: Number(params.waitClearMs)
            });
          }
          if (params.settleMs) {
            await sleep(Number(params.settleMs));
          }
        }
      } else {
        if (text) {
          await sendToContent(tab.id, 'CLICKER_DOM_TYPE', {
            text,
            ref: targetRef,
            clearFirst: Boolean(params.clearFirst)
          });
        }
      }

      await appendLog('action', `Typed ${text.length} chars${params.enter ? ' + Enter' : ''}`);
      return { tabId: tab.id, typed: text.length, enter: Boolean(params.enter) };
    }

    case 'batch': {
      const steps = Array.isArray(params.steps) ? params.steps : [];
      if (steps.length === 0) {
        throw new Error('batch requires a non-empty steps array.');
      }
      const results = [];
      for (const step of steps) {
        await assertNotPaused();
        if (step.action === 'wait') {
          await sleep(Math.min(10000, Math.max(0, Number(step.ms ?? step.params?.ms) || 100)));
          results.push({ action: 'wait', ok: true });
          continue;
        }
        const mergedParams = {
          ...(params.tabId !== undefined ? { tabId: params.tabId } : {}),
          ...(step.params || {})
        };
        const out = await executeCommand(step.action, mergedParams);
        results.push({ action: step.action, result: out });
      }
      return { count: results.length, results };
    }

    case 'key': {
      const settings = await assertNotPaused();
      const tab = await resolveTargetTab(params.tabId);
      await chrome.tabs.update(tab.id, { active: true });
      if (!settings.useDebugger) {
        throw new Error('Key press requires Trusted Debugger Clicks to be enabled.');
      }
      await dispatchTrustedKey(tab.id, params.key || 'Enter');
      await appendLog('action', `Pressed key: ${params.key || 'Enter'}`);
      return { tabId: tab.id, key: params.key || 'Enter' };
    }

    case 'select': {
      const settings = await assertNotPaused();
      const tab = await resolveTargetTab(params.tabId);
      await chrome.tabs.update(tab.id, { active: true });
      const data = await sendToContent(tab.id, 'CLICKER_SELECT_OPTION', {
        ...params,
        speedMs: params.speedMs ?? settings.cursorSpeedMs
      });
      await appendLog('action', `Selected "${data.selectedText}"`);
      return { tabId: tab.id, ...data };
    }

    case 'scroll': {
      await assertNotPaused();
      const tab = await resolveTargetTab(params.tabId);
      const data = await sendToContent(tab.id, 'CLICKER_SCROLL', params);
      await appendLog('action', `Scrolled tab ${tab.id} (dy=${params.deltaY || 0})`);
      return { tabId: tab.id, ...data };
    }

    case 'screenshot': {
      const tab = await resolveTargetTab(params.tabId);
      await chrome.windows.update(tab.windowId, { focused: true });
      await chrome.tabs.update(tab.id, { active: true });
      await sleep(80);
      const jpeg = params.format === 'jpeg';
      const dataUrl = await chrome.tabs.captureVisibleTab(
        tab.windowId,
        jpeg ? { format: 'jpeg', quality: Math.min(95, Math.max(20, Number(params.quality) || 60)) } : { format: 'png' }
      );
      if (!params.quiet) await appendLog('info', `Captured screenshot of tab ${tab.id}`);
      // viewport is in CSS pixels, so a tap on the image can be mapped to a click position.
      return { tabId: tab.id, url: tab.url, title: tab.title, dataUrl, viewport: { width: tab.width, height: tab.height } };
    }

    case 'detach': {
      if (typeof params.tabId === 'number') {
        await detachDebugger(params.tabId);
      } else {
        await detachAllDebuggers();
      }
      await appendLog('info', 'Detached Chrome debugger.');
      return { ok: true };
    }

    case 'demo': {
      const settings = await assertNotPaused();
      const tab = await resolveTargetTab(params.tabId);
      const data = await sendToContent(tab.id, 'CLICKER_DEMO', {
        speedMs: settings.cursorSpeedMs
      });
      await appendLog('info', `Ran cursor demo on tab ${tab.id}`);
      return data;
    }

    default:
      throw new Error(`Unsupported Pocket PC action: ${action}`);
  }
}

function startHeartbeat() {
  clearInterval(heartbeatTimer);
  heartbeatTimer = setInterval(() => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
      } catch {
        // Ignore send errors; close handler triggers reconnect
      }
    }
  }, 15000);
}

function scheduleReconnect(delayMs = 3000) {
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    ensureSocket();
  }, delayMs);
}

async function ensureSocket() {
  const settings = await getSettings();
  if (!settings.enabled) {
    return;
  }
  if (!settings.authKey) {
    await setSessionState({ connected: false, authError: 'Paste your Pocket PC key in Settings to connect.' });
    return;
  }
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  if (wsConnecting) {
    return;
  }

  wsConnecting = true;
  try {
    const socket = new WebSocket(settings.wsUrl);
    ws = socket;

    socket.addEventListener('open', async () => {
      wsConnecting = false;
      clearTimeout(reconnectTimer);
      startHeartbeat();
      socket.send(
        JSON.stringify({
          type: 'hello',
          agent: 'clicker-extension',
          version: chrome.runtime.getManifest().version,
          key: settings.authKey
        })
      );
    });

    socket.addEventListener('message', async (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (msg.type === 'welcome') {
        authRejected = false;
        await setSessionState({ connected: true, authError: '' });
        await appendLog('info', `Connected to Pocket PC server at ${settings.wsUrl}`);
        return;
      }
      if (msg.type === 'auth_error') {
        authRejected = true;
        await setSessionState({ connected: false, authError: 'Wrong Pocket PC key. Run `pocketpc auth-key` on your PC and paste it here.' });
        await appendLog('error', 'Server rejected the Pocket PC key.');
        return;
      }
      if (msg.type === 'pong') {
        return;
      }
      if (msg.type === 'ping') {
        socket.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
        return;
      }
      if (msg.type === 'command' && msg.id) {
        try {
          const result = await executeCommand(msg.action, msg.params || {});
          socket.send(JSON.stringify({ type: 'response', id: msg.id, ok: true, result }));
        } catch (err) {
          const errorMessage = err?.message || String(err);
          await appendLog('error', `${msg.action}: ${errorMessage}`);
          socket.send(
            JSON.stringify({ type: 'response', id: msg.id, ok: false, error: errorMessage })
          );
        }
      }
    });

    socket.addEventListener('close', async () => {
      wsConnecting = false;
      clearInterval(heartbeatTimer);
      if (ws === socket) {
        ws = null;
      }
      await setSessionState({ connected: false });
      const latest = await getSettings();
      if (latest.enabled) {
        scheduleReconnect(authRejected ? 30000 : 3000);
      }
    });

    socket.addEventListener('error', () => {
      wsConnecting = false;
    });
  } catch {
    wsConnecting = false;
    await setSessionState({ connected: false });
    scheduleReconnect(4000);
  }
}

function disconnectSocket() {
  clearTimeout(reconnectTimer);
  clearInterval(heartbeatTimer);
  if (ws) {
    try {
      ws.close();
    } catch {
      // Ignore
    }
    ws = null;
  }
}

// Top-level synchronous registrations required for MV3 service worker lifecycle.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

chrome.action.onClicked.addListener(async (tab) => {
  if (tab?.windowId !== undefined) {
    await chrome.sidePanel.open({ windowId: tab.windowId });
  }
});

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') {
    await chrome.storage.local.set({ ...DEFAULT_SETTINGS, logs: [] });
  }
  await chrome.alarms.create(ALARM_KEEPALIVE, { periodInMinutes: 0.5 });
  await updateBadge();
  await ensureSocket();
});

chrome.runtime.onStartup.addListener(async () => {
  await chrome.alarms.create(ALARM_KEEPALIVE, { periodInMinutes: 0.5 });
  await updateBadge();
  await ensureSocket();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_KEEPALIVE) {
    await ensureSocket();
  }
});

chrome.debugger.onDetach.addListener(async (source) => {
  if (typeof source.tabId === 'number') {
    await markTabAttached(source.tabId, false);
  }
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'clicker-sidepanel') {
    return;
  }
  sidePanelPorts.add(port);
  ensureSocket();
  broadcastState();
  port.onDisconnect.addListener(() => {
    sidePanelPorts.delete(port);
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    try {
      switch (message?.type) {
        case 'CLICKER_FOCUS': {
          // Only the tab the user is looking at matters.
          if (sender.tab?.active && ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'focus', ...(message.payload || {}) }));
          }
          sendResponse({ ok: true });
          break;
        }
        case 'SIDEPANEL_GET_STATE': {
          const [settings, session, { logs = [] }] = await Promise.all([
            getSettings(),
            getSessionState(),
            chrome.storage.local.get({ logs: [] })
          ]);
          sendResponse({ ok: true, settings, session, logs });
          break;
        }
        case 'SIDEPANEL_UPDATE_SETTINGS': {
          const current = await getSettings();
          const next = { ...current, ...(message.payload || {}) };
          await chrome.storage.local.set(next);
          if (!next.enabled) {
            disconnectSocket();
          } else {
            await ensureSocket();
          }
          await broadcastState();
          sendResponse({ ok: true, settings: next });
          break;
        }
        case 'SIDEPANEL_RECONNECT': {
          authRejected = false;
          disconnectSocket();
          await chrome.storage.local.set({ enabled: true });
          await ensureSocket();
          await broadcastState();
          sendResponse({ ok: true });
          break;
        }
        case 'SIDEPANEL_TOGGLE_PAUSE': {
          const current = await getSettings();
          const paused = !current.paused;
          await chrome.storage.local.set({ paused });
          await appendLog('info', paused ? 'Paused Pocket PC' : 'Resumed Pocket PC');
          await broadcastState();
          sendResponse({ ok: true, paused });
          break;
        }
        case 'SIDEPANEL_EMERGENCY_STOP': {
          await chrome.storage.local.set({ paused: true });
          await detachAllDebuggers();
          const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
          if (activeTab?.id && isScriptableUrl(activeTab.url)) {
            try {
              await chrome.tabs.sendMessage(activeTab.id, { type: 'CLICKER_HIDE' });
            } catch {
              // Ignore if content script not injected
            }
          }
          await appendLog('error', 'Emergency Stop triggered — paused & detached debugger');
          await broadcastState();
          sendResponse({ ok: true });
          break;
        }
        case 'SIDEPANEL_TEST_CURSOR': {
          const res = await executeCommand('demo', {});
          sendResponse({ ok: true, data: res });
          break;
        }
        case 'SIDEPANEL_CLEAR_LOGS': {
          await chrome.storage.local.set({ logs: [] });
          await broadcastState();
          sendResponse({ ok: true });
          break;
        }
        default:
          sendResponse({ ok: false, error: `Unknown message: ${message?.type}` });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || String(err) });
    }
  })();
  return true;
});

// Attempt initial socket connect when SW wakes up
ensureSocket();

