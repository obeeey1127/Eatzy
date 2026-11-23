/**
 * 全局轻量提示：底部 toast，不打断操作（§7 服务端错误 / 勾选撤销等都用它）。
 * ToastHost 挂在根布局，业务代码只调 store 的 showToast，不各自造弹窗。
 */
import { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';

import { colors, fonts, radius, shadow, space } from '../theme/tokens';
import { useAppStore, type ToastTone } from '../store/useAppStore';

const TONE_ACCENT: Record<ToastTone, string> = {
  info: colors.ink,
  success: colors.moss,
  warn: colors.amber,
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

/** 挂在 app/_layout.tsx，订阅 store 里的单条 toast */
export function ToastHost() {
  const toast = useAppStore((state) => state.toast);
  const dismissToast = useAppStore((state) => state.dismissToast);
  const translateY = useRef(new Animated.Value(12)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const toastId = toast?.id ?? null;

  useEffect(() => {
    if (toastId == null) {
      return;
    }
    translateY.setValue(12);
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
    <View style={styles.host} pointerEvents="none">
      <Animated.View style={{ opacity, transform: [{ translateY }] }}>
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
    bottom: 96,
    alignItems: 'center',
    paddingHorizontal: space.lg,
  },
  root: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    backgroundColor: colors.bgCard,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    maxWidth: 360,
    ...shadow.floating,
  },
  accent: {
    width: 4,
    height: 18,
    borderRadius: 2,
  },
  text: {
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: 14,
    lineHeight: 20,
    color: colors.ink,
  },
});

export default Toast;