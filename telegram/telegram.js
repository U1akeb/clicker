import { parseArgs } from 'node:util';
import { callBatch, callServer } from '../lib/client.js';
import { watchForGoogleFormAndFill } from './watcher.js';

const ETHIOPIC_NUMERALS = new Map([
  ['፩', '1'],
  ['፪', '2'],
  ['፫', '3'],
  ['፬', '4'],
  ['፭', '5'],
  ['፮', '6'],
  ['፯', '7'],
  ['፰', '8'],
  ['፱', '9'],
  ['፲', '10']
]);

/**
 * Normalize strings for resilient Telegram chat/folder matching (including Ethiopic numerals like ፭ -> 5).
 */
export function normalizeText(value = '') {
  let out = String(value);
  for (const [eth, ascii] of ETHIOPIC_NUMERALS.entries()) {
    out = out.replaceAll(eth, ascii);
  }
  return out
    .replace(/[\uE000-\uF8FF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function extractSidebarChats(elements = []) {
  return elements.filter((el) => {
    const x = el.rect?.x ?? 9999;
    const width = el.rect?.width ?? 0;
    const cy = el.cy ?? 0;
    if (x >= 420 || width < 140 || cy < 110) {
      return false;
    }
    const classes = el.classes || '';
    const isChatRow =
      classes.includes('chatlist-chat') ||
      Boolean(el.peerId) ||
      (el.tag === 'a' && typeof el.href === 'string' && el.href.startsWith('#'));
    return isChatRow;
  });
}

export function extractFolderTabs(elements = []) {
  return elements.filter((el) => el.role === 'tab' && el.rect?.y > 100 && el.rect?.y < 230);
}

export function extractSelectCheckboxes(elements = []) {
  return elements.filter(
    (el) =>
      el.tag === 'input' &&
      el.inputType === 'checkbox' &&
      el.rect?.x > 450 &&
      el.rect?.x < 700
  );
}

export function filterSelectCheckboxes(checkboxes, { match, text, last } = {}) {
  let candidates = checkboxes;
  if (match) {
    const re = new RegExp(match, 'i');
    candidates = candidates.filter((el) => re.test(el.name || ''));
  } else if (text) {
    const needle = normalizeText(text);
    candidates = candidates.filter((el) => normalizeText(el.name || '').includes(needle));
  }
  if (last !== undefined) {
    const count = Math.max(0, Number(last) || 0);
    candidates = count > 0 ? candidates.slice(-count) : [];
  }
  return candidates;
}

export function findComposer(elements = []) {
  return (
    elements.find(
      (el) =>
        el.role === 'textbox' &&
        el.cx > 420 &&
        el.cy > 450 &&
        el.rect?.width > 150 &&
        el.inViewport
    ) || null
  );
}

export function findLastForwardButton(elements = []) {
  const buttons = elements.filter(
    (el) =>
      el.role === 'button' &&
      el.name === 'Forward' &&
      el.cx > 420 &&
      el.inViewport &&
      el.cy < 640
  );
  buttons.sort((a, b) => b.cy - a.cy);
  return buttons[0] || null;
}

/**
 * Rank Telegram Search or Sidebar rows so local Chats (e.g. "Saved Messages / chat with yourself")
 * strongly beat Global search public bots ("@MeanIt_Bot"), unless user explicitly searched "@handle".
 */
export function pickBestSearchMatch(candidates = [], rawQuery = '') {
  const queryNorm = normalizeText(rawQuery);
  const wantsHandle = rawQuery.trim().startsWith('@');
  if (!queryNorm || candidates.length === 0) {
    return null;
  }

  const scored = [];
  for (const el of candidates) {
    const rawLabel = el.name || el.label || el.text || '';
    const normLabel = normalizeText(rawLabel);
    if (!normLabel.includes(queryNorm)) {
      continue;
    }

    let score = 0;
    const hasAtHandle = /@[a-z0-9_]{3,}/i.test(rawLabel);
    const isSelfChat = normLabel.includes('chat with yourself');

    if (normLabel === queryNorm || normLabel.startsWith(`${queryNorm} `)) {
      score += 40;
    } else {
      score += 15;
    }

    if (isSelfChat && queryNorm.includes('saved')) {
      score += 100;
    }

    if (!wantsHandle && hasAtHandle) {
      score -= 80;
    } else if (wantsHandle && hasAtHandle) {
      score += 50;
    }

    // Prefer top local search section / safe clickable area over bottom global/message rows.
    const cy = el.cy ?? 500;
    if (cy >= 120 && cy <= 420) {
      score += 20;
    }

    scored.push({ el, score, cy });
  }

  if (scored.length === 0) {
    return null;
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.cy - b.cy;
  });
  return scored[0].el;
}

export function chatTitleMatches(actualTitle = '', expectedQuery = '') {
  const actual = normalizeText(actualTitle);
  const expected = normalizeText(expectedQuery);
  if (!actual || !expected) return false;
  return actual.includes(expected) || expected.includes(actual);
}

export async function ensureTelegramTab({ tabId, openIfMissing = true } = {}) {
  if (typeof tabId === 'number') {
    await callServer('activate_tab', { tabId });
    return tabId;
  }
  const tabs = await callServer('list_tabs');
  const tgTabs = tabs.filter((t) => typeof t.url === 'string' && t.url.startsWith('https://web.telegram.org'));
  if (tgTabs.length > 0) {
    const chosen = tgTabs.find((t) => t.active) || tgTabs[0];
    await callServer('activate_tab', { tabId: chosen.id });
    return chosen.id;
  }
  if (!openIfMissing) {
    throw new Error('No open Telegram Web tab found.');
  }
  const created = await callServer('open_tab', { url: 'https://web.telegram.org/k/', active: true });
  for (let i = 0; i < 20; i += 1) {
    await sleep(350);
    try {
      const snap = await callServer('snapshot', { tabId: created.id, viewportOnly: true, limit: 20 });
      if (snap.count > 0) {
        return created.id;
      }
    } catch {
      // Wait for page load
    }
  }
  return created.id;
}

async function getSnapshot(tabId, opts = {}) {
  return callServer('snapshot', {
    tabId,
    includeMeta: true,
    limit: opts.limit ?? 160,
    ...opts
  });
}

async function tryQueryDom(tabId, selector, opts = {}) {
  try {
    return await callServer('query_dom', { tabId, selector, ...opts });
  } catch {
    return null;
  }
}

async function getOpenChatHeader(tabId) {
  const dom = await tryQueryDom(tabId, '.chat-info .peer-title, .chat-info .user-title', {
    viewportOnly: true,
    limit: 2
  });
  if (dom?.items?.length > 0) {
    return {
      title: dom.items[0].text || dom.items[0].label || '',
      url: dom.url
    };
  }
  const read = await callServer('read_text', { tabId, viewportOnly: true });
  const lines = (read.text || '').split('\n');
  const updateIdx = lines.indexOf('UPDATE');
  const titleCandidate = updateIdx >= 0 ? lines.slice(updateIdx + 1, updateIdx + 5).join(' ') : '';
  return {
    title: titleCandidate,
    url: read.url
  };
}

function summarizeStatus(snap, read, headerTitle = '') {
  const text = read?.text || '';
  const isLoginScreen = text.includes('Log in by QR Code') || text.includes('LOG IN BY PHONE NUMBER');
  const folders = extractFolderTabs(snap.elements).map((t) => ({
    ref: t.ref,
    name: t.name,
    selected: t.ariaSelected === 'true' || /\bactive\b/.test(t.classes || '')
  }));
  const chats = extractSidebarChats(snap.elements).map((c) => ({
    ref: c.ref,
    name: c.name,
    href: c.href,
    peerId: c.peerId,
    cy: c.cy
  }));
  const composer = findComposer(snap.elements);
  const deleteBtn = snap.elements.find((e) => e.tag === 'button' && e.name === 'Delete' && e.cy > 500);
  const countBtn = snap.elements.find(
    (e) => e.tag === 'button' && /\d+\s+messages?/.test(e.name || '') && e.cy > 500
  );

  return {
    tabId: snap.tabId,
    url: snap.url,
    openChat: headerTitle || null,
    loggedIn: !isLoginScreen,
    selectMode: Boolean(deleteBtn && countBtn),
    selectedText: countBtn?.name || null,
    hasComposer: Boolean(composer),
    folders,
    visibleChats: chats.slice(0, 15)
  };
}

async function verifyOpenedChat(tabId, expectedQuery) {
  const expectedNorm = normalizeText(expectedQuery);
  for (let i = 0; i < 15; i += 1) {
    const header = await getOpenChatHeader(tabId);
    if (chatTitleMatches(header.title, expectedQuery)) {
      return header;
    }
    if (expectedNorm.includes('saved') && header.url?.includes('#@U1akeb')) {
      return header;
    }
    await sleep(90);
  }
  const latest = await getOpenChatHeader(tabId);
  throw new Error(
    `Safety abort: expected open chat "${expectedQuery}", but Telegram shows "${latest.title || latest.url}".`
  );
}

async function openChat(tabId, chatQuery, speedMs = 70) {
  const needle = normalizeText(chatQuery);
  if (!needle) {
    throw new Error('Chat name/query cannot be empty.');
  }

  // 0. Instant no-op if the target chat is already open
  const current = await getOpenChatHeader(tabId);
  if (chatTitleMatches(current.title, chatQuery)) {
    return { opened: current.title, url: current.url, method: 'already-open' };
  }

  // 1. Check visible sidebar rows safely inside clickable range (not behind bottom-right New Chats FAB)
  const snap = await getSnapshot(tabId, { viewportOnly: true, limit: 150 });
  const visible = extractSidebarChats(snap.elements).filter((c) => c.cy >= 120 && c.cy <= 560);
  const direct = pickBestSearchMatch(visible, chatQuery);
  if (direct) {
    await callServer('click', { tabId, target: { ref: direct.ref }, speedMs });
    const verified = await verifyOpenedChat(tabId, chatQuery);
    return { opened: verified.title || direct.name, url: verified.url, method: 'sidebar' };
  }

  // 2. Search top-left input (clearing any stale query) and click the best Chats result directly
  const searchInput = snap.elements.find(
    (e) => e.tag === 'input' && e.rect?.x < 400 && e.rect?.y < 100
  );
  if (!searchInput) {
    throw new Error(`Chat "${chatQuery}" not visible and Telegram Search input was not found.`);
  }

  await callServer('type', {
    tabId,
    target: { ref: searchInput.ref },
    text: chatQuery,
    clearFirst: true,
    speedMs
  });

  let matched = null;
  for (let i = 0; i < 16; i += 1) {
    await sleep(100);
    const domRows = await tryQueryDom(
      tabId,
      '.search-group:not(.search-group-messages) .chatlist-chat, .search-group:not(.search-group-messages) [data-peer-id], a.chatlist-chat[href^="#"]',
      { viewportOnly: true, limit: 25, attrs: ['data-peer-id'] }
    );
    if (domRows?.items?.length > 0) {
      const candidates = domRows.items
        .filter((it) => it.rect.x < 420 && it.rect.width > 120 && it.cy >= 110)
        .map((it) => ({ ...it, name: it.text || it.label }));
      matched = pickBestSearchMatch(candidates, chatQuery);
    } else {
      const searchSnap = await getSnapshot(tabId, { viewportOnly: true, limit: 120 });
      matched = pickBestSearchMatch(extractSidebarChats(searchSnap.elements), chatQuery);
    }
    if (matched) break;
  }

  if (!matched) {
    throw new Error(`No Telegram search result found for "${chatQuery}".`);
  }

  await callServer('click', { tabId, target: { ref: matched.ref }, speedMs });
  const verified = await verifyOpenedChat(tabId, chatQuery);
  return { opened: verified.title || matched.name, url: verified.url, method: 'search' };
}

async function resolveComposer(tabId) {
  for (let i = 0; i < 15; i += 1) {
    const dom = await tryQueryDom(tabId, '.input-message-input[contenteditable="true"]', {
      viewportOnly: true,
      limit: 1
    });
    if (dom?.items?.length > 0) {
      return { ref: dom.items[0].ref, via: 'query_dom' };
    }
    const snap = await getSnapshot(tabId, { viewportOnly: true, limit: 120 });
    const box = findComposer(snap.elements);
    if (box) {
      return { ref: box.ref, via: 'snapshot' };
    }
    await sleep(90);
  }
  return null;
}

async function runTg(subcommand, restArgs) {
  const { values, positionals } = parseArgs({
    args: restArgs,
    allowPositionals: true,
    options: {
      tab: { type: 'string' },
      chat: { type: 'string' },
      to: { type: 'string' },
      limit: { type: 'string' },
      repeat: { type: 'string' },
      seq: { type: 'string' },
      settle: { type: 'string' },
      speed: { type: 'string' },
      match: { type: 'string' },
      text: { type: 'string' },
      last: { type: 'string' },
      profile: { type: 'string' },
      poll: { type: 'string' },
      timeout: { type: 'string' },
      submit: { type: 'boolean' },
      'no-submit': { type: 'boolean' },
      'include-existing': { type: 'boolean', default: false },
      unread: { type: 'boolean', default: false }
    }
  });

  const requestedTab = values.tab !== undefined ? Number(values.tab) : undefined;
  const speedMs = values.speed !== undefined ? Number(values.speed) : 60;
  const tabId = await ensureTelegramTab({ tabId: requestedTab, openIfMissing: true });

  switch (subcommand) {
    case 'status': {
      const [snap, read, header] = await Promise.all([
        getSnapshot(tabId, { viewportOnly: true, limit: 150 }),
        callServer('read_text', { tabId, viewportOnly: true }),
        getOpenChatHeader(tabId)
      ]);
      return summarizeStatus(snap, read, header.title);
    }

    case 'folders': {
      const snap = await getSnapshot(tabId, { viewportOnly: true, limit: 80 });
      return extractFolderTabs(snap.elements).map((t) => ({
        ref: t.ref,
        name: t.name,
        selected: t.ariaSelected === 'true' || /\bactive\b/.test(t.classes || '')
      }));
    }

    case 'folder': {
      const targetName = normalizeText(positionals[0] || '');
      if (!targetName) {
        throw new Error('Usage: clicker tg folder <name>');
      }
      const snap = await getSnapshot(tabId, { viewportOnly: true, limit: 80 });
      const folder = extractFolderTabs(snap.elements).find((t) =>
        normalizeText(t.name).includes(targetName)
      );
      if (!folder) {
        throw new Error(`Folder tab "${positionals[0]}" not found.`);
      }
      await callServer('click', { tabId, target: { ref: folder.ref }, speedMs });
      return { selectedFolder: folder.name };
    }

    case 'chats': {
      const limit = values.limit ? Number(values.limit) : 20;
      const snap = await getSnapshot(tabId, { limit: 180 });
      let chats = extractSidebarChats(snap.elements);
      if (values.unread) {
        chats = chats.filter((c) => /\s\d+(?:\.\d+K)?$/.test(c.name || ''));
      }
      return chats.slice(0, limit).map((c) => ({
        ref: c.ref,
        name: c.name,
        href: c.href,
        peerId: c.peerId,
        inViewport: c.inViewport
      }));
    }

    case 'open': {
      const chatQuery = positionals.join(' ');
      return openChat(tabId, chatQuery, speedMs);
    }

    case 'read': {
      if (values.chat) {
        await openChat(tabId, values.chat, speedMs);
      }
      const header = await getOpenChatHeader(tabId);
      const bubbles = await tryQueryDom(tabId, '.bubbles-group .bubble', {
        viewportOnly: true,
        limit: values.limit ? Number(values.limit) : 25,
        attrs: ['data-mid', 'data-timestamp']
      });
      if (bubbles?.items?.length > 0) {
        return {
          tabId,
          chat: header.title,
          url: header.url,
          messages: bubbles.items.map((b) => ({
            mid: b.attrs?.['data-mid'] || null,
            outgoing: (b.classes || '').includes('is-out'),
            text: b.text
          }))
        };
      }
      const read = await callServer('read_text', { tabId, viewportOnly: true });
      return { tabId, chat: header.title, url: read.url, text: read.text };
    }

    case 'send': {
      const seqArg = values.seq;
      const message = positionals[0] ?? values.text;
      const payloads = [];

      if (seqArg) {
        const match = String(seqArg).match(/^(\d+)\.\.(\d+)$/);
        if (!match) {
          throw new Error('Invalid --seq format. Use e.g. --seq 1..10');
        }
        const start = Number(match[1]);
        const end = Number(match[2]);
        const step = start <= end ? 1 : -1;
        for (let n = start; step > 0 ? n <= end : n >= end; n += step) {
          payloads.push(String(n));
        }
      } else if (message !== undefined) {
        const repeat = Math.max(1, Number(values.repeat || 1));
        for (let i = 0; i < repeat; i += 1) {
          payloads.push(String(message));
        }
      } else {
        throw new Error('Usage: clicker tg send "<text>" [--chat NAME] [--repeat N | --seq 1..10] [--settle MS]');
      }

      const t0 = performance.now();
      let openedChat = null;
      if (values.chat) {
        openedChat = await openChat(tabId, values.chat, speedMs);
      } else {
        openedChat = await getOpenChatHeader(tabId);
      }

      const settleMs = values.settle !== undefined ? Number(values.settle) : payloads.length > 1 ? 120 : 0;
      const composer = await resolveComposer(tabId);
      if (!composer) {
        throw new Error('No message composer found in the open Telegram chat (channels are read-only).');
      }

      const tSendStart = performance.now();
      await callServer('type', {
        tabId,
        target: { ref: composer.ref },
        text: payloads[0],
        enter: true,
        waitClearMs: 350,
        settleMs: payloads.length > 1 ? settleMs : 0,
        speedMs
      });

      let usedBatch = true;
      if (payloads.length > 1) {
        const steps = payloads.slice(1).map((txt, idx) => ({
          action: 'type',
          params: {
            text: txt,
            enter: true,
            waitClearMs: 350,
            settleMs: idx < payloads.length - 2 ? settleMs : 0
          }
        }));
        try {
          await callBatch(tabId, steps);
        } catch (err) {
          if (!String(err.message).includes('Unsupported Clicker action: batch')) {
            throw err;
          }
          usedBatch = false;
          const fallbackGap = Math.max(150, settleMs);
          for (let i = 1; i < payloads.length; i += 1) {
            await sleep(fallbackGap);
            await callServer('type', { tabId, text: payloads[i], enter: true });
          }
        }
      }

      const tDone = performance.now();
      return {
        tabId,
        chat: openedChat?.opened || openedChat?.title || null,
        sent: payloads.length,
        usedBatch,
        openMs: Math.round(tSendStart - t0),
        sendMs: Math.round(tDone - tSendStart),
        totalMs: Math.round(tDone - t0)
      };
    }

    case 'forward-last': {
      const recipient = values.to || 'Saved Messages';
      if (values.chat) {
        await openChat(tabId, values.chat, speedMs);
      }

      const snap = await getSnapshot(tabId, { viewportOnly: true, limit: 180 });
      const forwardBtn = findLastForwardButton(snap.elements);
      if (!forwardBtn) {
        throw new Error('Could not find a visible Forward button on the last message.');
      }

      const hoverTarget = {
        x: Math.max(500, forwardBtn.cx - 120),
        y: Math.max(100, forwardBtn.cy - 20)
      };
      try {
        await callBatch(tabId, [
          { action: 'hover', params: { target: hoverTarget, speedMs } },
          { action: 'click', params: { target: { ref: forwardBtn.ref }, speedMs } }
        ]);
      } catch (err) {
        if (!String(err.message).includes('Unsupported Clicker action: batch')) {
          throw err;
        }
        await callServer('hover', { tabId, target: hoverTarget, speedMs });
        await callServer('click', { tabId, target: { ref: forwardBtn.ref }, speedMs });
      }

      let targetCheckbox = null;
      const recipientNeedle = normalizeText(recipient);
      let searchedModal = false;
      for (let i = 0; i < 12; i += 1) {
        await sleep(140);
        const modalSnap = await getSnapshot(tabId, { viewportOnly: true, limit: 150 });
        targetCheckbox = modalSnap.elements.find(
          (e) =>
            e.tag === 'input' &&
            e.inputType === 'checkbox' &&
            e.rect?.x > 700 &&
            normalizeText(e.name).includes(recipientNeedle)
        );
        if (targetCheckbox) break;

        if (!searchedModal && i >= 2) {
          const modalSearch = modalSnap.elements.find(
            (e) => e.tag === 'input' && e.inputType === 'text' && e.rect?.x > 600 && e.rect?.y < 300
          );
          if (modalSearch) {
            searchedModal = true;
            await callServer('type', {
              tabId,
              target: { ref: modalSearch.ref },
              text: recipient,
              clearFirst: true,
              speedMs
            });
          }
        }
      }

      if (!targetCheckbox) {
        throw new Error(`Forward modal opened, but recipient "${recipient}" was not found.`);
      }

      await callServer('click', { tabId, target: { ref: targetCheckbox.ref }, speedMs });
      await sleep(350);

      const afterSnap = await getSnapshot(tabId, { viewportOnly: true, limit: 150 });
      const sendBtn = afterSnap.elements.find(
        (e) => e.tag === 'button' && e.name === 'Send Message' && e.cy > 550
      );
      if (sendBtn) {
        await callServer('click', { tabId, target: { ref: sendBtn.ref }, speedMs });
        await sleep(250);
      }

      const readAfter = await callServer('read_text', { tabId, viewportOnly: true });
      return {
        tabId,
        forwardedTo: recipient,
        confirmedToast: readAfter.text.includes('Message forwarded'),
        url: readAfter.url
      };
    }

    case 'select-preview': {
      let openedChat = null;
      if (values.chat) {
        openedChat = await openChat(tabId, values.chat, speedMs);
      } else {
        openedChat = await getOpenChatHeader(tabId);
      }

      const snap1 = await getSnapshot(tabId, { viewportOnly: true, limit: 140 });
      let checkboxes = extractSelectCheckboxes(snap1.elements);

      if (checkboxes.length === 0) {
        const moreBtn = snap1.elements.find(
          (e) => e.tag === 'button' && e.name === 'More' && e.cx > 900 && e.cy < 100
        );
        if (!moreBtn) {
          throw new Error('Could not find chat More (⋮) button to enter Select Messages.');
        }
        await callServer('click', { tabId, target: { ref: moreBtn.ref }, speedMs });
        await sleep(200);
        const menuSnap = await getSnapshot(tabId, { viewportOnly: true, limit: 140 });
        const selectItem = menuSnap.elements.find(
          (e) =>
            (e.role === 'menuitem' || (e.classes || '').includes('btn-menu-item')) &&
            normalizeText(e.name).includes('select messages')
        );
        if (!selectItem) {
          throw new Error('Could not find "Select Messages" in More menu.');
        }
        await callServer('click', { tabId, target: { ref: selectItem.ref }, speedMs });
        await sleep(220);
        const snap2 = await getSnapshot(tabId, { viewportOnly: true, limit: 160 });
        checkboxes = extractSelectCheckboxes(snap2.elements);
      }

      const matched = filterSelectCheckboxes(checkboxes, {
        match: values.match,
        text: values.text,
        last: values.last
      });

      if (matched.length === 0) {
        throw new Error('No visible messages matched your filter; nothing selected.');
      }

      const steps = matched.map((box) => ({
        action: 'click',
        params: { target: { ref: box.ref }, speedMs: Math.min(speedMs, 45) }
      }));
      try {
        await callBatch(tabId, steps);
      } catch (err) {
        if (!String(err.message).includes('Unsupported Clicker action: batch')) {
          throw err;
        }
        for (const step of steps) {
          await callServer(step.action, { tabId, ...step.params });
        }
      }
      await sleep(150);

      const afterSnap = await getSnapshot(tabId, { viewportOnly: true, limit: 160 });
      const countBtn = afterSnap.elements.find(
        (e) => e.tag === 'button' && /\d+\s+messages?/.test(e.name || '') && e.cy > 500
      );

      return {
        tabId,
        chat: openedChat?.opened || openedChat?.title || null,
        selectedCount: matched.length,
        toolbarCount: countBtn?.name || null,
        selectedItems: matched.map((m) => m.name),
        awaitingConfirmation: 'Run `clicker tg confirm-delete` to delete or `clicker tg cancel-select` to cancel.'
      };
    }

    case 'confirm-delete': {
      const snap = await getSnapshot(tabId, { viewportOnly: true, limit: 160 });
      const deleteBtn = snap.elements.find(
        (e) => e.tag === 'button' && e.name === 'Delete' && e.cy > 500 && !e.disabled
      );
      if (!deleteBtn) {
        throw new Error('No active Delete button found. Run `clicker tg select-preview` first.');
      }

      await callServer('click', { tabId, target: { ref: deleteBtn.ref }, speedMs });
      await sleep(220);
      const modalSnap = await getSnapshot(tabId, { viewportOnly: true, limit: 140 });
      const confirmBtn = modalSnap.elements.find(
        (e) => e.tag === 'button' && e.name === 'DELETE' && e.cy > 200 && e.cy < 550
      );
      if (!confirmBtn) {
        throw new Error('Delete confirmation modal button ("DELETE") did not appear.');
      }

      await callServer('click', { tabId, target: { ref: confirmBtn.ref }, speedMs });
      await sleep(350);
      const headerAfter = await getOpenChatHeader(tabId);
      return { tabId, chat: headerAfter.title, deleted: true, url: headerAfter.url };
    }

    case 'cancel-select': {
      const snap = await getSnapshot(tabId, { viewportOnly: true, limit: 160 });
      const closeBtn = snap.elements.find(
        (e) => e.tag === 'button' && e.name === 'Cancel' && e.cy > 500
      );
      if (!closeBtn) {
        return { tabId, cancelled: false, reason: 'Select mode not active.' };
      }
      await callServer('click', { tabId, target: { ref: closeBtn.ref }, speedMs });
      return { tabId, cancelled: true };
    }

    case 'watch-form': {
      if (values.chat) {
        await openChat(tabId, values.chat, speedMs);
      }
      const submitOverride = values['no-submit'] ? false : values.submit;
      return watchForGoogleFormAndFill({
        tabId,
        profilePath: values.profile,
        pollMs: values.poll !== undefined ? Number(values.poll) : 120,
        timeoutSec: values.timeout !== undefined ? Number(values.timeout) : 600,
        includeExisting: values['include-existing'],
        submit: submitOverride,
        speedMs: values.speed !== undefined ? Number(values.speed) : 25
      });
    }

    default:
      throw new Error(
        `Unknown tg subcommand "${subcommand}". Available: status, folders, folder, chats, open, read, send, forward-last, select-preview, confirm-delete, cancel-select, watch-form`
      );
  }
}

export async function handleTelegramCli(args) {
  const [subcommand, ...rest] = args;
  if (!subcommand || subcommand === '--help' || subcommand === '-h') {
    console.log(`Usage: clicker tg <subcommand> [options]

Subcommands:
  status                                   Inspect Telegram login, folder, open chat, and mode
  folders                                  List Telegram folder tabs
  folder <name>                            Switch to a folder tab
  chats [--unread] [--limit N]             List chats in sidebar
  open <name>                              Open chat by name (sidebar or Search, verified)
  read [--chat NAME]                       Read open chat messages
  send "<text>" [--chat NAME] [--repeat N | --seq 1..10] [--settle MS]
  forward-last [--chat NAME] [--to NAME]   Forward bottom-most message (default: Saved Messages)
  select-preview [--chat NAME] [--match REGEX | --text TEXT | --last N]
                                           Select matching messages and pause before deletion
  confirm-delete                           Confirm deletion after select-preview
  cancel-select                            Exit Select Messages mode
  watch-form [--chat NAME] [--profile FILE] [--poll MS] [--timeout SEC] [--submit | --no-submit] [--include-existing]
                                           Watch open chat for a Google Form link, open & fill immediately
`);
    return;
  }
  const result = await runTg(subcommand, rest);
  console.log(JSON.stringify(result, null, 2));
}
