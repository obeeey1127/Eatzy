import { useEffect } from 'react';
import { router, Stack, type ErrorBoundaryProps } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { AlertTriangle } from 'lucide-react-native';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { HandoverBanner, OfflineBanner, ToastHost } from '../src/components';
import { useAppStore } from '../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, touch } from '../src/theme/tokens';

// Expo Router 58 通过 unstable_settings 指定冷启动首屏落在 index 跳转闸门
export const unstable_settings = {
  initialRouteName: 'index',
};

/**
 * 根级 React 错误兜底（Expo Router 规范导出）。
 * 不依赖任何业务 store（避免 store 自身异常时二次崩溃），并自带独立 SafeAreaProvider。
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const detail = error?.message?.trim();

  const handleGoHome = () => {
    try {
      router.replace('/');
    } catch {
      // 路由栈异常时仍由 finally 触发 retry() 清除错误态并重新挂载
    } finally {
      void retry();
    }
  };

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <SafeAreaView style={styles.errorRoot} edges={['top', 'bottom']}>
        <View style={styles.errorCard}>
          <View style={styles.errorSeal}>
            <AlertTriangle size={22} strokeWidth={1.85} color={colors.cinnabar} />
          </View>
          <Text style={styles.errorTitle}>页面刚才走神了</Text>
          <Text style={styles.errorBody}>
            本地菜谱与家庭数据不会丢失，可以重新加载当前页面，或先返回首页继续使用。
          </Text>
          {detail ? (
            <View style={styles.errorDetailBox}>
              <Text style={styles.errorDetailText} numberOfLines={4}>
                {detail}
              </Text>
            </View>
          ) : null}
          <View style={styles.errorActions}>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void retry();
              }}
              style={({ pressed }) => [
                styles.errorPrimaryBtn,
                pressed && styles.errorBtnPressed,
              ]}
            >
              <Text style={styles.errorPrimaryText}>重新加载</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={handleGoHome}
              style={({ pressed }) => [
                styles.errorSecondaryBtn,
                pressed && styles.errorBtnPressed,
              ]}
            >
              <Text style={styles.errorSecondaryText}>返回首页</Text>
            </Pressable>
          </View>
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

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
  errorRoot: {
    flex: 1,
    backgroundColor: colors.bg,
    justifyContent: 'center',
    paddingHorizontal: space.lg,
  },
  errorCard: {
    backgroundColor: colors.bgCard,
    borderWidth: hairline,
    borderColor: colors.line,
    borderRadius: radius.md,
    padding: space.lg,
    gap: space.sm,
    alignItems: 'center',
  },
  errorSeal: {
    width: 48,
    height: 48,
    borderRadius: radius.control,
    backgroundColor: colors.cinnabarWash,
    borderWidth: hairline,
    borderColor: colors.cinnabarLine,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  errorTitle: {
    fontFamily: fonts.brand,
    fontSize: 20,
    lineHeight: 28,
    fontWeight: '700',
    color: colors.ink,
    textAlign: 'center',
  },
  errorBody: {
    fontFamily: fonts.body,
    fontSize: 14,
    lineHeight: 21,
    color: colors.inkSoft,
    textAlign: 'center',
  },
  errorDetailBox: {
    width: '100%',
    backgroundColor: colors.bgSunken,
    borderRadius: radius.control,
    borderWidth: hairline,
    borderColor: colors.line,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    marginTop: 4,
  },
  errorDetailText: {
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 17,
    color: colors.inkMuted,
  },
  errorActions: {
    width: '100%',
    gap: space.xs,
    marginTop: space.sm,
  },
  errorPrimaryBtn: {
    minHeight: touch.min,
    borderRadius: radius.control,
    backgroundColor: colors.cinnabar,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.md,
  },
  errorPrimaryText: {
    fontFamily: fonts.body,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.onCinnabar,
  },
  errorSecondaryBtn: {
    minHeight: touch.min,
    borderRadius: radius.control,
    backgroundColor: colors.bgCard,
    borderWidth: hairline,
    borderColor: colors.lineStrong,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.md,
  },
  errorSecondaryText: {
    fontFamily: fonts.body,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '500',
    color: colors.ink,
  },
  errorBtnPressed: {
    opacity: 0.82,
  },
});