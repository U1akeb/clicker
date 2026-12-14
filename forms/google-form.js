import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { callBatch, callServer } from '../lib/client.js';

const DEFAULT_PROFILE_PATH = fileURLToPath(new URL('../config/form-profile.json', import.meta.url));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function loadFormProfile(profilePath = DEFAULT_PROFILE_PATH) {
  let raw;
  try {
    raw = await fs.readFile(path.resolve(profilePath), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new Error(`No form profile at ${profilePath}. Copy config/form-profile.example.json to config/form-profile.json and fill in your details.`);
    }
    throw err;
  }
  return JSON.parse(raw);
}

/**
 * Filter out nested listitem option rows in Google Forms so only outermost question cards remain.
 */
export function filterOuterCards(elements = []) {
  const cards = elements.filter((e) => e.role === 'listitem' && (e.rect?.width ?? 0) > 200);
  return cards.filter((card) => {
    return !cards.some(
      (other) =>
        other !== card &&
        other.rect.x <= card.rect.x &&
        other.rect.y <= card.rect.y &&
        other.rect.x + other.rect.width >= card.rect.x + card.rect.width &&
        other.rect.y + other.rect.height >= card.rect.y + card.rect.height
    );
  });
}

export function matchProfileField(label = '', profile = {}) {
  const s = label.toLowerCase();
  if (profile.name && /(full\s*name|your\s*name|\bname\b|ስም)/i.test(s)) {
    return { key: 'name', val: String(profile.name) };
  }
  if (profile.phone && /(phone|mobile|tel|contact|ስልክ)/i.test(s)) {
    return { key: 'phone', val: String(profile.phone) };
  }
  if (profile.department && /(department|dept|major|field|stream|program)/i.test(s)) {
    return { key: 'department', val: String(profile.department) };
  }
  if (profile.year && /(year|batch|grade|level|class)/i.test(s)) {
    return { key: 'year', val: String(profile.year) };
  }
  return null;
}

export function matchOptionText(optText = '', targetKey = '', profile = {}) {
  const opt = optText.toLowerCase().trim();
  const targetVal = String(profile[targetKey] || '').toLowerCase().trim();
  if (!opt || !targetVal) return false;

  if (targetKey === 'department') {
    if (targetVal === 'biomed' || targetVal.includes('biomed')) {
      return opt.includes('biomed') || opt.includes('bme');
    }
    return opt.includes(targetVal);
  }

  if (targetKey === 'year') {
    if (targetVal === '4') {
      return /(?:^|\b)(?:4|4th|fourth)(?:\b|$)/i.test(opt);
    }
    return new RegExp(`(?:^|\\b)${targetVal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\b|$)`, 'i').test(opt);
  }

  return opt === targetVal || opt.includes(targetVal);
}

function getElementsInsideCard(card, elements) {
  return elements.filter(
    (e) =>
      e.ref !== card.ref &&
      e.cy >= card.rect.y &&
      e.cy <= card.rect.y + card.rect.height &&
      e.cx >= card.rect.x &&
      e.cx <= card.rect.x + card.rect.width
  );
}

function pickRandomOption(options) {
  const filtered = options.filter((o) => !/^other:?$/i.test((o.name || '').trim()));
  const pool = filtered.length > 0 ? filtered : options;
  return pool[Math.floor(Math.random() * pool.length)];
}

async function runStepsFast(tabId, steps) {
  if (steps.length === 0) return;
  try {
    await callBatch(tabId, steps);
  } catch (err) {
    if (!String(err.message).includes('Unsupported Clicker action: batch')) {
      throw err;
    }
    for (const step of steps) {
      await callServer(step.action, { tabId, ...(step.params || {}) });
    }
  }
}

