import { dbAll, dbGet, dbRun, getDb, syncUsersToService } from '../db';
import { enqueueUserRecord } from '../cloud/directory';
import { hashPassword } from '../lib/crypto';
import { requireAdmin } from '../auth/session';
import { writeAudit } from './helpers';

function queueUserSync(userId: number) {
  try {
    const row = dbGet<{
      username: string;
      password_hash: string;
      full_name: string;
      role: string;
      active: number;
      must_change_password: number;
      supplier_id: number | null;
    }>(
      getDb(),
      `SELECT username, password_hash, full_name, role, active, must_change_password, supplier_id
       FROM users WHERE id = ?`,
      [userId]
    );
    if (row) enqueueUserRecord(row);
  } catch {
    /* sync optional */
  }
}

export function list() {
  requireAdmin();
  return dbAll(
    getDb(),
    `SELECT u.id, u.username, u.full_name, u.role, u.active, u.must_change_password, u.supplier_id, u.created_at,
            s.name as supplier_name
     FROM users u
     LEFT JOIN suppliers s ON s.id = u.supplier_id
     ORDER BY u.id`
  );
}

export function create(payload: {
  username: string;
  password: string;
  full_name: string;
  role: string;
  supplier_id?: number | null;
}) {
  requireAdmin();
  if (payload.role === 'platform_owner') {
    return { ok: false as const, error: 'Only the application owner can use the platform role' };
  }
  if (payload.role === 'supplier' && !payload.supplier_id) {
    return { ok: false as const, error: 'Supplier users must be linked to a supplier' };
  }
  const role = payload.role === 'cashier' ? 'shop' : payload.role;
  try {
    const info = dbRun(
      getDb(),
      `INSERT INTO users (username, password_hash, full_name, role, supplier_id)
       VALUES (?, ?, ?, ?, ?)`,
      [
        payload.username,
        hashPassword(payload.password),
        payload.full_name,
        role,
        role === 'supplier' ? payload.supplier_id : null,
      ]
    );
    syncUsersToService();
    queueUserSync(info.lastInsertRowId);
    return { ok: true as const, id: info.lastInsertRowId };
  } catch {
    return { ok: false as const, error: 'Username already exists' };
  }
}

export function update(payload: {
  id: number;
  full_name: string;
  role: string;
  active: number;
  password?: string;
  supplier_id?: number | null;
}) {
  requireAdmin();
  if (payload.role === 'supplier' && !payload.supplier_id) {
    return { ok: false as const, error: 'Supplier users must be linked to a supplier' };
  }
  const role = payload.role === 'cashier' ? 'shop' : payload.role;
  const supplierId = role === 'supplier' ? payload.supplier_id : null;
  if (payload.password) {
    dbRun(
      getDb(),
      `UPDATE users SET full_name = ?, role = ?, active = ?, supplier_id = ?,
       password_hash = ?, must_change_password = 0 WHERE id = ?`,
      [
        payload.full_name,
        role,
        payload.active,
        supplierId,
        hashPassword(payload.password),
        payload.id,
      ]
    );
  } else {
    dbRun(getDb(), `UPDATE users SET full_name = ?, role = ?, active = ?, supplier_id = ? WHERE id = ?`, [
      payload.full_name,
      role,
      payload.active,
      supplierId,
      payload.id,
    ]);
  }
  syncUsersToService();
  queueUserSync(payload.id);
  return { ok: true as const };
}

export function resetPassword(payload: { id: number; password: string }) {
  requireAdmin();
  if (!payload.password || payload.password.length < 4) {
    return { ok: false as const, error: 'Password must be at least 4 characters' };
  }
  dbRun(getDb(), `UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?`, [
    hashPassword(payload.password),
    payload.id,
  ]);
  writeAudit('user.resetPassword', 'user', payload.id);
  queueUserSync(payload.id);
  return { ok: true as const };
}