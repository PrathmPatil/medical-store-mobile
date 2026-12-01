import { dbAll, dbGet, dbRun, getDb } from '../db';
import { requireAuth } from '../auth/session';
import { Dict, getSetting, nextDocNo, today, writeStockLedger, withTransaction } from './helpers';

export function list() {
  requireAuth();
  return dbAll(
    getDb(),
    `SELECT sr.*, s.invoice_no FROM sale_returns sr
     JOIN sales s ON s.id = sr.sale_id ORDER BY sr.id DESC LIMIT 100`
  );
}

export function create(payload: {
  sale_id: number;
  reason?: string;
  items: Array<{ sale_item_id: number; qty: number }>;
}) {
  const user = requireAuth();
  const credit_note_no = nextDocNo('credit_prefix', 'sale_returns', 'credit_note_no');

  try {
    let result: { id: number; credit_note_no: string; total: number };
    withTransaction(() => {
      let total = 0;
      const prepared: Array<{
        sale_item_id: number;
        medicine_id: number;
        batch_id: number;
        qty: number;
        line_total: number;
      }> = [];

      for (const item of payload.items) {
        const si = dbGet<Dict>(getDb(), `SELECT * FROM sale_items WHERE id = ?`, [item.sale_item_id]);
        if (!si || Number(si.sale_id) !== payload.sale_id) throw new Error('Invalid sale item');
        const already = dbGet<{ returned: number }>(
          getDb(),
          `SELECT COALESCE(SUM(qty),0) as returned FROM sale_return_items sri
           JOIN sale_returns sr ON sr.id = sri.return_id
           WHERE sri.sale_item_id = ?`,
          [item.sale_item_id]
        );
        if ((already?.returned || 0) + item.qty > Number(si.qty)) {
          throw new Error('Return qty exceeds sold qty');
        }
        const unit = Number(si.line_total) / Number(si.qty);
        const line_total = unit * item.qty;
        total += line_total;
        prepared.push({
          sale_item_id: item.sale_item_id,
          medicine_id: Number(si.medicine_id),
          batch_id: Number(si.batch_id),
          qty: item.qty,
          line_total,
        });
      }

      const info = dbRun(
        getDb(),
        `INSERT INTO sale_returns (credit_note_no, sale_id, return_date, total, reason, created_by)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [credit_note_no, payload.sale_id, today(), total, payload.reason ?? null, user.id]
      );
      const returnId = info.lastInsertRowId;
      const quarantine = getSetting('return_quarantine', '0') === '1';

      for (const row of prepared) {
        dbRun(
          getDb(),
          `INSERT INTO sale_return_items (return_id, sale_item_id, medicine_id, batch_id, qty, line_total)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [returnId, row.sale_item_id, row.medicine_id, row.batch_id, row.qty, row.line_total]
        );
        if (quarantine) {
          dbRun(getDb(), `UPDATE batches SET qty = qty + ?, status = 'quarantined' WHERE id = ?`, [
            row.qty,
            row.batch_id,
          ]);
        } else {
          dbRun(getDb(), `UPDATE batches SET qty = qty + ? WHERE id = ?`, [row.qty, row.batch_id]);
        }
        const after = dbGet<{ qty: number; batch_no: string }>(
          getDb(),
          `SELECT qty, batch_no FROM batches WHERE id = ?`,
          [row.batch_id]
        );
        writeStockLedger({
          medicine_id: row.medicine_id,
          batch_id: row.batch_id,
          batch_no: after?.batch_no ?? null,
          movement_type: quarantine ? 'sale_return_quarantine' : 'sale_return',
          qty_delta: row.qty,
          qty_after: after?.qty ?? null,
          source_type: 'sale_return',
          source_id: returnId,
          reason: payload.reason || null,
          actor_id: user.id,
        });
      }

      result = { id: returnId, credit_note_no, total };
    });
    return { ok: true as const, ...result! };
  } catch (err) {
    return { ok: false as const, error: err instanceof Error ? err.message : 'Return failed' };
  }
}