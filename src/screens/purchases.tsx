import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, Text } from 'react-native';
import { api } from '../api';
import { useScreenAccess } from '../auth/guard';
import { DataTable } from '../components/DataTable';
import { Button, DateField, Field, FormDrawer, NoAccess, Screen, ScreenHeader, SelectField } from '../components/ui';
import { colors } from '../theme';
import { money } from './format';

export default function PurchasesScreen() {
  const router = useRouter();
  const { denied, guard } = useScreenAccess();
  const [rows, setRows] = useState<Array<{ id: number; invoice_no: string; supplier_name: string; total: number }>>([]);
  const [supplierId, setSupplierId] = useState(0);
  const [medId, setMedId] = useState(0);
  const [suppliers, setSuppliers] = useState<Array<{ id: number; name: string }>>([]);
  const [medicines, setMedicines] = useState<Array<{ id: number; name: string }>>([]);
  const [batchNo, setBatchNo] = useState('');
  const [expiry, setExpiry] = useState('');
  const [qty, setQty] = useState('');
  const [pp, setPp] = useState('');
  const [mrp, setMrp] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [supplierQuery, setSupplierQuery] = useState('');

  const load = useCallback(() => {
    guard(() => setRows(api.purchases.list() as typeof rows));
  }, [guard]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!formOpen) return;
    guard(() => {
      setSuppliers(api.suppliers.list() as Array<{ id: number; name: string }>);
      setMedicines(api.medicines.list() as Array<{ id: number; name: string }>);
    });
  }, [formOpen, guard]);

  const create = () => {
    if (!supplierId || !medId) {
      Alert.alert('Purchase', 'Choose a supplier and a medicine.');
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    let r: ReturnType<typeof api.purchases.create> | undefined;
    guard(() => {
      r = api.purchases.create({
      supplier_id: supplierId,
      purchase_date: today,
      tax_percent: 0,
      paid: 0,
      items: [
        {
          medicine_id: medId,
          batch_no: batchNo,
          expiry_date: expiry,
          qty: Number(qty),
          purchase_price: Number(pp),
          mrp: Number(mrp),
        },
      ],
    });
    });
    if (!r) return;
    Alert.alert('Purchase posted', `ID ${r.id}`);
    setFormOpen(false);
    load();
  };

  if (denied) return <NoAccess message={denied} />;

  return (
    <Screen style={{ flex: 1 }}>
      <ScreenHeader
        title="Purchases"
        subtitle="Goods received"
        actions={[{ label: '+ Add', onPress: () => setFormOpen(true) }]}
      />
      <Button title="Scan invoice" onPress={() => router.push('/(admin)/invoice-scan')} />
      <FormDrawer visible={formOpen} title="New purchase" onClose={() => setFormOpen(false)}>
        <SelectField
          label="Supplier"
          valueLabel={suppliers.find((row) => row.id === supplierId)?.name}
          placeholder="Choose supplier"
          options={suppliers.map((row) => ({ id: row.id, label: row.name }))}
          onChange={setSupplierId}
        />
        <SelectField
          label="Medicine"
          valueLabel={medicines.find((row) => row.id === medId)?.name}
          placeholder="Choose medicine"
          options={medicines.map((row) => ({ id: row.id, label: row.name }))}
          onChange={setMedId}
        />
        <Field label="Batch" value={batchNo} onChangeText={setBatchNo} />
        <DateField label="Expiry" value={expiry} onChange={setExpiry} />
        <Field label="Qty" value={qty} onChangeText={setQty} keyboardType="numeric" />
        <Field label="Purchase price" value={pp} onChangeText={setPp} keyboardType="numeric" />
        <Field label="MRP" value={mrp} onChangeText={setMrp} keyboardType="numeric" />
        <Button title="Post purchase" onPress={create} />
      </FormDrawer>
      <DataTable
        rows={rows.filter((row) => !supplierQuery.trim() || row.supplier_name.toLowerCase().includes(supplierQuery.trim().toLowerCase()))}
        rowKey={(row) => String(row.id)}
        empty="No purchases"
        filters={<Field label="Supplier" value={supplierQuery} onChangeText={setSupplierQuery} />}
        columns={[
          { key: 'invoice', title: 'Invoice', width: 140, render: (row) => row.invoice_no },
          { key: 'supplier', title: 'Supplier', width: 150, render: (row) => row.supplier_name },
          { key: 'total', title: 'Total', width: 90, render: (row) => money(row.total) },
        ]}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  name: { fontWeight: '700', color: colors.ink },
  meta: { fontSize: 12, color: colors.muted },
});