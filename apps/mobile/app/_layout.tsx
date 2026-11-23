import { useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { OfflineBanner, ToastHost } from '../src/components';
import { useAppStore } from '../src/store/useAppStore';
import { colors } from '../src/theme/tokens';

export default function RootLayout() {
  const bootstrap = useAppStore((state) => state.bootstrap);
  const isOffline = useAppStore((state) => state.isOffline);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <View style={styles.root}>
        {/* 断网横幅常驻在最上沿：数据继续用本地缓存，不打断点菜（§7） */}
        <OfflineBanner visible={isOffline} />
        <Stack
          // 冷启动时首屏直接落在 index 的跳转闸门上，不能有动画闪一下
          initialRouteName="index"
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: colors.bg },
            animation: 'slide_from_right',
          }}
        >
          <Stack.Screen name="index" options={{ animation: 'none' }} />
          <Stack.Screen name="onboarding" options={{ animation: 'fade' }} />
          {/* 显式声明分组，保证冷启动/深链直接进这些页时也有同一套动画与底色 */}
          <Stack.Screen name="(tabs)" options={{ animation: 'fade' }} />
          <Stack.Screen name="auth/login" />
          <Stack.Screen name="auth/register" />
          <Stack.Screen name="auth/forgot-password" />
          <Stack.Screen name="family/setup" options={{ animation: 'fade' }} />
          <Stack.Screen name="family/members" />
          <Stack.Screen name="family/invite" />
        </Stack>
        <ToastHost />
      </View>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
});