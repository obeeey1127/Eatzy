/**
 * 底部 Tab（v1.1 单厨师制：Tab 与落点严格由真实 `myRole` 驱动，不再有本地视角开关）。
 *
 * 5 个 `<Tabs.Screen>` 全部**静态声明**，只用 `href: null` 隐藏不该出现的入口：
 *   厨师（CHEF）：厨房 / 菜库 / 我的
 *   食客（DINER）：点餐 / 订单 / 我的菜库 / 我的
 *
 * 为什么坚持静态声明而不是按角色插入两套序列：
 *  Expo Router 58 上条件插入会改动 Tab 容器结构，角色切换（交接成功）时整组
 *  Tab 会被卸载重挂，页面滚动位置与弹层状态全部丢失。静态声明 + href:null 只影响
 *  可见性，切换角色时容器不重建，体验才连贯。
 */
import { Redirect, Tabs } from 'expo-router';
import { Platform, Pressable, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BowlIcon, BookIcon, FlameIcon, PersonIcon, ReceiptIcon } from '../../src/components/icons';
import { selectMyRole, useAppStore } from '../../src/store/useAppStore';
import { colors, fonts, hairline, typography } from '../../src/theme/tokens';

/** RN 0.88 的 tabBarIcon color 是 ColorValue，图标只吃 string，这里统一收口 */
const toStroke = (value: unknown): string =>
  typeof value === 'string' ? value : colors.inkMuted;

export default function TabsLayout() {
  const isHydrated = useAppStore((state) => state.isHydrated);
  const hasSeenOnboarding = useAppStore((state) => state.hasSeenOnboarding);
  const isAuthenticated = useAppStore((state) => state.isAuthenticated);
  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const myRole = useAppStore(selectMyRole);

  if (!isHydrated) {
    return (
      <SafeAreaView style={styles.loading}>
        <Text style={[typography.caption, styles.loadingText]}>正在开锅…</Text>
      </SafeAreaView>
    );
  }
  if (!hasSeenOnboarding) {
    return <Redirect href="/onboarding" />;
  }
  if (!isAuthenticated) {
    return <Redirect href="/auth/login" />;
  }
  if (!activeFamilyId) {
    return <Redirect href="/family/setup" />;
  }
  // 成员列表还没落地时保持加载态：默认跳 diner 会让大厨闪一下食客界面
  if (myRole === null) {
    return (
      <SafeAreaView style={styles.loading}>
        <Text style={[typography.caption, styles.loadingText]}>正在认人…</Text>
      </SafeAreaView>
    );
  }

  const isChef = myRole === 'CHEF';

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        animation: 'none',
        // 底部 TabBar 不做任何点击涟漪/缩放/透明度动画，保持沉稳直切。
        // 但 Web 端不覆盖：默认 tabBarButton 本体就是 <a href>，根治了「右键复制地址 /
        // 新标签页打开 / 爬虫可抓」这三个链接语义，而 Web 本来就没有涟漪与原生按压动画。
        tabBarButton:
          Platform.OS === 'web'
            ? undefined
            : ({
                children,
                style,
                onPress,
                onLongPress,
                accessibilityState,
                accessibilityLabel,
                testID,
              }) => (
                <Pressable
                  accessibilityRole="tab"
                  accessibilityState={accessibilityState}
                  accessibilityLabel={accessibilityLabel}
                  testID={testID}
                  onPress={onPress}
                  onLongPress={onLongPress}
                  android_ripple={undefined}
                  style={style}
                >
                  {children}
                </Pressable>
              ),
        tabBarActiveTintColor: colors.cinnabar,
        tabBarInactiveTintColor: colors.inkMuted,
        tabBarStyle: {
          backgroundColor: colors.bgCard,
          borderTopColor: colors.line,
          borderTopWidth: hairline,
          paddingTop: 6,
        },
        tabBarLabelStyle: {
          fontFamily: fonts.body,
          fontSize: 11,
          fontWeight: '600',
        },
        tabBarIconStyle: { marginBottom: -2 },
      }}
    >
      {/* 厨师端首位，食客端隐藏 */}
      <Tabs.Screen
        name="kitchen"
        options={{
          title: '厨房',
          href: isChef ? undefined : null,
          tabBarIcon: ({ color, focused }) => <FlameIcon color={toStroke(color)} focused={focused} />,
        }}
      />
      {/* 食客端首位，厨师端隐藏 */}
      <Tabs.Screen
        name="diner"
        options={{
          title: '点餐',
          href: isChef ? null : undefined,
          tabBarIcon: ({ color, focused }) => <BowlIcon color={toStroke(color)} focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="orders"
        options={{
          // v1.7：食客端第二个 Tab 从「订单」改成「三餐」，与页面里的今日三餐看板对齐
          title: '三餐',
          href: isChef ? null : undefined,
          tabBarIcon: ({ color, focused }) => <ReceiptIcon color={toStroke(color)} focused={focused} />,
        }}
      />
      {/* 两种角色都有，只是叫法不同：大厨是「菜库」，食客是「我的菜库」 */}
      <Tabs.Screen
        name="dishes"
        options={{
          title: isChef ? '菜库' : '我的菜库',
          tabBarIcon: ({ color, focused }) => <BookIcon color={toStroke(color)} focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: '我的',
          tabBarIcon: ({ color, focused }) => <PersonIcon color={toStroke(color)} focused={focused} />,
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg,
  },
  loadingText: {
    color: colors.inkMuted,
  },
});
