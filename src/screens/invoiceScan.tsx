import { useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { api } from '../api';
import { useScreenAccess } from '../auth/guard';
import { AccessDeniedError } from '../auth/session';
import { Button, Card, DateField, Field, NoAccess, Screen, Subtitle, Title } from '../components/ui';
import { colors, radii, spacing } from '../theme';

type EditLine = {
  medicine_name: string;
  batch_no: string;
  expiry_date: string;
  qty: string;
  purchase_price: string;
  mrp: string;
  medicine_id: number | null;
};

const blankLine = (): EditLine => ({
  medicine_name: '',
  batch_no: '',
  expiry_date: '',
  qty: '1',
  purchase_price: '',
  mrp: '',
  medicine_id: null,
});

export default function InvoiceScanScreen() {
  const router = useRouter();
  const { denied, guard, caught } = useScreenAccess();
  const [medicines, setMedicines] = useState<Array<{ id: number; name: string }>>([]);
  const [scanId, setScanId] = useState<number | null>(null);
  const [imagePath, setImagePath] = useState('');
  const [dealerName, setDealerName] = useState('');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().slice(0, 10));
  const [taxPercent, setTaxPercent] = useState('0');
  const [paid, setPaid] = useState('0');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<EditLine[]>([blankLine()]);
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState('');
  const [picker, setPicker] = useState<number | null>(null);
  const [pickerQuery, setPickerQuery] = useState('');

  const loadMeds = useCallback(() => {
    guard(() => {
      setMedicines(api.medicines.list() as Array<{ id: number; name: string }>);
      const s = api.settings.getAll();
      if (s.tax_percent) setTaxPercent(s.tax_percent);
    });
  }, [guard]);

  useEffect(() => {
    loadMeds();
  }, [loadMeds]);

  const matchMedicine = (name: string): number | null => {
    const n = name.trim().toLowerCase();
    if (!n) return null;
    const exact = medicines.find((m) => m.name.toLowerCase() === n);
    if (exact) return exact.id;
    const fuzzy = medicines.find(
      (m) => m.name.toLowerCase().includes(n) || n.includes(m.name.toLowerCase())
    );
    return fuzzy?.id ?? null;
  };

  const runExtract = async (uri: string, source: 'camera' | 'file') => {
    setBusy(true);
    try {
      const saved = await api.invoiceScan.savePickedImage(uri, source);
      setImagePath(saved.image_path);
      const res = await api.invoiceScan.extract({
        image_path: saved.image_path,
        source: saved.source,
      });
      if (!res.ok || !res.id || !res.extract) {
        Alert.alert('OCR', res.error || 'Extract failed');
        return;
      }
      setScanId(res.id);
      setDealerName(res.extract.dealer_name || '');
      setInvoiceNo(res.extract.invoice_no || '');
      if (res.extract.invoice_date) setInvoiceDate(res.extract.invoice_date);
      const next = (res.extract.lines?.length ? res.extract.lines : [{}]).map((l) => {
        const name = (l as { medicine_name?: string }).medicine_name || '';
        return {
          medicine_name: name,
          batch_no: (l as { batch_no?: string }).batch_no || '',
          expiry_date: (l as { expiry_date?: string }).expiry_date || '',
          qty:
            (l as { qty?: number }).qty != null
              ? String((l as { qty?: number }).qty)
              : '1',
          purchase_price:
            (l as { purchase_price?: number }).purchase_price != null
              ? String((l as { purchase_price?: number }).purchase_price)
              : '',
          mrp:
            (l as { mrp?: number }).mrp != null
              ? String((l as { mrp?: number }).mrp)
              : '',
          medicine_id: matchMedicine(name),
        };
      });
      setLines(next.length ? next : [blankLine()]);
      setHint(
        res.skipped
          ? 'No OCR API key — edit lines manually, then confirm.'
          : 'OCR draft ready — review before confirming.'
      );
    } catch (e) {
      if (e instanceof AccessDeniedError || caught(e)) return;
      Alert.alert('OCR', e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  };

  const pickGallery = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permission', 'Gallery access is required');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.85,
    });
    if (result.canceled || !result.assets[0]?.uri) return;
    await runExtract(result.assets[0].uri, 'file');
  };

  const pickCamera = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permission', 'Camera access is required');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ quality: 0.85 });
    if (result.canceled || !result.assets[0]?.uri) return;
    await runExtract(result.assets[0].uri, 'camera');
  };

  const updateLine = (index: number, patch: Partial<EditLine>) => {
    setLines((rows) =>
      rows.map((r, i) => {
        if (i !== index) return r;
        const next = { ...r, ...patch };
        if (patch.medicine_name != null) next.medicine_id = matchMedicine(patch.medicine_name);
        return next;
      })
    );
  };

  const onConfirm = () => {
    if (!scanId) {
      Alert.alert('Scan', 'Take a photo, pick from the gallery, or choose Enter without photo first');
      return;
    }
    setBusy(true);
    try {
      let res: ReturnType<typeof api.invoiceScan.confirm> | undefined;
      guard(() => {
        res = api.invoiceScan.confirm({
        scan_id: scanId,
        dealer_name: dealerName,
        invoice_no: invoiceNo || undefined,
        invoice_date: invoiceDate,
        tax_percent: Number(taxPercent) || 0,
        paid: Number(paid) || 0,
        notes: notes || undefined,
        lines: lines.map((l) => ({
          medicine_name: l.medicine_name,
          batch_no: l.batch_no || undefined,
          expiry_date: l.expiry_date || undefined,
          qty: l.qty === '' ? undefined : Number(l.qty),
          purchase_price: l.purchase_price === '' ? undefined : Number(l.purchase_price),
          mrp: l.mrp === '' ? undefined : Number(l.mrp),
          medicine_id: l.medicine_id,
        })),
      });
      });
      if (!res) return;
      if (!res.ok) {
        Alert.alert('Confirm', res.error || 'Failed');
        return;
      }
      Alert.alert('Purchase created', res.invoice_no || `ID ${res.id}`);
      router.back();
    } finally {
      setBusy(false);
    }
  };

  const onDiscard = () => {
    let ok = !scanId;
    if (scanId) {
      guard(() => {
        api.invoiceScan.discard(scanId);
        ok = true;
      });
    }
    if (ok) router.back();
  };

  const startManual = () => {
    if (scanId) return;
    let res: ReturnType<typeof api.invoiceScan.startManual> | undefined;
    guard(() => {
      res = api.invoiceScan.startManual();
    });
    if (!res) return;
    setScanId(res.id);
    setHint('Manual invoice — fill the lines, then confirm. Same fields as the desktop form.');
  };

  const filteredMeds = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return medicines;
    return medicines.filter((m) => m.name.toLowerCase().includes(q));
  }, [medicines, pickerQuery]);

  const chooseMedicine = (id: number | null, name?: string) => {
    if (picker == null) return;
    updateLine(picker, {
      medicine_id: id,
      ...(name != null ? { medicine_name: name } : {}),
    });
    setPicker(null);
    setPickerQuery('');
  };

  if (denied) return <NoAccess message={denied} />;

  return (
    <Screen style={styles.screen}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <Title>Scan invoice</Title>
          <Subtitle>Photo or file, then review and confirm as a purchase</Subtitle>
          <Card>
            <View style={styles.row}>
              <Button title="Camera" onPress={pickCamera} disabled={busy} style={styles.rowBtn} />
              <Button
                title="Gallery"
                onPress={pickGallery}
                variant="secondary"
                disabled={busy}
                style={styles.rowBtn}
              />
            </View>
            <Button
              title="Enter without photo"
              variant="secondary"
              onPress={startManual}
              disabled={busy || !!scanId}
              style={styles.fullBtn}
            />
            {!!hint && <Text style={styles.hint}>{hint}</Text>}
            {!!imagePath && <Text style={styles.meta}>Saved: {imagePath}</Text>}
          </Card>
          <Card>
            <Field
              label="Dealer / supplier"
              value={dealerName}
              onChangeText={setDealerName}
              placeholder="Matched or created on confirm"
            />
            <Field label="Invoice no" value={invoiceNo} onChangeText={setInvoiceNo} />
            <DateField label="Invoice date" value={invoiceDate} onChange={setInvoiceDate} />
            <View style={styles.pair}>
              <View style={styles.pairItem}>
                <Field label="Tax %" value={taxPercent} onChangeText={setTaxPercent} keyboardType="numeric" />
              </View>
              <View style={styles.pairItem}>
                <Field label="Paid now" value={paid} onChangeText={setPaid} keyboardType="numeric" />
              </View>
            </View>
            <Field label="Notes" value={notes} onChangeText={setNotes} placeholder="Optional" />
          </Card>
          {lines.map((line, idx) => (
            <Card key={idx}>
              <Text style={styles.lineTitle}>Line {idx + 1}</Text>
              <Field
                label="Medicine"
                value={line.medicine_name}
                onChangeText={(t) => updateLine(idx, { medicine_name: t })}
                placeholder="Name on the invoice"
              />
              <Text style={styles.catalogLabel}>Catalog match</Text>
              <Pressable style={styles.catalog} onPress={() => setPicker(idx)}>
                <Text style={line.medicine_id ? styles.catalogValue : styles.catalogPlaceholder}>
                  {line.medicine_id
                    ? medicines.find((m) => m.id === line.medicine_id)?.name || `Medicine #${line.medicine_id}`
                    : 'Create new on confirm'}
                </Text>
                <Text style={styles.chevron}>›</Text>
              </Pressable>
              <Field
                label="Batch"
                value={line.batch_no}
                onChangeText={(t) => updateLine(idx, { batch_no: t })}
              />
              <DateField
                label="Expiry"
                value={line.expiry_date}
                onChange={(t) => updateLine(idx, { expiry_date: t })}
              />
              <View style={styles.pair}>
                <View style={styles.pairItem}>
                  <Field
                    label="Qty"
                    value={line.qty}
                    onChangeText={(t) => updateLine(idx, { qty: t })}
                    keyboardType="numeric"
                  />
                </View>
                <View style={styles.pairItem}>
                  <Field
                    label="Purchase price"
                    value={line.purchase_price}
                    onChangeText={(t) => updateLine(idx, { purchase_price: t })}
                    keyboardType="numeric"
                  />
                </View>
              </View>
              <Field
                label="MRP"
                value={line.mrp}
                onChangeText={(t) => updateLine(idx, { mrp: t })}
                keyboardType="numeric"
              />
              <Button
                title="Remove line"
                variant="ghost"
                disabled={lines.length <= 1}
                onPress={() => setLines((rows) => rows.filter((_, i) => i !== idx))}
                style={styles.fullBtn}
              />
            </Card>
          ))}
          <View style={styles.actions}>
            <Button
              title="Add line"
              variant="secondary"
              onPress={() => setLines((r) => [...r, blankLine()])}
              style={styles.fullBtn}
            />
            <Button
              title="Confirm → Purchase"
              onPress={onConfirm}
              disabled={busy || !scanId}
              style={styles.fullBtn}
            />
            <Button title="Discard" variant="danger" onPress={onDiscard} disabled={busy} style={styles.fullBtn} />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      <Modal visible={picker != null} animationType="slide" transparent onRequestClose={() => setPicker(null)}>
        <Pressable style={styles.backdrop} onPress={() => setPicker(null)}>
          <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
            <Text style={styles.sheetTitle}>Catalog match</Text>
            <TextInput
              value={pickerQuery}
              onChangeText={setPickerQuery}
              placeholder="Search medicines"
              placeholderTextColor={colors.muted}
              style={styles.search}
            />
            <Pressable style={styles.sheetRow} onPress={() => chooseMedicine(null)}>
              <Text style={styles.sheetRowText}>Create new on confirm</Text>
            </Pressable>
            <FlatList
              data={filteredMeds}
              keyExtractor={(item) => String(item.id)}
              keyboardShouldPersistTaps="handled"
              style={{ maxHeight: 360 }}
              renderItem={({ item }) => (
                <Pressable style={styles.sheetRow} onPress={() => chooseMedicine(item.id, item.name)}>
                  <Text style={styles.sheetRowText}>{item.name}</Text>
                </Pressable>
              )}
              ListEmptyComponent={<Text style={styles.meta}>No medicines match.</Text>}
            />
          </Pressable>
        </Pressable>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: 0 },
  scroll: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: 96,
  },
  row: { flexDirection: 'row', gap: spacing.sm },
  rowBtn: { flex: 1, marginBottom: 0 },
  fullBtn: { marginBottom: 0 },
  pair: { flexDirection: 'row', gap: spacing.md },
  pairItem: { flex: 1 },
  hint: { marginTop: spacing.sm, color: colors.brandDark, fontWeight: '600', lineHeight: 20 },
  meta: { marginTop: spacing.sm, color: colors.muted, fontSize: 12, lineHeight: 18 },
  lineTitle: { fontWeight: '700', color: colors.ink, marginBottom: spacing.sm, fontSize: 16 },
  catalogLabel: { color: colors.muted, fontSize: 11, fontWeight: '500', marginBottom: 6 },
  catalog: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.sm,
    backgroundColor: colors.white,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  catalogValue: { color: colors.ink, fontSize: 14, flex: 1 },
  catalogPlaceholder: { color: colors.muted, fontSize: 14, flex: 1 },
  chevron: { color: colors.muted, fontSize: 22, marginLeft: 8 },
  actions: {
    gap: spacing.sm,
    marginTop: spacing.xs,
    marginBottom: spacing.md,
  },
  backdrop: { flex: 1, backgroundColor: 'rgba(15, 40, 30, 0.35)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.elevated,
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xl,
    maxHeight: '80%',
  },
  sheetTitle: { fontSize: 18, fontWeight: '600', color: colors.ink, marginBottom: spacing.md },
  search: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.sm,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: spacing.sm,
    color: colors.ink,
    backgroundColor: colors.white,
  },
  sheetRow: {
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  sheetRowText: { color: colors.ink, fontSize: 15 },
});
