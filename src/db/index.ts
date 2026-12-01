import * as SQLite from 'expo-sqlite';
import { Platform } from 'react-native';
import { ensureMasterKey, verifyPassword } from '../lib/crypto';
import { LOCAL_SCHEMA_SQL, SERVICE_SCHEMA_SQL } from './schema';

function withTimeout<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function ensureColumn(db: SQLite.SQLiteDatabase, table: string, column: string, definition: string) {
  const cols = db.getAllSync(`PRAGMA table_info(${table})`) as { name: string }[];
  if (cols.some((col) => col.name === column)) return;
  db.execSync(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

let localDb: SQLite.SQLiteDatabase | null = null;
let serviceDb: SQLite.SQLiteDatabase | null = null;
let initialized = false;

export function isDatabaseReady() {
  return initialized && !!localDb && !!serviceDb;
}

export function getLocalDb() {
  // Return a cast null when not ready so call sites like dbGet(getDb(), ...)
  // can evaluate; db* helpers no-op via isDatabaseReady().
  if (!localDb) return null as unknown as SQLite.SQLiteDatabase;
  return localDb;
}

export function getServiceDb() {
  if (!serviceDb) return null as unknown as SQLite.SQLiteDatabase;
  return serviceDb;
}

export function getDb() {
  return getLocalDb();
}

export function dbGet<T>(db: SQLite.SQLiteDatabase, sql: string, params: unknown[] = []) {
  if (!isDatabaseReady()) return null;
  try {
    return db.getFirstSync(sql, params as SQLite.SQLiteBindParams) as T | null;
  } catch {
    return null;
  }
}

export function dbAll<T>(db: SQLite.SQLiteDatabase, sql: string, params: unknown[] = []) {
  if (!isDatabaseReady()) return [];
  try {
    return db.getAllSync(sql, params as SQLite.SQLiteBindParams) as T[];
  } catch {
    return [];
  }
}

export function dbRun(db: SQLite.SQLiteDatabase, sql: string, params: unknown[] = []) {
  if (!isDatabaseReady()) return { changes: 0, lastInsertRowId: 0 };
  try {
    return db.runSync(sql, params as SQLite.SQLiteBindParams);
  } catch {
    return { changes: 0, lastInsertRowId: 0 };
  }
}

export function dbExec(db: SQLite.SQLiteDatabase, sql: string) {
  if (!isDatabaseReady()) return;
  try {
    db.execSync(sql);
  } catch {
    /* web preview / worker timeout */
  }
}

export function syncUsersToService() {
  const local = getLocalDb();
  const svc = getServiceDb();
  const users = dbAll<{
    id: number;
    username: string;
    full_name: string;
    role: string;
    supplier_id: number | null;
    active: number;
    supplier_phone: string | null;
  }>(
    local,
    `SELECT u.id, u.username, u.full_name, u.role, u.supplier_id, u.active,
            s.phone as supplier_phone
     FROM users u
     LEFT JOIN suppliers s ON s.id = u.supplier_id`
  );

  const shopWhatsApp =
    dbGet<{ value: string }>(local, `SELECT value FROM settings WHERE key = 'shop_whatsapp'`)
      ?.value ||
    dbGet<{ value: string }>(local, `SELECT value FROM settings WHERE key = 'shop_phone'`)?.value ||
    null;

  for (const u of users) {
    let phone: string | null = null;
    if (u.role === 'supplier') phone = u.supplier_phone || null;
    else if (u.role === 'admin' || u.role === 'shop') phone = shopWhatsApp;
    dbRun(
      svc,
      `INSERT INTO users (id, username, full_name, role, supplier_id, phone, active)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         username = excluded.username,
         full_name = excluded.full_name,
         role = excluded.role,
         supplier_id = excluded.supplier_id,
         phone = COALESCE(excluded.phone, users.phone),
         active = excluded.active`,
      [u.id, u.username, u.full_name, u.role, u.supplier_id, phone, u.active]
    );
  }
}

function seedDefaults() {
  const database = getLocalDb();

  // No demo logins on mobile — create an account in-app or sync from desktop with shop code.
  for (const [username, plain] of [
    ['admin', 'admin123'],
    ['shop', 'shop123'],
    ['delivery', 'delivery123'],
    ['owner', 'owner123'],
  ] as const) {
    const row = dbGet<{ id: number; password_hash: string }>(
      database,
      `SELECT id, password_hash FROM users WHERE username = ?`,
      [username]
    );
    if (row && verifyPassword(plain, row.password_hash)) {
      dbRun(database, `UPDATE users SET active = 0 WHERE id = ?`, [row.id]);
    }
  }

  const defaults: Record<string, string> = {
    shop_name: 'PharmaCounter',
    shop_address: '123 Health Street',
    shop_phone: '9876543210',
    shop_gstin: '',
    shop_whatsapp: '9876543210',
    tax_percent: '12',
    invoice_prefix: 'INV',
    credit_prefix: 'CN',
    purchase_prefix: 'PUR',
    po_prefix: 'PO',
    supplier_return_prefix: 'SR',
    currency: 'INR',
    expiry_alert_days: '30',
    return_quarantine: '0',
    ocr_api_base_url: 'https://api.openai.com/v1',
    ocr_api_key: '',
    ocr_model: 'gpt-4o-mini',
  };
  for (const [k, v] of Object.entries(defaults)) {
    dbRun(
      database,
      `INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING`,
      [k, v]
    );
  }

  const hasTenant = dbGet<{ id: number }>(database, `SELECT id FROM local_tenant WHERE id = 1`);
  if (!hasTenant) {
    dbRun(
      database,
      `INSERT INTO local_tenant (id, organization_name, api_base_url) VALUES (1, ?, ?)`,
      [defaults.shop_name, 'https://medical-store-api-i4zq.onrender.com']
    );
  }

  dbRun(
    database,
    `UPDATE local_tenant
     SET api_base_url = ?
     WHERE id = 1
       AND (
         api_base_url IS NULL OR trim(api_base_url) = ''
         OR api_base_url LIKE 'http://localhost%'
         OR api_base_url LIKE 'http://127.%'
       )`,
    ['https://medical-store-api-i4zq.onrender.com']
  );

  const flags = [
    'multi_branch',
    'mfa',
    'cloud_sync',
    'whatsapp_business_api',
    'payment_gateway',
    'prescriptions',
    'hospital_module',
    'api_webhooks',
  ];
  for (const key of flags) {
    dbRun(
      database,
      `INSERT INTO cloud_feature_flags (feature_key, enabled) VALUES (?, 0)
       ON CONFLICT(feature_key) DO NOTHING`,
      [key]
    );
  }

  const svc = getServiceDb();
  const hasShop = dbGet<{ id: number }>(
    svc,
    `SELECT id FROM parties WHERE org_type = 'shop' LIMIT 1`
  );
  if (!hasShop) {
    dbRun(svc, `INSERT INTO parties (org_type, name) VALUES ('shop', ?)`, [defaults.shop_name]);
  }
}

export async function initDatabase() {
  if (initialized) return;
  await ensureMasterKey();
  // Web SQLite can hang forever instead of rejecting. Cap each step so login can open.
  const stepMs = Platform.OS === 'web' ? 4000 : 20000;
  try {
    localDb = await withTimeout(
      SQLite.openDatabaseAsync('medical-store.local.db'),
      stepMs,
      'Open local database'
    );
    serviceDb = await withTimeout(
      SQLite.openDatabaseAsync('medical-store.service.db'),
      stepMs,
      'Open service database'
    );
    await withTimeout(localDb.execAsync('PRAGMA foreign_keys = ON;'), stepMs, 'Local pragma');
    await withTimeout(serviceDb.execAsync('PRAGMA foreign_keys = ON;'), stepMs, 'Service pragma');
    await withTimeout(localDb.execAsync(LOCAL_SCHEMA_SQL), stepMs, 'Local schema');
    await withTimeout(serviceDb.execAsync(SERVICE_SCHEMA_SQL), stepMs, 'Service schema');
    ensureColumn(localDb, 'batches', 'supplier_id', 'INTEGER');
    ensureColumn(localDb, 'customers', 'active', 'INTEGER NOT NULL DEFAULT 1');
    ensureColumn(localDb, 'local_tenant', 'shop_code', 'TEXT');
    initialized = true;
    if (Platform.OS === 'web') {
      // Sync queries block the web worker and keep the spinner on screen.
      return;
    }
    seedDefaults();
    syncUsersToService();
  } catch (err) {
    console.warn('Database init failed; login can still open:', err);
    initialized = !!(localDb && serviceDb);
  }
}
