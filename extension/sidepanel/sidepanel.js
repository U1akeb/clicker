const statusBadge = document.getElementById('status-badge');
const pauseBtn = document.getElementById('pause-btn');
const stopBtn = document.getElementById('stop-btn');
const demoBtn = document.getElementById('demo-btn');
const reconnectBtn = document.getElementById('reconnect-btn');
const feedbackLine = document.getElementById('feedback-line');
const speedRange = document.getElementById('speed-range');
const speedValue = document.getElementById('speed-value');
const highlightToggle = document.getElementById('highlight-toggle');
const debuggerToggle = document.getElementById('debugger-toggle');
const wsForm = document.getElementById('ws-form');
const wsUrlInput = document.getElementById('ws-url');
const authKeyInput = document.getElementById('auth-key');
const authErrorLine = document.getElementById('auth-error');
const clearLogsBtn = document.getElementById('clear-logs-btn');
const logList = document.getElementById('log-list');
const emptyLogs = document.getElementById('empty-logs');

const heroTitle = document.getElementById('hero-title');
const heroSub = document.getElementById('hero-sub');
const pageTitle = document.getElementById('page-title');
const pageHost = document.getElementById('page-host');
const pageLetter = document.getElementById('page-letter');
const followBtn = document.getElementById('follow-btn');
const sourceList = document.getElementById('source-list');
const sourceCount = document.getElementById('source-count');
const sourcesNote = document.getElementById('sources-note');

let feedbackTimer = null;
let api = { base: '', key: '' };
let sources = [];
let currentPage = null;

function showFeedback(text) {
  clearTimeout(feedbackTimer);
  feedbackLine.textContent = text;
  if (text) {
    feedbackTimer = setTimeout(() => {
      feedbackLine.textContent = '';
    }, 3500);
  }
}

function renderLogs(logs = []) {
  logList.replaceChildren();
  emptyLogs.hidden = logs.length > 0;
  for (const entry of logs) {
    const li = document.createElement('li');
    li.className = `log-item${entry.level === 'error' ? ' error' : ''}`;

    const timeSpan = document.createElement('span');
    timeSpan.className = 'log-time';
    timeSpan.textContent = entry.time || '';

    const msgSpan = document.createElement('span');
    msgSpan.textContent = entry.message || '';

    li.append(timeSpan, msgSpan);
    logList.appendChild(li);
  }
}

function renderState({ settings, session, logs }) {
  if (!settings || !session) {
    return;
  }

  const mode = settings.paused ? 'paused' : session.connected ? 'connected' : 'offline';
  document.body.classList.remove('connected', 'paused', 'offline');
  document.body.classList.add(mode);
  pauseBtn.textContent = settings.paused ? 'Resume' : 'Pause';
  if (mode === 'paused') {
    statusBadge.textContent = 'Paused';
    heroTitle.textContent = 'Paused';
    heroSub.textContent = 'Nothing can control Chrome until you press Resume.';
  } else if (mode === 'connected') {
    statusBadge.textContent = 'Connected';
    heroTitle.textContent = 'Connected to your PC';
    heroSub.textContent = 'Your phone and your agent can use this browser.';
  } else if (session.authError || !settings.authKey) {
    statusBadge.textContent = 'Needs key';
    heroTitle.textContent = 'Add your key';
    heroSub.textContent = 'Open Settings below and paste your Pocket PC key.';
    document.querySelector('.settings').open = true;
  } else {
    statusBadge.textContent = 'Not connected';
    heroTitle.textContent = 'Not connected';
    heroSub.textContent = 'Pocket PC is not running on this computer. Start it, then press Reconnect.';
  }

  const base = httpBase(settings.wsUrl);
  const changed = base !== api.base || (settings.authKey || '') !== api.key;
  api = { base, key: settings.authKey || '' };
  if (changed || (mode === 'connected' && !sources.length)) loadSources();
  authErrorLine.hidden = !session.authError;
  authErrorLine.textContent = session.authError || '';

  speedRange.value = String(settings.cursorSpeedMs ?? 320);
  speedValue.textContent = `${speedRange.value} ms`;
  highlightToggle.checked = Boolean(settings.showHighlight);
  debuggerToggle.checked = Boolean(settings.useDebugger);
  if (document.activeElement !== wsUrlInput) {
    wsUrlInput.value = settings.wsUrl || 'ws://127.0.0.1:3847/ws';
  }
  if (document.activeElement !== authKeyInput) {
    authKeyInput.value = settings.authKey || '';
  }

  if (Array.isArray(logs)) {
    renderLogs(logs);
  }
}

