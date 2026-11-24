/**
 * P11 食客「今日三餐」看板（v1.7 重构）。
 *
 * 分成上下两段：
 *  ① 今日三餐安排：与大厨厨房看板同款的早/午/晚大胶囊 + 左右滑动卡片，
 *     但卡片内容严格是「食客视角」——掌勺是谁、进度到哪、全家点了什么、我能做什么。
 *     绝不出现审批 / 开火 / 买菜清单 / 取消订单这些大厨操作（那些在厨房看板里）。
 *  ② 历史订单查询：DateRangeFilterBar + 我本人的历史订单卡片，评价能力 100% 保留。
 *
 * 数据取 `ordersByFamily[activeFamilyId]` 里今天全家庭（非取消）的订单：
 * 食客想看的是「今天家里三餐怎么安排」，即使这顿是家人先点的，也应该在卡片里
 * 看到并点「继续加菜」加入拼单。
 */
import { Redirect, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  AUTO_REVIEW_DAYS,
  MEAL_CUTOFF_TIMES,
  MEAL_TYPES,
  MEAL_TYPE_LABELS,
  type MealOrder,
  type MealType,
  type OrderItem,
  type OrderStatus,
} from '@eatzy/shared';

import {
  Button,
  Card,
  DateRangeFilterBar,
  DiningMetaBar,
  DishFeedbackBar,
  EmptyState,
  ItemStatusTag,
  OrderStatusTag,
  OrderWishes,
  SegmentedSwipePager,
  TabScaffold,
  TagBadge,
  type DateFilterPreset,
} from '../../src/components';
import {
  addDaysToCalendarDate,
  getOrderAnchorTimestamp,
  isMealSlotEnded,
  mealSlotLabel,
  todayCalendarDate,
} from '../../src/services/mock-data';
import {
  matchesOrderDateRange,
  selectCurrentChef,
  selectMyRole,
  useAppStore,
  type OrderDateRange,
} from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../../src/theme/tokens';

/** 食客视角的白话进度语：只说「我现在该干什么」，不暴露内部状态机 */
const PROGRESS_COPY: Record<OrderStatus, string> = {
  OPEN: '正在拼单中 · 还能继续加菜',
  LOCKED: '大厨已锁单备菜 · 准备买菜',
  APPROVED: '🔥 大厨已开火 · 做好会发通知叫你吃饭',
  COMPLETED: '✨ 已上桌开饭 · 别忘了给菜品打分',
  CANCELLED: '这一餐已经取消了',
};

function reviewDaysLeft(order: MealOrder): number {
  const completedMs = Date.parse(order.completedAt ?? order.updatedAt);
  if (!Number.isFinite(completedMs)) {
    return AUTO_REVIEW_DAYS;
  }
  const elapsedDays = (Date.now() - completedMs) / (24 * 60 * 60 * 1000);
  return Math.max(0, Math.ceil(AUTO_REVIEW_DAYS - elapsedDays));
}

/**
 * 默认落在哪一餐：
 *  - 今天已有安排的餐次里，挑离此刻最近的那一餐；
 *  - 一餐都没安排时，落在今天第一个还没结束的餐次（22:00 打开就是明天早餐之前的晚餐已过 → 取最后一个）。
 */
function pickDefaultMeal(
  byMeal: Map<MealType, MealOrder>,
  today: string,
  familyOrders: MealOrder[],
): MealType {
  const now = Date.now();
  const scheduled = Array.from(byMeal.values());
  if (scheduled.length > 0) {
    return [...scheduled].sort(
      (a, b) =>
        Math.abs(getOrderAnchorTimestamp(a) - now) - Math.abs(getOrderAnchorTimestamp(b) - now),
    )[0]?.mealType ?? MEAL_TYPES[0];
  }
  const openMeal = MEAL_TYPES.find(
    (mealType) => !isMealSlotEnded(today, mealType, familyOrders).ended,
  );
  return openMeal ?? MEAL_TYPES[MEAL_TYPES.length - 1] ?? 'DINNER';
}

