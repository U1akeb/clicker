import { callServer } from '../lib/client.js';
import { fillGoogleForm, loadFormProfile } from '../forms/google-form.js';

const FORM_URL_RE = /https?:\/\/(?:docs\.google\.com\/forms|forms\.gle)[^\s"'<>]+/gi;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function isGoogleFormUrl(value = '') {
  return /^https?:\/\/(?:docs\.google\.com\/forms|forms\.gle)\//i.test(String(value).trim());
}

export function cleanExtractedUrl(raw = '') {
  const cleaned = String(raw).trim().replace(/[),.;!?]+$/, '');
  if (!cleaned || cleaned.endsWith('…')) {
    return null;
  }
  return isGoogleFormUrl(cleaned) ? cleaned : null;
}

export function extractFormUrlsFromQueryDom(domResult) {
  const urls = [];
  for (const item of domResult?.items || []) {
    if (item.cx <= 420 || item.cy <= 90) continue;
    const candidate = cleanExtractedUrl(item.attrs?.href || item.href || '');
    if (candidate) urls.push(candidate);
  }
  return urls;
}

export function extractFormUrlsFromSnapshot(snap) {
  const urls = [];
  for (const el of snap?.elements || []) {
    if (el.tag !== 'a' || el.cx <= 420 || el.cy <= 90) continue;
    const fromHref = cleanExtractedUrl(el.href || '');
    if (fromHref) {
      urls.push(fromHref);
      continue;
    }
    const matches = (el.name || '').match(FORM_URL_RE) || [];
    for (const m of matches) {
      const cleaned = cleanExtractedUrl(m);
      if (cleaned) urls.push(cleaned);
    }
  }
  return urls;
}

export function extractFormUrlsFromText(text = '') {
  const urls = [];
  const matches = String(text).match(FORM_URL_RE) || [];
  for (const m of matches) {
    const cleaned = cleanExtractedUrl(m);
    if (cleaned) urls.push(cleaned);
  }
  return urls;
}

async function scanChatForFormUrls(tabId, supportsQueryDom) {
  if (supportsQueryDom) {
    const dom = await callServer('query_dom', {
      tabId,
      selector: '.bubbles-group a[href*="docs.google.com/forms"], .bubbles-group a[href*="forms.gle"], a[href*="docs.google.com/forms"], a[href*="forms.gle"]',
      viewportOnly: true,
      limit: 20,
      attrs: ['href']
    });
    return extractFormUrlsFromQueryDom(dom);
  }

  const [snap, read] = await Promise.all([
    callServer('snapshot', { tabId, viewportOnly: true, limit: 150 }),
    callServer('read_text', { tabId, viewportOnly: true })
  ]);
  const combined = [...extractFormUrlsFromSnapshot(snap), ...extractFormUrlsFromText(read.text)];
  return Array.from(new Set(combined));
}

export async function watchForGoogleFormAndFill({
  tabId,
  profilePath,
  pollMs = 120,
  timeoutSec = 600,
  includeExisting = false,
  submit,
  speedMs = 25
}) {
  const profile = await loadFormProfile(profilePath);
  await callServer('activate_tab', { tabId });

  let supportsQueryDom = true;
  try {
    await callServer('query_dom', { tabId, selector: 'body', limit: 1 });
  } catch {
    supportsQueryDom = false;
  }

  const seenUrls = new Set();
  if (!includeExisting) {
    const initial = await scanChatForFormUrls(tabId, supportsQueryDom);
    for (const url of initial) {
      seenUrls.add(url);
    }
  }

  const startedAt = new Date().toISOString();
  const deadline = Date.now() + Math.max(5, Number(timeoutSec) || 600) * 1000;
  let detectedUrl = null;
  let polls = 0;

  while (Date.now() < deadline) {
    polls += 1;
    const urls = await scanChatForFormUrls(tabId, supportsQueryDom);
    const fresh = urls.find((u) => !seenUrls.has(u));
    if (fresh) {
      detectedUrl = fresh;
      break;
    }
    await sleep(Math.max(60, Number(pollMs) || 120));
  }

  if (!detectedUrl) {
    throw new Error(`Timed out after ${timeoutSec}s waiting for a Google Form link.`);
  }

  const tDetected = performance.now();
  const opened = await callServer('open_tab', { url: detectedUrl, active: true });
  const tOpened = performance.now();

  const fillResult = await fillGoogleForm(opened.id, {
    profile,
    submit,
    speedMs
  });
  const tDone = performance.now();

  return {
    startedAt,
    polls,
    queryMode: supportsQueryDom ? 'query_dom' : 'fallback-snapshot',
    detectedUrl,
    detectToOpenMs: Math.round(tOpened - tDetected),
    totalAfterDetectMs: Math.round(tDone - tDetected),
    ...fillResult
  };
}

