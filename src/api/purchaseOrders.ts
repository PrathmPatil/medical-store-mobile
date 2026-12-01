import { dbAll, dbGet, dbRun, getDb } from '../db';
import { requirePurchaseAccess, requireShopStaff } from '../auth/session';
import { Dict, nextDocNo, today, writeAudit, writeStockLedger, withTransaction } from './helpers';

export function list() {
  requireShopStaff();
  return dbAll(
    getDb(),
    `SELECT po.*, s.name as supplier_name FROM purchase_orders po
     JOIN suppliers s ON s.id = po.supplier_id ORDER BY po.id DESC LIMIT 100`
  );
}

export function create(payload: {
  supplier_id: number;
  expected_date?: string;
  notes?: string;
  items: Array<{ medicine_id: number; qty_ordered: number; purchase_price: number; mrp: number }>;
}) {
  const user = requirePurchaseAccess();
  if (!payload.supplier_id || !payload.items?.length) {
    return { ok: false as const, error: 'Supplier and lines required' };
  }
  const po_no = nextDocNo('po_prefix', 'purchase_orders', 'po_no');
  const info = dbRun(
    getDb(),
    `INSERT INTO purchase_orders (po_no, supplier_id, status, expected_date, notes, created_by)
     VALUES (?, ?, 'ordered', ?, ?, ?)`,
    [po_no, payload.supplier_id, payload.expected_date || null, payload.notes || null, user.id]
  );
  const poId = info.lastInsertRowId;
  for (const item of payload.items) {
    dbRun(
      getDb(),
      `INSERT INTO purchase_order_lines (po_id, medicine_id, qty_ordered, purchase_price, mrp)
       VALUES (?, ?, ?, ?, ?)`,
      [poId, item.medicine_id, item.qty_ordered, item.purchase_price, item.mrp]
    );
  }
  writeAudit('po.create', 'purchase_order', poId, po_no);
  return { ok: true as const, id: poId, po_no };
}

export function get(id: number) {
  requirePurchaseAccess();
  const po = dbGet(
    getDb(),
    `SELECT po.*, s.name as supplier_name FROM purchase_orders po
     JOIN suppliers s ON s.id = po.supplier_id WHERE po.id = ?`,
    [id]
  );
  const lines = dbAll(
    getDb(),
    `SELECT l.*, m.name as medicine_name FROM purchase_order_lines l
     JOIN medicines m ON m.id = l.medicine_id WHERE l.po_id = ?`,
    [id]
  );
  return { po, lines };
}

export function receive(payload: {
  id: number;
  lines: Array<{ line_id: number; qty_receive: number; batch_no: string; expiry_date: string }>;
}) {
  const user = requirePurchaseAccess();
  try {
    let result: { purchaseId: number; invoice_no: string };
    withTransaction(() => {
      const po = dbGet<Dict>(getDb(), `SELECT * FROM purchase_orders WHERE id = ?`, [payload.id]);
      if (!po || ['cancelled', 'received'].includes(String(po.status))) {
        throw new Error('PO cannot be received');
      }
      const purchaseItems: Array<{
        medicine_id: number;
        batch_no: string;
        expiry_date: string;
        qty: number;
        purchase_price: number;
        mrp: number;
      }> = [];
      for (const recv of payload.lines) {
        if (recv.qty_receive <= 0) continue;
        const line = dbGet<Dict>(
          getDb(),
          `SELECT * FROM purchase_order_lines WHERE id = ? AND po_id = ?`,
          [recv.line_id, payload.id]
        );
        if (!line) throw new Error('PO line missing');
        const remaining = Number(line.qty_ordered) - Number(line.qty_received);
        if (recv.qty_receive > remaining) throw new Error('Receive qty exceeds ordered');
        dbRun(getDb(), `UPDATE purchase_order_lines SET qty_received = qty_received + ? WHERE id = ?`, [
          recv.qty_receive,
          recv.line_id,
        ]);
        purchaseItems.push({
          medicine_id: Number(line.medicine_id),
          batch_no: recv.batch_no,
          expiry_date: recv.expiry_date,
          qty: recv.qty_receive,
          purchase_price: Number(line.purchase_price),
          mrp: Number(line.mrp),
        });
      }
      if (!purchaseItems.length) throw new Error('Nothing to receive');

      const invoice_no = nextDocNo('purchase_prefix', 'purchases', 'invoice_no');
      let subtotal = 0;
      for (const item of purchaseItems) subtotal += item.qty * item.purchase_price;
      const pInfo = dbRun(
        getDb(),
        `INSERT INTO purchases (invoice_no, supplier_id, purchase_date, subtotal, tax_amount, total, paid, notes, created_by)
         VALUES (?, ?, ?, ?, 0, ?, 0, ?, ?)`,
        [
          invoice_no,
          po.supplier_id,
          today(),
          subtotal,
          subtotal,
          `Received from PO ${po.po_no}`,
          user.id,
        ]
      );
      const purchaseId = pInfo.lastInsertRowId;

      for (const item of purchaseItems) {
        const batch = dbGet<{ id: number }>(
          getDb(),
          `SELECT id FROM batches WHERE medicine_id = ? AND batch_no = ?`,
          [item.medicine_id, item.batch_no]
        );
        let batchId: number;
        if (batch) {
          dbRun(
            getDb(),
            `UPDATE batches SET qty = qty + ?, expiry_date = ?, mrp = ?, purchase_price = ?, supplier_id = ? WHERE id = ?`,
            [item.qty, item.expiry_date, item.mrp, item.purchase_price, po.supplier_id, batch.id]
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
              po.supplier_id,
            ]
          );
          batchId = b.lastInsertRowId;
        }
        dbRun(
          getDb(),
          `INSERT INTO purchase_items
           (purchase_id, medicine_id, batch_id, batch_no, expiry_date, qty, purchase_price, mrp, tax_percent, line_total)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
          [
            purchaseId,
            item.medicine_id,
            batchId,
            item.batch_no,
            item.expiry_date,
            item.qty,
            item.purchase_price,
            item.mrp,
            item.qty * item.purchase_price,
          ]
        );
        const after = dbGet<{ qty: number }>(getDb(), `SELECT qty FROM batches WHERE id = ?`, [batchId]);
        writeStockLedger({
          medicine_id: item.medicine_id,
          batch_id: batchId,
          batch_no: item.batch_no,
          movement_type: 'po_receipt',
          qty_delta: item.qty,
          qty_after: after?.qty ?? null,
          source_type: 'purchase_order',
          source_id: payload.id,
          actor_id: user.id,
        });
      }
      dbRun(getDb(), `UPDATE suppliers SET balance = balance + ? WHERE id = ?`, [subtotal, po.supplier_id]);

      const open = dbGet<{ c: number }>(
        getDb(),
        `SELECT COUNT(*) as c FROM purchase_order_lines
         WHERE po_id = ? AND qty_received < qty_ordered`,
        [payload.id]
      );
      dbRun(
        getDb(),
        `UPDATE purchase_orders SET status = ?, received_at = datetime('now','localtime') WHERE id = ?`,
        [(open?.c || 0) > 0 ? 'partial' : 'received', payload.id]
      );

      result = { purchaseId, invoice_no };
    });
    writeAudit('po.receive', 'purchase_order', payload.id);
    return { ok: true as const, ...result! };
  } catch (err) {
    return { ok: false as const, error: err instanceof Error ? err.message : 'Receive failed' };
  }
}