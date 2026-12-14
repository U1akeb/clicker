import crypto from 'node:crypto';
import os from 'node:os';
import { AGENT_PRESETS, runCommandAgent } from '../agents.js';

const MAX_MATERIAL_CHARS = 90000;
const MAX_ARG_PROMPT = 120000;

// Briefings only need the model to read and write, so presets run without tools.
// Claude reads the prompt from stdin (no argv size limit).
const BRIEFING_COMMANDS = {
  claude: ['claude', '-p', '--output-format', 'text'],
  opencode: ['opencode', 'run', '{prompt}'],
  codex: ['codex', 'exec', '{prompt}'],
  gemini: ['gemini', '-p', '{prompt}']
};

export function briefingCommand(agent = {}) {
  if (BRIEFING_COMMANDS[agent.type]) return [...BRIEFING_COMMANDS[agent.type]];
  if (agent.type === 'command' && Array.isArray(agent.command) && agent.command.length) return [...agent.command];
  if (AGENT_PRESETS[agent.type]) return [...AGENT_PRESETS[agent.type].command];
  throw new Error(
    'Briefings need an AI agent. Run `clicker agent set claude` (or opencode, codex, gemini) on your PC.'
  );
}

export function buildMaterial(perSource) {
  const lines = [];
  const refs = new Map();
  let total = 0;
  perSource.forEach((entry, si) => {
    if (!entry.newItems.length) return;
    const sid = `S${si + 1}`;
    const header = `\n## ${sid} · ${entry.source.name} (${entry.source.url})${entry.source.focus ? `\nUser cares about: ${entry.source.focus}` : ''}`;
    lines.push(header);
    total += header.length;
    entry.newItems.forEach((item, ii) => {
      const ref = `${sid}.${ii + 1}`;
      const line = `[${ref}] ${item.title}${item.date ? ` (${item.date})` : ''}${item.summary && item.summary !== item.title ? ` — ${item.summary.slice(0, 400)}` : ''}`;
      if (total + line.length > MAX_MATERIAL_CHARS) return;
      lines.push(line);
      total += line.length;
      refs.set(ref, { sourceId: entry.source.id, sourceName: entry.source.name, title: item.title, url: item.url, image: item.image || '' });
    });
  });
  return { text: lines.join('\n'), refs };
}

export function buildBriefingPrompt({ material, profile = {}, feedback = [], now = new Date() }) {
  const saved = feedback.filter((f) => f.action === 'save' || f.action === 'more').slice(-25).map((f) => f.topic || f.title);
  const dismissed = feedback.filter((f) => f.action === 'dismiss').slice(-25).map((f) => f.topic || f.title);
  return `You are the editor of a personal news briefing${profile.name ? ` for ${profile.name}` : ''}.
Today is ${now.toDateString()}, ${now.toTimeString().slice(0, 5)}.
${profile.interests ? `Their interests: ${profile.interests}\n` : ''}${profile.topics?.length ? `Topics they follow: ${profile.topics.join(', ')}\n` : ''}${saved.length ? `They liked: ${[...new Set(saved)].join('; ')}\n` : ''}${dismissed.length ? `They were NOT interested in: ${[...new Set(dismissed)].join('; ')}\n` : ''}
Below is everything NEW on the websites they follow since the last briefing. Each line has a reference like [S1.3].

Your job:
- Pick only what is genuinely informative or important for them. Skip ads, navigation links, duplicates, fluff and clickbait.
- Merge items about the same event into one story.
- Write clearly and simply, like a smart friend explaining it. No hype.
- importance: "must" = they really should know this, "useful" = good to know, "fyi" = minor.
- At most 12 stories, most important first. Fewer is fine. If nothing matters, return an empty stories list.

Reply with ONLY a JSON object, no markdown fences, exactly in this shape:
{
  "headline": "one short line capturing the most important thing",
  "overview": "2-3 sentence summary of the whole briefing",
  "stories": [
    {
      "title": "short clear title",
      "summary": "2-4 sentences: what happened",
      "whyItMatters": "1 sentence: why it matters to them",
      "importance": "must" | "useful" | "fyi",
      "topic": "1-3 word topic, e.g. AI, Security, Mobile",
      "refs": ["S1.3", "S2.1"]
    }
  ]
}

NEW MATERIAL:
${material}`;
}

export function extractJson(output = '') {
  const fenced = output.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : output;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('The agent did not return JSON.');
  return JSON.parse(candidate.slice(start, end + 1));
}

const IMPORTANCE = ['must', 'useful', 'fyi'];

export function normalizeBriefing(raw, refs) {
  const stories = (Array.isArray(raw.stories) ? raw.stories : []).slice(0, 12).map((s) => {
    const storyRefs = (Array.isArray(s.refs) ? s.refs : [])
      .map((r) => refs.get(String(r).replace(/[[\]]/g, '')))
      .filter(Boolean);
    return {
      id: crypto.randomUUID().slice(0, 8),
      title: String(s.title || '').slice(0, 200),
      summary: String(s.summary || '').slice(0, 1200),
      whyItMatters: String(s.whyItMatters || '').slice(0, 400),
      importance: IMPORTANCE.includes(s.importance) ? s.importance : 'useful',
      topic: String(s.topic || 'General').slice(0, 40),
      sources: storyRefs.map(({ sourceName, title, url }) => ({ name: sourceName, title, url })),
      image: storyRefs.find((r) => r.image)?.image || '',
      saved: false
    };
  });
  stories.sort((a, b) => IMPORTANCE.indexOf(a.importance) - IMPORTANCE.indexOf(b.importance));
  return {
    headline: String(raw.headline || stories[0]?.title || 'Your briefing').slice(0, 200),
    overview: String(raw.overview || '').slice(0, 800),
    stories
  };
}

export async function composeBriefing({ perSource, agent, profile, feedback, spawnFn }) {
  const { text, refs } = buildMaterial(perSource);
  if (!refs.size) return null;
  const prompt = buildBriefingPrompt({ material: text, profile, feedback });
  const argv = briefingCommand(agent);
  const usesArg = argv.some((a) => a.includes('{prompt}'));
  const output = await runCommandAgent({
    argv,
    prompt: usesArg ? prompt.slice(0, MAX_ARG_PROMPT) : '',
    stdinText: usesArg ? undefined : prompt,
    cwd: agent.cwd || os.homedir(),
    env: process.env,
    timeoutSec: Math.max(120, Number(agent.timeoutSec) || 600),
    spawnFn
  });
  return normalizeBriefing(extractJson(output), refs);
}
