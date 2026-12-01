import { dbAll, dbGet, dbRun, getDb } from '../db';
import { requireAuth, requirePurchaseAccess } from '../auth/session';
import { nextDocNo, today, writeStockLedger, withTransaction } from './helpers';

export function list() {
  requireAuth();
  return dbAll(
    getDb(),
    `SELECT p.*, s.name as supplier_name FROM purchases p
     JOIN suppliers s ON s.id = p.supplier_id
     ORDER BY p.id DESC LIMIT 200`
  );
}

export function get(id: number) {
  requireAuth();
  const purchase = dbGet(
    getDb(),
    `SELECT p.*, s.name as supplier_name FROM purchases p
     JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ?`,
    [id]
  );
  const items = dbAll(
    getDb(),
    `SELECT pi.*, m.name as medicine_name FROM purchase_items pi
     JOIN medicines m ON m.id = pi.medicine_id WHERE pi.purchase_id = ?`,
    [id]
  );
  return { purchase, items };
}

export function create(payload: {
  supplier_id: number;
  purchase_date: string;
  invoice_no?: string;
  tax_percent: number;
  paid: number;
  notes?: string;
  items: Array<{
    medicine_id: number;
    batch_no: string;
    expiry_date: string;
    qty: number;
    purchase_price: number;
    mrp: number;
  }>;
}) {
  const user = requirePurchaseAccess();
  const invoice_no =
    payload.invoice_no?.trim() || nextDocNo('purchase_prefix', 'purchases', 'invoice_no');

  let result: { id: number; invoice_no: string };
  withTransaction(() => {
    let subtotal = 0;
    for (const item of payload.items) {
      subtotal += item.qty * item.purchase_price;
    }
    const tax_amount = (subtotal * (payload.tax_percent || 0)) / 100;
    const total = subtotal + tax_amount;

    const info = dbRun(
      getDb(),
      `INSERT INTO purchases (invoice_no, supplier_id, purchase_date, subtotal, tax_amount, total, paid, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        invoice_no,
        payload.supplier_id,
        payload.purchase_date,
        subtotal,
        tax_amount,
        total,
        payload.paid,
        payload.notes ?? null,
        user.id,
      ]
    );
    const purchaseId = info.lastInsertRowId;

    for (const item of payload.items) {
      const batch = dbGet<{ id: number; qty: number }>(
        getDb(),
        `SELECT id, qty FROM batches WHERE medicine_id = ? AND batch_no = ?`,
        [item.medicine_id, item.batch_no]
      );
      let batchId: number;
      if (batch) {
        dbRun(
          getDb(),
          `UPDATE batches SET qty = qty + ?, expiry_date = ?, mrp = ?, purchase_price = ?, supplier_id = ? WHERE id = ?`,
          [item.qty, item.expiry_date, item.mrp, item.purchase_price, payload.supplier_id, batch.id]
        );
        batchId = batch.id;
      } else {
        const b = dbRun(
          getDb(),
          `INSERT INTO batches (medicine_id, batch_no, expiry_date, mrp, purchase_price, qty, supplier_id)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            item.medicine_id,
            item.batch_no,
            item.expiry_date,
            item.mrp,
            item.purchase_price,
            item.qty,
            payload.supplier_id,
          ]
        );
        batchId = b.lastInsertRowId;
      }
      const line = item.qty * item.purchase_price;
      dbRun(
        getDb(),
        `INSERT INTO purchase_items
         (purchase_id, medicine_id, batch_id, batch_no, expiry_date, qty, purchase_price, mrp, tax_percent, line_total)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          purchaseId,
          item.medicine_id,
          batchId,
          item.batch_no,
          item.expiry_date,
          item.qty,
          item.purchase_price,
          item.mrp,
          payload.tax_percent,
          line,
        ]
      );
      const after = dbGet<{ qty: number }>(getDb(), `SELECT qty FROM batches WHERE id = ?`, [batchId]);
      writeStockLedger({
        medicine_id: item.medicine_id,
        batch_id: batchId,
        batch_no: item.batch_no,
        movement_type: 'purchase_receipt',
        qty_delta: item.qty,
        qty_after: after?.qty ?? null,
        source_type: 'purchase',
        source_id: purchaseId,
        actor_id: user.id,
      });
    }

    const due = total - payload.paid;
    if (due > 0) {
      dbRun(getDb(), `UPDATE suppliers SET balance = balance + ? WHERE id = ?`, [due, payload.supplier_id]);
    }
    result = { id: purchaseId, invoice_no };
  });

  return { ok: true as const, ...result! };
}