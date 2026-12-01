import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { api } from '../api';
import { useScreenAccess } from '../auth/guard';
import { Card, Loading, NoAccess, Screen } from '../components/ui';
import { useAuthStore } from '../auth/session';
import { portalForRole } from '../lib/roles';
import { colors, radii, spacing, typography } from '../theme';
import { money } from './format';

export default function DashboardScreen() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const portal = portalForRole(user?.role || 'admin');
  const root = `/(${portal})`;
  const { denied, guard } = useScreenAccess();
  const [data, setData] = useState<ReturnType<typeof api.dashboard.summary> | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(() => {
    try {
      guard(() => setData(api.dashboard.summary()));
    } catch {
      setData({
        todaySales: { total: 0, count: 0 },
        monthSales: 0,
        lowStockCount: 0,
        expiringCount: 0,
        stockValue: 0,
      });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [guard]);

  useEffect(() => {
    load();
  }, [load]);

  if (denied) return <NoAccess message={denied} />;
  if (loading) return <Loading />;

  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good Morning' : hour < 17 ? 'Good Afternoon' : 'Good Evening';
  const first = (user?.full_name || user?.username || 'there').split(' ')[0];

  return (
    <Screen style={{ flex: 1, paddingBottom: 0 }}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: spacing.xl }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load();
            }}
            tintColor={colors.brand}
          />
        }
      >
        <Text style={styles.greet}>
          {greet}, {first} 👋
        </Text>
        <Text style={styles.sub}>Here&apos;s your store snapshot for today</Text>

        <View style={styles.hero}>
          <Text style={styles.heroLabel}>Today&apos;s Sales</Text>
          <Text style={styles.heroValue}>{money(data?.todaySales.total || 0)}</Text>
          <Text style={styles.heroSub}>{data?.todaySales.count || 0} bills today</Text>
        </View>

        <View style={styles.grid}>
          <Card style={styles.gridCard}>
            <Text style={styles.k}>Bills</Text>
            <Text style={styles.v}>{data?.todaySales.count ?? 0}</Text>
          </Card>
          <Card style={styles.gridCard}>
            <Text style={styles.k}>Low stock</Text>
            <Text style={[styles.v, { color: colors.warning }]}>{data?.lowStockCount ?? 0}</Text>
          </Card>
          <Card style={styles.gridCard}>
            <Text style={styles.k}>Near expiry</Text>
            <Text style={[styles.v, { color: colors.accent }]}>{data?.expiringCount ?? 0}</Text>
          </Card>
          <Card style={styles.gridCard}>
            <Text style={styles.k}>Stock value</Text>
            <Text style={styles.vSm}>{money(data?.stockValue || 0)}</Text>
          </Card>
        </View>

        <Text style={styles.section}>Quick Actions</Text>
        <View style={styles.actions}>
          {[
            { label: 'New Sale', href: `${root}/billing`, icon: '💳' },
            { label: 'Medicines', href: `${root}/medicines`, icon: '💊' },
            {
              label: 'Purchases',
              href: portal === 'admin' ? `${root}/purchases` : `${root}/purchase-orders`,
              icon: '📦',
            },
            { label: 'Alerts', href: `${root}/alerts`, icon: '🔔' },
          ].map((a) => (
            <Pressable
              key={a.label}
              style={styles.action}
              onPress={() => router.push(a.href as never)}
            >
              <Text style={styles.actionIcon}>{a.icon}</Text>
              <Text style={styles.actionText}>{a.label}</Text>
            </Pressable>
          ))}
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  greet: {
    fontFamily: typography.fontFamilyBold,
    fontSize: typography.h1.fontSize,
    lineHeight: typography.h1.lineHeight,
    color: colors.ink,
  },
  sub: {
    fontFamily: typography.fontFamily,
    fontSize: typography.bodySm.fontSize,
    color: colors.muted,
    marginBottom: spacing.md,
    marginTop: 4,
  },
  hero: {
    backgroundColor: colors.brand,
    borderRadius: radii.lg,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  heroLabel: {
    fontFamily: typography.fontFamilyMedium,
    color: 'rgba(255,255,255,0.85)',
    fontSize: typography.caption.fontSize,
  },
  heroValue: {
    fontFamily: typography.fontFamilyBold,
    color: '#fff',
    fontSize: 28,
    marginTop: 6,
  },
  heroSub: {
    fontFamily: typography.fontFamily,
    color: 'rgba(255,255,255,0.75)',
    fontSize: typography.bodySm.fontSize,
    marginTop: 4,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.md },
  gridCard: { width: '48%', flexGrow: 1, marginBottom: 0, minWidth: '46%' },
  k: {
    fontFamily: typography.fontFamilyMedium,
    color: colors.muted,
    fontSize: typography.caption.fontSize,
  },
  v: {
    fontFamily: typography.fontFamilyBold,
    fontSize: 22,
    color: colors.ink,
    marginTop: 4,
  },
  vSm: {
    fontFamily: typography.fontFamilyBold,
    fontSize: typography.h4.fontSize,
    color: colors.ink,
    marginTop: 6,
  },
  section: {
    fontFamily: typography.fontFamilySemiBold,
    fontSize: typography.h4.fontSize,
    color: colors.ink,
    marginBottom: spacing.sm,
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  action: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: colors.elevated,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    gap: 6,
  },
  actionIcon: { fontSize: 22 },
  actionText: {
    fontFamily: typography.fontFamilySemiBold,
    color: colors.brandDark,
    fontSize: typography.button.fontSize,
  },
});
