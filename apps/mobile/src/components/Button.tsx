/**
 * 按钮体系（v3.0 端方印章几何）：
 *  - 放弃满屏臃肿大药丸，改用 10pt 端方温角（radius.control）；
 *  - 朱砂红实底只留给当前屏唯一主行动；次按钮采用墨丝细框 + 素笺底，克制不抢戏；
 *  - 最小可点热区一律 >=44pt（厨房模式 lg 52pt）。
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

import { colors, fonts, hairline, radius, touch, type ColorToken } from '../theme/tokens';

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
  /** 主行动：印泥朱砂实底，无模糊投影 */
  primary: {
    background: colors.cinnabar,
    pressedBackground: colors.cinnabarPressed,
    border: colors.cinnabar,
    text: colors.onCinnabar,
    iconColor: 'onCinnabar',
  },
  /** 次行动：素笺底 + 温润墨丝边框 */
  secondary: {
    background: colors.bgCard,
    pressedBackground: colors.bgSunken,
    border: colors.lineStrong,
    text: colors.ink,
    iconColor: 'ink',
  },
  /** 幽灵按钮：无底无边，低调文字行动 */
  ghost: {
    background: 'transparent',
    pressedBackground: colors.bgSunken,
    border: 'transparent',
    text: colors.cinnabar,
    iconColor: 'cinnabar',
  },
  /** 危险行动：朱砂淡染底 + 细朱砂线（取消 / 驳回 / 注销） */
  danger: {
    background: colors.cinnabarWash,
    pressedBackground: colors.cinnabarWashPressed,
    border: colors.cinnabarLine,
    text: colors.cinnabar,
    iconColor: 'cinnabar',
  },
};

const SIZES: Record<ButtonSize, { height: number; paddingHorizontal: number; fontSize: number }> = {
  sm: { height: touch.min, paddingHorizontal: 14, fontSize: 14 },
  md: { height: 46, paddingHorizontal: 18, fontSize: 15 },
  lg: { height: 52, paddingHorizontal: 22, fontSize: 16 },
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
      hitSlop={size === 'sm' ? 4 : 0}
      style={({ pressed }) => [
        styles.base,
        {
          minHeight: metrics.height,
          paddingVertical: 6,
          paddingHorizontal: compact ? 6 : metrics.paddingHorizontal,
          borderRadius: radius.control,
          backgroundColor: pressed ? tokens.pressedBackground : tokens.background,
          borderColor: tokens.border,
        },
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
              numberOfLines={1}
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
    borderWidth: hairline,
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
