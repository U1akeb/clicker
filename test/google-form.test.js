import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterOuterCards,
  matchOptionText,
  matchProfileField
} from '../forms/google-form.js';
import {
  cleanExtractedUrl,
  extractFormUrlsFromQueryDom,
  extractFormUrlsFromSnapshot,
  extractFormUrlsFromText
} from '../telegram/watcher.js';

const PROFILE = {
  name: 'Sam Tesfaye',
  phone: '0900000000',
  department: 'biomed',
  year: '4'
};

test('filterOuterCards excludes nested option listitems inside checkbox/radio cards', () => {
  const elements = [
    {
      ref: 'cardDept',
      role: 'listitem',
      name: 'department * electrical biomed software',
      rect: { x: 440, y: 696, width: 640, height: 198 }
    },
    {
      ref: 'nested1',
      role: 'listitem',
      name: 'electrical',
      rect: { x: 465, y: 760, width: 590, height: 36 }
    },
    {
      ref: 'nested2',
      role: 'listitem',
      name: 'biomed',
      rect: { x: 465, y: 796, width: 590, height: 36 }
    },
    {
      ref: 'cardYear',
      role: 'listitem',
      name: 'what year are u * fresh 1st 2 3 4 5',
      rect: { x: 440, y: 1127, width: 640, height: 330 }
    }
  ];

  const outer = filterOuterCards(elements);
  assert.deepEqual(
    outer.map((c) => c.ref),
    ['cardDept', 'cardYear']
  );
});

test('matchProfileField and matchOptionText map user profile fields cleanly', () => {
  assert.deepEqual(matchProfileField('Name *', PROFILE), { key: 'name', val: 'Sam Tesfaye' });
  assert.deepEqual(matchProfileField('Phone number *', PROFILE), {
    key: 'phone',
    val: '0900000000'
  });
  assert.deepEqual(matchProfileField('department *', PROFILE), {
    key: 'department',
    val: 'biomed'
  });
  assert.deepEqual(matchProfileField('what year are u *', PROFILE), { key: 'year', val: '4' });

  assert.equal(matchOptionText('biomed', 'department', PROFILE), true);
  assert.equal(matchOptionText('electrical', 'department', PROFILE), false);
  assert.equal(matchOptionText('4', 'year', PROFILE), true);
  assert.equal(matchOptionText('4th year', 'year', PROFILE), true);
  assert.equal(matchOptionText('5', 'year', PROFILE), false);
  assert.equal(matchOptionText('2024', 'year', PROFILE), false);
});

test('watcher URL extractors capture full form links and ignore truncated or sidebar links', () => {
  const fullUrl =
    'https://docs.google.com/forms/d/e/1FAIpQLSdM0QEBaBvbaC04C7q5D0HF30NDjJMvFJPnyH-PzoV7rhIR5g/viewform?usp=header';

  assert.equal(cleanExtractedUrl(`${fullUrl}…`), null);
  assert.equal(cleanExtractedUrl(fullUrl), fullUrl);

  const domUrls = extractFormUrlsFromQueryDom({
    items: [
      { cx: 200, cy: 300, attrs: { href: fullUrl } },
      { cx: 800, cy: 500, attrs: { href: fullUrl } }
    ]
  });
  assert.deepEqual(domUrls, [fullUrl]);

  const snapUrls = extractFormUrlsFromSnapshot({
    elements: [
      { tag: 'a', cx: 800, cy: 500, href: fullUrl, name: 'Contact information' },
      { tag: 'a', cx: 200, cy: 300, href: 'https://forms.gle/abc123', name: 'sidebar link' }
    ]
  });
  assert.deepEqual(snapUrls, [fullUrl]);

  assert.deepEqual(extractFormUrlsFromText(`Check this ${fullUrl}, thanks!`), [fullUrl]);
});

