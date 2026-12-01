import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api } from '../api';
import { useAuthStore } from '../auth/session';
import { useScreenAccess } from '../auth/guard';
import { DataTable } from '../components/DataTable';
import { Button, Empty, Field, IconAction, NoAccess, Screen, ScreenHeader, Subtitle, Title } from '../components/ui';
import { sendSaleInvoice, shareSaleInvoice } from '../lib/invoiceFile';
import { colors } from '../theme';
import { money } from './format';

type SaleRow = { id: number; invoice_no: string; sale_date: string; total: number; status?: string; customer_name?: string };

export function SalesListScreen({ basePath }: { basePath: string }) {
  const router = useRouter();
  const { denied, guard } = useScreenAccess();
  const [rows, setRows] = useState<SaleRow[]>([]);
  const [invoiceQuery, setInvoiceQuery] = useState('');
  const [customerQuery, setCustomerQuery] = useState('');
  const [openOnly, setOpenOnly] = useState(false);

  const load = useCallback(() => {
    guard(() => setRows(api.sales.list() as SaleRow[]));
  }, [guard]);

  useEffect(() => {
    load();
  }, [load]);

  if (denied) return <NoAccess message={denied} />;

  return (
    <Screen style={{ flex: 1 }}>
      <ScreenHeader title="Sales" subtitle="Recent invoices" />
      <DataTable
        rows={rows.filter((row) => {
          const invoice = !invoiceQuery.trim() || row.invoice_no.toLowerCase().includes(invoiceQuery.trim().toLowerCase());
          const buyer = !customerQuery.trim() || (row.customer_name || 'Walk-in').toLowerCase().includes(customerQuery.trim().toLowerCase());
          const open = !openOnly || (row.status || 'posted') !== 'voided';
          return invoice && buyer && open;
        })}
        rowKey={(row) => String(row.id)}
        onPress={(row) => router.push(`${basePath}/sales/${row.id}` as never)}
        empty="No sales yet"
        filters={
          <>
            <Field label="Invoice" value={invoiceQuery} onChangeText={setInvoiceQuery} />
            <Field label="Customer" value={customerQuery} onChangeText={setCustomerQuery} />
            <Button
              title={openOnly ? 'Hiding voided bills' : 'Showing every bill'}
              variant="secondary"
              onPress={() => setOpenOnly((value) => !value)}
            />
          </>
        }
        columns={[
          { key: 'id', title: 'Id', width: 52, render: (row) => row.id, copyValue: (row) => String(row.id) },
          { key: 'invoice', title: 'Invoice', width: 140, render: (row) => row.invoice_no },
          { key: 'date', title: 'Date', width: 96, render: (row) => row.sale_date },
          { key: 'customer', title: 'Customer', width: 110, render: (row) => row.customer_name || 'Walk-in' },
          { key: 'total', title: 'Total', width: 80, render: (row) => money(row.total) },
          { key: 'status', title: 'Status', width: 72, render: (row) => row.status || 'posted' },
        ]}
      />
    </Screen>
  );
}

export function SaleDetailScreen({ adminVoid }: { adminVoid?: boolean }) {
  const { id } = useLocalSearchParams<{ id: string }>();
  const saleId = Number(id);
  const [voidReason, setVoidReason] = useState('');
  const { denied, guard } = useScreenAccess();
  const [data, setData] = useState<ReturnType<typeof api.sales.get> | null>(null);
  const role = useAuthStore((s) => s.user?.role);

  const load = useCallback(() => {
    if (!saleId) return;
    guard(() => setData(api.sales.get(saleId)));
  }, [guard, saleId]);

  useEffect(() => {
    load();
  }, [load]);

  if (denied) return <NoAccess message={denied} />;
  if (!data?.sale) return <Empty text="Sale not found" />;
  const sale = data.sale as SaleRow & { subtotal: number; tax_amount: number; discount: number };

  const voidSale = () => {
    if (role !== 'admin' && !adminVoid) return;
    let r: ReturnType<typeof api.sales.void> | undefined;
    guard(() => {
      r = api.sales.void({ id: saleId, reason: voidReason });
    });
    if (!r) return;
    if (!r.ok) Alert.alert('Void failed', r.error);
    else {
      Alert.alert('Voided');
      load();
    }
  };

  return (
    <Screen>
      <ScrollView>
        <Title>{sale.invoice_no}</Title>
        <Subtitle>
          {sale.sale_date} · {sale.status || 'posted'}
        </Subtitle>
        <Text>Subtotal {money(sale.subtotal)}</Text>
        <Text>Discount {money(sale.discount)}</Text>
        <Text>Tax {money(sale.tax_amount)}</Text>
        <Text style={styles.total}>Total {money(sale.total)}</Text>
        <DataTable
          rows={data.items as Array<{ id: number; medicine_name: string; qty: number; line_total: number }>}
          rowKey={(row) => String(row.id)}
          empty="No lines"
          pageSize={8}
          columns={[
            { key: 'name', title: 'Medicine', width: 160, render: (row) => row.medicine_name },
            { key: 'qty', title: 'Qty', width: 60, render: (row) => row.qty },
            { key: 'amount', title: 'Amount', width: 90, render: (row) => money(row.line_total) },
          ]}
        />
        <View style={styles.iconRow}>
          <IconAction
            glyph="↓"
            label="PDF"
            onPress={() => {
              shareSaleInvoice(saleId, 'save').catch((err) => {
                Alert.alert('Invoice', err instanceof Error ? err.message : 'Could not save the invoice');
              });
            }}
          />
          <IconAction
            glyph="⎙"
            label="Print"
            onPress={() => {
              shareSaleInvoice(saleId, 'print').catch((err) => {
                Alert.alert('Invoice', err instanceof Error ? err.message : 'Could not open the invoice');
              });
            }}
          />
          <IconAction
            glyph="W"
            label="WhatsApp"
            onPress={() => {
              sendSaleInvoice(saleId, 'whatsapp').catch((err) => {
                Alert.alert('WhatsApp', err instanceof Error ? err.message : 'Could not open WhatsApp');
              });
            }}
          />
          <IconAction
            glyph="✉"
            label="SMS"
            onPress={() => {
              sendSaleInvoice(saleId, 'sms').catch((err) => {
                Alert.alert('SMS', err instanceof Error ? err.message : 'Could not open the message');
              });
            }}
          />
        </View>
        {role === 'admin' && sale.status !== 'voided' ? (
          <>
            <Field label="Void reason" value={voidReason} onChangeText={setVoidReason} multiline />
            <Button title="Void sale" onPress={voidSale} variant="danger" />
          </>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  name: { fontWeight: '700', color: colors.ink },
  meta: { fontSize: 12, color: colors.muted, marginTop: 4 },
  total: { fontWeight: '800', color: colors.brand, marginTop: 6 },
  iconRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 12 },
});