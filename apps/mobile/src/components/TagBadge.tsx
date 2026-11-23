/**
 * 状态标签 —— 角标是新中式页面里唯一的「颜色信号」，
 * 因此色义必须严格一致：墨黑=常态/拿手菜，赭黄=心愿单/待办，苔绿=成功，朱砂=需注意。
 */
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import {
  DISH_STATUS_LABELS,
  ITEM_STATUS_LABELS,
  ORDER_STATUS_LABELS,
  type DishStatus,
  type ItemStatus,
  type OrderStatus,
} from '@eatzy/shared';

import { colors, fonts, hairline, radius, space } from '../theme/tokens';

export type BadgeTone = 'ink' | 'cinnabar' | 'amber' | 'moss' | 'muted';
export type BadgeSize = 'sm' | 'md';

interface ToneTokens {
  background: string;
  border: string;
  text: string;
}

const TONES: Record<BadgeTone, ToneTokens> = {
  ink: { background: colors.bgSunken, border: colors.ink, text: colors.ink },
  cinnabar: { background: colors.cinnabarWash, border: colors.cinnabar, text: colors.cinnabar },
  amber: { background: colors.amberWash, border: colors.amber, text: colors.amber },
  moss: { background: colors.mossWash, border: colors.moss, text: colors.moss },
  muted: { background: colors.bgSunken, border: colors.line, text: colors.inkMuted },
};

export interface TagBadgeProps {
  label: string;
  tone?: BadgeTone;
  size?: BadgeSize;
  /** 实底样式（如朱砂 tiny 计数徽标） */
  solid?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function TagBadge({ label, tone = 'ink', size = 'sm', solid = false, style }: TagBadgeProps) {
  const tokens = TONES[tone];
  return (
    <View
      style={[
        styles.base,
        size === 'md' ? styles.md : styles.sm,
        {
          backgroundColor: solid ? tokens.text : tokens.background,
          borderColor: solid ? tokens.text : tokens.border,
        },
        style,
      ]}
    >
      <Text
        numberOfLines={1}
        style={[
          styles.label,
          size === 'md' ? styles.labelMd : styles.labelSm,
          { color: solid ? colors.bgCard : tokens.text },
        ]}
      >
        {label}
      </Text>
    </View>
  );
}

const DISH_TONE: Record<DishStatus, BadgeTone> = {
  CAN_COOK: 'ink',
  WANT_TO_TRY: 'amber',
};

const ORDER_TONE: Record<OrderStatus, BadgeTone> = {
  OPEN: 'amber',
  LOCKED: 'ink',
  APPROVED: 'moss',
  COMPLETED: 'muted',
  CANCELLED: 'muted',
};

const ITEM_TONE: Record<ItemStatus, BadgeTone> = {
  PENDING: 'amber',
  CONFIRMED: 'moss',
  REJECTED: 'cinnabar',
  ADJUSTED: 'ink',
};

export function DishStatusTag({ status }: { status: DishStatus }) {
  return <TagBadge label={DISH_STATUS_LABELS[status] ?? status} tone={DISH_TONE[status] ?? 'muted'} />;
}

export function OrderStatusTag({ status }: { status: OrderStatus }) {
  return (
    <TagBadge label={ORDER_STATUS_LABELS[status] ?? status} tone={ORDER_TONE[status] ?? 'muted'} />
  );
}

export function ItemStatusTag({ status }: { status: ItemStatus }) {
  return <TagBadge label={ITEM_STATUS_LABELS[status] ?? status} tone={ITEM_TONE[status] ?? 'muted'} />;
}

const styles = StyleSheet.create({
  base: {
    borderRadius: radius.pill,
    borderWidth: hairline,
    alignSelf: 'flex-start',
  },
  sm: {
    paddingHorizontal: space.xs,
    paddingVertical: 2,
  },
  md: {
    paddingHorizontal: space.sm,
    paddingVertical: 4,
  },
  label: {
    fontFamily: fonts.body,
    fontWeight: '600',
  },
  labelSm: {
    fontSize: 11,
    lineHeight: 16,
  },
  labelMd: {
    fontSize: 13,
    lineHeight: 18,
  },
});

export default TagBadge;