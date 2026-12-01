import { usePathname, useRouter } from 'expo-router';
import { ReactNode, useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api';
import { setMemorySession, useAuthStore } from '../auth/session';
import { colors, radii, spacing, typography } from '../theme';
import { ConnectivityBanner } from './ConnectivityBanner';

export type PortalSection = { href: string; label: string };

type Props = {
  title: string;
  sections: PortalSection[];
  children: ReactNode;
};

type TabDef = { key: string; label: string; icon: string; href?: string; more?: boolean };

function pickPrimaryTabs(sections: PortalSection[]): TabDef[] {
  const find = (...labels: string[]) =>
    sections.find((s) => labels.some((l) => s.label.toLowerCase() === l.toLowerCase()));

  const home = sections[0];
  const billing = find('Billing', 'Sales', 'Jobs', 'Purchases');
  const medicines = find('Medicines', 'Customers', 'Balance');
  const reports = find('Reports', 'Deliveries', 'Alerts', 'Chat');

  const tabs: TabDef[] = [
    { key: 'home', label: 'Home', icon: '⌂', href: home?.href },
    { key: 'sales', label: billing?.label === 'Jobs' ? 'Jobs' : billing?.label === 'Purchases' ? 'Buy' : 'Sales', icon: '💳', href: billing?.href },
    { key: 'meds', label: medicines?.label === 'Balance' ? 'Balance' : medicines?.label === 'Customers' ? 'Clients' : 'Meds', icon: '💊', href: medicines?.href },
    { key: 'reports', label: reports?.label === 'Chat' ? 'Chat' : reports?.label === 'Deliveries' ? 'Deliver' : reports?.label || 'More', icon: '📊', href: reports?.href },
    { key: 'more', label: 'More', icon: '☰', more: true },
  ];
  return tabs.filter((t) => t.more || t.href);
}

export function PortalShell({ title, sections, children }: Props) {
  const user = useAuthStore((s) => s.user);
  const router = useRouter();
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);
  const insets = useSafeAreaInsets();
  const [shopName, setShopName] = useState('MediCare Pharmacy');
  const tabs = useMemo(() => pickPrimaryTabs(sections), [sections]);

  useEffect(() => {
    try {
      const name = api.settings.getAll().shop_name?.trim();
      if (name) setShopName(name);
    } catch {
      /* database not ready yet */
    }
  }, []);

  const initials = (user?.full_name || user?.username || 'U')
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const logout = async () => {
    setMemorySession(null);
    await useAuthStore.getState().setUser(null);
    router.replace('/login');
  };

  const isActive = (href?: string) => {
    if (!href) return false;
    if (pathname === href) return true;
    // Home exact: group index
    if (href.endsWith(')') || href.match(/\/\([^)]+\)$/)) {
      return pathname === href || pathname === `${href}/` || pathname === href.replace(/^\//, '');
    }
    return pathname.startsWith(href);
  };

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="light-content" />
      <View style={styles.header}>
        <View style={styles.brandMark}>
          <Text style={styles.brandMarkText}>+</Text>
        </View>
        <View style={styles.brandText}>
          <Text style={styles.shop} numberOfLines={1}>
            {shopName}
          </Text>
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
        </View>
        <View style={styles.headerSide}>
          <ConnectivityBanner compact />
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initials}</Text>
          </View>
        </View>
      </View>

      <View style={styles.body}>{children}</View>

      <SafeAreaView edges={['bottom']} style={styles.tabSafe}>
        <View style={styles.tabBar}>
          {tabs.map((tab) => {
            const active = tab.more ? moreOpen : isActive(tab.href);
            return (
              <Pressable
                key={tab.key}
                style={styles.tabItem}
                onPress={() => {
                  if (tab.more) {
                    setMoreOpen(true);
                    return;
                  }
                  if (tab.href) router.push(tab.href as never);
                }}
              >
                <Text style={[styles.tabIcon, active && styles.tabIconActive]}>{tab.icon}</Text>
                <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{tab.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </SafeAreaView>

      <Modal visible={moreOpen} animationType="fade" transparent onRequestClose={() => setMoreOpen(false)}>
        <View style={styles.modalBackdrop}>
          <Pressable style={styles.dismiss} onPress={() => setMoreOpen(false)} />
          <View style={[styles.sidebar, { paddingTop: insets.top + spacing.md, paddingBottom: insets.bottom + 72 }]}>
            <Text style={styles.sheetTitle}>All sections</Text>
            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: spacing.lg }}>
              {sections.map((s) => {
                const active = isActive(s.href);
                return (
                  <Pressable
                    key={s.href}
                    style={[styles.sheetRow, active && styles.sheetRowActive]}
                    onPress={() => {
                      setMoreOpen(false);
                      router.push(s.href as never);
                    }}
                  >
                    <Text style={[styles.sheetRowText, active && styles.sheetRowTextActive]}>{s.label}</Text>
                    <Text style={styles.chevron}>›</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <Pressable
              style={[styles.sheetRow, styles.logoutRow]}
              onPress={() => {
                setMoreOpen(false);
                void logout();
              }}
            >
              <Text style={styles.logoutText}>Logout</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.side },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.lg,
    backgroundColor: colors.side,
  },
  brandMark: {
    width: 40,
    height: 40,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandMarkText: { color: colors.white, fontSize: 22, fontFamily: typography.fontFamilyBold },
  brandText: { flex: 1, minWidth: 0 },
  shop: {
    fontFamily: typography.fontFamilyBold,
    fontSize: 18,
    lineHeight: 24,
    color: colors.white,
  },
  title: {
    fontFamily: typography.fontFamily,
    fontSize: 13,
    lineHeight: 18,
    color: 'rgba(255,255,255,0.78)',
    marginTop: 1,
  },
  headerSide: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  avatar: {
    width: 28,
    height: 28,
    borderRadius: radii.pill,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontFamily: typography.fontFamilySemiBold,
    fontSize: 11,
    color: colors.side,
  },
  body: { flex: 1, backgroundColor: colors.bg },
  tabSafe: {
    backgroundColor: colors.elevated,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  tabBar: {
    flexDirection: 'row',
    paddingTop: 10,
    paddingBottom: 8,
    paddingHorizontal: spacing.sm,
    gap: 4,
  },
  tabItem: { flex: 1, alignItems: 'center', gap: 2, paddingVertical: 4 },
  tabIcon: { fontSize: 18, opacity: 0.55 },
  tabIconActive: { opacity: 1 },
  tabLabel: {
    fontFamily: typography.fontFamilyMedium,
    fontSize: 11,
    color: colors.muted,
  },
  tabLabelActive: { color: colors.brand, fontFamily: typography.fontFamilySemiBold },
  modalBackdrop: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: 'rgba(15,40,30,0.35)',
  },
  dismiss: { flex: 1 },
  sidebar: {
    width: '78%',
    backgroundColor: colors.elevated,
    paddingHorizontal: spacing.lg,
    borderTopLeftRadius: radii.lg,
    borderBottomLeftRadius: radii.lg,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    marginBottom: spacing.md,
  },
  sheetTitle: {
    fontFamily: typography.fontFamilySemiBold,
    fontSize: typography.h4.fontSize,
    color: colors.ink,
    marginBottom: spacing.sm,
  },
  sheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  sheetRowActive: { backgroundColor: colors.brandSoft, marginHorizontal: -spacing.lg, paddingHorizontal: spacing.lg },
  sheetRowText: {
    fontFamily: typography.fontFamilyMedium,
    fontSize: typography.body.fontSize,
    color: colors.ink,
  },
  sheetRowTextActive: { color: colors.brandDark, fontFamily: typography.fontFamilySemiBold },
  chevron: { color: colors.muted, fontSize: 20 },
  logoutRow: { borderBottomWidth: 0, marginTop: spacing.sm },
  logoutText: {
    fontFamily: typography.fontFamilySemiBold,
    fontSize: typography.body.fontSize,
    color: colors.danger,
  },
});
