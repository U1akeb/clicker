import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { collectSources, findFeedLink, isFeed, parseFeed, parseHtmlPage } from '../server/briefings/collect.js';
import { buildMaterial, extractJson, normalizeBriefing } from '../server/briefings/compose.js';
import { dueSlot, runBriefing } from '../server/briefings/index.js';

const RSS = `<?xml version="1.0"?><rss><channel><title>Tech</title>
<item><title>Big &amp; new chip</title><link>https://ex.com/chip</link><pubDate>Mon, 14 Dec 2026</pubDate>
<description><![CDATA[<p>Faster <b>chips</b> arrive.</p>]]></description><media:content url="https://ex.com/chip.jpg"/></item>
<item><title>Second story</title><link>https://ex.com/two</link><description>Two</description></item>
</channel></rss>`;

const ATOM = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Atom post</title>
<link rel="alternate" href="/atom-post"/><updated>2026-12-14</updated><summary>Hello atom</summary></entry></feed>`;

const HTML = `<html><head><title>News site</title>
<link rel="alternate" type="application/rss+xml" href="/feed.xml">
<meta property="og:image" content="/cover.png"></head><body>
<nav><a href="/about">About us and all the other navigation links here</a></nav>
<a href="/story-1">A long enough headline about something important today</a>
<a href="https://other.com/x">An external link that should be ignored by the parser</a>
<a href="/short">Short</a></body></html>`;

test('parseFeed reads RSS and Atom with entities, CDATA and images', () => {
  const rss = parseFeed(RSS, 'https://ex.com/feed');
  assert.equal(rss.length, 2);
  assert.equal(rss[0].title, 'Big & new chip');
  assert.equal(rss[0].summary, 'Faster chips arrive.');
  assert.equal(rss[0].image, 'https://ex.com/chip.jpg');
  const atom = parseFeed(ATOM, 'https://blog.ex.com/');
  assert.equal(atom[0].url, 'https://blog.ex.com/atom-post');
  assert.ok(isFeed(ATOM));
  assert.ok(!isFeed(HTML, 'text/html'));
});

test('parseHtmlPage keeps same-site headline links and finds feeds', () => {
  const page = parseHtmlPage(HTML, 'https://news.ex.com/');
  assert.deepEqual(page.items.map((i) => i.url), ['https://news.ex.com/story-1']);
  assert.equal(page.image, 'https://news.ex.com/cover.png');
  assert.equal(findFeedLink(HTML, 'https://news.ex.com/'), 'https://news.ex.com/feed.xml');
});

test('collectSources only returns items not seen before', async () => {
  const fetchFn = async () => new Response(RSS, { headers: { 'content-type': 'application/rss+xml' } });
  const source = { id: 's1', name: 'Ex', url: 'https://ex.com/feed', mode: 'auto' };
  const first = await collectSources([source], {}, { fetchFn });
  assert.equal(first.perSource[0].newItems.length, 2);
  const second = await collectSources([source], first.seen, { fetchFn });
  assert.equal(second.perSource[0].newItems.length, 0);
});

test('collectSources reports per-source errors without failing others', async () => {
  const fetchFn = async (url) => (url.includes('bad') ? new Response('', { status: 500 }) : new Response(RSS));
  const { perSource } = await collectSources(
    [
      { id: 'a', name: 'Bad', url: 'https://bad.com/', mode: 'auto' },
      { id: 'b', name: 'Good', url: 'https://ex.com/feed', mode: 'auto' }
    ],
    {},
    { fetchFn }
  );
  assert.match(perSource[0].error, /500/);
  assert.equal(perSource[1].newItems.length, 2);
});

test('extractJson tolerates fences and chatter; normalizeBriefing maps refs to real links', () => {
  const raw = extractJson('Sure!\n```json\n{"headline":"H","stories":[{"title":"T","importance":"fyi","refs":["S1.1"]},{"title":"M","importance":"must","refs":["[S1.2]","S9.9"]}]}\n```');
  const refs = new Map([
    ['S1.1', { sourceName: 'Ex', title: 'a', url: 'https://ex.com/a', image: 'https://ex.com/a.jpg' }],
    ['S1.2', { sourceName: 'Ex', title: 'b', url: 'https://ex.com/b', image: '' }]
  ]);
  const b = normalizeBriefing(raw, refs);
  assert.equal(b.stories[0].importance, 'must', 'must-know stories come first');
  assert.equal(b.stories[0].sources[0].url, 'https://ex.com/b');
  assert.equal(b.stories[1].image, 'https://ex.com/a.jpg');
});

test('buildMaterial labels every new item with a reference', () => {
  const { text, refs } = buildMaterial([
    { source: { id: 's', name: 'Ex', url: 'https://ex.com', focus: 'AI' }, newItems: [{ title: 'One', url: 'https://ex.com/1' }] },
    { source: { id: 't', name: 'Empty', url: 'https://e.com' }, newItems: [] }
  ]);
  assert.match(text, /\[S1\.1\] One/);
  assert.match(text, /User cares about: AI/);
  assert.equal(refs.size, 1);
});

test('dueSlot fires once per slot and catches up within 6 hours', () => {
  const now = new Date(2026, 11, 14, 9, 30);
  assert.equal(dueSlot(['08:00', '20:00'], null, now), '2026-12-14 08:00');
  assert.equal(dueSlot(['08:00', '20:00'], '2026-12-14 08:00', now), null);
  assert.equal(dueSlot(['08:00'], null, new Date(2026, 11, 14, 15, 0)), null, 'too late to catch up');
  assert.equal(dueSlot(['20:00'], '2026-12-13 08:00', new Date(2026, 11, 14, 1, 0)), '2026-12-13 20:00');
});

test('runBriefing collects, asks the agent, saves and delivers', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'clicker-brief-'));
  process.env.CLICKER_HOME = home;
  t.after(() => {
    delete process.env.CLICKER_HOME;
    fs.rmSync(home, { recursive: true, force: true });
  });
  const { addSource } = await import('../server/briefings/store.js');
  await addSource({ url: 'https://ex.com/feed' });

  const fetchFn = async () => new Response(RSS, { headers: { 'content-type': 'application/rss+xml' } });
  let prompt = '';
  const spawnFn = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = Object.assign(new EventEmitter(), { end: (text) => { prompt = text; } });
    child.kill = () => {};
    setImmediate(() => {
      child.stdout.emit('data', Buffer.from(JSON.stringify({
        headline: 'Chips got faster',
        overview: 'One big story.',
        stories: [{ title: 'New chip', summary: 'Faster.', whyItMatters: 'Speed.', importance: 'must', topic: 'Hardware', refs: ['S1.1'] }]
      })));
      child.emit('close', 0);
    });
    return child;
  };
  const delivered = [];
  const briefing = await runBriefing({
    config: { agent: { type: 'claude' }, briefings: { interests: 'hardware' } },
    fetchFn,
    spawnFn,
    deliver: async (b) => delivered.push(b)
  });
  assert.match(prompt, /\[S1\.1\] Big & new chip/);
  assert.match(prompt, /Their interests: hardware/);
  assert.equal(briefing.stories[0].sources[0].url, 'https://ex.com/chip');
  assert.equal(briefing.stories[0].image, 'https://ex.com/chip.jpg');
  assert.equal(delivered.length, 1);

  const again = await runBriefing({ config: { agent: { type: 'claude' } }, fetchFn, spawnFn });
  assert.equal(again.stories.length, 0, 'nothing new the second time');
});
