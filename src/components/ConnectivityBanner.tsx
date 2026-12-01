import { StyleSheet, Text, View } from 'react-native';
import { useRuntimeStore } from '../cloud/sync';
import { colors, radii, spacing, typography } from '../theme';

const modeLabel: Record<string, string> = {
  offline: 'Offline',
  online: 'Online',
  syncing: 'Syncing…',
  local_only: 'Local',
};

function relativeSyncTime(value?: string | null) {
  if (!value) return 'Waiting for first sync';
  const at = new Date(value.replace(' ', 'T'));
  const diffMs = Date.now() - at.getTime();
  if (!Number.isFinite(diffMs) || diffMs < 0) return 'Synced just now';
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Synced just now';
  if (mins < 60) return `Synced ${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `Synced ${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `Synced ${days}d ago`;
}

type Props = { compact?: boolean };

export function ConnectivityBanner({ compact = false }: Props) {
  const status = useRuntimeStore((s) => s.status);
  const pendingCount = status.pendingOutbox + status.pendingChat + status.pendingAudit;
  const tone =
    status.mode === 'online'
      ? { bg: '#e5f7ee', iconBg: '#d4f1e2', text: colors.brandDark, icon: '✓' }
      : status.mode === 'syncing'
        ? { bg: '#fff3d8', iconBg: '#ffe5a3', text: '#825400', icon: '↻' }
        : status.mode === 'offline'
          ? { bg: '#ffe4e4', iconBg: '#ffc6c6', text: '#8b2929', icon: '!' }
          : { bg: '#eef2f1', iconBg: '#dfe7e4', text: colors.ink, icon: '•' };
  const label = modeLabel[status.mode] || status.mode;
  const detail =
    status.lastError ||
    (status.mode === 'online'
      ? relativeSyncTime(status.lastSyncAt)
      : status.mode === 'offline'
        ? 'Auto sync resumes when the server is reachable'
        : status.mode === 'syncing'
          ? 'Sending your latest data to the server'
          : 'Working on this device until cloud sync is enabled');

  return (
    <View style={[compact ? styles.compact : styles.bar, { backgroundColor: tone.bg }]}>
      <View style={[styles.iconWrap, { backgroundColor: tone.iconBg }]}>
        <Text style={[styles.icon, compact && styles.iconCompact, { color: tone.text }]}>{tone.icon}</Text>
      </View>
      <View style={styles.copy}>
        <Text style={[compact ? styles.compactTitle : styles.title, { color: tone.text }]} numberOfLines={1}>
          {label}
          {pendingCount > 0 ? ` · ${pendingCount} queued` : ''}
        </Text>
        {!compact ? (
          <Text style={styles.detail} numberOfLines={2}>
            {detail}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  compact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: 152,
    paddingVertical: 5,
    paddingHorizontal: 8,
    borderRadius: 999,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    marginTop: spacing.sm,
    marginBottom: spacing.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
  },
  iconWrap: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  icon: {
    fontSize: 14,
    fontFamily: typography.fontFamilyBold,
  },
  iconCompact: {
    fontSize: 12,
  },
  copy: {
    flex: 1,
    minWidth: 0,
  },
  compactTitle: {
    fontSize: 12,
    fontFamily: typography.fontFamilySemiBold,
  },
  title: {
    fontSize: 13,
    fontFamily: typography.fontFamilySemiBold,
  },
  detail: {
    marginTop: 2,
    fontSize: 11,
    lineHeight: 15,
    color: colors.muted,
    fontFamily: typography.fontFamilyMedium,
  },
});