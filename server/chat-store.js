import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chatPath as defaultChatPath } from './config.js';

export { ensureAuthToken, verifyBearerToken } from './config.js';

const MAX_MESSAGES = 200;
const MAX_CONVERSATIONS = 50;

// Serializes read-modify-write cycles per file so concurrent requests can't drop messages.
const locks = new Map();
function withLock(file, fn) {
  const prev = locks.get(file) || Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(file, next.catch(() => {}));
  return next;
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

export async function readStoreDocument(chatPath = defaultChatPath()) {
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

export async function writeStoreDocument(doc, chatPath = defaultChatPath()) {
  await fs.mkdir(path.dirname(chatPath), { recursive: true });
  const trimmedConversations = doc.conversations.slice(0, MAX_CONVERSATIONS).map((c) => ({
    ...c,
    messages: (c.messages || []).slice(-MAX_MESSAGES)
  }));
  const payload = {
    activeConversationId: doc.activeConversationId || trimmedConversations[0]?.id || 'default',
    conversations: trimmedConversations
  };
  const tmp = `${chatPath}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(payload), { mode: 0o600 });
  await fs.rename(tmp, chatPath);
  return payload;
}

function findOrCreateConversation(doc, conversationId, { activate = true, title = 'New Chat' } = {}) {
  let target = conversationId
    ? doc.conversations.find((c) => c.id === conversationId)
    : doc.conversations.find((c) => c.id === doc.activeConversationId) || doc.conversations[0];
  if (!target) {
    target = makeConversation(title, conversationId || undefined);
    doc.conversations.unshift(target);
  }
  if (activate) doc.activeConversationId = target.id;
  return target;
}

export async function listConversations(chatPath = defaultChatPath()) {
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

export function createConversation(title = 'New Chat', chatPath = defaultChatPath()) {
  return withLock(chatPath, async () => {
    const doc = await readStoreDocument(chatPath);
    const conv = makeConversation(title || 'New Chat');
    doc.conversations.unshift(conv);
    doc.activeConversationId = conv.id;
    await writeStoreDocument(doc, chatPath);
    return conv;
  });
}

export function deleteConversation(conversationId, chatPath = defaultChatPath()) {
  return withLock(chatPath, async () => {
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
  });
}

export async function readChatStore(chatPath = defaultChatPath(), conversationId = null) {
  const doc = await readStoreDocument(chatPath);
  const conv = findOrCreateConversation(doc, conversationId);
  return Array.isArray(conv.messages) ? conv.messages : [];
}

export function writeChatStore(messages, chatPath = defaultChatPath(), conversationId = null) {
  return withLock(chatPath, async () => {
    const doc = await readStoreDocument(chatPath);
    const conv = findOrCreateConversation(doc, conversationId);
    conv.messages = messages.slice(-MAX_MESSAGES);
    conv.updatedAt = new Date().toISOString();
    await writeStoreDocument(doc, chatPath);
    return conv.messages;
  });
}

function appendToDoc(doc, entry, conversationId) {
  // Only the user's own messages switch the active conversation; agent/briefing posts don't.
  const conv = findOrCreateConversation(doc, conversationId || entry.conversationId || null, {
    activate: (entry.role || 'user') === 'user',
    title: entry.conversationTitle || 'New Chat'
  });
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
  return msg;
}

export function appendChatMessage(entry, chatPath = defaultChatPath(), conversationId = null) {
  return withLock(chatPath, async () => {
    const doc = await readStoreDocument(chatPath);
    const msg = appendToDoc(doc, entry, conversationId);
    await writeStoreDocument(doc, chatPath);
    return msg;
  });
}

export function updateChatMessage(id, patch, chatPath = defaultChatPath()) {
  return withLock(chatPath, async () => {
    const doc = await readStoreDocument(chatPath);
    for (const conv of doc.conversations) {
      const msg = (conv.messages || []).find((m) => m.id === id);
      if (msg) {
        Object.assign(msg, patch);
        await writeStoreDocument(doc, chatPath);
        return msg;
      }
    }
    return null;
  });
}

export async function findApproval(id, chatPath = defaultChatPath()) {
  if (!id) return null;
  const doc = await readStoreDocument(chatPath);
  for (const conv of doc.conversations) {
    const found = (conv.messages || []).find((m) => m.approval && (m.id === id || m.approval.id === id));
    if (found) return found;
  }
  return null;
}

export function resolveApprovalMessage(id, approved, chatPath = defaultChatPath(), conversationId = null) {
  return withLock(chatPath, async () => {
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
    const note = appendToDoc(
      doc,
      { role: 'system', text: `${approved ? 'Approved' : 'Rejected'}: ${target.approval.title}` },
      targetConv.id
    );
    await writeStoreDocument(doc, chatPath);
    return { updated: target, note };
  });
}
