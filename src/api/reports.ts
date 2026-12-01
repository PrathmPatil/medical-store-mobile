import { dbAll, dbGet, getDb } from '../db';
import { requireAuth } from '../auth/session';
import { today } from './helpers';

export function salesTrend(days = 14) {
  requireAuth();
  return dbAll(
    getDb(),
    `SELECT sale_date as date, SUM(total) as total, COUNT(*) as bills
     FROM sales
     WHERE sale_date >= date('now', ?) AND status != 'voided'
     GROUP BY sale_date ORDER BY sale_date`,
    [`-${days} days`]
  );
}

export function topMedicines(limit = 10) {
  requireAuth();
  return dbAll(
    getDb(),
    `SELECT m.name, SUM(si.qty) as qty, SUM(si.line_total) as amount
     FROM sale_items si JOIN medicines m ON m.id = si.medicine_id
     JOIN sales s ON s.id = si.sale_id
     WHERE s.sale_date >= date('now', '-30 days') AND COALESCE(s.status,'posted') != 'voided'
     GROUP BY m.id ORDER BY amount DESC LIMIT ?`,
    [limit]
  );
}

export function stockValuation() {
  requireAuth();
  return dbAll(
    getDb(),
    `SELECT m.name, m.category,
            COALESCE(SUM(b.qty),0) as stock,
            COALESCE(SUM(b.qty * b.purchase_price),0) as cost_value,
            COALESCE(SUM(b.qty * b.mrp),0) as mrp_value
     FROM medicines m LEFT JOIN batches b ON b.medicine_id = m.id
     WHERE m.active = 1
     GROUP BY m.id HAVING stock > 0
     ORDER BY m.name`
  );
}

export function purchaseSummary(query?: { from?: string; to?: string }) {
  requireAuth();
  const from = query?.from ?? '2000-01-01';
  const to = query?.to ?? today();
  return dbAll(
    getDb(),
    `SELECT p.purchase_date, p.invoice_no, s.name as supplier_name, p.total, p.paid
     FROM purchases p JOIN suppliers s ON s.id = p.supplier_id
     WHERE p.purchase_date BETWEEN ? AND ?
     ORDER BY p.purchase_date DESC`,
    [from, to]
  );
}

export function profitSummary(query?: { from?: string; to?: string }) {
  requireAuth();
  const from = query?.from ?? today().slice(0, 7) + '-01';
  const to = query?.to ?? today();
  const row = dbGet<{ revenue: number; cost: number }>(
    getDb(),
    `SELECT
       COALESCE(SUM(si.line_total),0) as revenue,
       COALESCE(SUM(si.qty * b.purchase_price),0) as cost
     FROM sale_items si
     JOIN sales s ON s.id = si.sale_id
     JOIN batches b ON b.id = si.batch_id
     WHERE s.sale_date BETWEEN ? AND ? AND COALESCE(s.status,'posted') != 'voided'`,
    [from, to]
  ) || { revenue: 0, cost: 0 };
  return {
    revenue: row.revenue,
    cost: row.cost,
    profit: row.revenue - row.cost,
    from,
    to,
    note: 'Gross margin from batch purchase price vs sale line totals; not accounting profit.',
  };
}

export function payablesAging() {
  requireAuth();
  return dbAll(
    getDb(),
    `SELECT id, name, phone, balance,
       CASE
         WHEN balance <= 0 THEN 'clear'
         ELSE 'due'
       END as aging_bucket
     FROM suppliers WHERE active = 1 AND balance != 0
     ORDER BY balance DESC`
  );
}

export function slowMoving(days = 60) {
  requireAuth();
  const d = Math.max(7, Number(days) || 60);
  return dbAll(
    getDb(),
    `SELECT m.id, m.name, COALESCE(SUM(b.qty),0) as stock,
            COALESCE(SUM(b.qty * b.purchase_price),0) as cost_value,
            (
              SELECT COALESCE(SUM(si.qty),0) FROM sale_items si
              JOIN sales s ON s.id = si.sale_id
              WHERE si.medicine_id = m.id
                AND s.sale_date >= date('now','localtime', ?)
                AND COALESCE(s.status,'posted') != 'voided'
            ) as sold_in_window
     FROM medicines m
     LEFT JOIN batches b ON b.medicine_id = m.id
     WHERE m.active = 1
     GROUP BY m.id
     HAVING stock > 0 AND sold_in_window = 0
     ORDER BY cost_value DESC
     LIMIT 100`,
    [`-${d} days`]
  );
}

export function reorderSuggestions() {
  requireAuth();
  return dbAll(
    getDb(),
    `SELECT m.id, m.name, m.reorder_level, m.unit,
            COALESCE(SUM(b.qty),0) as stock,
            m.reorder_level - COALESCE(SUM(b.qty),0) as suggest_qty
     FROM medicines m
     LEFT JOIN batches b ON b.medicine_id = m.id AND COALESCE(b.status,'ok') = 'ok'
     WHERE m.active = 1
     GROUP BY m.id
     HAVING stock <= m.reorder_level
     ORDER BY suggest_qty DESC`
  );
}