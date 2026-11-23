/**
 * 暖米白卡片：bgCard 面 + 1px line 描边 + radius.md（§6.5）。
 * 新中式不用重投影，卡片靠「纸的边界」区分层，不靠阴影堆叠。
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

import { colors, hairline, radius, shadow, space, typography } from '../theme/tokens';

export interface CardProps {
  children: ReactNode;
  onPress?: () => void;
  /** 内边距，默认 16；传 0 用于需要贴边图片的卡片 */
  padding?: number;
  /** 朱砂淡染底（警示/选中） */
  tone?: 'plain' | 'wash' | 'sunken' | 'moss';
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

const TONE_BACKGROUND: Record<NonNullable<CardProps['tone']>, string> = {
  plain: colors.bgCard,
  wash: colors.cinnabarWash,
  sunken: colors.bgSunken,
  moss: colors.mossWash,
};

const TONE_BORDER: Record<NonNullable<CardProps['tone']>, string> = {
  plain: colors.line,
  wash: colors.cinnabar,
  sunken: colors.line,
  moss: colors.moss,
};

export function Card({
  children,
  onPress,
  padding = space.md,
  tone = 'plain',
  style,
  accessibilityLabel,
}: CardProps) {
  const surface: StyleProp<ViewStyle> = [
    styles.base,
    {
      backgroundColor: TONE_BACKGROUND[tone],
      borderColor: TONE_BORDER[tone],
      padding,
    },
    tone === 'plain' ? shadow.card : null,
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
    borderWidth: hairline,
    overflow: 'hidden',
  },
  pressed: {
    opacity: 0.86,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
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