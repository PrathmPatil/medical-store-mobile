import { dbAll, dbGet, dbRun, getDb } from '../db';
import { requireAdmin, requireAuth, requirePurchaseAccess } from '../auth/session';
import {
  Dict,
  medicineStock,
  writeAudit,
  writeStockLedger,
} from './helpers';

export function list(query?: { search?: string }) {
  requireAuth();
  const search = query?.search?.trim();
  if (search) {
    return dbAll(
      getDb(),
      `SELECT m.*, COALESCE((SELECT SUM(qty) FROM batches b WHERE b.medicine_id = m.id),0) as stock
       FROM medicines m
       WHERE m.active = 1 AND (m.name LIKE ? OR m.generic_name LIKE ? OR m.barcode LIKE ?)
       ORDER BY m.name`,
      [`%${search}%`, `%${search}%`, `%${search}%`]
    );
  }
  return dbAll(
    getDb(),
    `SELECT m.*, COALESCE((SELECT SUM(qty) FROM batches b WHERE b.medicine_id = m.id),0) as stock
     FROM medicines m WHERE m.active = 1 ORDER BY m.name`
  );
}

export function get(id: number) {
  requireAuth();
  const medicine = dbGet(getDb(), `SELECT * FROM medicines WHERE id = ?`, [id]);
  const batches = dbAll(
    getDb(),
    `SELECT b.*, s.name as supplier_name
     FROM batches b
     LEFT JOIN suppliers s ON s.id = b.supplier_id
     WHERE b.medicine_id = ?
     ORDER BY b.expiry_date`,
    [id]
  );
  return { medicine, batches, stock: medicineStock(id) };
}

