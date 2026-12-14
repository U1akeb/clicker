import { collectSources, fetchPreviewImage } from './collect.js';
import { composeBriefing } from './compose.js';
import { CATALOG } from './catalog.js';
import {
  listSources,
  loadFeedback,
  loadSeen,
  loadState,
  saveBriefing,
  saveSeen,
  saveState
} from './store.js';

function topicLabels(ids = []) {
  return ids.map((id) => CATALOG.find((t) => t.id === id)?.label).filter(Boolean);
}

export const DEFAULT_BRIEFING_CONFIG = {
  enabled: true,
  times: ['08:00', '20:00'],
  name: '',
  interests: '',
  topics: [],
  ntfy: { server: 'https://ntfy.sh', topic: '' }
};

const CATCH_UP_HOURS = 6;
const MAX_IMAGE_LOOKUPS = 8;

let running = null;
let lastError = null;

export function briefingSettings(config) {
  return { ...DEFAULT_BRIEFING_CONFIG, ...(config.briefings || {}), ntfy: { ...DEFAULT_BRIEFING_CONFIG.ntfy, ...(config.briefings?.ntfy || {}) } };
}

function briefingId(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

async function addPreviewImages(stories, fetchFn) {
  const missing = stories.filter((s) => !s.image && s.sources[0]?.url).slice(0, MAX_IMAGE_LOOKUPS);
  await Promise.all(
    missing.map(async (story) => {
      story.image = await fetchPreviewImage(story.sources[0].url, fetchFn);
    })
  );
}

export async function sendNtfy(settings, briefing, fetchFn = fetch) {
  const { server, topic } = settings.ntfy;
  if (!topic) return false;
  const must = briefing.stories.filter((s) => s.importance === 'must').length;
  const res = await fetchFn(`${server.replace(/\/+$/, '')}/${encodeURIComponent(topic)}`, {
    method: 'POST',
    headers: {
      Title: `📰 ${briefing.headline}`.slice(0, 200),
      Tags: must ? 'rotating_light' : 'newspaper',
      Priority: must ? '4' : '3'
    },
    body: `${briefing.stories.length} stories${must ? ` · ${must} must-know` : ''}. ${briefing.overview}`.slice(0, 1000),
    signal: AbortSignal.timeout(10000)
  });
  return res.ok;
}

export function formatBriefingForChat(briefing) {
  const badge = { must: '🔥', useful: '📌', fyi: '💤' };
  const lines = [`📰 ${briefing.headline}`, '', briefing.overview, ''];
  for (const story of briefing.stories) {
    lines.push(`${badge[story.importance]} ${story.title}`);
    lines.push(story.summary);
    if (story.whyItMatters) lines.push(`→ ${story.whyItMatters}`);
    if (story.sources[0]?.url) lines.push(story.sources[0].url);
    lines.push('');
  }
  return lines.join('\n').trim();
}

/**
 * Collects all sources, has the agent write the briefing, saves it and notifies.
 * deliver(briefing) is called after saving (e.g. to post it into the phone chat).
 */
export async function runBriefing({ config, callServer, deliver, fetchFn = fetch, spawnFn, reason = 'manual' }) {
  if (running) return running;
  running = (async () => {
    const started = Date.now();
    const settings = briefingSettings(config);
    const sources = await listSources();
    if (!sources.length) throw new Error('No sources yet. Add one with: clicker brief add <url>');

    const seen = await loadSeen();
    const { perSource } = await collectSources(sources, seen, { fetchFn, callServer });
    const errors = perSource.filter((p) => p.error).map((p) => ({ source: p.source.name, error: p.error }));
    const newItemCount = perSource.reduce((n, p) => n + p.newItems.length, 0);

    const composed = newItemCount
      ? await composeBriefing({
          perSource,
          agent: settings.agent || config.agent,
          profile: { name: settings.name, interests: settings.interests, topics: topicLabels(settings.topics) },
          feedback: await loadFeedback(),
          spawnFn
        })
      : null;

    // Only remember items as "seen" once they made it into a briefing.
    await saveSeen(seen);

    const briefing = {
      id: briefingId(),
      createdAt: new Date().toISOString(),
      reason,
      ...(composed || { headline: 'Nothing new since last time', overview: 'Your sources have no new updates.', stories: [] }),
      stats: {
        sources: sources.length,
        newItems: newItemCount,
        durationMs: Date.now() - started
      },
      errors
    };
    await addPreviewImages(briefing.stories, fetchFn);
    await saveBriefing(briefing);

    const state = await loadState();
    state.lastRunAt = briefing.createdAt;
    state.lastBriefingId = briefing.id;
    await saveState(state);

    if (briefing.stories.length) {
      await sendNtfy(settings, briefing, fetchFn).catch(() => false);
      await deliver?.(briefing);
    }
    lastError = null;
    return briefing;
  })();
  try {
    return await running;
  } catch (err) {
    lastError = { message: err.message, at: new Date().toISOString() };
    throw err;
  } finally {
    running = null;
  }
}

export function briefingStatus() {
  return { running: Boolean(running), lastError };
}

// Returns the slot ("YYYY-MM-DD HH:MM") that is due now, or null.
export function dueSlot(times, lastSlot, now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const candidates = [];
  for (const dayOffset of [0, -1]) {
    const day = new Date(now);
    day.setDate(day.getDate() + dayOffset);
    for (const time of times) {
      const [h, m] = String(time).split(':').map(Number);
      if (!Number.isInteger(h) || !Number.isInteger(m)) continue;
      const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m);
      if (at <= now && now - at <= CATCH_UP_HOURS * 3600 * 1000) {
        candidates.push({ at, key: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(h)}:${pad(m)}` });
      }
    }
  }
  candidates.sort((a, b) => b.at - a.at);
  const latest = candidates[0];
  if (!latest || (lastSlot && lastSlot >= latest.key)) return null;
  return latest.key;
}

export function nextRunTime(times, now = new Date()) {
  const upcoming = [];
  for (const dayOffset of [0, 1]) {
    for (const time of times) {
      const [h, m] = String(time).split(':').map(Number);
      const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset, h, m);
      if (at > now) upcoming.push(at);
    }
  }
  upcoming.sort((a, b) => a - b);
  return upcoming[0]?.toISOString() || null;
}

export function startBriefingScheduler({ getConfig, runScheduled, intervalMs = 60000 }) {
  const tick = async () => {
    try {
      const config = await getConfig();
      const settings = briefingSettings(config);
      if (!settings.enabled || running) return;
      const state = await loadState();
      const slot = dueSlot(settings.times, state.lastSlot);
      if (!slot) return;
      state.lastSlot = slot;
      await saveState(state);
      await runScheduled(slot);
    } catch (err) {
      console.error('[clicker-briefings]', err.message);
    }
  };
  const timer = setInterval(tick, intervalMs);
  setTimeout(tick, 15000);
  return () => clearInterval(timer);
}
