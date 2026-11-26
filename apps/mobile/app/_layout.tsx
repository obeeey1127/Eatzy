import { useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { AppState, StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { HandoverBanner, OfflineBanner, ToastHost } from '../src/components';
import { useAppStore } from '../src/store/useAppStore';
import { colors } from '../src/theme/tokens';

// Expo Router 58 通过 unstable_settings 指定冷启动首屏落在 index 跳转闸门
export const unstable_settings = {
  initialRouteName: 'index',
};

export default function RootLayout() {
  const bootstrap = useAppStore((state) => state.bootstrap);
  const isOffline = useAppStore((state) => state.isOffline);
  const refreshNotifications = useAppStore((state) => state.refreshNotifications);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  /**
   * P2-1：通知未读数的刷新只在这里挂一次（根布局单例）。
   *  - 冷启动拉一次，铃铛不用等用户点开才准；
   *  - 从后台切回前台再拉一次——通知是「跨设备」资产，只靠 WS 会漏掉息屏期间的消息。
   * 每个 Tab 各挂一份 AppState 监听的话，4 个 Tab + 前台事件会并发打出 5 个 N1。
   */
  useEffect(() => {
    void refreshNotifications();
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        void refreshNotifications();
      }
    });
    return () => subscription.remove();
  }, [refreshNotifications]);

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <View style={styles.root}>
        {/* 断网横幅常驻在最上沿：数据继续用本地缓存，不打断点菜（§7） */}
        <OfflineBanner visible={isOffline} />
        {/* 交接横幅挂在 Stack 之上：任何页面（含二级页）都能第一时间看到「有人请你接班」 */}
        <HandoverBanner />
        <Stack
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
          {/* 食客侧：菜品详情（P10-1/P32）→ 购物车 → 结果页（P12）→ 订单详情（P11-1）→ 历史餐次记录 */}
          <Stack.Screen name="dish/[dishId]" />
          <Stack.Screen name="order/[orderId]" />
          <Stack.Screen name="order/result" options={{ animation: 'fade' }} />
          <Stack.Screen name="orders/history" />
          {/* v2.0：站内通知中心（跨家庭，按接收人） */}
          <Stack.Screen name="notifications/index" />
          {/* 大厨侧：菜库编辑（P31）、买菜清单（P21）、厨房模式（P22） */}
          <Stack.Screen name="dish/edit" />
          <Stack.Screen name="kitchen/shopping/[orderId]" />
          {/* 厨房模式禁止手势返回，选项在页面内用 <Stack.Screen> 再覆盖一次 */}
          <Stack.Screen name="kitchen/cook/[orderId]" options={{ gestureEnabled: false }} />
          {/* 我的：四个设置子页 */}
          <Stack.Screen name="settings/profile" />
          <Stack.Screen name="settings/notifications" />
          <Stack.Screen name="settings/about" />
          <Stack.Screen name="settings/account" />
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