import { dbAll, dbGet, dbRun, getDb } from '../db';
import { requireAdmin, requireAuth } from '../auth/session';
import {
  encryptSecret,
  isEncryptedSecret,
  maskSecret,
  prepareSecretForStorage,
} from '../lib/crypto';

const SECRET_SETTING_KEYS = new Set(['ocr_api_key']);

function migratePlaintextSecrets() {
  for (const key of SECRET_SETTING_KEYS) {
    const row = dbGet<{ value: string }>(getDb(), `SELECT value FROM settings WHERE key = ?`, [key]);
    if (row?.value && !isEncryptedSecret(row.value)) {
      dbRun(
        getDb(),
        `INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        [key, encryptSecret(row.value)]
      );
    }
  }
}

export function getAll() {
  requireAuth();
  migratePlaintextSecrets();
  const rows = dbAll<{ key: string; value: string }>(getDb(), `SELECT key, value FROM settings`);
  return Object.fromEntries(
    rows.map((r) => [r.key, SECRET_SETTING_KEYS.has(r.key) ? maskSecret(r.value) : r.value])
  );
}

export function update(payload: Record<string, string>) {
  requireAdmin();
  getDb().withTransactionSync(() => {
    for (const [k, v] of Object.entries(payload)) {
      if (SECRET_SETTING_KEYS.has(k)) {
        const existing = dbGet<{ value: string }>(
          getDb(),
          `SELECT value FROM settings WHERE key = ?`,
          [k]
        );
        const next = prepareSecretForStorage(String(v), existing?.value || '');
        if (next === null) continue;
        dbRun(
          getDb(),
          `INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
          [k, next]
        );
      } else {
        dbRun(
          getDb(),
          `INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
          [k, String(v)]
        );
      }
    }
  });
  return { ok: true as const };
}
