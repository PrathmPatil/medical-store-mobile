import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text } from 'react-native';
import { api } from '../api';
import { useAuthStore } from '../auth/session';
import { canManageCatalog } from '../lib/roles';
import { useScreenAccess } from '../auth/guard';
import { Button, DateField, Empty, Field, FormDrawer, IconAction, NoAccess, Screen, ScreenHeader, SelectField } from '../components/ui';
import { DataTable } from '../components/DataTable';
import { colors } from '../theme';
import { money } from './format';

type Med = { id: number; name: string; generic_name?: string; stock: number; unit?: string };

export function MedicinesListScreen({ basePath }: { basePath: string }) {
  const router = useRouter();
  const { denied, guard } = useScreenAccess();
  const [search, setSearch] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [rows, setRows] = useState<Med[]>([]);
  const role = useAuthStore((s) => s.user?.role);

  const load = useCallback(() => {
    guard(() => setRows(api.medicines.list({ search }) as Med[]));
  }, [guard, search]);

  useEffect(() => {
    load();
  }, [load]);

  const createMed = () => {
    if (!canManageCatalog(role)) {
      Alert.alert('Not allowed', 'Catalog changes need an administrator or inventory role');
      return;
    }
    const name = draftName.trim();
    if (!name) {
      Alert.alert('Medicine name required', 'Enter the medicine name, then tap Add medicine.');
      return;
    }
    let created: ReturnType<typeof api.medicines.create> | undefined;
    try {
      guard(() => {
        created = api.medicines.create({ name });
      });
    } catch (err) {
      Alert.alert('Could not add medicine', err instanceof Error ? err.message : 'Failed');
      return;
    }
    if (!created?.ok) return;
    setDraftName('');
    setAddOpen(false);
    setSearch('');
    router.push(`${basePath}/medicines/${Number(created.id)}` as never);
  };

  if (denied) return <NoAccess message={denied} />;

  return (
    <Screen style={styles.flex}>
      <ScreenHeader
        title="Medicines"
        subtitle="Catalog and on-hand stock"
        actions={canManageCatalog(role) ? [{ label: '+ Add', onPress: () => setAddOpen(true) }] : undefined}
      />
      <DataTable
        rows={rows.filter((row) => !lowOnly || Number(row.stock) <= 10)}
        rowKey={(row) => String(row.id)}
        onPress={(row) => router.push(`${basePath}/medicines/${row.id}` as never)}
        empty="No medicines"
        filters={
          <>
            <Field label="Name" value={search} onChangeText={setSearch} placeholder="Search medicines" />
            <Button
              title={lowOnly ? 'Showing low stock' : 'Show all stock'}
              variant="secondary"
              onPress={() => setLowOnly((value) => !value)}
            />
          </>
        }
        columns={[
          { key: 'name', title: 'Medicine', width: 160, render: (row) => row.name },
          { key: 'generic', title: 'Generic', width: 120, render: (row) => row.generic_name || '—' },
          { key: 'stock', title: 'Stock', width: 70, render: (row) => `${row.stock} ${row.unit || ''}`.trim() },
        ]}
      />
      <FormDrawer visible={addOpen} title="New medicine" onClose={() => setAddOpen(false)}>
        <Field label="Medicine name" value={draftName} onChangeText={setDraftName} placeholder="e.g. Paracetamol" />
        <Button title="Add medicine" onPress={createMed} />
      </FormDrawer>
    </Screen>
  );
}

