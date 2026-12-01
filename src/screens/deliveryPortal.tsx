import { useCallback, useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { api } from '../api';
import { useScreenAccess } from '../auth/guard';
import { DataTable } from '../components/DataTable';
import { Button, NoAccess, Screen, Subtitle, Title } from '../components/ui';

type Job = { id: number; customer_name: string; status: string; address: string };

export function DeliveryHomeScreen() {
  const { denied, guard } = useScreenAccess();
  const [jobs, setJobs] = useState<Job[]>([]);
  useEffect(() => {
    guard(() => setJobs(api.deliveries.list() as Job[]));
  }, [guard]);
  const pending = jobs.filter((j) => j.status === 'pending' || j.status === 'assigned').length;
  const active = jobs.filter((j) => ['accepted', 'picked', 'out'].includes(j.status)).length;

  if (denied) return <NoAccess message={denied} />;

  return (
    <Screen>
      <ScrollView>
        <Title>Delivery home</Title>
        <Subtitle>Your queue at a glance</Subtitle>
        <DataTable
          rows={[
            { label: 'Open offers', value: String(pending) },
            { label: 'In progress', value: String(active) },
          ]}
          rowKey={(row) => row.label}
          pageSize={4}
          columns={[
            { key: 'label', title: 'Queue', width: 140, render: (row) => row.label },
            { key: 'value', title: 'Count', width: 80, render: (row) => row.value },
          ]}
        />
      </ScrollView>
    </Screen>
  );
}

export function DeliveryJobsScreen() {
  const { denied, guard } = useScreenAccess();
  const [jobs, setJobs] = useState<Job[]>([]);

  const load = useCallback(() => {
    guard(() => setJobs(api.deliveries.list() as Job[]));
  }, [guard]);

  useEffect(() => {
    load();
  }, [load]);

  const update = (id: number, status: string) => {
    let ok = false;
    guard(() => {
      api.deliveries.updateStatus({ id, status });
      ok = true;
    });
    if (ok) load();
  };

  if (denied) return <NoAccess message={denied} />;

  return (
    <Screen style={{ flex: 1 }}>
      <Title>Jobs</Title>
      <DataTable
        rows={jobs}
        rowKey={(row) => String(row.id)}
        empty="No jobs"
        columns={[
          { key: 'id', title: '#', width: 50, render: (row) => row.id },
          { key: 'customer', title: 'Customer', width: 130, render: (row) => row.customer_name },
          { key: 'status', title: 'Status', width: 90, render: (row) => row.status },
          { key: 'address', title: 'Address', width: 150, render: (row) => row.address },
          {
            key: 'action',
            title: 'Action',
            width: 180,
            render: (row) => (
              <View>
                <Button title="Accept" onPress={() => update(row.id, 'accepted')} variant="secondary" />
                <Button title="Delivered" onPress={() => update(row.id, 'delivered')} />
              </View>
            ),
          },
        ]}
      />
    </Screen>
  );
}