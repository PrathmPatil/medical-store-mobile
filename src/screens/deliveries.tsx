import { useCallback, useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api } from '../api';
import { useAuthStore } from '../auth/session';
import { useScreenAccess } from '../auth/guard';
import { DataTable } from '../components/DataTable';
import { Button, Field, FormDrawer, NoAccess, Screen, ScreenHeader } from '../components/ui';
import { colors } from '../theme';

type Delivery = {
  id: number;
  customer_name: string;
  address: string;
  status: string;
  phone?: string;
  rider_name?: string;
};

export default function DeliveriesScreen({ createAllowed }: { createAllowed?: boolean }) {
  const { denied, guard } = useScreenAccess();
  const role = useAuthStore((s) => s.user?.role);
  const [rows, setRows] = useState<Delivery[]>([]);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [nameQuery, setNameQuery] = useState('');
  const [openOnly, setOpenOnly] = useState(false);

  const load = useCallback(() => {
    guard(() => setRows(api.deliveries.list() as Delivery[]));
  }, [guard]);

  useEffect(() => {
    load();
  }, [load]);

  const create = () => {
    let r: ReturnType<typeof api.deliveries.create> | undefined;
    guard(() => {
      r = api.deliveries.create({
        customer_name: name,
        phone,
        address,
        notes,
      });
    });
    if (!r) return;
    if (!r.ok) Alert.alert('Create failed', r.error);
    else {
      Alert.alert('Delivery created', `#${r.id}`);
      setName('');
      setAddress('');
      setFormOpen(false);
      load();
    }
  };

  const setStatus = (id: number, status: string) => {
    let r: ReturnType<typeof api.deliveries.updateStatus> | undefined;
    guard(() => {
      r = api.deliveries.updateStatus({ id, status });
    });
    if (!r) return;
    if (!r.ok) Alert.alert('Update failed', r.error);
    else load();
  };

  const showCreate = createAllowed ?? ['admin', 'shop', 'pharmacist', 'supplier'].includes(role || '');

  if (denied) return <NoAccess message={denied} />;

  return (
    <Screen style={{ flex: 1 }}>
      <ScrollView>
        <ScreenHeader
          title="Deliveries"
          subtitle="Retail and supplier drop-offs"
          actions={showCreate ? [{ label: '+ Add', onPress: () => setFormOpen(true) }] : undefined}
        />
        {showCreate ? (
          <FormDrawer visible={formOpen} title="New delivery" onClose={() => setFormOpen(false)}>
            <Field label="Customer name" value={name} onChangeText={setName} />
            <Field label="Phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
            <Field label="Address" value={address} onChangeText={setAddress} multiline />
            <Field label="Notes" value={notes} onChangeText={setNotes} />
            <Button title="Create delivery" onPress={create} />
          </FormDrawer>
        ) : null}
      </ScrollView>
      <DataTable
        rows={rows.filter((row) => {
          const named = !nameQuery.trim() || row.customer_name.toLowerCase().includes(nameQuery.trim().toLowerCase());
          const open = !openOnly || row.status !== 'delivered';
          return named && open;
        })}
        rowKey={(row) => String(row.id)}
        empty="No deliveries"
        filters={
          <>
            <Field label="Customer" value={nameQuery} onChangeText={setNameQuery} />
            <Button
              title={openOnly ? 'Hiding delivered' : 'Showing every delivery'}
              variant="secondary"
              onPress={() => setOpenOnly((value) => !value)}
            />
          </>
        }
        columns={[
          { key: 'id', title: '#', width: 50, render: (row) => row.id },
          { key: 'customer', title: 'Customer', width: 130, render: (row) => row.customer_name },
          { key: 'status', title: 'Status', width: 90, render: (row) => row.status },
          { key: 'address', title: 'Address', width: 160, render: (row) => row.address },
          {
            key: 'action',
            title: 'Action',
            width: 180,
            render: (row) =>
              role === 'delivery' ? (
                <View style={styles.actions}>
                  <Button title="Accept" onPress={() => setStatus(row.id, 'accepted')} variant="secondary" />
                  <Button title="Delivered" onPress={() => setStatus(row.id, 'delivered')} />
                </View>
              ) : role === 'admin' || role === 'shop' ? (
                <Button title="Assign" onPress={() => setStatus(row.id, 'assigned')} variant="ghost" />
              ) : (
                '—'
              ),
          },
        ]}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  name: { fontWeight: '700', color: colors.ink },
  meta: { fontSize: 12, color: colors.muted, marginTop: 4 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 8 },
});