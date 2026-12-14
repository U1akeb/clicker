import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { buildAgentPrompt, resolveAgentCommand, runAgentTurn, runCommandAgent } from '../server/agents.js';

function fakeSpawn({ stdout = '', stderr = '', code = 0 } = {}) {
  const calls = [];
  const spawnFn = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => {
      if (stdout) child.stdout.emit('data', Buffer.from(stdout));
      if (stderr) child.stderr.emit('data', Buffer.from(stderr));
      child.emit('close', code);
    });
    return child;
  };
  return { spawnFn, calls };
}

test('resolveAgentCommand supports presets and custom commands', () => {
  assert.equal(resolveAgentCommand({ type: 'claude' })[0], 'claude');
  assert.deepEqual(resolveAgentCommand({ type: 'command', command: ['my-agent', '{prompt}'] }), ['my-agent', '{prompt}']);
  assert.equal(resolveAgentCommand({ type: 'none' }), null);
  assert.throws(() => resolveAgentCommand({ type: 'command', command: [] }), /non-empty/);
});

test('buildAgentPrompt includes the message, history and reply instructions', () => {
  const prompt = buildAgentPrompt({
    userText: 'open youtube',
    history: [{ role: 'user', text: 'hi' }],
    conversationId: 'c1',
    replyMode: 'callback'
  });
  assert.match(prompt, /open youtube/);
  assert.match(prompt, /user: hi/);
  assert.match(prompt, /reply --conversation c1/);
});

test('runCommandAgent substitutes {prompt} and returns stdout', async () => {
  const { spawnFn, calls } = fakeSpawn({ stdout: '  done!  \n' });
  const out = await runCommandAgent({ argv: ['agent', '-p', '{prompt}'], prompt: 'hello', env: {}, spawnFn });
  assert.equal(out, 'done!');
  assert.deepEqual(calls[0].args, ['-p', 'hello']);
});

test('runCommandAgent reports failures with stderr tail', async () => {
  const { spawnFn } = fakeSpawn({ stderr: 'boom', code: 2 });
  await assert.rejects(runCommandAgent({ argv: ['agent'], prompt: 'x', env: {}, spawnFn }), /code 2:\nboom/);
});

test('runAgentTurn passes conversation + key to the agent environment', async () => {
  const { spawnFn, calls } = fakeSpawn({ stdout: 'Opened YouTube.' });
  const { reply } = await runAgentTurn({
    agent: { type: 'command', command: ['agent', '{prompt}'], cwd: '/tmp' },
    userMsg: { id: 'm1', text: 'open youtube', conversationId: 'c9' },
    history: [],
    serverUrl: 'http://127.0.0.1:1',
    token: 'secret',
    spawnFn
  });
  assert.equal(reply, 'Opened YouTube.');
  assert.equal(calls[0].opts.env.CLICKER_CONVERSATION_ID, 'c9');
  assert.equal(calls[0].opts.env.CLICKER_AUTH_TOKEN, 'secret');
  assert.equal(calls[0].opts.cwd, '/tmp');
});

test('runAgentTurn explains how to set up an agent when none is configured', async () => {
  await assert.rejects(
    runAgentTurn({ agent: { type: 'none' }, userMsg: { text: 'x', conversationId: 'c' }, history: [] }),
    /clicker agent set/
  );
});
