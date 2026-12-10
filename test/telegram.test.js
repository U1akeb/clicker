import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chatTitleMatches,
  extractFolderTabs,
  extractSelectCheckboxes,
  extractSidebarChats,
  filterSelectCheckboxes,
  findComposer,
  findLastForwardButton,
  normalizeText,
  pickBestSearchMatch
} from '../telegram/telegram.js';

test('normalizeText converts Ethiopic numerals and strips icon glyphs', () => {
  assert.equal(normalizeText('፭ Kilo Fellowship'), '5 kilo fellowship');
  assert.equal(normalizeText(' Select Messages'), 'select messages');
});

test('extractSidebarChats supports both anchor rows and search li[data-peer-id] rows', () => {
  const elements = [
    { ref: 'e1', role: 'tab', name: 'All 168', rect: { x: 28, y: 149, width: 91, height: 40 }, cy: 169 },
    { ref: 'e2', tag: 'a', href: '#-1128784588', name: '፭ Kilo Fellowship', rect: { x: 24, y: 273, width: 344, height: 72 }, cy: 309 },
    { ref: 'e3', tag: 'li', classes: 'chatlist-chat', peerId: '914141204', name: 'Saved Messages chat with yourself', rect: { x: 24, y: 190, width: 344, height: 72 }, cy: 226 },
    { ref: 'e4', tag: 'a', href: '#-1128784588', name: 'Inline link', rect: { x: 662, y: 464, width: 106, height: 16 }, cy: 472 }
  ];
  assert.equal(extractFolderTabs(elements).length, 1);
  const chats = extractSidebarChats(elements);
  assert.deepEqual(
    chats.map((c) => c.ref),
    ['e2', 'e3']
  );
});

test('pickBestSearchMatch prioritizes Saved Messages (chat with yourself) over Global search bots', () => {
  const candidates = [
    { ref: 'bot1', name: 'Saved Messages @MeanIt_Bot', cy: 330 },
    { ref: 'local', name: 'Saved Messages chat with yourself', cy: 225 },
    { ref: 'bot2', name: 'Saved Messages @my_savedmessagesbot', cy: 470 }
  ];
  assert.equal(pickBestSearchMatch(candidates, 'Saved Messages')?.ref, 'local');
  assert.equal(pickBestSearchMatch(candidates, '@MeanIt_Bot')?.ref, 'bot1');
});

test('chatTitleMatches verifies opened chat accurately', () => {
  assert.equal(chatTitleMatches('Saved Messages', 'saved messages'), true);
  assert.equal(chatTitleMatches('፭ Kilo Fellowship', '5 kilo'), true);
  assert.equal(chatTitleMatches('Music Zone', 'Saved Messages'), false);
});

test('filterSelectCheckboxes matches exact messages safely', () => {
  const elements = [
    { ref: 'e254', tag: 'input', inputType: 'checkbox', name: '፭ Kilo Fellowship 11:40', rect: { x: 608, y: 77 } },
    { ref: 'e255', tag: 'input', inputType: 'checkbox', name: '120:27', rect: { x: 608, y: 113 } },
    { ref: 'e256', tag: 'input', inputType: 'checkbox', name: '220:27', rect: { x: 608, y: 145 } },
    { ref: 'e999', tag: 'input', inputType: 'checkbox', name: 'Modal item', rect: { x: 916, y: 433 } }
  ];
  const boxes = extractSelectCheckboxes(elements);
  assert.equal(boxes.length, 3);
  const nums = filterSelectCheckboxes(boxes, { match: '^(?:10|[1-9])[^0-9]*20:27' });
  assert.deepEqual(
    nums.map((b) => b.ref),
    ['e255', 'e256']
  );
  const lastOne = filterSelectCheckboxes(boxes, { last: 1 });
  assert.deepEqual(
    lastOne.map((b) => b.ref),
    ['e256']
  );
});

test('findComposer and findLastForwardButton locate chat controls', () => {
  const elements = [
    { ref: 'f1', role: 'button', name: 'Forward', cx: 955, cy: 356, inViewport: true },
    { ref: 'f2', role: 'button', name: 'Forward', cx: 1285, cy: 601, inViewport: true },
    { ref: 'c1', role: 'textbox', name: 'Message', cx: 934, cy: 706, rect: { width: 556 }, inViewport: true }
  ];
  assert.equal(findLastForwardButton(elements)?.ref, 'f2');
  assert.equal(findComposer(elements)?.ref, 'c1');
});
