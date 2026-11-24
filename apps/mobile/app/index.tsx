/**
 * 路由分发入口（P00 后的分流闸门）：
 *   未看引导 → /onboarding
 *   未登录   → /auth/login
 *   无家庭   → /family/setup
 *   就绪     → /(tabs)/orders（食客三餐）/ (tabs)/kitchen（大厨）
 * 只有这里做「去哪」的判断，页面内部不再各自猜登录态。
 */
import { Redirect } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Animated, Image, StyleSheet, Text, View } from 'react-native';

import { BRAND } from '../src/content/onboarding';
import { selectMyRole, useAppStore } from '../src/store/useAppStore';
import { colors, fonts, space, typography } from '../src/theme/tokens';

function BrandSplash() {
  const opacity = useRef(new Animated.Value(0)).current;
  const lift = useRef(new Animated.Value(8)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(opacity, { toValue: 1, duration: 420, useNativeDriver: true }),
      Animated.timing(lift, { toValue: 0, duration: 420, useNativeDriver: true }),
    ]).start();
  }, [lift, opacity]);

  return (
    <View style={styles.splash}>
      <Animated.View style={{ opacity, transform: [{ translateY: lift }] }}>
        <Image
          source={require('../assets/brand-logo.jpeg')}
          style={styles.logo}
          resizeMode="cover"
          accessibilityLabel="易吃 Eatzy 品牌标志"
        />
      </Animated.View>
      <Text style={[typography.display, styles.brandName]}>{BRAND.nameZh}</Text>
      <Text style={[typography.caption, styles.tagline]}>{BRAND.tagline}</Text>
    </View>
  );
}

export default function Index() {
  const isHydrated = useAppStore((state) => state.isHydrated);
  const hasSeenOnboarding = useAppStore((state) => state.hasSeenOnboarding);
  const isAuthenticated = useAppStore((state) => state.isAuthenticated);
  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const families = useAppStore((state) => state.families);
  const myRole = useAppStore(selectMyRole);

  if (!isHydrated) {
    return <BrandSplash />;
  }
  if (!hasSeenOnboarding) {
    return <Redirect href="/onboarding" />;
  }
  if (!isAuthenticated) {
    return <Redirect href="/auth/login" />;
  }
  if (families.length === 0 || !activeFamilyId) {
    return <Redirect href="/family/setup" />;
  }
  // 真实角色落点：厨师进厨房，食客进点餐。
  // myRole 未就绪（成员列表还没拉到）时继续停在品牌页，不要默认跳 diner——
  // 那会让大厨冷启动时先闪一下食客界面。
  if (myRole === null) {
    return <BrandSplash />;
  }
  return <Redirect href={myRole === 'CHEF' ? '/(tabs)/kitchen' : '/(tabs)/orders'} />;
}

const styles = StyleSheet.create({
  splash: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  logo: {
    width: 112,
    height: 112,
    borderRadius: 24,
    marginBottom: space.xs,
  },
  brandName: {
    fontFamily: fonts.brand,
    letterSpacing: 4,
  },
  tagline: {
    letterSpacing: 1,
  },
});