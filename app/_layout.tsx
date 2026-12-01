import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from '@expo-google-fonts/inter';
import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { setMemorySession, useAuthStore } from '../src/auth/session';
import { getRuntimeStatus, startConnectivityMonitor, useRuntimeStore } from '../src/cloud/sync';
import { initDatabase } from '../src/db';

function SplashScreen() {
  return (
    <View style={styles.splash}>
      <Image
        source={require('../assets/pharmacounter-splash.png')}
        style={styles.splashImage}
        resizeMode="contain"
      />
    </View>
  );
}

export default function RootLayout() {
  const hydrate = useAuthStore((s) => s.hydrate);
  const hydrated = useAuthStore((s) => s.hydrated);
  const [holdSplash, setHoldSplash] = useState(true);
  useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });

  useEffect(() => {
    const splashTimer = setTimeout(() => setHoldSplash(false), 1200);
    const backup = setTimeout(() => {
      if (!useAuthStore.getState().hydrated) {
        useAuthStore.setState({ hydrated: true });
      }
    }, 1500);

    void (async () => {
      const databaseReady = initDatabase().catch((err) => {
        console.warn('Database init skipped:', err);
      });
      try {
        await hydrate();
        const user = useAuthStore.getState().user;
        if (user) setMemorySession(user);
      } catch (err) {
        console.warn('Session hydrate skipped:', err);
        if (!useAuthStore.getState().hydrated) {
          useAuthStore.setState({ hydrated: true });
        }
      }
      try {
        await databaseReady;
        startConnectivityMonitor();
        useRuntimeStore.getState().setStatus(getRuntimeStatus());
      } catch (err) {
        console.warn('Connectivity monitor skipped:', err);
      }
    })();

    return () => {
      clearTimeout(backup);
      clearTimeout(splashTimer);
    };
  }, [hydrate]);

  if (!hydrated || holdSplash) return <SplashScreen />;

  return (
    <GestureHandlerRootView style={styles.root}>
      <Stack screenOptions={{ headerShown: false }} />
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  splash: {
    flex: 1,
    backgroundColor: '#0b5c40',
    alignItems: 'center',
    justifyContent: 'center',
  },
  splashImage: { width: '72%', height: '72%' },
});
