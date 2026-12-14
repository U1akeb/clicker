import { ensureAuthToken, loadConfig } from '../server/config.js';

let connectionPromise = null;

// The CLI runs on the same PC as the server, so it reads the key from ~/.clicker/auth.json.
function getConnection() {
  connectionPromise ??= (async () => {
    const config = await loadConfig();
    return {
      baseUrl: process.env.CLICKER_SERVER_URL || `http://127.0.0.1:${config.server.port}`,
      token: await ensureAuthToken()
    };
  })();
  return connectionPromise;
}

export async function request(method, pathname, body) {
  const { baseUrl, token } = await getConnection();
  let res;
  try {
    res = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch {
    throw new Error(`Clicker server is not running at ${baseUrl}. Start it with: npm start`);
  }
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export async function getHealth() {
  const { baseUrl } = await getConnection();
  try {
    const res = await fetch(`${baseUrl}/health`);
    return res.json();
  } catch {
    return { ok: false, connected: false, error: `Clicker server is not running at ${baseUrl}.` };
  }
}

export async function callServer(action, params = {}) {
  return (await request('POST', '/api/command', { action, params })).result;
}

export async function callBatch(tabId, steps) {
  return (await request('POST', '/api/batch', { tabId, steps })).result;
}
