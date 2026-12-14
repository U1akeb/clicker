import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const WINDOWS_PY = fileURLToPath(new URL('./windows.py', import.meta.url));

export const EXTENSION_HELP =
  'Window list needs the Pocket PC desktop extension. It is installed; log out of your PC and back in once to switch it on.';

async function call(...args) {
  try {
    const { stdout } = await run('/usr/bin/python3', [WINDOWS_PY, ...args], { timeout: 8000 });
    return JSON.parse(stdout);
  } catch (err) {
    if (err.code === 3) {
      const missing = new Error(EXTENSION_HELP);
      missing.code = 'EXTENSION_MISSING';
      throw missing;
    }
    throw err;
  }
}

/** Open windows, most recently used first: { id, title, app, appId, focused, minimized, width, height }. */
export async function listWindows() {
  const windows = await call('list');
  return windows.filter((w) => w.title || w.app);
}

export const activateWindow = async (id) => /^\d+$/.test(id) && (await call('activate', id)).ok;
export const closeWindow = async (id) => /^\d+$/.test(id) && (await call('close', id)).ok;
