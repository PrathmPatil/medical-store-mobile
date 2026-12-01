import * as SecureStore from 'expo-secure-store';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '../src/api';
import { useAuthStore } from '../src/auth/session';
import {
  getLocalTenant,
  joinMedicalShop,
  syncFromLoginPage,
} from '../src/cloud/sync';
import { homeHrefForRole, normalizeRole, type AppRole } from '../src/lib/roles';
import {
  APP_BRAND,
  APP_TAGLINE,
  PRIVACY_NOTICE_TEXT,
  PRIVACY_NOTICE_VERSION,
} from '../src/lib/privacy';
import { Button, Field } from '../src/components/ui';
import { colors, radii, spacing, typography } from '../src/theme';

const CONSENT_KEY = 'pharmacounter_privacy_consent_v1';

type Mode = 'signin' | 'create' | 'sync';

async function readConsent() {
  if (Platform.OS === 'web') {
    try {
      return localStorage.getItem(CONSENT_KEY);
    } catch {
      return null;
    }
  }
  return SecureStore.getItemAsync(CONSENT_KEY);
}

async function writeConsent(raw: string) {
  if (Platform.OS === 'web') {
    localStorage.setItem(CONSENT_KEY, raw);
    return;
  }
  await SecureStore.setItemAsync(CONSENT_KEY, raw);
}

