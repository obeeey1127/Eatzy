/**
 * 记录（v1.8 Item #1 / #7）：所有角色共用的餐次记录一级 Tab。
 *
 * 大厨看「这一顿做了什么、家人怎么评的」，食客看「我参与了哪几顿、我点的那道菜怎么评的」。
 * 两套视角共用同一份数据与同一个日期筛选，只有卡片主体不同：
 *   - 大厨：菜品清单 + 家人三档评价统计（优 / 良 / 中 各几条）；
 *   - 食客：本人点过的菜 + 直接内嵌 `DishFeedbackBar` 三档评价 + 「剩 N 天默认好评」。
 *
 * 默认区间是「近 7 天」，点中间日期条可切单日或任意起止区间。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import {
  AUTO_REVIEW_DAYS,
  REVIEW_RATING_LABELS,
  type MealOrder,
  type ReviewRating,
} from '@eatzy/shared';

import {
  Card,
  DateRangeFilterBar,
  DishFeedbackBar,
  DishThumb,
  EmptyState,
  ItemStatusTag,
  OrderStatusTag,
  TabScaffold,
  TagBadge,
  type DateFilterPreset,
} from '../../src/components';
import { useTodayCalendarDate } from '../../src/hooks/useTodayCalendarDate';
import { resolveDishImageUrl } from '../../src/services/dish-image';
import { addDaysToCalendarDate, mealSlotLabel } from '../../src/services/mock-data';
import {
  matchesOrderDateRange,
  selectActiveDishes,
  selectMyRole,
  useAppStore,
  type OrderDateRange,
} from '../../src/store/useAppStore';
import { colors, fonts, hairline, space, typography } from '../../src/theme/tokens';

/** 家人三档评价统计（大厨视角的「口碑概览」） */
function summarizeRatings(order: MealOrder): Record<ReviewRating, number> {
  const counts: Record<ReviewRating, number> = { EXCELLENT: 0, GOOD: 0, AVERAGE: 0 };
  for (const review of order.reviews ?? []) {
    const rating: ReviewRating =
      review.rating ?? (review.reaction === 'LIKE' ? 'EXCELLENT' : 'GOOD');
    counts[rating] += 1;
  }
  return counts;
}

/** 距离「15 天自动默认好评」还剩几天 */
function reviewDaysLeft(order: MealOrder): number {
  const completedMs = Date.parse(order.completedAt ?? order.updatedAt);
  if (!Number.isFinite(completedMs)) {
    return AUTO_REVIEW_DAYS;
  }
  const elapsedDays = (Date.now() - completedMs) / (24 * 60 * 60 * 1000);
  return Math.max(0, Math.ceil(AUTO_REVIEW_DAYS - elapsedDays));
}

