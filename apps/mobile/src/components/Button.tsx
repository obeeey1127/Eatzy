/**
 * 主按钮体系 —— 朱砂红只出现在「用户此刻要做的事」上（§6.1 用色纪律）。
 * 最小可点区域一律 ≥44pt（§6.4），厨房模式传 size="lg" 直接拿 56pt。
 */
import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

import { colors, fonts, radius, shadow, touch, type ColorToken } from '../theme/tokens';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

interface VariantTokens {
  background: string;
  pressedBackground: string;
  border: string;
  text: string;
  iconColor: ColorToken;
}

const VARIANTS: Record<ButtonVariant, VariantTokens> = {
  // 主按钮：朱砂红实底
  primary: {
    background: colors.cinnabar,
    pressedBackground: colors.cinnabarPressed,
    border: 'transparent',
    text: colors.onCinnabar,
    iconColor: 'onCinnabar',
  },
  // 次按钮：墨黑描边、米白面
  secondary: {
    background: colors.bgCard,
    pressedBackground: colors.bgSunken,
    border: colors.ink,
    text: colors.ink,
    iconColor: 'ink',
  },
  // 幽灵按钮：无底无边，只留文字
  ghost: {
    background: 'transparent',
    pressedBackground: colors.bgSunken,
    border: 'transparent',
    text: colors.cinnabar,
    iconColor: 'cinnabar',
  },
  // 危险按钮：朱砂淡染底 + 朱砂描边（驳回 / 移除成员 / 注销）
  danger: {
    background: colors.cinnabarWash,
    pressedBackground: '#F0D6CD',
    border: colors.cinnabar,
    text: colors.cinnabar,
    iconColor: 'cinnabar',
  },
};

const SIZES: Record<ButtonSize, { height: number; paddingHorizontal: number; fontSize: number }> =
  {
    sm: { height: touch.min, paddingHorizontal: 12, fontSize: 14 },
    md: { height: 48, paddingHorizontal: 16, fontSize: 15 },
    lg: { height: 54, paddingHorizontal: 20, fontSize: 17 },
  };

export interface ButtonProps {
  label?: string;
  children?: ReactNode;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  leftIcon?: ReactNode;
  /** 用于需要更克制边距的场景，如「跳过」这类小幽灵按钮 */
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  accessibilityLabel?: string;
  testID?: string;
}

export function Button({
  label,
  children,
  onPress,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  fullWidth = false,
  leftIcon,
  compact = false,
  style,
  textStyle,
  accessibilityLabel,
  testID,
}: ButtonProps) {
  const tokens = VARIANTS[variant];
  const metrics = SIZES[size];
  const isInactive = disabled || loading;

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: isInactive, busy: loading }}
      disabled={isInactive}
      onPress={onPress}
      // 小尺寸按钮在行内布局里靠 hitSlop 补足 44pt 触控区
      hitSlop={size === 'sm' ? 6 : 0}
      style={({ pressed }) => [
        styles.base,
        {
          minHeight: metrics.height,
          paddingVertical: 6,
          paddingHorizontal: compact ? 4 : metrics.paddingHorizontal,
          borderRadius: radius.pill,
          backgroundColor: pressed ? tokens.pressedBackground : tokens.background,
          borderColor: tokens.border,
        },
        variant === 'primary' && !isInactive ? shadow.card : null,
        fullWidth ? styles.fullWidth : null,
        isInactive ? styles.inactive : null,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={tokens.text} />
      ) : (
        <View style={styles.content}>
          {leftIcon ? <View style={styles.icon}>{leftIcon}</View> : null}
          {label ? (
            <Text
              style={[
                styles.label,
                { color: tokens.text, fontSize: metrics.fontSize },
                textStyle,
              ]}
            >
              {label}
            </Text>
          ) : (
            children
          )}
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 1,
  },
  icon: {
    marginRight: 6,
  },
  label: {
    fontFamily: fonts.body,
    fontWeight: '600',
    textAlign: 'center',
    flexShrink: 1,
  },
  fullWidth: {
    alignSelf: 'stretch',
  },
  inactive: {
    opacity: 0.45,
  },
});

export default Button;