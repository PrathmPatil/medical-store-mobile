import NetInfo from '@react-native-community/netinfo';
import { v4 as uuidv4 } from 'uuid';
import { dbAll, dbGet, dbRun, getLocalDb, isDatabaseReady } from '../db';
import { applyPendingInbox } from './apply';
import { CENTRAL_API_URL, SYNC_API_TOKEN } from './central';
import { enqueueShopDirectoryForSync } from './directory';
import { create } from 'zustand';

export type SyncOperationType =
  | 'sale.create'
  | 'sale.void'
  | 'purchase.receive'
  | 'stock.adjust'
  | 'return.create'
  | 'delivery.event'
  | 'chat.send'
  | 'audit.backup'
  | 'user.upsert'
  | 'medicine.upsert'
  | 'customer.upsert'
  | 'supplier.upsert'
  | 'batch.upsert';

export type ConnectivityMode = 'offline' | 'online' | 'syncing' | 'local_only';

export type RuntimeStatus = {
  mode: ConnectivityMode;
  networkOnline: boolean;
  cloudReachable: boolean;
  messagingActive: boolean;
  offlineOpsAllowed: true;
  syncEnabled: boolean;
  apiBaseUrl?: string;
  pendingOutbox: number;
  pendingChat: number;
  pendingAudit: number;
  deviceId?: string;
  lastSyncAt?: string | null;
  lastError?: string | null;
  organizationName?: string;
};

type TenantRow = {
  organization_name: string;
  sync_enabled: number;
  api_base_url?: string;
  device_id?: string;
  cloud_organization_id?: string;
  shop_code?: string;
  last_pull_cursor: number;
  last_audit_sync_id?: number;
  last_sync_at?: string | null;
  messaging_active?: number;
  last_sync_error?: string | null;
};

const SCAFFOLD_ORG = '00000000-0000-4000-8000-000000000001';

let monitorTimer: ReturnType<typeof setInterval> | null = null;
let syncInFlight = false;
let lastCloudReachable = false;
let lastError: string | null = null;
let networkOnline = true;

type RuntimeStore = { status: RuntimeStatus; setStatus: (s: RuntimeStatus) => void };
export const useRuntimeStore = create<RuntimeStore>((set) => ({
  status: {
    mode: 'local_only',
    networkOnline: true,
    cloudReachable: false,
    messagingActive: false,
    offlineOpsAllowed: true,
    syncEnabled: false,
    pendingOutbox: 0,
    pendingChat: 0,
    pendingAudit: 0,
  },
  setStatus: (status) => set({ status }),
}));

export function getLocalTenant() {
  if (!isDatabaseReady()) return undefined;
  return dbGet<TenantRow>(getLocalDb(), `SELECT * FROM local_tenant WHERE id = 1`) || undefined;
}

export function ensureDeviceId() {
  const row = getLocalTenant();
  if (row?.device_id) return row.device_id;
  const id = `dev_${uuidv4()}`;
  dbRun(
    getLocalDb(),
    `UPDATE local_tenant SET device_id = ?, updated_at = datetime('now','localtime') WHERE id = 1`,
    [id]
  );
  return id;
}

function cloudHeaders(tenant: TenantRow, correlation: string) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-correlation-id': correlation,
    'x-organization-id': tenant.cloud_organization_id || SCAFFOLD_ORG,
    'x-device-id': tenant.device_id || ensureDeviceId(),
  };
  if (SYNC_API_TOKEN) headers.authorization = `Bearer ${SYNC_API_TOKEN}`;
  return headers;
}

export function enqueueSyncOperation(
  type: SyncOperationType,
  payload: Record<string, unknown>,
  preferredOperationId?: string
) {
  const operationId =
    preferredOperationId ||
    (typeof payload.operationId === 'string' ? payload.operationId : uuidv4());
  dbRun(
    getLocalDb(),
    `INSERT INTO sync_outbox (operation_id, operation_type, payload, status)
     VALUES (?, ?, ?, 'pending')
     ON CONFLICT(operation_id) DO NOTHING`,
    [operationId, type, JSON.stringify(payload)]
  );
  return operationId;
}

