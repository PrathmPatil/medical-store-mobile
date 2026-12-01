import { useCallback, useEffect, useState } from 'react';
import { Alert, Dimensions, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from '../api';
import { sendSaleInvoice, shareSaleInvoice } from '../lib/invoiceFile';
import { useScreenAccess } from '../auth/guard';
import { DataTable } from '../components/DataTable';
import { Badge, Button, Field, IconAction, KeyboardScroll, NoAccess, Screen, useKeyboardInset } from '../components/ui';
import { colors, radii, spacing, typography } from '../theme';
import { money } from './format';

type StockRow = {
  batch_id: number;
  medicine_id: number;
  name: string;
  batch_no: string;
  mrp: number;
  qty: number;
};

type CartLine = StockRow & { cartQty: number };

type CustomerPick = { id: number; name: string; phone?: string };

type PostedSale = { id: number; invoiceNo: string; total: number };

export default function BillingScreen() {
  const { denied, guard } = useScreenAccess();
  const [search, setSearch] = useState('');
  const [inStockOnly, setInStockOnly] = useState(true);
  const [stock, setStock] = useState<StockRow[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [tax, setTax] = useState('12');
  const [discount, setDiscount] = useState('0');
  const [paid, setPaid] = useState('');
  const [cartOpen, setCartOpen] = useState(false);
  const [customer, setCustomer] = useState<CustomerPick | null>(null);
  const [customerNote, setCustomerNote] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [customerQuery, setCustomerQuery] = useState('');
  const [customers, setCustomers] = useState<CustomerPick[]>([]);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [addingCustomer, setAddingCustomer] = useState(false);
  const [posted, setPosted] = useState<PostedSale | null>(null);
  const keyboardInset = useKeyboardInset();

  const runSearch = useCallback(() => {
    if (!search.trim()) return;
    guard(() => setStock(api.sales.searchStock(search) as StockRow[]));
  }, [guard, search]);

  useEffect(() => {
    if (search.trim().length >= 2) runSearch();
  }, [search, runSearch]);

  const openCustomers = () => {
    guard(() => setCustomers(api.customers.list() as CustomerPick[]));
    setCustomerQuery('');
    setNewName('');
    setNewPhone('');
    setAddingCustomer(false);
    setPickerOpen(true);
  };

  const chooseCustomer = (row: CustomerPick | null) => {
    setCustomer(row);
    setPickerOpen(false);
    if (!row) {
      setCustomerNote('');
      return;
    }
    guard(() => {
      const detail = api.customers.profile(row.id) as unknown as {
        due: number;
        sales: Array<{ invoice_no: string; items?: Array<{ medicine_name?: string; qty: number }> }>;
      };
      const dueText = Number(detail.due) > 0 ? `Due ${money(Number(detail.due))}` : 'No dues';
      const last = detail.sales?.[0];
      const meds = (last?.items || []).map((line) => `${line.medicine_name || 'Medicine'} x${line.qty}`).join(', ');
      setCustomerNote(last ? `${dueText} · Last bill ${last.invoice_no}: ${meds || 'no lines'}` : `${dueText} · No previous bills`);
    });
  };

  const addCustomerToBill = () => {
    const name = (newName || customerQuery).trim();
    if (!name) {
      Alert.alert('Name required', 'Enter the customer name.');
      return;
    }
    let created: ReturnType<typeof api.customers.create> | undefined;
    guard(() => {
      created = api.customers.create({ name, phone: newPhone.trim() || undefined });
    });
    if (!created?.ok || !created.id) {
      Alert.alert('Customer', 'Could not add this customer.');
      return;
    }
    setCustomer({ id: Number(created.id), name, phone: newPhone.trim() || undefined });
    setCustomerNote('No dues · No previous bills');
    setPickerOpen(false);
  };

  const addToCart = (row: StockRow) => {
    setPosted(null);
    setCartOpen(true);
    setCart((prev) => {
      const i = prev.findIndex((x) => x.batch_id === row.batch_id);
      if (i >= 0) {
        const next = [...prev];
        next[i] = { ...next[i], cartQty: Math.min(next[i].cartQty + 1, row.qty) };
        return next;
      }
      return [...prev, { ...row, cartQty: 1 }];
    });
  };

  const bump = (batchId: number, delta: number) => {
    setCart((prev) =>
      prev
        .map((l) =>
          l.batch_id === batchId
            ? { ...l, cartQty: Math.max(0, Math.min(l.qty, l.cartQty + delta)) }
            : l
        )
        .filter((l) => l.cartQty > 0)
    );
  };

  const subtotal = cart.reduce((s, l) => s + l.cartQty * l.mrp, 0);
  const disc = Number(discount) || 0;
  const taxable = Math.max(0, subtotal - disc);
  const taxPct = Number(tax) || 0;
  const taxAmt = (taxable * taxPct) / 100;
  const total = taxable + taxAmt;
  const items = cart.reduce((s, l) => s + l.cartQty, 0);

  const complete = () => {
    if (!cart.length) {
      Alert.alert('Cart empty', 'Add items first');
      return;
    }
    const received = paid.trim() === '' ? total : Number(paid);
    if (!Number.isFinite(received) || received < 0) {
      Alert.alert('Amount', 'Enter how much was received.');
      return;
    }
    const dueNow = Math.max(0, total - received);
    if (dueNow > 0.009 && !customer) {
      Alert.alert('Customer required', 'Select a customer before leaving part of this bill due.');
      return;
    }
    let result: ReturnType<typeof api.sales.create> | undefined;
    guard(() => {
      result = api.sales.create({
        customer_id: customer?.id ?? null,
        discount: disc,
        tax_percent: taxPct,
        paid: received,
        payment_method: 'cash',
        items: cart.map((l) => ({
          batch_id: l.batch_id,
          medicine_id: l.medicine_id,
          qty: l.cartQty,
          mrp: l.mrp,
        })),
      });
    });
    if (!result) return;
    if (!result.ok) {
      Alert.alert('Sale failed', result.error);
      return;
    }
    setPosted({ id: Number(result.id), invoiceNo: result.invoice_no, total: result.total });
    setCart([]);
    setCartOpen(false);
    setCustomer(null);
    setCustomerNote('');
    setStock([]);
    setSearch('');
    setPaid('');
  };

  const share = (mode: 'save' | 'print') => {
    if (!posted) return;
    shareSaleInvoice(posted.id, mode).catch((err) => {
      Alert.alert('Invoice', err instanceof Error ? err.message : 'Could not open the invoice');
    });
  };

  const send = (channel: 'whatsapp' | 'sms') => {
    if (!posted) return;
    sendSaleInvoice(posted.id, channel).catch((err) => {
      Alert.alert(channel === 'whatsapp' ? 'WhatsApp' : 'SMS', err instanceof Error ? err.message : 'Could not open the message');
    });
  };

  const matches = customers.filter((row) => {
    const q = customerQuery.trim().toLowerCase();
    if (!q) return true;
    return row.name.toLowerCase().includes(q) || (row.phone || '').includes(q);
  });

  if (denied) return <NoAccess message={denied} />;

  return (
    <Screen style={styles.flex}>
      <Text style={styles.heading}>POS Billing</Text>
      <Text style={styles.sub}>Choose the customer, then search medicines</Text>

      <Pressable style={styles.customerBar} onPress={openCustomers}>
        <View style={{ flex: 1 }}>
          <Text style={styles.name}>{customer ? customer.name : 'Walk-in customer'}</Text>
          <Text style={styles.meta}>
            {customer ? customerNote || customer.phone || 'No previous bills' : 'Tap to select or add a customer'}
          </Text>
        </View>
        <Text style={styles.chevron}>▾</Text>
      </Pressable>

      <Field label="Search" value={search} onChangeText={setSearch} placeholder="Medicine name or barcode" />

      <DataTable
        rows={stock.filter((row) => !inStockOnly || Number(row.qty) > 0)}
        rowKey={(row) => String(row.batch_id)}
        empty="Search to find sellable batches"
        filters={
          <>
            <Field label="Medicine or barcode" value={search} onChangeText={setSearch} />
            <Button
              title={inStockOnly ? 'In stock only' : 'Including zero stock'}
              variant="secondary"
              onPress={() => setInStockOnly((value) => !value)}
            />
          </>
        }
        columns={[
          { key: 'name', title: 'Medicine', width: 150, render: (row) => row.name },
          { key: 'qty', title: 'Stock', width: 64, render: (row) => row.qty },
          { key: 'mrp', title: 'MRP', width: 72, render: (row) => money(row.mrp) },
          {
            key: 'add',
            title: '',
            width: 56,
            render: (row) => (
              <Pressable style={styles.addBtn} onPress={() => addToCart(row)}>
                <Text style={styles.addBtnText}>+</Text>
              </Pressable>
            ),
          },
        ]}
      />

      {posted ? (
        <View style={styles.cartBox}>
          <Text style={styles.cartTitle}>
            Invoice {posted.invoiceNo} · {money(posted.total)}
          </Text>
          <View style={styles.iconRow}>
            <IconAction glyph="↓" label="PDF" onPress={() => share('save')} />
            <IconAction glyph="⎙" label="Print" onPress={() => share('print')} />
            <IconAction glyph="W" label="WhatsApp" onPress={() => send('whatsapp')} />
            <IconAction glyph="✉" label="SMS" onPress={() => send('sms')} />
            <IconAction glyph="+" label="New" onPress={() => setPosted(null)} />
          </View>
        </View>
      ) : null}

      {cart.length > 0 ? (
        <View style={styles.cartBox}>
          <Pressable style={styles.cartHead} onPress={() => setCartOpen((open) => !open)}>
            <Text style={styles.cartTitle}>
              {cartOpen ? '▾' : '▸'} Selected medicines
            </Text>
            <Badge text={`${items} · ${money(total)}`} tone="ok" />
          </Pressable>
          {cartOpen ? (
            <>
              {cart.map((l) => (
                <View key={l.batch_id} style={styles.cartLine}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cartName}>{l.name}</Text>
                    <Text style={styles.meta}>{money(l.mrp)} each</Text>
                  </View>
                  <View style={styles.qtyRow}>
                    <Pressable style={styles.qtyBtn} onPress={() => bump(l.batch_id, -1)}>
                      <Text style={styles.qtyBtnText}>−</Text>
                    </Pressable>
                    <Text style={styles.qty}>{l.cartQty}</Text>
                    <Pressable style={styles.qtyBtn} onPress={() => bump(l.batch_id, 1)}>
                      <Text style={styles.qtyBtnText}>+</Text>
                    </Pressable>
                  </View>
                </View>
              ))}
              <View style={styles.grid2}>
                <View style={{ flex: 1 }}>
                  <Field label="Discount" value={discount} onChangeText={setDiscount} keyboardType="numeric" />
                </View>
                <View style={{ flex: 1 }}>
                  <Field label="Tax %" value={tax} onChangeText={setTax} keyboardType="numeric" />
                </View>
              </View>
              <Field
                label="Received now"
                value={paid}
                onChangeText={setPaid}
                keyboardType="numeric"
                placeholder={total.toFixed(2)}
              />
              <Text style={styles.totalLabel}>
                Subtotal {money(subtotal)} · Tax {money(taxAmt)} · Due{' '}
                {money(Math.max(0, total - (paid.trim() === '' ? total : Number(paid) || 0)))}
              </Text>
            </>
          ) : (
            <Text style={styles.totalLabel}>Tap Selected medicines to edit qty, discount, and tax</Text>
          )}
          <Text style={styles.total}>Total {money(total)}</Text>
          <Button title="Complete Sale" onPress={complete} />
        </View>
      ) : (
        <View style={styles.hintBox}>
          <Text style={styles.hintTitle}>How to complete a sale</Text>
          <Text style={styles.hintText}>1. Search a medicine and tap + to add it</Text>
          <Text style={styles.hintText}>2. Complete Sale appears here with the bill total</Text>
          <Text style={styles.hintText}>3. Tap Complete Sale to save the invoice</Text>
        </View>
      )}

      <Modal visible={pickerOpen} transparent animationType="slide" onRequestClose={() => setPickerOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setPickerOpen(false)}>
          <Pressable
            style={[
              styles.sheet,
              keyboardInset > 0 && {
                marginBottom: keyboardInset,
                height: Dimensions.get('window').height - keyboardInset - 24,
              },
            ]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={styles.cartHead}>
              <Text style={styles.cartTitle}>Customer for this bill</Text>
              {addingCustomer ? null : (
                <Pressable
                  accessibilityLabel="Add customer"
                  onPress={() => setAddingCustomer(true)}
                  style={styles.miniAdd}
                >
                  <Text style={styles.miniAddGlyph}>+</Text>
                </Pressable>
              )}
            </View>
            <KeyboardScroll style={{ flexGrow: 1, maxHeight: Dimensions.get('window').height - keyboardInset - 160 }}>
            {addingCustomer ? null : (
              <>
                <IconAction glyph="→" label="Walk-in" onPress={() => chooseCustomer(null)} />
                <Field label="Search" value={customerQuery} onChangeText={setCustomerQuery} placeholder="Name or phone" />
                <DataTable
                  rows={matches}
                  rowKey={(row) => String(row.id)}
                  onPress={(item) => chooseCustomer(item)}
                  empty="No matching customer"
                  pageSize={5}
                  filters={<Field label="Search" value={customerQuery} onChangeText={setCustomerQuery} placeholder="Name or phone" />}
                  columns={[
                    { key: 'name', title: 'Name', width: 140, render: (row) => row.name },
                    { key: 'phone', title: 'Phone', width: 110, render: (row) => row.phone || '—' },
                    {
                      key: 'due',
                      title: 'Due',
                      width: 80,
                      render: (row) => {
                        const due = Number((row as { due?: number }).due || 0);
                        return due > 0 ? money(due) : '—';
                      },
                    },
                  ]}
                />
              </>
            )}
            {addingCustomer ? (
              <>
                <Text style={styles.cartTitle}>New customer on this bill</Text>
                <Field label="Name" value={newName} onChangeText={setNewName} placeholder={customerQuery || 'Customer name'} />
                <Field label="Phone" value={newPhone} onChangeText={setNewPhone} keyboardType="phone-pad" placeholder="For WhatsApp or SMS" />
                <Button title="Add and select" onPress={addCustomerToBill} />
                <Button title="Back to list" variant="ghost" onPress={() => setAddingCustomer(false)} />
              </>
            ) : null}
            </KeyboardScroll>
          </Pressable>
        </Pressable>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  heading: {
    fontFamily: typography.fontFamilyBold,
    fontSize: typography.h1.fontSize,
    color: colors.ink,
  },
  sub: {
    fontFamily: typography.fontFamily,
    fontSize: typography.bodySm.fontSize,
    color: colors.muted,
    marginBottom: spacing.sm,
    marginTop: 2,
  },
  list: { flex: 1 },
  stockCard: { marginBottom: spacing.sm, padding: spacing.md },
  stockRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  name: { fontFamily: typography.fontFamilySemiBold, color: colors.ink, fontSize: 15 },
  meta: { fontFamily: typography.fontFamily, fontSize: 12, color: colors.muted, marginTop: 2 },
  price: {
    fontFamily: typography.fontFamilyBold,
    color: colors.brand,
    marginTop: 4,
    fontSize: 15,
  },
  addBtn: {
    width: 40,
    height: 40,
    borderRadius: radii.pill,
    backgroundColor: colors.brand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addBtnText: { color: '#fff', fontSize: 24, fontFamily: typography.fontFamilyBold, lineHeight: 28 },
  cartBox: {
    borderTopWidth: 1,
    borderColor: colors.border,
    paddingTop: spacing.md,
    marginTop: spacing.sm,
    backgroundColor: colors.elevated,
    marginHorizontal: -spacing.lg,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  iconRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
  },
  miniAdd: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.brand,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.sm,
  },
  miniAddGlyph: { color: colors.white, fontSize: 20, fontFamily: typography.fontFamilyBold, lineHeight: 22 },
  cartHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  cartTitle: {
    fontFamily: typography.fontFamilySemiBold,
    fontSize: typography.h4.fontSize,
    color: colors.ink,
  },
  cartLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  cartName: { fontFamily: typography.fontFamilyMedium, color: colors.ink, fontSize: 14 },
  qtyRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  qtyBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: colors.brandSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qtyBtnText: { fontFamily: typography.fontFamilyBold, color: colors.brandDark, fontSize: 16 },
  qty: { fontFamily: typography.fontFamilySemiBold, minWidth: 18, textAlign: 'center' },
  grid2: { flexDirection: 'row', gap: spacing.sm },
  totalLabel: {
    fontFamily: typography.fontFamily,
    fontSize: 12,
    color: colors.muted,
    marginBottom: 2,
  },
  total: {
    fontFamily: typography.fontFamilyBold,
    fontSize: 20,
    color: colors.brand,
    marginBottom: spacing.sm,
  },
  hintBox: {
    borderTopWidth: 1,
    borderColor: colors.border,
    paddingTop: spacing.md,
    marginTop: spacing.sm,
    backgroundColor: colors.elevated,
    marginHorizontal: -spacing.lg,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  hintTitle: {
    fontFamily: typography.fontFamilySemiBold,
    fontSize: typography.h4.fontSize,
    color: colors.ink,
    marginBottom: spacing.xs,
  },
  hintText: {
    fontFamily: typography.fontFamily,
    fontSize: 13,
    color: colors.muted,
    marginBottom: 2,
  },
  customerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.elevated,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginBottom: spacing.sm,
  },
  chevron: { color: colors.brand, fontSize: 18, fontFamily: typography.fontFamilyBold },
  backdrop: { flex: 1, backgroundColor: 'rgba(15, 40, 30, 0.35)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.elevated,
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
    padding: spacing.lg,
    maxHeight: '85%',
  },
  customerRow: {
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
});
