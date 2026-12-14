import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { ROOT_DIR } from './config.js';

const CLICKER_BIN = path.join(ROOT_DIR, 'bin', 'clicker');
const MAX_OUTPUT_BYTES = 1024 * 1024;
const MAX_REPLY_CHARS = 12000;

// Ready-made command lines for popular CLI agents. "{prompt}" is replaced with the task text.
export const AGENT_PRESETS = {
  claude: {
    label: 'Claude Code',
    command: ['claude', '-p', '{prompt}', '--allowedTools', 'Bash(clicker:*)', 'mcp__clicker', 'Read', 'Glob', 'Grep', 'WebFetch', 'WebSearch']
  },
  opencode: {
    label: 'OpenCode',
    command: ['opencode', 'run', '{prompt}']
  },
  codex: {
    label: 'Codex',
    command: ['codex', 'exec', '{prompt}']
  },
  gemini: {
    label: 'Gemini CLI',
    command: ['gemini', '-p', '{prompt}']
  }
};

export const AGENT_TYPES = ['none', ...Object.keys(AGENT_PRESETS), 'command', 'antigravity'];

export function describeAgent(agent = {}) {
  if (AGENT_PRESETS[agent.type]) return AGENT_PRESETS[agent.type].label;
  if (agent.type === 'command') return `Custom command (${(agent.command || [])[0] || '?'})`;
  if (agent.type === 'antigravity') return 'Antigravity';
  return 'No agent';
}

export function resolveAgentCommand(agent = {}) {
  if (AGENT_PRESETS[agent.type]) {
    return [...AGENT_PRESETS[agent.type].command, ...(agent.extraArgs || [])];
  }
  if (agent.type === 'command') {
    if (!Array.isArray(agent.command) || agent.command.length === 0) {
      throw new Error('agent.command must be a non-empty array, e.g. ["my-agent", "--prompt", "{prompt}"].');
    }
    return [...agent.command];
  }
  return null;
}

export function buildAgentPrompt({ userText, history = [], conversationId, replyMode }) {
  const transcript = history
    .slice(-8)
    .map((m) => `${m.role}: ${String(m.text || '').slice(0, 1500)}`)
    .join('\n');

  const lines = [
    'You are handling a message the user sent from the Pocket PC phone app.',
    'Pocket PC can control this PC\'s Chrome browser. Prefer the clicker MCP tools (browser_*, phone_send) if you have them; otherwise use the `clicker` CLI:',
    '  clicker tabs | clicker open <url> | clicker snapshot --viewport | clicker read --viewport',
    '  clicker click "<text>" | clicker type "<text>" --enter | clicker screenshot | clicker --help',
    '',
    'Recent chat:',
    transcript || '(none)',
    '',
    `Latest user message: ${userText}`,
    '',
    'Safety rule: before anything hard to undo or done in the user\'s name (sending a message or email, posting, paying or buying, deleting, submitting a form, changing settings), ask first with the phone_ask_approval tool (or `clicker ask-approval "<what>"`) and only continue if the answer is "approved".',
    ''
  ];

  if (replyMode === 'stdout') {
    lines.push(
      'Do the task, then answer with a short, phone-friendly reply. Your final answer is sent to the phone automatically.',
      `For progress updates while working, run: clicker reply --conversation ${conversationId} "<text>"`
    );
  } else {
    lines.push(
      'Do the task. When done (or blocked), you MUST send your reply to the phone by running:',
      `  ${CLICKER_BIN} reply --conversation ${conversationId} "<concise reply>"`,
      'Keep the reply short and readable on a phone screen.'
    );
  }
  return lines.join('\n');
}

function agentEnv({ serverUrl, token, conversationId }) {
  return {
    ...process.env,
    PATH: `${path.join(ROOT_DIR, 'bin')}${path.delimiter}${process.env.PATH || ''}`,
    CLICKER_SERVER_URL: serverUrl,
    CLICKER_AUTH_TOKEN: token,
    CLICKER_CONVERSATION_ID: conversationId
  };
}