async function fillSinglePage(tabId, profile, speedMs = 25) {
  const snap = await callServer('snapshot', { tabId, limit: 250 });
  const elements = snap.elements || [];
  const cards = filterOuterCards(elements);
  const actions = [];
  const immediateSteps = [];
  const dropdownCards = [];
  const skippedRequiredText = [];
  const handledRefs = new Set();

  for (const card of cards) {
    const inside = getElementsInsideCard(card, elements);
    const cardText = card.name || '';
    const profileHit = matchProfileField(cardText, profile);

    // 1. Short answer / paragraph text input
    const textInput = inside.find(
      (e) =>
        (e.tag === 'input' && ['text', 'tel', 'email', 'number', 'url'].includes(e.inputType)) ||
        e.tag === 'textarea'
    );
    if (textInput) {
      handledRefs.add(textInput.ref);
      const hit = matchProfileField(`${textInput.name || ''} ${cardText}`, profile) || profileHit;
      if (hit) {
        immediateSteps.push({
          action: 'type',
          params: { target: { ref: textInput.ref }, text: hit.val, clearFirst: true, speedMs }
        });
        actions.push(`text:${hit.key}=${hit.val}`);
      } else if (cardText.includes('*')) {
        skippedRequiredText.push(cardText.slice(0, 80));
      }
      continue;
    }

    // 2. Dropdown listbox ("Choose") — handled interactively after batch steps
    const listbox = inside.find(
      (e) => e.role === 'listbox' || (e.role === 'option' && /^choose$/i.test((e.name || '').trim()))
    );
    if (listbox) {
      handledRefs.add(listbox.ref);
      dropdownCards.push({ listbox, profileHit });
      continue;
    }

    // 3. Checkboxes (supports already-checked detection so we never accidentally uncheck)
    const checkboxes = inside.filter(
      (e) => e.role === 'checkbox' || (e.tag === 'input' && e.inputType === 'checkbox')
    );
    if (checkboxes.length > 0) {
      const target = profileHit
        ? checkboxes.find((c) => matchOptionText(c.name, profileHit.key, profile))
        : null;
      const pick = target || pickRandomOption(checkboxes);
      if (pick) {
        // Uncheck any wrong pre-checked boxes if editing a response
        for (const box of checkboxes) {
          if (box.ref !== pick.ref && box.checked === true) {
            immediateSteps.push({ action: 'click', params: { target: { ref: box.ref }, speedMs } });
          }
        }
        if (pick.checked !== true) {
          immediateSteps.push({ action: 'click', params: { target: { ref: pick.ref }, speedMs } });
        }
        actions.push(`checkbox:${profileHit?.key || 'random'}=${pick.name}`);
      }
      continue;
    }

    // 4. Radio groups (supports full [role="radio"] list, or single tabindex=0 fallback with ArrowDown)
    const radios = inside.filter((e) => e.role === 'radio');
    if (radios.length > 1) {
      const target = profileHit
        ? radios.find((r) => matchOptionText(r.name, profileHit.key, profile))
        : null;
      const pick = target || pickRandomOption(radios);
      if (pick) {
        if (pick.checked !== true) {
          immediateSteps.push({ action: 'click', params: { target: { ref: pick.ref }, speedMs } });
        }
        actions.push(`radio:${profileHit?.key || 'random'}=${pick.name}`);
      }
      continue;
    }

    if (radios.length === 1) {
      // Fallback if Chrome extension hasn't been reloaded yet (only tabindex=0 radio appears)
      const lines = cardText
        .split(/\n+/)
        .map((s) => s.trim())
        .filter((s) => s && !s.endsWith('*') && (!profileHit || !s.toLowerCase().includes(profileHit.key)));
      const targetIdx = profileHit
        ? lines.findIndex((l) => matchOptionText(l, profileHit.key, profile))
        : Math.floor(Math.random() * Math.max(1, lines.length));
      const selectedIdx = targetIdx >= 0 ? targetIdx : 0;

      await runStepsFast(tabId, immediateSteps);
      immediateSteps.length = 0;

      await callServer('click', { tabId, target: { ref: radios[0].ref }, speedMs });
      for (let step = 0; step < selectedIdx; step += 1) {
        await callServer('key', { tabId, key: 'ArrowDown' });
      }
      actions.push(`radio-arrow:${profileHit?.key || 'random'}=${lines[selectedIdx] || radios[0].name}`);
    }
  }

  // Fallback for standalone text inputs outside outer cards
  for (const el of elements) {
    if (handledRefs.has(el.ref)) continue;
    if (
      (el.tag === 'input' && ['text', 'tel', 'email', 'number', 'url'].includes(el.inputType)) ||
      el.tag === 'textarea'
    ) {
      const hit = matchProfileField(el.name || '', profile);
      if (hit) {
        immediateSteps.push({
          action: 'type',
          params: { target: { ref: el.ref }, text: hit.val, clearFirst: true, speedMs }
        });
        actions.push(`text:${hit.key}=${hit.val}`);
      }
    }
  }

  await runStepsFast(tabId, immediateSteps);

  // Handle dropdowns sequentially because options mount dynamically after click
  for (const { listbox, profileHit } of dropdownCards) {
    await callServer('click', { tabId, target: { ref: listbox.ref }, speedMs });
    await sleep(160);
    const ddSnap = await callServer('snapshot', { tabId, viewportOnly: true, limit: 150 });
    const options = (ddSnap.elements || []).filter(
      (e) => e.role === 'option' && e.name && !/^choose$/i.test(e.name.trim())
    );
    if (options.length > 0) {
      const target = profileHit
        ? options.find((o) => matchOptionText(o.name, profileHit.key, profile))
        : null;
      const pick = target || pickRandomOption(options);
      await callServer('click', { tabId, target: { ref: pick.ref }, speedMs });
      await sleep(80);
      actions.push(`dropdown:${profileHit?.key || 'random'}=${pick.name}`);
    }
  }

  const postSnap = await callServer('snapshot', { tabId, limit: 200 });
  const nextBtn = (postSnap.elements || []).find(
    (e) => (e.tag === 'button' || e.role === 'button') && /^next$/i.test((e.name || '').trim())
  );
  const submitBtn = (postSnap.elements || []).find(
    (e) => (e.tag === 'button' || e.role === 'button') && /^submit$/i.test((e.name || '').trim())
  );

  return { actions, skippedRequiredText, nextBtn, submitBtn };
}

