import { useCallback, useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api } from '../api';
import { useScreenAccess } from '../auth/guard';
import { DataTable } from '../components/DataTable';
import { Button, Field, FormDrawer, NoAccess, Screen, ScreenHeader } from '../components/ui';
import { colors } from '../theme';
import { money } from './format';

export default function ReturnsScreen() {
  const { denied, guard } = useScreenAccess();
  const [saleId, setSaleId] = useState('');
  const [reason, setReason] = useState('');
  const [items, setItems] = useState<Array<{ sale_item_id: number; label: string; max: number; qty: string }>>([]);
  const [history, setHistory] = useState<Array<{ id: number; credit_note_no: string; total: number; invoice_no: string }>>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [invoiceQuery, setInvoiceQuery] = useState('');

  const loadHistory = useCallback(() => {
    guard(() => setHistory(api.returns.list() as typeof history));
  }, [guard]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const loadSale = () => {
    const id = Number(saleId);
    if (!id) return;
    let data: ReturnType<typeof api.sales.get> | undefined;
    guard(() => {
      data = api.sales.get(id);
    });
    if (!data) return;
    if (!data.sale) {
      Alert.alert('Not found', 'Sale not found');
      return;
    }
    setItems(
      (data.items as Array<{ id: number; medicine_name: string; qty: number }>).map((it) => ({
        sale_item_id: it.id,
        label: it.medicine_name,
        max: it.qty,
        qty: String(it.qty),
      }))
    );
  };

  const submit = () => {
    const id = Number(saleId);
  const lines = items
      .map((i) => ({ sale_item_id: i.sale_item_id, qty: Number(i.qty) || 0 }))
      .filter((l) => l.qty > 0);
    if (!id || !lines.length) return;
    let r: ReturnType<typeof api.returns.create> | undefined;
    guard(() => {
      r = api.returns.create({ sale_id: id, reason, items: lines });
    });
    if (!r) return;
    if (!r.ok) Alert.alert('Return failed', r.error);
    else {
      Alert.alert('Credit note', `${r.credit_note_no} · ${money(r.total)}`);
      setItems([]);
      setFormOpen(false);
      loadHistory();
    }
  };

  if (denied) return <NoAccess message={denied} />;

  return (
    <Screen>
      <ScrollView>
        <ScreenHeader
          title="Returns"
          subtitle="Credit notes against past sales"
          actions={[{ label: '+ Add', onPress: () => setFormOpen(true) }]}
        />
        <FormDrawer visible={formOpen} title="New return" onClose={() => setFormOpen(false)}>
        <Field label="Sale ID" value={saleId} onChangeText={setSaleId} keyboardType="numeric" />
        <Button title="Load sale lines" onPress={loadSale} variant="secondary" />
        {items.map((it) => (
          <View key={it.sale_item_id}>
            <Text style={styles.name}>{it.label}</Text>
            <Field label={`Return qty (max ${it.max})`} value={it.qty} onChangeText={(t) => {
              setItems((prev) => prev.map((p) => (p.sale_item_id === it.sale_item_id ? { ...p, qty: t } : p)));
            }} keyboardType="numeric" />
          </View>
        ))}
        {items.length ? (
          <>
            <Field label="Reason" value={reason} onChangeText={setReason} />
            <Button title="Post return" onPress={submit} />
          </>
        ) : null}
        </FormDrawer>
        <DataTable
          rows={history.filter((row) => !invoiceQuery.trim() || row.invoice_no.toLowerCase().includes(invoiceQuery.trim().toLowerCase()))}
          rowKey={(row) => String(row.id)}
          empty="No returns"
          filters={<Field label="Invoice" value={invoiceQuery} onChangeText={setInvoiceQuery} />}
          columns={[
            { key: 'note', title: 'Credit note', width: 140, render: (row) => row.credit_note_no },
            { key: 'invoice', title: 'Sale', width: 140, render: (row) => row.invoice_no },
            { key: 'total', title: 'Total', width: 90, render: (row) => money(row.total) },
          ]}
        />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  name: { fontWeight: '700', color: colors.ink },
  meta: { fontSize: 12, color: colors.muted },
});