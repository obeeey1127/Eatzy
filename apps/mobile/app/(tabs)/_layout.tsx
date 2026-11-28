/**
 * 底部 Tab（v1.8 四项导航重构）。
 *
 * 所有角色统一 4 个清晰 Tab，顺序固定为「主工作台 · 记录 · 菜库 · 我的」：
 *   厨师（CHEF）：厨房 / 记录 / 菜库 / 我的
 *   食客（DINER）：三餐 / 记录 / 我的菜库 / 我的
 *
 * 为什么把「记录」提到 Tab 层：
 *  以前餐次记录藏在「更多 ⋯」浮层和「我的」二级页里，家里想回顾「上周吃了什么」
 *  要翻三层。现在它是每个人的高频动作，值得一个固定入口。
 *
 * 为什么食客的「点餐」Tab 被隐藏（href: null）：
 *  三餐看板已经能一站式完成「确认回家吃饭 → 看菜单 → 加菜 → 提交」，
 *  再留一个独立的点餐 Tab 就是两个入口做同一件事。`diner.tsx` 仍然保留，
 *  只作为旧深链的重定向壳，确保历史链接零 404。
 *
 * 5+1 个 `<Tabs.Screen>` 全部**静态声明**，只用 `href: null` 隐藏不该出现的入口：
 *  Expo Router 58 上条件插入会改动 Tab 容器结构，角色切换（交接成功）时整组
 *  Tab 会被卸载重挂，页面滚动位置与弹层状态全部丢失。
 */
import { Redirect, Tabs } from 'expo-router';
import { Platform, Pressable, StyleSheet, Text } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  BookIcon,
  BowlIcon,
  FlameIcon,
  HistoryIcon,
  PersonIcon,
  ReceiptIcon,
} from '../../src/components/icons';
import { selectMyRole, useAppStore } from '../../src/store/useAppStore';
import { colors, fonts, hairline, typography } from '../../src/theme/tokens';

/** RN 0.88 的 tabBarIcon color 是 ColorValue，图标只吃 string，这里统一收口 */
const toStroke = (value: unknown): string =>
  typeof value === 'string' ? value : colors.inkMuted;

export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const bottomInset = Platform.OS === 'web' ? 0 : insets.bottom;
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
          height: 62 + bottomInset,
          paddingTop: 0,
          paddingBottom: bottomInset,
        },
        tabBarItemStyle: {
          height: 60,
          paddingTop: 6,
          paddingBottom: 6,
          justifyContent: 'center',
          alignItems: 'center',
        },
        tabBarLabelStyle: {
          fontFamily: fonts.body,
          fontSize: 11,
          lineHeight: 15,
          fontWeight: '600',
          marginTop: 2,
          marginBottom: 0,
        },
        tabBarIconStyle: {
          width: 24,
          height: 24,
          marginTop: 0,
          marginBottom: 0,
        },
      }}
    >
      {/* ① 主工作台：大厨是厨房，食客是三餐 */}
      <Tabs.Screen
        name="kitchen"
        options={{
          title: '厨房',
          href: isChef ? undefined : null,
          tabBarIcon: ({ color, focused }) => <FlameIcon color={toStroke(color)} focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="orders"
        options={{
          title: '三餐',
          href: isChef ? null : undefined,
          tabBarIcon: ({ color, focused }) => <ReceiptIcon color={toStroke(color)} focused={focused} />,
        }}
      />
      {/* ② 记录：所有角色共用（v1.8 从二级页提升为一级 Tab） */}
      <Tabs.Screen
        name="history"
        options={{
          title: '记录',
          tabBarIcon: ({ color, focused }) => (
            <HistoryIcon color={toStroke(color)} focused={focused} />
          ),
        }}
      />
      {/* ③ 菜库：大厨叫「菜库」，食客叫「我的菜库」 */}
      <Tabs.Screen
        name="dishes"
        options={{
          title: isChef ? '菜库' : '我的菜库',
          tabBarIcon: ({ color, focused }) => <BookIcon color={toStroke(color)} focused={focused} />,
        }}
      />
      {/* ④ 我的 */}
      <Tabs.Screen
        name="profile"
        options={{
          title: '我的',
          tabBarIcon: ({ color, focused }) => <PersonIcon color={toStroke(color)} focused={focused} />,
        }}
      />
      {/*
        已退役的「点餐」Tab：永远隐藏，仅保留路由本身承接旧深链。
        文件 diner.tsx 现在是重定向壳（食客 → 三餐，大厨 → 厨房）。
      */}
      <Tabs.Screen
        name="diner"
        options={{
          title: '点餐',
          href: null,
          tabBarIcon: ({ color, focused }) => <BowlIcon color={toStroke(color)} focused={focused} />,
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
