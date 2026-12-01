import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import {
  ActivityIndicator,
  Dimensions,
  FlatList,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  ViewStyle,
  TextStyle,
} from 'react-native';
import { colors, radii, spacing, typography } from '../theme';

let keyboardTop = Dimensions.get('window').height;

function obscuredHeight() {
  return Math.max(0, Dimensions.get('window').height - keyboardTop);
}

export function useKeyboardInset() {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, (event) => {
      keyboardTop = event.endCoordinates.screenY;
      setInset(obscuredHeight());
    });
    const hide = Keyboard.addListener(hideEvent, () => {
      keyboardTop = Dimensions.get('window').height;
      setInset(0);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return inset;
}

type InputHandle = React.ComponentRef<typeof TextInput>;
type ScrollHandle = React.ComponentRef<typeof ScrollView>;
type Reveal = (input: InputHandle | null) => void;
const RevealContext = createContext<Reveal | null>(null);

export function KeyboardScroll({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  const scrollRef = useRef<ScrollHandle>(null);
  const offset = useRef(0);
  const lastInput = useRef<InputHandle | null>(null);
  const inset = useKeyboardInset();

  const reveal = useCallback((input: InputHandle | null) => {
    lastInput.current = input;
    setTimeout(() => {
      const scroller = scrollRef.current;
      if (!input || !scroller) return;
      scroller.measureInWindow((_x: number, scrollY: number, _w: number, scrollH: number) => {
        input.measureInWindow((_a: number, inputY: number, _b: number, inputH: number) => {
          const visibleBottom = Math.min(scrollY + scrollH, keyboardTop) - 72;
          const overflow = inputY + inputH - visibleBottom;
          if (overflow > 8) {
            scroller.scrollTo({ y: offset.current + overflow + 12, animated: true });
          }
        });
      });
    }, 120);
  }, []);

  useEffect(() => {
    if (inset > 0 && lastInput.current) reveal(lastInput.current);
  }, [inset, reveal]);

  return (
    <RevealContext.Provider value={reveal}>
      <ScrollView
        ref={scrollRef}
        style={style}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: 28 }}
        onScroll={(event) => {
          offset.current = event.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={16}
      >
        {children}
      </ScrollView>
    </RevealContext.Provider>
  );
}

export function Screen({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  const [lift, setLift] = useState(0);
  const liftRef = useRef(0);
  const lastInput = useRef<InputHandle | null>(null);
  const inset = useKeyboardInset();

  const reveal = useCallback((input: InputHandle | null) => {
    lastInput.current = input;
    setTimeout(() => {
      input?.measureInWindow((_x: number, y: number, _w: number, h: number) => {
        const layoutBottom = y + h + liftRef.current;
        const overlap = layoutBottom + 20 - keyboardTop;
        const next = overlap > 0 ? overlap : 0;
        liftRef.current = next;
        setLift(next);
      });
    }, 80);
  }, []);

  useEffect(() => {
    if (inset === 0) {
      liftRef.current = 0;
      setLift(0);
      return;
    }
    if (lastInput.current) reveal(lastInput.current);
  }, [inset, reveal]);

  return (
    <RevealContext.Provider value={reveal}>
      <View style={[styles.screen, style, lift > 0 && { transform: [{ translateY: -lift }] }]}>{children}</View>
    </RevealContext.Provider>
  );
}

export function Card({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Title({ children }: { children: React.ReactNode }) {
  return <Text style={styles.title}>{children}</Text>;
}

export function Subtitle({ children }: { children: React.ReactNode }) {
  return <Text style={styles.subtitle}>{children}</Text>;
}

function headerGlyph(label: string) {
  const text = label.replace(/^\+\s*/, '').trim().toLowerCase();
  if (text.startsWith('edit')) return '✎';
  if (text.startsWith('count')) return '#';
  return '+';
}

export function IconAction({
  glyph,
  label,
  onPress,
}: {
  glyph: string;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} accessibilityLabel={label} style={styles.iconBtn}>
      <View style={styles.iconCircle}>
        <Text style={styles.iconGlyph}>{glyph}</Text>
      </View>
      <Text style={styles.iconCaption} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

export function ScreenHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: Array<{ label: string; onPress: () => void }>;
}) {
  return (
    <View style={styles.headerBlock}>
      <View style={styles.headerRow}>
        <Text style={[styles.title, styles.headerTitle]}>{title}</Text>
        {actions?.map((action) => (
          <Pressable
            key={action.label}
            onPress={action.onPress}
            accessibilityLabel={action.label}
            style={styles.headerIcon}
          >
            <Text style={styles.headerIconGlyph}>{headerGlyph(action.label)}</Text>
          </Pressable>
        ))}
      </View>
      {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
    </View>
  );
}

export function FormDrawer({
  visible,
  title,
  onClose,
  children,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const inset = useKeyboardInset();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.dismiss} onPress={onClose} />
        <View style={[styles.drawer, inset > 0 && { marginBottom: inset }]}>
          <Text style={styles.drawerTitle}>{title}</Text>
          <KeyboardScroll style={{ flex: 1 }}>{children}</KeyboardScroll>
        </View>
      </View>
    </Modal>
  );
}

export function Muted({ children, style }: { children: React.ReactNode; style?: TextStyle }) {
  return <Text style={[styles.muted, style]}>{children}</Text>;
}

export function Field({
  label,
  value,
  onChangeText,
  secureTextEntry,
  placeholder,
  keyboardType,
  multiline,
}: {
  label: string;
  value: string;
  onChangeText: (t: string) => void;
  secureTextEntry?: boolean;
  placeholder?: string;
  keyboardType?: 'default' | 'numeric' | 'phone-pad' | 'email-address';
  multiline?: boolean;
}) {
  const [hidden, setHidden] = useState(!!secureTextEntry);
  const reveal = useContext(RevealContext);
  const inputRef = useRef<InputHandle>(null);
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View>
        <TextInput
          ref={inputRef}
          style={[styles.input, secureTextEntry && styles.inputWithIcon, multiline && styles.inputMulti]}
          value={value}
          onChangeText={onChangeText}
          onFocus={() => reveal?.(inputRef.current)}
          secureTextEntry={secureTextEntry ? hidden : false}
          placeholder={placeholder}
          placeholderTextColor={colors.muted}
          keyboardType={keyboardType}
          multiline={multiline}
        />
        {secureTextEntry ? (
          <Pressable
            style={styles.eyeBtn}
            onPress={() => setHidden((current) => !current)}
            accessibilityLabel={hidden ? 'Show password' : 'Hide password'}
            hitSlop={8}
          >
            <Text style={styles.eyeGlyph}>👁</Text>
            {hidden ? null : <View style={styles.eyeSlash} />}
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function parseIsoDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return new Date();
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function toIsoDate(date: Date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function displayDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return 'Select date';
  const date = parseIsoDate(value);
  const day = date.getDate();
  const month = date.toLocaleDateString(undefined, { month: 'short' });
  return `${day} ${month} ${date.getFullYear()}`;
}

export function DateField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (isoDate: string) => void;
}) {
  const [open, setOpen] = useState(false);

  const onPick = (event: DateTimePickerEvent, selected?: Date) => {
    if (Platform.OS === 'android') setOpen(false);
    if (event.type === 'dismissed' || !selected) return;
    onChange(toIsoDate(selected));
  };

  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <Pressable style={styles.dateBtn} onPress={() => setOpen(true)}>
        <Text style={value.trim() ? styles.dateValue : styles.datePlaceholder} numberOfLines={1}>
          {displayDate(value)}
        </Text>
        <Text style={styles.dateGlyph}>▾</Text>
      </Pressable>
      {open ? (
        <DateTimePicker
          value={parseIsoDate(value)}
          mode="date"
          display={Platform.OS === 'ios' ? 'inline' : 'calendar'}
          onChange={onPick}
        />
      ) : null}
      {open && Platform.OS === 'ios' ? (
        <Pressable onPress={() => setOpen(false)}>
          <Text style={styles.dateDone}>Done</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function SelectField({
  label,
  valueLabel,
  placeholder,
  options,
  onChange,
}: {
  label: string;
  valueLabel?: string;
  placeholder?: string;
  options: Array<{ id: number; label: string; hint?: string }>;
  onChange: (id: number) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <Pressable style={styles.dateBtn} onPress={() => setOpen(true)}>
        <Text style={valueLabel ? styles.dateValue : styles.datePlaceholder} numberOfLines={1}>
          {valueLabel || placeholder || 'Select'}
        </Text>
        <Text style={styles.dateGlyph}>▾</Text>
      </Pressable>
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.sheetBackdrop} onPress={() => setOpen(false)}>
          <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
            <Text style={styles.sheetTitle}>{label}</Text>
            <FlatList
              data={options}
              keyExtractor={(item) => String(item.id)}
              keyboardShouldPersistTaps="handled"
              style={{ maxHeight: 360 }}
              ListEmptyComponent={<Text style={styles.empty}>Nothing to choose</Text>}
              renderItem={({ item }) => (
                <Pressable
                  style={styles.sheetRow}
                  onPress={() => {
                    onChange(item.id);
                    setOpen(false);
                  }}
                >
                  <Text style={styles.sheetRowText}>{item.label}</Text>
                  {item.hint ? <Text style={styles.listSub}>{item.hint}</Text> : null}
                </Pressable>
              )}
            />
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

export function Button({
  title,
  onPress,
  variant = 'primary',
  disabled,
  loading,
  style,
}: {
  title: string;
  onPress: () => void | Promise<unknown>;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  disabled?: boolean;
  loading?: boolean;
  style?: ViewStyle;
}) {
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const spinning = Boolean(loading || busy);
  const blocked = Boolean(disabled || spinning);
  const spinnerColor = variant === 'secondary' || variant === 'ghost' ? colors.brand : colors.white;

  const press = () => {
    if (disabled || loading || lock.current) return;
    lock.current = true;
    setBusy(true);
    const release = () => {
      lock.current = false;
      setBusy(false);
    };
    let result: void | Promise<unknown>;
    try {
      result = onPress();
    } catch (err) {
      release();
      throw err;
    }
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      Promise.resolve(result).finally(release);
      return;
    }
    // Sync saves finish before React can paint. Hold the button so a second tap cannot repeat them.
    setTimeout(release, 800);
  };

  return (
    <Pressable
      onPress={press}
      disabled={blocked}
      accessibilityState={{ disabled: blocked, busy: spinning }}
      style={[
        styles.btn,
        variant === 'secondary' && styles.btnSecondary,
        variant === 'ghost' && styles.btnGhost,
        variant === 'danger' && styles.btnDanger,
        blocked && styles.btnDisabled,
        style,
      ]}
    >
      {spinning ? (
        <ActivityIndicator color={spinnerColor} />
      ) : (
        <Text
          style={[
            styles.btnText,
            (variant === 'secondary' || variant === 'ghost') && styles.btnTextDark,
            variant === 'danger' && styles.btnTextLight,
          ]}
        >
          {title}
        </Text>
      )}
    </Pressable>
  );
}

export function Badge({
  text,
  tone = 'default',
}: {
  text: string;
  tone?: 'default' | 'ok' | 'warn' | 'danger';
}) {
  return (
    <View
      style={[
        styles.badge,
        tone === 'ok' && styles.badgeOk,
        tone === 'warn' && styles.badgeWarn,
        tone === 'danger' && styles.badgeDanger,
      ]}
    >
      <Text
        style={[
          styles.badgeText,
          tone === 'ok' && { color: colors.success },
          tone === 'warn' && { color: '#b54708' },
          tone === 'danger' && { color: colors.danger },
        ]}
      >
        {text}
      </Text>
    </View>
  );
}

export function NoAccess({ message }: { message?: string }) {
  return (
    <View style={styles.noAccess}>
      <Text style={styles.noAccessTitle}>No access</Text>
      <Text style={styles.noAccessBody}>
        {message || 'This account cannot open this screen.'}
      </Text>
    </View>
  );
}

export function Loading() {
  return (
    <View style={styles.loading}>
      <ActivityIndicator color={colors.brand} size="large" />
    </View>
  );
}

export function Empty({ text }: { text: string }) {
  return (
    <View style={styles.emptyWrap}>
      <Text style={styles.empty}>{text}</Text>
    </View>
  );
}

export function ListRow({
  title,
  subtitle,
  right,
  onPress,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  onPress?: () => void;
}) {
  const body = (
    <View style={styles.listRow}>
      <View style={{ flex: 1 }}>
        <Text style={styles.listTitle}>{title}</Text>
        {subtitle ? <Text style={styles.listSub}>{subtitle}</Text> : null}
      </View>
      {right}
    </View>
  );
  if (onPress) {
    return (
      <Pressable onPress={onPress} style={styles.listPress}>
        {body}
      </Pressable>
    );
  }
  return <View style={styles.listPress}>{body}</View>;
}

const styles = StyleSheet.create({
  screenAvoid: { flex: 1, backgroundColor: colors.bg },
  screen: { flex: 1, backgroundColor: colors.bg, padding: spacing.lg },
  card: {
    backgroundColor: colors.elevated,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    marginBottom: spacing.md,
    shadowColor: '#0f281e',
    shadowOpacity: 0.05,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },
  title: {
    fontFamily: typography.fontFamilyBold,
    fontSize: typography.h1.fontSize,
    lineHeight: typography.h1.lineHeight,
    color: colors.ink,
  },
  subtitle: {
    fontFamily: typography.fontFamily,
    fontSize: typography.bodySm.fontSize,
    lineHeight: typography.bodySm.lineHeight,
    color: colors.muted,
    marginTop: 2,
    marginBottom: spacing.md,
  },
  headerBlock: { marginBottom: spacing.md },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  headerTitle: { flex: 1, marginBottom: 0 },
  headerIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.brand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerIconGlyph: {
    color: colors.white,
    fontFamily: typography.fontFamilyBold,
    fontSize: 20,
    lineHeight: 22,
  },
  iconBtn: { alignItems: 'center', width: 64 },
  iconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.brandSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconGlyph: { color: colors.brandDark, fontSize: 18, fontFamily: typography.fontFamilyBold },
  iconCaption: {
    marginTop: 4,
    fontSize: 11,
    color: colors.muted,
    fontFamily: typography.fontFamilyMedium,
  },
  drawerAvoid: { flex: 1 },
  backdrop: { flex: 1, flexDirection: 'row', backgroundColor: 'rgba(15, 40, 30, 0.35)' },
  dismiss: { flex: 1 },
  drawer: {
    width: '86%',
    backgroundColor: colors.elevated,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xl,
    borderTopLeftRadius: radii.lg,
    borderBottomLeftRadius: radii.lg,
  },
  drawerTitle: {
    fontFamily: typography.fontFamilyBold,
    fontSize: 22,
    color: colors.ink,
    marginBottom: spacing.md,
  },
  muted: {
    fontFamily: typography.fontFamily,
    color: colors.muted,
    fontSize: typography.bodySm.fontSize,
    lineHeight: typography.bodySm.lineHeight,
  },
  field: { marginBottom: spacing.lg },
  label: {
    fontFamily: typography.fontFamilyMedium,
    fontSize: typography.caption.fontSize,
    lineHeight: typography.caption.lineHeight,
    color: colors.muted,
    marginBottom: 6,
  },
  dateBtn: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.sm,
    backgroundColor: colors.white,
    paddingHorizontal: 14,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  dateValue: {
    flex: 1,
    fontFamily: typography.fontFamily,
    fontSize: typography.body.fontSize,
    color: colors.ink,
  },
  dateGlyph: {
    fontFamily: typography.fontFamilySemiBold,
    fontSize: 16,
    color: colors.brand,
  },
  datePlaceholder: {
    flex: 1,
    fontFamily: typography.fontFamily,
    fontSize: typography.body.fontSize,
    color: colors.muted,
  },
  dateDone: {
    fontFamily: typography.fontFamilySemiBold,
    color: colors.brand,
    textAlign: 'right',
    marginTop: spacing.sm,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.sm,
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 48,
    backgroundColor: colors.white,
    color: colors.ink,
    fontFamily: typography.fontFamily,
    fontSize: typography.body.fontSize,
  },
  inputWithIcon: { paddingRight: 48 },
  eyeBtn: {
    position: 'absolute',
    right: 6,
    top: 0,
    bottom: 0,
    width: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyeGlyph: { fontSize: 18, color: colors.muted },
  eyeSlash: {
    position: 'absolute',
    width: 18,
    height: 2,
    backgroundColor: colors.ink,
    transform: [{ rotate: '-35deg' }],
  },
  inputMulti: { minHeight: 88, textAlignVertical: 'top' },
  btn: {
    backgroundColor: colors.brand,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: radii.pill,
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  btnSecondary: { backgroundColor: colors.brandSoft },
  btnGhost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.border },
  btnDanger: { backgroundColor: colors.danger },
  btnDisabled: { opacity: 0.5 },
  btnText: {
    fontFamily: typography.fontFamilySemiBold,
    color: colors.white,
    fontSize: typography.button.fontSize,
  },
  btnTextDark: { color: colors.brandDark },
  btnTextLight: { color: colors.white },
  badge: {
    alignSelf: 'flex-start',
    backgroundColor: colors.surface,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.pill,
  },
  badgeOk: { backgroundColor: '#d1fadf' },
  badgeWarn: { backgroundColor: '#fff1dd' },
  badgeDanger: { backgroundColor: '#fee4e2' },
  badgeText: {
    fontFamily: typography.fontFamilySemiBold,
    fontSize: typography.badge.fontSize,
    color: colors.ink,
  },
  noAccess: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
    backgroundColor: colors.bg,
  },
  noAccessTitle: {
    fontFamily: typography.fontFamilyBold,
    fontSize: typography.h2.fontSize,
    lineHeight: typography.h2.lineHeight,
    color: colors.ink,
    marginBottom: spacing.sm,
  },
  noAccessBody: {
    fontFamily: typography.fontFamily,
    fontSize: typography.body.fontSize,
    lineHeight: typography.body.lineHeight,
    color: colors.muted,
    textAlign: 'center',
  },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
  emptyWrap: {
    padding: spacing.xl,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    borderStyle: 'dashed',
    borderRadius: radii.md,
    backgroundColor: colors.elevated,
  },
  empty: {
    textAlign: 'center',
    color: colors.muted,
    fontFamily: typography.fontFamily,
    fontSize: typography.body.fontSize,
  },
  listPress: {
    backgroundColor: colors.elevated,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  listTitle: {
    fontFamily: typography.fontFamilySemiBold,
    fontSize: typography.body.fontSize,
    color: colors.ink,
  },
  listSub: {
    fontFamily: typography.fontFamily,
    fontSize: typography.caption.fontSize,
    color: colors.muted,
    marginTop: 2,
  },
  sheetBackdrop: { flex: 1, backgroundColor: 'rgba(15, 40, 30, 0.35)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.elevated,
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xl,
    maxHeight: '70%',
  },
  sheetTitle: {
    fontFamily: typography.fontFamilySemiBold,
    fontSize: typography.h4.fontSize,
    color: colors.ink,
    marginBottom: spacing.md,
  },
  sheetRow: {
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  sheetRowText: {
    fontFamily: typography.fontFamily,
    fontSize: typography.body.fontSize,
    color: colors.ink,
  },
});
