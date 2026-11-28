/**
 * 记录（v1.8 Item #1 / #7）：所有角色共用的餐次记录一级 Tab。
 *
 * 大厨看「这一顿做了什么、家人怎么评的」，食客看「我参与了哪几顿、我点的那道菜怎么评的」。
 * 两套视角共用同一份数据与同一个日期筛选，只有卡片主体不同：
 *   - 大厨：菜品清单 + 家人三档评价统计（优 / 良 / 中 各几条）；
 *   - 食客：本人点过的菜 + 直接内嵌 `DishFeedbackBar` 三档评价 + 「剩 N 天默认好评」。
 *
 * v2.2 需求 3：默认落在**今天**单日，日期条只保留「‹ 上一天 / 📅 今天 / 下一天 ›」。
 * 原来一进来就查近 7 天会让「今天这顿做完没有」这个最常用的问题要多扫几行才能找到答案。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { RotateCcw } from 'lucide-react-native';
import {
  AUTO_REVIEW_DAYS,
  MEAL_TYPES,
  REVIEW_RATING_LABELS,
  mealSlotKey,
  type MealOrder,
  type MealType,
  type ReviewRating,
} from '@eatzy/shared';

import {
  Button,
  Card,
  DateRangeFilterBar,
  DineOutCard,
  DishFeedbackBar,
  DishThumb,
  EmptyState,
  ItemStatusTag,
  MealPhotoSheet,
  MealPhotoStrip,
  OrderStatusTag,
  ReorderSheet,
  TabScaffold,
  TagBadge,
  type MealPhotoSheetTarget,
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
  /** v2.4 餐次计划（外出 / 访客）：记录页要展示「外出聚餐」卡片 */
  const loadMealSlotSettings = useAppStore((state) => state.loadMealSlotSettings);
  const mealSlotSettingsByFamily = useAppStore((state) => state.mealSlotSettingsByFamily);
  /** v2.4 Wave B：这一天的餐桌实拍（记录页切日期时按天拉一次） */
  const loadMealPhotos = useAppStore((state) => state.loadMealPhotos);
  /** v2.4「照这顿点」的模板订单 */
  const [reorderSource, setReorderSource] = useState<MealOrder | null>(null);
  /**
   * v2.4 Wave B 餐桌实拍浮层（UPLOAD / VIEW 同一个 BottomSheet）。
   * 与 `reorderSource` 互斥：同一时刻页面上只允许一个浮层。
   */
  const [photoTarget, setPhotoTarget] = useState<MealPhotoSheetTarget | null>(null);
  // v1.9：历史记录里的菜品封面必须用「全家的菜」来反查。
  // 用 selectChefMenu 时，一旦换过大厨，旧订单里的菜就不在当前大厨的菜单里，
  // resolveDishImageUrl 反查不到就退回占位字，历史封面全部丢失。
  const dishes = useAppStore(selectActiveDishes);

  const isChef = myRole === 'CHEF';
  const today = useTodayCalendarDate();
  const prevTodayRef = useRef(today);

  /** 查询的单日：默认今天（v2.2 起不再默认近 7 天） */
  const [date, setDate] = useState<string>(today);
  const range = useMemo<OrderDateRange>(() => ({ date }), [date]);

  // T-041 P2-5：常驻「记录」Tab 跨过 0 点后，停在旧「今天」的页面自动滚到新今天，不卡在昨天
  useEffect(() => {
    const prevToday = prevTodayRef.current;
    if (prevToday === today) {
      return;
    }
    prevTodayRef.current = today;
    setDate((current) => (current === prevToday ? today : current));
  }, [today]);

  useEffect(() => {
    void loadOrdersByDateRange(range);
  }, [loadOrdersByDateRange, range]);

  // v2.4：拉这一天的餐次设置（O22），记录页才能画出「外出聚餐」卡片
  useEffect(() => {
    void loadMealSlotSettings({ date });
  }, [date, loadMealSlotSettings]);

  // v2.4 Wave B：切日期顺手把这一天的餐桌实拍拉回来（Mock 下是纯本地、直接返回）
  useEffect(() => {
    void loadMealPhotos({ mealDate: date });
  }, [date, loadMealPhotos]);

  /** 打开餐桌实拍浮层：先把「照这顿点」关掉，保证同一时刻只有一个 BottomSheet */
  const openPhotoSheet = (target: MealPhotoSheetTarget) => {
    setReorderSource(null);
    setPhotoTarget(target);
  };
  /** 打开「照这顿点」：反过来先把实拍浮层关掉 */
  const openReorderSheet = (order: MealOrder) => {
    setPhotoTarget(null);
    setReorderSource(order);
  };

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

  /**
   * 这一餐是不是已经有「已完结订单卡片」。
   * 昨天晚餐这类数据既标了外出、又留了一张已完成单（演示种子的历史包袱），
   * 两张卡都在时相册只挂订单卡一次——同一张照片在两个卡片里各出现一遍，看着像重复上传。
   */
  const hasHistoryOrderFor = (mealType: MealType) =>
    historyOrders.some((order) => order.mealDate === date && order.mealType === mealType);

  /**
   * 这一餐是不是「外出聚餐」槽位。
   * 外出餐次按契约不允许关联菜品（E4027），所以补传浮层里不能给「关联一道菜」的胶囊——
   * 演示数据里「昨天晚餐」既是已完成单、又被标成了海底捞，正好会踩到这条。
   */
  const isDineOutSlot = (mealDate: string, mealType: MealType) => {
    const settings = activeFamilyId ? mealSlotSettingsByFamily[activeFamilyId] ?? {} : {};
    return settings[mealSlotKey(mealDate, mealType)]?.dineOut === true;
  };

  /**
   * v2.4：当天确实外出聚餐的餐次（按早 → 午 → 晚顺序）。
   * 只认 `dineOut === true` 的槽位——未外出的空设置一行都不该占。
   */
  const dineOutSlots = useMemo(() => {
    const settings = activeFamilyId ? mealSlotSettingsByFamily[activeFamilyId] ?? {} : {};
    return MEAL_TYPES.map((mealType) => ({
      mealType,
      setting: settings[mealSlotKey(date, mealType)] ?? null,
    })).filter((item) => item.setting?.dineOut === true);
  }, [activeFamilyId, date, mealSlotSettingsByFamily]);

  return (
    <TabScaffold
      title="记录"
      subtitle={completedCount > 0 ? `共 ${completedCount} 顿` : undefined}
    >
      <DateRangeFilterBar date={date} onChange={setDate} />

      {/* v2.4：外出聚餐也是「这一顿的记录」，按餐次顺序排在做完的餐次前面 */}
      {dineOutSlots.map(({ mealType, setting }) => (
        <DineOutCard
          key={`dineout-${mealType}`}
          mealDate={date}
          mealType={mealType}
          venueName={setting?.venueName ?? null}
          dineOutNote={setting?.dineOutNote ?? null}
        >
          {/*
            外出聚餐同样有「餐桌日记」：照片按餐次归档，不关联菜品（契约要求 dishId=null）。
            同一餐次已经有已完结订单卡时不再挂一次，避免同一张照片在一屏里出现两遍。
          */}
          {hasHistoryOrderFor(mealType) ? null : (
            <MealPhotoStrip
              mealDate={date}
              mealType={mealType}
              canUpload
              withTopDivider
              onOpenPhoto={(photoId) =>
                openPhotoSheet({ mode: 'VIEW', mealDate: date, mealType, photoId })
              }
              onRequestUpload={() => openPhotoSheet({ mode: 'UPLOAD', mealDate: date, mealType })}
            />
          )}
        </DineOutCard>
      ))}

      {historyOrders.length === 0 && dineOutSlots.length === 0 ? (
        // v2.2：空态只留一句「哪天没有」，出口是往前翻一天，不再挂「查近 30 天」与长教程
        <EmptyState
          illustration="empty-orders"
          title={
            date === today ? '今天还没有做完的餐次' : `${date} 没有做完的餐次`
          }
          actionLabel="看前一天"
          onAction={() => setDate(addDaysToCalendarDate(date, -1))}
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

                  {/*
                    v2.4「照这顿点」：已完结的餐次 + 食客视角 + 这一顿确实有菜。
                    P2-8：入口不再要求「菜已经被确认（myRatable）」——照这顿点是
                    「把那一顿的菜再点一遍」，与评价状态无关；因为大厨被换过 /
                    菜品被标成调整过而锁掉入口，用户会以为功能坏了。
                  */}
                  {order.status === 'COMPLETED' && !isChef && items.length > 0 ? (
                    <Button
                      label="照这顿点"
                      leftIcon={<RotateCcw size={14} strokeWidth={1.9} color={colors.ink} />}
                      variant="secondary"
                      size="sm"
                      fullWidth
                      onPress={() => openReorderSheet(order)}
                    />
                  ) : null}

                  {order.status === 'COMPLETED' && myRatable.length > 0 ? (
                    <Text
                      style={[
                        typography.caption,
                        myUnrated > 0 ? styles.pendingHint : styles.doneHint,
                      ]}
                    >
                      {myUnrated > 0
                        ? `还有 ${myUnrated} 道菜待评价 · 剩 ${daysLeft} 天默认好评`
                        : '我点的菜已全部评价'}
                    </Text>
                  ) : null}
                </>
              )}

              {/*
                v2.4 Wave B 餐桌日记：已完结餐次才挂实拍条（历史日期可以一直补传）。
                没有照片又不让传时组件自己 return null，卡片不会多出空白。
              */}
              {order.status === 'COMPLETED' ? (
                <MealPhotoStrip
                  mealDate={order.mealDate}
                  mealType={order.mealType}
                  canUpload
                  onOpenPhoto={(photoId) =>
                    openPhotoSheet({
                      mode: 'VIEW',
                      mealDate: order.mealDate,
                      mealType: order.mealType,
                      photoId,
                    })
                  }
                  onRequestUpload={() =>
                    openPhotoSheet({
                      mode: 'UPLOAD',
                      mealDate: order.mealDate,
                      mealType: order.mealType,
                      dishes: isDineOutSlot(order.mealDate, order.mealType)
                        ? undefined
                        : items.map((item) => ({ id: item.dishId, name: item.dishName })),
                    })
                  }
                />
              ) : null}
            </Card>
          );
        })
      )}

      {/* v2.4「照这顿点」浮层：与下面的餐桌实拍浮层严格互斥（同一时刻只开一个） */}
      <ReorderSheet
        visible={reorderSource !== null}
        onClose={() => setReorderSource(null)}
        sourceOrder={reorderSource}
      />

      {/* v2.4 Wave B 餐桌实拍：UPLOAD / VIEW 共用一个 BottomSheet，本页只挂这一个 */}
      <MealPhotoSheet
        visible={photoTarget !== null}
        mode={photoTarget?.mode ?? 'UPLOAD'}
        onClose={() => setPhotoTarget(null)}
        mealDate={photoTarget?.mealDate ?? date}
        mealType={photoTarget?.mealType ?? 'DINNER'}
        dishes={photoTarget?.dishes}
        initialPhotoId={photoTarget?.photoId ?? null}
      />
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
