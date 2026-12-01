import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api } from '../api';
import { useScreenAccess } from '../auth/guard';
import { useAuthStore } from '../auth/session';
import { DataTable } from '../components/DataTable';
import { Button, Field, FormDrawer, NoAccess, Screen, ScreenHeader, SelectField } from '../components/ui';
import { canManagePurchases } from '../lib/roles';
import { colors, radii, spacing, typography } from '../theme';

type PoRow = { id: number; po_no: string; supplier_name: string; status: string };
type Supplier = { id: number; name: string };
type Med = { id: number; name: string; stock?: number; reorder_level?: number; unit?: string };
type Low = {
  id: number;
  name: string;
  stock: number;
  reorder_level: number;
  suggest_qty?: number;
  last_purchase_price?: number | null;
  last_mrp?: number | null;
};
type Line = {
  key: string;
  medicine_id: number;
  name: string;
  qty: string;
  purchase_price: string;
  mrp: string;
};

function lineKey() {
  return `line_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export default function PurchaseOrdersScreen() {
  const user = useAuthStore((s) => s.user);
  const { denied, guard } = useScreenAccess();
  const canCreate = canManagePurchases(user?.role);
  const [rows, setRows] = useState<PoRow[]>([]);
  const [supplierId, setSupplierId] = useState(0);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [medicines, setMedicines] = useState<Med[]>([]);
  const [low, setLow] = useState<Low[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [pickMedId, setPickMedId] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [supplierQuery, setSupplierQuery] = useState('');
  const [openOnly, setOpenOnly] = useState(false);
  const [newMedName, setNewMedName] = useState('');
  const [newMedUnit, setNewMedUnit] = useState('strip');

  const load = useCallback(() => {
    guard(() => setRows(api.purchaseOrders.list() as PoRow[]));
  }, [guard]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!formOpen) return;
    guard(() => {
      setSuppliers(api.suppliers.list() as Supplier[]);
      setMedicines(api.medicines.list() as Med[]);
      setLow(api.alerts.lowStock() as Low[]);
    });
  }, [formOpen, guard]);

  const upsertLine = (medicineId: number, name: string, qty: number, purchasePrice = 0, mrp = 0) => {
    setLines((prev) => {
      const existing = prev.find((row) => row.medicine_id === medicineId);
      if (existing) {
        return prev.map((row) =>
          row.medicine_id === medicineId
            ? {
                ...row,
                qty: String(Math.max(1, Number(row.qty || 0) + qty)),
                purchase_price: purchasePrice ? String(purchasePrice) : row.purchase_price,
                mrp: mrp ? String(mrp) : row.mrp,
              }
            : row
        );
      }
      return [
        ...prev,
        {
          key: lineKey(),
          medicine_id: medicineId,
          name,
          qty: String(Math.max(1, qty)),
          purchase_price: String(purchasePrice || 0),
          mrp: String(mrp || 0),
        },
      ];
    });
  };

  const addPickedMedicine = () => {
    const med = medicines.find((row) => row.id === pickMedId);
    if (!med) {
      Alert.alert('Medicine', 'Choose a medicine to add.');
      return;
    }
    upsertLine(med.id, med.name, 1);
    setPickMedId(0);
  };

  const addLowStock = () => {
    if (!low.length) {
      Alert.alert('Low stock', 'No low-stock medicines right now.');
      return;
    }
    for (const row of low) {
      upsertLine(
        row.id,
        row.name,
        Math.max(1, Number(row.suggest_qty) || 1),
        Number(row.last_purchase_price) || 0,
        Number(row.last_mrp) || 0
      );
    }
    Alert.alert('Added', `${low.length} low-stock medicine(s) added to this PO.`);
  };

  const createNewMedicine = () => {
    const name = newMedName.trim();
    if (!name) {
      Alert.alert('Medicine', 'Enter a name for the new medicine.');
      return;
    }
    let created: ReturnType<typeof api.medicines.create> | undefined;
    guard(() => {
      created = api.medicines.create({
        name,
        unit: newMedUnit.trim() || 'strip',
        reorder_level: 10,
      });
    });
    if (!created?.ok || !created.id) {
      Alert.alert('Medicine', 'Could not create medicine.');
      return;
    }
    const list = api.medicines.list() as Med[];
    setMedicines(list);
    const med = list.find((row) => row.id === Number(created?.id));
    upsertLine(Number(created.id), med?.name || name, 1);
    setNewMedName('');
    setNewMedUnit('strip');
    Alert.alert('Added', `“${name}” created and added to this PO.`);
  };

  const create = () => {
    if (!canCreate) {
      Alert.alert('Purchases', 'Only an administrator can create a purchase order.');
      return;
    }
    if (!supplierId) {
      Alert.alert('Purchase order', 'Choose a supplier.');
      return;
    }
    const items = lines
      .filter((row) => row.medicine_id && Number(row.qty) > 0)
      .map((row) => ({
        medicine_id: row.medicine_id,
        qty_ordered: Number(row.qty),
        purchase_price: Number(row.purchase_price) || 0,
        mrp: Number(row.mrp) || 0,
      }));
    if (!items.length) {
      Alert.alert('Purchase order', 'Add at least one medicine line.');
      return;
    }
    let r: ReturnType<typeof api.purchaseOrders.create> | undefined;
    guard(() => {
      r = api.purchaseOrders.create({
        supplier_id: supplierId,
        items,
      });
    });
    if (!r) return;
    if (!r.ok) Alert.alert('PO failed', r.error);
    else {
      Alert.alert('PO created', r.po_no);
      setSupplierId(0);
      setLines([]);
      setPickMedId(0);
      setFormOpen(false);
      load();
    }
  };

  if (denied) return <NoAccess message={denied} />;

  return (
    <Screen style={{ flex: 1 }}>
      <ScreenHeader
        title="Purchase orders"
        subtitle={canCreate ? 'Add low-stock or any/new medicines to a PO' : 'Orders placed with suppliers'}
        actions={
          canCreate
            ? [
                {
                  label: '+ Add',
                  onPress: () => {
                    setLines([]);
                    setFormOpen(true);
                  },
                },
              ]
            : undefined
        }
      />
      {canCreate ? (
        <FormDrawer visible={formOpen} title="New purchase order" onClose={() => setFormOpen(false)}>
          <SelectField
            label="Supplier"
            valueLabel={suppliers.find((row) => row.id === supplierId)?.name}
            placeholder="Choose supplier"
            options={suppliers.map((row) => ({ id: row.id, label: row.name }))}
            onChange={setSupplierId}
          />

          <Button title={`Add all low-stock (${low.length})`} variant="secondary" onPress={addLowStock} />

          <SelectField
            label="Add existing medicine"
            valueLabel={medicines.find((row) => row.id === pickMedId)?.name}
            placeholder="Choose medicine"
            options={medicines.map((row) => ({
              id: row.id,
              label:
                typeof row.stock === 'number'
                  ? `${row.name} · stock ${row.stock}`
                  : row.name,
            }))}
            onChange={setPickMedId}
          />
          <Button title="Add medicine to PO" onPress={addPickedMedicine} />

          <Text style={styles.section}>Or create a new medicine</Text>
          <Field label="New medicine name" value={newMedName} onChangeText={setNewMedName} placeholder="e.g. Dolo 650" />
          <Field label="Unit" value={newMedUnit} onChangeText={setNewMedUnit} placeholder="strip" />
          <Button title="Create medicine + add" variant="secondary" onPress={createNewMedicine} />

          <Text style={styles.section}>PO lines ({lines.length})</Text>
          {lines.length === 0 ? <Text style={styles.meta}>No medicines added yet.</Text> : null}
          <ScrollView style={{ maxHeight: 260 }}>
            {lines.map((line) => (
              <View key={line.key} style={styles.lineCard}>
                <View style={styles.lineHead}>
                  <Text style={styles.lineTitle}>{line.name}</Text>
                  <Pressable onPress={() => setLines((prev) => prev.filter((row) => row.key !== line.key))}>
                    <Text style={styles.remove}>Remove</Text>
                  </Pressable>
                </View>
                <Field
                  label="Qty"
                  value={line.qty}
                  onChangeText={(t) =>
                    setLines((prev) =>
                      prev.map((row) => (row.key === line.key ? { ...row, qty: t.replace(/[^0-9]/g, '') } : row))
                    )
                  }
                  keyboardType="numeric"
                />
                <Field
                  label="Purchase price"
                  value={line.purchase_price}
                  onChangeText={(t) =>
                    setLines((prev) =>
                      prev.map((row) => (row.key === line.key ? { ...row, purchase_price: t } : row))
                    )
                  }
                  keyboardType="numeric"
                />
                <Field
                  label="MRP"
                  value={line.mrp}
                  onChangeText={(t) =>
                    setLines((prev) => prev.map((row) => (row.key === line.key ? { ...row, mrp: t } : row)))
                  }
                  keyboardType="numeric"
                />
              </View>
            ))}
          </ScrollView>

          <Button title="Create PO" onPress={create} />
        </FormDrawer>
      ) : null}
      <DataTable
        rows={rows.filter((row) => {
          const named =
            !supplierQuery.trim() ||
            row.supplier_name.toLowerCase().includes(supplierQuery.trim().toLowerCase());
          const open = !openOnly || row.status !== 'received';
          return named && open;
        })}
        rowKey={(row) => String(row.id)}
        empty="No POs"
        filters={
          <>
            <Field label="Supplier" value={supplierQuery} onChangeText={setSupplierQuery} />
            <Button
              title={openOnly ? 'Hiding received orders' : 'Showing every order'}
              variant="secondary"
              onPress={() => setOpenOnly((value) => !value)}
            />
          </>
        }
        columns={[
          { key: 'po', title: 'PO', width: 120, render: (row) => row.po_no },
          { key: 'supplier', title: 'Supplier', width: 150, render: (row) => row.supplier_name },
          { key: 'status', title: 'Status', width: 100, render: (row) => row.status },
        ]}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  section: {
    marginTop: spacing.md,
    marginBottom: spacing.sm,
    fontFamily: typography.fontFamilySemiBold,
    color: colors.brandDark,
    fontSize: 14,
  },
  meta: { fontSize: 12, color: colors.muted, marginBottom: spacing.sm },
  lineCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
    backgroundColor: colors.elevated,
  },
  lineHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  lineTitle: { fontFamily: typography.fontFamilySemiBold, color: colors.ink, flex: 1, paddingRight: 8 },
  remove: { color: colors.danger || '#b91c1c', fontFamily: typography.fontFamilyMedium },
});
