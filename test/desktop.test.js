import test from 'node:test';
import assert from 'node:assert/strict';
import { matchRunning, unescapeUnit } from '../server/desktop/apps.js';
import { PacketReader } from '../server/desktop/screen.js';

const APPS = [{ id: 'google-chrome' }, { id: 'org.gnome.Nautilus' }, { id: 'code' }, { id: 'org.gnome.Terminal' }];

test('unescapeUnit decodes systemd escapes', () => {
  assert.equal(unescapeUnit('app-gnome-google\\x2dchrome-6094.scope'), 'app-gnome-google-chrome-6094.scope');
});

test('matchRunning maps systemd units to installed apps', () => {
  const running = matchRunning(
    [
      'app-gnome-google\\x2dchrome-6094.scope',
      'app-pocketpc-code-1700000000000.scope',
      'app-org.gnome.Nautilus@abc123.service',
      'app-gnome-update\\x2dnotifier-5779.scope',
      'app-gnome-vscode\\x2dhelper-1.scope'
    ],
    APPS
  );
  assert.deepEqual([...running.keys()].sort(), ['code', 'google-chrome', 'org.gnome.Nautilus']);
  assert.equal(running.get('google-chrome').length, 1);
  assert.ok(!running.has('org.gnome.Terminal'));
});

test('PacketReader reassembles frames split across chunks', () => {
  const packets = [];
  const reader = new PacketReader((kind, payload) => packets.push([kind, payload.toString()]));
  const pack = (kind, text) => {
    const body = Buffer.from(text);
    const head = Buffer.alloc(5);
    head.write(kind, 0);
    head.writeUInt32BE(body.length, 1);
    return Buffer.concat([head, body]);
  };
  const all = Buffer.concat([pack('J', '{"event":"ready"}'), pack('F', 'jpeg-bytes'), pack('F', 'more')]);
  for (let i = 0; i < all.length; i += 4) reader.push(all.subarray(i, i + 4));
  assert.deepEqual(packets, [['J', '{"event":"ready"}'], ['F', 'jpeg-bytes'], ['F', 'more']]);
});
