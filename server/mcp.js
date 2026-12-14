import readline from 'node:readline';
import { callServer, request } from '../lib/client.js';
import crypto from 'node:crypto';

const PROTOCOL_VERSION = '2025-06-18';
const MAX_TEXT = 24000;

const target = {
  text: { type: 'string', description: 'Visible text of the element (e.g. "Sign in")' },
  ref: { type: 'string', description: 'Element ref from browser_snapshot (e.g. "e12")' },
  selector: { type: 'string', description: 'CSS selector' },
  near: { type: 'string', description: 'Prefer an element near this text' },
  x: { type: 'number', description: 'Viewport x coordinate' },
  y: { type: 'number', description: 'Viewport y coordinate' }
};
const tabId = { type: 'number', description: 'Tab id from browser_tabs (default: active tab)' };

function buildTarget(args) {
  const t = {};
  if (args.ref) t.ref = args.ref;
  if (args.text) t.text = args.text;
  if (args.selector) t.selector = args.selector;
  if (args.near) t.nearText = args.near;
  if (Number.isFinite(args.x) && Number.isFinite(args.y)) {
    t.x = args.x;
    t.y = args.y;
  }
  return t;
}

function textResult(value) {
  let text = typeof value === 'string' ? value : JSON.stringify(value, null, 1);
  if (text.length > MAX_TEXT) text = `${text.slice(0, MAX_TEXT)}\n…(truncated; use query/limit to narrow)`;
  return { content: [{ type: 'text', text }] };
}

export const TOOLS = [
  {
    name: 'browser_tabs',
    description: 'List open Chrome tabs (id, title, url, active).',
    inputSchema: { type: 'object', properties: {} },
    run: async () => textResult(await callServer('list_tabs'))
  },
  {
    name: 'browser_open',
    description: 'Open a URL in a new Chrome tab.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
    run: async (a) => textResult(await callServer('open_tab', { url: a.url }))
  },
  {
    name: 'browser_navigate',
    description: 'Navigate a tab to a URL.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' }, tabId }, required: ['url'] },
    run: async (a) => textResult(await callServer('navigate', { url: a.url, tabId: a.tabId }))
  },
  {
    name: 'browser_snapshot',
    description: 'List interactive elements on the page with refs you can click/type into. Use "query" to filter.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId,
        query: { type: 'string', description: 'Only elements matching this text' },
        viewportOnly: { type: 'boolean', description: 'Only what is visible (default true)' },
        limit: { type: 'number', description: 'Max elements (default 80)' }
      }
    },
    run: async (a) =>
      textResult(
        await callServer('snapshot', {
          tabId: a.tabId,
          query: a.query,
          viewportOnly: a.viewportOnly !== false,
          limit: a.limit
        })
      )
  },
  {
    name: 'browser_read',
    description: 'Read the text content of the page.',
    inputSchema: { type: 'object', properties: { tabId, viewportOnly: { type: 'boolean' } } },
    run: async (a) => textResult(await callServer('read_text', { tabId: a.tabId, viewportOnly: Boolean(a.viewportOnly) }))
  },
  {
    name: 'browser_click',
    description: 'Move the visible cursor to an element and click it.',
    inputSchema: {
      type: 'object',
      properties: { ...target, tabId, double: { type: 'boolean' }, right: { type: 'boolean' } }
    },
    run: async (a) =>
      textResult(
        await callServer('click', { tabId: a.tabId, target: buildTarget(a), double: a.double, right: a.right })
      )
  },
  {
    name: 'browser_type',
    description: 'Type text, optionally into a target element first. Set enter=true to press Enter after.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        ref: target.ref,
        selector: target.selector,
        into: { type: 'string', description: 'Visible text/label of the field to type into' },
        enter: { type: 'boolean' },
        clear: { type: 'boolean', description: 'Clear the field first' },
        tabId
      },
      required: ['text']
    },
    run: async (a) =>
      textResult(
        await callServer('type', {
          tabId: a.tabId,
          text: a.text,
          ref: a.ref,
          selector: a.selector,
          textTarget: a.into,
          enter: a.enter,
          clearFirst: a.clear
        })
      )
  },
  {
    name: 'browser_key',
    description: 'Press a key (Enter, Escape, Tab, ArrowDown, Backspace, ...).',
    inputSchema: { type: 'object', properties: { key: { type: 'string' }, tabId }, required: ['key'] },
    run: async (a) => textResult(await callServer('key', { key: a.key, tabId: a.tabId }))
  },
  {
    name: 'browser_scroll',
    description: 'Scroll the page (positive deltaY scrolls down).',
    inputSchema: { type: 'object', properties: { deltaY: { type: 'number' }, deltaX: { type: 'number' }, tabId } },
    run: async (a) =>
      textResult(await callServer('scroll', { tabId: a.tabId, deltaY: a.deltaY ?? 500, deltaX: a.deltaX ?? 0 }))
  },
  {
    name: 'browser_select',
    description: 'Choose an option in a <select> dropdown.',
    inputSchema: { type: 'object', properties: { ...target, value: { type: 'string' }, tabId }, required: ['value'] },
    run: async (a) => textResult(await callServer('select', { tabId: a.tabId, target: buildTarget(a), value: a.value }))
  },
  {
    name: 'browser_screenshot',
    description: 'Take a screenshot of the visible part of a tab.',
    inputSchema: { type: 'object', properties: { tabId } },
    run: async (a) => {
      const shot = await callServer('screenshot', { tabId: a.tabId });
      return {
        content: [
          { type: 'text', text: `${shot.title || ''} ${shot.url || ''}`.trim() },
          { type: 'image', mimeType: 'image/png', data: shot.dataUrl.replace(/^data:image\/png;base64,/, '') }
        ]
      };
    }
  },
  {
    name: 'phone_send',
    description: "Send a message (and optional screenshot) to the user's Pocket PC phone app.",
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        attachScreenshot: { type: 'boolean', description: 'Attach a screenshot of the active tab' },
        conversationId: { type: 'string', description: 'Defaults to the conversation that started this task' }
      },
      required: ['text']
    },
    run: async (a) => {
      let imageBase64 = null;
      if (a.attachScreenshot) {
        const shot = await callServer('screenshot', {});
        imageBase64 = shot.dataUrl.replace(/^data:image\/png;base64,/, '');
      }
      const { message } = await request('POST', '/api/chat/reply', {
        conversationId: a.conversationId || process.env.CLICKER_CONVERSATION_ID || null,
        text: a.text,
        imageBase64
      });
      return textResult(`Sent to phone (message ${message.id}).`);
    }
  },
  {
    name: 'phone_ask_approval',
    description:
      "Ask the user on their phone to approve something BEFORE you do it, and wait for the answer. Use it before anything hard to undo or that acts in the user's name: sending messages or emails, posting, buying or paying, deleting, submitting forms, changing account settings. Returns approved, rejected or timed out (treat a timeout as not approved).",
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'What you want to do, in one short line (e.g. "Send the email to Hana")' },
        details: { type: 'string', description: 'Exactly what will happen: recipient, amount, text to send…' },
        attachScreenshot: { type: 'boolean', description: 'Attach a screenshot of the browser so the user sees what you see' },
        timeoutSec: { type: 'number', description: 'How long to wait (default 300)' },
        conversationId: { type: 'string' }
      },
      required: ['title']
    },
    run: async (a) => {
      const id = crypto.randomUUID();
      let imageBase64 = null;
      if (a.attachScreenshot) {
        const shot = await callServer('screenshot', {}).catch(() => null);
        if (shot) imageBase64 = shot.dataUrl.replace(/^data:image\/png;base64,/, '');
      }
      await request('POST', '/api/chat/reply', {
        conversationId: a.conversationId || process.env.CLICKER_CONVERSATION_ID || null,
        text: 'I need your OK before I continue.',
        approval: { id, title: a.title, details: a.details || '', state: 'pending' },
        imageBase64
      });
      const deadline = Date.now() + Math.min(1800, Math.max(15, Number(a.timeoutSec) || 300)) * 1000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 2000));
        const { state } = await request('GET', `/api/chat/approval?id=${id}`);
        if (state === 'approved') return textResult('approved: the user said yes. Go ahead.');
        if (state === 'rejected') return textResult('rejected: the user said no. Do NOT do it; tell them you stopped.');
      }
      return textResult('timed out: no answer from the user. Do NOT do it; say you are waiting for their approval.');
    }
  },
  {
    name: 'pc_apps',
    description: 'List the apps installed on the PC and which ones are running right now.',
    inputSchema: { type: 'object', properties: {} },
    run: async () => {
      const { apps } = await request('GET', '/api/desktop/apps');
      return textResult({ running: apps.filter((x) => x.running).map((x) => x.name), installed: apps.map((x) => x.name) });
    }
  },
  {
    name: 'pc_open_app',
    description: 'Open any installed app on the PC by name (e.g. "Chrome", "VS Code", "Files").',
    inputSchema: { type: 'object', properties: { app: { type: 'string' } }, required: ['app'] },
    run: async (a) => textResult(await request('POST', '/api/desktop/apps/launch', { name: a.app }))
  },
  {
    name: 'pc_windows',
    description: 'List the open windows on the PC (most recently used first), with their ids.',
    inputSchema: { type: 'object', properties: {} },
    run: async () => textResult((await request('GET', '/api/desktop/windows')).windows)
  },
  {
    name: 'pc_focus_window',
    description: 'Bring a window to the front by its id (from pc_windows).',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    run: async (a) => textResult(await request('POST', '/api/desktop/windows/activate', { id: a.id }))
  },
  {
    name: 'pc_close_app',
    description: 'Close a running app on the PC by name (asks it to quit, like choosing Quit).',
    inputSchema: { type: 'object', properties: { app: { type: 'string' } }, required: ['app'] },
    run: async (a) => textResult(await request('POST', '/api/desktop/apps/close', { name: a.app }))
  }
];

