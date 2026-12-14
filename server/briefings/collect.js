import { hashKey } from './store.js';

const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 ClickerBriefings/1.0';
const FETCH_TIMEOUT_MS = 20000;
const MAX_ITEMS_PER_SOURCE = 40;
const FIRST_RUN_ITEMS = 12;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

export function decodeEntities(text = '') {
  return text.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, code) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[code.toLowerCase()] ?? m;
  });
}

export function stripTags(html = '') {
  return decodeEntities(
    html
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function tagContent(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return m ? m[1] : '';
}

function attr(tagHtml, name) {
  const m = tagHtml.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? decodeEntities(m[2] ?? m[3] ?? m[4] ?? '') : '';
}

function absolute(href, base) {
  try {
    return new URL(href, base).href;
  } catch {
    return '';
  }
}

export function isFeed(body = '', contentType = '') {
  return /(rss|atom|xml)/i.test(contentType) || /^\s*(<\?xml[^>]*>\s*)?<(rss|feed|rdf:RDF)\b/i.test(body);
}

export function parseFeed(xml, baseUrl) {
  const blocks = xml.match(/<(item|entry)\b[\s\S]*?<\/\1>/gi) || [];
  return blocks.slice(0, MAX_ITEMS_PER_SOURCE).map((block) => {
    const title = stripTags(tagContent(block, 'title'));
    let link = stripTags(tagContent(block, 'link'));
    if (!link) {
      const linkTag = block.match(/<link\b[^>]*>/gi)?.find((t) => !/rel=["'](?!alternate)/i.test(t)) || '';
      link = attr(linkTag, 'href');
    }
    const summary = stripTags(
      tagContent(block, 'description') || tagContent(block, 'summary') || tagContent(block, 'content:encoded') || tagContent(block, 'content')
    ).slice(0, 600);
    const date = stripTags(tagContent(block, 'pubDate') || tagContent(block, 'published') || tagContent(block, 'updated') || tagContent(block, 'dc:date'));
    const mediaTag =
      block.match(/<media:(content|thumbnail)\b[^>]*>/i)?.[0] || block.match(/<enclosure\b[^>]*type=["']image[^>]*>/i)?.[0] || '';
    let image = attr(mediaTag, 'url');
    if (!image) image = attr(block.match(/<img\b[^>]*>/i)?.[0] || '', 'src');
    return {
      title,
      url: absolute(link, baseUrl),
      summary,
      date,
      image: image ? absolute(image, baseUrl) : ''
    };
  }).filter((item) => item.title || item.summary);
}

export function findFeedLink(html, baseUrl) {
  const tags = html.match(/<link\b[^>]*>/gi) || [];
  const tag = tags.find((t) => /rel=["']?alternate/i.test(t) && /application\/(rss|atom)\+xml/i.test(t));
  return tag ? absolute(attr(tag, 'href'), baseUrl) : '';
}

export function metaContent(html, prop) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  const tag = tags.find((t) => new RegExp(`(property|name)=["']${prop}["']`, 'i').test(t));
  return tag ? attr(tag, 'content') : '';
}

// Turns an ordinary web page into "items": headline links + a short text excerpt.
export function parseHtmlPage(html, baseUrl) {
  const body = html.replace(/<(script|style|noscript|svg|header|footer|nav)[\s\S]*?<\/\1>/gi, ' ');
  const host = new URL(baseUrl).hostname;
  const items = [];
  const seenUrls = new Set();
  for (const m of body.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const text = stripTags(m[2]);
    if (text.length < 28 || text.length > 220) continue;
    const url = absolute(attr(m[0], 'href'), baseUrl);
    if (!url.startsWith('http') || seenUrls.has(url)) continue;
    let sameSite = false;
    try {
      sameSite = new URL(url).hostname.endsWith(host.replace(/^www\./, ''));
    } catch {
      continue;
    }
    if (!sameSite) continue;
    seenUrls.add(url);
    items.push({ title: text, url, summary: '', date: '', image: '' });
    if (items.length >= MAX_ITEMS_PER_SOURCE) break;
  }
  return {
    title: stripTags(tagContent(html, 'title')),
    image: absolute(metaContent(html, 'og:image'), baseUrl),
    items,
    excerpt: stripTags(body).slice(0, 4000)
  };
}

async function fetchText(url, fetchFn = fetch) {
  const res = await fetchFn(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
    redirect: 'follow',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { body: await res.text(), contentType: res.headers.get('content-type') || '', finalUrl: res.url || url };
}

async function collectViaFetch(source, fetchFn) {
  const page = await fetchText(source.url, fetchFn);
  if (isFeed(page.body, page.contentType)) {
    return { items: parseFeed(page.body, page.finalUrl), via: 'feed' };
  }
  const feedUrl = findFeedLink(page.body, page.finalUrl);
  if (feedUrl) {
    try {
      const feed = await fetchText(feedUrl, fetchFn);
      const items = parseFeed(feed.body, feed.finalUrl);
      if (items.length) return { items, via: 'feed' };
    } catch {
      // Fall back to reading the page itself
    }
  }
  const parsed = parseHtmlPage(page.body, page.finalUrl);
  return { items: parsed.items, excerpt: parsed.excerpt, via: 'page' };
}

// For sites that need the user's login or heavy JavaScript: open in the user's Chrome, read, close.
async function collectViaBrowser(source, callServer) {
  const tab = await callServer('open_tab', { url: source.url, active: false, waitForLoad: true });
  try {
    const [read, links] = await Promise.all([
      callServer('read_text', { tabId: tab.id, maxChars: 20000 }),
      callServer('query_dom', { tabId: tab.id, selector: 'a[href]', limit: 250, attrs: ['href'] }).catch(() => ({ items: [] }))
    ]);
    const items = [];
    const seenUrls = new Set();
    for (const link of links.items || []) {
      const title = String(link.text || link.name || '').replace(/\s+/g, ' ').trim();
      const url = absolute(link.attrs?.href || link.href || '', source.url);
      if (title.length < 28 || title.length > 220 || !url.startsWith('http') || seenUrls.has(url)) continue;
      seenUrls.add(url);
      items.push({ title, url, summary: '', date: '', image: '' });
      if (items.length >= MAX_ITEMS_PER_SOURCE) break;
    }
    // Pages without links (dashboards, chats): treat each new line of text as an item.
    if (items.length < 3) {
      const lines = String(read.text || '')
        .split(/(?<=[.!?])\s+|\n+/)
        .map((l) => l.trim())
        .filter((l) => l.length >= 40)
        .slice(0, 80);
      for (const line of lines) items.push({ title: line.slice(0, 220), url: source.url, summary: line, date: '', image: '' });
    }
    return { items, excerpt: String(read.text || '').slice(0, 4000), via: 'browser' };
  } finally {
    await callServer('close_tab', { tabId: tab.id }).catch(() => {});
  }
}

export function itemKey(item) {
  return hashKey(item.url && item.url !== '' ? `${item.url}|${item.title}` : item.title);
}

/**
 * Collects every enabled source and keeps only items not reported before.
 * Returns { perSource: [{ source, newItems, via, error }], seen }.
 */
const MAX_PARALLEL = 6;

async function mapLimited(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return results;
}

async function collectOne(source, fetchFn, callServer) {
  if (source.mode === 'browser') return collectViaBrowser(source, callServer);
  try {
    return await collectViaFetch(source, fetchFn);
  } catch (err) {
    if (/HTTP 4\d\d/.test(err.message)) throw err;
    await new Promise((r) => setTimeout(r, 1500));
    return collectViaFetch(source, fetchFn);
  }
}

export async function collectSources(sources, seen, { fetchFn = fetch, callServer } = {}) {
  const results = await mapLimited(
    sources.filter((s) => s.enabled !== false),
    MAX_PARALLEL,
    async (source) => {
        try {
          const collected = await collectOne(source, fetchFn, callServer);
          const known = new Set(seen[source.id] || []);
          const firstRun = !seen[source.id];
          let fresh = collected.items.filter((item) => !known.has(itemKey(item)));
          if (firstRun) fresh = fresh.slice(0, FIRST_RUN_ITEMS);
          seen[source.id] = [...(seen[source.id] || []), ...collected.items.map(itemKey)];
          return { source, newItems: fresh, via: collected.via, excerpt: collected.excerpt || '' };
        } catch (err) {
          const detail = err.cause?.code || err.cause?.message;
          return { source, newItems: [], via: 'error', error: detail ? `${err.message} (${detail})` : err.message || String(err) };
        }
    }
  );
  return { perSource: results, seen };
}

export async function fetchPreviewImage(url, fetchFn = fetch) {
  try {
    const page = await fetchText(url, fetchFn);
    return absolute(metaContent(page.body, 'og:image') || metaContent(page.body, 'twitter:image'), page.finalUrl);
  } catch {
    return '';
  }
}
