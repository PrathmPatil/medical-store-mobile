import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api } from '../api';
import { getSession } from '../auth/session';
import { useScreenAccess } from '../auth/guard';
import { DataTable } from '../components/DataTable';
import { Button, Field, FormDrawer, NoAccess, Screen, ScreenHeader } from '../components/ui';
import {
  composePurchaseRequestMessage,
  mailtoPurchaseRequest,
  openPurchaseChannel,
} from '../lib/purchaseRequest';
import { canManagePurchases } from '../lib/roles';
import { colors, radii, spacing, typography } from '../theme';
import { money } from './format';

type LowRow = {
  id: number;
  name: string;
  stock: number;
  reorder_level: number;
  unit?: string;
  suggest_qty?: number;
  last_purchase_price?: number | null;
  last_mrp?: number | null;
  last_supplier_id?: number | null;
  last_supplier_name?: string | null;
  last_supplier_phone?: string | null;
  last_supplier_email?: string | null;
};

type ExpiryRow = {
  id: number;
  batch_no: string;
  expiry_date: string;
  qty: number;
  mrp: number;
  purchase_price: number;
  batch_status: string;
  medicine_name: string;
  generic_name?: string;
  manufacturer?: string;
  unit?: string;
  category?: string;
  supplier_name?: string;
  alert_status: string;
};

type Supplier = { id: number; name: string; phone?: string; email?: string };

type LineDraft = { selected: boolean; qty: string; supplier_id: number };

function daysFromToday(iso: string) {
  const [year, month, day] = iso.split('-').map(Number);
  if (!year || !month || !day) return null;
  const expiry = new Date(year, month - 1, day);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((expiry.getTime() - today.getTime()) / 86400000);
}

function whenLabel(row: ExpiryRow) {
  const days = daysFromToday(row.expiry_date);
  if (days == null) return row.expiry_date;
  if (days < 0) return `Expired ${Math.abs(days)} days ago`;
  if (days === 0) return 'Expires today';
  return `Expires in ${days} days`;
}

function Detail({ label, value }: { label: string; value?: string | number | null }) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue}>{value === 0 || value ? String(value) : '—'}</Text>
    </View>
  );
}

