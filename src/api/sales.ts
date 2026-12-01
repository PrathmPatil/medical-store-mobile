import { v4 as uuidv4 } from 'uuid';
import { dbAll, dbGet, dbRun, getDb } from '../db';
import { requireAdmin, requireAuth, requireShopStaff } from '../auth/session';
import { enqueueSyncOperation, getRuntimeStatus, runOnlineSyncCycle } from '../cloud/sync';
import {
  Dict,
  isBatchSellable,
  nextDocNo,
  today,
  writeAudit,
  writeStockLedger,
  withTransaction,
} from './helpers';

export function searchStock(search: string) {
  requireAuth();
  const q = `%${search.trim()}%`;
  const todayStr = today();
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

export function create(payload: {
  customer_id?: number | null;
  discount: number;
  tax_percent: number;
  paid: number;
  payment_method: string;
  payments?: Array<{ method: string; amount: number }>;
  items: Array<{ batch_id: number; medicine_id: number; qty: number; mrp: number; discount?: number }>;
}) {
  const user = requireShopStaff();
  const invoice_no = nextDocNo('invoice_prefix', 'sales', 'invoice_no');
  const operationId = uuidv4();

  try {
    let result: {
      id: number;
      invoice_no: string;
      total: number;
      tax_amount: number;
      subtotal: number;
      operationId: string;
    };

    withTransaction(() => {
      let subtotal = 0;
      const lineRows: Array<{
        batch_id: number;
        medicine_id: number;
        batch_no: string;
        qty: number;
        mrp: number;
        discount: number;
        tax_percent: number;
        line_total: number;
      }> = [];

      for (const item of payload.items) {
        const batch = dbGet<Dict>(getDb(), `SELECT * FROM batches WHERE id = ?`, [item.batch_id]);
        if (!batch) throw new Error('Batch not found');
        const sellable = isBatchSellable(batch);
        if (!sellable.ok) throw new Error(sellable.error);
        if (Number(batch.qty) < item.qty) throw new Error(`Insufficient stock for batch ${batch.batch_no}`);
        const disc = item.discount ?? 0;
        const line = item.qty * item.mrp - disc;
        subtotal += line;
        lineRows.push({
          batch_id: item.batch_id,
          medicine_id: item.medicine_id,
          batch_no: String(batch.batch_no),
          qty: item.qty,
          mrp: item.mrp,
          discount: disc,
          tax_percent: payload.tax_percent,
          line_total: line,
        });
      }

      const taxable = Math.max(0, subtotal - (payload.discount || 0));
      const tax_amount = (taxable * (payload.tax_percent || 0)) / 100;
      const total = taxable + tax_amount;

      const payments =
        payload.payments && payload.payments.length
          ? payload.payments.filter((p) => Number(p.amount) > 0)
          : [{ method: payload.payment_method || 'cash', amount: Number(payload.paid) || 0 }];
      const paidSum = payments.reduce((s, p) => s + Number(p.amount || 0), 0);

      const info = dbRun(
        getDb(),
        `INSERT INTO sales (invoice_no, customer_id, sale_date, subtotal, discount, tax_amount, total, paid, payment_method, status, created_by, operation_id, sync_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', ?, ?, 'pending_sync')`,
        [
          invoice_no,
          payload.customer_id ?? null,
          today(),
          subtotal,
          payload.discount || 0,
          tax_amount,
          total,
          paidSum,
          payments.map((p) => p.method).join('+') || payload.payment_method,
          user.id,
          operationId,
        ]
      );
      const saleId = info.lastInsertRowId;

      for (const p of payments) {
        dbRun(getDb(), `INSERT INTO sale_payments (sale_id, method, amount) VALUES (?, ?, ?)`, [
          saleId,
          p.method || 'cash',
          Number(p.amount) || 0,
        ]);
      }

      for (const row of lineRows) {
        dbRun(
          getDb(),
          `INSERT INTO sale_items (sale_id, medicine_id, batch_id, batch_no, qty, mrp, discount, tax_percent, line_total)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            saleId,
            row.medicine_id,
            row.batch_id,
            row.batch_no,
            row.qty,
            row.mrp,
            row.discount,
            row.tax_percent,
            row.line_total,
          ]
        );
        dbRun(getDb(), `UPDATE batches SET qty = qty - ? WHERE id = ?`, [row.qty, row.batch_id]);
        const after = dbGet<{ qty: number }>(getDb(), `SELECT qty FROM batches WHERE id = ?`, [row.batch_id]);
        writeStockLedger({
          medicine_id: row.medicine_id,
          batch_id: row.batch_id,
          batch_no: row.batch_no,
          movement_type: 'sale',
          qty_delta: -row.qty,
          qty_after: after?.qty ?? null,
          source_type: 'sale',
          source_id: saleId,
          actor_id: user.id,
        });
      }

      result = { id: saleId, invoice_no, total, tax_amount, subtotal, operationId };
    });

    writeAudit('sale.create', 'sale', result!.id, invoice_no);
    const snap = dbGet<Dict>(
      getDb(),
      `SELECT s.*, c.name AS customer_name, c.phone AS customer_phone
       FROM sales s LEFT JOIN customers c ON c.id = s.customer_id WHERE s.id = ?`,
      [result!.id]
    );
    const snapItems = dbAll(
      getDb(),
      `SELECT si.batch_no, si.qty, si.mrp, si.discount, si.tax_percent, si.line_total,
              m.name AS medicine_name
       FROM sale_items si JOIN medicines m ON m.id = si.medicine_id WHERE si.sale_id = ?`,
      [result!.id]
    );
    enqueueSyncOperation(
      'sale.create',
      {
        operationId: result!.operationId,
        invoice_no: snap?.invoice_no,
        sale_date: snap?.sale_date,
        customer_name: snap?.customer_name || null,
        customer_phone: snap?.customer_phone || null,
        subtotal: snap?.subtotal,
        discount: snap?.discount,
        tax_amount: snap?.tax_amount,
        total: snap?.total,
        paid: snap?.paid,
        payment_method: snap?.payment_method,
        items: snapItems,
      },
      result!.operationId
    );
    if (getRuntimeStatus().cloudReachable) {
      void runOnlineSyncCycle('sale_flush');
    }
    return { ok: true as const, ...result! };
  } catch (err) {
    return { ok: false as const, error: err instanceof Error ? err.message : 'Sale failed' };
  }
}

export function list(query?: { from?: string; to?: string }) {
  requireAuth();
  if (query?.from && query?.to) {
    return dbAll(
      getDb(),
      `SELECT s.*, c.name as customer_name FROM sales s
       LEFT JOIN customers c ON c.id = s.customer_id
       WHERE s.sale_date BETWEEN ? AND ? ORDER BY s.id DESC`,
      [query.from, query.to]
    );
  }
  return dbAll(
    getDb(),
    `SELECT s.*, c.name as customer_name FROM sales s
     LEFT JOIN customers c ON c.id = s.customer_id
     ORDER BY s.id DESC LIMIT 200`
  );
}

export function get(id: number) {
  requireAuth();
  const sale = dbGet(
    getDb(),
    `SELECT s.*, c.name as customer_name, c.phone as customer_phone, c.address as customer_address
     FROM sales s LEFT JOIN customers c ON c.id = s.customer_id WHERE s.id = ?`,
    [id]
  );
  const items = dbAll(
    getDb(),
    `SELECT si.*, m.name as medicine_name FROM sale_items si
     JOIN medicines m ON m.id = si.medicine_id WHERE si.sale_id = ?`,
    [id]
  );
  const settingsRows = dbAll<{ key: string; value: string }>(getDb(), `SELECT key, value FROM settings`);
  const settings = Object.fromEntries(settingsRows.map((r) => [r.key, r.value]));
  return { sale, items, settings };
}

export function voidSale(payload: { id: number; reason: string }) {
  const user = requireAdmin();
  if (!payload.reason?.trim()) return { ok: false as const, error: 'Void reason required' };
  let invoiceNo = '';
  try {
    withTransaction(() => {
      const sale = dbGet<Dict>(getDb(), `SELECT * FROM sales WHERE id = ?`, [payload.id]);
      if (!sale) throw new Error('Sale not found');
      invoiceNo = String(sale.invoice_no || '');
      if (String(sale.status || 'posted') === 'voided') throw new Error('Already voided');
      const items = dbAll<Dict>(getDb(), `SELECT * FROM sale_items WHERE sale_id = ?`, [payload.id]);
      for (const item of items) {
        dbRun(getDb(), `UPDATE batches SET qty = qty + ? WHERE id = ?`, [item.qty, item.batch_id]);
        const after = dbGet<{ qty: number }>(getDb(), `SELECT qty FROM batches WHERE id = ?`, [item.batch_id]);
        writeStockLedger({
          medicine_id: Number(item.medicine_id),
          batch_id: Number(item.batch_id),
          batch_no: String(item.batch_no),
          movement_type: 'sale_void',
          qty_delta: Number(item.qty),
          qty_after: after?.qty ?? null,
          source_type: 'sale_void',
          source_id: payload.id,
          reason: payload.reason,
          actor_id: user.id,
        });
      }
      dbRun(
        getDb(),
        `UPDATE sales SET status='voided', void_reason=?, voided_at=datetime('now','localtime'), voided_by=?
         WHERE id=?`,
        [payload.reason.trim(), user.id, payload.id]
      );
    });
    writeAudit('sale.void', 'sale', payload.id, payload.reason);
    enqueueSyncOperation('sale.void', {
      invoice_no: invoiceNo,
      reason: payload.reason.trim(),
    });
    return { ok: true as const };
  } catch (err) {
    return { ok: false as const, error: err instanceof Error ? err.message : 'Void failed' };
  }
}

export const parkCart = {
  list() {
    const user = requireShopStaff();
    return dbAll(
      getDb(),
      `SELECT id, label, created_at, created_by FROM parked_carts
       WHERE created_by = ? OR ? = 'admin'
       ORDER BY id DESC LIMIT 50`,
      [user.id, user.role]
    );
  },

  save(payload: { label?: string; cart: unknown }) {
    const user = requireShopStaff();
    const info = dbRun(getDb(), `INSERT INTO parked_carts (label, payload, created_by) VALUES (?, ?, ?)`, [
      payload.label || `Park ${today()}`,
      JSON.stringify(payload.cart),
      user.id,
    ]);
    writeAudit('cart.park', 'parked_cart', info.lastInsertRowId);
    return { ok: true as const, id: info.lastInsertRowId };
  },

  get(id: number) {
    requireShopStaff();
    const row = dbGet<{ id: number; label: string; payload: string }>(
      getDb(),
      `SELECT * FROM parked_carts WHERE id = ?`,
      [id]
    );
    if (!row) return { ok: false as const, error: 'Not found' };
    return { ok: true as const, id: row.id, label: row.label, cart: JSON.parse(row.payload) };
  },

  delete(id: number) {
    requireShopStaff();
    dbRun(getDb(), `DELETE FROM parked_carts WHERE id = ?`, [id]);
    return { ok: true as const };
  },
};