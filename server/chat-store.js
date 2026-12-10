import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CONFIG_DIR = fileURLToPath(new URL('../config', import.meta.url));
const AUTH_PATH = path.join(CONFIG_DIR, 'remote-auth.json');
const CHAT_PATH = path.join(CONFIG_DIR, 'remote-chat.json');
const MAX_MESSAGES = 200;
const MAX_CONVERSATIONS = 50;

export async function ensureAuthToken() {
  if (process.env.CLICKER_AUTH_TOKEN) {
    return process.env.CLICKER_AUTH_TOKEN.trim();
  }
  await fs.mkdir(CONFIG_DIR, { recursive: true });
  try {
    const raw = await fs.readFile(AUTH_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed?.token) return String(parsed.token);
  } catch {
    // Generate fresh token on first run
  }
  const token = crypto.randomBytes(24).toString('hex');
  await fs.writeFile(
    AUTH_PATH,
    JSON.stringify({ token, createdAt: new Date().toISOString() }, null, 2),
    { mode: 0o600 }
  );
  return token;
}

export function verifyBearerToken(authHeader = '', expectedToken = '') {
  if (!expectedToken) return false;
  const match = String(authHeader).match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  const provided = Buffer.from(match[1].trim(), 'utf8');
  const expected = Buffer.from(expectedToken, 'utf8');
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(provided, expected);
}

function makeConversation(title = 'New Chat', id = null) {
  const now = new Date().toISOString();
  return {
    id: id || crypto.randomUUID(),
    title,
    createdAt: now,
    updatedAt: now,
    messages: []
  };
}

export async function readStoreDocument(chatPath = CHAT_PATH) {
  try {
    const raw = await fs.readFile(chatPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed.conversations) && parsed.conversations.length > 0) {
      return {
        activeConversationId: parsed.activeConversationId || parsed.conversations[0].id,
        conversations: parsed.conversations
      };
    }
    if (Array.isArray(parsed.messages)) {
      const migrated = makeConversation('General', 'default');
      migrated.messages = parsed.messages;
      if (migrated.messages.length > 0) {
        const firstUser = migrated.messages.find((m) => m.role === 'user');
        if (firstUser?.text) migrated.title = firstUser.text.slice(0, 42);
        migrated.updatedAt = migrated.messages[migrated.messages.length - 1].createdAt || migrated.updatedAt;
      }
      return {
        activeConversationId: migrated.id,
        conversations: [migrated]
      };
    }
  } catch {
    // Fresh store
  }
  const initial = makeConversation('New Chat', 'default');
  return {
    activeConversationId: initial.id,
    conversations: [initial]
  };
}

export async function writeStoreDocument(doc, chatPath = CHAT_PATH) {
  await fs.mkdir(path.dirname(chatPath), { recursive: true });
  const trimmedConversations = doc.conversations.slice(0, MAX_CONVERSATIONS).map((c) => ({
    ...c,
    messages: (c.messages || []).slice(-MAX_MESSAGES)
  }));
  const payload = {
    activeConversationId: doc.activeConversationId || trimmedConversations[0]?.id || 'default',
    conversations: trimmedConversations
  };
  await fs.writeFile(chatPath, JSON.stringify(payload, null, 2));
  return payload;
}

function findOrCreateConversation(doc, conversationId) {
  let target = conversationId
    ? doc.conversations.find((c) => c.id === conversationId)
    : doc.conversations.find((c) => c.id === doc.activeConversationId) || doc.conversations[0];
  if (!target) {
    target = makeConversation('New Chat', conversationId || undefined);
    doc.conversations.unshift(target);
  }
  doc.activeConversationId = target.id;
  return target;
}

export async function listConversations(chatPath = CHAT_PATH) {
  const doc = await readStoreDocument(chatPath);
  return {
    activeConversationId: doc.activeConversationId,
    conversations: doc.conversations
      .slice()
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
      .map((c) => {
        const last = c.messages?.[c.messages.length - 1];
        return {
          id: c.id,
          title: c.title || 'New Chat',
          createdAt: c.createdAt,
          updatedAt: c.updatedAt,
          messageCount: c.messages?.length || 0,
          lastMessage: last ? String(last.text || '').slice(0, 80) : ''
        };
      })
  };
}

