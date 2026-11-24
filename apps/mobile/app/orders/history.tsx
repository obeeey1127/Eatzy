/**
 * v1.6 餐次记录页：支持查具体某一天或任意日期区间（去掉「昨天」冗余选项，点中间日期栏打开日历）。
 */
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import {
  MEAL_TYPE_LABELS,
  REVIEW_RATING_LABELS,
  type MealOrder,
  type ReviewRating,
} from '@eatzy/shared';

import {
  Card,
  DateRangeFilterBar,
  EmptyState,
  OrderStatusTag,
  StackScaffold,
  TagBadge,
  type DateFilterPreset,
} from '../../src/components';
import {
  matchesOrderDateRange,
  selectActiveOrders,
  useAppStore,
  type OrderDateRange,
} from '../../src/store/useAppStore';
import { addDaysToCalendarDate, todayCalendarDate } from '../../src/services/mock-data';
import { colors, fonts, hairline, space, typography } from '../../src/theme/tokens';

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

  const [preset, setPreset] = useState<DateFilterPreset>('WEEK');
  const [activeRange, setActiveRange] = useState<OrderDateRange>(() => {
    const today = todayCalendarDate();
    return { fromDate: addDaysToCalendarDate(today, -6), toDate: today };
  });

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

  const completedCount = historyOrders.filter((o) => o.status === 'COMPLETED').length;

  return (
    <StackScaffold
      title="餐次记录"
      subtitle={
        completedCount > 0
          ? `这个时间段一共做完 ${completedCount} 顿饭`
          : '点击中间日期可查具体某一天或起止日期区间'
      }
    >
      <View style={styles.filterBlock}>
        <DateRangeFilterBar
          preset={preset}
          range={activeRange}
          onChange={(nextPreset, nextRange) => {
            setPreset(nextPreset);
            setActiveRange(nextRange);
          }}
        />
      </View>

      {workspaceLoading && historyOrders.length === 0 ? (
        <Text style={[typography.body, styles.loading]}>正在翻找历史餐次…</Text>
      ) : historyOrders.length === 0 ? (
        <EmptyState
          illustration="empty-orders"
          title="这段时间还没有餐次记录"
          description="大厨在厨房点击「这一餐全部做好了」后，每一顿饭都会完整保存在这里。"
          actionLabel={preset === 'WEEK' ? undefined : '看看近 7 天'}
          onAction={
            preset === 'WEEK'
              ? undefined
              : () => {
                  const today = todayCalendarDate();
                  setPreset('WEEK');
                  setActiveRange({ fromDate: addDaysToCalendarDate(today, -6), toDate: today });
                }
          }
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
    marginBottom: space.md,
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
