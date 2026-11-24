/**
 * v1.5 餐次记录页（需求 #6 + #9）。
 *
 * 每一顿做完的饭都有独立记录归档：
 *  - 顶部支持按日期筛选（今天 / 昨天 / 近 7 天 / 按日 ‹ YYYY-MM-DD ›），切日期时按需拉远端；
 *  - 展示已完成与已取消的家庭餐次：餐次日期与早/中/晚餐、掌勺人、出锅菜品、三档评价统计；
 *  - 点击任意记录卡片进入 `/order/[orderId]` 查看完整菜品、心愿菜与评价详情。
 */
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  MEAL_TYPE_LABELS,
  REVIEW_RATING_LABELS,
  type MealOrder,
  type ReviewRating,
} from '@eatzy/shared';

import {
  Card,
  EmptyState,
  OrderStatusTag,
  StackScaffold,
  TagBadge,
} from '../../src/components';
import {
  matchesOrderDateRange,
  selectActiveOrders,
  useAppStore,
  type OrderDateRange,
} from '../../src/store/useAppStore';
import { addDaysToCalendarDate, todayCalendarDate } from '../../src/services/mock-data';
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

function summarizeRatings(order: MealOrder): Record<ReviewRating, number> {
  const counts: Record<ReviewRating, number> = { EXCELLENT: 0, GOOD: 0, AVERAGE: 0 };
  for (const review of order.reviews ?? []) {
    const rating: ReviewRating =
      review.rating ?? (review.reaction === 'LIKE' ? 'EXCELLENT' : 'GOOD');
    counts[rating] += 1;
  }
  return counts;
}

