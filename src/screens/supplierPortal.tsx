import { useCallback, useEffect, useState } from 'react';
import { Alert, ScrollView } from 'react-native';
import { api } from '../api';
import { useScreenAccess } from '../auth/guard';
import { DataTable } from '../components/DataTable';
import { Button, Empty, Field, NoAccess, Screen, Subtitle, Title } from '../components/ui';
import { money } from './format';

export function SupplierHomeScreen() {
  const { denied, guard } = useScreenAccess();
  const [summary, setSummary] = useState<ReturnType<typeof api.supplierPortal.summary> | null>(null);

  useEffect(() => {
    guard(() => setSummary(api.supplierPortal.summary()));
  }, [guard]);

  const s = summary?.supplier as { name?: string } | undefined;

  if (denied) return <NoAccess message={denied} />;

  return (
    <Screen>
      <ScrollView>
        <Title>Supplier home</Title>
        <Subtitle>{s?.name || 'Your organization'}</Subtitle>
        {summary ? (
          <DataTable
            rows={[
              { label: 'Purchases', value: `${summary.purchases.count} · ${money(summary.purchases.total)}` },
              { label: 'Unread chat', value: String(summary.unread) },
            ]}
            rowKey={(row) => row.label}
            pageSize={4}
            columns={[
              { key: 'label', title: 'Item', width: 140, render: (row) => row.label },
              { key: 'value', title: 'Value', width: 160, render: (row) => row.value },
            ]}
          />
        ) : (
          <Empty text="Link a supplier user to view summary" />
        )}
      </ScrollView>
    </Screen>
  );
}

export function SupplierPurchasesScreen() {
  const { denied, guard } = useScreenAccess();
  const [rows, setRows] = useState<Array<{ id: number; invoice_no: string; total: number; purchase_date: string }>>([]);
  const load = useCallback(() => {
    guard(() => setRows(api.supplierPortal.purchases() as typeof rows));
  }, [guard]);
  useEffect(() => {
    load();
  }, [load]);
  if (denied) return <NoAccess message={denied} />;

  return (
    <Screen style={{ flex: 1 }}>
      <Title>Your purchases</Title>
      <DataTable
        rows={rows}
        rowKey={(row) => String(row.id)}
        empty="No purchases"
        columns={[
          { key: 'invoice', title: 'Invoice', width: 140, render: (row) => row.invoice_no },
          { key: 'date', title: 'Date', width: 110, render: (row) => row.purchase_date },
          { key: 'total', title: 'Total', width: 90, render: (row) => money(row.total) },
        ]}
      />
    </Screen>
  );
}

export function SupplierBalanceScreen() {
  const { denied, guard } = useScreenAccess();
  const [rows, setRows] = useState<Array<{ id: number; amount: number; paid_at: string }>>([]);
  useEffect(() => {
    guard(() => setRows(api.supplierPortal.payments() as typeof rows));
  }, [guard]);
  if (denied) return <NoAccess message={denied} />;
  return (
    <Screen style={{ flex: 1 }}>
      <Title>Payments</Title>
      <DataTable
        rows={rows}
        rowKey={(row) => String(row.id)}
        empty="No payments"
        columns={[
          { key: 'amount', title: 'Amount', width: 120, render: (row) => money(row.amount) },
          { key: 'date', title: 'Paid', width: 140, render: (row) => row.paid_at },
        ]}
      />
    </Screen>
  );
}

export function SupplierCustomersScreen() {
  const { denied, guard } = useScreenAccess();
  const [rows, setRows] = useState<Array<{ id: number; name: string; kind: string }>>([]);
  const [name, setName] = useState('');
  const [kind, setKind] = useState('loose');

  const load = useCallback(() => {
    guard(() => setRows(api.supplierPortal.customers.list() as typeof rows));
  }, [guard]);

  useEffect(() => {
    load();
  }, [load]);

  const create = () => {
    let r: ReturnType<typeof api.supplierPortal.customers.create> | undefined;
    guard(() => {
      r = api.supplierPortal.customers.create({
        name,
        kind: kind as 'loose' | 'store',
      });
    });
    if (!r) return;
    if (!r.ok) Alert.alert('Failed', r.error);
    else {
      setName('');
      load();
    }
  };

  if (denied) return <NoAccess message={denied} />;

  return (
    <Screen style={{ flex: 1 }}>
      <Title>Customers</Title>
      <Field label="Name" value={name} onChangeText={setName} />
      <Field label="Kind (loose/store)" value={kind} onChangeText={setKind} />
      <Button title="Add" onPress={create} />
      <DataTable
        rows={rows}
        rowKey={(row) => String(row.id)}
        empty="No customers"
        columns={[
          { key: 'name', title: 'Name', width: 160, render: (row) => row.name },
          { key: 'kind', title: 'Kind', width: 100, render: (row) => row.kind },
        ]}
      />
    </Screen>
  );
}