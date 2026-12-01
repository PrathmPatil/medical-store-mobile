import { dbAll, dbGet, dbRun, getDb, getServiceDb, syncUsersToService } from '../db';
import { AccessDeniedError, requireAuth } from '../auth/session';
import { enqueueSyncOperation, getRuntimeStatus, runOnlineSyncCycle } from '../cloud/sync';
import { Dict, getSetting } from './helpers';

function normalizePhone(phone: string) {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

function ensureDm(userA: number, userB: number): number {
  if (userA === userB) throw new Error('Cannot chat with yourself');
  const svc = getServiceDb();
  const existing = dbGet<{ id: number }>(
    svc,
    `SELECT p1.thread_id as id
     FROM chat_participants p1
     JOIN chat_participants p2 ON p2.thread_id = p1.thread_id
     WHERE p1.user_id = ? AND p2.user_id = ?
     LIMIT 1`,
    [userA, userB]
  );
  if (existing) return existing.id;
  const info = dbRun(svc, `INSERT INTO chat_threads (updated_at) VALUES (datetime('now','localtime'))`);
  const threadId = info.lastInsertRowId;
  dbRun(svc, `INSERT INTO chat_participants (thread_id, user_id) VALUES (?, ?)`, [threadId, userA]);
  dbRun(svc, `INSERT INTO chat_participants (thread_id, user_id) VALUES (?, ?)`, [threadId, userB]);
  return threadId;
}

function assertThreadParticipant(threadId: number, userId: number) {
  const row = dbGet(
    getServiceDb(),
    `SELECT 1 as ok FROM chat_participants WHERE thread_id = ? AND user_id = ?`,
    [threadId, userId]
  );
  if (!row) throw new AccessDeniedError('This account cannot open this chat.');
}

export function listPeers() {
  const user = requireAuth();
  syncUsersToService();
  if (user.role === 'supplier') {
    return dbAll(
      getServiceDb(),
      `SELECT id, username, full_name, role, supplier_id
       FROM users WHERE active = 1 AND id != ? AND role IN ('admin', 'shop')
       ORDER BY role, full_name`,
      [user.id]
    );
  }
  return dbAll(
    getServiceDb(),
    `SELECT id, username, full_name, role, supplier_id
     FROM users WHERE active = 1 AND id != ?
     ORDER BY CASE role WHEN 'supplier' THEN 0 WHEN 'delivery' THEN 1 ELSE 2 END, full_name`,
    [user.id]
  );
}

export function listThreads() {
  const user = requireAuth();
  syncUsersToService();
  const svc = getServiceDb();
  return dbAll(
    svc,
    `SELECT t.id, t.updated_at,
            peer.id as peer_user_id,
            peer.full_name as peer_name,
            peer.role as peer_role,
            peer.username as peer_username,
            (SELECT body FROM chat_messages m WHERE m.thread_id = t.id ORDER BY m.id DESC LIMIT 1) as last_message,
            (SELECT COUNT(*) FROM chat_messages m
              WHERE m.thread_id = t.id AND m.read_at IS NULL
                AND (m.sender_user_id IS NULL OR m.sender_user_id != ?)) as unread
     FROM chat_threads t
     JOIN chat_participants me ON me.thread_id = t.id AND me.user_id = ?
     JOIN chat_participants other ON other.thread_id = t.id AND other.user_id != ?
     JOIN users peer ON peer.id = other.user_id
     ORDER BY t.updated_at DESC`,
    [user.id, user.id, user.id]
  );
}

export function openDm(peerUserId: number) {
  const user = requireAuth();
  syncUsersToService();
  const peer = dbGet(getServiceDb(), `SELECT id FROM users WHERE id = ? AND active = 1`, [peerUserId]);
  if (!peer) throw new Error('User not found');
  const threadId = ensureDm(user.id, peerUserId);
  return { threadId, peerUserId };
}

export function getMessages(threadId: number) {
  const user = requireAuth();
  assertThreadParticipant(threadId, user.id);
  const svc = getServiceDb();
  const peer = dbGet<Dict>(
    svc,
    `SELECT u.id as peer_user_id, u.full_name as peer_name, u.role as peer_role, u.phone as peer_phone, u.username
     FROM chat_participants p
     JOIN users u ON u.id = p.user_id
     WHERE p.thread_id = ? AND p.user_id != ?`,
    [threadId, user.id]
  );

  const messages = dbAll(
    svc,
    `SELECT m.*, u.full_name as sender_name
     FROM chat_messages m
     LEFT JOIN users u ON u.id = m.sender_user_id
     WHERE m.thread_id = ?
     ORDER BY m.id ASC`,
    [threadId]
  );

  dbRun(
    svc,
    `UPDATE chat_messages SET read_at = datetime('now','localtime')
     WHERE thread_id = ? AND read_at IS NULL
       AND (sender_user_id IS NULL OR sender_user_id != ?)`,
    [threadId, user.id]
  );

  return {
    thread: {
      id: threadId,
      peer_user_id: peer?.peer_user_id,
      peer_name: peer?.peer_name,
      peer_role: peer?.peer_role,
      peer_phone: peer?.peer_phone,
      supplier_name: peer?.peer_name,
      supplier_phone: peer?.peer_phone,
    },
    messages,
  };
}

export function send(payload: {
  thread_id?: number;
  peer_user_id?: number;
  supplier_id?: number;
  body: string;
  via?: 'app' | 'whatsapp';
}) {
  const user = requireAuth();
  const body = payload.body?.trim();
  if (!body) return { ok: false as const, error: 'Message is required' };

  let threadId = payload.thread_id;
  if (!threadId && payload.peer_user_id) {
    threadId = ensureDm(user.id, payload.peer_user_id);
  }
  if (!threadId && payload.supplier_id) {
    const supplierUser = dbGet<{ id: number }>(
      getServiceDb(),
      `SELECT id FROM users WHERE role = 'supplier' AND supplier_id = ? AND active = 1 ORDER BY id LIMIT 1`,
      [payload.supplier_id]
    );
    if (supplierUser) threadId = ensureDm(user.id, supplierUser.id);
  }
  if (!threadId) return { ok: false as const, error: 'Thread required' };

  assertThreadParticipant(threadId, user.id);
  const svc = getServiceDb();
  const via = payload.via || 'app';
  const info = dbRun(
    svc,
    `INSERT INTO chat_messages (thread_id, sender_role, sender_user_id, body, via)
     VALUES (?, ?, ?, ?, ?)`,
    [threadId, user.role, user.id, body, via]
  );
  dbRun(svc, `UPDATE chat_threads SET updated_at = datetime('now','localtime') WHERE id = ?`, [threadId]);

  const peer = dbGet<{ id?: number; phone?: string }>(
    svc,
    `SELECT u.id, u.phone FROM chat_participants p
     JOIN users u ON u.id = p.user_id
     WHERE p.thread_id = ? AND p.user_id != ? LIMIT 1`,
    [threadId, user.id]
  );
  let phone = peer?.phone || '';
  if (!phone && peer?.id) {
    const localPeer = dbGet<{ role?: string; supplier_id?: number }>(
      getDb(),
      `SELECT role, supplier_id FROM users WHERE id = ?`,
      [peer.id]
    );
    if (localPeer?.role === 'supplier' && localPeer.supplier_id) {
      phone =
        dbGet<{ phone?: string }>(getDb(), `SELECT phone FROM suppliers WHERE id = ?`, [
          localPeer.supplier_id,
        ])?.phone || '';
    }
  }
  enqueueSyncOperation('chat.send', {
    localMessageId: info.lastInsertRowId,
    threadId,
    senderUserId: user.id,
    body,
    via,
    phone: phone ? normalizePhone(phone) : undefined,
    channel: 'whatsapp',
  });
  if (getRuntimeStatus().cloudReachable) {
    void runOnlineSyncCycle('chat_flush');
  }

  return { ok: true as const, id: info.lastInsertRowId, threadId, queuedForCloud: true };
}

function resolveWhatsAppTarget(payload: {
  peer_user_id?: number;
  supplier_id?: number;
  body?: string;
}) {
  const user = requireAuth();
  const body = payload.body?.trim() || '';
  let phone = '';

  if (payload.peer_user_id) {
    syncUsersToService();
    const peer = dbGet<{ phone?: string }>(getServiceDb(), `SELECT phone FROM users WHERE id = ?`, [
      payload.peer_user_id,
    ]);
    phone = peer?.phone || '';
    if (!phone) {
      const u = dbGet<{ role?: string; supplier_id?: number }>(
        getDb(),
        `SELECT role, supplier_id FROM users WHERE id = ?`,
        [payload.peer_user_id]
      );
      if (u?.role === 'supplier' && u.supplier_id) {
        phone = dbGet<{ phone?: string }>(getDb(), `SELECT phone FROM suppliers WHERE id = ?`, [
          u.supplier_id,
        ])?.phone || '';
      }
    }
  } else if (user.role === 'supplier') {
    phone = getSetting('shop_whatsapp') || getSetting('shop_phone');
  } else if (payload.supplier_id) {
    phone =
      dbGet<{ phone?: string }>(getDb(), `SELECT phone FROM suppliers WHERE id = ?`, [payload.supplier_id])
        ?.phone || '';
  }

  if (!phone) return { ok: false as const, error: 'Phone number missing for WhatsApp' };
  const digits = normalizePhone(phone);
  if (digits.length < 10) return { ok: false as const, error: 'Invalid phone number' };
  const url = `https://wa.me/${digits}?text=${encodeURIComponent(body)}`;
  return { ok: true as const, url, phone: digits };
}

export function whatsappUrl(payload: { peer_user_id?: number; supplier_id?: number; body: string }) {
  return resolveWhatsAppTarget(payload);
}

export function markRead(threadId: number) {
  const user = requireAuth();
  assertThreadParticipant(threadId, user.id);
  dbRun(
    getServiceDb(),
    `UPDATE chat_messages SET read_at = datetime('now','localtime')
     WHERE thread_id = ? AND read_at IS NULL
       AND (sender_user_id IS NULL OR sender_user_id != ?)`,
    [threadId, user.id]
  );
  return { ok: true as const };
}