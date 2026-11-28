/**
 * 全局轻量提示（v3.0 徽墨浮笺）：
 * 深炭墨底 + 宣纸浅字 + 左侧细色标，与浅色宣纸页面清晰分离，不再跟白卡片混成一团。
 */
import { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, fonts, radius, shadow, space } from '../theme/tokens';
import { useAppStore, type ToastTone } from '../store/useAppStore';

const TONE_ACCENT: Record<ToastTone, string> = {
  info: colors.lineStrong,
  success: colors.mossLine,
  warn: colors.amberLine,
  error: colors.cinnabar,
};

export interface ToastProps {
  message: string;
  tone?: ToastTone;
}

export function Toast({ message, tone = 'info' }: ToastProps) {
  return (
    <View style={styles.root} pointerEvents="none">
      <View style={[styles.accent, { backgroundColor: TONE_ACCENT[tone] }]} />
      <Text style={styles.text} numberOfLines={3}>
        {message}
      </Text>
    </View>
  );
}

/** 挂在 app/_layout.tsx，订阅 store 里的单条 toast；顶部安全区下方悬浮，避免压住底部主操作栏 */
export function ToastHost() {
  const insets = useSafeAreaInsets();
  const toast = useAppStore((state) => state.toast);
  const dismissToast = useAppStore((state) => state.dismissToast);
  const translateY = useRef(new Animated.Value(-12)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const toastId = toast?.id ?? null;

  useEffect(() => {
    if (toastId == null) {
      return;
    }
    translateY.setValue(-12);
    opacity.setValue(0);
    Animated.parallel([
      Animated.timing(translateY, { toValue: 0, duration: 180, useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true }),
    ]).start();

    const timer = setTimeout(() => {
      Animated.timing(opacity, { toValue: 0, duration: 160, useNativeDriver: true }).start(
        ({ finished }) => {
          if (finished) {
            dismissToast();
          }
        },
      );
    }, 2600);

    return () => clearTimeout(timer);
  }, [toastId, dismissToast, opacity, translateY]);

  if (!toast) {
    return null;
  }

  return (
    <View
      style={[styles.host, { top: Math.max(insets.top + 8, 52) }]}
      pointerEvents="box-none"
    >
      <Animated.View pointerEvents="none" style={{ opacity, transform: [{ translateY }] }}>
        <Toast message={toast.message} tone={toast.tone} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 100,
    alignItems: 'center',
    paddingHorizontal: space.lg,
  },
  root: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    backgroundColor: colors.ink,
    borderRadius: radius.control,
    paddingVertical: 11,
    paddingHorizontal: space.md,
    maxWidth: 356,
    ...shadow.floating,
  },
  accent: {
    width: 3,
    height: 16,
    borderRadius: 1.5,
  },
  text: {
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: 14,
    lineHeight: 20,
    color: colors.onCinnabar,
    fontWeight: '500',
  },
});

export default Toast;
