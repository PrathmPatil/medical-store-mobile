import { dbAll, dbGet, dbRun, getDb, getServiceDb } from '../db';
import { requireAdmin, requireAuth } from '../auth/session';
import { Dict } from './helpers';

export function list(query?: { search?: string }) {
  requireAuth();
  const search = query?.search?.trim();
  if (search) {
    return dbAll(
      getDb(),
      `SELECT * FROM suppliers WHERE active = 1 AND (name LIKE ? OR phone LIKE ?) ORDER BY name`,
      [`%${search}%`, `%${search}%`]
    );
  }
  return dbAll(getDb(), `SELECT * FROM suppliers WHERE active = 1 ORDER BY name`);
}

export function create(payload: Dict) {
  requireAdmin();
  const info = dbRun(
    getDb(),
    `INSERT INTO suppliers (name, phone, email, address, gstin) VALUES (?, ?, ?, ?, ?)`,
    [
      payload.name,
      payload.phone ?? null,
      payload.email ?? null,
      payload.address ?? null,
      payload.gstin ?? null,
    ]
  );
  dbRun(
    getServiceDb(),
    `INSERT INTO parties (org_type, name, local_supplier_id, phone, active) VALUES ('supplier', ?, ?, ?, 1)`,
    [payload.name, info.lastInsertRowId, payload.phone ?? null]
  );
  return { ok: true as const, id: info.lastInsertRowId };
}

export function update(payload: Dict) {
  requireAdmin();
  dbRun(getDb(), `UPDATE suppliers SET name=?, phone=?, email=?, address=?, gstin=? WHERE id=?`, [
    payload.name,
    payload.phone ?? null,
    payload.email ?? null,
    payload.address ?? null,
    payload.gstin ?? null,
    payload.id,
  ]);
  dbRun(
    getServiceDb(),
    `UPDATE parties SET name = ?, phone = ? WHERE org_type = 'supplier' AND local_supplier_id = ?`,
    [payload.name, payload.phone ?? null, payload.id]
  );
  return { ok: true as const };
}

export function deactivate(id: number) {
  requireAdmin();
  dbRun(getDb(), `UPDATE suppliers SET active = 0 WHERE id = ?`, [id]);
  dbRun(
    getServiceDb(),
    `UPDATE parties SET active = 0 WHERE org_type = 'supplier' AND local_supplier_id = ?`,
    [id]
  );
  return { ok: true as const };
}

export function recordPayment(payload: {
  supplier_id: number;
  amount: number;
  payment_date: string;
  method: string;
  notes?: string;
}) {
  const user = requireAdmin();
  getDb().withTransactionSync(() => {
    dbRun(
      getDb(),
      `INSERT INTO supplier_payments (supplier_id, amount, payment_date, method, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        payload.supplier_id,
        payload.amount,
        payload.payment_date,
        payload.method,
        payload.notes ?? null,
        user.id,
      ]
    );
    dbRun(getDb(), `UPDATE suppliers SET balance = MAX(0, balance - ?) WHERE id = ?`, [
      payload.amount,
      payload.supplier_id,
    ]);
  });
  return { ok: true as const };
}

export function listPayments(supplierId?: number) {
  requireAuth();
  if (supplierId) {
    return dbAll(
      getDb(),
      `SELECT sp.*, s.name as supplier_name FROM supplier_payments sp
       JOIN suppliers s ON s.id = sp.supplier_id WHERE sp.supplier_id = ? ORDER BY sp.id DESC`,
      [supplierId]
    );
  }
  return dbAll(
    getDb(),
    `SELECT sp.*, s.name as supplier_name FROM supplier_payments sp
     JOIN suppliers s ON s.id = sp.supplier_id ORDER BY sp.id DESC LIMIT 100`
  );
}