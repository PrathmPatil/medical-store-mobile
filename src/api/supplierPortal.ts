import { dbAll, dbGet, dbRun, getDb, getServiceDb } from '../db';
import { AccessDeniedError, requireAuth } from '../auth/session';

function requireSupplier() {
  const user = requireAuth();
  if (user.role !== 'supplier' || !user.supplier_id) {
    throw new AccessDeniedError('This account cannot open supplier screens.');
  }
  return user;
}

export function summary() {
  const user = requireSupplier();
  const supplier = dbGet(getDb(), `SELECT * FROM suppliers WHERE id = ?`, [user.supplier_id]);
  const purchases = dbGet<{ count: number; total: number }>(
    getDb(),
    `SELECT COUNT(*) as count, COALESCE(SUM(total),0) as total
     FROM purchases WHERE supplier_id = ?`,
    [user.supplier_id]
  ) || { count: 0, total: 0 };
  const unread = dbGet<{ c: number }>(
    getServiceDb(),
    `SELECT COUNT(*) as c FROM chat_messages m
     JOIN chat_participants p ON p.thread_id = m.thread_id AND p.user_id = ?
     WHERE m.read_at IS NULL AND (m.sender_user_id IS NULL OR m.sender_user_id != ?)`,
    [user.id, user.id]
  ) || { c: 0 };
  return { supplier, purchases, unread: unread.c };
}

export function purchases() {
  const user = requireSupplier();
  return dbAll(
    getDb(),
    `SELECT * FROM purchases WHERE supplier_id = ? ORDER BY id DESC LIMIT 100`,
    [user.supplier_id]
  );
}

export function payments() {
  const user = requireSupplier();
  return dbAll(
    getDb(),
    `SELECT * FROM supplier_payments WHERE supplier_id = ? ORDER BY id DESC LIMIT 100`,
    [user.supplier_id]
  );
}

export const customers = {
  list() {
    const user = requireSupplier();
    return dbAll(
      getServiceDb(),
      `SELECT * FROM supplier_customers
       WHERE supplier_id = ? AND active = 1
       ORDER BY kind, name`,
      [user.supplier_id]
    );
  },

  create(payload: {
    name: string;
    phone?: string;
    address?: string;
    kind: 'loose' | 'store';
    linked_shop_name?: string;
    notes?: string;
  }) {
    const user = requireSupplier();
    if (!payload.name?.trim()) return { ok: false as const, error: 'Name is required' };
    if (!['loose', 'store'].includes(payload.kind)) return { ok: false as const, error: 'Invalid kind' };
    const info = dbRun(
      getServiceDb(),
      `INSERT INTO supplier_customers (supplier_id, name, phone, address, kind, linked_shop_name, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        user.supplier_id,
        payload.name.trim(),
        payload.phone || null,
        payload.address || null,
        payload.kind,
        payload.linked_shop_name || null,
        payload.notes || null,
      ]
    );
    return { ok: true as const, id: info.lastInsertRowId };
  },

  update(payload: {
    id: number;
    name?: string;
    phone?: string;
    address?: string;
    kind?: 'loose' | 'store';
    linked_shop_name?: string;
    notes?: string;
    active?: number;
  }) {
    const user = requireSupplier();
    const row = dbGet(getServiceDb(), `SELECT id FROM supplier_customers WHERE id = ? AND supplier_id = ?`, [
      payload.id,
      user.supplier_id,
    ]);
    if (!row) return { ok: false as const, error: 'Not found' };
    dbRun(
      getServiceDb(),
      `UPDATE supplier_customers SET
         name = COALESCE(?, name),
         phone = COALESCE(?, phone),
         address = COALESCE(?, address),
         kind = COALESCE(?, kind),
         linked_shop_name = COALESCE(?, linked_shop_name),
         notes = COALESCE(?, notes),
         active = COALESCE(?, active)
       WHERE id = ?`,
      [
        payload.name ?? null,
        payload.phone ?? null,
        payload.address ?? null,
        payload.kind ?? null,
        payload.linked_shop_name ?? null,
        payload.notes ?? null,
        payload.active ?? null,
        payload.id,
      ]
    );
    return { ok: true as const };
  },
};