export default function HistoryScreen() {
  const router = useRouter();
  const myRole = useAppStore(selectMyRole);
  const userId = useAppStore((state) => state.user?.id ?? null);
  const ordersByFamily = useAppStore((state) => state.ordersByFamily);
  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const loadOrdersByDateRange = useAppStore((state) => state.loadOrdersByDateRange);
  // v1.9：历史记录里的菜品封面必须用「全家的菜」来反查。
  // 用 selectChefMenu 时，一旦换过大厨，旧订单里的菜就不在当前大厨的菜单里，
  // resolveDishImageUrl 反查不到就退回占位字，历史封面全部丢失。
  const dishes = useAppStore(selectActiveDishes);

  const isChef = myRole === 'CHEF';
  const today = useTodayCalendarDate();
  const prevTodayRef = useRef(today);

  const [preset, setPreset] = useState<DateFilterPreset>('WEEK');
  const [range, setRange] = useState<OrderDateRange>(() => ({
    fromDate: addDaysToCalendarDate(today, -6),
    toDate: today,
  }));

  // T-041 P2-5：常驻「记录」Tab 跨过 0 点后自动滚动默认近 7 天 / 当日窗口，不卡在昨天
  useEffect(() => {
    const prevToday = prevTodayRef.current;
    if (prevToday === today) {
      return;
    }
    prevTodayRef.current = today;
    setRange((current) => {
      if (preset === 'WEEK' && current.toDate === prevToday) {
        return { fromDate: addDaysToCalendarDate(today, -6), toDate: today };
      }
      if (current.fromDate === prevToday && current.toDate === prevToday) {
        return { fromDate: today, toDate: today };
      }
      return current;
    });
  }, [preset, today]);

  useEffect(() => {
    void loadOrdersByDateRange(range);
  }, [loadOrdersByDateRange, range]);

  const familyOrders = useMemo(
    () => (activeFamilyId ? (ordersByFamily[activeFamilyId] ?? []) : []),
    [activeFamilyId, ordersByFamily],
  );

  /** 已完结 / 已取消的餐次；食客只看自己参与过（点过菜或许过愿）的那些 */
  const historyOrders = useMemo(
    () =>
      familyOrders
        .filter(
          (order) =>
            (order.status === 'COMPLETED' || order.status === 'CANCELLED') &&
            matchesOrderDateRange(order.mealDate, range),
        )
        .filter(
          (order) =>
            isChef ||
            (userId != null &&
              (order.items.some((item) => item.requesterId === userId) ||
                (order.wishRequests ?? []).some((wish) => wish.requesterId === userId))),
        )
        .sort((a, b) => (a.mealDate === b.mealDate ? (a.updatedAt < b.updatedAt ? 1 : -1) : a.mealDate < b.mealDate ? 1 : -1)),
    [familyOrders, isChef, range, userId],
  );

  const completedCount = historyOrders.filter((order) => order.status === 'COMPLETED').length;

  return (
    <TabScaffold
      title="记录"
      subtitle={
        completedCount > 0
          ? `这个时间段一共做完 ${completedCount} 顿饭`
          : '点中间日期可查单日或任意起止区间'
      }
    >
      <DateRangeFilterBar
        preset={preset}
        range={range}
        onChange={(nextPreset, nextRange) => {
          setPreset(nextPreset);
          setRange(nextRange);
        }}
      />

      {historyOrders.length === 0 ? (
        <EmptyState
          illustration="empty-orders"
          title="这段时间还没有做完的餐次"
          description={
            isChef
              ? '换个日期区间看看，或者回厨房看看今天要做什么。'
              : '换个日期区间看看，或者去三餐页点一顿。'
          }
          actionLabel="查近 30 天"
          onAction={() => {
            setPreset('CUSTOM');
            setRange({ fromDate: addDaysToCalendarDate(today, -29), toDate: today });
          }}
          illustrationWidth={140}
        />
      ) : (
        historyOrders.map((order) => {
          const ratingCounts = summarizeRatings(order);
          const ratedTotal =
            ratingCounts.EXCELLENT + ratingCounts.GOOD + ratingCounts.AVERAGE;
          const items = order.items.filter((item) => item.status !== 'REJECTED');
          const myItems = userId
            ? order.items.filter((item) => item.requesterId === userId)
            : [];
          const daysLeft = order.status === 'COMPLETED' ? reviewDaysLeft(order) : 0;
          const myRatable = myItems.filter(
            (item) => item.status === 'CONFIRMED' || item.status === 'ADJUSTED',
          );
          const myUnrated =
            order.status === 'COMPLETED'
              ? myRatable.filter(
                  (item) =>
                    !(order.reviews ?? []).some(
                      (review) => review.dishId === item.dishId && review.authorId === userId,
                    ),
                ).length
              : 0;

          return (
            <Card
              key={order.id}
              padding={space.md}
              style={styles.card}
              onPress={() =>
                router.push({ pathname: '/order/[orderId]', params: { orderId: order.id } })
              }
              accessibilityLabel={`查看${mealSlotLabel(order.mealDate, order.mealType)}的记录`}
            >
              <View style={styles.header}>
                <View style={styles.headerText}>
                  <Text style={styles.title}>{mealSlotLabel(order.mealDate, order.mealType)}</Text>
                  <Text style={[typography.caption, styles.meta]}>
                    {order.chefNickname ? `${order.chefNickname}掌勺` : '家庭餐次'} ·{' '}
                    {order.dinersCount ? `${order.dinersCount} 人` : '人数未记'}
                    {isChef
                      ? items.length > 0
                        ? ` · ${items.length} 道菜`
                        : ''
                      : myItems.length > 0
                        ? ` · 我点了 ${myItems.length} 道`
                        : ''}
                  </Text>
                </View>
                <OrderStatusTag status={order.status} />
              </View>

              {isChef ? (
                <>
                  {/* 大厨视角：这一顿做了什么 + 家人评价统计 */}
                  {items.length > 0 ? (
                    <View style={styles.dishList}>
                      {items.map((item) => (
                        <View key={item.id} style={styles.dishRow}>
                          <DishThumb
                            name={item.dishName}
                            uri={resolveDishImageUrl(item, dishes)}
                            size={34}
                          />
                          <Text style={styles.dishName} numberOfLines={1}>
                            {item.dishName}
                          </Text>
                          <Text style={[typography.caption, styles.dishRequester]}>
                            {item.requesterName}
                          </Text>
                          <ItemStatusTag status={item.status} />
                        </View>
                      ))}
                    </View>
                  ) : (
                    <Text style={[typography.caption, styles.meta]}>这一餐没有留下菜品记录。</Text>
                  )}

                  {order.status === 'COMPLETED' ? (
                    ratedTotal > 0 ? (
                      <View style={styles.ratingRow}>
                        <Text style={[typography.caption, styles.ratingLabel]}>
                          家人评价 {ratedTotal} 条
                        </Text>
                        <View style={styles.ratingTags}>
                          {(['EXCELLENT', 'GOOD', 'AVERAGE'] as ReviewRating[])
                            .filter((rating) => ratingCounts[rating] > 0)
                            .map((rating) => (
                              <TagBadge
                                key={rating}
                                label={`${REVIEW_RATING_LABELS[rating]} ×${ratingCounts[rating]}`}
                                tone={rating === 'EXCELLENT' ? 'cinnabar' : 'muted'}
                              />
                            ))}
                        </View>
                      </View>
                    ) : (
                      <Text style={[typography.caption, styles.pendingHint]}>
                        家人还没评价 · 剩 {daysLeft} 天自动默认好评
                      </Text>
                    )
                  ) : null}
                </>
              ) : (
                <>
                  {/* 食客视角：我点过的菜 + 直接内嵌三档评价 */}
                  {myItems.length > 0 ? (
                    <View style={styles.dishList}>
                      {myItems.map((item) => (
                        <View key={item.id} style={styles.myItemWrap}>
                          <View style={styles.dishRow}>
                            <DishThumb
                              name={item.dishName}
                              uri={resolveDishImageUrl(item, dishes)}
                              size={34}
                            />
                            <Text style={styles.dishName} numberOfLines={1}>
                              {item.dishName}
                            </Text>
                            {item.remark ? (
                              <Text style={[typography.caption, styles.dishRequester]} numberOfLines={1}>
                                {item.remark}
                              </Text>
                            ) : null}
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
                  ) : (
                    <Text style={[typography.caption, styles.meta]}>
                      这一顿我只许了心愿菜。
                    </Text>
                  )}

                  {order.status === 'COMPLETED' && myRatable.length > 0 ? (
                    <Text
                      style={[
                        typography.caption,
                        myUnrated > 0 ? styles.pendingHint : styles.doneHint,
                      ]}
                    >
                      {myUnrated > 0
                        ? `还有 ${myUnrated} 道菜待评价 · 剩 ${daysLeft} 天默认好评`
                        : '我点的菜已全部评价 ✓'}
                    </Text>
                  ) : null}
                </>
              )}
            </Card>
          );
        })
      )}
    </TabScaffold>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: space.sm,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  headerText: {
    flex: 1,
    gap: 1,
  },
  title: {
    fontFamily: fonts.brand,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.ink,
  },
  meta: {
    color: colors.inkMuted,
  },
  dishList: {
    gap: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  dishRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  dishName: {
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '600',
    color: colors.ink,
  },
  dishRequester: {
    marginLeft: 'auto',
    color: colors.inkMuted,
    flexShrink: 1,
  },
  myItemWrap: {
    gap: 4,
  },
  ratingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    flexWrap: 'wrap',
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.xs,
  },
  ratingLabel: {
    color: colors.inkSoft,
  },
  ratingTags: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
  },
  pendingHint: {
    color: colors.cinnabar,
    fontWeight: '600',
  },
  doneHint: {
    color: colors.moss,
  },
});
