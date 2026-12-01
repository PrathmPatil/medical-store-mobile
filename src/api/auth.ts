import { dbGet, dbRun, getDb, isDatabaseReady, syncUsersToService } from '../db';
import { enqueueUserRecord } from '../cloud/directory';
import { hashPassword, verifyPassword } from '../lib/crypto';
import { normalizeRole } from '../lib/roles';
import { requireAuth, setMemorySession, useAuthStore } from '../auth/session';

function setSessionFromUser(user: {
  id: number;
  username: string;
  role: string;
  full_name: string;
  supplier_id: number | null;
  must_change_password: boolean;
}) {
  const session = {
    id: user.id,
    username: user.username,
    role: normalizeRole(user.role),
    full_name: user.full_name,
    supplier_id: user.supplier_id,
    must_change_password: user.must_change_password,
  };
  setMemorySession(session);
  void useAuthStore.getState().setUser(session);
  return session;
}

export function login(username: string, password: string) {
  const normalized = username.trim();
  const user = isDatabaseReady()
    ? dbGet<{
        id: number;
        username: string;
        password_hash: string;
        full_name: string;
        role: string;
        supplier_id: number | null;
        must_change_password: number;
      }>(getDb(), `SELECT * FROM users WHERE lower(username) = lower(?) AND active = 1`, [
        normalized,
      ])
    : null;

  if (!user) {
    return {
      ok: false as const,
      code: 'USER_NOT_ON_DEVICE' as const,
      error:
        'This login is not on this phone yet. Create an account below, or enter your shop code to sync from desktop.',
    };
  }

  if (!user.password_hash || !verifyPassword(password, user.password_hash)) {
    return {
      ok: false as const,
      code: 'BAD_PASSWORD' as const,
      error: 'Wrong password.',
    };
  }

  return {
    ok: true as const,
    user: setSessionFromUser({
      id: user.id,
      username: user.username,
      role: user.role,
      full_name: user.full_name,
      supplier_id: user.supplier_id,
      must_change_password: Boolean(user.must_change_password),
    }),
  };
}

/** Mobile-only: create shop admin credentials without desktop. */
export function registerLocalAccount(payload: {
  username: string;
  password: string;
  full_name: string;
  shop_name?: string;
}) {
  if (!isDatabaseReady()) {
    return { ok: false as const, error: 'Database is not ready. Restart the app and try again.' };
  }
  const username = payload.username.trim().toLowerCase();
  const fullName = payload.full_name.trim() || username;
  const password = payload.password;
  if (username.length < 3) {
    return { ok: false as const, error: 'Username must be at least 3 characters' };
  }
  if (password.length < 8) {
    return { ok: false as const, error: 'Password must be at least 8 characters' };
  }
  if (username === 'owner') {
    return { ok: false as const, error: 'That username is reserved' };
  }
  const exists = dbGet(getDb(), `SELECT id FROM users WHERE lower(username) = lower(?)`, [username]);
  if (exists) {
    return { ok: false as const, error: 'Username already exists. Sign in instead.' };
  }

  try {
    const info = dbRun(
      getDb(),
      `INSERT INTO users (username, password_hash, full_name, role, must_change_password, active)
       VALUES (?, ?, ?, 'admin', 0, 1)`,
      [username, hashPassword(password), fullName]
    );
    const shopName = payload.shop_name?.trim();
    if (shopName) {
      dbRun(
        getDb(),
        `INSERT INTO settings (key, value) VALUES ('shop_name', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        [shopName]
      );
    }
    try {
      syncUsersToService();
    } catch {
      /* optional */
    }
    const row = dbGet<{
      username: string;
      password_hash: string;
      full_name: string;
      role: string;
      active: number;
      must_change_password: number;
      supplier_id: number | null;
    }>(
      getDb(),
      `SELECT username, password_hash, full_name, role, active, must_change_password, supplier_id
       FROM users WHERE id = ?`,
      [info.lastInsertRowId]
    );
    if (row) enqueueUserRecord(row);

    return {
      ok: true as const,
      user: setSessionFromUser({
        id: info.lastInsertRowId,
        username,
        role: 'admin',
        full_name: fullName,
        supplier_id: null,
        must_change_password: false,
      }),
    };
  } catch {
    return { ok: false as const, error: 'Could not create account' };
  }
}

export function changePassword(current: string, next: string) {
  const session = requireAuth();
  if (!next || next.length < 8) {
    return { ok: false as const, error: 'New password must be at least 8 characters' };
  }
  const user = dbGet<{ password_hash: string }>(getDb(), `SELECT password_hash FROM users WHERE id = ?`, [
    session.id,
  ]);
  if (!user || !verifyPassword(current, user.password_hash)) {
    return { ok: false as const, error: 'Current password is incorrect' };
  }
  dbRun(getDb(), `UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?`, [
    hashPassword(next),
    session.id,
  ]);
  try {
    const row = dbGet<{
      username: string;
      password_hash: string;
      full_name: string;
      role: string;
      active: number;
      must_change_password: number;
      supplier_id: number | null;
    }>(
      getDb(),
      `SELECT username, password_hash, full_name, role, active, must_change_password, supplier_id FROM users WHERE id = ?`,
      [session.id]
    );
    if (row) enqueueUserRecord(row);
  } catch {
    /* sync optional */
  }
  const nextSession = { ...session, must_change_password: false };
  setMemorySession(nextSession);
  void useAuthStore.getState().setUser(nextSession);
  return { ok: true as const };
}
