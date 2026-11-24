/**
 * P10 点餐首页（食客视角门面）· v1.2 紧凑首屏版。
 *
 * 布局顺序（首屏就能看到菜品卡片，不用滑动）：
 *   单行「今日掌勺」轻胶囊 → 紧凑餐次双短行 → 本餐家人已点汇总卡 → 分类条 → 菜品网格
 *
 * 三件要紧的事：
 *  1) 「本餐家人已点」汇总卡：人数 / 开饭时间 / 口味标签 / 每道菜谁点的 / 心愿菜，一眼看清；
 *  2) 一菜一餐只能选一次（v1.4）：被家人选过的菜标「{点菜人}已选」并置灰不可加，
 *     已在待选的标 ✓ 可一键移出，提交时不会再碰 E4009；
 *  3) 购物车面板里的用餐信息（人数 / 开饭时间 / 口味忌口）+ 临时心愿菜，没有份数步进器。
 *
 * 页面标题与开饭时间胶囊都跟随早/午/晚餐餐次：早餐不再显示「今晚吃什么」。
 *
 * v1.1 单厨师制仍然生效：数据源是 `selectChefMenu`（只展示当前活跃厨师的菜），
 * 购物车会被裁到当前厨师菜单内——后端 O2 强校验归属，前端不能让人选了又报 E3004。
 */
import { Redirect, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Animated,
  Dimensions,
  Easing,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type GestureResponderEvent,
} from 'react-native';
import {
  AUTO_REVIEW_DAYS,
  DISH_CATEGORIES,
  DISH_CATEGORY_LABELS,
  MEAL_CUTOFF_TIMES,
  MEAL_TYPES,
  MEAL_TYPE_LABELS,
  QUICK_SERVE_TIMES_BY_MEAL,
  QUICK_TASTE_TAGS,
  WISH_STATUS_LABELS,
  type DishCategory,
  type DishSummary,
  type MealOrder,
  type MealType,
} from '@eatzy/shared';

import {
  BlindboxModal,
  Button,
  Card,
  DiningMetaBar,
  DishStatusTag,
  EmptyState,
  FloatingCartBar,
  SegmentedCapsule,
  TabScaffold,
  TagBadge,
  summarizeCategories,
} from '../../src/components';
import {
  addDaysToCalendarDate,
  isMealSlotEnded,
  mealHeadline,
  mealSlotLabel,
  todayCalendarDate,
} from '../../src/services/mock-data';
import {
  selectChefMenu,
  selectCurrentChef,
  selectCartCount,
  selectCartTotalCount,
  selectMyRole,
  selectPendingReviews,
  useAppStore,
} from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../../src/theme/tokens';

/** 飞入左下角购物篮的小球轨迹 */
interface FlyingDot {
  id: number;
  label: string;
  startX: number;
  startY: number;
}

let flySeq = 0;

/** 汇总卡里的一道已点菜：菜名 + 份数 + 点菜人昵称 */
interface ExistingDishSummary {
  dishId: string;
  dishName: string;
  totalQuantity: number;
  requesters: string[];
  category: DishCategory | null;
}

