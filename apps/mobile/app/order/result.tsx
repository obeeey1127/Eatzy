/**
 * P12 提交结果页（成功 / 被驳回两种落点）。
 *
 * 两个入口都落在这一页：
 *  1) 点单提交成功 → `mode=success`（默认），告诉用户「等大厨点头」，并给两条出口；
 *  2) 从通知点进来看到被驳回 → `mode=rejected`，把驳回理由顶到最上面高亮展示。
 * 为什么不合并进订单详情：提交完那一瞬间用户只想知道「成了没」，
 * 结果页一屏说清，想细看再点进订单。
 */
import { useMemo } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { Button, Card, OrderWishes, StackScaffold, TagBadge } from '../../src/components';
import { mealSlotLabel } from '../../src/services/mock-data';
import { selectOrderById, useAppStore } from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../../src/theme/tokens';

type ResultMode = 'success' | 'rejected';

export default function OrderResultScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ orderId?: string; mode?: string }>();
  const orderId = params.orderId ?? '';
  const mode: ResultMode = params.mode === 'rejected' ? 'rejected' : 'success';

  const order = useAppStore((state) => selectOrderById(state, orderId));
  const userId = useAppStore((state) => state.user?.id ?? null);

  const myItems = useMemo(() => {
    if (!order) {
      return [];
    }
    return order.items.filter((item) => item.requesterId === userId);
  }, [order, userId]);

  // v1.2：只许愿也能提交，所以「我点的」之外还要单独说清心愿菜
  const myWishes = useMemo(
    () => (order?.wishRequests ?? []).filter((wish) => wish.requesterId === userId),
    [order, userId],
  );

  const rejectedItems = myItems.filter((item) => item.status === 'REJECTED');
  const adjustedItems = myItems.filter((item) => item.status === 'ADJUSTED');
  const pendingCount = myItems.filter((item) => item.status === 'PENDING').length;

  const isRejected = mode === 'rejected' || rejectedItems.length > 0;

  return (
    <StackScaffold
      title={isRejected ? '大厨有话说' : '点单提交成功'}
      subtitle={order ? mealSlotLabel(order.mealDate, order.mealType) : undefined}
      footer={
        <>
          <Button
            label="查看我的订单"
            size="lg"
            fullWidth
            onPress={() =>
              orderId
                ? router.replace({ pathname: '/order/[orderId]', params: { orderId } })
                : router.replace('/(tabs)/orders')
            }
          />
          <Button
            label="返回继续点菜"
            variant="ghost"
            size="md"
            onPress={() => router.replace('/(tabs)/orders')}
          />
        </>
      }
    >
      <View style={styles.hero}>
        <View style={[styles.heroBadge, isRejected ? styles.heroBadgeWarn : null]}>
          <Text style={[styles.heroGlyph, isRejected ? styles.heroGlyphWarn : null]}>
            {isRejected ? '!' : '✓'}
          </Text>
        </View>
        <Text style={styles.heroTitle}>
          {isRejected ? '有两道菜大厨没做' : '已经送到大厨那儿了'}
        </Text>
        <Text style={[typography.body, styles.heroBody]}>
          {isRejected
            ? '理由写在下面，想换别的菜直接回点餐页再点一次。'
            : '大厨在「厨房」里逐道点头，确认后你会收到「开火」的提醒。'}
        </Text>
      </View>

      {order ? (
        <Card padding={space.md} style={styles.summaryCard}>
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>这一餐</Text>
            <Text style={styles.summaryValue}>
              {mealSlotLabel(order.mealDate, order.mealType)}
            </Text>
          </View>
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>我点了</Text>
            <Text style={styles.summaryValue}>
              {myItems.length > 0 ? `${myItems.length} 道` : '只留了心愿菜'}
            </Text>
          </View>
          {myWishes.length > 0 ? (
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>心愿菜</Text>
              <Text style={styles.summaryValue}>{myWishes.length} 道</Text>
            </View>
          ) : null}
          {pendingCount > 0 ? (
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>等大厨点头</Text>
              <Text style={styles.summaryValue}>{pendingCount} 道</Text>
            </View>
          ) : null}
          {order.note ? (
            <View style={styles.noteBox}>
              <Text style={[typography.caption, styles.noteText]}>
                捎给大厨的话：{order.note}
              </Text>
            </View>
          ) : null}
        </Card>
      ) : (
        <Card tone="sunken" padding={space.md}>
          <Text style={[typography.caption, styles.noteText]}>
            没找到这一单的详情（可能是从旧通知点进来的）。去「我的订单」里能看到最新状态。
          </Text>
        </Card>
      )}

      {/* 心愿菜提交后也有回执：告诉用户「大厨会回复你」 */}
      <OrderWishes wishes={myWishes} />

      {rejectedItems.length > 0 ? (
        <Card tone="wash" padding={space.md} style={styles.rejectCard}>
          <Text style={styles.rejectTitle}>被驳回的菜</Text>
          {rejectedItems.map((item) => (
            <View key={item.id} style={styles.rejectRow}>
              <View style={styles.rejectRowHead}>
                <Text style={styles.rejectDish}>{item.dishName}</Text>
                <TagBadge label="已驳回" tone="cinnabar" />
              </View>
              <Text style={styles.rejectReason}>
                {item.rejectReason?.trim().length ? item.rejectReason : '大厨没写理由'}
              </Text>
            </View>
          ))}
        </Card>
      ) : null}

      {adjustedItems.length > 0 ? (
        <Card padding={space.md} style={styles.adjustCard}>
          <Text style={styles.adjustTitle}>大厨微调了这几道</Text>
          {adjustedItems.map((item) => (
            <View key={item.id} style={styles.adjustRow}>
              <Text style={styles.adjustDish}>{item.dishName}</Text>
              <Text style={[typography.caption, styles.adjustDetail]}>
                {(item.adjustment?.newQuantity ?? item.quantity) > 1
                  ? `份数改为 ×${item.adjustment?.newQuantity ?? item.quantity}`
                  : '口味备注更新了'}
                {item.adjustment?.newRemark ? ` · ${item.adjustment.newRemark}` : ''}
              </Text>
            </View>
          ))}
          <Text style={[typography.caption, styles.adjustHint]}>
            微调视为已同意，想改可以直接跟大厨说一声。
          </Text>
        </Card>
      ) : null}
    </StackScaffold>
  );
}

