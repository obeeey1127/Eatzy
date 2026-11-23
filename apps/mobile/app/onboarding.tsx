/**
 * P00 启动 / 引导页：
 *   品牌位 → 3 页价值滑动（文案取自 assets/store-copy.json）→ 通知权限温润预说明卡 → 登录。
 * 不做启动瞬间的系统授权弹窗（App Review 与 §7 都要求先说明再询问）。
 */
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import {
  FlatList,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, EatzyIllustration } from '../src/components';
import { BRAND, NOTIFICATION_PITCH, ONBOARDING_SLIDES, type OnboardingSlide } from '../src/content/onboarding';
import { useAppStore } from '../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../src/theme/tokens';

export default function OnboardingScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const listRef = useRef<FlatList<OnboardingSlide>>(null);
  const [index, setIndex] = useState(0);
  const [pitchVisible, setPitchVisible] = useState(false);

  const completeOnboarding = useAppStore((state) => state.completeOnboarding);
  const markNotificationPitchSeen = useAppStore((state) => state.markNotificationPitchSeen);

  const isLast = index >= ONBOARDING_SLIDES.length - 1;

  async function finish() {
    markNotificationPitchSeen();
    await completeOnboarding();
    router.replace('/auth/login');
  }

  function handleNext() {
    if (isLast) {
      setPitchVisible(true);
      return;
    }
    listRef.current?.scrollToIndex({ index: index + 1, animated: true });
  }

  function handleScroll(event: NativeSyntheticEvent<NativeScrollEvent>) {
    const nextIndex = Math.round(event.nativeEvent.contentOffset.x / width);
    if (nextIndex !== index) {
      setIndex(Math.max(0, Math.min(ONBOARDING_SLIDES.length - 1, nextIndex)));
    }
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Image
          source={require('../assets/brand-logo.jpeg')}
          style={styles.logo}
          resizeMode="cover"
          accessibilityLabel="易吃品牌标志"
        />
        <View>
          <Text style={styles.brandName}>{BRAND.nameZh}</Text>
          <Text style={[typography.caption, styles.brandTagline]}>{BRAND.nameEn}</Text>
        </View>
      </View>

      <FlatList
        ref={listRef}
        data={ONBOARDING_SLIDES}
        keyExtractor={(item) => item.id}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={handleScroll}
        getItemLayout={(_, itemIndex) => ({
          length: width,
          offset: width * itemIndex,
          index: itemIndex,
        })}
        renderItem={({ item }) => (
          <View style={[styles.slide, { width }]}>
            <View style={styles.illustrationWrap}>
              <EatzyIllustration
                name={item.illustration}
                width={232}
                accessibilityLabel={item.illustrationAlt}
              />
            </View>
            <Text style={[typography.display, styles.slideTitle]}>{item.title}</Text>
            <Text style={[typography.body, styles.slideSubtitle]}>{item.subtitle}</Text>
          </View>
        )}
      />

      <View style={styles.dots}>
        {ONBOARDING_SLIDES.map((slide, dotIndex) => (
          <View
            key={slide.id}
            style={[
              styles.dot,
              dotIndex === index ? styles.dotActive : null,
            ]}
          />
        ))}
      </View>

      <View style={styles.footer}>
        <Button label={isLast ? '开始用' : '下一步'} size="lg" fullWidth onPress={handleNext} />
        <View style={styles.skipRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="跳过引导，直接去登录"
            onPress={() => {
              void finish();
            }}
            hitSlop={8}
            style={styles.skip}
          >
            <Text style={[typography.caption, styles.skipText]}>跳过</Text>
          </Pressable>
        </View>
      </View>

      <Modal
        visible={pitchVisible}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setPitchVisible(false)}
      >
        <View style={styles.pitchScrim}>
          <View style={styles.pitchCard}>
            <Text style={[typography.h1, styles.pitchTitle]}>{NOTIFICATION_PITCH.title}</Text>
            <Text style={[typography.body, styles.pitchBody]}>{NOTIFICATION_PITCH.body}</Text>
            <View style={styles.pitchActions}>
              <Button
                label={NOTIFICATION_PITCH.primaryLabel}
                size="lg"
                fullWidth
                onPress={() => {
                  setPitchVisible(false);
                  void finish();
                }}
              />
              <Button
                label={NOTIFICATION_PITCH.secondaryLabel}
                variant="ghost"
                size="sm"
                onPress={() => {
                  setPitchVisible(false);
                  void finish();
                }}
              />
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.xl,
    paddingTop: space.sm,
  },
  logo: {
    width: 44,
    height: 44,
    borderRadius: 12,
  },
  brandName: {
    fontFamily: fonts.brand,
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700',
    letterSpacing: 2,
    color: colors.ink,
  },
  brandTagline: {
    letterSpacing: 1,
  },
  slide: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.xl,
    paddingBottom: space.lg,
  },
  illustrationWrap: {
    marginBottom: space.xl,
  },
  slideTitle: {
    textAlign: 'center',
    marginBottom: space.sm,
  },
  slideSubtitle: {
    textAlign: 'center',
    color: colors.inkMuted,
    maxWidth: 300,
  },
  dots: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: space.sm,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.line,
  },
  dotActive: {
    width: 20,
    backgroundColor: colors.cinnabar,
  },
  footer: {
    paddingHorizontal: space.xl,
    paddingBottom: space.md,
    gap: space.xxs,
  },
  skipRow: {
    alignItems: 'flex-end',
  },
  skip: {
    paddingHorizontal: space.xs,
    paddingVertical: 6,
  },
  skipText: {
    color: colors.inkMuted,
  },
  pitchScrim: {
    flex: 1,
    backgroundColor: colors.scrim,
    alignItems: 'center',
    justifyContent: 'center',
    padding: space.xl,
  },
  pitchCard: {
    width: '100%',
    backgroundColor: colors.bgCard,
    borderRadius: radius.lg,
    borderWidth: hairline,
    borderColor: colors.line,
    padding: space.lg,
    gap: space.sm,
  },
  pitchTitle: {
    fontFamily: fonts.brand,
  },
  pitchBody: {
    color: colors.inkSoft,
  },
  pitchActions: {
    marginTop: space.xs,
    gap: space.xxs,
    alignItems: 'center',
  },
});