export default function AlertsScreen() {
  const { denied, guard } = useScreenAccess();
  const role = getSession()?.role || '';
  const canReorder = canManagePurchases(role);
  const [low, setLow] = useState<LowRow[]>([]);
  const [expiry, setExpiry] = useState<ExpiryRow[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [drafts, setDrafts] = useState<Record<number, LineDraft>>({});
  const [open, setOpen] = useState<ExpiryRow | null>(null);
  const [reorderOpen, setReorderOpen] = useState(false);
  const [nameQuery, setNameQuery] = useState('');
  const [soonOnly, setSoonOnly] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    guard(() => {
      const rows = api.alerts.lowStock() as LowRow[];
      setLow(rows);
      setExpiry(api.alerts.expiry() as ExpiryRow[]);
      setDrafts((prev) => {
        const next: Record<number, LineDraft> = {};
        for (const row of rows) {
          next[row.id] = prev[row.id] || {
            selected: false,
            qty: String(Math.max(1, Number(row.suggest_qty) || 1)),
            supplier_id: Number(row.last_supplier_id) || 0,
          };
        }
        return next;
      });
      if (canReorder) {
        setSuppliers(api.suppliers.list() as Supplier[]);
        setSettings(api.settings.getAll());
      }
    });
  }, [canReorder, guard]);

  useEffect(() => {
    load();
  }, [load]);

  const selected = useMemo(
    () =>
      low
        .filter((row) => drafts[row.id]?.selected)
        .map((row) => ({
          row,
          qty: Math.max(1, Number(drafts[row.id]?.qty) || 1),
          supplier_id: Number(drafts[row.id]?.supplier_id) || 0,
        })),
    [drafts, low]
  );

  const setDraft = (id: number, patch: Partial<LineDraft>) => {
    setDrafts((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  };

  const sendReorder = async (channel: 'whatsapp' | 'email' | 'both') => {
    if (!selected.length) {
      Alert.alert('Select medicines', 'Tap rows in low stock, then open Reorder.');
      return;
    }
    if (selected.some((item) => !item.supplier_id)) {
      Alert.alert('Supplier required', 'Choose a supplier for every selected medicine.');
      return;
    }

    const groups = new Map<number, typeof selected>();
    for (const item of selected) {
      const list = groups.get(item.supplier_id) || [];
      list.push(item);
      groups.set(item.supplier_id, list);
    }

    setBusy(true);
    const notes: string[] = [];
    try {
      const shopName = settings.shop_name || 'MediCare Medical Store';
      const shopPhone = settings.shop_whatsapp || settings.shop_phone || '';

      for (const [supplierId, items] of groups.entries()) {
        const supplier =
          suppliers.find((s) => s.id === supplierId) ||
          ({
            id: supplierId,
            name: items[0]?.row.last_supplier_name || `Supplier #${supplierId}`,
            phone: items[0]?.row.last_supplier_phone || '',
            email: items[0]?.row.last_supplier_email || '',
          } as Supplier);

        const po = api.purchaseOrders.create({
          supplier_id: supplierId,
          notes: 'Created from low-stock reorder alert',
          items: items.map((item) => ({
            medicine_id: item.row.id,
            qty_ordered: item.qty,
            purchase_price: Number(item.row.last_purchase_price) || 0,
            mrp: Number(item.row.last_mrp) || 0,
          })),
        });
        if (!po.ok) {
          notes.push(`${supplier.name}: PO failed (${po.error})`);
          continue;
        }

        const body = composePurchaseRequestMessage({
          shopName,
          shopPhone,
          supplierName: supplier.name,
          poNo: po.po_no,
          lines: items.map((item) => ({
            medicine_id: item.row.id,
            name: item.row.name,
            qty: item.qty,
            unit: item.row.unit,
          })),
        });

        if (channel === 'whatsapp' || channel === 'both') {
          const wa = api.chat.whatsappUrl({ supplier_id: supplierId, body });
          if (wa.ok && wa.url) {
            await openPurchaseChannel(wa.url);
            notes.push(`${supplier.name}: PO ${po.po_no} + WhatsApp`);
          } else {
            notes.push(`${supplier.name}: PO ${po.po_no}, WhatsApp failed (${wa.error || 'no phone'})`);
          }
        }

        if (channel === 'email' || channel === 'both') {
          if (supplier.email?.trim()) {
            await openPurchaseChannel(
              mailtoPurchaseRequest({
                email: supplier.email.trim(),
                shopName,
                poNo: po.po_no,
                body,
              })
            );
            notes.push(`${supplier.name}: email opened`);
          } else {
            notes.push(`${supplier.name}: email missing`);
          }
        }
      }

      Alert.alert('Reorder sent', notes.join('\n') || 'Done');
      setReorderOpen(false);
      load();
    } catch (err) {
      Alert.alert('Reorder failed', err instanceof Error ? err.message : 'Could not send');
    } finally {
      setBusy(false);
    }
  };

  if (denied) return <NoAccess message={denied} />;

  return (
    <Screen style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        <ScreenHeader title="Alerts" subtitle="Low stock reorder and expiry watchlist" />
        {canReorder && (
          <View style={styles.actions}>
            <Text style={styles.help}>
              Tap a low-stock row to select it. Then open Reorder to set qty and send WhatsApp/email to the supplier as a purchase order.
            </Text>
            <Button
              title={selected.length ? `Reorder selected (${selected.length})` : 'Reorder selected'}
              onPress={() => setReorderOpen(true)}
              disabled={!selected.length}
            />
          </View>
        )}
        <DataTable
          rows={low.filter((row) => !nameQuery.trim() || row.name.toLowerCase().includes(nameQuery.trim().toLowerCase()))}
          rowKey={(row) => String(row.id)}
          onPress={
            canReorder
              ? (row) => setDraft(row.id, { selected: !drafts[row.id]?.selected })
              : undefined
          }
          empty="No low-stock alerts"
          pageSize={5}
          filters={<Field label="Medicine" value={nameQuery} onChangeText={setNameQuery} />}
          columns={[
            {
              key: 'pick',
              title: '',
              width: 36,
              render: (row) => (drafts[row.id]?.selected ? '✓' : '○'),
            },
            { key: 'name', title: 'Medicine', width: 140, render: (row) => row.name },
            { key: 'stock', title: 'Stock', width: 64, render: (row) => row.stock },
            { key: 'reorder', title: 'Need', width: 64, render: (row) => drafts[row.id]?.qty || row.suggest_qty || 1 },
          ]}
        />
        <DataTable
          rows={expiry.filter((row) => {
            const named = !nameQuery.trim() || row.medicine_name.toLowerCase().includes(nameQuery.trim().toLowerCase());
            const days = daysFromToday(row.expiry_date);
            const soon = !soonOnly || (days != null && days <= 30);
            return named && soon;
          })}
          rowKey={(row) => String(row.id)}
          onPress={setOpen}
          empty="No expiry alerts"
          pageSize={6}
          filters={
            <>
              <Field label="Medicine" value={nameQuery} onChangeText={setNameQuery} />
              <Button
                title={soonOnly ? 'Within 30 days' : 'Every expiry'}
                variant="secondary"
                onPress={() => setSoonOnly((value) => !value)}
              />
            </>
          }
          columns={[
            { key: 'name', title: 'Medicine', width: 150, render: (row) => row.medicine_name },
            { key: 'when', title: 'When', width: 110, render: (row) => whenLabel(row) },
            { key: 'qty', title: 'Qty', width: 70, render: (row) => `${row.qty}${row.unit ? ` ${row.unit}` : ''}` },
            { key: 'batch', title: 'Batch', width: 90, render: (row) => row.batch_no },
          ]}
        />
      </ScrollView>

      <FormDrawer visible={reorderOpen} title="Reorder to supplier" onClose={() => setReorderOpen(false)}>
        <Text style={styles.help}>
          One purchase order is created per supplier. WhatsApp and email open with the purchase request text.
        </Text>
        {selected.map((item) => (
          <View key={item.row.id} style={styles.lineCard}>
            <Text style={styles.lineTitle}>{item.row.name}</Text>
            <Text style={styles.meta}>
              Stock {item.row.stock} · Reorder at {item.row.reorder_level}
              {item.row.last_supplier_name ? ` · Last ${item.row.last_supplier_name}` : ''}
            </Text>
            <Field
              label="Order qty"
              value={drafts[item.row.id]?.qty || '1'}
              onChangeText={(t) => setDraft(item.row.id, { qty: t.replace(/[^0-9]/g, '') })}
              keyboardType="numeric"
            />
            <Field
              label="Supplier id (tap suggestions below)"
              value={String(drafts[item.row.id]?.supplier_id || '')}
              onChangeText={(t) => setDraft(item.row.id, { supplier_id: Number(t) || 0 })}
              keyboardType="numeric"
            />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 8 }}>
              {suppliers.map((supplier) => (
                <Pressable
                  key={supplier.id}
                  style={[
                    styles.chip,
                    drafts[item.row.id]?.supplier_id === supplier.id && styles.chipOn,
                  ]}
                  onPress={() => setDraft(item.row.id, { supplier_id: supplier.id })}
                >
                  <Text
                    style={[
                      styles.chipText,
                      drafts[item.row.id]?.supplier_id === supplier.id && styles.chipTextOn,
                    ]}
                  >
                    {supplier.name}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        ))}
        <Button title="Create PO + WhatsApp" onPress={() => sendReorder('whatsapp')} disabled={busy} />
        <Button title="Create PO + Email" variant="secondary" onPress={() => sendReorder('email')} disabled={busy} />
        <Button title="Create PO + Both" variant="ghost" onPress={() => sendReorder('both')} disabled={busy} />
      </FormDrawer>

      <Modal visible={open != null} transparent animationType="fade" onRequestClose={() => setOpen(null)}>
        <View style={styles.backdrop}>
          <Pressable style={styles.dismiss} onPress={() => setOpen(null)} />
          <View style={styles.drawer}>
            <ScrollView contentContainerStyle={{ paddingBottom: 28 }}>
              <Text style={styles.drawerKicker}>Batch</Text>
              <Text style={styles.drawerTitle}>{open?.medicine_name}</Text>
              <Text style={styles.meta}>{open ? whenLabel(open) : ''}</Text>
              <Detail label="Generic" value={open?.generic_name} />
              <Detail label="Manufacturer" value={open?.manufacturer} />
              <Detail label="Category" value={open?.category} />
              <Detail label="Batch no" value={open?.batch_no} />
              <Detail label="Expiry" value={open?.expiry_date} />
              <Detail label="Status" value={open?.alert_status === 'expired' ? 'Expired' : 'Expiring'} />
              <Detail label="Batch condition" value={open?.batch_status} />
              <Detail label="Quantity" value={open ? `${open.qty}${open.unit ? ` ${open.unit}` : ''}` : ''} />
              <Detail label="MRP" value={open ? money(open.mrp) : ''} />
              <Detail label="Purchase price" value={open ? money(open.purchase_price) : ''} />
              <Detail label="Supplier" value={open?.supplier_name} />
              <Pressable style={styles.close} onPress={() => setOpen(null)}>
                <Text style={styles.closeText}>Close</Text>
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { marginBottom: spacing.md },
  help: {
    fontFamily: typography.fontFamily,
    fontSize: 13,
    color: colors.muted,
    marginBottom: spacing.sm,
    lineHeight: 18,
  },
  lineCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
    backgroundColor: colors.elevated,
  },
  lineTitle: { fontFamily: typography.fontFamilySemiBold, color: colors.ink, fontSize: 15 },
  meta: { fontSize: 12, color: colors.muted, marginTop: 4, marginBottom: 8 },
  chip: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.pill,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginRight: 8,
    backgroundColor: colors.bg,
  },
  chipOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  chipText: { color: colors.ink, fontFamily: typography.fontFamilyMedium, fontSize: 13 },
  chipTextOn: { color: colors.white },
  backdrop: { flex: 1, flexDirection: 'row', backgroundColor: 'rgba(15, 40, 30, 0.35)' },
  dismiss: { flex: 1 },
  drawer: {
    width: '82%',
    backgroundColor: colors.elevated,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xl,
    borderTopLeftRadius: radii.lg,
    borderBottomLeftRadius: radii.lg,
  },
  drawerKicker: {
    fontFamily: typography.fontFamilyMedium,
    color: colors.muted,
    fontSize: 12,
    textTransform: 'uppercase',
  },
  drawerTitle: {
    fontFamily: typography.fontFamilyBold,
    fontSize: 22,
    color: colors.ink,
    marginTop: 4,
  },
  detailRow: { marginTop: spacing.md },
  detailLabel: { fontSize: 12, color: colors.muted, fontFamily: typography.fontFamilyMedium },
  detailValue: { fontSize: 16, color: colors.ink, fontFamily: typography.fontFamilySemiBold, marginTop: 2 },
  close: {
    marginTop: spacing.xl,
    backgroundColor: colors.brand,
    borderRadius: radii.pill,
    alignItems: 'center',
    paddingVertical: 14,
  },
  closeText: { color: colors.white, fontFamily: typography.fontFamilySemiBold },
});
