/**
 * v1.2 「✨ 家人心愿菜」暖色区块。
 *
 * 食客许愿的菜不在菜库里，但那是这一餐最真实的期待，所以在厨房看板 / 订单详情 /
 * 我的订单三处都要显眼。大厨视角多出三颗按钮：
 *  「记下了」(ACCEPTED) / 「下次吧」(DECLINED) / 「＋ 收入菜库」(带着菜名跳新建菜品页)。
 */
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { WISH_STATUS_LABELS, type OrderWish, type WishStatus } from '@eatzy/shared';

import { colors, fonts, hairline, radius, space, typography } from '../theme/tokens';
import { Button } from './Button';
import { TagBadge, type BadgeTone } from './TagBadge';

const WISH_TONE: Record<WishStatus, BadgeTone> = {
  PENDING: 'amber',
  ACCEPTED: 'moss',
  DECLINED: 'muted',
};

export interface OrderWishesProps {
  wishes: OrderWish[];
  /** 传了才渲染操作按钮（只有大厨厨房页传） */
  onReply?: (wish: OrderWish, status: 'ACCEPTED' | 'DECLINED') => void;
  /** 「＋ 收入菜库」：把心愿菜名带进新建菜品页 */
  onAddToDishBook?: (wish: OrderWish) => void;
  /** 正在提交的那条心愿 id，用于禁用按钮 */
  busyWishId?: string | null;
  /** 只显示未回复的心愿（厨房看板的待办视角） */
  pendingOnly?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function OrderWishes({
  wishes,
  onReply,
  onAddToDishBook,
  busyWishId,
  pendingOnly = false,
  style,
}: OrderWishesProps) {
  const list = pendingOnly ? wishes.filter((wish) => wish.status === 'PENDING') : wishes;
  if (list.length === 0) {
    return null;
  }

  return (
    <View style={[styles.root, style]}>
      <Text style={styles.title}>✨ 家人心愿菜</Text>
      {list.map((wish) => {
        const busy = busyWishId === wish.id;
        return (
          <View key={wish.id} style={styles.row}>
            <View style={styles.rowHeader}>
              <Text style={styles.dishName} numberOfLines={1}>
                {wish.dishName}
              </Text>
              <TagBadge label={WISH_STATUS_LABELS[wish.status]} tone={WISH_TONE[wish.status]} />
            </View>
            <Text style={[typography.caption, styles.meta]}>
              {wish.requesterName} 许愿
              {wish.remark ? ` · ${wish.remark}` : ''}
            </Text>
            {wish.replyNote ? (
              <Text style={[typography.caption, styles.replyNote]}>
                大厨回复：{wish.replyNote}
              </Text>
            ) : null}

            {wish.status === 'PENDING' && onReply ? (
              <View style={styles.actions}>
                <Button
                  label="记下了"
                  size="sm"
                  disabled={busy}
                  onPress={() => onReply(wish, 'ACCEPTED')}
                />
                <Button
                  label="下次吧"
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onPress={() => onReply(wish, 'DECLINED')}
                />
                {onAddToDishBook ? (
                  <Button
                    label="＋ 收入菜库"
                    variant="ghost"
                    size="sm"
                    onPress={() => onAddToDishBook(wish)}
                  />
                ) : null}
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 6,
    backgroundColor: colors.amberWash,
    borderRadius: radius.md,
    borderWidth: hairline,
    borderColor: colors.amber,
    padding: space.sm,
  },
  title: {
    fontFamily: fonts.brand,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '700',
    color: colors.ink,
  },
  row: {
    gap: 3,
    borderTopWidth: hairline,
    borderTopColor: 'rgba(201, 138, 45, 0.28)',
    paddingTop: 6,
  },
  rowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  dishName: {
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: 15,
    fontWeight: '600',
    color: colors.ink,
  },
  meta: {
    color: colors.inkSoft,
  },
  replyNote: {
    color: colors.moss,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    flexWrap: 'wrap',
    marginTop: 2,
  },
});

export default OrderWishes;
