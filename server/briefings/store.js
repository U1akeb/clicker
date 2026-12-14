import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { clickerHome } from '../config.js';

export function briefingsDir() {
  return path.join(clickerHome(), 'briefings');
}

const file = (name) => path.join(briefingsDir(), name);

async function readJson(name, fallback) {
  try {
    return JSON.parse(await fs.readFile(file(name), 'utf8'));
  } catch {
    return fallback;
  }
}

async function writeJson(name, value) {
  await fs.mkdir(path.dirname(file(name)), { recursive: true, mode: 0o700 });
  const target = file(name);
  const tmp = `${target}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  await fs.rename(tmp, target);
}

export function hashKey(value) {
  return crypto.createHash('sha1').update(String(value)).digest('hex').slice(0, 16);
}

// ---------- Sources ----------

export async function listSources() {
  return readJson('sources.json', []);
}

export async function addSource({ url, name, focus = '', mode = 'auto', topic = '' }) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Not a valid URL: ${url}`);
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Only http(s) sources are supported.');
  if (!['auto', 'browser'].includes(mode)) throw new Error('mode must be "auto" or "browser".');
  const sources = await listSources();
  if (sources.some((s) => s.url === parsed.href)) throw new Error('That source is already added.');
  const source = {
    id: crypto.randomUUID().slice(0, 8),
    name: name || parsed.hostname.replace(/^www\./, ''),
    url: parsed.href,
    focus,
    mode,
    topic,
    enabled: true,
    addedAt: new Date().toISOString()
  };
  sources.push(source);
  await writeJson('sources.json', sources);
  return source;
}

export async function updateSource(id, patch) {
  const sources = await listSources();
  const source = sources.find((s) => s.id === id);
  if (!source) throw new Error(`Source "${id}" not found.`);
  for (const key of ['name', 'focus', 'mode', 'enabled']) {
    if (patch[key] !== undefined) source[key] = patch[key];
  }
  await writeJson('sources.json', sources);
  return source;
}

export async function removeSource(id) {
  const sources = await listSources();
  const next = sources.filter((s) => s.id !== id && s.url !== id);
  if (next.length === sources.length) throw new Error(`Source "${id}" not found.`);
  await writeJson('sources.json', next);
  const seen = await readJson('seen.json', {});
  delete seen[id];
  await writeJson('seen.json', seen);
}

// ---------- Seen items (what was already reported) ----------

const MAX_SEEN_PER_SOURCE = 600;

export async function loadSeen() {
  return readJson('seen.json', {});
}

export async function saveSeen(seen) {
  for (const id of Object.keys(seen)) {
    seen[id] = seen[id].slice(-MAX_SEEN_PER_SOURCE);
  }
  await writeJson('seen.json', seen);
}

// ---------- Briefings ----------

export async function saveBriefing(briefing) {
  await writeJson(path.join('history', `${briefing.id}.json`), briefing);
  return briefing;
}

export async function getBriefing(id) {
  if (!/^[\w-]+$/.test(id)) throw new Error('Invalid briefing id.');
  const briefing = await readJson(path.join('history', `${id}.json`), null);
  if (!briefing) throw new Error(`Briefing "${id}" not found.`);
  return briefing;
}

export async function listBriefings(limit = 30) {
  let names = [];
  try {
    names = await fs.readdir(file('history'));
  } catch {
    return [];
  }
  const ids = names
    .filter((n) => n.endsWith('.json'))
    .map((n) => n.slice(0, -5))
    .sort()
    .reverse()
    .slice(0, limit);
  const out = [];
  for (const id of ids) {
    const b = await readJson(path.join('history', `${id}.json`), null);
    if (!b) continue;
    out.push({
      id: b.id,
      createdAt: b.createdAt,
      headline: b.headline,
      storyCount: b.stories?.length || 0,
      mustKnow: (b.stories || []).filter((s) => s.importance === 'must').length,
      image: b.stories?.find((s) => s.image)?.image || null
    });
  }
  return out;
}

// ---------- Feedback (learns what the user cares about) ----------

export async function addFeedback({ briefingId, storyId, action }) {
  if (!['save', 'dismiss', 'more', 'unsave'].includes(action)) throw new Error('Unknown feedback action.');
  const briefing = await getBriefing(briefingId);
  const story = briefing.stories.find((s) => s.id === storyId);
  if (!story) throw new Error('Story not found.');
  if (action === 'save' || action === 'unsave') {
    story.saved = action === 'save';
    await saveBriefing(briefing);
  } else if (action === 'dismiss') {
    story.dismissed = true;
    await saveBriefing(briefing);
  }
  const feedback = await readJson('feedback.json', []);
  feedback.push({ action, title: story.title, topic: story.topic, at: new Date().toISOString() });
  await writeJson('feedback.json', feedback.slice(-300));
  return story;
}

export async function loadFeedback() {
  return readJson('feedback.json', []);
}

export async function loadState() {
  return readJson('state.json', {});
}

export async function saveState(state) {
  await writeJson('state.json', state);
}
