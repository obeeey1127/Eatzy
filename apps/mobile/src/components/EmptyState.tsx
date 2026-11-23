/**
 * 空态 / 异常态（§7）：水墨小插画 + 一句人话 + 一个行动按钮。
 * 文案由调用方传入，禁止在这里写「暂无数据」这类机器话术。
 */
import type { ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors, space, typography } from '../theme/tokens';
import { Button } from './Button';
import { EatzyIllustration, type IllustrationName } from './Illustrations';

export interface EmptyStateProps {
  /** 缺省用 empty-menu */
  illustration?: IllustrationName;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryLabel?: string;
  onSecondary?: () => void;
  /** 插画尺寸，默认 168 宽（等比 134 高） */
  illustrationWidth?: number;
  footer?: ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function EmptyState({
  illustration = 'empty-menu',
  title,
  description,
  actionLabel,
  onAction,
  secondaryLabel,
  onSecondary,
  illustrationWidth = 168,
  footer,
  style,
}: EmptyStateProps) {
  return (
    <View style={[styles.root, style]}>
      <EatzyIllustration name={illustration} width={illustrationWidth} />
      <Text style={[typography.h2, styles.title]}>{title}</Text>
      {description ? (
        <Text style={[typography.body, styles.description]}>{description}</Text>
      ) : null}
      {actionLabel && onAction ? (
        <Button label={actionLabel} onPress={onAction} style={styles.action} size="md" />
      ) : null}
      {secondaryLabel && onSecondary ? (
        <Button
          label={secondaryLabel}
          onPress={onSecondary}
          variant="ghost"
          size="sm"
          style={styles.secondary}
        />
      ) : null}
      {footer}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: space.xxl,
    paddingHorizontal: space.xl,
    gap: space.sm,
  },
  title: {
    textAlign: 'center',
    marginTop: space.xs,
  },
  description: {
    textAlign: 'center',
    color: colors.inkMuted,
    maxWidth: 280,
  },
  action: {
    marginTop: space.md,
    minWidth: 160,
  },
  secondary: {
    marginTop: space.xxs,
  },
});

export default EmptyState;