export default function DinerScreen() {
  const router = useRouter();
  const myRole = useAppStore(selectMyRole);
  const chef = useAppStore(selectCurrentChef);
  const dishes = useAppStore(selectChefMenu);
  const cart = useAppStore((state) => state.cart);
  const cartNote = useAppStore((state) => state.cartNote);
  const cartMealDate = useAppStore((state) => state.cartMealDate);
  const cartMealType = useAppStore((state) => state.cartMealType);
  const cartCount = useAppStore(selectCartCount);
  const cartTotalCount = useAppStore(selectCartTotalCount);
  const cartDinersCount = useAppStore((state) => state.cartDinersCount);
  const cartExpectedServeTime = useAppStore((state) => state.cartExpectedServeTime);
  const cartTasteTags = useAppStore((state) => state.cartTasteTags);
  const cartWishes = useAppStore((state) => state.cartWishes);
  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const ordersByFamily = useAppStore((state) => state.ordersByFamily);
  const userId = useAppStore((state) => state.user?.id ?? null);

  const setMealSlot = useAppStore((state) => state.setMealSlot);
  const addToCart = useAppStore((state) => state.addToCart);
  const removeFromCart = useAppStore((state) => state.removeFromCart);
  const setCartRemark = useAppStore((state) => state.setCartRemark);
  const setCartNote = useAppStore((state) => state.setCartNote);
  const setCartDinersCount = useAppStore((state) => state.setCartDinersCount);
  const setCartExpectedServeTime = useAppStore((state) => state.setCartExpectedServeTime);
  const toggleCartTasteTag = useAppStore((state) => state.toggleCartTasteTag);
  const addCartWish = useAppStore((state) => state.addCartWish);
  const removeCartWish = useAppStore((state) => state.removeCartWish);
  const applyBlindbox = useAppStore((state) => state.applyBlindbox);
  const submitOrder = useAppStore((state) => state.submitOrder);
  const showToast = useAppStore((state) => state.showToast);

  const [category, setCategory] = useState<DishCategory | 'ALL'>('ALL');
  const [cartOpen, setCartOpen] = useState(false);
  const [blindboxOpen, setBlindboxOpen] = useState(false);
  const [wishOpen, setWishOpen] = useState(false);
  const [wishName, setWishName] = useState('');
  const [wishRemark, setWishRemark] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [flyingDots, setFlyingDots] = useState<FlyingDot[]>([]);
  const [cartPulseNonce, setCartPulseNonce] = useState(0);

  const launchFlyToCart = (dishName: string, event?: GestureResponderEvent) => {
    const win = Dimensions.get('window');
    const startX = event?.nativeEvent?.pageX ?? win.width * 0.5;
    const startY = event?.nativeEvent?.pageY ?? win.height * 0.45;
    flySeq += 1;
    const id = flySeq;
    setFlyingDots((prev) => [...prev.slice(-4), { id, label: dishName.slice(0, 1) || '+', startX, startY }]);
  };

  const today = todayCalendarDate();
  const tomorrow = addDaysToCalendarDate(today, 1);

  const cookableCount = dishes.filter((dish) => dish.status === 'CAN_COOK').length;

  // 购物车只保留当前厨师菜单里的菜：厨师换了之后旧菜必须消失，
  // 否则提交时后端会返回 E3004，用户看到的是「明明能选却下不了单」。
  const chefMenuIds = useMemo(() => new Set(dishes.map((dish) => dish.id)), [dishes]);
  useEffect(() => {
    const stale = useAppStore.getState().cart.filter((line) => !chefMenuIds.has(line.dishId));
    if (stale.length === 0) {
      return;
    }
    useAppStore.setState((state) => ({
      cart: state.cart.filter((line) => chefMenuIds.has(line.dishId)),
    }));
  }, [chefMenuIds]);

  const filtered = useMemo(
    () => (category === 'ALL' ? dishes : dishes.filter((dish) => dish.category === category)),
    [category, dishes],
  );

  const existingOrder = useMemo(() => {
    if (!activeFamilyId) {
      return null;
    }
    const list = ordersByFamily[activeFamilyId] ?? [];
    return (
      list.find(
        (order) =>
          order.mealDate === cartMealDate &&
          order.mealType === cartMealType &&
          (order.status === 'OPEN' || order.status === 'LOCKED' || order.status === 'APPROVED'),
      ) ?? null
    );
  }, [activeFamilyId, cartMealDate, cartMealType, ordersByFamily]);

  /**
   * 本餐家人已点：按菜聚合（同一道菜多人点合并成一条），并回菜库查分类。
   * 驳回的明细不算——大厨已经明确不做，再提示「已有家人点」会误导。
   */
  /**
   * 用餐人数 / 开饭时间 / 口味标签的首次回填。
   * 只在「当前还没有值」时填，不覆盖用户刚改过的内容；切餐次由 store 的 setMealSlot 负责。
   */
  useEffect(() => {
    if (!existingOrder) {
      return;
    }
    const patch: Record<string, unknown> = {};
    if (cartDinersCount === null && existingOrder.dinersCount) {
      patch.cartDinersCount = existingOrder.dinersCount;
    }
    if (cartExpectedServeTime === null && existingOrder.expectedServeTime) {
      patch.cartExpectedServeTime = existingOrder.expectedServeTime;
    }
    if (cartTasteTags.length === 0 && (existingOrder.tasteTags ?? []).length > 0) {
      patch.cartTasteTags = existingOrder.tasteTags;
    }
    if (Object.keys(patch).length === 0) {
      return;
    }
    useAppStore.setState(patch);
  }, [cartDinersCount, cartExpectedServeTime, cartTasteTags.length, existingOrder]);

  const existingDishes = useMemo<ExistingDishSummary[]>(() => {
    if (!existingOrder) {
      return [];
    }
    const dishById = new Map(dishes.map((dish) => [dish.id, dish]));
    const buckets = new Map<string, ExistingDishSummary>();
    for (const item of existingOrder.items) {
      if (item.status === 'REJECTED') {
        continue;
      }
      const bucket = buckets.get(item.dishId) ?? {
        dishId: item.dishId,
        dishName: item.dishName,
        totalQuantity: 0,
        requesters: [],
        category: dishById.get(item.dishId)?.category ?? null,
      };
      bucket.totalQuantity += item.quantity;
      if (!bucket.requesters.includes(item.requesterName)) {
        bucket.requesters.push(item.requesterName);
      }
      buckets.set(item.dishId, bucket);
    }
    return Array.from(buckets.values());
  }, [dishes, existingOrder]);

  /** 菜品卡片防撞徽标：dishId → { 点菜人 }
   *  v1.4 一顿里每样菜只能被一个人选一次，所以这里只剩「谁点的」，不再有份数含义。
   */
  const orderedByFamily = useMemo(() => {
    const map = new Map<string, { quantity: number; requesters: string[] }>();
    for (const row of existingDishes) {
      map.set(row.dishId, { quantity: row.totalQuantity, requesters: row.requesters });
    }
    return map;
  }, [existingDishes]);

  /** 已在本人待选购物车里的菜 */
  const cartDishIds = useMemo(() => new Set(cart.map((line) => line.dishId)), [cart]);

  const categoryCounts = useMemo(() => {
    const counts = { MEAT: 0, VEGETABLE: 0, SOUP: 0 };
    for (const row of existingDishes) {
      if (row.category === 'MEAT') {
        counts.MEAT += 1;
      } else if (row.category === 'VEGETABLE') {
        counts.VEGETABLE += 1;
      } else if (row.category === 'SOUP') {
        counts.SOUP += 1;
      }
    }
    return counts;
  }, [existingDishes]);

  // v1.5 需求 #10：当前餐次已完结或已过当天截单时间，不可再创建或加菜
  const familyOrders = useMemo(
    () => (activeFamilyId ? (ordersByFamily[activeFamilyId] ?? []) : []),
    [activeFamilyId, ordersByFamily],
  );
  const slotState = isMealSlotEnded(cartMealDate, cartMealType, familyOrders);
  const slotEnded = slotState.ended;

  const nextOpenSlot = useMemo(() => {
    for (const date of [today, tomorrow]) {
      for (const mealType of MEAL_TYPES) {
        if (!isMealSlotEnded(date, mealType, familyOrders).ended) {
          return { date, mealType };
        }
      }
    }
    return { date: tomorrow, mealType: 'BREAKFAST' as MealType };
  }, [familyOrders, today, tomorrow]);

  // v1.5 需求 #7：待评价的已完结餐次提醒（15 天未评默认好评）
  const pendingReviews = useMemo(() => {
    void activeFamilyId;
    void ordersByFamily;
    void userId;
    return selectPendingReviews(useAppStore.getState());
  }, [activeFamilyId, ordersByFamily, userId]);

  const categorySummary = summarizeCategories(categoryCounts);
  const canSubmit = cart.length > 0 || cartWishes.length > 0;
  const lockedOrApproved =
    existingOrder != null && existingOrder.status !== 'OPEN';
  const cannotOrderNow = slotEnded || lockedOrApproved;

  // 深链守卫：厨师直接打开 /(tabs)/diner 时回厨房（Tab 隐藏不阻止深链，§5 风险 14）
  if (myRole === 'CHEF') {
    return <Redirect href="/(tabs)/kitchen" />;
  }

  function handleRollBlindbox() {
    if (slotEnded) {
      showToast('该餐次已结束，切到下一餐再摇盲盒吧', 'warn');
      return;
    }
    if (cookableCount < 2) {
      showToast('拿手菜太少了，盲盒不够摇 🎲 先去菜库添两道', 'warn');
      return;
    }
    setBlindboxOpen(true);
  }

  async function handleSubmit() {
    if (submitting) {
      return;
    }
    setSubmitting(true);
    const result = await submitOrder();
    setSubmitting(false);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    setCartOpen(false);
    const orderId = result.id ?? useAppStore.getState().lastSubmittedOrderId ?? '';
    router.push({ pathname: '/order/result', params: { orderId } });
  }

  /** 心愿菜弹窗提交：mode = 'cart' 加进本单（留在购物车），'send' 立刻发给大厨 */
  async function handleWishSubmit(mode: 'cart' | 'send') {
    const name = wishName.trim();
    if (name.length === 0) {
      showToast('写个想吃的菜名吧，比如「玉米排骨汤」', 'warn');
      return;
    }
    const remark = wishRemark.trim();
    addCartWish({ dishName: name, remark: remark.length > 0 ? remark : null });
    setWishName('');
    setWishRemark('');
    setWishOpen(false);

    if (mode === 'cart') {
      showToast('心愿菜已经放进购物车了', 'success');
      setCartOpen(true);
      return;
    }

    // 「直接发给大厨」：只提交这一条心愿，不动购物车里的其他草稿
    const result = await useAppStore.getState().submitOrder();
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    const orderId = result.id ?? useAppStore.getState().lastSubmittedOrderId ?? '';
    router.push({ pathname: '/order/result', params: { orderId } });
  }

  return (
    <View style={styles.screenWrap}>
    <TabScaffold
      title={mealHeadline(cartMealDate, cartMealType)}
      subtitle={`${mealSlotLabel(cartMealDate, cartMealType)} · ${dishes.length} 道菜`}
      headerRight={
        <View style={styles.headerActions}>
          <Button
            label="✨ 许愿"
            variant="ghost"
            size="sm"
            compact
            disabled={slotEnded}
            onPress={() => {
              if (slotEnded) {
                showToast('该餐次已结束，切到下一餐再许愿吧', 'warn');
                return;
              }
              setWishOpen(true);
            }}
            textStyle={styles.headerGhostLabel}
          />
          <Button
            label="摇盲盒"
            variant="ghost"
            size="sm"
            compact
            disabled={slotEnded}
            onPress={handleRollBlindbox}
            textStyle={styles.headerGhostLabel}
          />
        </View>
      }
      footer={
        <FloatingCartBar
          count={cartTotalCount}
          pulseNonce={cartPulseNonce}
          caption={
            cart.length === 0
              ? `${mealSlotLabel(cartMealDate, cartMealType)} · 只有 ${cartWishes.length} 道心愿菜`
              : cartWishes.length > 0
                ? `${mealSlotLabel(cartMealDate, cartMealType)} · 含 ${cartWishes.length} 道心愿菜`
                : mealSlotLabel(cartMealDate, cartMealType)
          }
          onPress={() => setCartOpen(true)}
        />
      }
    >
      {/* ① 今日掌勺：单行轻胶囊（原来一整张大卡片 + 两颗按钮，首屏全被占掉了） */}
      {chef ? (
        <View style={styles.chefPill}>
          <View style={styles.chefBadge}>
            <Text style={styles.chefBadgeText}>{chef.nickname.slice(0, 1)}</Text>
          </View>
          <Text style={styles.chefPillText} numberOfLines={1}>
            今日掌勺 · {chef.nickname}（{dishes.length}道）
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="换厨师"
            onPress={() => router.push('/family/members')}
            hitSlop={8}
            style={styles.chefSwitch}
          >
            <Text style={styles.chefSwitchText}>换厨师 ›</Text>
          </Pressable>
        </View>
      ) : (
        <EmptyState
          illustration="empty-menu"
          title="家里还没有掌勺的大厨"
          description="去家庭成员页看看，让一位家人接手大厨，今晚才有菜可点。"
          actionLabel="去家庭成员"
          onAction={() => router.push('/family/members')}
        />
      )}

      {/* ①-b 待评价提醒横幅（v1.5 需求 #7：电商式必评 + 15 天默认好评） */}
      {pendingReviews.length > 0 ? (
        <Card tone="wash" padding={space.sm} style={styles.pendingReviewCard}>
          <View style={styles.pendingReviewRow}>
            <View style={styles.pendingReviewText}>
              <Text style={styles.pendingReviewTitle}>
                🌟 你有 {pendingReviews.length} 道吃过的菜待评价
              </Text>
              <Text style={[typography.caption, styles.pendingReviewSub]}>
                超过 {AUTO_REVIEW_DAYS} 天未评价将自动默认好评
              </Text>
            </View>
            <Button
              label="去评价"
              size="sm"
              onPress={() => {
                const first = pendingReviews[0];
                if (!first) {
                  return;
                }
                router.push({
                  pathname: '/order/[orderId]',
                  params: { orderId: first.order.id },
                });
              }}
            />
          </View>
        </Card>
      ) : null}

      {/* ② 餐次选择：日期 + 早中晚大胶囊滑动切换，与厨房端视觉统一 */}
      <View style={styles.slotBlock}>
        <View style={styles.slotCapsuleRow}>
          <SegmentedCapsule
            options={[
              { key: today, label: '今天' },
              { key: tomorrow, label: '明天' },
            ]}
            value={cartMealDate}
            onChange={(date) => setMealSlot(date, cartMealType)}
            size="sm"
            tone="card"
            style={styles.dateCapsule}
          />
          <SegmentedCapsule
            options={MEAL_TYPES.map((mealType) => ({
              key: mealType,
              label: MEAL_TYPE_LABELS[mealType],
            }))}
            value={cartMealType}
            onChange={(mealType) => setMealSlot(cartMealDate, mealType)}
            size="sm"
            tone="ink"
            style={styles.mealCapsule}
          />
        </View>
      </View>

      {/* ②-b 餐次已结束拦截提示（v1.5 需求 #10） */}
      {slotEnded ? (
        <Card tone="wash" padding={space.sm} style={styles.endedBanner}>
          <View style={styles.endedRow}>
            <View style={styles.endedText}>
              <Text style={styles.endedTitle}>
                {mealSlotLabel(cartMealDate, cartMealType)}已结束
              </Text>
              <Text style={[typography.caption, styles.endedSub]}>
                {slotState.reason === 'COMPLETED'
                  ? '本餐已经做好收尾，不可再创建或加菜。'
                  : `已过 ${MEAL_TYPE_LABELS[cartMealType]}截单时间（${MEAL_CUTOFF_TIMES[cartMealType]}），不可再点餐。`}
              </Text>
            </View>
            <Button
              label="点下一餐"
              variant="secondary"
              size="sm"
              onPress={() => setMealSlot(nextOpenSlot.date, nextOpenSlot.mealType)}
            />
          </View>
        </Card>
      ) : null}

      {/* ③ 本餐家人已点：顶行统计 + 用餐信息 + 每人点了什么 + 心愿菜 */}
      {existingOrder ? (
        <ExistingOrderCard
          order={existingOrder}
          dishRows={existingDishes}
          categorySummary={categorySummary}
          onOpenDetail={() =>
            router.push({ pathname: '/order/[orderId]', params: { orderId: existingOrder.id } })
          }
        />
      ) : null}

      {/* ④ 分类条：紧跟汇总卡，保证第 1~2 张菜品卡片出现在首屏 */}
      <View style={styles.chipRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: category === 'ALL' }}
          onPress={() => setCategory('ALL')}
          style={[styles.chip, category === 'ALL' ? styles.chipActive : null]}
        >
          <Text style={[styles.chipText, category === 'ALL' ? styles.chipTextActive : null]}>
            全部
          </Text>
        </Pressable>
        {DISH_CATEGORIES.map((item) => {
          const active = category === item;
          return (
            <Pressable
              key={item}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => setCategory(item)}
              style={[styles.chip, active ? styles.chipActive : null]}
            >
              <Text style={[styles.chipText, active ? styles.chipTextActive : null]}>
                {DISH_CATEGORY_LABELS[item]}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {dishes.length === 0 ? (
        <EmptyState
          illustration="empty-menu"
          title={chef ? `${chef.nickname} 还没添加自己的拿手菜` : '大厨还没上传菜单'}
          description={
            chef
              ? `去提醒 TA 录几道吧，或者你也可以申请接班当大厨。`
              : '催一催 TA，把拿手菜放进来，今晚就不用再问了。'
          }
          actionLabel="申请当大厨"
          onAction={() => router.push('/family/members')}
          secondaryLabel="看看我的菜库"
          onSecondary={() => router.push('/(tabs)/dishes')}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          illustration="empty-menu"
          title="这个分类还没有菜"
          description="换个分类看看，或者让大厨补一道。"
          actionLabel="看全部"
          onAction={() => setCategory('ALL')}
          illustrationWidth={140}
        />
      ) : (
        <View style={styles.grid}>
          {filtered.map((dish) => (
            <DishCard
              key={dish.id}
              dish={dish}
              ordered={orderedByFamily.get(dish.id) ?? null}
              inCart={cartDishIds.has(dish.id)}
              disabled={slotEnded}
              onPress={() => router.push({ pathname: '/dish/[dishId]', params: { dishId: dish.id } })}
              onAdd={(event) => {
                if (slotEnded) {
                  showToast('该餐次已结束，不可再创建或加菜', 'warn');
                  return;
                }
                addToCart(dish);
                launchFlyToCart(dish.name, event);
              }}
              onRemove={() => removeFromCart(dish.id)}
              onBlocked={(taker) =>
                showToast(`「${dish.name}」这顿已经被${taker}点过了，换一道吧`, 'warn')
              }
            />
          ))}
        </View>
      )}

      {/* 购物车 + 用餐信息 + 心愿菜 */}
      <Modal
        visible={cartOpen}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setCartOpen(false)}
      >
        <Pressable style={styles.scrim} onPress={() => setCartOpen(false)}>
          <Pressable style={styles.sheet} onPress={() => undefined}>
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <Text style={[typography.h2, styles.sheetTitle]}>
                {mealSlotLabel(cartMealDate, cartMealType)} · 共 {cartTotalCount} 道
              </Text>
              <Pressable onPress={() => setCartOpen(false)} hitSlop={8}>
                <Text style={[typography.caption, styles.sheetClose]}>收起 ▾</Text>
              </Pressable>
            </View>

            <ScrollArea>
              {cart.length === 0 && cartWishes.length === 0 ? (
                <Text style={[typography.body, styles.emptyCart]}>
                  购物车还是空的，挑两道菜，或者留个心愿菜。
                </Text>
              ) : (
                cart.map((line) => (
                  <View key={line.dishId} style={styles.cartLine}>
                    <View style={styles.cartLineTop}>
                      <Text style={styles.cartLineName} numberOfLines={1}>
                        {line.dishName}
                      </Text>
                      {/* v1.4：一顿里每样菜只能选一次，份数步进器彻底去掉，只留「移除」 */}
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`将 ${line.dishName} 移出待选`}
                        onPress={() => removeFromCart(line.dishId)}
                        hitSlop={6}
                        style={styles.cartRemove}
                      >
                        <Text style={styles.cartRemoveText}>移除</Text>
                      </Pressable>
                    </View>
                    <TextInput
                      value={line.remark}
                      onChangeText={(text) => setCartRemark(line.dishId, text)}
                      placeholder="口味备注：少辣 / 不要香菜"
                      placeholderTextColor={colors.inkMuted}
                      maxLength={200}
                      style={styles.remarkInput}
                    />
                  </View>
                ))
              )}

              {/* 临时心愿菜 */}
              <View style={styles.wishBlock}>
                <View style={styles.blockHeader}>
                  <Text style={styles.blockTitle}>✨ 心愿菜</Text>
                  <Pressable
                    onPress={() => setWishOpen(true)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel="再加一道心愿菜"
                  >
                    <Text style={styles.blockAction}>＋ 加一道心愿菜</Text>
                  </Pressable>
                </View>
                {cartWishes.length === 0 ? (
                  <Text style={[typography.caption, styles.blockHint]}>
                    想吃的菜不在菜库里？留一句给大厨，说不定今晚就有了。
                  </Text>
                ) : (
                  cartWishes.map((wish, index) => (
                    <View key={`${wish.dishName}-${index}`} style={styles.wishRow}>
                      <View style={styles.wishText}>
                        <Text style={styles.wishName} numberOfLines={1}>
                          {wish.dishName}
                        </Text>
                        {wish.remark ? (
                          <Text style={[typography.caption, styles.wishRemark]} numberOfLines={1}>
                            {wish.remark}
                          </Text>
                        ) : null}
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`删除心愿菜 ${wish.dishName}`}
                        onPress={() => removeCartWish(index)}
                        hitSlop={8}
                      >
                        <Text style={styles.wishRemove}>删掉</Text>
                      </Pressable>
                    </View>
                  ))
                )}
              </View>

              {/* 用餐人数 */}
              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>用餐人数</Text>
                <View style={styles.stepper}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="减少用餐人数"
                    onPress={() =>
                      setCartDinersCount(Math.max(1, (cartDinersCount ?? 1) - 1))
                    }
                    hitSlop={6}
                    style={styles.stepButton}
                  >
                    <Text style={styles.stepText}>−</Text>
                  </Pressable>
                  <Text style={styles.stepValue}>{cartDinersCount ?? '—'}</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="增加用餐人数"
                    onPress={() =>
                      setCartDinersCount(Math.min(12, (cartDinersCount ?? 0) + 1))
                    }
                    hitSlop={6}
                    style={styles.stepButton}
                  >
                    <Text style={styles.stepText}>＋</Text>
                  </Pressable>
                  <Text style={[typography.caption, styles.metaUnit]}>人</Text>
                </View>
              </View>

              {/* 预计开饭时间 */}
              <View style={styles.metaBlock}>
                <Text style={styles.metaLabel}>预计开饭</Text>
                <View style={styles.chipRow}>
                  {QUICK_SERVE_TIMES_BY_MEAL[cartMealType].map((time) => {
                    const active = cartExpectedServeTime === time;
                    return (
                      <Pressable
                        key={time}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => setCartExpectedServeTime(time)}
                        style={[styles.miniChip, active ? styles.miniChipActive : null]}
                      >
                        <Text
                          style={[styles.miniChipText, active ? styles.miniChipTextActive : null]}
                        >
                          {time}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {/* 口味 / 忌口 */}
              <View style={styles.metaBlock}>
                <Text style={styles.metaLabel}>口味 / 忌口</Text>
                <View style={styles.chipRow}>
                  {QUICK_TASTE_TAGS.map((tag) => {
                    const active = cartTasteTags.includes(tag);
                    return (
                      <Pressable
                        key={tag}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => toggleCartTasteTag(tag)}
                        style={[styles.miniChip, active ? styles.miniChipActive : null]}
                      >
                        <Text
                          style={[styles.miniChipText, active ? styles.miniChipTextActive : null]}
                        >
                          {tag}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <TextInput
                value={cartNote}
                onChangeText={setCartNote}
                placeholder="给大厨捎句话：我 7 点到家，早点开火"
                placeholderTextColor={colors.inkMuted}
                maxLength={300}
                style={styles.noteInput}
                multiline
              />
            </ScrollArea>

            <Button
              label={
                slotEnded
                  ? '该餐次已结束，不可点餐'
                  : lockedOrApproved
                    ? '这餐已经锁单 / 开火了'
                    : existingOrder?.status === 'OPEN'
                      ? '追加进这一单'
                      : cart.length === 0
                        ? '把心愿菜发给大厨'
                        : '提交点单'
              }
              size="lg"
              fullWidth
              loading={submitting}
              disabled={!canSubmit || cannotOrderNow}
              onPress={() => {
                void handleSubmit();
              }}
            />
          </Pressable>
        </Pressable>
      </Modal>

      {/* ✨ 留个心愿菜 */}
      <Modal
        visible={wishOpen}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setWishOpen(false)}
      >
        <Pressable style={styles.scrim} onPress={() => setWishOpen(false)}>
          <Pressable style={styles.wishSheet} onPress={() => undefined}>
            <View style={styles.sheetHandle} />
            <Text style={[typography.h2, styles.sheetTitle]}>✨ 留个心愿菜</Text>
            <Text style={[typography.caption, styles.blockHint]}>
              想吃但菜库里没有？写下来，大厨看到会回复「记下了」或「下次吧」。
            </Text>
            <TextInput
              value={wishName}
              onChangeText={setWishName}
              placeholder="想吃的菜名（必填），比如 玉米排骨汤"
              placeholderTextColor={colors.inkMuted}
              maxLength={40}
              style={styles.wishInput}
              autoFocus
            />
            <TextInput
              value={wishRemark}
              onChangeText={setWishRemark}
              placeholder="补一句（可不填）：想喝热汤 / 少放盐"
              placeholderTextColor={colors.inkMuted}
              maxLength={120}
              style={styles.wishInput}
            />
            <Button
              label="加入本单"
              size="lg"
              fullWidth
              disabled={wishName.trim().length === 0}
              onPress={() => {
                void handleWishSubmit('cart');
              }}
            />
            <Button
              label={
                slotEnded
                  ? '该餐次已结束'
                  : cart.length > 0
                    ? `连购物车 ${cartCount} 道一起发给大厨`
                    : '直接发给大厨'
              }
              variant="secondary"
              size="md"
              fullWidth
              loading={submitting}
              disabled={wishName.trim().length === 0 || cannotOrderNow}
              onPress={() => {
                void handleWishSubmit('send');
              }}
            />
            <Button label="先不写" variant="ghost" size="sm" onPress={() => setWishOpen(false)} />
          </Pressable>
        </Pressable>
      </Modal>

      <BlindboxModal
        visible={blindboxOpen}
        onClose={() => setBlindboxOpen(false)}
        onApply={(plan) => applyBlindbox(plan)}
        onGoToDishes={() => router.push('/(tabs)/dishes')}
        initialHeadcount={cartDinersCount ?? undefined}
        excludeDishIds={existingDishes.map((row) => row.dishId)}
      />
    </TabScaffold>

    {/* 点「＋」时的抛物线飞入购物车动效覆盖层（不拦截触摸） */}
    <View pointerEvents="none" style={styles.flyOverlay}>
      {flyingDots.map((dot) => (
        <FlyToCartBall
          key={dot.id}
          dot={dot}
          onArrive={() => {
            setCartPulseNonce((n) => n + 1);
            setFlyingDots((prev) => prev.filter((item) => item.id !== dot.id));
          }}
        />
      ))}
    </View>
    </View>
  );
}

/** 抛物线飞入左下角购物篮的朱砂徽标 */
function FlyToCartBall({ dot, onArrive }: { dot: FlyingDot; onArrive: () => void }) {
  const progress = useRef(new Animated.Value(0)).current;
  const onArriveRef = useRef(onArrive);
  onArriveRef.current = onArrive;

  const win = Dimensions.get('window');
  const targetX = 46;
  const targetY = Math.max(120, win.height - 110);

  useEffect(() => {
    Animated.timing(progress, {
      toValue: 1,
      duration: 420,
      easing: Easing.bezier(0.22, 1, 0.36, 1),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) {
        onArriveRef.current();
      }
    });
  }, [progress]);

  const dx = targetX - dot.startX;
  const dy = targetY - dot.startY;
  // 中途向上扬起形成轻盈抛物线弧度
  const peakY = Math.min(0, dy * 0.3) - 52;

  const translateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, dx],
  });
  const translateY = progress.interpolate({
    inputRange: [0, 0.42, 1],
    outputRange: [0, peakY, dy],
  });
  const scale = progress.interpolate({
    inputRange: [0, 0.35, 1],
    outputRange: [1, 1.18, 0.48],
  });
  const opacity = progress.interpolate({
    inputRange: [0, 0.82, 1],
    outputRange: [1, 1, 0.15],
  });

  return (
    <Animated.View
      style={[
        styles.flyBall,
        {
          left: dot.startX - 13,
          top: dot.startY - 13,
          opacity,
          transform: [{ translateX }, { translateY }, { scale }],
        },
      ]}
    >
      <Text style={styles.flyBallText}>{dot.label}</Text>
    </Animated.View>
  );
}

/** 购物车面板内容要能滚动：用餐信息 + 心愿菜 + 备注加起来比一屏高 */
function ScrollArea({ children }: { children: ReactNode }) {
  return (
    <ScrollView
      style={styles.scrollArea}
      contentContainerStyle={styles.scrollAreaContent}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  );
}

/** 本餐家人已点汇总卡 */
function ExistingOrderCard({
  order,
  dishRows,
  categorySummary,
  onOpenDetail,
}: {
  order: MealOrder;
  dishRows: ExistingDishSummary[];
  categorySummary: string;
  onOpenDetail: () => void;
}) {
  const wishes = order.wishRequests ?? [];
  // 「有效菜数」= 去重后的道数；v1.4 起一道菜只会有一位点菜人（E4009）
  const dishCount = dishRows.length;

  return (
    <Card tone="plain" padding={space.sm} style={styles.summaryCard}>
      <Pressable onPress={onOpenDetail} accessibilityLabel="查看本餐已点的菜">
        <View style={styles.summaryHeader}>
          <Text style={styles.summaryTitle} numberOfLines={1}>
            本餐家人已点 · {dishCount}道
          </Text>
          {categorySummary.length > 0 ? (
            <Text style={styles.summaryStat}>{categorySummary}</Text>
          ) : null}
          <Text style={styles.summaryMore}>看详情 ›</Text>
        </View>
      </Pressable>

      <DiningMetaBar
        dinersCount={order.dinersCount}
        expectedServeTime={order.expectedServeTime}
        tasteTags={order.tasteTags}
        compact
      />

      {dishRows.length > 0 ? (
        <View style={styles.dishChips}>
          {dishRows.map((row) => (
            <View key={row.dishId} style={styles.dishChip}>
              <Text style={styles.dishChipText} numberOfLines={1}>
                {row.requesters.join('、')}：{row.dishName}
                {/* v1.4 一顿只能选一次，历史数据里偶然还有 >1 的份数，只在那种时候才补 ×N */}
                {row.totalQuantity > 1 ? `×${row.totalQuantity}` : ''}
              </Text>
            </View>
          ))}
        </View>
      ) : (
        <Text style={[typography.caption, styles.blockHint]}>
          这一餐还没有被确认的菜，大厨驳回的已经不计入了。
        </Text>
      )}

      {wishes.length > 0 ? (
        <View style={styles.wishLines}>
          {wishes.map((wish) => (
            <Text key={wish.id} style={styles.wishLine} numberOfLines={1}>
              ✨ 心愿：{wish.dishName}（{WISH_STATUS_LABELS[wish.status]}）
            </Text>
          ))}
        </View>
      ) : null}

      {order.status !== 'OPEN' ? (
        <Text style={[typography.caption, styles.lockedHint]}>
          {order.status === 'LOCKED'
            ? '大厨已经锁单在备菜，暂时不能再追加。'
            : '这餐已经开火了，下一餐再点吧。'}
        </Text>
      ) : null}
    </Card>
  );
}

function DishCard({
  dish,
  ordered,
  inCart,
  disabled = false,
  onPress,
  onAdd,
  onRemove,
  onBlocked,
}: {
  dish: DishSummary;
  /** 本餐已被家人选中的点菜人；null = 没人点过 */
  ordered: { quantity: number; requesters: string[] } | null;
  /** 是否已在本人待选购物车里 */
  inCart: boolean;
  /** 餐次已结束时禁止加入 */
  disabled?: boolean;
  onPress: () => void;
  onAdd: (event: GestureResponderEvent) => void;
  onRemove: () => void;
  onBlocked: (takerName: string) => void;
}) {
  const taker = ordered?.requesters[0] ?? '家人';
  const takenByFamily = ordered !== null;
  const btnScale = useRef(new Animated.Value(1)).current;

  const popButton = () => {
    btnScale.stopAnimation();
    Animated.sequence([
      Animated.timing(btnScale, { toValue: 0.84, duration: 70, useNativeDriver: true }),
      Animated.spring(btnScale, { toValue: 1, tension: 240, friction: 10, useNativeDriver: true }),
    ]).start();
  };
  return (
    <Card padding={0} style={styles.dishCard} onPress={onPress}>
      <View style={styles.dishCover}>
        {/* 没有封面图时用「菜名首字 + 瓷盘留白」占位，比灰块更像一张菜单 */}
        <Text style={styles.dishCoverChar}>{dish.name.slice(0, 1)}</Text>
        <View style={styles.dishCoverDish} />
      </View>
      <View style={styles.dishBody}>
        <Text style={styles.dishName} numberOfLines={1}>
          {dish.name}
        </Text>
        {/* v1.4 防撞菜徽标：一顿里每样菜只能选一次，所以只说「谁已选」，不再带 ×N */}
        {takenByFamily ? (
          <View style={styles.orderedBadge}>
            <Text style={styles.orderedBadgeText} numberOfLines={1}>
              {taker}已选
            </Text>
          </View>
        ) : inCart ? (
          <View style={[styles.orderedBadge, styles.cartBadge]}>
            <Text style={[styles.orderedBadgeText, styles.cartBadgeText]} numberOfLines={1}>
              已在待选
            </Text>
          </View>
        ) : null}
        <View style={styles.dishMetaRow}>
          <Text style={styles.dishMeta}>
            {dish.prepTimeMinutes ? `${dish.prepTimeMinutes} 分钟` : '用时不定'}
          </Text>
          <DishStatusTag status={dish.status} />
        </View>
        <View style={styles.dishFooter}>
          <TagBadge label={DISH_CATEGORY_LABELS[dish.category]} tone="muted" />
          {takenByFamily ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${dish.name} 已被${taker}点过`}
              onPress={() => onBlocked(taker)}
              hitSlop={6}
              style={[styles.addButton, styles.addButtonDone]}
            >
              <Text style={[styles.addButtonText, styles.addButtonTextDone]}>已点</Text>
            </Pressable>
          ) : inCart ? (
            <Animated.View style={{ transform: [{ scale: btnScale }] }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`从待选移出 ${dish.name}`}
                onPress={() => {
                  popButton();
                  onRemove();
                }}
                hitSlop={6}
                style={[styles.addButton, styles.addButtonOn]}
              >
                <Text style={[styles.addButtonText, styles.addButtonTextOn]}>✓</Text>
              </Pressable>
            </Animated.View>
          ) : (
            <Animated.View style={{ transform: [{ scale: btnScale }] }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`把 ${dish.name} 加进本餐待选`}
                onPress={(event) => {
                  popButton();
                  onAdd(event);
                }}
                hitSlop={6}
                style={[styles.addButton, disabled ? styles.addButtonDone : null]}
              >
                <Text style={[styles.addButtonText, disabled ? styles.addButtonTextDone : null]}>
                  {disabled ? '止' : '＋'}
                </Text>
              </Pressable>
            </Animated.View>
          )}
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  screenWrap: {
    flex: 1,
  },
  flyOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 99,
  },
  flyBall: {
    position: 'absolute',
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.cinnabar,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flyBallText: {
    fontFamily: fonts.brand,
    fontSize: 13,
    fontWeight: '700',
    color: colors.onCinnabar,
  },
  slotCapsuleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  dateCapsule: {
    flex: 1,
  },
  mealCapsule: {
    flex: 1.6,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  headerGhostLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
  pendingReviewCard: {
    gap: space.xs,
  },
  pendingReviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  pendingReviewText: {
    flex: 1,
    gap: 2,
  },
  pendingReviewTitle: {
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '700',
    color: colors.ink,
  },
  pendingReviewSub: {
    color: colors.inkSoft,
  },
  endedBanner: {
    gap: space.xs,
  },
  endedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  endedText: {
    flex: 1,
    gap: 2,
  },
  endedTitle: {
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '700',
    color: colors.cinnabar,
  },
  endedSub: {
    color: colors.inkSoft,
  },

  // 今日掌勺轻胶囊
  chefPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingLeft: 4,
    paddingRight: space.xs,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
    minHeight: 40,
  },
  chefBadge: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.cinnabar,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chefBadgeText: {
    fontFamily: fonts.brand,
    fontSize: 14,
    fontWeight: '700',
    color: colors.onCinnabar,
  },
  chefPillText: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.ink,
  },
  chefSwitch: {
    paddingHorizontal: space.xs,
    paddingVertical: 2,
  },
  chefSwitchText: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '600',
    color: colors.cinnabar,
  },

  // 餐次：两短行压紧
  slotBlock: {
    gap: 4,
  },
  slotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  slotSpacer: {
    width: 1,
    height: 18,
    backgroundColor: colors.line,
    marginHorizontal: 2,
  },
  slotChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.bgSunken,
    borderWidth: hairline,
    borderColor: colors.line,
    minHeight: 30,
    justifyContent: 'center',
  },
  slotChipActive: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  slotText: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkSoft,
  },
  slotTextActive: {
    color: colors.bgCard,
    fontWeight: '700',
  },

  // 本餐家人已点汇总卡
  summaryCard: {
    gap: 6,
  },
  summaryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  summaryTitle: {
    fontFamily: fonts.brand,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '700',
    color: colors.ink,
  },
  summaryStat: {
    fontFamily: fonts.body,
    fontSize: 11,
    color: colors.cinnabar,
    fontWeight: '600',
  },
  summaryMore: {
    fontFamily: fonts.body,
    fontSize: 11,
    color: colors.inkMuted,
    marginLeft: 'auto',
  },
  dishChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
  },
  dishChip: {
    paddingHorizontal: space.xs,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.bgSunken,
    borderWidth: hairline,
    borderColor: colors.line,
    maxWidth: '100%',
  },
  dishChipText: {
    fontFamily: fonts.body,
    fontSize: 11,
    lineHeight: 16,
    color: colors.inkSoft,
  },
  wishLines: {
    gap: 2,
  },
  wishLine: {
    fontFamily: fonts.body,
    fontSize: 11,
    lineHeight: 16,
    color: colors.amber,
  },
  lockedHint: {
    color: colors.cinnabar,
  },

  // 分类条
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  chip: {
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.bgSunken,
    borderWidth: hairline,
    borderColor: colors.line,
    minHeight: 32,
    justifyContent: 'center',
  },
  chipActive: {
    backgroundColor: colors.cinnabar,
    borderColor: colors.cinnabar,
  },
  chipText: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.inkSoft,
  },
  chipTextActive: {
    color: colors.onCinnabar,
    fontWeight: '600',
  },

  // 菜品网格
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  dishCard: {
    width: '48%',
  },
  dishCover: {
    height: 88,
    backgroundColor: colors.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dishCoverChar: {
    fontFamily: fonts.brand,
    fontSize: 38,
    color: colors.ink,
    opacity: 0.8,
  },
  dishCoverDish: {
    position: 'absolute',
    width: 60,
    height: 60,
    borderRadius: 30,
    borderWidth: 1,
    borderColor: colors.line,
  },
  dishBody: {
    padding: space.sm,
    gap: 4,
  },
  dishName: {
    fontFamily: fonts.body,
    fontSize: 15,
    fontWeight: '600',
    color: colors.ink,
  },
  orderedBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.cinnabarWash,
    borderWidth: hairline,
    borderColor: colors.cinnabar,
    maxWidth: '100%',
  },
  orderedBadgeText: {
    fontFamily: fonts.body,
    fontSize: 10,
    lineHeight: 14,
    fontWeight: '600',
    color: colors.cinnabar,
  },
  dishMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  dishMeta: {
    fontFamily: fonts.num,
    fontSize: 11,
    color: colors.inkMuted,
  },
  dishFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  addButton: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.cinnabar,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addButtonText: {
    fontFamily: fonts.body,
    fontSize: 16,
    lineHeight: 20,
    color: colors.onCinnabar,
    fontWeight: '700',
  },
  // 已在待选：选中态（✓ 可点掉）
  addButtonOn: {
    width: 44,
    borderRadius: 15,
    backgroundColor: colors.cinnabarWash,
    borderWidth: hairline,
    borderColor: colors.cinnabar,
  },
  addButtonTextOn: {
    fontSize: 14,
    color: colors.cinnabar,
  },
  // 已被家人点过：置灰不可加，点了只会轻提示一声
  addButtonDone: {
    width: 44,
    backgroundColor: colors.bgSunken,
    borderWidth: hairline,
    borderColor: colors.line,
  },
  addButtonTextDone: {
    fontSize: 12,
    color: colors.inkMuted,
    fontWeight: '600',
  },
  cartBadge: {
    backgroundColor: colors.bgSunken,
    borderColor: colors.line,
  },
  cartBadgeText: {
    color: colors.inkSoft,
  },

  // 浮层
  scrim: {
    flex: 1,
    backgroundColor: colors.scrim,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.bgCard,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: space.xl,
    gap: space.sm,
    maxHeight: '90%',
  },
  wishSheet: {
    backgroundColor: colors.bgCard,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: space.xl,
    gap: space.sm,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.line,
    marginBottom: space.xs,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  sheetTitle: {
    flexShrink: 1,
  },
  sheetClose: {
    color: colors.inkMuted,
  },
  scrollArea: {
    flexShrink: 1,
  },
  scrollAreaContent: {
    gap: space.sm,
    paddingBottom: space.xs,
  },
  emptyCart: {
    color: colors.inkMuted,
    textAlign: 'center',
    paddingVertical: space.lg,
  },
  cartLine: {
    gap: 6,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  cartLineTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  cartLineName: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 15,
    fontWeight: '600',
    color: colors.ink,
  },
  // 购物车行尾的「移除」：比份数步进器干净，也不会诱使人为同一道菜加份
  cartRemove: {
    paddingHorizontal: space.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
  },
  cartRemoveText: {
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 16,
    color: colors.inkSoft,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  stepButton: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: hairline,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgSunken,
  },
  stepText: {
    fontFamily: fonts.num,
    fontSize: 15,
    color: colors.inkSoft,
  },
  stepValue: {
    fontFamily: fonts.num,
    fontSize: 14,
    color: colors.ink,
    minWidth: 18,
    textAlign: 'center',
  },
  remarkInput: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.ink,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    minHeight: 38,
  },
  wishBlock: {
    gap: 6,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  blockHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  blockTitle: {
    fontFamily: fonts.brand,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '700',
    color: colors.ink,
  },
  blockAction: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '600',
    color: colors.cinnabar,
  },
  blockHint: {
    color: colors.inkMuted,
  },
  wishRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    backgroundColor: colors.amberWash,
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
  },
  wishText: {
    flex: 1,
    gap: 1,
  },
  wishName: {
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '600',
    color: colors.ink,
  },
  wishRemark: {
    color: colors.inkMuted,
  },
  wishRemove: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.cinnabar,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  metaLabel: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  metaUnit: {
    color: colors.inkMuted,
  },
  metaBlock: {
    gap: 6,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  miniChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.bgSunken,
    borderWidth: hairline,
    borderColor: colors.line,
    minHeight: 30,
    justifyContent: 'center',
  },
  miniChipActive: {
    backgroundColor: colors.cinnabar,
    borderColor: colors.cinnabar,
  },
  miniChipText: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkSoft,
  },
  miniChipTextActive: {
    color: colors.onCinnabar,
    fontWeight: '600',
  },
  noteInput: {
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.ink,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.md,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    minHeight: 60,
    textAlignVertical: 'top',
  },
  wishInput: {
    fontFamily: fonts.body,
    fontSize: 15,
    color: colors.ink,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.md,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    minHeight: 46,
  },
});
