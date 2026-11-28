/**
 * 方印角标（v3.0 印章体系）：
 * 取消圆润大药丸与高饱和重描边，改为 4pt 微润方印：
 * 极淡底色承载高对比度文字，仅朱砂印记保留一笔极细印框，辨识度清晰而克制。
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
  ink: { background: colors.bgSunken, border: 'transparent', text: colors.ink },
  cinnabar: { background: colors.cinnabarWash, border: colors.cinnabarLine, text: colors.cinnabar },
  amber: { background: colors.amberWash, border: 'transparent', text: colors.amber },
  moss: { background: colors.mossWash, border: 'transparent', text: colors.moss },
  muted: { background: colors.bgSunken, border: 'transparent', text: colors.inkMuted },
};

export interface TagBadgeProps {
  label: string;
  tone?: BadgeTone;
  size?: BadgeSize;
  /** 实底印章样式（如朱砂实心印记） */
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
          { color: solid ? colors.onCinnabar : tokens.text },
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
    borderRadius: radius.xs,
    borderWidth: hairline,
    alignSelf: 'flex-start',
  },
  sm: {
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  md: {
    paddingHorizontal: space.xs + 2,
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
