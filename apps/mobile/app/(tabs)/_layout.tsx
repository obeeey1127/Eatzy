/**
 * 动态角色底部 Tab（对齐 docs/02 §1 视角模型）：
 *   大厨视角 → 点餐 / 厨房 / 菜库 / 我的
 *   食客视角 → 点餐 / 订单 / 我的
 * 隐藏靠 href: null，路由文件本身永远存在，所以任何跳转都不会 404。
 */
import { Redirect, Tabs } from 'expo-router';
import { StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BowlIcon, BookIcon, FlameIcon, PersonIcon, ReceiptIcon } from '../../src/components/icons';
import { useAppStore } from '../../src/store/useAppStore';
import { colors, fonts, hairline, typography } from '../../src/theme/tokens';

const toStroke = (value: unknown): string =>
  typeof value === 'string' ? value : colors.inkMuted;

export default function TabsLayout() {
  const isHydrated = useAppStore((state) => state.isHydrated);
  const hasSeenOnboarding = useAppStore((state) => state.hasSeenOnboarding);
  const isAuthenticated = useAppStore((state) => state.isAuthenticated);
  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const activeViewMode = useAppStore((state) => state.activeViewMode);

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

  const isChefView = activeViewMode === 'CHEF';

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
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
      <Tabs.Screen
        name="diner"
        options={{
          title: '点餐',
          tabBarIcon: ({ color, focused }) => <BowlIcon color={toStroke(color)} focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="kitchen"
        options={{
          title: '厨房',
          href: isChefView ? undefined : null,
          tabBarIcon: ({ color, focused }) => <FlameIcon color={toStroke(color)} focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="orders"
        options={{
          title: '订单',
          href: isChefView ? null : undefined,
          tabBarIcon: ({ color, focused }) => <ReceiptIcon color={toStroke(color)} focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="dishes"
        options={{
          title: '菜库',
          href: isChefView ? undefined : null,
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