export function MedicineDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const medId = Number(id);
  const role = useAuthStore((s) => s.user?.role);
  const canEdit = canManageCatalog(role);
  const [name, setName] = useState('');
  const [generic, setGeneric] = useState('');
  const [batchNo, setBatchNo] = useState('');
  const [expiry, setExpiry] = useState('');
  const [mrp, setMrp] = useState('');
  const [pp, setPp] = useState('');
  const [qty, setQty] = useState('');
  const [supplierId, setSupplierId] = useState(0);
  const [editOpen, setEditOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [suppliers, setSuppliers] = useState<Array<{ id: number; name: string }>>([]);
  const { denied, guard } = useScreenAccess();
  const [detail, setDetail] = useState<ReturnType<typeof api.medicines.get> | null>(null);

  const load = useCallback(() => {
    if (!medId) return;
    guard(() => {
      const next = api.medicines.get(medId);
      setDetail(next);
      const med = next.medicine as { name?: string; generic_name?: string } | null;
      if (med) {
        setName(med.name || '');
        setGeneric(med.generic_name || '');
      }
      if (canEdit) setSuppliers(api.suppliers.list() as Array<{ id: number; name: string }>);
    });
  }, [canEdit, guard, medId]);

  useEffect(() => {
    load();
  }, [load]);

  if (denied) return <NoAccess message={denied} />;
  if (!detail?.medicine) return <Empty text="Medicine not found" />;

  const saveMedicine = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      Alert.alert('Medicine name required', 'Enter a name before saving.');
      return;
    }
    const current = detail.medicine as Record<string, unknown>;
    let saved = false;
    guard(() => {
      api.medicines.update({ ...current, id: medId, name: trimmed, generic_name: generic.trim() || null });
      saved = true;
    });
    if (!saved) return;
    setEditOpen(false);
    Alert.alert('Medicine updated');
    load();
  };

  const removeMedicine = () => {
    Alert.alert('Remove medicine', 'This hides the medicine from the catalog. Past sales stay on record.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          let saved = false;
          guard(() => {
            api.medicines.deactivate(medId);
            saved = true;
          });
          if (!saved) return;
          router.back();
        },
      },
    ]);
  };

  const addBatch = () => {
    if (!supplierId) {
      Alert.alert('Supplier required', 'Choose the supplier for this batch.');
      return;
    }
    let result: ReturnType<typeof api.medicines.batches.upsert> | undefined;
    guard(() => {
      result = api.medicines.batches.upsert({
        medicine_id: medId,
        batch_no: batchNo.trim(),
        expiry_date: expiry.trim(),
        mrp: Number(mrp),
        purchase_price: Number(pp),
        qty: Number(qty),
        supplier_id: supplierId,
      });
    });
    if (!result) return;
    if (!result.ok) {
      Alert.alert('Batch', result.error);
      return;
    }
    Alert.alert('Batch saved');
    setSupplierId(0);
    setBatchNo('');
    setExpiry('');
    setMrp('');
    setPp('');
    setQty('');
    setBatchOpen(false);
    load();
  };

  const m = detail.medicine as { name: string; generic_name?: string };
  const supplierName = suppliers.find((s) => s.id === supplierId)?.name;

  return (
    <Screen>
      <ScrollView>
        <ScreenHeader
          title={m.name}
          subtitle={m.generic_name || 'No generic name'}
          actions={
            canEdit
              ? [
                  { label: 'Edit', onPress: () => setEditOpen(true) },
                  { label: '+ Batch', onPress: () => setBatchOpen(true) },
                ]
              : undefined
          }
        />
        <Text style={styles.meta}>On hand: {detail.stock}</Text>
        <DataTable
          rows={detail.batches as Array<{ id: number; batch_no: string; expiry_date: string; qty: number; mrp: number; supplier_name?: string }>}
          rowKey={(row) => String(row.id)}
          empty="No batches"
          pageSize={6}
          columns={[
            { key: 'batch', title: 'Batch', width: 100, render: (row) => row.batch_no },
            { key: 'supplier', title: 'Supplier', width: 120, render: (row) => row.supplier_name || '—' },
            { key: 'expiry', title: 'Expiry', width: 100, render: (row) => row.expiry_date },
            { key: 'qty', title: 'Qty', width: 60, render: (row) => row.qty },
            { key: 'mrp', title: 'MRP', width: 80, render: (row) => money(row.mrp) },
          ]}
        />
        <FormDrawer visible={editOpen} title="Edit medicine" onClose={() => setEditOpen(false)}>
          <Field label="Name" value={name} onChangeText={setName} />
          <Field label="Generic name" value={generic} onChangeText={setGeneric} />
          <Button title="Save medicine" onPress={saveMedicine} />
          <IconAction glyph="✕" label="Remove" onPress={removeMedicine} />
        </FormDrawer>
        <FormDrawer visible={batchOpen} title="Add batch" onClose={() => setBatchOpen(false)}>
          <SelectField
            label="Supplier"
            valueLabel={supplierName}
            placeholder="Choose supplier"
            options={suppliers.map((s) => ({ id: s.id, label: s.name }))}
            onChange={setSupplierId}
          />
          <Field label="Batch no" value={batchNo} onChangeText={setBatchNo} />
          <DateField label="Expiry" value={expiry} onChange={setExpiry} />
          <Field label="MRP" value={mrp} onChangeText={setMrp} keyboardType="numeric" />
          <Field label="Purchase price" value={pp} onChangeText={setPp} keyboardType="numeric" />
          <Field label="Qty" value={qty} onChangeText={setQty} keyboardType="numeric" />
          <Button title="Save batch" onPress={addBatch} />
        </FormDrawer>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  name: { fontWeight: '700', color: colors.ink },
  meta: { fontSize: 12, color: colors.muted, marginTop: 4 },
});