function httpBase(wsUrl) {
  try {
    const u = new URL(wsUrl || 'ws://127.0.0.1:3847/ws');
    return `${u.protocol === 'wss:' ? 'https:' : 'http:'}//${u.host}`;
  } catch {
    return '';
  }
}

async function server(method, path, body) {
  if (!api.base || !api.key) throw new Error('Add your Pocket PC key in Settings first.');
  const res = await fetch(api.base + path, {
    method,
    headers: { Authorization: `Bearer ${api.key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new Error(data.error || `Pocket PC answered ${res.status}.`);
  return data;
}

const hostOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

const TRASH_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';

function renderSources() {
  sourceList.replaceChildren();
  const on = sources.filter((s) => s.enabled !== false).length;
  sourceCount.textContent = sources.length ? `${on} of ${sources.length} on` : '';
  for (const source of sources) {
    const li = document.createElement('li');
    li.className = `source-item${source.enabled === false ? ' off' : ''}`;

    const info = document.createElement('div');
    info.className = 'source-info';
    const name = document.createElement('span');
    name.className = 'source-name';
    name.textContent = source.name;
    const host = document.createElement('span');
    host.className = 'source-host';
    host.textContent = hostOf(source.url);
    info.append(name, host);

    const toggle = document.createElement('label');
    toggle.className = 'switch';
    toggle.title = 'Include in briefings';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = source.enabled !== false;
    box.setAttribute('aria-label', `Include ${source.name} in briefings`);
    box.addEventListener('change', async () => {
      try {
        await server('POST', `/api/sources/${encodeURIComponent(source.id)}`, { enabled: box.checked });
        source.enabled = box.checked;
      } catch (err) {
        box.checked = !box.checked;
        showFeedback(err.message);
      }
      renderSources();
    });
    toggle.append(box, document.createElement('i'));

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'icon-btn';
    remove.title = 'Remove';
    remove.setAttribute('aria-label', `Remove ${source.name}`);
    remove.innerHTML = TRASH_ICON;
    remove.addEventListener('click', async () => {
      try {
        await server('DELETE', `/api/sources/${encodeURIComponent(source.id)}`);
        sources = sources.filter((s) => s.id !== source.id);
        renderSources();
      } catch (err) {
        showFeedback(err.message);
      }
    });

    li.append(info, toggle, remove);
    sourceList.appendChild(li);
  }
  renderPage();
}

async function loadSources() {
  if (!api.key) {
    sources = [];
    sourcesNote.hidden = false;
    sourcesNote.textContent = 'Add your key in Settings to manage what your briefings follow.';
    renderSources();
    return;
  }
  try {
    sources = (await server('GET', '/api/sources')).sources || [];
    sourcesNote.hidden = sources.length > 0;
    sourcesNote.textContent = 'You follow no sites yet. Open one and press the button above.';
  } catch (err) {
    sourcesNote.hidden = false;
    sourcesNote.textContent = /fetch/i.test(err.message) ? 'Start Pocket PC on this computer to see your sources.' : err.message;
  }
  renderSources();
}

function renderPage() {
  const host = currentPage ? hostOf(currentPage.url) : '';
  const usable = Boolean(host) && /^https?:/.test(currentPage.url);
  pageTitle.textContent = usable ? currentPage.title || host : 'Open a website';
  pageHost.textContent = usable ? host : 'Then you can follow it from here.';
  pageLetter.textContent = usable ? host[0].toUpperCase() : '•';
  const followed = usable && sources.some((s) => hostOf(s.url) === host);
  followBtn.disabled = !usable || followed || !api.key;
  followBtn.classList.toggle('done', followed);
  followBtn.textContent = followed ? 'In your briefings' : 'Follow this site in my briefings';
}

async function refreshPage() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    currentPage = tab ? { url: tab.url || '', title: tab.title || '' } : null;
  } catch {
    currentPage = null;
  }
  renderPage();
}

followBtn.addEventListener('click', async () => {
  if (!currentPage) return;
  followBtn.disabled = true;
  try {
    const { source } = await server('POST', '/api/sources', { url: currentPage.url, name: hostOf(currentPage.url) });
    sources.push(source);
    sourcesNote.hidden = true;
    showFeedback(`Added. Your next briefing will include ${source.name}.`);
  } catch (err) {
    showFeedback(err.message);
  }
  renderSources();
});

chrome.tabs.onActivated.addListener(refreshPage);
chrome.tabs.onUpdated.addListener((_id, change, tab) => {
  if (tab.active && (change.url || change.title)) refreshPage();
});
chrome.windows.onFocusChanged.addListener(refreshPage);
refreshPage();

async function sendBg(type, payload = {}) {
  const res = await chrome.runtime.sendMessage({ type, payload });
  if (!res?.ok) {
    throw new Error(res?.error || `Request failed: ${type}`);
  }
  return res;
}

pauseBtn.addEventListener('click', async () => {
  try {
    const res = await sendBg('SIDEPANEL_TOGGLE_PAUSE');
    showFeedback(res.paused ? 'Pocket PC paused.' : 'Pocket PC resumed.');
  } catch (err) {
    showFeedback(err.message);
  }
});

stopBtn.addEventListener('click', async () => {
  try {
    await sendBg('SIDEPANEL_EMERGENCY_STOP');
    showFeedback('Stopped and detached debugger.');
  } catch (err) {
    showFeedback(err.message);
  }
});

demoBtn.addEventListener('click', async () => {
  demoBtn.disabled = true;
  try {
    await sendBg('SIDEPANEL_TEST_CURSOR');
    showFeedback('Cursor demo ran on active tab.');
  } catch (err) {
    showFeedback(err.message);
  } finally {
    demoBtn.disabled = false;
  }
});

reconnectBtn.addEventListener('click', async () => {
  try {
    await sendBg('SIDEPANEL_RECONNECT');
    showFeedback('Reconnecting to local Pocket PC server…');
  } catch (err) {
    showFeedback(err.message);
  }
});

speedRange.addEventListener('input', () => {
  speedValue.textContent = `${speedRange.value} ms`;
});

speedRange.addEventListener('change', async () => {
  try {
    await sendBg('SIDEPANEL_UPDATE_SETTINGS', {
      cursorSpeedMs: Number(speedRange.value)
    });
  } catch (err) {
    showFeedback(err.message);
  }
});

highlightToggle.addEventListener('change', async () => {
  try {
    await sendBg('SIDEPANEL_UPDATE_SETTINGS', {
      showHighlight: highlightToggle.checked
    });
  } catch (err) {
    showFeedback(err.message);
  }
});

debuggerToggle.addEventListener('change', async () => {
  try {
    await sendBg('SIDEPANEL_UPDATE_SETTINGS', {
      useDebugger: debuggerToggle.checked
    });
  } catch (err) {
    showFeedback(err.message);
  }
});

wsForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await sendBg('SIDEPANEL_UPDATE_SETTINGS', {
      wsUrl: wsUrlInput.value.trim(),
      authKey: authKeyInput.value.trim(),
      enabled: true
    });
    await sendBg('SIDEPANEL_RECONNECT');
    showFeedback('Saved. Connecting…');
  } catch (err) {
    showFeedback(err.message);
  }
});

clearLogsBtn.addEventListener('click', async () => {
  try {
    await sendBg('SIDEPANEL_CLEAR_LOGS');
  } catch (err) {
    showFeedback(err.message);
  }
});

// Keep service worker awake while Side Panel is open and receive live updates.
const port = chrome.runtime.connect({ name: 'clicker-sidepanel' });
port.onMessage.addListener(async (msg) => {
  if (msg?.type === 'CLICKER_STATE') {
    renderState(msg);
  } else if (msg?.type === 'CLICKER_LOG') {
    try {
      const state = await sendBg('SIDEPANEL_GET_STATE');
      renderState(state);
    } catch {
      // Ignore refresh errors while panel closes
    }
  }
});

(async () => {
  try {
    const initial = await sendBg('SIDEPANEL_GET_STATE');
    renderState(initial);
  } catch (err) {
    showFeedback(err.message);
  }
})();
