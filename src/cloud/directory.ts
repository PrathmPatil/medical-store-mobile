import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { dbAll, dbGet, dbRun, getLocalDb, isDatabaseReady } from '../db';

function fingerprint(parts: unknown[]) {
  const bytes = new TextEncoder().encode(JSON.stringify(parts));
  return bytesToHex(sha256(bytes)).slice(0, 16);
}

function enqueueTyped(type: string, payload: Record<string, unknown>, operationId: string) {
  if (!isDatabaseReady()) return;
  try {
    dbRun(
      getLocalDb(),
      `INSERT INTO sync_outbox (operation_id, operation_type, payload, status)
       VALUES (?, ?, ?, 'pending')
       ON CONFLICT(operation_id) DO NOTHING`,
      [operationId, type, JSON.stringify({ ...payload, operationId })]
    );
  } catch {
    /* outbox optional */
  }
}

export function enqueueUserRecord(row: {
  username: string;
  password_hash: string;
  full_name: string;
  role: string;
  active: number;
  must_change_password: number;
  supplier_id?: number | null;
}) {
  if (!row.username || row.role === 'platform_owner') return;
  let supplierName: string | null = null;
  if (row.supplier_id) {
    const s = dbGet<{ name: string }>(getLocalDb(), `SELECT name FROM suppliers WHERE id = ?`, [
      row.supplier_id,
    ]);
    supplierName = s?.name || null;
  }
  const payload = {
    username: row.username.trim().toLowerCase(),
    password_hash: row.password_hash,
    full_name: row.full_name || row.username,
    role: row.role,
    active: row.active ? 1 : 0,
    must_change_password: row.must_change_password ? 1 : 0,
    supplier_name: supplierName,
  };
  const opId = `user_${payload.username}_${fingerprint([
    payload.password_hash,
    payload.full_name,
    payload.role,
    payload.active,
    payload.must_change_password,
    payload.supplier_name,
  ])}`;
  enqueueTyped('user.upsert', payload, opId);
}

export function enqueueStaffDirectory() {
  if (!isDatabaseReady()) return 0;
  const rows = dbAll<{
    username: string;
    password_hash: string;
    full_name: string;
    role: string;
    active: number;
    must_change_password: number;
    supplier_id: number | null;
  }>(
    getLocalDb(),
    `SELECT username, password_hash, full_name, role, active, must_change_password, supplier_id
     FROM users WHERE role != 'platform_owner' ORDER BY id`
  );
  for (const row of rows) enqueueUserRecord(row);
  return rows.length;
}

export function enqueueMasterDataDirectory() {
  if (!isDatabaseReady()) return 0;
  let count = 0;
  const suppliers = dbAll<Record<string, unknown>>(
    getLocalDb(),
    `SELECT name, phone, email, gstin, address FROM suppliers ORDER BY id`
  );
  for (const s of suppliers) {
    const name = String(s.name || '').trim();
    if (!name) continue;
    const payload = {
      name,
      phone: s.phone || '',
      email: s.email || '',
      gstin: s.gstin || '',
      address: s.address || '',
    };
    enqueueTyped(
      'supplier.upsert',
      payload,
      `supplier_${fingerprint([payload.name.toLowerCase(), payload.phone, payload.gstin])}`
    );
    count++;
  }

  const medicines = dbAll<Record<string, unknown>>(
    getLocalDb(),
    `SELECT name, generic_name, manufacturer, category, hsn, barcode, unit, reorder_level, active
     FROM medicines ORDER BY id`
  );
  for (const m of medicines) {
    const name = String(m.name || '').trim();
    if (!name) continue;
    const payload = {
      name,
      generic_name: m.generic_name || '',
      manufacturer: m.manufacturer || '',
      category: m.category || '',
      hsn: m.hsn || '',
      barcode: m.barcode || '',
      unit: m.unit || 'strip',
      reorder_level: Number(m.reorder_level) || 0,
      active: m.active === 0 ? 0 : 1,
    };
    enqueueTyped(
      'medicine.upsert',
      payload,
      `medicine_${fingerprint([
        payload.name.toLowerCase(),
        payload.generic_name,
        payload.manufacturer,
        payload.category,
        payload.hsn,
        payload.barcode,
        payload.unit,
        payload.reorder_level,
        payload.active,
      ])}`
    );
    count++;
  }

  const customers = dbAll<Record<string, unknown>>(
    getLocalDb(),
    `SELECT name, phone, email, address FROM customers ORDER BY id`
  );
  for (const c of customers) {
    const name = String(c.name || '').trim();
    if (!name) continue;
    const payload = {
      name,
      phone: c.phone || '',
      email: c.email || '',
      address: c.address || '',
    };
    enqueueTyped(
      'customer.upsert',
      payload,
      `customer_${fingerprint([payload.name.toLowerCase(), payload.phone])}`
    );
    count++;
  }

  const batches = dbAll<Record<string, unknown>>(
    getLocalDb(),
    `SELECT b.batch_no, b.expiry_date, b.mrp, b.purchase_price, b.qty, b.supplier_id, m.name AS medicine_name
     FROM batches b JOIN medicines m ON m.id = b.medicine_id ORDER BY b.id`
  );
  for (const b of batches) {
    const batchNo = String(b.batch_no || '').trim();
    const medicineName = String(b.medicine_name || '').trim();
    if (!batchNo || !medicineName) continue;
    let supplierName: string | null = null;
    if (b.supplier_id) {
      const s = dbGet<{ name: string }>(getLocalDb(), `SELECT name FROM suppliers WHERE id = ?`, [
        b.supplier_id,
      ]);
      supplierName = s?.name || null;
    }
    const payload = {
      batch_no: batchNo,
      medicine_name: medicineName,
      expiry_date: b.expiry_date || null,
      mrp: Number(b.mrp) || 0,
      purchase_price: Number(b.purchase_price) || 0,
      qty: Number(b.qty) || 0,
      supplier_name: supplierName,
    };
    enqueueTyped(
      'batch.upsert',
      payload,
      `batch_${fingerprint([
        payload.medicine_name.toLowerCase(),
        payload.batch_no,
        payload.expiry_date,
        payload.mrp,
        payload.purchase_price,
        payload.qty,
        payload.supplier_name,
      ])}`
    );
    count++;
  }
  return count;
}

export function enqueueShopDirectoryForSync() {
  return { staff: enqueueStaffDirectory(), master: enqueueMasterDataDirectory() };
}
