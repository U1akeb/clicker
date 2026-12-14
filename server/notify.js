import { loadConfig } from './config.js';

/** Sends a push notification to the phone through the user's private ntfy topic (if they set one up). */
export async function notifyPhone({ title, body = '', priority = 3, tags = '' }, fetchFn = fetch) {
  const config = await loadConfig();
  const ntfy = { server: 'https://ntfy.sh', topic: '', ...(config.briefings?.ntfy || {}) };
  if (!ntfy.topic) return false;
  const res = await fetchFn(`${ntfy.server.replace(/\/+$/, '')}/${encodeURIComponent(ntfy.topic)}`, {
    method: 'POST',
    headers: { Title: String(title).slice(0, 200), Priority: String(priority), ...(tags ? { Tags: tags } : {}) },
    body: String(body).slice(0, 1000),
    signal: AbortSignal.timeout(10_000)
  });
  return res.ok;
}
