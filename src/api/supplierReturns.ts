import { dbAll, dbGet, dbRun, getDb } from '../db';
import { requirePurchaseAccess } from '../auth/session';
import { Dict, nextDocNo, writeAudit, writeStockLedger, withTransaction } from './helpers';

export function medicinesFor(supplierId: number) {
  requirePurchaseAccess();
  if (!supplierId) return [];
  return dbAll(
    getDb(),
    `SELECT DISTINCT m.id, m.name
     FROM medicines m
     JOIN batches b ON b.medicine_id = m.id
     WHERE m.active = 1 AND (
       b.supplier_id = ?
       OR b.id IN (
         SELECT pi.batch_id FROM purchase_items pi
         JOIN purchases p ON p.id = pi.purchase_id
         WHERE p.supplier_id = ? AND pi.batch_id IS NOT NULL
       )
     )
     ORDER BY m.name`,
    [supplierId, supplierId]
  );
}

export function batchesFor(supplierId: number, medicineId: number) {
  requirePurchaseAccess();
  if (!supplierId || !medicineId) return [];
  return dbAll(
    getDb(),
    `SELECT b.id, b.batch_no, b.expiry_date, b.qty
     FROM batches b
     WHERE b.medicine_id = ? AND b.qty > 0 AND (
       b.supplier_id = ?
       OR b.id IN (
         SELECT pi.batch_id FROM purchase_items pi
         JOIN purchases p ON p.id = pi.purchase_id
         WHERE p.supplier_id = ? AND pi.medicine_id = ?
       )
     )
     ORDER BY b.expiry_date`,
    [medicineId, supplierId, supplierId, medicineId]
  );
}

export function list() {
  requirePurchaseAccess();
  return dbAll(
    getDb(),
    `SELECT sr.*, s.name as supplier_name FROM supplier_returns sr
     JOIN suppliers s ON s.id = sr.supplier_id ORDER BY sr.id DESC LIMIT 100`
  );
}

export function create(payload: {
  supplier_id: number;
  reason?: string;
  items: Array<{ batch_id: number; qty: number }>;
}) {
  const user = requirePurchaseAccess();
  const return_no = nextDocNo('supplier_return_prefix', 'supplier_returns', 'return_no');
  try {
    let result: { id: number; return_no: string; total: number };
    withTransaction(() => {
      let total = 0;
      const prepared: Array<{
        medicine_id: number;
        batch_id: number;
        batch_no: string;
        qty: number;
        purchase_price: number;
        line_total: number;
      }> = [];
      for (const item of payload.items) {
        const batch = dbGet<Dict>(getDb(), `SELECT * FROM batches WHERE id = ?`, [item.batch_id]);
        if (!batch) throw new Error('Batch not found');
        if (Number(batch.qty) < item.qty) throw new Error('Insufficient batch qty');
        const line = item.qty * Number(batch.purchase_price);
        total += line;
        prepared.push({
          medicine_id: Number(batch.medicine_id),
          batch_id: Number(batch.id),
          batch_no: String(batch.batch_no),
          qty: item.qty,
          purchase_price: Number(batch.purchase_price),
          line_total: line,
        });
      }
      const info = dbRun(
        getDb(),
        `INSERT INTO supplier_returns (return_no, supplier_id, total, reason, created_by)
         VALUES (?, ?, ?, ?, ?)`,
        [return_no, payload.supplier_id, total, payload.reason || null, user.id]
      );
      const returnId = info.lastInsertRowId;
      for (const row of prepared) {
        dbRun(
          getDb(),
          `INSERT INTO supplier_return_lines
           (return_id, medicine_id, batch_id, batch_no, qty, purchase_price, line_total)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            returnId,
            row.medicine_id,
            row.batch_id,
            row.batch_no,
            row.qty,
            row.purchase_price,
            row.line_total,
          ]
        );
        dbRun(getDb(), `UPDATE batches SET qty = qty - ? WHERE id = ?`, [row.qty, row.batch_id]);
        const after = dbGet<{ qty: number }>(getDb(), `SELECT qty FROM batches WHERE id = ?`, [row.batch_id]);
        writeStockLedger({
          medicine_id: row.medicine_id,
          batch_id: row.batch_id,
          batch_no: row.batch_no,
          movement_type: 'supplier_return',
          qty_delta: -row.qty,
          qty_after: after?.qty ?? null,
          source_type: 'supplier_return',
          source_id: returnId,
          reason: payload.reason || null,
          actor_id: user.id,
        });
      }
      dbRun(getDb(), `UPDATE suppliers SET balance = balance - ? WHERE id = ?`, [total, payload.supplier_id]);
      result = { id: returnId, return_no, total };
    });
    writeAudit('supplierReturn.create', 'supplier_return', result!.id, return_no);
    return { ok: true as const, ...result! };
  } catch (err) {
    return { ok: false as const, error: err instanceof Error ? err.message : 'Return failed' };
  }
}