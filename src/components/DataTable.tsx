import { useState, type ReactNode } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { colors, spacing, typography } from '../theme';
import { Empty, FormDrawer } from './ui';

const clipboard = (require('react-native') as { Clipboard: { setString: (value: string) => void } }).Clipboard;

export type TableColumn<T> = {
  key: string;
  title: string;
  width?: number;
  render: (row: T) => ReactNode;
  copyValue?: (row: T) => string;
};

export function DataTable<T>({
  columns,
  rows,
  onPress,
  pageSize = 8,
  filters,
  empty = 'No records',
  rowKey,
}: {
  columns: Array<TableColumn<T>>;
  rows: T[];
  onPress?: (row: T) => void;
  pageSize?: number;
  filters?: React.ReactNode;
  empty?: string;
  rowKey: (row: T, index: number) => string;
}) {
  const [page, setPage] = useState(0);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const { width: windowWidth } = useWindowDimensions();
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, pages - 1);
  const slice = rows.slice(current * pageSize, current * pageSize + pageSize);
  const available = Math.max(240, windowWidth - spacing.lg * 2);
  const rawWidths = columns.map((column) => column.width || 120);
  const rawSum = rawWidths.reduce((sum, width) => sum + width, 0);
  const fitted = rawSum <= available;
  const widths = fitted
    ? rawWidths.map((width, index) => {
        const share = Math.floor((width / rawSum) * available);
        const used = rawWidths.slice(0, index).reduce((sum, item) => sum + Math.floor((item / rawSum) * available), 0);
        return index === rawWidths.length - 1 ? available - used : share;
      })
    : rawWidths;
  const tableWidth = fitted ? available : rawSum;

  return (
    <View style={styles.wrap}>
      <View style={styles.toolbar}>
        <Text style={styles.count}>
          {rows.length} record{rows.length === 1 ? '' : 's'}
        </Text>
        {filters ? (
          <Pressable onPress={() => setFiltersOpen(true)} style={styles.filterBtn} accessibilityLabel="Filters">
            <Text style={styles.filterGlyph}>▾</Text>
            <Text style={styles.filterText}>Filters</Text>
          </Pressable>
        ) : null}
      </View>
      <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
        <ScrollView horizontal={!fitted} showsHorizontalScrollIndicator={!fitted}>
          <View style={{ width: tableWidth, minWidth: tableWidth }}>
            <View style={styles.head}>
              {columns.map((column, index) => (
                <Text key={column.key} style={[styles.cell, styles.headText, { width: widths[index] }]}>
                  {column.title}
                </Text>
              ))}
            </View>
            {slice.length === 0 ? <Empty text={empty} /> : null}
            {slice.map((row, index) => {
              const body = (
                <View style={styles.row}>
                  {columns.map((column, columnIndex) => {
                    const value = column.render(row);
                    const width = widths[columnIndex];
                    const copy = () => {
                      if (!column.copyValue) return;
                      const text = column.copyValue(row);
                      clipboard.setString(text);
                      Alert.alert('Copied', text);
                    };
                    const inner =
                      typeof value === 'string' || typeof value === 'number' ? (
                        <Text style={[styles.cell, { width }]} numberOfLines={2}>
                          {String(value)}
                        </Text>
                      ) : (
                        <View style={[styles.cell, { width }]}>{value}</View>
                      );
                    if (!column.copyValue) return <View key={column.key}>{inner}</View>;
                    return (
                      <Pressable
                        key={column.key}
                        onPress={() => onPress?.(row)}
                        onLongPress={copy}
                        delayLongPress={350}
                      >
                        {inner}
                      </Pressable>
                    );
                  })}
                </View>
              );
              if (!onPress) return <View key={rowKey(row, index)}>{body}</View>;
              return (
                <Pressable key={rowKey(row, index)} onPress={() => onPress(row)}>
                  {body}
                </Pressable>
              );
            })}
          </View>
        </ScrollView>
      </ScrollView>
      <View style={styles.pager}>
        <Pressable
          onPress={() => setPage(Math.max(0, current - 1))}
          disabled={current === 0}
          style={[styles.pageBtn, current === 0 && styles.pageOff]}
        >
          <Text style={styles.pageText}>Prev</Text>
        </Pressable>
        <Text style={styles.pageLabel}>
          {current + 1} / {pages}
        </Text>
        <Pressable
          onPress={() => setPage(Math.min(pages - 1, current + 1))}
          disabled={current >= pages - 1}
          style={[styles.pageBtn, current >= pages - 1 && styles.pageOff]}
        >
          <Text style={styles.pageText}>Next</Text>
        </Pressable>
      </View>
      {filters ? (
        <FormDrawer visible={filtersOpen} title="Filters" onClose={() => setFiltersOpen(false)}>
          {filters}
        </FormDrawer>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, marginTop: spacing.sm },
  body: { flex: 1 },
  bodyContent: { flexGrow: 1 },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  count: { color: colors.muted, fontFamily: typography.fontFamily, fontSize: 12 },
  filterBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: colors.elevated,
  },
  filterGlyph: { color: colors.brand, fontSize: 12 },
  filterText: { color: colors.brandDark, fontFamily: typography.fontFamilySemiBold, fontSize: 12 },
  head: { flexDirection: 'row', backgroundColor: '#e7f0eb', borderTopLeftRadius: 8, borderTopRightRadius: 8 },
  row: {
    flexDirection: 'row',
    backgroundColor: colors.elevated,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  cell: {
    paddingHorizontal: 8,
    paddingVertical: 10,
    color: colors.ink,
    fontFamily: typography.fontFamily,
    fontSize: 13,
  },
  headText: { fontFamily: typography.fontFamilySemiBold, color: colors.brandDark, fontSize: 12 },
  pager: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
  },
  pageBtn: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.elevated,
  },
  pageOff: { opacity: 0.4 },
  pageText: { color: colors.ink, fontFamily: typography.fontFamilySemiBold, fontSize: 13 },
  pageLabel: { color: colors.muted, fontFamily: typography.fontFamilyMedium },
});
