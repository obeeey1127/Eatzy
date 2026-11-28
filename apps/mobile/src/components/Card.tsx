/**
 * 素笺卡片（v3.0 表面梯级纪律）：
 * 靠宣纸明度阶差与 1px 墨丝发丝线分层，绝不同时叠边框与投影（Hallmark F24）。
 * `sunken` 态为无边框温润纸井，用于弱化次要区域、避免卡片套卡片。
 */
import type { ReactNode } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

import { colors, hairline, radius, space, typography } from '../theme/tokens';

export interface CardProps {
  children: ReactNode;
  onPress?: () => void;
  /** 内边距，默认 16；传 0 用于需要贴边图片的卡片 */
  padding?: number;
  /**
   * plain: 素笺白面 + 1px 发丝线（主区块）
   * wash: 朱砂淡染面 + 细朱砂线（警示 / 重要状态）
   * sunken: 温润纸井，无外框（次要信息块 / 内嵌面板）
   * moss: 苔绿淡染面 + 细苔绿线（完成 / 已确认提示）
   */
  tone?: 'plain' | 'wash' | 'sunken' | 'moss';
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

const TONE_SURFACE: Record<
  NonNullable<CardProps['tone']>,
  { bg: string; border: string; borderWidth: number }
> = {
  plain: { bg: colors.bgCard, border: colors.line, borderWidth: hairline },
  wash: { bg: colors.cinnabarWash, border: colors.cinnabarLine, borderWidth: hairline },
  sunken: { bg: colors.bgSunken, border: 'transparent', borderWidth: 0 },
  moss: { bg: colors.mossWash, border: colors.mossLine, borderWidth: hairline },
};

export function Card({
  children,
  onPress,
  padding = space.md,
  tone = 'plain',
  style,
  accessibilityLabel,
}: CardProps) {
  const recipe = TONE_SURFACE[tone];
  const surface: StyleProp<ViewStyle> = [
    styles.base,
    {
      backgroundColor: recipe.bg,
      borderColor: recipe.border,
      borderWidth: recipe.borderWidth,
      padding,
    },
    style,
  ];

  if (!onPress) {
    return <View style={surface}>{children}</View>;
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => [surface, pressed ? styles.pressed : null]}
    >
      {children}
    </Pressable>
  );
}

export interface CardTitleProps {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  style?: StyleProp<TextStyle>;
}

export function CardTitle({ title, subtitle, right, style }: CardTitleProps) {
  return (
    <View style={styles.titleRow}>
      <View style={styles.titleText}>
        <Text style={[typography.h2, style]}>{title}</Text>
        {subtitle ? (
          <Text style={[typography.caption, styles.subtitle]}>{subtitle}</Text>
        ) : null}
      </View>
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: radius.md,
    overflow: 'hidden',
  },
  pressed: {
    backgroundColor: colors.bgPressed,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  titleText: {
    flex: 1,
    gap: 2,
  },
  subtitle: {
    marginTop: 2,
  },
});

export default Card;
