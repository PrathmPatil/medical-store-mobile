import { dbAll, dbGet, dbRun, getDb } from '../db';
import { requirePurchaseAccess } from '../auth/session';
import { Dict, writeAudit, writeStockLedger, withTransaction } from './helpers';

export function list() {
  requirePurchaseAccess();
  return dbAll(getDb(), `SELECT * FROM stock_counts ORDER BY id DESC LIMIT 50`);
}

export function create(payload: { notes?: string }) {
  const user = requirePurchaseAccess();
  const info = dbRun(getDb(), `INSERT INTO stock_counts (notes, created_by) VALUES (?, ?)`, [
    payload.notes || null,
    user.id,
  ]);
  return { ok: true as const, id: info.lastInsertRowId };
}

export function get(id: number) {
  requirePurchaseAccess();
  const count = dbGet(getDb(), `SELECT * FROM stock_counts WHERE id = ?`, [id]);
  const lines = dbAll(
    getDb(),
    `SELECT l.*, m.name as medicine_name FROM stock_count_lines l
     JOIN medicines m ON m.id = l.medicine_id WHERE l.count_id = ?`,
    [id]
  );
  return { count, lines };
}

export function addLine(payload: {
  count_id: number;
  batch_id: number;
  counted_qty: number;
  reason?: string;
}) {
  requirePurchaseAccess();
  const batch = dbGet<Dict>(getDb(), `SELECT * FROM batches WHERE id = ?`, [payload.batch_id]);
  if (!batch) return { ok: false as const, error: 'Batch not found' };
  const system = Number(batch.qty);
  const counted = Number(payload.counted_qty);
  dbRun(
    getDb(),
    `INSERT INTO stock_count_lines
     (count_id, batch_id, medicine_id, batch_no, system_qty, counted_qty, variance, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      payload.count_id,
      payload.batch_id,
      batch.medicine_id,
      batch.batch_no,
      system,
      counted,
      counted - system,
      payload.reason || null,
    ]
  );
  return { ok: true as const };
}

export function post(id: number) {
  const user = requirePurchaseAccess();
  try {
    withTransaction(() => {
      const count = dbGet<Dict>(getDb(), `SELECT * FROM stock_counts WHERE id = ?`, [id]);
      if (!count || count.status !== 'draft') throw new Error('Count not draft');
      const lines = dbAll<Dict>(getDb(), `SELECT * FROM stock_count_lines WHERE count_id = ?`, [id]);
      for (const line of lines) {
        if (Number(line.variance) === 0) continue;
        dbRun(getDb(), `UPDATE batches SET qty = ? WHERE id = ?`, [line.counted_qty, line.batch_id]);
        writeStockLedger({
          medicine_id: Number(line.medicine_id),
          batch_id: Number(line.batch_id),
          batch_no: String(line.batch_no),
          movement_type: 'stocktake',
          qty_delta: Number(line.variance),
          qty_after: Number(line.counted_qty),
          source_type: 'stock_count',
          source_id: id,
          reason: String(line.reason || 'Cycle count'),
          actor_id: user.id,
        });
      }
      dbRun(
        getDb(),
        `UPDATE stock_counts SET status='posted', posted_by=?, posted_at=datetime('now','localtime') WHERE id=?`,
        [user.id, id]
      );
    });
    writeAudit('stockCount.post', 'stock_count', id);
    return { ok: true as const };
  } catch (err) {
    return { ok: false as const, error: err instanceof Error ? err.message : 'Post failed' };
  }
}