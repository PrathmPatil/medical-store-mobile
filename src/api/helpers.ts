import { dbGet, dbRun, getDb, isDatabaseReady } from '../db';
import { getSession } from '../auth/session';

export type Dict = Record<string, unknown>;

export function today() {
  return new Date().toISOString().slice(0, 10);
}

export function withTransaction(task: () => void) {
  if (!isDatabaseReady()) {
    task();
    return;
  }
  try {
    getDb().withTransactionSync(task);
  } catch {
    task();
  }
}

export function isBatchSellable(batch: Dict) {
  const todayStr = today();
  const status = String(batch.status || 'ok');
  if (status === 'quarantined' || status === 'recalled') {
    return { ok: false as const, error: `Batch ${batch.batch_no} is ${status} and cannot be sold` };
  }
  if (String(batch.expiry_date) < todayStr) {
    return { ok: false as const, error: `Batch ${batch.batch_no} is expired (${batch.expiry_date})` };
  }
  return { ok: true as const };
}

export function getSetting(key: string, fallback = '') {
  const row = dbGet<{ value: string }>(getDb(), `SELECT value FROM settings WHERE key = ?`, [key]);
  return row?.value ?? fallback;
}

export function nextDocNo(prefixKey: string, table: string, col: string) {
  const prefix = getSetting(prefixKey, 'DOC');
  const datePart = today().replace(/-/g, '');
  const like = `${prefix}-${datePart}-%`;
  const row = dbGet<{ c: number }>(
    getDb(),
    `SELECT COUNT(*) as c FROM ${table} WHERE ${col} LIKE ?`,
    [like]
  );
  const seq = (row?.c || 0) + 1;
  return `${prefix}-${datePart}-${String(seq).padStart(4, '0')}`;
}

export function writeAudit(
  action: string,
  entity?: string,
  entityId?: number | null,
  detail?: string
) {
  try {
    const user = getSession();
    dbRun(
      getDb(),
      `INSERT INTO audit_events (actor_id, actor_username, action, entity, entity_id, detail)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [user?.id ?? null, user?.username ?? null, action, entity ?? null, entityId ?? null, detail ?? null]
    );
  } catch {
    /* non-fatal */
  }
}

export function writeStockLedger(input: {
  medicine_id: number;
  batch_id?: number | null;
  batch_no?: string | null;
  movement_type: string;
  qty_delta: number;
  qty_after?: number | null;
  source_type?: string | null;
  source_id?: number | null;
  reason?: string | null;
  actor_id?: number | null;
}) {
  dbRun(
    getDb(),
    `INSERT INTO stock_ledger
     (medicine_id, batch_id, batch_no, movement_type, qty_delta, qty_after, source_type, source_id, reason, actor_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.medicine_id,
      input.batch_id ?? null,
      input.batch_no ?? null,
      input.movement_type,
      input.qty_delta,
      input.qty_after ?? null,
      input.source_type ?? null,
      input.source_id ?? null,
      input.reason ?? null,
      input.actor_id ?? null,
    ]
  );
}

export function medicineStock(medicineId: number) {
  const row = dbGet<{ stock: number }>(
    getDb(),
    `SELECT COALESCE(SUM(qty),0) as stock FROM batches WHERE medicine_id = ?`,
    [medicineId]
  );
  return row?.stock || 0;
}
