/** Same server the application owner, medical owners, counters, and delivery use. */
export const CENTRAL_API_URL = (
  process.env.EXPO_PUBLIC_CENTRAL_API_URL || 'https://medical-store-api-i4zq.onrender.com'
).replace(/\/$/, '');

/** Fail closed: no embedded production sync secret in the mobile binary. */
export const SYNC_API_TOKEN = (process.env.EXPO_PUBLIC_SYNC_API_TOKEN || '').trim();

export const APP_BRAND = 'PharmaCounter';
export const APP_TAGLINE = 'Medical Store Management';
