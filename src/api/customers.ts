import { dbAll, dbGet, dbRun, getDb } from '../db';
import { requireAuth, requireShopStaff } from '../auth/session';
import { Dict } from './helpers';

export function list(query?: { search?: string }) {
  requireAuth();
  const search = query?.search?.trim();
  const dueSql = `COALESCE((
         SELECT SUM(s.total - s.paid) FROM sales s
         WHERE s.customer_id = customers.id
           AND COALESCE(s.status, 'posted') != 'voided'
           AND (s.total - s.paid) > 0.009
       ), 0)`;
  if (search) {
    return dbAll(
      getDb(),
      `SELECT customers.*, ${dueSql} as due
       FROM customers
       WHERE active = 1 AND (name LIKE ? OR phone LIKE ?)
       ORDER BY name`,
      [`%${search}%`, `%${search}%`]
    );
  }
  return dbAll(
    getDb(),
    `SELECT customers.*, ${dueSql} as due FROM customers WHERE active = 1 ORDER BY name`
  );
}

export function profile(id: number) {
  requireAuth();
  const customer = dbGet(getDb(), `SELECT * FROM customers WHERE id = ? AND active = 1`, [id]);
  const sales = dbAll(
    getDb(),
    `SELECT id, invoice_no, sale_date, total, paid, status
     FROM sales WHERE customer_id = ? ORDER BY id DESC LIMIT 50`,
    [id]
  ) as Array<{ id: number; total: number; paid: number; status?: string }>;
  const ids = sales.map((sale) => sale.id);
  const lines = ids.length
    ? (dbAll(
        getDb(),
        `SELECT si.sale_id, si.qty, si.line_total, si.batch_no, m.name as medicine_name
         FROM sale_items si
         JOIN medicines m ON m.id = si.medicine_id
         WHERE si.sale_id IN (${ids.map(() => '?').join(',')})
         ORDER BY si.id`,
        ids
      ) as Array<{ sale_id: number; qty: number; line_total: number; batch_no?: string; medicine_name?: string }>)
    : [];
  const due = sales.reduce((sum, sale) => {
    if (sale.status === 'voided') return sum;
    return sum + Math.max(0, Number(sale.total) - Number(sale.paid));
  }, 0);
  return {
    customer,
    due,
    sales: sales.map((sale) => ({
      ...sale,
      items: lines.filter((line) => line.sale_id === sale.id),
    })),
  };
}

export function collectDue(payload: { customer_id: number; amount: number; method?: string }) {
  requireShopStaff();
  const amount = Number(payload.amount);
  if (!(amount > 0)) return { ok: false as const, error: 'Enter the amount received' };
  try {
    let applied = 0;
    getDb().withTransactionSync(() => {
      const open = dbAll<{ id: number; total: number; paid: number }>(
        getDb(),
        `SELECT id, total, paid FROM sales
         WHERE customer_id = ? AND COALESCE(status, 'posted') != 'voided' AND (total - paid) > 0.009
         ORDER BY id ASC`,
        [payload.customer_id]
      );
      let left = amount;
      for (const sale of open) {
        if (left <= 0.009) break;
        const owing = Number(sale.total) - Number(sale.paid);
        const pay = Math.min(owing, left);
        dbRun(getDb(), `UPDATE sales SET paid = paid + ? WHERE id = ?`, [pay, sale.id]);
        dbRun(getDb(), `INSERT INTO sale_payments (sale_id, method, amount) VALUES (?, ?, ?)`, [
          sale.id,
          payload.method || 'cash',
          pay,
        ]);
        left -= pay;
        applied += pay;
      }
      if (applied <= 0) throw new Error('This customer has no amount due');
      if (left > 0.009) throw new Error('Amount is more than the amount due');
    });
    return { ok: true as const, applied };
  } catch (err) {
    return { ok: false as const, error: err instanceof Error ? err.message : 'Payment failed' };
  }
}

export function create(payload: Dict) {
  requireAuth();
  const info = dbRun(getDb(), `INSERT INTO customers (name, phone, email, address) VALUES (?, ?, ?, ?)`, [
    payload.name,
    payload.phone ?? null,
    payload.email ?? null,
    payload.address ?? null,
  ]);
  return { ok: true as const, id: info.lastInsertRowId };
}

export function update(payload: Dict) {
  requireAuth();
  dbRun(getDb(), `UPDATE customers SET name=?, phone=?, email=?, address=? WHERE id=?`, [
    payload.name,
    payload.phone ?? null,
    payload.email ?? null,
    payload.address ?? null,
    payload.id,
  ]);
  return { ok: true as const };
}

export function deactivate(id: number) {
  requireAuth();
  dbRun(getDb(), `UPDATE customers SET active = 0 WHERE id = ?`, [id]);
  return { ok: true as const };
}

export function history(id: number) {
  requireAuth();
  return dbAll(getDb(), `SELECT * FROM sales WHERE customer_id = ? ORDER BY id DESC LIMIT 50`, [id]);
}