/**
 * 家人心愿菜区块（v3.0 赭黄淡染纸井）：
 * 淘汰 ✨ emoji 与硬编码 rgba 边框，改用 lucide Sparkles + 无外框淡染纸井 + 左侧 3px 秋香竖标。
 */
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { WISH_STATUS_LABELS, type OrderWish, type WishStatus } from '@eatzy/shared';
import { Plus, Sparkles } from 'lucide-react-native';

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
  onReply?: (wish: OrderWish, status: 'ACCEPTED' | 'DECLINED') => void;
  onAddToDishBook?: (wish: OrderWish) => void;
  busyWishId?: string | null;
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
      <View style={styles.accentRule} />
      <View style={styles.titleRow}>
        <Sparkles size={14} strokeWidth={1.85} color={colors.amber} />
        <Text style={styles.title}>家人心愿菜</Text>
      </View>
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
              {wish.requesterName} 许愿{wish.remark ? `：${wish.remark}` : ''}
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
                    label="收入菜库"
                    variant="ghost"
                    size="sm"
                    leftIcon={<Plus size={14} strokeWidth={2} color={colors.cinnabar} />}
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
    gap: 8,
    backgroundColor: colors.amberWash,
    borderRadius: radius.sm,
    paddingVertical: space.sm,
    paddingRight: space.sm,
    paddingLeft: 14,
    overflow: 'hidden',
  },
  accentRule: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 3,
    backgroundColor: colors.amber,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  title: {
    fontFamily: fonts.brand,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700',
    color: colors.ink,
  },
  row: {
    gap: 4,
    borderTopWidth: hairline,
    borderTopColor: colors.amberLine,
    paddingTop: 8,
  },
  rowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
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
    marginTop: 4,
  },
});

export default OrderWishes;
