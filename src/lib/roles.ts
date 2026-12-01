export type AppRole =
  | 'admin'
  | 'shop'
  | 'supplier'
  | 'delivery'
  | 'pharmacist'
  | 'inventory'
  | 'accountant'
  | 'platform_owner';

export function normalizeRole(role: string): AppRole {
  if (role === 'cashier') return 'shop';
  return role as AppRole;
}

export function portalForRole(role: string): 'admin' | 'shop' | 'supplier' | 'delivery' {
  const r = normalizeRole(role);
  if (r === 'supplier') return 'supplier';
  if (r === 'delivery') return 'delivery';
  if (r === 'admin' || r === 'platform_owner') return 'admin';
  return 'shop';
}

export function homeHrefForRole(role: string) {
  const portal = portalForRole(role);
  if (portal === 'supplier') return '/(supplier)';
  if (portal === 'delivery') return '/(delivery)';
  if (portal === 'shop') return '/(shop)';
  return '/(admin)';
}

export function roleLabel(role: string) {
  const r = normalizeRole(role);
  if (r === 'platform_owner') return 'Platform Owner';
  if (r === 'admin') return 'Administrator';
  if (r === 'shop') return 'Medical Shop / Cashier';
  if (r === 'pharmacist') return 'Pharmacist';
  if (r === 'inventory') return 'Inventory Manager';
  if (r === 'accountant') return 'Accountant';
  if (r === 'supplier') return 'Supplier';
  if (r === 'delivery') return 'Delivery';
  return role;
}

export function canManageCatalog(role?: string) {
  const r = normalizeRole(role || '');
  return r === 'admin' || r === 'inventory';
}

export function canManagePurchases(role?: string) {
  const r = normalizeRole(role || '');
  return r === 'admin' || r === 'inventory';
}

export function canViewReports(role?: string) {
  const r = normalizeRole(role || '');
  return r === 'admin' || r === 'accountant';
}

export function canManageSettings(role?: string) {
  return normalizeRole(role || '') === 'admin';
}

export function isShopLike(role?: string) {
  return ['admin', 'shop', 'pharmacist', 'inventory', 'accountant'].includes(
    normalizeRole(role || '')
  );
}
