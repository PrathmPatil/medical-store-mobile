import { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { api } from '../api';
import { useScreenAccess } from '../auth/guard';
import { DataTable } from '../components/DataTable';
import { Button, Field, FormDrawer, IconAction, NoAccess, Screen, ScreenHeader } from '../components/ui';
import { colors } from '../theme';
import { money } from './format';

type Supplier = {
  id: number;
  name: string;
  phone?: string;
  email?: string;
  address?: string;
  gstin?: string;
  balance?: number;
};

const blank = { name: '', phone: '', email: '', address: '', gstin: '' };

export default function SuppliersScreen() {
  const { denied, guard } = useScreenAccess();
  const [rows, setRows] = useState<Supplier[]>([]);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [selected, setSelected] = useState<Supplier | null>(null);
  const [nameQuery, setNameQuery] = useState('');
  const [balanceOnly, setBalanceOnly] = useState(false);
  const [form, setForm] = useState(blank);
  const [payId, setPayId] = useState(0);
  const [payAmt, setPayAmt] = useState('');

  const load = useCallback(() => {
    guard(() => setRows(api.suppliers.list() as Supplier[]));
  }, [guard]);

  useEffect(() => {
    load();
  }, [load]);

  const set = (key: keyof typeof blank, value: string) => setForm((current) => ({ ...current, [key]: value }));

  const clearForm = () => {
    setEditing(null);
    setForm(blank);
  };

  const startAdd = () => {
    clearForm();
    setFormOpen(true);
  };

  const startEdit = (item: Supplier) => {
    setEditing(item);
    setForm({
      name: item.name || '',
      phone: item.phone || '',
      email: item.email || '',
      address: item.address || '',
      gstin: item.gstin || '',
    });
    setFormOpen(true);
  };

  const save = () => {
    if (!form.name.trim()) {
      Alert.alert('Name required', 'Enter the supplier name.');
      return;
    }
    let saved = false;
    guard(() => {
      const payload = {
        name: form.name.trim(),
        phone: form.phone || null,
        email: form.email || null,
        address: form.address || null,
        gstin: form.gstin || null,
      };
      if (editing) api.suppliers.update({ ...payload, id: editing.id });
      else api.suppliers.create(payload);
      saved = true;
    });
    if (!saved) return;
    const updated = editing;
    setFormOpen(false);
    clearForm();
    load();
    if (updated) setSelected({ ...updated, ...form, name: form.name.trim() });
    Alert.alert(updated ? 'Supplier updated' : 'Supplier added');
  };

  const remove = () => {
    const target = editing || selected;
    if (!target) return;
    Alert.alert('Remove supplier', 'This hides the supplier. Past purchases stay on record.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          let saved = false;
          guard(() => {
            api.suppliers.deactivate(target.id);
            saved = true;
          });
          if (!saved) return;
          if (payId === target.id) setPayId(0);
          setSelected(null);
          setFormOpen(false);
          clearForm();
          load();
        },
      },
    ]);
  };

  const pay = () => {
    if (!payId) {
      Alert.alert('Supplier required', 'Choose the supplier you are paying.');
      return;
    }
    const amount = Number(payAmt);
    if (!(amount > 0)) {
      Alert.alert('Amount required', 'Enter the amount paid.');
      return;
    }
    let saved = false;
    guard(() => {
      api.suppliers.recordPayment({
        supplier_id: payId,
        amount,
        payment_date: new Date().toISOString().slice(0, 10),
        method: 'cash',
        notes: 'Mobile payment',
      });
      saved = true;
    });
    if (!saved) return;
    Alert.alert('Recorded', money(amount));
    setPayAmt('');
    if (selected) setSelected({ ...selected, balance: Math.max(0, Number(selected.balance || 0) - amount) });
    load();
  };

  if (denied) return <NoAccess message={denied} />;

  return (
    <Screen style={{ flex: 1 }}>
      <ScreenHeader
        title="Suppliers"
        subtitle="Tap a supplier to see the balance"
        actions={[{ label: '+ Add', onPress: startAdd }]}
      />
      <DataTable
        rows={rows.filter((row) => {
          const named = !nameQuery.trim() || row.name.toLowerCase().includes(nameQuery.trim().toLowerCase());
          const owing = !balanceOnly || Number(row.balance) > 0;
          return named && owing;
        })}
        rowKey={(row) => String(row.id)}
        onPress={(item) => {
          setSelected(item);
          setPayId(item.id);
          setPayAmt('');
        }}
        empty="No suppliers"
        filters={
          <>
            <Field label="Name" value={nameQuery} onChangeText={setNameQuery} />
            <Button
              title={balanceOnly ? 'Showing balances only' : 'Show all suppliers'}
              variant="secondary"
              onPress={() => setBalanceOnly((value) => !value)}
            />
          </>
        }
        columns={[
          { key: 'name', title: 'Supplier', width: 150, render: (row) => row.name },
          { key: 'phone', title: 'Phone', width: 120, render: (row) => row.phone || '—' },
          { key: 'balance', title: 'Balance', width: 100, render: (row) => money(Number(row.balance || 0)) },
        ]}
      />
      <FormDrawer visible={formOpen} title={editing ? 'Edit supplier' : 'New supplier'} onClose={() => setFormOpen(false)}>
        <Field label="Name" value={form.name} onChangeText={(t) => set('name', t)} />
        <Field label="Phone" value={form.phone} onChangeText={(t) => set('phone', t)} keyboardType="phone-pad" />
        <Field label="Email" value={form.email} onChangeText={(t) => set('email', t)} keyboardType="email-address" />
        <Field label="Address" value={form.address} onChangeText={(t) => set('address', t)} />
        <Field label="GSTIN" value={form.gstin} onChangeText={(t) => set('gstin', t)} />
        <Button title={editing ? 'Save changes' : 'Add supplier'} onPress={save} />
      </FormDrawer>
      <FormDrawer visible={selected != null && !formOpen} title={selected?.name || 'Supplier'} onClose={() => setSelected(null)}>
        <Text style={styles.meta}>{selected?.phone || 'No phone'}</Text>
        <Text style={styles.meta}>{selected?.email || 'No email'}</Text>
        <Text style={styles.meta}>{selected?.address || 'No address'}</Text>
        <Text style={styles.meta}>GSTIN {selected?.gstin || '—'}</Text>
        <Text style={styles.due}>Balance {money(Number(selected?.balance || 0))}</Text>
        <Field label="Payment amount" value={payAmt} onChangeText={setPayAmt} keyboardType="numeric" />
        <Button title="Record payment" onPress={pay} />
        <View style={styles.iconRow}>
          <IconAction glyph="✎" label="Edit" onPress={() => { if (selected) startEdit(selected); }} />
          <IconAction glyph="✕" label="Remove" onPress={remove} />
        </View>
      </FormDrawer>
    </Screen>
  );
}

const styles = StyleSheet.create({
  name: { fontWeight: '700', color: colors.ink, marginBottom: 8 },
  meta: { fontSize: 12, color: colors.muted, marginBottom: 8 },
  due: { fontSize: 18, fontWeight: '800', color: colors.brandDark, marginVertical: 12 },
  iconRow: { flexDirection: 'row', gap: 12, marginTop: 8 },
});