export default function LoginScreen() {
  const router = useRouter();
  const setUser = useAuthStore((s) => s.setUser);
  const [mode, setMode] = useState<Mode>('signin');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [shopName, setShopName] = useState('');
  const [shopCode, setShopCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState(false);
  const [showNotice, setShowNotice] = useState(false);
  const [linkedShop, setLinkedShop] = useState<{ code?: string; name?: string } | null>(null);

  const refreshTenant = () => {
    try {
      const tenant = getLocalTenant();
      if (tenant?.shop_code || tenant?.cloud_organization_id) {
        setLinkedShop({
          code: tenant.shop_code || undefined,
          name: tenant.organization_name || undefined,
        });
        if (tenant.shop_code) setShopCode(tenant.shop_code);
      } else {
        setLinkedShop(null);
      }
    } catch {
      setLinkedShop(null);
    }
  };

  useEffect(() => {
    refreshTenant();
    void readConsent().then((raw) => {
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw) as { version?: string };
        if (parsed.version === PRIVACY_NOTICE_VERSION) setConsent(true);
      } catch {
        /* ignore */
      }
    });
  }, []);

  const requireConsent = () => {
    if (consent) return true;
    Alert.alert('Privacy notice', 'Accept the DPDP / IT Act privacy notice to continue.');
    setShowNotice(true);
    return false;
  };

  const finishLogin = async (user: {
    id: number;
    username: string;
    role: string | AppRole;
    full_name: string;
    supplier_id: number | null;
    must_change_password?: boolean;
  }) => {
    const role = normalizeRole(String(user.role));
    await writeConsent(
      JSON.stringify({
        version: PRIVACY_NOTICE_VERSION,
        accepted_at: new Date().toISOString(),
        username: user.username,
      })
    );
    await setUser({
      id: user.id,
      username: user.username,
      role,
      full_name: user.full_name,
      supplier_id: user.supplier_id,
      must_change_password: Boolean(user.must_change_password),
    });
    if (user.must_change_password) {
      router.replace('/change-password' as never);
      return;
    }
    router.replace(homeHrefForRole(role) as never);
  };

  const submitSignIn = async () => {
    if (!requireConsent()) return;
    setBusy(true);
    try {
      const result = api.auth.login(username.trim(), password);
      if (!result.ok) {
        if ('code' in result && result.code === 'USER_NOT_ON_DEVICE') {
          Alert.alert('Login not on this phone', result.error, [
            { text: 'Create account', onPress: () => setMode('create') },
            { text: 'Sync shop code', onPress: () => setMode('sync') },
            { text: 'OK', style: 'cancel' },
          ]);
          return;
        }
        Alert.alert('Login failed', result.error);
        return;
      }
      await finishLogin(result.user);
    } catch (err) {
      Alert.alert('Login failed', err instanceof Error ? err.message : 'Unexpected login error');
    } finally {
      setBusy(false);
    }
  };

  const submitCreate = async () => {
    if (!requireConsent()) return;
    setBusy(true);
    try {
      const result = api.auth.registerLocalAccount({
        username: username.trim(),
        password,
        full_name: fullName.trim() || username.trim(),
        shop_name: shopName.trim() || undefined,
      });
      if (!result.ok) {
        Alert.alert('Could not create account', result.error);
        return;
      }
      await finishLogin(result.user);
    } catch (err) {
      Alert.alert('Could not create account', err instanceof Error ? err.message : 'Unexpected error');
    } finally {
      setBusy(false);
    }
  };

  const joinAndSync = async () => {
    if (!requireConsent()) return;
    const code = shopCode.trim();
    if (!code) {
      Alert.alert('Shop code', 'Enter the shop code from your medical owner / desktop.');
      return;
    }
    setBusy(true);
    try {
      const joined = await joinMedicalShop(code, 'mobile');
      if (!joined.ok) {
        Alert.alert('Could not join shop', joined.error);
        return;
      }
      refreshTenant();
      if (username.trim() && password) {
        const retry = api.auth.login(username.trim(), password);
        if (retry.ok) {
          await finishLogin(retry.user);
          return;
        }
      }
      setMode('signin');
      Alert.alert(
        'Shop linked',
        `${joined.name || 'Shop'} synced. Sign in with your desktop username and password.`
      );
    } catch (err) {
      Alert.alert('Sync failed', err instanceof Error ? err.message : 'Could not sync shop');
    } finally {
      setBusy(false);
    }
  };

  const pullSyncOnly = async () => {
    if (!requireConsent()) return;
    setBusy(true);
    try {
      const result = await syncFromLoginPage();
      if (!result.ok) {
        Alert.alert('Sync failed', result.error || 'Could not sync');
        return;
      }
      refreshTenant();
      if (username.trim() && password) {
        const retry = api.auth.login(username.trim(), password);
        if (retry.ok) {
          await finishLogin(retry.user);
          return;
        }
      }
      setMode('signin');
      Alert.alert('Synced', 'Latest staff data pulled. Sign in with your credentials.');
    } catch (err) {
      Alert.alert('Sync failed', err instanceof Error ? err.message : 'Could not sync');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      <View style={styles.hero}>
        <SafeAreaView edges={['top']}>
          <View style={styles.heroInner}>
            <View style={styles.logo}>
              <Text style={styles.logoMark}>+</Text>
            </View>
            <Text style={styles.brand}>{APP_BRAND}</Text>
            <Text style={styles.tagline}>{APP_TAGLINE}</Text>
          </View>
        </SafeAreaView>
      </View>

      <KeyboardAvoidingView
        style={styles.sheetWrap}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.sheet}
          keyboardShouldPersistTaps="handled"
          bounces={false}
        >
          <View style={styles.tabs}>
            {(
              [
                ['signin', 'Sign in'],
                ['create', 'Create account'],
                ['sync', 'Shop code'],
              ] as const
            ).map(([key, label]) => (
              <Pressable
                key={key}
                style={[styles.tab, mode === key && styles.tabOn]}
                onPress={() => setMode(key)}
              >
                <Text style={[styles.tabText, mode === key && styles.tabTextOn]}>{label}</Text>
              </Pressable>
            ))}
          </View>

          {mode === 'signin' ? (
            <>
              <Text style={styles.sub}>Use your shop username and password.</Text>
              <Field label="Username" value={username} onChangeText={setUsername} />
              <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry />
            </>
          ) : null}

          {mode === 'create' ? (
            <>
              <Text style={styles.sub}>
                No desktop? Create your medical shop login on this phone. You can add staff later in Settings.
              </Text>
              <Field label="Shop name" value={shopName} onChangeText={setShopName} placeholder="Your pharmacy name" />
              <Field label="Your name" value={fullName} onChangeText={setFullName} placeholder="Full name" />
              <Field label="Username" value={username} onChangeText={setUsername} />
              <Field label="Password (min 8)" value={password} onChangeText={setPassword} secureTextEntry />
            </>
          ) : null}

          {mode === 'sync' ? (
            <>
              <Text style={styles.sub}>
                Already have desktop login? Enter the shop code to sync staff, then sign in with those credentials.
              </Text>
              {linkedShop?.code ? (
                <Text style={styles.linked}>
                  Linked: {linkedShop.name || 'Shop'} · {linkedShop.code}
                </Text>
              ) : null}
              <Field
                label="Shop code"
                value={shopCode}
                onChangeText={(t) => setShopCode(t.toUpperCase())}
                placeholder="e.g. V7GJXA"
              />
              <Field
                label="Username (optional — auto sign-in after sync)"
                value={username}
                onChangeText={setUsername}
              />
              <Field
                label="Password (optional)"
                value={password}
                onChangeText={setPassword}
                secureTextEntry
              />
            </>
          ) : null}

          <Pressable style={styles.consentRow} onPress={() => setConsent((v) => !v)}>
            <View style={[styles.checkbox, consent && styles.checkboxOn]} />
            <Text style={styles.consentText}>
              I accept the privacy notice (India DPDP Act 2023 / IT Act 2000).{' '}
              <Text style={styles.link} onPress={() => setShowNotice((v) => !v)}>
                {showNotice ? 'Hide' : 'Read'}
              </Text>
            </Text>
          </Pressable>
          {showNotice ? <Text style={styles.notice}>{PRIVACY_NOTICE_TEXT}</Text> : null}

          {mode === 'signin' ? (
            <Button title="Sign in" onPress={() => void submitSignIn()} disabled={busy || !consent} loading={busy} />
          ) : null}
          {mode === 'create' ? (
            <Button
              title="Create account & continue"
              onPress={() => void submitCreate()}
              disabled={busy || !consent}
              loading={busy}
            />
          ) : null}
          {mode === 'sync' ? (
            <Button
              title={linkedShop?.code ? 'Sync this shop again' : 'Join shop & sync'}
              onPress={() =>
                void (linkedShop?.code && shopCode.trim().toUpperCase() === linkedShop.code
                  ? pullSyncOnly()
                  : joinAndSync())
              }
              disabled={busy || !consent}
              loading={busy}
            />
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  hero: {
    backgroundColor: colors.brand,
    paddingBottom: spacing.xl,
  },
  heroInner: { alignItems: 'center', paddingTop: spacing.lg, gap: spacing.sm },
  logo: {
    width: 64,
    height: 64,
    borderRadius: 20,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoMark: { color: colors.brand, fontSize: 32, fontFamily: typography.fontFamilyBold },
  brand: { color: '#fff', fontSize: 28, fontFamily: typography.fontFamilyBold },
  tagline: { color: 'rgba(255,255,255,0.85)', fontSize: 14 },
  sheetWrap: { flex: 1, marginTop: -24 },
  sheet: {
    backgroundColor: colors.elevated,
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
    padding: spacing.lg,
    gap: spacing.md,
    flexGrow: 1,
    paddingBottom: spacing.xl,
  },
  tabs: { flexDirection: 'row', gap: 6, marginBottom: spacing.xs },
  tab: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    alignItems: 'center',
  },
  tabOn: { backgroundColor: colors.brandSoft },
  tabText: { fontSize: 12, color: colors.muted, fontFamily: typography.fontFamilyMedium },
  tabTextOn: { color: colors.brandDark, fontFamily: typography.fontFamilySemiBold },
  sub: { color: colors.muted, lineHeight: 20 },
  linked: {
    color: colors.brandDark,
    fontFamily: typography.fontFamilySemiBold,
    fontSize: 13,
  },
  consentRow: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: colors.brand,
    marginTop: 2,
  },
  checkboxOn: { backgroundColor: colors.brand },
  consentText: { flex: 1, color: colors.muted, fontSize: 13, lineHeight: 18 },
  link: { color: colors.brandDark, fontFamily: typography.fontFamilySemiBold },
  notice: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 17,
    backgroundColor: colors.surface,
    padding: spacing.md,
    borderRadius: radii.md,
  },
});