export async function handleMcpMessage(msg) {
  const { id, method, params = {} } = msg;
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: params.protocolVersion || PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: 'clicker', version: '0.2.0' },
        instructions:
          'Pocket PC controls the user\'s real Chrome browser with a visible cursor. Typical flow: browser_tabs → browser_snapshot → browser_click / browser_type → browser_screenshot to verify. Use phone_send to report back to the user\'s phone. Before anything hard to undo (sending, paying, deleting, submitting), call phone_ask_approval and wait.'
      };
    case 'ping':
      return {};
    case 'tools/list':
      return { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) };
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === params.name);
      if (!tool) throw Object.assign(new Error(`Unknown tool: ${params.name}`), { code: -32602 });
      try {
        return await tool.run(params.arguments || {});
      } catch (err) {
        return { content: [{ type: 'text', text: err.message }], isError: true };
      }
    }
    default:
      if (id === undefined) return undefined; // notification
      throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
  }
}

export function startMcpServer(input = process.stdin, output = process.stdout) {
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  const write = (obj) => output.write(`${JSON.stringify(obj)}\n`);
  rl.on('line', async (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    try {
      const result = await handleMcpMessage(msg);
      if (msg.id !== undefined && result !== undefined) write({ jsonrpc: '2.0', id: msg.id, result });
    } catch (err) {
      if (msg.id !== undefined) {
        write({ jsonrpc: '2.0', id: msg.id, error: { code: err.code || -32603, message: err.message } });
      }
    }
  });
  return rl;
}
