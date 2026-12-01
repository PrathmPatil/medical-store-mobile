import { useCallback, useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { api } from '../api';
import { useScreenAccess } from '../auth/guard';
import { DataTable } from '../components/DataTable';
import { Button, Field, FormDrawer, NoAccess, Screen, ScreenHeader } from '../components/ui';

export default function StocktakeScreen() {
  const { denied, guard } = useScreenAccess();
  const [counts, setCounts] = useState<Array<{ id: number; status: string; notes?: string }>>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [batchId, setBatchId] = useState('');
  const [counted, setCounted] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [statusQuery, setStatusQuery] = useState('');

  const load = useCallback(() => {
    guard(() => setCounts(api.stocktake.list() as typeof counts));
  }, [guard]);

  useEffect(() => {
    load();
  }, [load]);

  const start = () => {
    let r: ReturnType<typeof api.stocktake.create> | undefined;
    guard(() => {
      r = api.stocktake.create({ notes: 'Mobile count' });
    });
    if (r?.ok) {
      setActiveId(r.id);
      setFormOpen(true);
      load();
    }
  };

  const addLine = () => {
    if (!activeId) return;
    let r: ReturnType<typeof api.stocktake.addLine> | undefined;
    guard(() => {
      r = api.stocktake.addLine({
        count_id: activeId,
        batch_id: Number(batchId),
        counted_qty: Number(counted),
      });
    });
    if (!r) return;
    if (!r.ok) Alert.alert('Line failed', r.error);
    else {
      setBatchId('');
      setCounted('');
      Alert.alert('Line added');
    }
  };

  const post = () => {
    if (!activeId) return;
    let r: ReturnType<typeof api.stocktake.post> | undefined;
    guard(() => {
      r = api.stocktake.post(activeId);
    });
    if (!r) return;
    if (!r.ok) Alert.alert('Post failed', r.error);
    else {
      Alert.alert('Posted');
      setActiveId(null);
      load();
    }
  };

  if (denied) return <NoAccess message={denied} />;

  return (
    <Screen style={{ flex: 1 }}>
      <ScreenHeader
        title="Stocktake"
        subtitle="Cycle counts and variance post"
        actions={[{ label: activeId ? 'Count' : '+ New', onPress: () => (activeId ? setFormOpen(true) : start()) }]}
      />
      <FormDrawer visible={formOpen && activeId != null} title={`Count #${activeId || ''}`} onClose={() => setFormOpen(false)}>
        <Field label="Batch ID" value={batchId} onChangeText={setBatchId} keyboardType="numeric" />
        <Field label="Counted qty" value={counted} onChangeText={setCounted} keyboardType="numeric" />
        <Button title="Add line" onPress={addLine} variant="secondary" />
        <Button title="Post count" onPress={post} />
      </FormDrawer>
      <DataTable
        rows={counts.filter((row) => !statusQuery.trim() || row.status.toLowerCase().includes(statusQuery.trim().toLowerCase()))}
        rowKey={(row) => String(row.id)}
        empty="No counts"
        filters={<Field label="Status" value={statusQuery} onChangeText={setStatusQuery} placeholder="open or posted" />}
        columns={[
          { key: 'id', title: '#', width: 60, render: (row) => row.id },
          { key: 'status', title: 'Status', width: 100, render: (row) => row.status },
          { key: 'notes', title: 'Notes', width: 160, render: (row) => row.notes || '—' },
        ]}
      />
    </Screen>
  );
}