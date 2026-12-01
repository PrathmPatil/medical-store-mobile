import { Stack, useRouter } from 'expo-router';
import { useEffect } from 'react';
import { setMemorySession, useAuthStore } from '../../src/auth/session';
import { PortalShell } from '../../src/components/PortalShell';
import { supplierSections } from '../../src/lib/navSections';
import { homeHrefForRole, portalForRole } from '../../src/lib/roles';

export default function SupplierLayout() {
  const user = useAuthStore((s) => s.user);
  const hydrated = useAuthStore((s) => s.hydrated);
  const router = useRouter();

  useEffect(() => {
    if (!hydrated) return;
    if (!user) router.replace('/login');
    else if (portalForRole(user.role) !== 'supplier') router.replace(homeHrefForRole(user.role) as never);
    else setMemorySession(user);
  }, [user, hydrated, router]);

  if (!user || portalForRole(user.role) !== 'supplier') return null;

  return (
    <PortalShell title="Supplier Portal" sections={supplierSections()}>
      <Stack screenOptions={{ headerShown: false }} />
    </PortalShell>
  );
}