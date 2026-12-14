import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMcpMessage, TOOLS } from '../server/mcp.js';

test('MCP initialize advertises tools', async () => {
  const res = await handleMcpMessage({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  assert.equal(res.serverInfo.name, 'clicker');
  assert.ok(res.capabilities.tools);
});

test('MCP tools/list returns schemas without internal handlers', async () => {
  const res = await handleMcpMessage({ id: 2, method: 'tools/list' });
  assert.equal(res.tools.length, TOOLS.length);
  for (const tool of res.tools) {
    assert.equal(tool.inputSchema.type, 'object');
    assert.equal(tool.run, undefined);
  }
  assert.ok(res.tools.some((t) => t.name === 'browser_click'));
  assert.ok(res.tools.some((t) => t.name === 'phone_send'));
});

test('MCP ignores notifications and rejects unknown methods/tools', async () => {
  assert.equal(await handleMcpMessage({ method: 'notifications/initialized' }), undefined);
  await assert.rejects(handleMcpMessage({ id: 3, method: 'nope' }), /Method not found/);
  await assert.rejects(handleMcpMessage({ id: 4, method: 'tools/call', params: { name: 'nope' } }), /Unknown tool/);
});