export function listPendingOutbox(limit = 100) {
  return dbAll<{
    id: number;
    operation_id: string;
    operation_type: string;
    payload: string;
    status: string;
    attempts: number;
  }>(
    getLocalDb(),
    `SELECT * FROM sync_outbox WHERE status IN ('pending','rejected') ORDER BY id ASC LIMIT ?`,
    [limit]
  );
}

function countPending(type?: string) {
  if (!isDatabaseReady()) return 0;
  if (type) {
    return (
      dbGet<{ c: number }>(
        getLocalDb(),
        `SELECT COUNT(*) as c FROM sync_outbox WHERE status IN ('pending','rejected') AND operation_type = ?`,
        [type]
      )?.c || 0
    );
  }
  return (
    dbGet<{ c: number }>(
      getLocalDb(),
      `SELECT COUNT(*) as c FROM sync_outbox WHERE status IN ('pending','rejected')`
    )?.c || 0
  );
}

function countUnsyncedAudit() {
  if (!isDatabaseReady()) return 0;
  const lastId = getLocalTenant()?.last_audit_sync_id || 0;
  return (
    dbGet<{ c: number }>(getLocalDb(), `SELECT COUNT(*) as c FROM audit_events WHERE id > ?`, [
      lastId,
    ])?.c || 0
  );
}

export function enqueueAuditBackupBatch(limit = 200) {
  const lastId = getLocalTenant()?.last_audit_sync_id || 0;
  const events = dbAll<Record<string, unknown>>(
    getLocalDb(),
    `SELECT id, actor_id, actor_username, action, entity, entity_id, detail, occurred_at
     FROM audit_events WHERE id > ? ORDER BY id ASC LIMIT ?`,
    [lastId, limit]
  );
  if (!events.length) return null;
  const maxId = Number(events[events.length - 1].id);
  const operationId = `audit_backup_${lastId}_${maxId}`;
  enqueueSyncOperation(
    'audit.backup',
    { fromId: lastId, toId: maxId, events, operationId },
    operationId
  );
  return { operationId, count: events.length, toId: maxId };
}

