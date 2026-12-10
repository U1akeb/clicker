import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  verifyBearerToken,
  appendChatMessage,
  resolveApprovalMessage,
  readChatStore,
} from '../server/chat-store.js';
import { launchAllowedApp, normalizeAppName } from '../server/launcher.js';

test('verifyBearerToken validates Bearer token case-insensitively on scheme', () => {
  assert.equal(verifyBearerToken('Bearer secret123', 'secret123'), true);
  assert.equal(verifyBearerToken('bearer secret123', 'secret123'), true);
  assert.equal(verifyBearerToken('Token secret123', 'secret123'), false);
  assert.equal(verifyBearerToken('Bearer wrong', 'secret123'), false);
  assert.equal(verifyBearerToken('', 'secret123'), false);
  assert.equal(verifyBearerToken('Bearer secret123', ''), false);
});

test('appendChatMessage and resolveApprovalMessage persist and update messages', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clicker-chat-'));
  const chatPath = path.join(tmpDir, 'remote-chat.json');

  try {
    const msg = await appendChatMessage(
      {
        role: 'agent',
        text: 'Approve action?',
        approval: {
          id: 'apr-1',
          title: 'Click #save',
          state: 'pending',
        },
      },
      chatPath
    );

    assert.ok(msg.id);
    assert.equal(msg.approval.state, 'pending');

    const storeAfterAppend = await readChatStore(chatPath);
    assert.equal(storeAfterAppend.length, 1);

    const { updated, note } = await resolveApprovalMessage(msg.id, true, chatPath);
    assert.equal(updated.approval.state, 'approved');
    assert.ok(updated.approval.resolvedAt);
    assert.equal(note.role, 'system');

    const storeAfterResolve = await readChatStore(chatPath);
    assert.equal(storeAfterResolve.length, 2);
    assert.equal(storeAfterResolve[0].approval.state, 'approved');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('normalizeAppName and launchAllowedApp enforce allowlist cleanly', () => {
  assert.equal(normalizeAppName('AGY'), 'antigravity');
  assert.equal(normalizeAppName('vscode'), 'code');

  let called = null;
  const fakeSpawn = (cmd, args, opts) => {
    called = { cmd, args, opts };
    return { pid: 4242, unref() {} };
  };

  const res = launchAllowedApp('antigravity', fakeSpawn);
  assert.equal(res.app, 'antigravity');
  assert.equal(res.pid, 4242);
  assert.equal(called.cmd, '/usr/local/bin/antigravity');
  assert.equal(called.opts.detached, true);

  assert.throws(() => launchAllowedApp('rm -rf /', fakeSpawn), /Unsupported app/);
});
