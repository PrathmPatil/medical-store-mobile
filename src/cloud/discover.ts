import NetInfo from '@react-native-community/netinfo';

const HUB_PORT = 8080;

async function isShopHub(base: string) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 450);
  try {
    const res = await fetch(`${base}/health`, { signal: ctrl.signal });
    if (!res.ok) return false;
    const json = (await res.json()) as { service?: string; role?: string };
    return json.service === 'medical-store-saas-api' && json.role === 'shop-computer';
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function firstReachable(urls: string[]) {
  const size = 40;
  for (let i = 0; i < urls.length; i += size) {
    const slice = urls.slice(i, i + size);
    const found = await Promise.any(
      slice.map(async (url) => {
        if (await isShopHub(url)) return url;
        throw new Error('miss');
      })
    ).catch(() => null);
    if (found) return found;
  }
  return null;
}

/** Find the shop computer on this Wi-Fi. The phone never asks for an address. */
export async function discoverShopHub() {
  const direct = [`http://127.0.0.1:${HUB_PORT}`, `http://10.0.2.2:${HUB_PORT}`];
  const directHit = await firstReachable(direct);
  if (directHit) return directHit;

  const net = await NetInfo.fetch();
  const details = net.details as { ipAddress?: string | null } | null;
  const ip = details?.ipAddress || '';
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const prefix = parts.slice(0, 3).join('.');
  const own = Number(parts[3]);
  const urls: string[] = [];
  for (let host = 1; host < 255; host++) {
    if (host === own) continue;
    urls.push(`http://${prefix}.${host}:${HUB_PORT}`);
  }
  return firstReachable(urls);
}