export async function createConversation(title = 'New Chat', chatPath = CHAT_PATH) {
  const doc = await readStoreDocument(chatPath);
  const conv = makeConversation(title || 'New Chat');
  doc.conversations.unshift(conv);
  doc.activeConversationId = conv.id;
  await writeStoreDocument(doc, chatPath);
  return conv;
}

export async function deleteConversation(conversationId, chatPath = CHAT_PATH) {
  const doc = await readStoreDocument(chatPath);
  const next = doc.conversations.filter((c) => c.id !== conversationId);
  if (next.length === doc.conversations.length) {
    throw new Error(`Conversation "${conversationId}" not found.`);
  }
  if (next.length === 0) {
    next.push(makeConversation('New Chat'));
  }
  doc.conversations = next;
  if (doc.activeConversationId === conversationId) {
    doc.activeConversationId = next[0].id;
  }
  await writeStoreDocument(doc, chatPath);
  return { activeConversationId: doc.activeConversationId };
}

export async function readChatStore(chatPath = CHAT_PATH, conversationId = null) {
  const doc = await readStoreDocument(chatPath);
  const conv = findOrCreateConversation(doc, conversationId);
  return Array.isArray(conv.messages) ? conv.messages : [];
}

export async function writeChatStore(messages, chatPath = CHAT_PATH, conversationId = null) {
  const doc = await readStoreDocument(chatPath);
  const conv = findOrCreateConversation(doc, conversationId);
  conv.messages = messages.slice(-MAX_MESSAGES);
  conv.updatedAt = new Date().toISOString();
  await writeStoreDocument(doc, chatPath);
  return conv.messages;
}

export async function appendChatMessage(entry, chatPath = CHAT_PATH, conversationId = null) {
  const doc = await readStoreDocument(chatPath);
  const conv = findOrCreateConversation(doc, conversationId || entry.conversationId || null);
  const msg = {
    id: entry.id || crypto.randomUUID(),
    conversationId: conv.id,
    role: entry.role || 'user',
    text: String(entry.text || ''),
    status: entry.status || 'sent',
    approval: entry.approval || null,
    imageBase64: entry.imageBase64 || null,
    createdAt: entry.createdAt || new Date().toISOString()
  };
  conv.messages = [...(conv.messages || []), msg].slice(-MAX_MESSAGES);
  conv.updatedAt = msg.createdAt;
  if (msg.role === 'user' && (!conv.title || conv.title === 'New Chat' || conv.title === 'General')) {
    const clean = msg.text.replace(/\s+/g, ' ').trim();
    if (clean) conv.title = clean.length > 42 ? `${clean.slice(0, 42)}…` : clean;
  }
  await writeStoreDocument(doc, chatPath);
  return msg;
}

export async function resolveApprovalMessage(id, approved, chatPath = CHAT_PATH, conversationId = null) {
  const doc = await readStoreDocument(chatPath);
  let targetConv = null;
  let target = null;
  const searchList = conversationId
    ? doc.conversations.filter((c) => c.id === conversationId)
    : doc.conversations;
  for (const conv of searchList) {
    const found = (conv.messages || []).find((m) => m.id === id || m.approval?.id === id);
    if (found && found.approval) {
      targetConv = conv;
      target = found;
      break;
    }
  }
  if (!target || !target.approval || !targetConv) {
    throw new Error(`Approval "${id}" not found.`);
  }
  target.approval.state = approved ? 'approved' : 'rejected';
  target.approval.resolvedAt = new Date().toISOString();
  await writeStoreDocument(doc, chatPath);

  const note = await appendChatMessage(
    {
      role: 'system',
      text: `${approved ? 'Approved' : 'Rejected'}: ${target.approval.title}`
    },
    chatPath,
    targetConv.id
  );
  return { updated: target, note };
}
