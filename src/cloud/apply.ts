import { dbAll, dbGet, dbRun, getLocalDb, syncUsersToService } from '../db';

type Outcome = 'applied' | 'pending' | 'skipped';
type Row = Record<string, unknown>;

function findBatch(batchNo: string, medicineName: string) {
  if (batchNo && medicineName) {
    const row = dbGet<{ batch_id: number; medicine_id: number; qty: number }>(
      getLocalDb(),
      `SELECT b.id AS batch_id, b.medicine_id, b.qty
       FROM batches b
       JOIN medicines m ON m.id = b.medicine_id
       WHERE b.batch_no = ? AND lower(trim(m.name)) = lower(trim(?))
       ORDER BY b.qty DESC
       LIMIT 1`,
      [batchNo, medicineName]
    );
    if (row) return row;
  }
  if (batchNo) {
    const rows = dbAll<{ batch_id: number; medicine_id: number; qty: number }>(
      getLocalDb(),
      `SELECT id AS batch_id, medicine_id, qty FROM batches WHERE batch_no = ?`,
      [batchNo]
    );
    if (rows.length === 1) return rows[0];
  }
  return undefined;
}

function applySaleCreate(payload: Row): Outcome {
  const invoice = String(payload.invoice_no || '');
  const operationId = String(payload.operationId || '');
  const items = Array.isArray(payload.items) ? (payload.items as Row[]) : [];
  if (!invoice || items.length === 0) return 'skipped';

  const existing = dbGet(
    getLocalDb(),
    `SELECT id FROM sales WHERE (? != '' AND operation_id = ?) OR invoice_no = ?`,
    [operationId, operationId, invoice]
  );
  if (existing) return 'skipped';

  const lines: Array<{ item: Row; batch: { batch_id: number; medicine_id: number; qty: number } }> = [];
  for (const item of items) {
    const batch = findBatch(String(item.batch_no || ''), String(item.medicine_name || ''));
    if (!batch) return 'pending';
    lines.push({ item, batch });
  }

  getLocalDb().withTransactionSync(() => {
    let customerId: number | null = null;
    const name = payload.customer_name ? String(payload.customer_name).trim() : '';
    if (name) {
      const customer = dbGet<{ id: number }>(
        getLocalDb(),
        `SELECT id FROM customers WHERE lower(name) = lower(?) LIMIT 1`,
        [name]
      );
      if (customer) customerId = customer.id;
      else {
        const info = dbRun(getLocalDb(), `INSERT INTO customers (name, phone) VALUES (?, ?)`, [
          name,
          payload.customer_phone ? String(payload.customer_phone) : null,
        ]);
        customerId = info.lastInsertRowId;
      }
    }

    const info = dbRun(
      getLocalDb(),
      `INSERT INTO sales
         (invoice_no, customer_id, sale_date, subtotal, discount, tax_amount, total, paid,
          payment_method, status, created_by, operation_id, sync_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', NULL, ?, 'synced')`,
      [
        invoice,
        customerId,
        String(payload.sale_date || new Date().toISOString().slice(0, 10)),
        Number(payload.subtotal) || 0,
        Number(payload.discount) || 0,
        Number(payload.tax_amount) || 0,
        Number(payload.total) || 0,
        Number(payload.paid) || 0,
        String(payload.payment_method || 'cash'),
        operationId || null,
      ]
    );
    const saleId = info.lastInsertRowId;
    const paid = Number(payload.paid) || 0;
    if (paid > 0) {
      dbRun(getLocalDb(), `INSERT INTO sale_payments (sale_id, method, amount) VALUES (?, ?, ?)`, [
        saleId,
        String(payload.payment_method || 'cash'),
        paid,
      ]);
    }

    for (const line of lines) {
      const qty = Number(line.item.qty) || 0;
      dbRun(
        getLocalDb(),
        `INSERT INTO sale_items
           (sale_id, medicine_id, batch_id, batch_no, qty, mrp, discount, tax_percent, line_total)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          saleId,
          line.batch.medicine_id,
          line.batch.batch_id,
          String(line.item.batch_no || ''),
          qty,
          Number(line.item.mrp) || 0,
          Number(line.item.discount) || 0,
          Number(line.item.tax_percent) || 0,
          Number(line.item.line_total) || 0,
        ]
      );
      dbRun(
        getLocalDb(),
        `UPDATE batches SET qty = CASE WHEN qty - ? < 0 THEN 0 ELSE qty - ? END WHERE id = ?`,
        [qty, qty, line.batch.batch_id]
      );
      const after = dbGet<{ qty: number }>(getLocalDb(), `SELECT qty FROM batches WHERE id = ?`, [
        line.batch.batch_id,
      ]);
      dbRun(
        getLocalDb(),
        `INSERT INTO stock_ledger
           (medicine_id, batch_id, batch_no, movement_type, qty_delta, qty_after, source_type, source_id, reason, actor_id)
         VALUES (?, ?, ?, 'sale', ?, ?, 'sale', ?, 'remote sync', NULL)`,
        [
          line.batch.medicine_id,
          line.batch.batch_id,
          String(line.item.batch_no || ''),
          -qty,
          after?.qty ?? null,
          saleId,
        ]
      );
    }
  });

  return 'applied';
}

function applySaleVoid(payload: Row): Outcome {
  const invoice = String(payload.invoice_no || '');
  if (!invoice) return 'skipped';
  const sale = dbGet<{ id: number; status?: string }>(
    getLocalDb(),
    `SELECT * FROM sales WHERE invoice_no = ?`,
    [invoice]
  );
  if (!sale) return 'pending';
  if (String(sale.status || 'posted') === 'voided') return 'skipped';

  const items = dbAll<{ medicine_id: number; batch_id: number; batch_no: string; qty: number }>(
    getLocalDb(),
    `SELECT * FROM sale_items WHERE sale_id = ?`,
    [sale.id]
  );

  getLocalDb().withTransactionSync(() => {
    for (const item of items) {
      dbRun(getLocalDb(), `UPDATE batches SET qty = qty + ? WHERE id = ?`, [item.qty, item.batch_id]);
      const after = dbGet<{ qty: number }>(getLocalDb(), `SELECT qty FROM batches WHERE id = ?`, [item.batch_id]);
      dbRun(
        getLocalDb(),
        `INSERT INTO stock_ledger
           (medicine_id, batch_id, batch_no, movement_type, qty_delta, qty_after, source_type, source_id, reason, actor_id)
         VALUES (?, ?, ?, 'sale_void', ?, ?, 'sale_void', ?, ?, NULL)`,
        [
          item.medicine_id,
          item.batch_id,
          item.batch_no,
          item.qty,
          after?.qty ?? null,
          sale.id,
          String(payload.reason || 'remote void'),
        ]
      );
    }
    dbRun(
      getLocalDb(),
      `UPDATE sales SET status = 'voided', void_reason = ?, voided_at = datetime('now','localtime') WHERE id = ?`,
      [String(payload.reason || 'remote void'), sale.id]
    );
  });
  return 'applied';
}

function applyUserUpsert(payload: Row): Outcome {
  const username = String(payload.username || '')
    .trim()
    .toLowerCase();
  const passwordHash = String(payload.password_hash || '');
  const role = String(payload.role || 'shop');
  if (!username || !passwordHash || role === 'platform_owner') return 'skipped';
  let supplierId: number | null = null;
  const supplierName = payload.supplier_name ? String(payload.supplier_name).trim() : '';
  if (supplierName) {
    const existing = dbGet<{ id: number }>(
      getLocalDb(),
      `SELECT id FROM suppliers WHERE lower(trim(name)) = lower(trim(?)) LIMIT 1`,
      [supplierName]
    );
    if (existing) supplierId = existing.id;
    else {
      const info = dbRun(getLocalDb(), `INSERT INTO suppliers (name) VALUES (?)`, [supplierName]);
      supplierId = info.lastInsertRowId;
    }
  }
  const row = dbGet<{ id: number }>(getLocalDb(), `SELECT id FROM users WHERE lower(username) = lower(?)`, [
    username,
  ]);
  const fullName = String(payload.full_name || username);
  const active = payload.active === 0 ? 0 : 1;
  const mustChange = payload.must_change_password ? 1 : 0;
  if (row) {
    dbRun(
      getLocalDb(),
      `UPDATE users SET password_hash = ?, full_name = ?, role = ?, active = ?,
       must_change_password = ?, supplier_id = ? WHERE id = ?`,
      [passwordHash, fullName, role, active, mustChange, supplierId, row.id]
    );
  } else {
    dbRun(
      getLocalDb(),
      `INSERT INTO users (username, password_hash, full_name, role, supplier_id, must_change_password, active)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [username, passwordHash, fullName, role, supplierId, mustChange, active]
    );
  }
  try {
    syncUsersToService();
  } catch {
    /* optional */
  }
  return 'applied';
}

function applySupplierUpsert(payload: Row): Outcome {
  const name = String(payload.name || '').trim();
  if (!name) return 'skipped';
  const existing = dbGet<{ id: number }>(
    getLocalDb(),
    `SELECT id FROM suppliers WHERE lower(trim(name)) = lower(trim(?)) LIMIT 1`,
    [name]
  );
  const phone = String(payload.phone || '');
  const email = String(payload.email || '');
  const gstin = String(payload.gstin || '');
  const address = String(payload.address || '');
  if (existing) {
    dbRun(
      getLocalDb(),
      `UPDATE suppliers SET phone = ?, email = ?, gstin = ?, address = ? WHERE id = ?`,
      [phone, email, gstin, address, existing.id]
    );
  } else {
    dbRun(getLocalDb(), `INSERT INTO suppliers (name, phone, email, gstin, address) VALUES (?, ?, ?, ?, ?)`, [
      name,
      phone,
      email,
      gstin,
      address,
    ]);
  }
  return 'applied';
}

function applyMedicineUpsert(payload: Row): Outcome {
  const name = String(payload.name || '').trim();
  if (!name) return 'skipped';
  const existing = dbGet<{ id: number }>(
    getLocalDb(),
    `SELECT id FROM medicines WHERE lower(trim(name)) = lower(trim(?)) LIMIT 1`,
    [name]
  );
  const fields = {
    generic_name: String(payload.generic_name || ''),
    manufacturer: String(payload.manufacturer || ''),
    category: String(payload.category || ''),
    hsn: String(payload.hsn || ''),
    barcode: String(payload.barcode || ''),
    unit: String(payload.unit || 'strip'),
    reorder_level: Number(payload.reorder_level) || 0,
    active: payload.active === 0 ? 0 : 1,
  };
  if (existing) {
    dbRun(
      getLocalDb(),
      `UPDATE medicines SET generic_name = ?, manufacturer = ?, category = ?, hsn = ?, barcode = ?,
       unit = ?, reorder_level = ?, active = ? WHERE id = ?`,
      [
        fields.generic_name,
        fields.manufacturer,
        fields.category,
        fields.hsn,
        fields.barcode,
        fields.unit,
        fields.reorder_level,
        fields.active,
        existing.id,
      ]
    );
  } else {
    dbRun(
      getLocalDb(),
      `INSERT INTO medicines
         (name, generic_name, manufacturer, category, hsn, barcode, unit, reorder_level, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        name,
        fields.generic_name,
        fields.manufacturer,
        fields.category,
        fields.hsn,
        fields.barcode,
        fields.unit,
        fields.reorder_level,
        fields.active,
      ]
    );
  }
  return 'applied';
}

function applyCustomerUpsert(payload: Row): Outcome {
  const name = String(payload.name || '').trim();
  if (!name) return 'skipped';
  const phone = payload.phone ? String(payload.phone) : null;
  const existing = phone
    ? dbGet<{ id: number }>(
        getLocalDb(),
        `SELECT id FROM customers WHERE lower(trim(name)) = lower(trim(?)) AND ifnull(phone,'') = ? LIMIT 1`,
        [name, phone]
      )
    : dbGet<{ id: number }>(
        getLocalDb(),
        `SELECT id FROM customers WHERE lower(trim(name)) = lower(trim(?)) LIMIT 1`,
        [name]
      );
  const email = String(payload.email || '');
  const address = String(payload.address || '');
  if (existing) {
    dbRun(getLocalDb(), `UPDATE customers SET phone = ?, email = ?, address = ? WHERE id = ?`, [
      phone,
      email,
      address,
      existing.id,
    ]);
  } else {
    dbRun(getLocalDb(), `INSERT INTO customers (name, phone, email, address) VALUES (?, ?, ?, ?)`, [
      name,
      phone,
      email,
      address,
    ]);
  }
  return 'applied';
}

function applyBatchUpsert(payload: Row): Outcome {
  const batchNo = String(payload.batch_no || '').trim();
  const medicineName = String(payload.medicine_name || '').trim();
  if (!batchNo || !medicineName) return 'skipped';
  let medicine = dbGet<{ id: number }>(
    getLocalDb(),
    `SELECT id FROM medicines WHERE lower(trim(name)) = lower(trim(?)) LIMIT 1`,
    [medicineName]
  );
  if (!medicine) {
    const info = dbRun(getLocalDb(), `INSERT INTO medicines (name, active) VALUES (?, 1)`, [medicineName]);
    medicine = { id: info.lastInsertRowId };
  }
  let supplierId: number | null = null;
  const supplierName = payload.supplier_name ? String(payload.supplier_name).trim() : '';
  if (supplierName) {
    const s = dbGet<{ id: number }>(
      getLocalDb(),
      `SELECT id FROM suppliers WHERE lower(trim(name)) = lower(trim(?)) LIMIT 1`,
      [supplierName]
    );
    if (s) supplierId = s.id;
    else {
      const info = dbRun(getLocalDb(), `INSERT INTO suppliers (name) VALUES (?)`, [supplierName]);
      supplierId = info.lastInsertRowId;
    }
  }
  const existing = dbGet<{ id: number }>(
    getLocalDb(),
    `SELECT id FROM batches WHERE medicine_id = ? AND lower(trim(batch_no)) = lower(trim(?)) LIMIT 1`,
    [medicine.id, batchNo]
  );
  const expiry = payload.expiry_date
    ? String(payload.expiry_date)
    : new Date().toISOString().slice(0, 10);
  const mrp = Number(payload.mrp) || 0;
  const rate = Number(payload.purchase_price ?? payload.purchase_rate) || 0;
  const qty = Number(payload.qty) || 0;
  if (existing) {
    dbRun(
      getLocalDb(),
      `UPDATE batches SET expiry_date = ?, mrp = ?, purchase_price = ?, qty = ?, supplier_id = ? WHERE id = ?`,
      [expiry, mrp, rate, qty, supplierId, existing.id]
    );
  } else {
    dbRun(
      getLocalDb(),
      `INSERT INTO batches (medicine_id, batch_no, expiry_date, mrp, purchase_price, qty, supplier_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [medicine.id, batchNo, expiry, mrp, rate, qty, supplierId]
    );
  }
  return 'applied';
}

function applyChange(changeType: string, payload: Row): Outcome {
  if (changeType === 'sale.create') return applySaleCreate(payload);
  if (changeType === 'sale.void') return applySaleVoid(payload);
  if (changeType === 'user.upsert') return applyUserUpsert(payload);
  if (changeType === 'supplier.upsert') return applySupplierUpsert(payload);
  if (changeType === 'medicine.upsert') return applyMedicineUpsert(payload);
  if (changeType === 'customer.upsert') return applyCustomerUpsert(payload);
  if (changeType === 'batch.upsert') return applyBatchUpsert(payload);
  return 'skipped';
}

export function applyPendingInbox() {
  const rows = dbAll<{ id: number; change_type: string; payload: string }>(
    getLocalDb(),
    `SELECT id, change_type, payload FROM sync_inbox WHERE applied = 0 ORDER BY cursor_id ASC`
  );
  for (const row of rows) {
    let payload: Row = {};
    try {
      payload = JSON.parse(row.payload) as Row;
    } catch {
      dbRun(getLocalDb(), `UPDATE sync_inbox SET applied = 1 WHERE id = ?`, [row.id]);
      continue;
    }
    try {
      const outcome = applyChange(row.change_type, payload);
      if (outcome !== 'pending') {
        dbRun(getLocalDb(), `UPDATE sync_inbox SET applied = 1 WHERE id = ?`, [row.id]);
      }
    } catch {
      const exists = dbGet(getLocalDb(), `SELECT id FROM sales WHERE invoice_no = ?`, [
        String(payload.invoice_no || ''),
      ]);
      if (exists) dbRun(getLocalDb(), `UPDATE sync_inbox SET applied = 1 WHERE id = ?`, [row.id]);
    }
  }
}
