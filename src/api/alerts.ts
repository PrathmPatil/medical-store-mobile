import { dbAll, dbGet, getDb } from '../db';
import { requireAuth } from '../auth/session';
import { getSetting } from './helpers';

type LowRow = {
  id: number;
  name: string;
  unit?: string;
  reorder_level: number;
  stock: number;
  suggest_qty: number;
  last_purchase_price?: number | null;
  last_mrp?: number | null;
  last_supplier_id?: number | null;
  last_supplier_name?: string | null;
  last_supplier_phone?: string | null;
  last_supplier_email?: string | null;
};

export function lowStock() {
  requireAuth();
  const rows = dbAll<LowRow>(
    getDb(),
    `SELECT m.id, m.name, m.unit, m.reorder_level,
            COALESCE(SUM(b.qty),0) as stock,
            CASE
              WHEN m.reorder_level - COALESCE(SUM(b.qty),0) > 0
              THEN m.reorder_level - COALESCE(SUM(b.qty),0)
              ELSE 1
            END as suggest_qty
     FROM medicines m
     LEFT JOIN batches b ON b.medicine_id = m.id
     WHERE m.active = 1
     GROUP BY m.id
     HAVING stock <= m.reorder_level
     ORDER BY stock ASC`
  );

  return rows.map((row) => {
    const fromBatch = dbGet<{
      supplier_id?: number | null;
      purchase_price?: number | null;
      mrp?: number | null;
    }>(
      getDb(),
      `SELECT supplier_id, purchase_price, mrp
       FROM batches
       WHERE medicine_id = ? AND supplier_id IS NOT NULL
       ORDER BY id DESC LIMIT 1`,
      [row.id]
    );
    const fromPurchase = dbGet<{
      supplier_id?: number | null;
      purchase_price?: number | null;
      mrp?: number | null;
    }>(
      getDb(),
      `SELECT p.supplier_id, pi.purchase_price, pi.mrp
       FROM purchase_items pi
       JOIN purchases p ON p.id = pi.purchase_id
       WHERE pi.medicine_id = ?
       ORDER BY p.id DESC LIMIT 1`,
      [row.id]
    );
    const supplierId = Number(fromBatch?.supplier_id || fromPurchase?.supplier_id || 0) || null;
    const supplier = supplierId
      ? dbGet<{ name?: string; phone?: string; email?: string }>(
          getDb(),
          `SELECT name, phone, email FROM suppliers WHERE id = ?`,
          [supplierId]
        )
      : null;

    return {
      ...row,
      last_purchase_price: Number(fromBatch?.purchase_price ?? fromPurchase?.purchase_price ?? 0) || 0,
      last_mrp: Number(fromBatch?.mrp ?? fromPurchase?.mrp ?? 0) || 0,
      last_supplier_id: supplierId,
      last_supplier_name: supplier?.name || null,
      last_supplier_phone: supplier?.phone || null,
      last_supplier_email: supplier?.email || null,
    };
  });
}

export function expiry() {
  requireAuth();
  const days = Number(getSetting('expiry_alert_days', '30'));
  return dbAll(
    getDb(),
    `SELECT b.id, b.batch_no, b.expiry_date, b.qty, b.mrp, b.purchase_price,
            COALESCE(b.status, 'ok') as batch_status,
            m.name as medicine_name, m.generic_name, m.manufacturer, m.unit, m.category,
            s.name as supplier_name,
            CASE WHEN b.expiry_date < date('now') THEN 'expired' ELSE 'expiring' END as alert_status
     FROM batches b
     JOIN medicines m ON m.id = b.medicine_id
     LEFT JOIN suppliers s ON s.id = b.supplier_id
     WHERE b.qty > 0 AND m.active = 1 AND b.expiry_date <= date('now', ?)
     ORDER BY b.expiry_date`,
    [`+${days} days`]
  );
}
