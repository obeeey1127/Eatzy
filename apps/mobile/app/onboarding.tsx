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
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BottomSheet, Button, EatzyIllustration } from '../src/components';
import {
  BRAND,
  NOTIFICATION_PITCH,
  ONBOARDING_SLIDES,
  type OnboardingSlide,
} from '../src/content/onboarding';
import { useAppStore } from '../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, touch, typography } from '../src/theme/tokens';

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

  const totalText = String(ONBOARDING_SLIDES.length).padStart(2, '0');

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <View style={styles.brandRow}>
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
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="跳过引导，直接去登录"
          onPress={() => {
            void finish();
          }}
          style={({ pressed }) => [styles.skip, pressed ? styles.skipPressed : null]}
        >
          <Text style={[typography.caption, styles.skipText]}>跳过</Text>
        </Pressable>
      </View>

      <FlatList
        ref={listRef}
        data={ONBOARDING_SLIDES}
        keyExtractor={(item) => item.id}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={handleScroll}
        style={styles.pager}
        contentContainerStyle={styles.pagerContent}
        getItemLayout={(_, itemIndex) => ({
          length: width,
          offset: width * itemIndex,
          index: itemIndex,
        })}
        renderItem={({ item, index: itemIndex }) => (
          <View style={[styles.slide, { width }]}>
            <View style={styles.ledgerSheet}>
              <View style={styles.folioRow}>
                <Text style={styles.folioNum}>
                  {String(itemIndex + 1).padStart(2, '0')} / {totalText}
                </Text>
                <View style={styles.folioRule} />
              </View>
              <View style={styles.illustrationWell}>
                <EatzyIllustration
                  name={item.illustration}
                  width={216}
                  accessibilityLabel={item.illustrationAlt}
                />
              </View>
              <View style={styles.copyBlock}>
                <Text style={[typography.display, styles.slideTitle]}>{item.title}</Text>
                <Text style={[typography.body, styles.slideSubtitle]}>{item.subtitle}</Text>
              </View>
            </View>
          </View>
        )}
      />

      <View style={styles.footer}>
        <View style={styles.indicators} accessibilityRole="adjustable">
          {ONBOARDING_SLIDES.map((slide, dotIndex) => (
            <View
              key={slide.id}
              style={[
                styles.indicator,
                dotIndex === index ? styles.indicatorActive : null,
              ]}
            />
          ))}
        </View>
        <Button label={isLast ? '开始用' : '下一步'} size="lg" fullWidth onPress={handleNext} />
      </View>

      <BottomSheet
        visible={pitchVisible}
        onClose={() => setPitchVisible(false)}
        title={NOTIFICATION_PITCH.title}
        scrollable={false}
        footer={
          <>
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
              size="md"
              fullWidth
              onPress={() => {
                setPitchVisible(false);
                void finish();
              }}
            />
          </>
        }
      >
        <Text style={[typography.body, styles.pitchBody]}>{NOTIFICATION_PITCH.body}</Text>
      </BottomSheet>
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
    justifyContent: 'space-between',
    paddingHorizontal: space.xl,
    paddingTop: space.xs,
    paddingBottom: space.sm,
    borderBottomWidth: hairline,
    borderBottomColor: colors.line,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  logo: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    borderWidth: hairline,
    borderColor: colors.line,
  },
  brandName: {
    fontFamily: fonts.brand,
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '700',
    letterSpacing: 2,
    color: colors.ink,
  },
  brandTagline: {
    letterSpacing: 1,
  },
  skip: {
    minHeight: touch.min,
    minWidth: touch.min,
    paddingHorizontal: space.sm,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  skipPressed: {
    backgroundColor: colors.bgSunken,
  },
  skipText: {
    color: colors.inkSoft,
    fontWeight: '600',
  },
  pager: {
    flex: 1,
  },
  pagerContent: {
    alignItems: 'center',
  },
  slide: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: space.xl,
    paddingVertical: space.lg,
  },
  ledgerSheet: {
    backgroundColor: colors.bgCard,
    borderRadius: radius.md,
    borderWidth: hairline,
    borderColor: colors.line,
    padding: space.lg,
    gap: space.lg,
  },
  folioRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  folioNum: {
    fontFamily: fonts.num,
    fontSize: 12,
    lineHeight: 16,
    color: colors.inkMuted,
    fontVariant: ['tabular-nums'],
  },
  folioRule: {
    flex: 1,
    height: hairline,
    backgroundColor: colors.line,
  },
  illustrationWell: {
    backgroundColor: colors.bgSunken,
    borderRadius: radius.sm,
    paddingVertical: space.xl,
    paddingHorizontal: space.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copyBlock: {
    gap: space.xs,
    paddingHorizontal: space.xxs,
  },
  slideTitle: {
    fontSize: 25,
    lineHeight: 33,
    textAlign: 'left',
  },
  slideSubtitle: {
    textAlign: 'left',
    color: colors.inkSoft,
  },
  footer: {
    paddingHorizontal: space.xl,
    paddingTop: space.xs,
    paddingBottom: space.lg,
    gap: space.md,
  },
  indicators: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
  },
  indicator: {
    width: 8,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.lineStrong,
  },
  indicatorActive: {
    width: 24,
    backgroundColor: colors.cinnabar,
  },
  pitchBody: {
    color: colors.inkSoft,
    lineHeight: 23,
  },
});
