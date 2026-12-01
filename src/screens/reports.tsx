import { useCallback, useEffect, useState } from 'react';
import { ScrollView } from 'react-native';
import { api } from '../api';
import { useScreenAccess } from '../auth/guard';
import { DataTable } from '../components/DataTable';
import { Loading, NoAccess, Screen, ScreenHeader } from '../components/ui';
import { money } from './format';

export default function ReportsScreen() {
  const { denied, guard } = useScreenAccess();
  const [ready, setReady] = useState(false);
  const [cards, setCards] = useState<Array<{ label: string; value: string }>>([]);

  const load = useCallback(() => {
    guard(() => {
      const sales = api.reports.salesTrend();
      const top = api.reports.topMedicines();
      const stock = api.reports.stockValuation();
      const profit = api.reports.profitSummary();
      const purchases = api.reports.purchaseSummary();
      const payables = api.reports.payablesAging();
      const slow = api.reports.slowMoving();
      const reorder = api.reports.reorderSuggestions();
      setCards([
        { label: 'Sales trend rows', value: String((sales as unknown[]).length) },
        { label: 'Top medicines rows', value: String((top as unknown[]).length) },
        { label: 'Stock valuation', value: money(Number((stock as { total?: number }).total || 0)) },
        { label: 'Gross profit (MTD)', value: money(Number((profit as { gross?: number }).gross || 0)) },
        { label: 'Purchases (MTD)', value: money(Number((purchases as { total?: number }).total || 0)) },
        { label: 'Payables buckets', value: String((payables as unknown[]).length) },
        { label: 'Slow movers', value: String((slow as unknown[]).length) },
        { label: 'Reorder suggestions', value: String((reorder as unknown[]).length) },
      ]);
    });
    setReady(true);
  }, [guard]);

  useEffect(() => {
    load();
  }, [load]);

  if (denied) return <NoAccess message={denied} />;
  if (!ready) return <Loading />;

  return (
    <Screen>
      <ScrollView>
        <ScreenHeader title="Reports" subtitle="Accountant snapshots" />
        <DataTable
          rows={cards}
          rowKey={(row) => row.label}
          empty="No report figures"
          pageSize={8}
          columns={[
            { key: 'label', title: 'Report', width: 180, render: (row) => row.label },
            { key: 'value', title: 'Value', width: 120, render: (row) => row.value },
          ]}
        />
      </ScrollView>
    </Screen>
  );
}