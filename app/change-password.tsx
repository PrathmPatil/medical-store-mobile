import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '../src/api';
import { useAuthStore } from '../src/auth/session';
import { homeHrefForRole } from '../src/lib/roles';
import { Button, Field } from '../src/components/ui';
import { colors, spacing, typography } from '../src/theme';

export default function ChangePasswordScreen() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      const res = api.auth.changePassword(current, next);
      if (!res.ok) {
        Alert.alert('Could not update', res.error);
        return;
      }
      if (user) {
        await setUser({ ...user, must_change_password: false });
      }
      router.replace(homeHrefForRole(user?.role || 'admin') as never);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.root}>
      <Text style={styles.title}>Change password</Text>
      <Text style={styles.sub}>
        For security (IT Act / DPDP), default or temporary passwords must be changed before using the
        shop.
      </Text>
      <Field label="Current password" value={current} onChangeText={setCurrent} secureTextEntry />
      <Field label="New password (min 8)" value={next} onChangeText={setNext} secureTextEntry />
      <Button title="Update password" onPress={() => void submit()} loading={busy} disabled={busy} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg, padding: spacing.lg, gap: spacing.md },
  title: { fontSize: 22, fontFamily: typography.fontFamilyBold, color: colors.ink },
  sub: { color: colors.muted, marginBottom: spacing.sm, lineHeight: 20 },
});