const styles = StyleSheet.create({
  hero: {
    alignItems: 'center',
    gap: space.xs,
    paddingVertical: space.lg,
  },
  heroBadge: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.mossWash,
    borderWidth: hairline,
    borderColor: colors.moss,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroBadgeWarn: {
    backgroundColor: colors.cinnabarWash,
    borderColor: colors.cinnabar,
  },
  heroGlyph: {
    fontFamily: fonts.num,
    fontSize: 30,
    lineHeight: 34,
    fontWeight: '700',
    color: colors.moss,
  },
  heroGlyphWarn: {
    color: colors.cinnabar,
  },
  heroTitle: {
    fontFamily: fonts.brand,
    fontSize: 22,
    lineHeight: 30,
    fontWeight: '700',
    color: colors.ink,
    textAlign: 'center',
  },
  heroBody: {
    color: colors.inkMuted,
    textAlign: 'center',
    maxWidth: 300,
  },
  summaryCard: {
    gap: space.xs,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  summaryLabel: {
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.inkMuted,
  },
  summaryValue: {
    fontFamily: fonts.body,
    fontSize: 15,
    fontWeight: '600',
    color: colors.ink,
  },
  noteBox: {
    backgroundColor: colors.bgSunken,
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    marginTop: space.xxs,
  },
  noteText: {
    color: colors.inkSoft,
  },
  rejectCard: {
    gap: space.xs,
  },
  rejectTitle: {
    fontFamily: fonts.brand,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.cinnabar,
  },
  rejectRow: {
    gap: 2,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.xs,
  },
  rejectRowHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  rejectDish: {
    fontFamily: fonts.body,
    fontSize: 15,
    fontWeight: '600',
    color: colors.ink,
  },
  rejectReason: {
    fontFamily: fonts.body,
    fontSize: 14,
    lineHeight: 21,
    color: colors.cinnabar,
  },
  adjustCard: {
    gap: space.xxs,
  },
  adjustTitle: {
    fontFamily: fonts.brand,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    color: colors.ink,
  },
  adjustRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  adjustDish: {
    fontFamily: fonts.body,
    fontSize: 15,
    color: colors.ink,
  },
  adjustDetail: {
    color: colors.inkSoft,
  },
  adjustHint: {
    color: colors.inkMuted,
  },
});
