import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';
import { AppRole, normalizeRole } from '../lib/roles';

export type SessionUser = {
  id: number;
  username: string;
  role: AppRole;
  full_name: string;
  supplier_id?: number | null;
  must_change_password?: boolean;
};

const SESSION_KEY = 'msm_session';

async function persistSession(raw: string | null) {
  if (Platform.OS === 'web') {
    try {
      if (raw) localStorage.setItem(SESSION_KEY, raw);
      else localStorage.removeItem(SESSION_KEY);
    } catch {
      /* ignore */
    }
    return;
  }
  if (raw) await SecureStore.setItemAsync(SESSION_KEY, raw);
  else await SecureStore.deleteItemAsync(SESSION_KEY);
}

async function readSession(): Promise<string | null> {
  if (Platform.OS === 'web') {
    try {
      return localStorage.getItem(SESSION_KEY);
    } catch {
      return null;
    }
  }
  return SecureStore.getItemAsync(SESSION_KEY);
}

type AuthState = {
  user: SessionUser | null;
  hydrated: boolean;
  setUser: (user: SessionUser | null) => Promise<void>;
  hydrate: () => Promise<void>;
};

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  hydrated: false,
  setUser: async (user) => {
    if (user) {
      const normalized = { ...user, role: normalizeRole(user.role) };
      memorySession = normalized;
      await persistSession(JSON.stringify(normalized));
      set({ user: normalized });
    } else {
      memorySession = null;
      await persistSession(null);
      set({ user: null });
    }
  },
  hydrate: async () => {
    try {
      const raw = await readSession();
      if (raw) {
        const parsed = JSON.parse(raw) as SessionUser;
        const normalized = { ...parsed, role: normalizeRole(parsed.role) };
        memorySession = normalized;
        set({ user: normalized, hydrated: true });
        return;
      }
    } catch {
      /* ignore */
    }
    memorySession = null;
    set({ user: null, hydrated: true });
  },
}));

let memorySession: SessionUser | null = null;

export function getSession() {
  return memorySession || useAuthStore.getState().user;
}

export function setMemorySession(user: SessionUser | null) {
  memorySession = user
    ? { ...user, role: normalizeRole(user.role) }
    : null;
}

export class AccessDeniedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AccessDeniedError';
  }
}

function deny(message: string): never {
  throw new AccessDeniedError(message);
}

export function requireAuthAllowPasswordChange() {
  const user = getSession();
  if (!user) deny('Sign in to open this screen.');
  return user;
}

export function requireAuth() {
  const user = requireAuthAllowPasswordChange();
  if (user.must_change_password) {
    deny('Change your password before continuing.');
  }
  return user;
}

export function requireAdmin() {
  const user = requireAuth();
  if (user.role !== 'admin') deny('Only an administrator can open this screen.');
  return user;
}

export function requireShopStaff() {
  const user = requireAuth();
  const ok = ['admin', 'shop', 'pharmacist', 'inventory', 'accountant'].includes(user.role);
  if (!ok) deny('This account cannot open shop screens.');
  return user;
}

export function requirePurchaseAccess() {
  const user = requireAuth();
  if (!['admin', 'inventory'].includes(user.role)) {
    deny('This account cannot change purchases.');
  }
  return user;
}

export function requireAccountant() {
  const user = requireAuth();
  if (!['admin', 'accountant'].includes(user.role)) {
    deny('Only an accountant or administrator can open this screen.');
  }
  return user;
}

export function requireDelivery() {
  const user = requireAuth();
  if (user.role !== 'delivery' && user.role !== 'admin') {
    deny('This account cannot open delivery screens.');
  }
  return user;
}
