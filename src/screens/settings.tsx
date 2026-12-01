import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api } from '../api';
import {
  getLocalTenant,
  joinMedicalShop,
  registerMedicalShop,
  runOnlineSyncCycle,
  updateCloudSettings,
  useRuntimeStore,
} from '../cloud/sync';
import { useScreenAccess } from '../auth/guard';
import { DataTable } from '../components/DataTable';
import { Button, Card, Field, FormDrawer, NoAccess, Screen, Subtitle, Title } from '../components/ui';
import { colors, typography } from '../theme';

type StaffRow = {
  id: number;
  username: string;
  full_name: string;
  role: string;
  active: number;
};

const ROLE_LABEL: Record<string, string> = {
  admin: 'Admin',
  shop: 'Counter',
  pharmacist: 'Pharmacist',
  inventory: 'Inventory',
  accountant: 'Accountant',
  delivery: 'Delivery',
  supplier: 'Supplier',
};

export default function SettingsScreen() {
  const { denied, guard } = useScreenAccess();
  const status = useRuntimeStore((s) => s.status);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [syncOn, setSyncOn] = useState(false);
  const [shopCode, setShopCode] = useState('');
  const [boundShopCode, setBoundShopCode] = useState('');
  const [userName, setUserName] = useState('');
  const [userPass, setUserPass] = useState('');
  const [userRole, setUserRole] = useState('shop');
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [userOpen, setUserOpen] = useState(false);
  const [staffQuery, setStaffQuery] = useState('');
  const [roleQuery, setRoleQuery] = useState('');

  const load = useCallback(() => {
    guard(() => {
      setSettings(api.settings.getAll());
      setStaff(api.users.list() as StaffRow[]);
    });
    const tenant = getLocalTenant();
    setBoundShopCode(tenant?.shop_code || '');
    setSyncOn(Boolean(status.syncEnabled));
  }, [guard, status.syncEnabled]);

  useEffect(() => {
    load();
  }, [load]);

  const saveShop = () => {
    const ocrKey = settings.ocr_api_key?.startsWith('••••')
      ? '__SECRET_UNCHANGED__'
      : settings.ocr_api_key || '';
    let saved = false;
    guard(() => {
      api.settings.update({
        shop_name: settings.shop_name || '',
        shop_address: settings.shop_address || '',
        shop_phone: settings.shop_phone || '',
        shop_gstin: settings.shop_gstin || '',
        tax_percent: settings.tax_percent || '12',
        ocr_api_base_url: settings.ocr_api_base_url || 'https://api.openai.com/v1',
        ocr_api_key: ocrKey,
        ocr_model: settings.ocr_model || 'gpt-4o-mini',
      });
      saved = true;
    });
    if (!saved) return;
    Alert.alert('Settings saved', 'OCR key is encrypted at rest');
    load();
  };

  const saveCloud = () => {
    updateCloudSettings({ sync_enabled: syncOn });
    load();
    Alert.alert('Cloud settings updated');
  };

  const syncNow = async () => {
    const r = await runOnlineSyncCycle('manual');
    if (!r.ok) Alert.alert('Sync', r.error);
    else Alert.alert('Sync', 'Cycle finished');
  };

  const createUser = () => {
    if (userName.trim().length < 3) {
      Alert.alert('Username', 'Use at least 3 characters.');
      return;
    }
    if (userPass.trim().length < 4) {
      Alert.alert('Password', 'Use at least 4 characters.');
      return;
    }
    let r: ReturnType<typeof api.users.create> | undefined;
    guard(() => {
      r = api.users.create({
        username: userName.trim(),
        password: userPass,
        full_name: userName.trim(),
        role: userRole.trim() || 'shop',
      });
    });
    if (!r) return;
    if (!r.ok) Alert.alert('User', r.error);
    else {
      const createdUser = userName.trim();
      const createdPass = userPass;
      const createdRole = ROLE_LABEL[userRole.trim()] || userRole.trim() || 'Counter';
      setUserName('');
      setUserPass('');
      setUserOpen(false);
      load();
      Alert.alert(
        'Counter login ready',
        `Username: ${createdUser}\nPassword: ${createdPass}\nRole: ${createdRole}\n\nOn that counter device: Join with shop code ${boundShopCode || '(register this shop first)'}, then sign in with these credentials.`
      );
    }
  };

  const set = (k: string, v: string) => setSettings((s) => ({ ...s, [k]: v }));

  if (denied) return <NoAccess message={denied} />;

  return (
    <Screen>
      <ScrollView>
        <Title>Settings</Title>
        <Subtitle>Shop profile, cloud shop code, counter logins</Subtitle>

        <Card>
          <Field label="Shop name" value={settings.shop_name || ''} onChangeText={(t) => set('shop_name', t)} />
          <Field label="Address" value={settings.shop_address || ''} onChangeText={(t) => set('shop_address', t)} />
          <Field label="Phone" value={settings.shop_phone || ''} onChangeText={(t) => set('shop_phone', t)} />
          <Field label="GSTIN" value={settings.shop_gstin || ''} onChangeText={(t) => set('shop_gstin', t)} />
          <Field label="Tax %" value={settings.tax_percent || ''} onChangeText={(t) => set('tax_percent', t)} />
          <Button title="Save shop" onPress={saveShop} />
        </Card>

        <Card>
          <Text style={styles.h}>1) Medical owner — connect this shop</Text>
          <Text style={styles.help}>
            Application owner creates your shop. On this admin device either register once, or join with the shop
            code they gave you. Only devices that join this shop can sync this medical data.
          </Text>
          {boundShopCode ? (
            <View style={styles.codeBox}>
              <Text style={styles.codeLabel}>Your shop code</Text>
              <Text style={styles.codeValue}>{boundShopCode}</Text>
              <Text style={styles.help}>Give this code to every counter and delivery phone.</Text>
            </View>
          ) : (
            <Text style={styles.warn}>Not linked yet — register or join below.</Text>
          )}
          <Button
            title="Register this medical shop"
            onPress={async () => {
              const res = await registerMedicalShop();
              if (res.ok) {
                setBoundShopCode(res.shopCode || '');
                Alert.alert(
                  `Shop code ${res.shopCode}`,
                  'This medical owner shop is registered. Create counter logins below, then give them this shop code.'
                );
                load();
              } else {
                Alert.alert('Register failed', res.error);
              }
            }}
          />
          <Field
            label="Or join with shop code from application owner"
            value={shopCode}
            onChangeText={(t) => setShopCode(t.toUpperCase())}
            placeholder="AB12CD"
          />
          <Button
            title="Join shop"
            variant="secondary"
            onPress={async () => {
              const res = await joinMedicalShop(shopCode.trim());
              if (res.ok) {
                setBoundShopCode(shopCode.trim().toUpperCase());
                Alert.alert('Joined', `${res.name} is linked. Only this shop’s data will sync here.`);
                load();
              } else {
                Alert.alert('Join failed', res.error);
              }
            }}
          />
          <Button
            title={syncOn ? 'Sync enabled (tap to disable)' : 'Sync disabled (tap to enable)'}
            onPress={() => setSyncOn(!syncOn)}
            variant="secondary"
          />
          <Button title="Save cloud" onPress={saveCloud} />
          <Button title="Sync now" onPress={syncNow} variant="ghost" />
        </Card>

        <Card>
          <View style={styles.staffHead}>
            <Text style={styles.h}>2) Create counter / delivery logins</Text>
            <Pressable
              onPress={() => setUserOpen(true)}
              accessibilityLabel="Add staff"
              style={styles.addIcon}
            >
              <Text style={styles.addGlyph}>+</Text>
            </Pressable>
          </View>
          <Text style={styles.help}>
            Create staff once here (role `shop` or `delivery`). After devices join this shop code and sync, the same
            login works on mobile and desktop — no need to recreate credentials.
          </Text>
          <DataTable
            rows={staff.filter((person) => {
              const named =
                !staffQuery.trim() ||
                `${person.full_name || ''} ${person.username}`.toLowerCase().includes(staffQuery.trim().toLowerCase());
              const role = !roleQuery.trim() || person.role.toLowerCase().includes(roleQuery.trim().toLowerCase());
              return named && role;
            })}
            rowKey={(person) => String(person.id)}
            empty="No staff yet. Tap + to create a counter login."
            filters={
              <>
                <Field label="Name or username" value={staffQuery} onChangeText={setStaffQuery} />
                <Field label="Role" value={roleQuery} onChangeText={setRoleQuery} placeholder="shop, delivery…" />
              </>
            }
            columns={[
              { key: 'name', title: 'Name', width: 140, render: (person) => person.full_name || person.username },
              { key: 'user', title: 'Username', width: 110, render: (person) => person.username },
              { key: 'role', title: 'Role', width: 110, render: (person) => ROLE_LABEL[person.role] || person.role },
              { key: 'status', title: 'Status', width: 80, render: (person) => (person.active ? 'Active' : 'Inactive') },
            ]}
          />
        </Card>

        <FormDrawer visible={userOpen} title="New counter / staff login" onClose={() => setUserOpen(false)}>
          <Field label="Username" value={userName} onChangeText={setUserName} placeholder="counter1" />
          <Field label="Password" value={userPass} onChangeText={setUserPass} secureTextEntry />
          <Field
            label="Role (shop / delivery / admin…)"
            value={userRole}
            onChangeText={setUserRole}
            placeholder="shop"
          />
          <Button title="Create login" onPress={createUser} />
        </FormDrawer>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  h: {
    fontFamily: typography.fontFamilySemiBold,
    fontSize: typography.h4.fontSize,
    marginBottom: 8,
    color: colors.brandDark,
  },
  help: {
    fontFamily: typography.fontFamily,
    fontSize: 13,
    color: colors.muted,
    marginBottom: 10,
    lineHeight: 18,
  },
  warn: {
    fontFamily: typography.fontFamilyMedium,
    fontSize: 13,
    color: '#b45309',
    marginBottom: 10,
  },
  codeBox: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
    backgroundColor: '#f3faf7',
  },
  codeLabel: {
    fontFamily: typography.fontFamily,
    fontSize: 12,
    color: colors.muted,
  },
  codeValue: {
    fontFamily: typography.fontFamilyBold,
    fontSize: 28,
    letterSpacing: 2,
    color: colors.brand,
    marginVertical: 4,
  },
  staffHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  addIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.brand,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  addGlyph: { color: colors.white, fontSize: 20, fontWeight: '700', lineHeight: 22 },
});
