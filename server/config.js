import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));
const LEGACY_CONFIG_DIR = path.join(ROOT_DIR, 'config');

export function clickerHome() {
  return process.env.CLICKER_HOME || path.join(os.homedir(), '.clicker');
}

export function configPath() {
  return path.join(clickerHome(), 'config.json');
}

export function authPath() {
  return path.join(clickerHome(), 'auth.json');
}

export function chatPath() {
  return path.join(clickerHome(), 'chat.json');
}

export const DEFAULT_CONFIG = {
  server: {
    host: '127.0.0.1',
    port: 3847
  },
  agent: {
    type: 'none',
    timeoutSec: 900
  },
  // A shell from the phone is as powerful as sitting at the PC, so the owner switches it on.
  terminal: { enabled: false }
};

function mergeConfig(base, override) {
  const out = { ...base };
  for (const [key, value] of Object.entries(override || {})) {
    if (value && typeof value === 'object' && !Array.isArray(value) && base[key] && typeof base[key] === 'object') {
      out[key] = mergeConfig(base[key], value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

async function copyIfMissing(from, to) {
  if (fsSync.existsSync(to) || !fsSync.existsSync(from)) return false;
  await fs.copyFile(from, to);
  await fs.chmod(to, 0o600);
  return true;
}

// Moves auth + chat history from the old in-repo config/ folder to ~/.clicker on first run,
// so existing phones keep working with the same key.
export async function migrateLegacyFiles() {
  await fs.mkdir(clickerHome(), { recursive: true, mode: 0o700 });
  await copyIfMissing(path.join(LEGACY_CONFIG_DIR, 'remote-auth.json'), authPath());
  await copyIfMissing(path.join(LEGACY_CONFIG_DIR, 'remote-chat.json'), chatPath());
}

export async function loadConfig() {
  try {
    const raw = await fs.readFile(configPath(), 'utf8');
    return mergeConfig(DEFAULT_CONFIG, JSON.parse(raw));
  } catch (err) {
    if (err.code === 'ENOENT') return structuredClone(DEFAULT_CONFIG);
    throw new Error(`Invalid ${configPath()}: ${err.message}`);
  }
}

export async function saveConfig(config) {
  await fs.mkdir(clickerHome(), { recursive: true, mode: 0o700 });
  await fs.writeFile(configPath(), `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
}

export async function ensureAuthToken() {
  if (process.env.CLICKER_AUTH_TOKEN) {
    return process.env.CLICKER_AUTH_TOKEN.trim();
  }
  await migrateLegacyFiles();
  try {
    const parsed = JSON.parse(await fs.readFile(authPath(), 'utf8'));
    if (parsed?.token) return String(parsed.token);
  } catch {
    // Generate a fresh key on first run
  }
  return rotateAuthToken();
}

export async function rotateAuthToken() {
  await fs.mkdir(clickerHome(), { recursive: true, mode: 0o700 });
  const token = crypto.randomBytes(24).toString('hex');
  await fs.writeFile(
    authPath(),
    JSON.stringify({ token, createdAt: new Date().toISOString() }, null, 2),
    { mode: 0o600 }
  );
  return token;
}

export function verifyToken(provided = '', expected = '') {
  if (!expected || !provided) return false;
  const a = Buffer.from(String(provided).trim(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function verifyBearerToken(authHeader = '', expectedToken = '') {
  const match = String(authHeader).match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  return verifyToken(match[1], expectedToken);
}