export default function OrdersScreen() {
  const router = useRouter();
  const myRole = useAppStore(selectMyRole);
  const ordersByFamily = useAppStore((state) => state.ordersByFamily);
  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const userId = useAppStore((state) => state.user?.id ?? null);
  const chef = useAppStore(selectCurrentChef);
  const loadOrdersByDateRange = useAppStore((state) => state.loadOrdersByDateRange);
  const setMealSlot = useAppStore((state) => state.setMealSlot);

  const today = todayCalendarDate();

  const familyOrders = useMemo(
    () => (activeFamilyId ? (ordersByFamily[activeFamilyId] ?? []) : []),
    [activeFamilyId, ordersByFamily],
  );

  /** 今天全家的三餐（已取消的不进看板） */
  const todayOrdersByMeal = useMemo(() => {
    const map = new Map<MealType, MealOrder>();
    for (const order of familyOrders) {
      if (order.mealDate !== today || order.status === 'CANCELLED') {
        continue;
      }
      if (!map.has(order.mealType)) {
        map.set(order.mealType, order);
      }
    }
    return map;
  }, [familyOrders, today]);

  const [selectedMeal, setSelectedMeal] = useState<MealType>(() =>
    pickDefaultMeal(todayOrdersByMeal, today, familyOrders),
  );
  const hasAutoAlignedRef = useRef(false);

  // 远端订单首次拉回来后，若用户还没手动切过，自动对焦到「离此刻最近且有安排」的那一餐
  useEffect(() => {
    if (hasAutoAlignedRef.current || todayOrdersByMeal.size === 0) {
      return;
    }
    hasAutoAlignedRef.current = true;
    setSelectedMeal(pickDefaultMeal(todayOrdersByMeal, today, familyOrders));
  }, [familyOrders, today, todayOrdersByMeal]);

  /** 历史查询区间：默认近 7 天，避免和上方「今日三餐」重复展示今天 */
  const [preset, setPreset] = useState<DateFilterPreset>('WEEK');
  const [activeRange, setActiveRange] = useState<OrderDateRange>(() => ({
    fromDate: addDaysToCalendarDate(today, -6),
    toDate: today,
  }));

  useEffect(() => {
    void loadOrdersByDateRange(activeRange);
  }, [activeRange, loadOrdersByDateRange]);

  const myOrders = useMemo(() => {
    if (!activeFamilyId || !userId) {
      return [];
    }
    return (ordersByFamily[activeFamilyId] ?? [])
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

  /** 「去点下一餐」：从今天起往后找第一个还没结束的餐次 */
  const nextOpenSlot = useMemo(() => {
    for (let offset = 0; offset <= 2; offset += 1) {
      const date = addDaysToCalendarDate(today, offset);
      for (const mealType of MEAL_TYPES) {
        if (!isMealSlotEnded(date, mealType, familyOrders).ended) {
          return { mealDate: date, mealType };
        }
      }
    }
    return { mealDate: addDaysToCalendarDate(today, 1), mealType: MEAL_TYPES[0] };
  }, [familyOrders, today]);

  const goOrderInDiner = (mealDate: string, mealType: MealType) => {
    // 把点餐页的餐次对到这一餐，用户点进去就是「这一顿」，不用再自己切
    setMealSlot(mealDate, mealType);
    // navigate 而不是 push：Tab 之间来回点不该把返回栈叠成一叠
    router.navigate('/(tabs)/diner');
  };

  // 深链守卫：厨师没有「今日三餐」这个视角，直接回厨房
  if (myRole === 'CHEF') {
    return <Redirect href="/(tabs)/kitchen" />;
  }

  const scheduledCount = todayOrdersByMeal.size;

  return (
    <TabScaffold
      title="今日三餐"
      subtitle={
        scheduledCount > 0
          ? `今天已安排 ${scheduledCount} 餐 · 左右滑动看看每餐进度`
          : '今天还没有安排，挑一餐去点菜吧'
      }
    >
      {/* ① 今日三餐安排：大胶囊 + 左右滑动卡片（与厨房看板同一套交互，内容完全食客视角） */}
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>今日三餐安排</Text>
        <Text style={styles.sectionMeta}>{today}</Text>
      </View>

      <SegmentedSwipePager
        options={MEAL_TYPES.map((mealType) => ({
          key: mealType,
          label: MEAL_TYPE_LABELS[mealType],
          dot: todayOrdersByMeal.has(mealType),
        }))}
        value={selectedMeal}
        onChange={(nextMeal) => {
          hasAutoAlignedRef.current = true;
          setSelectedMeal(nextMeal);
        }}
        tone="ink"
        size="md"
        hint="左右滑动卡片或点上方胶囊切换早 / 午 / 晚餐"
        renderPage={(option) => {
          const order = todayOrdersByMeal.get(option.key) ?? null;
          const slotState = isMealSlotEnded(today, option.key, familyOrders);
          return (
            <DinerMealCard
              mealType={option.key}
              mealDate={today}
              order={order}
              slotEnded={slotState.ended}
              endedReason={slotState.reason}
              userId={userId}
              chefName={order?.chefNickname ?? chef?.nickname ?? null}
              nextSlotLabel={mealSlotLabel(nextOpenSlot.mealDate, nextOpenSlot.mealType)}
              onGoOrder={() => goOrderInDiner(today, option.key)}
              onGoNextMeal={() => goOrderInDiner(nextOpenSlot.mealDate, nextOpenSlot.mealType)}
              onOpenDetail={(orderId) =>
                router.push({ pathname: '/order/[orderId]', params: { orderId } })
              }
            />
          );
        }}
      />

      {/* ② 历史订单查询：日期区间筛选 + 我本人的历史订单（评价能力完整保留） */}
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>历史订单查询</Text>
        <Text style={styles.sectionMeta}>点日期可查单日或区间</Text>
      </View>

      <DateRangeFilterBar
        preset={preset}
        range={activeRange}
        onChange={(nextPreset, nextRange) => {
          setPreset(nextPreset);
          setActiveRange(nextRange);
        }}
      />

      {myOrders.length === 0 ? (
        <EmptyState
          illustration="empty-orders"
          title="这段时间没有我的点单记录"
          description="换个日期区间看看，或者回到今天的三餐安排里点一顿。"
          actionLabel="查近 30 天"
          onAction={() => {
            setPreset('CUSTOM');
            setActiveRange({ fromDate: addDaysToCalendarDate(today, -29), toDate: today });
          }}
          illustrationWidth={140}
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
              onPress={() =>
                router.push({ pathname: '/order/[orderId]', params: { orderId: order.id } })
              }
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
                  <Text style={[typography.caption, styles.noteText]}>
                    捎给大厨的话：{order.note}
                  </Text>
                </View>
              ) : null}

              {order.status === 'OPEN' || order.status === 'LOCKED' ? (
                <Button
                  label="再加两道"
                  variant="secondary"
                  size="sm"
                  onPress={() => goOrderInDiner(order.mealDate, order.mealType)}
                />
              ) : null}

              {order.status === 'APPROVED' ? (
                <Text style={[typography.caption, styles.approvedHint]}>
                  开火啦，等着开饭就好。大厨做完后会推送通知提醒你。
                </Text>
              ) : null}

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

interface DinerMealCardProps {
  mealType: MealType;
  mealDate: string;
  order: MealOrder | null;
  slotEnded: boolean;
  endedReason: 'COMPLETED' | 'PAST_TIME' | null;
  userId: string | null;
  chefName: string | null;
  /** 「去点下一餐」目标餐次的可读标签 */
  nextSlotLabel: string;
  onGoOrder: () => void;
  onGoNextMeal: () => void;
  onOpenDetail: (orderId: string) => void;
}

/**
 * 食客专属餐次卡片：只回答食客关心的四件事——
 * 谁在掌勺、现在到哪一步、这一餐全家点了什么、我还能做什么。
 * 审批 / 开火 / 买菜清单 / 取消 / 收尾全部留在大厨的厨房看板里。
 */
function DinerMealCard({
  mealType,
  mealDate,
  order,
  slotEnded,
  endedReason,
  userId,
  chefName,
  nextSlotLabel,
  onGoOrder,
  onGoNextMeal,
  onOpenDetail,
}: DinerMealCardProps) {
  const mealLabel = mealSlotLabel(mealDate, mealType);

  // 空卡片：还没人点这一餐
  if (!order) {
    if (slotEnded) {
      return (
        <Card padding={space.md} style={styles.mealCard}>
          <Text style={styles.mealEmptyTitle}>{mealLabel}已过点餐时间</Text>
          <Text style={[typography.caption, styles.mealEmptyDesc]}>
            {endedReason === 'COMPLETED'
              ? '这一餐已经吃完收尾了，看看下一餐想吃点什么。'
              : `${MEAL_TYPE_LABELS[mealType]}截单时间是 ${
                  MEAL_CUTOFF_TIMES[mealType]
                }，下次记得早点说。`}
          </Text>
          <Button label="去点下一餐 →" size="md" fullWidth onPress={onGoNextMeal} />
          <Text style={[typography.caption, styles.mealEmptyHint]}>
            下一餐可以点：{nextSlotLabel}
          </Text>
        </Card>
      );
    }
    return (
      <Card padding={space.md} style={styles.mealCard}>
        <Text style={styles.mealEmptyTitle}>{mealLabel}还没安排</Text>
        <Text style={[typography.caption, styles.mealEmptyDesc]}>
          大厨还没收到这一餐的点单，你先挑几道想吃的吧。
        </Text>
        <Button label="去点这顿饭 →" size="md" fullWidth onPress={onGoOrder} />
      </Card>
    );
  }

  const items = order.items.filter((item) => item.status !== 'REJECTED');
  const rejectedItems = order.items.filter((item) => item.status === 'REJECTED');
  const wishes = order.wishRequests ?? [];
  const myItems = order.items.filter((item) => item.requesterId === userId);
  const ratableMyItems = myItems.filter(
    (item) => item.status === 'CONFIRMED' || item.status === 'ADJUSTED',
  );
  const unratedCount =
    order.status === 'COMPLETED'
      ? ratableMyItems.filter(
          (item) =>
            !(order.reviews ?? []).some(
              (review) => review.dishId === item.dishId && review.authorId === userId,
            ),
        ).length
      : 0;
  const daysLeft = order.status === 'COMPLETED' ? reviewDaysLeft(order) : 0;
  const chefLabel = order.chefNickname ?? chefName ?? '大厨';
  const requesters = Array.from(new Set(items.map((item) => item.requesterName)));
  // 拼单中但已过截单：还能看到拼单，但已经不能再加菜了，不能继续用
  // 「还能继续加菜」这句引导（v1.7 review P1-5）
  const openAndCutoff = order.status === 'OPEN' && slotEnded;
  const progressCopy = openAndCutoff
    ? '已过截单时间 · 等大厨锁单或收尾'
    : PROGRESS_COPY[order.status];

  return (
    <Card padding={space.md} style={styles.mealCard}>
      {/* ① 掌勺与进度 */}
      <View style={styles.chefRow}>
        <View style={styles.chefBadge}>
          <Text style={styles.chefBadgeText}>{chefLabel.slice(0, 1)}</Text>
        </View>
        <View style={styles.chefText}>
          <Text style={styles.chefName} numberOfLines={1}>
            {chefLabel}掌勺 · {mealLabel}
          </Text>
          <Text style={[typography.caption, openAndCutoff ? styles.cutoffHint : styles.progressText]}>
            {progressCopy}
          </Text>
        </View>
        <OrderStatusTag status={order.status} />
      </View>

      {/* ② 用餐安排摘要 */}
      <DiningMetaBar
        dinersCount={order.dinersCount}
        expectedServeTime={order.expectedServeTime}
        tasteTags={order.tasteTags}
        compact
      />

      {/* ③ 本餐菜单：区分「我点的」与「家人点的」，微调/驳回状态照原样展示 */}
      {items.length === 0 && rejectedItems.length === 0 ? (
        <Text style={[typography.caption, styles.mealEmptyDesc]}>
          这一餐还没有菜，{wishes.length > 0 ? '只有心愿菜在等大厨回复。' : '去点几道吧。'}
        </Text>
      ) : (
        <View style={styles.items}>
          <Text style={styles.itemsTitle}>
            本餐菜单 · {items.length} 道
            {requesters.length > 0 ? ` · ${requesters.join('、')}` : ''}
          </Text>
          {items.map((item) => (
            <View key={item.id} style={styles.itemWrap}>
              <View style={styles.itemRow}>
                <View style={styles.itemMain}>
                  <View style={styles.itemNameRow}>
                    <Text style={styles.itemName} numberOfLines={1}>
                      {item.dishName}
                      {item.quantity > 1 ? (
                        <Text style={styles.itemQty}> ×{item.quantity}</Text>
                      ) : null}
                    </Text>
                    <TagBadge
                      label={
                        item.requesterId === userId ? '我点的' : `${item.requesterName}点`
                      }
                      tone={item.requesterId === userId ? 'cinnabar' : 'muted'}
                    />
                  </View>
                  {item.remark ? (
                    <Text style={[typography.caption, styles.itemRemark]}>
                      备注：{item.remark}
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
              {order.status === 'COMPLETED' && item.requesterId === userId &&
              (item.status === 'CONFIRMED' || item.status === 'ADJUSTED') ? (
                <DishFeedbackBar
                  orderId={order.id}
                  dishId={item.dishId}
                  dishName={item.dishName}
                />
              ) : null}
            </View>
          ))}

          {/* 被驳回的菜也如实告知：家人点过、大厨没做，比默默消失体面 */}
          {rejectedItems.length > 0 ? (
            <Text style={[typography.caption, styles.rejectedSummary]}>
              大厨这次没做：
              {rejectedItems
                .map((item: OrderItem) => item.dishName)
                .join('、')}
            </Text>
          ) : null}
        </View>
      )}

      {/* 心愿菜与大厨回复状态 */}
      <OrderWishes wishes={wishes} />

      {order.note ? (
        <View style={styles.noteBox}>
          <Text style={[typography.caption, styles.noteText]}>捎给大厨的话：{order.note}</Text>
        </View>
      ) : null}

      {/* ④ 食客专属行动区 */}
      {order.status === 'OPEN' ? (
        openAndCutoff ? (
          // 截单后不再给「继续加菜」：点了也只会被餐次守卫拦住，是假入口
          <View style={styles.actionBlock}>
            <Text style={[typography.caption, styles.cutoffHint]}>
              已过截单时间 · 等大厨锁单或收尾
            </Text>
            <Button
              label="看完整拼单"
              variant="secondary"
              size="md"
              fullWidth
              onPress={() => onOpenDetail(order.id)}
            />
          </View>
        ) : (
          <View style={styles.actionRow}>
            <Button
              label="继续加菜 →"
              size="md"
              style={styles.actionButton}
              onPress={onGoOrder}
            />
            <Button
              label="看完整拼单"
              variant="secondary"
              size="md"
              style={styles.actionButton}
              onPress={() => onOpenDetail(order.id)}
            />
          </View>
        )
      ) : null}

      {order.status === 'LOCKED' ? (
        <View style={styles.actionBlock}>
          <Text style={[typography.caption, styles.calmHint]}>
            大厨已经锁单在备菜，这一餐暂时不能再加菜，安心等着开饭就好。
          </Text>
          <Button
            label="查看订单详情"
            variant="secondary"
            size="md"
            fullWidth
            onPress={() => onOpenDetail(order.id)}
          />
        </View>
      ) : null}

      {order.status === 'APPROVED' ? (
        <View style={styles.actionBlock}>
          <Text style={[typography.caption, styles.calmHint]}>
            已经开火啦，大厨做好会推送通知叫你吃饭。
          </Text>
          <Button
            label="查看订单详情"
            variant="secondary"
            size="md"
            fullWidth
            onPress={() => onOpenDetail(order.id)}
          />
        </View>
      ) : null}

      {order.status === 'COMPLETED' ? (
        <View style={styles.actionBlock}>
          <Text
            style={[
              typography.caption,
              unratedCount > 0 ? styles.pendingRatingHint : styles.calmHint,
            ]}
          >
            {ratableMyItems.length === 0
              ? '这一餐已经收尾，等下一顿再点吧。'
              : unratedCount > 0
                ? `还有 ${unratedCount} 道菜待评价 · 剩 ${daysLeft} 天默认好评`
                : '本餐菜品已全部评价 ✓'}
          </Text>
          <Button
            label="查看订单详情"
            variant="secondary"
            size="md"
            fullWidth
            onPress={() => onOpenDetail(order.id)}
          />
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: space.xs,
    marginTop: space.xxs,
  },
  sectionTitle: {
    fontFamily: fonts.brand,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    color: colors.ink,
    letterSpacing: 1,
  },
  sectionMeta: {
    fontFamily: fonts.body,
    fontSize: 11,
    color: colors.inkMuted,
    flexShrink: 1,
  },
  // 食客餐次卡片
  mealCard: {
    gap: space.sm,
  },
  chefRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  chefBadge: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.cinnabar,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chefBadgeText: {
    fontFamily: fonts.brand,
    fontSize: 15,
    fontWeight: '700',
    color: colors.onCinnabar,
  },
  chefText: {
    flex: 1,
    gap: 1,
  },
  chefName: {
    fontFamily: fonts.brand,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.ink,
  },
  progressText: {
    color: colors.cinnabar,
  },
  cutoffHint: {
    color: colors.amber,
    fontWeight: '600',
  },
  mealEmptyTitle: {
    fontFamily: fonts.brand,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.ink,
  },
  mealEmptyDesc: {
    color: colors.inkMuted,
  },
  mealEmptyHint: {
    color: colors.inkMuted,
    textAlign: 'center',
  },
  items: {
    gap: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  itemsTitle: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '700',
    color: colors.inkSoft,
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
    gap: 2,
  },
  itemNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  itemName: {
    flexShrink: 1,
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
  adjusted: {
    color: colors.inkSoft,
  },
  rejectedSummary: {
    color: colors.inkMuted,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  actionButton: {
    flex: 1,
  },
  actionBlock: {
    gap: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  calmHint: {
    color: colors.inkMuted,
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
  // 历史订单卡片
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
  rejectReason: {
    color: colors.cinnabar,
  },
  approvedHint: {
    color: colors.moss,
  },
  pendingRatingHint: {
    color: colors.cinnabar,
    fontWeight: '600',
  },
});
