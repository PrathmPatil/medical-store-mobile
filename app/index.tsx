import { Redirect } from 'expo-router';
import { useAuthStore } from '../src/auth/session';
import { homeHrefForRole } from '../src/lib/roles';

export default function Index() {
  const user = useAuthStore((s) => s.user);
  const hydrated = useAuthStore((s) => s.hydrated);

  if (!hydrated) return <Redirect href="/login" />;
  if (!user) return <Redirect href="/login" />;
  return <Redirect href={homeHrefForRole(user.role) as never} />;
}