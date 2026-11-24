/**
 * P11 我的订单（食客视角）：按日期查询本人点单（默认今天，减轻查询压力）+ 电商式三档餐后评价。
 *
 * v1.5 升级：
 *  - 需求 #9：默认仅展示当天订单，支持切换「今天 / 昨天 / 近 7 天 / 按日 ‹ YYYY-MM-DD ›」按需查询；
 *  - 需求 #7：彻底移除「去菜库写复盘」入口，已完结订单内每道菜直接三档打分（优 / 良 / 中），
 *    并显示「剩 N 天自动默认好评」倒计时提示。
 */
import { Redirect, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { AUTO_REVIEW_DAYS, MEAL_TYPE_LABELS, type MealOrder } from '@eatzy/shared';

import {
  Button,
  Card,
  DiningMetaBar,
  DishFeedbackBar,
  EmptyState,
  ItemStatusTag,
  OrderStatusTag,
  OrderWishes,
  TabScaffold,
} from '../../src/components';
import {
  addDaysToCalendarDate,
  mealSlotLabel,
  todayCalendarDate,
} from '../../src/services/mock-data';
import {
  matchesOrderDateRange,
  selectMyRole,
  useAppStore,
  type OrderDateRange,
} from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../../src/theme/tokens';

type PresetKey = 'TODAY' | 'YESTERDAY' | 'WEEK' | 'CUSTOM';

function rangeForPreset(preset: PresetKey, customDate: string): OrderDateRange {
  const today = todayCalendarDate();
  if (preset === 'TODAY') {
    return { date: today };
  }
  if (preset === 'YESTERDAY') {
    return { date: addDaysToCalendarDate(today, -1) };
  }
  if (preset === 'WEEK') {
    return { fromDate: addDaysToCalendarDate(today, -6), toDate: today };
  }
  return { date: customDate };
}

function reviewDaysLeft(order: MealOrder): number {
  const completedMs = Date.parse(order.completedAt ?? order.updatedAt);
  if (!Number.isFinite(completedMs)) {
    return AUTO_REVIEW_DAYS;
  }
  const elapsedDays = (Date.now() - completedMs) / (24 * 60 * 60 * 1000);
  return Math.max(0, Math.ceil(AUTO_REVIEW_DAYS - elapsedDays));
}

export default function OrdersScreen() {
  const router = useRouter();
  const myRole = useAppStore(selectMyRole);
  const ordersByFamily = useAppStore((state) => state.ordersByFamily);
  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const userId = useAppStore((state) => state.user?.id ?? null);
  const loadOrdersByDateRange = useAppStore((state) => state.loadOrdersByDateRange);

  const [preset, setPreset] = useState<PresetKey>('TODAY');
  const [customDate, setCustomDate] = useState(todayCalendarDate);

  const activeRange = useMemo(
    () => rangeForPreset(preset, customDate),
    [preset, customDate],
  );

  useEffect(() => {
    void loadOrdersByDateRange(activeRange);
  }, [activeRange, loadOrdersByDateRange]);

  const myOrders = useMemo(() => {
    if (!activeFamilyId || !userId) {
      return [];
    }
    const list = ordersByFamily[activeFamilyId] ?? [];
    return list
      .filter(
        (order) =>
          matchesOrderDateRange(order.mealDate, activeRange) &&
          (order.items.some((item) => item.requesterId === userId) ||
            (order.wishRequests ?? []).some((wish) => wish.requesterId === userId)),
      )
      .sort((a, b) =>
        a.mealDate === b.mealDate
          ? a.updatedAt < b.updatedAt
            ? 1
            : -1
          : a.mealDate < b.mealDate
            ? 1
            : -1,
      );
  }, [activeFamilyId, activeRange, ordersByFamily, userId]);

  // 深链守卫：厨师没有「我的订单」这个视角，直接回厨房
  if (myRole === 'CHEF') {
    return <Redirect href="/(tabs)/kitchen" />;
  }

  const shiftCustomDate = (delta: number) => {
    setPreset('CUSTOM');
    setCustomDate((prev) => addDaysToCalendarDate(prev, delta));
  };

  return (
    <TabScaffold
      title="我的订单"
      subtitle={
        myOrders.length > 0
          ? `${preset === 'TODAY' ? '今天' : preset === 'YESTERDAY' ? '昨天' : preset === 'WEEK' ? '近 7 天' : customDate} · ${myOrders.length} 个餐次`
          : '默认只查今天，可按日期切换历史'
      }
    >
      {/* v1.5 需求 #9：日期筛选栏（默认当天，减轻全量查询压力） */}
      <View style={styles.filterBlock}>
        <View style={styles.presetRow}>
          {(
            [
              { key: 'TODAY' as PresetKey, label: '今天' },
              { key: 'YESTERDAY' as PresetKey, label: '昨天' },
              { key: 'WEEK' as PresetKey, label: '近 7 天' },
            ]
          ).map((item) => {
            const active = preset === item.key;
            return (
              <Pressable
                key={item.key}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setPreset(item.key)}
                style={[styles.presetChip, active ? styles.presetChipActive : null]}
              >
                <Text style={[styles.presetText, active ? styles.presetTextActive : null]}>
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <View style={styles.dateStepper}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="前一天"
            onPress={() => shiftCustomDate(-1)}
            style={styles.stepBtn}
          >
            <Text style={styles.stepBtnText}>‹ 前一天</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => setPreset('CUSTOM')}
            style={[
              styles.dateDisplay,
              preset === 'CUSTOM' ? styles.dateDisplayActive : null,
            ]}
          >
            <Text
              style={[
                styles.dateDisplayText,
                preset === 'CUSTOM' ? styles.dateDisplayTextActive : null,
              ]}
            >
              {preset === 'WEEK'
                ? `${addDaysToCalendarDate(todayCalendarDate(), -6)} ~ ${todayCalendarDate()}`
                : activeRange.date ?? customDate}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="后一天"
            onPress={() => shiftCustomDate(1)}
            style={styles.stepBtn}
          >
            <Text style={styles.stepBtnText}>后一天 ›</Text>
          </Pressable>
        </View>
      </View>

      {myOrders.length === 0 ? (
        <EmptyState
          illustration="empty-orders"
          title={preset === 'TODAY' ? '今天还没有点过菜' : '这个日期没有订单记录'}
          description={
            preset === 'TODAY'
              ? '挑几道想吃的，提交后大厨会在「厨房」里看到；想查之前的点上方「昨天 / 近 7 天」。'
              : '换个日期看看，或者回到今天去点餐。'
          }
          actionLabel={preset === 'TODAY' ? '去点餐' : '看近 7 天'}
          onAction={() => {
            if (preset === 'TODAY') {
              router.replace('/(tabs)/diner');
            } else {
              setPreset('WEEK');
            }
          }}
        />
      ) : (
        myOrders.map((order) => {
          const myItems = order.items.filter((item) => item.requesterId === userId);
          const myWishes = (order.wishRequests ?? []).filter(
            (wish) => wish.requesterId === userId,
          );
          const pendingCount = myItems.filter((item) => item.status === 'PENDING').length;
          const ratableItems = myItems.filter(
            (item) => item.status === 'CONFIRMED' || item.status === 'ADJUSTED',
          );
          const unratedCount =
            order.status === 'COMPLETED'
              ? ratableItems.filter(
                  (item) =>
                    !(order.reviews ?? []).some(
                      (review) => review.dishId === item.dishId && review.authorId === userId,
                    ),
                ).length
              : 0;
          const daysLeft = order.status === 'COMPLETED' ? reviewDaysLeft(order) : 0;

          return (
            <Card
              key={order.id}
              padding={space.md}
              style={styles.orderCard}
              onPress={() => router.push({ pathname: '/order/[orderId]', params: { orderId: order.id } })}
              accessibilityLabel={`查看${mealSlotLabel(order.mealDate, order.mealType)}的订单详情`}
            >
              <View style={styles.orderHeader}>
                <View style={styles.orderHeaderText}>
                  <Text style={styles.orderTitle}>
                    {mealSlotLabel(order.mealDate, order.mealType)}
                  </Text>
                  <Text style={[typography.caption, styles.orderMeta]}>
                    {MEAL_TYPE_LABELS[order.mealType]} ·{' '}
                    {myItems.length > 0
                      ? `我点了 ${myItems.length} 道`
                      : `我许了 ${myWishes.length} 道心愿菜`}
                    {pendingCount > 0 ? ` · ${pendingCount} 道等大厨点头` : ''}
                  </Text>
                </View>
                <OrderStatusTag status={order.status} />
              </View>

              <DiningMetaBar
                dinersCount={order.dinersCount}
                expectedServeTime={order.expectedServeTime}
                tasteTags={order.tasteTags}
                compact
              />
              <OrderWishes wishes={myWishes} />

              {myItems.length > 0 ? (
                <View style={styles.items}>
                  {myItems.map((item) => (
                    <View key={item.id} style={styles.itemWrap}>
                      <View style={styles.itemRow}>
                        <View style={styles.itemMain}>
                          <Text style={styles.itemName}>
                            {item.dishName}
                            {item.quantity > 1 ? (
                              <Text style={styles.itemQty}> ×{item.quantity}</Text>
                            ) : null}
                          </Text>
                          {item.remark ? (
                            <Text style={[typography.caption, styles.itemRemark]}>
                              备注：{item.remark}
                            </Text>
                          ) : null}
                          {item.status === 'REJECTED' && item.rejectReason ? (
                            <Text style={[typography.caption, styles.rejectReason]}>
                              大厨说：{item.rejectReason}
                            </Text>
                          ) : null}
                          {item.status === 'ADJUSTED' ? (
                            <Text style={[typography.caption, styles.adjusted]}>
                              大厨微调：
                              {(item.adjustment?.newQuantity ?? item.quantity) > 1
                                ? `份数改为 ×${item.adjustment?.newQuantity ?? item.quantity}`
                                : '口味备注更新了'}
                              {item.adjustment?.newRemark ? ` · ${item.adjustment.newRemark}` : ''}
                            </Text>
                          ) : null}
                        </View>
                        <ItemStatusTag status={item.status} />
                      </View>
                      {order.status === 'COMPLETED' &&
                      (item.status === 'CONFIRMED' || item.status === 'ADJUSTED') ? (
                        <DishFeedbackBar
                          orderId={order.id}
                          dishId={item.dishId}
                          dishName={item.dishName}
                        />
                      ) : null}
                    </View>
                  ))}
                </View>
              ) : null}

              {order.note ? (
                <View style={styles.noteBox}>
                  <Text style={[typography.caption, styles.noteText]}>捎给大厨的话：{order.note}</Text>
                </View>
              ) : null}

              {order.status === 'OPEN' || order.status === 'LOCKED' ? (
                <Button
                  label="再加两道"
                  variant="secondary"
                  size="sm"
                  onPress={() => {
                    router.replace('/(tabs)/diner');
                  }}
                />
              ) : null}

              {order.status === 'APPROVED' ? (
                <Text style={[typography.caption, styles.approvedHint]}>
                  开火啦，等着开饭就好。大厨做完后会推送通知提醒你。
                </Text>
              ) : null}

              {/* v1.5 需求 #7：食客直接在本单评价，不再跳去菜库写复盘 */}
              {order.status === 'COMPLETED' && ratableItems.length > 0 ? (
                <Text
                  style={[
                    typography.caption,
                    unratedCount > 0 ? styles.pendingRatingHint : styles.approvedHint,
                  ]}
                >
                  {unratedCount > 0
                    ? `还有 ${unratedCount} 道菜待评价 · 剩 ${daysLeft} 天自动默认好评`
                    : '本餐菜品已全部评价完成 ✓'}
                </Text>
              ) : null}
            </Card>
          );
        })
      )}
    </TabScaffold>
  );
}

const styles = StyleSheet.create({
  filterBlock: {
    gap: space.xs,
  },
  presetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  presetChip: {
    flex: 1,
    minHeight: 36,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.sm,
  },
  presetChipActive: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  presetText: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  presetTextActive: {
    color: colors.bgCard,
  },
  dateStepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  stepBtn: {
    minHeight: 34,
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
    justifyContent: 'center',
  },
  stepBtnText: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkSoft,
    fontWeight: '600',
  },
  dateDisplay: {
    flex: 1,
    minHeight: 34,
    borderRadius: radius.pill,
    backgroundColor: colors.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.sm,
  },
  dateDisplayActive: {
    backgroundColor: colors.cinnabarWash,
  },
  dateDisplayText: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '600',
    color: colors.ink,
  },
  dateDisplayTextActive: {
    color: colors.cinnabar,
  },
  orderCard: {
    gap: space.sm,
  },
  orderHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  orderHeaderText: {
    flex: 1,
    gap: 1,
  },
  orderTitle: {
    fontFamily: fonts.brand,
    fontSize: 18,
    lineHeight: 25,
    fontWeight: '700',
    color: colors.ink,
  },
  orderMeta: {
    color: colors.inkMuted,
  },
  items: {
    gap: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  itemWrap: {
    gap: 4,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  itemMain: {
    flex: 1,
    gap: 1,
  },
  itemName: {
    fontFamily: fonts.body,
    fontSize: 15,
    fontWeight: '600',
    color: colors.ink,
  },
  itemQty: {
    fontFamily: fonts.num,
    fontSize: 13,
    color: colors.inkSoft,
    fontWeight: '400',
  },
  itemRemark: {
    color: colors.inkMuted,
  },
  rejectReason: {
    color: colors.cinnabar,
  },
  adjusted: {
    color: colors.inkSoft,
  },
  noteBox: {
    backgroundColor: colors.bgSunken,
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
  },
  noteText: {
    color: colors.inkSoft,
  },
  approvedHint: {
    color: colors.moss,
  },
  pendingRatingHint: {
    color: colors.cinnabar,
    fontWeight: '600',
  },
});
