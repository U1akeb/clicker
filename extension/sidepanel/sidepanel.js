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

let feedbackTimer = null;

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

  statusBadge.classList.remove('connected', 'paused');
  if (settings.paused) {
    statusBadge.textContent = 'Paused';
    statusBadge.classList.add('paused');
    pauseBtn.textContent = 'Resume';
  } else if (session.connected) {
    statusBadge.textContent = 'Connected';
    statusBadge.classList.add('connected');
    pauseBtn.textContent = 'Pause';
  } else {
    statusBadge.textContent = session.authError ? 'Needs key' : 'Disconnected';
    pauseBtn.textContent = 'Pause';
  }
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
