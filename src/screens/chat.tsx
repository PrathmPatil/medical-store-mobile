import * as Linking from 'expo-linking';
import { useCallback, useEffect, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from '../api';
import { useScreenAccess } from '../auth/guard';
import { Button, Card, Empty, Field, NoAccess, Screen, Subtitle, Title } from '../components/ui';
import { colors } from '../theme';

type Thread = {
  id: number;
  peer_name: string;
  last_message?: string;
  unread?: number;
};

export default function ChatScreen() {
  const { denied, guard } = useScreenAccess();
  const [threads, setThreads] = useState<Thread[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [messages, setMessages] = useState<Array<{ id: number; body: string; sender_name?: string }>>([]);
  const [body, setBody] = useState('');
  const [peerId, setPeerId] = useState<number | null>(null);

  const loadThreads = useCallback(() => {
    guard(() => setThreads(api.chat.listThreads() as Thread[]));
  }, [guard]);

  useEffect(() => {
    loadThreads();
  }, [loadThreads]);

  const openThread = (id: number) => {
    guard(() => {
      const data = api.chat.getMessages(id);
      setActiveId(id);
      setMessages(data.messages as typeof messages);
      setPeerId(Number(data.thread?.peer_user_id) || null);
      api.chat.markRead(id);
    });
    loadThreads();
  };

  const startDm = () => {
    let peers: Array<{ id: number; full_name: string }> | undefined;
    guard(() => {
      peers = api.chat.listPeers() as Array<{ id: number; full_name: string }>;
    });
    if (!peers) return;
    if (!peers.length) {
      Alert.alert('No peers', 'No chat peers available');
      return;
    }
    const first = peers[0];
    let dm: ReturnType<typeof api.chat.openDm> | undefined;
    guard(() => {
      dm = api.chat.openDm(first.id);
    });
    if (dm) openThread(dm.threadId);
  };

  const send = () => {
    if (!body.trim()) return;
    let r: ReturnType<typeof api.chat.send> | undefined;
    guard(() => {
      r = api.chat.send({ thread_id: activeId ?? undefined, peer_user_id: activeId ? undefined : peerId ?? undefined, body });
    });
    if (!r) return;
    if (!r.ok) {
      Alert.alert('Send failed', r.error);
      return;
    }
    setBody('');
    if (r.threadId) openThread(r.threadId);
    loadThreads();
  };

  const whatsapp = () => {
    if (!peerId) return;
    const r = api.chat.whatsappUrl({ peer_user_id: peerId, body: body || 'Hello' });
    if (!r.ok) Alert.alert('WhatsApp', r.error);
    else void Linking.openURL(r.url);
  };

  if (denied) return <NoAccess message={denied} />;

  if (activeId) {
    return (
      <Screen style={styles.flex}>
        <Pressable onPress={() => setActiveId(null)}>
          <Text style={styles.back}>← Threads</Text>
        </Pressable>
        <FlatList
          data={messages}
          keyExtractor={(m) => String(m.id)}
          renderItem={({ item }) => (
            <View style={styles.bubble}>
              <Text style={styles.sender}>{item.sender_name || 'System'}</Text>
              <Text>{item.body}</Text>
            </View>
          )}
        />
        <Field label="Message" value={body} onChangeText={setBody} multiline />
        <Button title="Send in app" onPress={send} />
        <Button title="Open WhatsApp" onPress={whatsapp} variant="secondary" />
      </Screen>
    );
  }

  return (
    <Screen style={styles.flex}>
      <Title>Chat</Title>
      <Subtitle>Threads with staff, suppliers, riders</Subtitle>
      <Button title="New conversation" onPress={startDm} variant="secondary" />
      <FlatList
        data={threads}
        keyExtractor={(t) => String(t.id)}
        onRefresh={loadThreads}
        refreshing={false}
        ListEmptyComponent={<Empty text="No threads yet" />}
        renderItem={({ item }) => (
          <Pressable onPress={() => openThread(item.id)}>
            <Card>
              <Text style={styles.name}>{item.peer_name}</Text>
              <Text style={styles.meta} numberOfLines={1}>
                {item.last_message || '—'}
                {item.unread ? ` · ${item.unread} unread` : ''}
              </Text>
            </Card>
          </Pressable>
        )}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  back: { color: colors.brand, fontWeight: '700', marginBottom: 8 },
  name: { fontWeight: '700', color: colors.ink },
  meta: { fontSize: 12, color: colors.muted },
  bubble: { backgroundColor: colors.elevated, padding: 10, borderRadius: 8, marginBottom: 8 },
  sender: { fontSize: 11, color: colors.muted, marginBottom: 4 },
});