export async function waitForFormReady(tabId, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const s = await callServer('snapshot', { tabId, limit: 80 });
      const els = s.elements || [];
      if (
        els.some(
          (e) =>
            e.role === 'listitem' ||
            e.tag === 'input' ||
            /^(?:submit|next)$/i.test((e.name || '').trim())
        )
      ) {
        return s;
      }
    } catch {
      // Wait for page mount
    }
    await sleep(80);
  }
  throw new Error('Timed out waiting for Google Form to load.');
}

export async function fillGoogleForm(tabId, options = {}) {
  const profile = options.profile || (await loadFormProfile(options.profilePath));
  const autoSubmit = options.submit !== undefined ? Boolean(options.submit) : Boolean(profile.autoSubmit);
  const speedMs = options.speedMs ?? 25;

  const tStart = performance.now();
  await callServer('activate_tab', { tabId });
  await waitForFormReady(tabId);
  const tReady = performance.now();

  const allActions = [];
  const allSkippedRequired = [];
  let submitted = false;

  for (let page = 0; page < 6; page += 1) {
    const res = await fillSinglePage(tabId, profile, speedMs);
    allActions.push(...res.actions);
    allSkippedRequired.push(...res.skippedRequiredText);

    if (res.submitBtn) {
      if (autoSubmit && allSkippedRequired.length === 0) {
        await callServer('click', { tabId, target: { ref: res.submitBtn.ref }, speedMs });
        allActions.push('click:Submit');
        submitted = true;
        await sleep(550);
      }
      break;
    }

    if (res.nextBtn) {
      if (res.skippedRequiredText.length > 0) {
        break;
      }
      await callServer('click', { tabId, target: { ref: res.nextBtn.ref }, speedMs });
      allActions.push('click:Next');
      await sleep(450);
      continue;
    }

    break;
  }

  const tDone = performance.now();
  const readAfter = await callServer('read_text', { tabId, viewportOnly: true });
  return {
    tabId,
    url: readAfter.url,
    submitted,
    responseRecorded:
      readAfter.url?.includes('/formResponse') ||
      /recorded|thanks for submitting|already responded/i.test(readAfter.text || ''),
    loadWaitMs: Math.round(tReady - tStart),
    fillMs: Math.round(tDone - tReady),
    totalMs: Math.round(tDone - tStart),
    skippedRequiredText: allSkippedRequired,
    actions: allActions
  };
}

export async function handleFormCli(args) {
  const [subcommand, ...rest] = args;
  if (!subcommand || subcommand === '--help' || subcommand === '-h') {
    console.log(`Usage: clicker form <subcommand> [options]

Subcommands:
  fill [--tab ID] [--profile FILE] [--submit | --no-submit] [--speed MS]
       Fill (and optionally submit) an open Google Form using saved profile defaults.
`);
    return;
  }

  if (subcommand !== 'fill') {
    throw new Error(`Unknown form subcommand "${subcommand}". Use "fill".`);
  }

  const { values } = parseArgs({
    args: rest,
    options: {
      tab: { type: 'string' },
      profile: { type: 'string' },
      speed: { type: 'string' },
      submit: { type: 'boolean' },
      'no-submit': { type: 'boolean' }
    }
  });

  let tabId = values.tab !== undefined ? Number(values.tab) : undefined;
  if (tabId === undefined) {
    const tabs = await callServer('list_tabs');
    const formTab =
      tabs.find((t) => typeof t.url === 'string' && t.url.includes('docs.google.com/forms') && t.active) ||
      tabs.find((t) => typeof t.url === 'string' && t.url.includes('docs.google.com/forms'));
    if (!formTab) {
      throw new Error('No open Google Form tab found. Pass --tab ID or open a form.');
    }
    tabId = formTab.id;
  }

  const submitOverride = values['no-submit'] ? false : values.submit;
  const result = await fillGoogleForm(tabId, {
    profilePath: values.profile,
    submit: submitOverride,
    speedMs: values.speed !== undefined ? Number(values.speed) : undefined
  });
  console.log(JSON.stringify(result, null, 2));
}