export async function probeCloudReachable() {
  const tenant = getLocalTenant();
  if (!tenant?.sync_enabled || !tenant.api_base_url) return false;
  if (!networkOnline) return false;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    const res = await fetch(`${tenant.api_base_url.replace(/\/$/, '')}/health`, {
      signal: ctrl.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function pushOutboxToCloud() {
  const tenant = getLocalTenant();
  if (!tenant?.sync_enabled || !tenant.api_base_url) {
    return { ok: false as const, error: 'Cloud sync is not enabled' };
  }
  const deviceId = ensureDeviceId();
  const pending = listPendingOutbox();
  if (!pending.length) return { ok: true as const, pushed: 0, results: [] as Array<{ operationId: string; status: string }> };

  const res = await fetch(`${tenant.api_base_url.replace(/\/$/, '')}/api/v1/sync/push`, {
    method: 'POST',
    headers: cloudHeaders(tenant, `mobile_push_${Date.now()}`),
    body: JSON.stringify({
      deviceId,
      operations: pending.map((p) => ({
        operationId: p.operation_id,
        type: p.operation_type,
        occurredAt: new Date().toISOString(),
        payload: JSON.parse(p.payload),
      })),
    }),
  });
  const json = (await res.json()) as {
    results?: Array<{ operationId: string; status: string; reason?: string }>;
    error?: string;
  };
  if (!res.ok) {
    lastError = json.error || `HTTP ${res.status}`;
    return { ok: false as const, error: lastError };
  }

  let maxAuditId = tenant.last_audit_sync_id || 0;
  for (const r of json.results || []) {
    const status =
      r.status === 'accepted'
        ? 'accepted'
        : r.status === 'rejected'
          ? 'rejected'
          : r.status === 'conflict'
            ? 'conflict'
            : 'review_required';
    dbRun(
      getLocalDb(),
      `UPDATE sync_outbox SET status = ?, last_error = ?, server_response = ?, attempts = attempts + 1,
       updated_at = datetime('now','localtime') WHERE operation_id = ?`,
      [status, r.reason || null, JSON.stringify(r), r.operationId]
    );
    if (status === 'accepted') {
      dbRun(getLocalDb(), `UPDATE sales SET sync_status = 'synced' WHERE operation_id = ?`, [r.operationId]);
    }
    if (status === 'accepted' || status === 'review_required') {
      const row = pending.find((p) => p.operation_id === r.operationId);
      if (row?.operation_type === 'audit.backup') {
        try {
          const payload = JSON.parse(row.payload) as { toId?: number };
          if (payload.toId && payload.toId > maxAuditId) maxAuditId = payload.toId;
        } catch {
          /* ignore */
        }
      }
    }
  }
  dbRun(
    getLocalDb(),
    `UPDATE local_tenant SET last_audit_sync_id = ?, last_sync_at = datetime('now','localtime'),
     last_sync_error = NULL, updated_at = datetime('now','localtime') WHERE id = 1`,
    [maxAuditId]
  );
  lastError = null;
  return { ok: true as const, pushed: pending.length, results: json.results || [] };
}

export async function pullFromCloud() {
  const tenant = getLocalTenant();
  if (!tenant?.sync_enabled || !tenant.api_base_url) {
    return { ok: false as const, error: 'Cloud sync is not enabled' };
  }
  const headers = cloudHeaders(tenant, `mobile_pull_${Date.now()}`);
  let cursor = tenant.last_pull_cursor || 0;
  let pulled = 0;
  for (let page = 0; page < 20; page++) {
    const url = `${tenant.api_base_url.replace(/\/$/, '')}/api/v1/sync/pull?cursor=${cursor}`;
    const res = await fetch(url, { headers });
    const json = (await res.json()) as {
      nextCursor?: number;
      hasMore?: boolean;
      changes?: Array<{ cursorId: number; changeType: string; payload: unknown }>;
      error?: string;
    };
    if (!res.ok) {
      lastError = json.error || `HTTP ${res.status}`;
      return { ok: false as const, error: lastError };
    }
    for (const c of json.changes || []) {
      dbRun(
        getLocalDb(),
        `INSERT INTO sync_inbox (cursor_id, change_type, payload, applied)
         VALUES (?, ?, ?, 0) ON CONFLICT(cursor_id) DO NOTHING`,
        [c.cursorId, c.changeType, JSON.stringify(c.payload ?? {})]
      );
    }
    pulled += (json.changes || []).length;
    if (typeof json.nextCursor === 'number') {
      cursor = json.nextCursor;
      dbRun(
        getLocalDb(),
        `UPDATE local_tenant SET last_pull_cursor = ?, updated_at = datetime('now','localtime') WHERE id = 1`,
        [cursor]
      );
    }
    if (!json.hasMore) break;
  }
  applyPendingInbox();
  return { ok: true as const, pulled, nextCursor: cursor };
}

export async function startMessagingCommunication() {
  const tenant = getLocalTenant();
  if (!tenant?.sync_enabled || !tenant.api_base_url) {
    return { ok: false as const, error: 'Sync not enabled' };
  }
  const pendingChat = listPendingOutbox(100).filter((p) => p.operation_type === 'chat.send');
  for (const msg of pendingChat) {
    try {
      const payload = JSON.parse(msg.payload) as { body?: string; phone?: string; channel?: string };
      if (payload.phone && payload.body) {
        await fetch(`${tenant.api_base_url.replace(/\/$/, '')}/api/v1/notifications/send`, {
          method: 'POST',
          headers: cloudHeaders(tenant, `msg_${msg.operation_id}`),
          body: JSON.stringify({
            channel: payload.channel || 'whatsapp',
            to: payload.phone,
            body: payload.body,
          }),
        });
      }
    } catch {
      /* stub ok */
    }
  }
  dbRun(
    getLocalDb(),
    `UPDATE local_tenant SET messaging_active = 1, last_online_at = datetime('now','localtime'),
     updated_at = datetime('now','localtime') WHERE id = 1`
  );
  return { ok: true as const, queuedMessages: pendingChat.length };
}

export function setMessagingInactive() {
  try {
    dbRun(
      getLocalDb(),
      `UPDATE local_tenant SET messaging_active = 0, updated_at = datetime('now','localtime') WHERE id = 1`
    );
  } catch {
    /* ignore */
  }
}

export async function runOnlineSyncCycle(reason = 'reconnect') {
  if (syncInFlight) return { ok: false as const, error: 'Sync already running' };
  const tenant = getLocalTenant();
  if (!tenant?.sync_enabled || !tenant.api_base_url) {
    return { ok: false as const, error: 'Cloud sync is not enabled' };
  }
  syncInFlight = true;
  broadcastRuntime();
  try {
    enqueueShopDirectoryForSync();
    enqueueAuditBackupBatch();
    const push = await pushOutboxToCloud();
    if (!push.ok) {
      lastError = push.error;
      dbRun(
        getLocalDb(),
        `UPDATE local_tenant SET last_sync_error = ?, messaging_active = 0,
         updated_at = datetime('now','localtime') WHERE id = 1`,
        [push.error]
      );
      return push;
    }
    await pullFromCloud();
    await startMessagingCommunication();
    lastError = null;
    return { ok: true as const, reason, pushed: push.pushed, messagingStarted: true };
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'Sync failed';
    setMessagingInactive();
    return { ok: false as const, error: lastError };
  } finally {
    syncInFlight = false;
    broadcastRuntime();
  }
}

export function getRuntimeStatus(): RuntimeStatus {
  const tenant = getLocalTenant();
  const syncEnabled = !!tenant?.sync_enabled && !!tenant?.api_base_url;
  const messagingActive = !!tenant?.messaging_active && lastCloudReachable;
  let mode: ConnectivityMode = 'local_only';
  if (syncEnabled) {
    if (syncInFlight) mode = 'syncing';
    else if (lastCloudReachable && networkOnline) mode = 'online';
    else mode = 'offline';
  }
  return {
    mode,
    networkOnline,
    cloudReachable: lastCloudReachable,
    messagingActive,
    offlineOpsAllowed: true,
    syncEnabled,
    apiBaseUrl: tenant?.api_base_url,
    pendingOutbox: countPending(),
    pendingChat: countPending('chat.send'),
    pendingAudit: countUnsyncedAudit(),
    deviceId: tenant?.device_id,
    lastSyncAt: tenant?.last_sync_at ?? null,
    lastError: lastError || tenant?.last_sync_error || null,
    organizationName: tenant?.organization_name,
  };
}

export function broadcastRuntime() {
  const status = getRuntimeStatus();
  useRuntimeStore.getState().setStatus(status);
  return status;
}

async function bindShop(path: string, body: Record<string, unknown>) {
  const deviceId = ensureDeviceId();
  const res = await fetch(`${CENTRAL_API_URL}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...body, deviceId }),
  });
  const json = (await res.json()) as {
    ok?: boolean;
    error?: string;
    organizationId?: string;
    shopCode?: string;
    name?: string;
  };
  if (!res.ok || !json.organizationId || !json.shopCode) {
    return { ok: false as const, error: json.error || `HTTP ${res.status}` };
  }
  dbRun(
    getLocalDb(),
    `UPDATE local_tenant SET cloud_organization_id = ?, shop_code = ?, organization_name = ?,
     api_base_url = ?, sync_enabled = 1, updated_at = datetime('now','localtime') WHERE id = 1`,
    [json.organizationId, json.shopCode, json.name || 'Medical shop', CENTRAL_API_URL]
  );
  ensureDeviceId();
  enqueueShopDirectoryForSync();
  const sync = await runOnlineSyncCycle('joined_shop');
  return {
    ok: true as const,
    shopCode: json.shopCode,
    name: json.name,
    synced: !!sync.ok,
    syncError: sync.ok ? undefined : sync.error,
  };
}

export async function registerMedicalShop() {
  const tenant = getLocalTenant();
  return bindShop('/api/v1/owner/register-shop', {
    name: tenant?.organization_name || 'Medical shop',
    kind: 'mobile',
    ownerName: tenant?.organization_name,
  });
}

/** Join shop from login (no prior admin session) and pull staff/data so desktop creds work. */
export async function joinMedicalShop(shopCode: string, kind = 'mobile') {
  const code = shopCode.trim().toUpperCase();
  if (code.length < 4) {
    return { ok: false as const, error: 'Enter a valid shop code' };
  }
  return bindShop('/api/v1/owner/join-shop', {
    shopCode: code,
    kind,
    label: kind === 'delivery' ? 'Delivery' : 'Shop counter',
  });
}

/** Pull latest cloud data when already joined (login-page sync). */
export async function syncFromLoginPage() {
  const tenant = getLocalTenant();
  if (!tenant?.sync_enabled || !tenant.cloud_organization_id) {
    return { ok: false as const, error: 'Join a shop with your shop code first' };
  }
  enqueueShopDirectoryForSync();
  return runOnlineSyncCycle('login_page_sync');
}

export async function tickConnectivity() {
  const net = await NetInfo.fetch();
  networkOnline = !!net.isConnected;
  const tenant = getLocalTenant();
  if (!tenant?.sync_enabled || !tenant.api_base_url) {
    if (lastCloudReachable) {
      lastCloudReachable = false;
      setMessagingInactive();
    }
    return broadcastRuntime();
  }
  const reachable = await probeCloudReachable();
  const wasOnline = lastCloudReachable;
  lastCloudReachable = reachable;
  if (!wasOnline && reachable) {
    await runOnlineSyncCycle('went_online');
  } else if (wasOnline && !reachable) {
    setMessagingInactive();
    broadcastRuntime();
  } else if (reachable && countPending() > 0 && !syncInFlight) {
    await runOnlineSyncCycle('pending_flush');
  } else {
    broadcastRuntime();
  }
  return getRuntimeStatus();
}

export function startConnectivityMonitor(intervalMs = 15000) {
  if (monitorTimer) return;
  void tickConnectivity();
  monitorTimer = setInterval(() => {
    void tickConnectivity();
  }, intervalMs);
  NetInfo.addEventListener(() => {
    void tickConnectivity();
  });
}

export function stopConnectivityMonitor() {
  if (monitorTimer) {
    clearInterval(monitorTimer);
    monitorTimer = null;
  }
}

export function updateCloudSettings(input: {
  sync_enabled?: boolean;
  api_base_url?: string;
  cloud_organization_id?: string;
}) {
  const cur = getLocalTenant();
  const syncEnabled =
    input.sync_enabled !== undefined ? (input.sync_enabled ? 1 : 0) : cur?.sync_enabled || 0;
  dbRun(
    getLocalDb(),
    `UPDATE local_tenant SET sync_enabled = ?, api_base_url = ?, cloud_organization_id = ?,
     updated_at = datetime('now','localtime') WHERE id = 1`,
    [
      syncEnabled,
      input.api_base_url !== undefined ? input.api_base_url || null : cur?.api_base_url ?? null,
      input.cloud_organization_id !== undefined
        ? input.cloud_organization_id || null
        : cur?.cloud_organization_id ?? null,
    ]
  );
  if (syncEnabled) ensureDeviceId();
  else setMessagingInactive();
  void tickConnectivity();
  return getLocalTenant();
}

export function listFeatureFlags() {
  return dbAll(getLocalDb(), `SELECT * FROM cloud_feature_flags ORDER BY feature_key`);
}