export function create(payload: Dict) {
  requirePurchaseAccess();
  const info = dbRun(
    getDb(),
    `INSERT INTO medicines
     (name, generic_name, manufacturer, category, hsn, barcode, reorder_level, unit,
      strength, dosage_form, storage_temp, high_risk)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      payload.name,
      payload.generic_name ?? null,
      payload.manufacturer ?? null,
      payload.category ?? null,
      payload.hsn ?? null,
      payload.barcode ?? null,
      Number(payload.reorder_level ?? 10),
      payload.unit ?? 'strip',
      payload.strength ?? null,
      payload.dosage_form ?? null,
      payload.storage_temp ?? null,
      Number(payload.high_risk ?? 0) ? 1 : 0,
    ]
  );
  return { ok: true as const, id: info.lastInsertRowId };
}

export function update(payload: Dict) {
  requirePurchaseAccess();
  dbRun(
    getDb(),
    `UPDATE medicines SET name=?, generic_name=?, manufacturer=?, category=?, hsn=?, barcode=?, reorder_level=?, unit=?,
     strength=?, dosage_form=?, storage_temp=?, high_risk=? WHERE id=?`,
    [
      payload.name,
      payload.generic_name ?? null,
      payload.manufacturer ?? null,
      payload.category ?? null,
      payload.hsn ?? null,
      payload.barcode ?? null,
      Number(payload.reorder_level ?? 10),
      payload.unit ?? 'strip',
      payload.strength ?? null,
      payload.dosage_form ?? null,
      payload.storage_temp ?? null,
      Number(payload.high_risk ?? 0) ? 1 : 0,
      payload.id,
    ]
  );
  return { ok: true as const };
}

export function deactivate(id: number) {
  requirePurchaseAccess();
  dbRun(getDb(), `UPDATE medicines SET active = 0 WHERE id = ?`, [id]);
  return { ok: true as const };
}

export const batches = {
  list(medicineId: number) {
    requireAuth();
    return dbAll(
      getDb(),
      `SELECT * FROM batches WHERE medicine_id = ? ORDER BY expiry_date`,
      [medicineId]
    );
  },

  upsert(payload: {
    medicine_id: number;
    batch_no: string;
    expiry_date: string;
    mrp: number;
    purchase_price: number;
    qty: number;
    supplier_id: number;
  }) {
    requirePurchaseAccess();
    if (!payload.supplier_id) return { ok: false as const, error: 'Choose a supplier' };
    if (!payload.batch_no.trim()) return { ok: false as const, error: 'Batch number is required' };
    const existing = dbGet<{ id: number; qty: number }>(
      getDb(),
      `SELECT id, qty FROM batches WHERE medicine_id = ? AND batch_no = ?`,
      [payload.medicine_id, payload.batch_no]
    );
    if (existing) {
      dbRun(
        getDb(),
        `UPDATE batches SET expiry_date=?, mrp=?, purchase_price=?, qty=?, supplier_id=? WHERE id=?`,
        [
          payload.expiry_date,
          payload.mrp,
          payload.purchase_price,
          payload.qty,
          payload.supplier_id,
          existing.id,
        ]
      );
      return { ok: true as const, id: existing.id };
    }
    const info = dbRun(
      getDb(),
      `INSERT INTO batches (medicine_id, batch_no, expiry_date, mrp, purchase_price, qty, supplier_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        payload.medicine_id,
        payload.batch_no,
        payload.expiry_date,
        payload.mrp,
        payload.purchase_price,
        payload.qty,
        payload.supplier_id,
      ]
    );
    return { ok: true as const, id: info.lastInsertRowId };
  },

  adjustQty(payload: {
    id: number;
    qty: number;
    reason?: string;
    status?: 'ok' | 'quarantined' | 'recalled';
  }) {
    const user = requireAdmin();
    const batch = dbGet<Dict>(getDb(), `SELECT * FROM batches WHERE id = ?`, [payload.id]);
    if (!batch) return { ok: false as const, error: 'Batch not found' };
    const oldQty = Number(batch.qty);
    const newQty = Number(payload.qty);
    if (newQty < 0) return { ok: false as const, error: 'Quantity cannot be negative' };
    if (!payload.reason?.trim() && newQty !== oldQty) {
      return { ok: false as const, error: 'Reason is required for stock adjustment' };
    }
    if (payload.status) {
      dbRun(getDb(), `UPDATE batches SET qty = ?, status = ? WHERE id = ?`, [
        newQty,
        payload.status,
        payload.id,
      ]);
    } else {
      dbRun(getDb(), `UPDATE batches SET qty = ? WHERE id = ?`, [newQty, payload.id]);
    }
    const delta = newQty - oldQty;
    if (delta !== 0) {
      writeStockLedger({
        medicine_id: Number(batch.medicine_id),
        batch_id: payload.id,
        batch_no: String(batch.batch_no),
        movement_type: 'adjustment',
        qty_delta: delta,
        qty_after: newQty,
        source_type: 'adjustment',
        source_id: payload.id,
        reason: payload.reason || null,
        actor_id: user.id,
      });
    }
    writeAudit(
      'batch.adjust',
      'batch',
      payload.id,
      `qty ${oldQty}→${newQty}${payload.status ? ` status=${payload.status}` : ''} ${payload.reason || ''}`
    );
    return { ok: true as const };
  },

  setStatus(payload: { id: number; status: 'ok' | 'quarantined' | 'recalled' }) {
    requireAdmin();
    const batch = dbGet<Dict>(getDb(), `SELECT * FROM batches WHERE id = ?`, [payload.id]);
    if (!batch) return { ok: false as const, error: 'Batch not found' };
    dbRun(getDb(), `UPDATE batches SET status = ? WHERE id = ?`, [payload.status, payload.id]);
    writeAudit('batch.status', 'batch', payload.id, `${batch.batch_no} → ${payload.status}`);
    return { ok: true as const };
  },
};

export function searchStock(search: string) {
  requireAuth();
  const q = `%${search.trim()}%`;
  const todayStr = new Date().toISOString().slice(0, 10);
  return dbAll(
    getDb(),
    `SELECT b.id as batch_id, b.batch_no, b.expiry_date, b.mrp, b.purchase_price, b.qty,
            COALESCE(b.status, 'ok') as status,
            m.id as medicine_id, m.name, m.generic_name, m.unit, m.barcode
     FROM batches b
     JOIN medicines m ON m.id = b.medicine_id
     WHERE b.qty > 0 AND m.active = 1
       AND COALESCE(b.status, 'ok') = 'ok'
       AND b.expiry_date >= ?
       AND (m.name LIKE ? OR m.generic_name LIKE ? OR m.barcode LIKE ? OR b.batch_no LIKE ?)
     ORDER BY m.name, b.expiry_date ASC
     LIMIT 40`,
    [todayStr, q, q, q, q]
  );
}