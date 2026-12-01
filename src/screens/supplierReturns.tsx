import { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, Text } from 'react-native';
import { api } from '../api';
import { useScreenAccess } from '../auth/guard';
import { DataTable } from '../components/DataTable';
import { Button, Field, FormDrawer, NoAccess, Screen, ScreenHeader, SelectField } from '../components/ui';
import { colors } from '../theme';
import { money } from './format';

type Named = { id: number; name: string };
type BatchOpt = { id: number; batch_no: string; expiry_date: string; qty: number };

export default function SupplierReturnsScreen() {
  const { denied, guard, caught } = useScreenAccess();
  const [rows, setRows] = useState<Array<{ id: number; return_no: string; supplier_name: string; total: number }>>([]);
  const [suppliers, setSuppliers] = useState<Named[]>([]);
  const [medicines, setMedicines] = useState<Named[]>([]);
  const [batches, setBatches] = useState<BatchOpt[]>([]);
  const [supplierId, setSupplierId] = useState(0);
  const [medicineId, setMedicineId] = useState(0);
  const [batchId, setBatchId] = useState(0);
  const [qty, setQty] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [supplierQuery, setSupplierQuery] = useState('');

  const load = useCallback(() => {
    guard(() => {
      setRows(api.supplierReturns.list() as typeof rows);
      setSuppliers(api.suppliers.list() as Named[]);
    });
  }, [guard]);

  useEffect(() => {
    load();
  }, [load]);

  const chooseSupplier = (id: number) => {
    setSupplierId(id);
    setMedicineId(0);
    setBatchId(0);
    setBatches([]);
    try {
      guard(() => setMedicines(api.supplierReturns.medicinesFor(id) as Named[]));
    } catch (err) {
      if (!caught(err)) throw err;
    }
  };

  const chooseMedicine = (id: number) => {
    setMedicineId(id);
    setBatchId(0);
    try {
      guard(() => setBatches(api.supplierReturns.batchesFor(supplierId, id) as BatchOpt[]));
    } catch (err) {
      if (!caught(err)) throw err;
    }
  };

  const create = () => {
    if (!supplierId || !batchId) {
      Alert.alert('Choose stock', 'Select a supplier, a medicine, and a batch.');
      return;
    }
    const amount = Number(qty);
    if (!(amount > 0)) {
      Alert.alert('Qty required', 'Enter how many units to return.');
      return;
    }
    let r: ReturnType<typeof api.supplierReturns.create> | undefined;
    guard(() => {
      r = api.supplierReturns.create({
        supplier_id: supplierId,
        items: [{ batch_id: batchId, qty: amount }],
      });
    });
    if (!r) return;
    if (!r.ok) Alert.alert('Return failed', r.error);
    else {
      Alert.alert('Return posted', r.return_no);
      setFormOpen(false);
      setQty('');
      setBatchId(0);
      load();
      chooseSupplier(supplierId);
    }
  };

  if (denied) return <NoAccess message={denied} />;

  const supplierName = suppliers.find((row) => row.id === supplierId)?.name;
  const medicineName = medicines.find((row) => row.id === medicineId)?.name;
  const batch = batches.find((row) => row.id === batchId);

  return (
    <Screen style={{ flex: 1 }}>
      <ScreenHeader
        title="Supplier returns"
        subtitle="Send stock back to the vendor"
        actions={[{ label: '+ Add', onPress: () => setFormOpen(true) }]}
      />
      <FormDrawer visible={formOpen} title="New supplier return" onClose={() => setFormOpen(false)}>
        <SelectField
          label="Supplier"
          valueLabel={supplierName}
          placeholder="Choose supplier"
          options={suppliers.map((row) => ({ id: row.id, label: row.name }))}
          onChange={chooseSupplier}
        />
        <SelectField
          label="Medicine"
          valueLabel={medicineName}
          placeholder={supplierId ? 'Choose medicine' : 'Choose a supplier first'}
          options={medicines.map((row) => ({ id: row.id, label: row.name }))}
          onChange={chooseMedicine}
        />
        <SelectField
          label="Batch"
          valueLabel={batch ? `${batch.batch_no} · qty ${batch.qty}` : undefined}
          placeholder={medicineId ? 'Choose batch' : 'Choose a medicine first'}
          options={batches.map((row) => ({
            id: row.id,
            label: row.batch_no,
            hint: `Exp ${row.expiry_date} · qty ${row.qty}`,
          }))}
          onChange={setBatchId}
        />
        <Field label="Qty" value={qty} onChangeText={setQty} keyboardType="numeric" />
        <Button title="Create return" onPress={create} />
      </FormDrawer>
      <DataTable
        rows={rows.filter((row) => !supplierQuery.trim() || row.supplier_name.toLowerCase().includes(supplierQuery.trim().toLowerCase()))}
        rowKey={(row) => String(row.id)}
        empty="No returns"
        filters={<Field label="Supplier" value={supplierQuery} onChangeText={setSupplierQuery} />}
        columns={[
          { key: 'no', title: 'Return', width: 120, render: (row) => row.return_no },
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
