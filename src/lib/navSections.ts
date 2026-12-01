import { canManagePurchases, canViewReports } from './roles';

export type NavSection = { href: string; label: string };

const shopCore = (base: string): NavSection[] => [
  { href: `${base}`, label: 'Dashboard' },
  { href: `${base}/billing`, label: 'Billing' },
  { href: `${base}/medicines`, label: 'Medicines' },
  { href: `${base}/sales`, label: 'Sales' },
  { href: `${base}/customers`, label: 'Customers' },
  { href: `${base}/returns`, label: 'Returns' },
  { href: `${base}/alerts`, label: 'Alerts' },
  { href: `${base}/deliveries`, label: 'Deliveries' },
  { href: `${base}/chat`, label: 'Chat' },
];

export function adminSections(): NavSection[] {
  const base = '/(admin)';
  return [
    ...shopCore(base),
    { href: `${base}/suppliers`, label: 'Suppliers' },
    { href: `${base}/purchases`, label: 'Purchases' },
    { href: `${base}/invoice-scan`, label: 'Scan invoice' },
    { href: `${base}/purchase-orders`, label: 'POs' },
    { href: `${base}/supplier-returns`, label: 'Supp. returns' },
    { href: `${base}/stocktake`, label: 'Stocktake' },
    { href: `${base}/reports`, label: 'Reports' },
    { href: `${base}/settings`, label: 'Settings' },
  ];
}

export function shopSections(role?: string): NavSection[] {
  const base = '/(shop)';
  const sections = shopCore(base);
  if (canManagePurchases(role)) {
    sections.push(
      { href: `${base}/purchase-orders`, label: 'POs' },
      { href: `${base}/invoice-scan`, label: 'Scan invoice' },
      { href: `${base}/stocktake`, label: 'Stocktake' }
    );
  }
  if (canViewReports(role)) {
    sections.push({ href: `${base}/reports`, label: 'Reports' });
  }
  return sections;
}

export function supplierSections(): NavSection[] {
  const base = '/(supplier)';
  return [
    { href: `${base}`, label: 'Home' },
    { href: `${base}/purchases`, label: 'Purchases' },
    { href: `${base}/balance`, label: 'Balance' },
    { href: `${base}/customers`, label: 'Customers' },
    { href: `${base}/deliveries`, label: 'Deliveries' },
    { href: `${base}/chat`, label: 'Chat' },
  ];
}

export function deliverySections(): NavSection[] {
  const base = '/(delivery)';
  return [
    { href: `${base}`, label: 'Home' },
    { href: `${base}/jobs`, label: 'Jobs' },
    { href: `${base}/chat`, label: 'Chat' },
  ];
}