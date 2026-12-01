import { dbAll, dbGet, dbRun, getServiceDb, syncUsersToService } from '../db';
import { requireAuth, requireShopStaff } from '../auth/session';
import { Dict } from './helpers';

export function list(filter?: { mine?: boolean }) {
  const user = requireAuth();
  syncUsersToService();
  const svc = getServiceDb();
  if (user.role === 'delivery') {
    return dbAll(
      svc,
      `SELECT d.*, u.full_name as rider_name
       FROM deliveries d
       LEFT JOIN users u ON u.id = d.assigned_to
       WHERE d.assigned_to = ? OR (d.assigned_to IS NULL AND d.status = 'pending')
       ORDER BY d.id DESC LIMIT 200`,
      [user.id]
    );
  }
  if (user.role === 'supplier') {
    if (!user.supplier_id) return [];
    return dbAll(
      svc,
      `SELECT d.*, u.full_name as rider_name FROM deliveries d
       LEFT JOIN users u ON u.id = d.assigned_to
       WHERE d.supplier_id = ? AND d.kind = 'supplier_store'
       ORDER BY d.id DESC LIMIT 200`,
      [user.supplier_id]
    );
  }
  requireShopStaff();
  if (filter?.mine) {
    return dbAll(
      svc,
      `SELECT d.*, u.full_name as rider_name FROM deliveries d
       LEFT JOIN users u ON u.id = d.assigned_to
       WHERE d.assigned_to = ? ORDER BY d.id DESC LIMIT 200`,
      [user.id]
    );
  }
  return dbAll(
    svc,
    `SELECT d.*, u.full_name as rider_name FROM deliveries d
     LEFT JOIN users u ON u.id = d.assigned_to
     WHERE d.kind = 'shop_retail' OR d.kind IS NULL
     ORDER BY d.id DESC LIMIT 200`
  );
}

export function create(payload: {
  kind?: 'shop_retail' | 'supplier_store';
  sale_id?: number | null;
  supplier_id?: number | null;
  customer_id?: number | null;
  customer_type?: 'retail' | 'store';
  customer_name: string;
  phone?: string;
  address: string;
  notes?: string;
  assigned_to?: number | null;
}) {
  const user = requireAuth();
  if (!payload.customer_name?.trim() || !payload.address?.trim()) {
    return { ok: false as const, error: 'Customer name and address are required' };
  }

  let kind = payload.kind || 'shop_retail';
  let supplierId = payload.supplier_id ?? null;
  let customerType = payload.customer_type || 'retail';

  if (user.role === 'supplier') {
    if (!user.supplier_id) return { ok: false as const, error: 'Supplier not linked' };
    kind = 'supplier_store';
    supplierId = user.supplier_id;
    customerType = payload.customer_type || 'store';
  } else {
    requireShopStaff();
    kind = 'shop_retail';
    customerType = 'retail';
    supplierId = null;
  }

  syncUsersToService();
  const info = dbRun(
    getServiceDb(),
    `INSERT INTO deliveries
     (kind, sale_id, supplier_id, customer_id, customer_type, customer_name, phone, address, status, assigned_to, notes, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    [
      kind,
      payload.sale_id || null,
      supplierId,
      payload.customer_id || null,
      customerType,
      payload.customer_name.trim(),
      payload.phone || null,
      payload.address.trim(),
      payload.assigned_to || null,
      payload.notes || null,
      user.id,
    ]
  );
  return { ok: true as const, id: info.lastInsertRowId };
}

export function updateStatus(payload: {
  id: number;
  status: string;
  assigned_to?: number | null;
  proof_notes?: string | null;
  failure_reason?: string | null;
}) {
  const user = requireAuth();
  const allowed = [
    'pending',
    'assigned',
    'accepted',
    'picked',
    'out',
    'delivered',
    'failed',
    'returned',
    'cancelled',
  ];
  if (!allowed.includes(payload.status)) return { ok: false as const, error: 'Invalid status' };
  if (payload.status === 'failed' && !payload.failure_reason?.trim()) {
    return { ok: false as const, error: 'Failure reason is required' };
  }

  const svc = getServiceDb();
  const row = dbGet<Dict>(svc, `SELECT * FROM deliveries WHERE id = ?`, [payload.id]);
  if (!row) return { ok: false as const, error: 'Delivery not found' };

  if (user.role === 'delivery') {
    syncUsersToService();
    const assigned = row.assigned_to == null || row.assigned_to === '' ? null : Number(row.assigned_to);
    if (assigned != null && assigned !== user.id) {
      return { ok: false as const, error: 'Not your delivery' };
    }
    const riderOk = ['accepted', 'picked', 'out', 'delivered', 'failed', 'returned'];
    if (!riderOk.includes(payload.status)) {
      return { ok: false as const, error: 'Riders cannot set this status' };
    }
    const nextStatus = payload.status === 'accepted' ? 'accepted' : payload.status;
    dbRun(
      svc,
      `UPDATE deliveries SET status = ?, assigned_to = ?,
       proof_notes = COALESCE(?, proof_notes),
       failure_reason = COALESCE(?, failure_reason),
       updated_at = datetime('now','localtime') WHERE id = ?`,
      [
        nextStatus,
        user.id,
        payload.proof_notes ?? null,
        payload.failure_reason ?? null,
        payload.id,
      ]
    );
    return { ok: true as const };
  }

  if (user.role === 'supplier') {
    if (Number(row.supplier_id) !== user.supplier_id) {
      return { ok: false as const, error: 'Not your delivery' };
    }
    dbRun(
      svc,
      `UPDATE deliveries SET status = ?,
         assigned_to = COALESCE(?, assigned_to),
         proof_notes = COALESCE(?, proof_notes),
         failure_reason = COALESCE(?, failure_reason),
         updated_at = datetime('now','localtime') WHERE id = ?`,
      [
        payload.status,
        payload.assigned_to ?? null,
        payload.proof_notes ?? null,
        payload.failure_reason ?? null,
        payload.id,
      ]
    );
    return { ok: true as const };
  }

  requireShopStaff();
  const status = payload.assigned_to && payload.status === 'pending' ? 'assigned' : payload.status;
  dbRun(
    svc,
    `UPDATE deliveries SET status = ?,
       assigned_to = COALESCE(?, assigned_to),
       proof_notes = COALESCE(?, proof_notes),
       failure_reason = COALESCE(?, failure_reason),
       updated_at = datetime('now','localtime') WHERE id = ?`,
    [
      status,
      payload.assigned_to ?? null,
      payload.proof_notes ?? null,
      payload.failure_reason ?? null,
      payload.id,
    ]
  );
  return { ok: true as const };
}

export function riders() {
  requireAuth();
  syncUsersToService();
  return dbAll(
    getServiceDb(),
    `SELECT id, full_name, username FROM users WHERE role = 'delivery' AND active = 1 ORDER BY full_name`
  );
}