import { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { api } from '../api';
import { useScreenAccess } from '../auth/guard';
import { DataTable } from '../components/DataTable';
import { Button, Field, FormDrawer, IconAction, NoAccess, Screen, ScreenHeader } from '../components/ui';
import { colors } from '../theme';
import { money } from './format';

type Customer = {
  id: number;
  name: string;
  phone?: string;
  email?: string;
  address?: string;
  due?: number;
};

type SaleItem = { medicine_name?: string; qty: number; line_total: number; batch_no?: string };

type SaleRow = {
  id: number;
  invoice_no: string;
  sale_date: string;
  total: number;
  paid: number;
  status?: string;
  items?: SaleItem[];
};

export default function CustomersScreen() {
  const { denied, guard } = useScreenAccess();
  const [rows, setRows] = useState<Customer[]>([]);
  const [search, setSearch] = useState('');
  const [dueOnly, setDueOnly] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [selected, setSelected] = useState<Customer | null>(null);
  const [history, setHistory] = useState<SaleRow[]>([]);
  const [due, setDue] = useState(0);
  const [collect, setCollect] = useState('');

  const load = useCallback(() => {
    guard(() => setRows(api.customers.list({ search }) as Customer[]));
  }, [guard, search]);

  const openProfile = useCallback(
    (item: Customer) => {
      guard(() => {
        const detail = api.customers.profile(item.id) as unknown as {
          customer: Customer | null;
          sales: SaleRow[];
          due: number;
        };
        if (!detail.customer) return;
        setSelected(detail.customer);
        setHistory(detail.sales || []);
        setDue(Number(detail.due) || 0);
        setCollect('');
      });
    },
    [guard]
  );

  useEffect(() => {
    load();
  }, [load]);

  const startAdd = () => {
    setEditing(null);
    setName('');
    setPhone('');
    setEmail('');
    setAddress('');
    setFormOpen(true);
  };

  const startEdit = () => {
    if (!selected) return;
    setEditing(selected);
    setName(selected.name);
    setPhone(selected.phone || '');
    setEmail(selected.email || '');
    setAddress(selected.address || '');
    setFormOpen(true);
  };

  const save = () => {
    if (!name.trim()) {
      Alert.alert('Name required', 'Enter the customer name.');
      return;
    }
    let saved = false;
    guard(() => {
      if (editing) {
        api.customers.update({
          id: editing.id,
          name: name.trim(),
          phone: phone || null,
          email: email || null,
          address: address || null,
        });
      } else {
        api.customers.create({
          name: name.trim(),
          phone: phone || undefined,
          email: email || undefined,
          address: address || undefined,
        });
      }
      saved = true;
    });
    if (!saved) return;
    const wasEdit = editing;
    setFormOpen(false);
    load();
    if (wasEdit) openProfile({ ...wasEdit, name: name.trim(), phone, email, address });
    Alert.alert(wasEdit ? 'Customer updated' : 'Customer saved');
  };

  const remove = () => {
    if (!selected) return;
    Alert.alert('Remove customer', 'This hides the customer. Past bills stay on record.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          let saved = false;
          guard(() => {
            api.customers.deactivate(selected.id);
            saved = true;
          });
          if (!saved) return;
          setSelected(null);
          load();
        },
      },
    ]);
  };

  const takePayment = () => {
    if (!selected) return;
    const amount = Number(collect);
    let result: ReturnType<typeof api.customers.collectDue> | undefined;
    guard(() => {
      result = api.customers.collectDue({ customer_id: selected.id, amount, method: 'cash' });
    });
    if (!result) return;
    if (!result.ok) {
      Alert.alert('Payment', result.error);
      return;
    }
    Alert.alert('Payment recorded', money(result.applied));
    openProfile(selected);
    load();
  };

  if (denied) return <NoAccess message={denied} />;

  return (
    <Screen style={{ flex: 1 }}>
      <ScreenHeader
        title="Customers"
        subtitle="Tap a customer to see bills and dues"
        actions={[{ label: '+ Add', onPress: startAdd }]}
      />
      <DataTable
        rows={rows.filter((row) => !dueOnly || Number(row.due) > 0)}
        rowKey={(row) => String(row.id)}
        onPress={openProfile}
        empty="No customers"
        filters={
          <>
            <Field label="Name or phone" value={search} onChangeText={setSearch} />
            <Button
              title={dueOnly ? 'Showing dues only' : 'Show all customers'}
              variant="secondary"
              onPress={() => setDueOnly((value) => !value)}
            />
          </>
        }
        columns={[
          { key: 'id', title: 'Id', width: 52, render: (row) => row.id, copyValue: (row) => String(row.id) },
          { key: 'name', title: 'Name', width: 130, render: (row) => row.name },
          { key: 'phone', title: 'Phone', width: 110, render: (row) => row.phone || '—' },
          { key: 'due', title: 'Due', width: 80, render: (row) => (Number(row.due) > 0 ? money(Number(row.due)) : '—') },
        ]}
      />

      <FormDrawer visible={formOpen} title={editing ? 'Edit customer' : 'New customer'} onClose={() => setFormOpen(false)}>
        <Field label="Name" value={name} onChangeText={setName} />
        <Field label="Phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
        <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" />
        <Field label="Address" value={address} onChangeText={setAddress} />
        <Button title={editing ? 'Save changes' : 'Add customer'} onPress={save} />
      </FormDrawer>

      <FormDrawer visible={selected != null && !formOpen} title={selected?.name || 'Customer'} onClose={() => setSelected(null)}>
        <Text style={styles.meta}>{selected?.phone || 'No phone'}</Text>
        <Text style={styles.meta}>{selected?.email || 'No email'}</Text>
        <Text style={styles.meta}>{selected?.address || 'No address'}</Text>
        <Text style={due > 0 ? styles.due : styles.clear}>{due > 0 ? `Due ${money(due)}` : 'No payment due'}</Text>
        {due > 0 ? (
          <>
            <Field label="Collect now" value={collect} onChangeText={setCollect} keyboardType="numeric" placeholder={String(due.toFixed(2))} />
            <Button title="Record payment" onPress={takePayment} />
          </>
        ) : null}
        <Text style={styles.section}>Previous bills</Text>
        <DataTable
          rows={history}
          rowKey={(sale) => String(sale.id)}
          empty="No bills yet"
          pageSize={5}
          columns={[
            { key: 'id', title: 'Id', width: 48, render: (sale) => sale.id, copyValue: (sale) => String(sale.id) },
            { key: 'invoice', title: 'Invoice', width: 120, render: (sale) => sale.invoice_no },
            { key: 'date', title: 'Date', width: 100, render: (sale) => sale.sale_date },
            {
              key: 'items',
              title: 'Medicines',
              width: 180,
              render: (sale) =>
                (sale.items || []).map((line) => `${line.medicine_name || 'Medicine'} x${line.qty}`).join(', ') || '—',
            },
            { key: 'total', title: 'Total', width: 80, render: (sale) => money(sale.total) },
            {
              key: 'status',
              title: 'Status',
              width: 90,
              render: (sale) => {
                const owing = sale.status === 'voided' ? 0 : Math.max(0, Number(sale.total) - Number(sale.paid));
                return sale.status === 'voided' ? 'Voided' : owing > 0 ? money(owing) : 'Paid';
              },
            },
          ]}
        />
        <View style={styles.iconRow}>
          <IconAction glyph="✎" label="Edit" onPress={startEdit} />
          <IconAction glyph="✕" label="Remove" onPress={remove} />
        </View>
      </FormDrawer>
    </Screen>
  );
}

const styles = StyleSheet.create({
  name: { fontWeight: '700', color: colors.ink },
  meta: { fontSize: 12, color: colors.muted, marginTop: 4 },
  item: { fontSize: 13, color: colors.ink, marginTop: 4 },
  due: { fontSize: 18, fontWeight: '800', color: colors.danger, marginVertical: 12 },
  clear: { fontSize: 16, fontWeight: '700', color: colors.brand, marginVertical: 12 },
  section: { fontWeight: '700', color: colors.ink, marginTop: 8, marginBottom: 8 },
  iconRow: { flexDirection: 'row', gap: 12, marginTop: 8 },
});