export function runCommandAgent({ argv, prompt, stdinText, cwd, env, timeoutSec = 900, spawnFn = spawn }) {
  const finalArgv = argv.map((arg) => arg.replaceAll('{prompt}', prompt));
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnFn(finalArgv[0], finalArgv.slice(1), {
        cwd,
        env,
        stdio: [stdinText === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe']
      });
    } catch (err) {
      reject(err);
      return;
    }
    if (stdinText !== undefined && child.stdin) {
      child.stdin.on('error', () => {});
      child.stdin.end(stdinText);
    }
    let stdout = '';
    let stderr = '';
    const collect = (current, chunk) => (current.length < MAX_OUTPUT_BYTES ? current + chunk.toString('utf8') : current);
    child.stdout?.on('data', (chunk) => { stdout = collect(stdout, chunk); });
    child.stderr?.on('data', (chunk) => { stderr = collect(stderr, chunk); });

    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`Agent timed out after ${timeoutSec}s.`));
    }, timeoutSec * 1000);

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err.code === 'ENOENT' ? new Error(`Agent command not found: ${finalArgv[0]}`) : err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve(stdout.trim());
      } else {
        const tail = (stderr || stdout).trim().split('\n').slice(-6).join('\n');
        reject(new Error(`Agent exited with code ${code}${tail ? `:\n${tail}` : ''}`));
      }
    });
  });
}

async function runAntigravityAgent({ prompt, userText, fetchFn = fetch }) {
  const lsAddress = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!lsAddress || !csrfToken) {
    throw new Error('Antigravity needs ANTIGRAVITY_LS_ADDRESS and ANTIGRAVITY_CSRF_TOKEN in the server environment.');
  }
  const payload = {
    title: `Mobile: ${userText.slice(0, 48)}`,
    tags: ['clicker-remote'],
    model: 'flash',
    prompt: [{ text: prompt }]
  };
  if (process.env.ANTIGRAVITY_PROJECT_ID) payload.projectId = process.env.ANTIGRAVITY_PROJECT_ID;

  const response = await fetchFn(`http://${lsAddress}/product.v1.ConversationService/CreateConversation`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1',
      'x-antigravity-csrf-token': csrfToken
    },
    body: JSON.stringify(payload)
  });
  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw new Error(`Antigravity HTTP ${response.status}: ${bodyText}`);
  }
}

/**
 * Runs one agent turn for a phone message.
 * Returns { reply } for agents whose stdout is the answer, or { reply: null } when the agent
 * replies on its own via `clicker reply` (Antigravity).
 */
export async function runAgentTurn({ agent, userMsg, history, serverUrl, token, spawnFn, fetchFn }) {
  const conversationId = userMsg.conversationId;
  const env = agentEnv({ serverUrl, token, conversationId });

  if (agent.type === 'antigravity') {
    const prompt = buildAgentPrompt({ userText: userMsg.text, history, conversationId, replyMode: 'callback' });
    await runAntigravityAgent({ prompt, userText: userMsg.text, fetchFn });
    return { reply: null };
  }

  const argv = resolveAgentCommand(agent);
  if (!argv) {
    throw new Error('No agent is set up. Run `clicker agent set claude` (or opencode, codex, gemini) on your PC.');
  }
  const prompt = buildAgentPrompt({ userText: userMsg.text, history, conversationId, replyMode: 'stdout' });
  const output = await runCommandAgent({
    argv,
    prompt,
    cwd: agent.cwd || os.homedir(),
    env,
    timeoutSec: Number(agent.timeoutSec) || 900,
    spawnFn
  });
  const reply = output.length > MAX_REPLY_CHARS ? `${output.slice(0, MAX_REPLY_CHARS)}\n…(truncated)` : output;
  return { reply: reply || '(The agent finished without a reply.)' };
}

// Runs agent turns one at a time so two phone messages don't fight over the browser.
let queue = Promise.resolve();
export function enqueueAgentTurn(task) {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}
