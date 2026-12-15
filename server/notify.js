import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { ensureAuthToken, loadConfig, saveConfig } from './config.js';

// Phone notifications (new briefing, "your agent needs your OK").
// The PC publishes to a private ntfy topic that the Pocket PC app listens to in the background.
// Messages are encrypted with a key derived from the Pocket PC key, so the relay (ntfy.sh)
// only ever sees scrambled data. The app decrypts them with the key it already has.

const NTFY = 'https://ntfy.sh';
const MAX_TEXT = 1500; // ntfy messages are limited to 4 KB

export async function ensureAlertsTopic() {
  const config = await loadConfig();
  if (config.server.alerts) return config.server.alerts;
  config.server.alerts = `pocketpc-${crypto.randomBytes(12).toString('hex')}`;
  await saveConfig(config);
  return config.server.alerts;
}

export function alertKey(token) {
  return crypto.createHash('sha256').update(`pocketpc-alerts\n${token}`).digest();
}

/** AES-256-GCM. Output: "pp1:" + base64(iv[12] | ciphertext | tag[16]). */
export function encryptAlert(payload, token) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', alertKey(token), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return `pp1:${Buffer.concat([iv, data, cipher.getAuthTag()]).toString('base64')}`;
}

/** Larger data (a whole briefing): gzip, then AES-256-GCM. Output: "pp1z:" + base64(iv | ciphertext | tag). */
export function encryptBlob(value, token) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', alertKey(token), iv);
  const data = Buffer.concat([cipher.update(zlib.gzipSync(JSON.stringify(value))), cipher.final()]);
  return `pp1z:${Buffer.concat([iv, data, cipher.getAuthTag()]).toString('base64')}`;
}

export function decryptBlob(text, token) {
  const raw = Buffer.from(String(text).replace(/^pp1z:/, ''), 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', alertKey(token), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(raw.length - 16));
  const zipped = Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]);
  return JSON.parse(zlib.gunzipSync(zipped).toString('utf8'));
}

export function decryptAlert(message, token) {
  const raw = Buffer.from(String(message).replace(/^pp1:/, ''), 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', alertKey(token), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(raw.length - 16));
  return JSON.parse(Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]).toString('utf8'));
}

/**
 * Sends a notification to the phone.
 * kind: "approval" (id = approval id, shows Approve/Reject buttons), "briefing" (id = briefing id) or "info".
 */
export async function notifyPhone({ kind = 'info', title, body = '', id = '', priority = 3, attachment = null }, fetchFn = fetch) {
  const [config, topic, token] = await Promise.all([loadConfig(), ensureAlertsTopic(), ensureAuthToken()]);
  const payload = { kind, title: String(title).slice(0, 200), body: String(body).slice(0, MAX_TEXT), id: String(id), at: new Date().toISOString() };
  const message = encryptAlert(payload, token);
  // With an attachment (e.g. the whole briefing) the phone can keep the data even if the PC is off later.
  // ntfy.sh keeps attachments for 3 hours; the phone's background listener saves it as soon as it arrives.
  const request = attachment
    ? { method: 'PUT', headers: { Priority: String(priority), Filename: `${kind}.txt`, Message: message }, body: encryptBlob(attachment, token) }
    : { method: 'POST', headers: { Priority: String(priority) }, body: message };
  const sends = [
    fetchFn(`${NTFY}/${topic}`, { ...request, signal: AbortSignal.timeout(20_000) }).then((res) => res.ok)
  ];
  // Older setups that subscribed with the separate ntfy app keep getting plain alerts there.
  const legacy = config.briefings?.ntfy;
  if (legacy?.topic) {
    sends.push(
      fetchFn(`${(legacy.server || NTFY).replace(/\/+$/, '')}/${encodeURIComponent(legacy.topic)}`, {
        method: 'POST',
        headers: { Title: payload.title, Priority: String(priority) },
        body: payload.body,
        signal: AbortSignal.timeout(10_000)
      }).then((res) => res.ok)
    );
  }
  const results = await Promise.allSettled(sends);
  return results.some((r) => r.status === 'fulfilled' && r.value);
}