export default function OrdersHistoryScreen() {
  const router = useRouter();
  const orders = useAppStore(selectActiveOrders);
  const workspaceLoading = useAppStore((state) => state.workspaceLoading);
  const loadOrdersByDateRange = useAppStore((state) => state.loadOrdersByDateRange);

  const [preset, setPreset] = useState<PresetKey>('WEEK');
  const [customDate, setCustomDate] = useState(todayCalendarDate);

  const activeRange = useMemo(
    () => rangeForPreset(preset, customDate),
    [preset, customDate],
  );

  useEffect(() => {
    void loadOrdersByDateRange(activeRange);
  }, [activeRange, loadOrdersByDateRange]);

  const historyOrders = useMemo(
    () =>
      orders.filter(
        (order) =>
          (order.status === 'COMPLETED' || order.status === 'CANCELLED') &&
          matchesOrderDateRange(order.mealDate, activeRange),
      ),
    [orders, activeRange],
  );

  const shiftCustomDate = (delta: number) => {
    setPreset('CUSTOM');
    setCustomDate((prev) => addDaysToCalendarDate(prev, delta));
  };

  const completedCount = historyOrders.filter((o) => o.status === 'COMPLETED').length;

  return (
    <StackScaffold
      title="餐次记录"
      subtitle={
        completedCount > 0
          ? `这个时间段一共做完 ${completedCount} 顿饭`
          : '按日期回看家里每一顿做完的饭'
      }
    >
      {/* 日期筛选栏 */}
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

      {workspaceLoading && historyOrders.length === 0 ? (
        <Text style={[typography.body, styles.loading]}>正在翻找历史餐次…</Text>
      ) : historyOrders.length === 0 ? (
        <EmptyState
          illustration="empty-orders"
          title="这段时间还没有餐次记录"
          description="大厨在厨房点击「这一餐全部做好了」后，每一顿饭都会完整保存在这里。"
          actionLabel={preset === 'WEEK' ? undefined : '看看近 7 天'}
          onAction={preset === 'WEEK' ? undefined : () => setPreset('WEEK')}
        />
      ) : (
        <View style={styles.list}>
          {historyOrders.map((order) => {
            const cookedItems = order.items.filter(
              (item) => item.status === 'CONFIRMED' || item.status === 'ADJUSTED',
            );
            const ratings = summarizeRatings(order);
            const totalRatings = ratings.EXCELLENT + ratings.GOOD + ratings.AVERAGE;
            const acceptedWishes = (order.wishRequests ?? []).filter(
              (w) => w.status === 'ACCEPTED',
            );
            const requesters = Array.from(
              new Set([
                ...order.items.map((item) => item.requesterName),
                ...(order.wishRequests ?? []).map((wish) => wish.requesterName),
              ]),
            );

            return (
              <Card
                key={order.id}
                onPress={() =>
                  router.push({ pathname: '/order/[orderId]', params: { orderId: order.id } })
                }
                padding={space.md}
                style={styles.orderCard}
              >
                <View style={styles.cardTop}>
                  <View style={styles.cardTitleWrap}>
                    <Text style={styles.cardTitle}>
                      {order.mealDate} · {MEAL_TYPE_LABELS[order.mealType]}
                    </Text>
                    <Text style={[typography.caption, styles.cardSub]}>
                      {requesters.length > 0 ? `${requesters.join('、')} 拼单` : '家庭餐次'}
                      {order.completedAt
                        ? ` · 完结于 ${order.completedAt.slice(11, 16)}`
                        : ''}
                    </Text>
                  </View>
                  <OrderStatusTag status={order.status} />
                </View>

                <View style={styles.dishList}>
                  {(cookedItems.length > 0 ? cookedItems : order.items).map((item) => (
                    <View key={item.id} style={styles.dishRow}>
                      <Text style={styles.dishName} numberOfLines={1}>
                        · {item.dishName}
                      </Text>
                      <Text style={styles.dishRequester}>{item.requesterName} 点</Text>
                    </View>
                  ))}
                  {acceptedWishes.map((wish) => (
                    <View key={wish.id} style={styles.dishRow}>
                      <Text style={styles.dishName} numberOfLines={1}>
                        · ✨ {wish.dishName}
                      </Text>
                      <Text style={styles.dishRequester}>心愿菜</Text>
                    </View>
                  ))}
                </View>

                {order.status === 'COMPLETED' ? (
                  <View style={styles.ratingRow}>
                    {totalRatings > 0 ? (
                      <>
                        {ratings.EXCELLENT > 0 ? (
                          <TagBadge
                            label={`🌟 ${REVIEW_RATING_LABELS.EXCELLENT} ${ratings.EXCELLENT}`}
                            tone="moss"
                          />
                        ) : null}
                        {ratings.GOOD > 0 ? (
                          <TagBadge
                            label={`👍 ${REVIEW_RATING_LABELS.GOOD} ${ratings.GOOD}`}
                            tone="ink"
                          />
                        ) : null}
                        {ratings.AVERAGE > 0 ? (
                          <TagBadge
                            label={`🤔 ${REVIEW_RATING_LABELS.AVERAGE} ${ratings.AVERAGE}`}
                            tone="amber"
                          />
                        ) : null}
                      </>
                    ) : (
                      <Text style={[typography.caption, styles.noRating]}>
                        家人尚未评价 · 点击查看详情
                      </Text>
                    )}
                  </View>
                ) : null}
              </Card>
            );
          })}
        </View>
      )}
    </StackScaffold>
  );
}

const styles = StyleSheet.create({
  filterBlock: {
    gap: space.xs,
    marginBottom: space.md,
  },
  presetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  presetChip: {
    flex: 1,
    minHeight: 38,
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
    fontSize: 14,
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
    minHeight: 36,
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
    justifyContent: 'center',
  },
  stepBtnText: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.inkSoft,
    fontWeight: '600',
  },
  dateDisplay: {
    flex: 1,
    minHeight: 36,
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
    fontSize: 13,
    fontWeight: '600',
    color: colors.ink,
  },
  dateDisplayTextActive: {
    color: colors.cinnabar,
  },
  loading: {
    color: colors.inkMuted,
    textAlign: 'center',
    paddingVertical: space.xl,
  },
  list: {
    gap: space.sm,
  },
  orderCard: {
    gap: space.xs,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  cardTitleWrap: {
    flex: 1,
    gap: 2,
  },
  cardTitle: {
    fontFamily: fonts.brand,
    fontSize: 16,
    fontWeight: '700',
    color: colors.ink,
  },
  cardSub: {
    color: colors.inkMuted,
  },
  dishList: {
    gap: 4,
    paddingTop: 4,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
  },
  dishRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  dishName: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.ink,
  },
  dishRequester: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkMuted,
  },
  ratingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    paddingTop: 4,
  },
  noRating: {
    color: colors.inkMuted,
  },
});
