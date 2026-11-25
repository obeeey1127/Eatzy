/**
 * 食客「三餐」看板（v1.8 一站式点餐）。
 *
 * 这一页现在承担食客的**全部**日常动作，所以结构必须极清晰：
 *   ① 今天 / 明天（紧凑胶囊）
 *   ② 早 / 午 / 晚（大胶囊 + 左右滑动，滑块跟手）
 *   ③ 每个餐次卡片顶部：🏠 本餐回家吃饭 N 人 + 我的确认操作条
 *   ④ 本餐已点菜单：食物缩略图 + 菜名 + 谁点的 + 大厨微调/驳回
 *   ⑤ 能点菜时（已确认回家 + 未截单 + 未锁单开火）：大厨今日菜单直接内嵌在下面
 *   ⑥ 底部浮动购物车条 → 三步向导提交
 *
 * v1.8 删掉了原来下半屏的「历史订单查询」：记录已经是独立的底部 Tab，
 * 三餐页 100% 专注今天 / 明天怎么吃。
 */
import { Redirect, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Dimensions,
  Easing,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type GestureResponderEvent,
} from 'react-native';
import {
  DISH_CATEGORIES,
  DISH_CATEGORY_LABELS,
  MEAL_CUTOFF_TIMES,
  MEAL_TYPES,
  MEAL_TYPE_LABELS,
  type AttendanceStatus,
  type DishCategory,
  type DishSummary,
  type MealOrder,
  type MealType,
  type OrderItem,
  type OrderStatus,
} from '@eatzy/shared';

import {
  BlindboxModal,
  Button,
  Card,
  DiningMetaBar,
  DishAddSheet,
  DishFeedbackBar,
  DishThumb,
  EmptyState,
  FloatingCartBar,
  ItemStatusTag,
  MealAttendancePanel,
  OrderCheckoutWizard,
  OrderStatusTag,
  SegmentedCapsule,
  SegmentedSwipePager,
  TabScaffold,
  TagBadge,
  type SegmentedOption,
  type SegmentedSwipePagerHandle,
} from '../../src/components';
import { resolveDishImageUrl } from '../../src/services/dish-image';
import {
  addDaysToCalendarDate,
  getOrderAnchorTimestamp,
  isMealSlotEnded,
  mealSlotLabel,
  todayCalendarDate,
} from '../../src/services/mock-data';
import {
  selectChefMenu,
  selectCurrentChef,
  selectMyAttendanceStatus,
  selectMyRole,
  selectSlotAttendance,
  useAppStore,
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

/** 飞入左下角购物篮的小球轨迹 */
interface FlyingDot {
  id: number;
  label: string;
  startX: number;
  startY: number;
}

let flySeq = 0;

/** 「＋」弹层当前操作的菜：ADD = 还没进待选，EDIT = 已在待选改口味 */
interface DishAddTarget {
  dish: DishSummary;
  mode: 'ADD' | 'EDIT';
  mealDate: string;
  mealType: MealType;
  /** 飞入购物车的起飞坐标（编辑模式不需要） */
  start: { x: number; y: number } | null;
}

function reviewDaysLeft(order: MealOrder): number {
  const completedMs = Date.parse(order.completedAt ?? order.updatedAt);
  if (!Number.isFinite(completedMs)) {
    return 15;
  }
  const elapsedDays = (Date.now() - completedMs) / (24 * 60 * 60 * 1000);
  return Math.max(0, Math.ceil(15 - elapsedDays));
}

/**
 * 默认落在哪一餐：今天已有安排的餐次里挑离此刻最近的一餐；
 * 一餐都没安排时落在今天第一个还没结束的餐次。
 */
function pickDefaultMeal(
  byMeal: Map<MealType, MealOrder>,
  today: string,
  familyOrders: MealOrder[],
): MealType {
  const now = Date.now();
  const scheduled = Array.from(byMeal.values());
  if (scheduled.length > 0) {
    return (
      [...scheduled].sort(
        (a, b) =>
          Math.abs(getOrderAnchorTimestamp(a) - now) - Math.abs(getOrderAnchorTimestamp(b) - now),
      )[0]?.mealType ?? MEAL_TYPES[0]
    );
  }
  const openMeal = MEAL_TYPES.find(
    (mealType) => !isMealSlotEnded(today, mealType, familyOrders).ended,
  );
  return openMeal ?? MEAL_TYPES[MEAL_TYPES.length - 1] ?? 'DINNER';
}

export default function OrdersScreen() {
  const router = useRouter();
  const myRole = useAppStore(selectMyRole);
  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const ordersByFamily = useAppStore((state) => state.ordersByFamily);
  const userId = useAppStore((state) => state.user?.id ?? null);
  const chef = useAppStore(selectCurrentChef);
  const dishes = useAppStore(selectChefMenu);
  const cart = useAppStore((state) => state.cart);
  const cartMealDate = useAppStore((state) => state.cartMealDate);
  const cartMealType = useAppStore((state) => state.cartMealType);
  const cartWishes = useAppStore((state) => state.cartWishes);
  const setMealSlot = useAppStore((state) => state.setMealSlot);
  const clearCart = useAppStore((state) => state.clearCart);
  const addToCart = useAppStore((state) => state.addToCart);
  const setCartLineRemark = useAppStore((state) => state.setCartLineRemark);
  const removeFromCart = useAppStore((state) => state.removeFromCart);
  const addCartWish = useAppStore((state) => state.addCartWish);
  const applyBlindbox = useAppStore((state) => state.applyBlindbox);
  const showToast = useAppStore((state) => state.showToast);
  const loadMealAttendance = useAppStore((state) => state.loadMealAttendance);

  const today = todayCalendarDate();
  const tomorrow = addDaysToCalendarDate(today, 1);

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

  const [selectedDate, setSelectedDate] = useState<string>(today);
  const [selectedMeal, setSelectedMeal] = useState<MealType>(() =>
    pickDefaultMeal(todayOrdersByMeal, today, familyOrders),
  );
  const hasAutoAlignedRef = useRef(false);
  /** 持久化草稿对齐只跑一次，避免每次 orders 回包都把用户的餐次选择拉回去 */
  const draftAlignedRef = useRef(false);

  /**
   * v1.8 review P1-3：持久化草稿不能静默「改嫁」到其他餐次。
   * 挂载时先看本地缓存里的购物车属于哪一餐：
   *  - 落在今天 / 明天且未截单 → 直接把视角切过去，用户回来接着点；
   *  - 已过截单或压根不在范围内 → 清空并温和告知，绝不把昨晚的草稿绑到今早。
   * 这个 effect 必须排在「自动对焦」之前（同一个 commit 内按声明顺序执行）。
   */
  useEffect(() => {
    if (draftAlignedRef.current) {
      return;
    }
    draftAlignedRef.current = true;
    const store = useAppStore.getState();
    const hasDraft = store.cart.length > 0 || store.cartWishes.length > 0;
    const draftDate = store.cartMealDate;
    const draftMeal = store.cartMealType;
    const inWindow = draftDate === today || draftDate === tomorrow;
    const draftEnded =
      !inWindow || isMealSlotEnded(draftDate, draftMeal, familyOrders).ended;

    if (hasDraft && !draftEnded) {
      hasAutoAlignedRef.current = true;
      setSelectedDate(draftDate);
      setSelectedMeal(draftMeal);
      setMealSlot(draftDate, draftMeal);
      return;
    }
    if (hasDraft && draftEnded) {
      hasAutoAlignedRef.current = true;
      clearCart();
      showToast('上次没提交的待选已经清空，重新挑几道吧', 'info');
    }
    const current = useAppStore.getState();
    if (current.cartMealDate !== selectedDate || current.cartMealType !== selectedMeal) {
      setMealSlot(selectedDate, selectedMeal);
    }
    // 只在挂载时跑一次：之后所有轨道切换都由 changeSlot 负责
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 远端订单首次拉回来后，若用户还没手动切过，自动对焦到「离此刻最近且有安排」的那一餐
  useEffect(() => {
    if (hasAutoAlignedRef.current || todayOrdersByMeal.size === 0) {
      return;
    }
    // 只在还停在「今天」时才对焦：用户已经切到明天了就不要再被拉回来
    if (selectedDate !== today) {
      return;
    }
    const target = pickDefaultMeal(todayOrdersByMeal, today, familyOrders);
    hasAutoAlignedRef.current = true;
    setSelectedMeal(target);
    // 关键：购物车餐次必须跟着走，否则用户看到的是晚餐、提交却落到早餐（P0-1）
    const store = useAppStore.getState();
    if (store.cartMealDate !== today || store.cartMealType !== target) {
      setMealSlot(today, target);
    }
  }, [familyOrders, selectedDate, setMealSlot, today, todayOrdersByMeal]);

  // 出勤表按天拉：切到今天 / 明天都要有数据，否则人数与「我回家吃」按钮全是空的
  useEffect(() => {
    void loadMealAttendance(selectedDate);
  }, [loadMealAttendance, selectedDate]);

  /**
   * 切餐次 = 切「我要点的这一餐」。
   * 购物车是单一草稿且绑定餐次，跨餐次搬运会造成「在早餐里看到晚餐的菜」，
   * 所以换餐次时把待选清空并明确告知一句。
   */
  const changeSlot = (nextDate: string, nextMeal: MealType) => {
    setSelectedDate(nextDate);
    setSelectedMeal(nextMeal);
    const store = useAppStore.getState();
    if (store.cartMealDate === nextDate && store.cartMealType === nextMeal) {
      return;
    }
    if (store.cart.length > 0 || store.cartWishes.length > 0) {
      clearCart();
      showToast('换了餐次，之前的待选已经清空', 'info');
    }
    setMealSlot(nextDate, nextMeal);
  };

  // 首次进入把购物车对到当前选中的这一餐（否则提交会落到默认餐次上）
  // 注：真正的草稿对齐已在上面的 draftAligned effect 里做过，这里只兼底。

  // ---------------------------------------------------------------- 动效与弹层

  const [flyingDots, setFlyingDots] = useState<FlyingDot[]>([]);
  const [cartPulseNonce, setCartPulseNonce] = useState(0);
  const [cartOpen, setCartOpen] = useState(false);
  const [blindboxOpen, setBlindboxOpen] = useState(false);
  const [wishOpen, setWishOpen] = useState(false);
  const [wishName, setWishName] = useState('');
  const [wishRemark, setWishRemark] = useState('');
  const [wishSending, setWishSending] = useState(false);
  /** 「＋」弹出的口味卡：新增 / 编辑共用同一张 */
  const [addTarget, setAddTarget] = useState<DishAddTarget | null>(null);

  /**
   * 吸顶胶囊与滑动容器之间的双向桥（v1.9 Item #5）：
   * 胶囊被提到 `TabScaffold.stickyHeader` 里固定住，滑动进度写进 externalProgress，
   * 点击则通过 pagerRef.scrollToKey 驱动滚动容器，保持顺滑动画。
   */
  const mealPagerRef = useRef<SegmentedSwipePagerHandle<MealType> | null>(null);
  const mealScrollProgress = useRef(
    new Animated.Value(Math.max(0, MEAL_TYPES.indexOf(selectedMeal))),
  ).current;

  const launchFlyToCart = (dishName: string, point?: { x: number; y: number }) => {
    const win = Dimensions.get('window');
    const startX = point?.x ?? win.width * 0.5;
    const startY = point?.y ?? win.height * 0.45;
    flySeq += 1;
    const id = flySeq;
    setFlyingDots((prev) => [
      ...prev.slice(-4),
      { id, label: dishName.slice(0, 1) || '+', startX, startY },
    ]);
  };

  // 当前餐次的出勤态必须在任何 early return 之前读：hooks 顺序不能变
  const myStatus = useAppStore((state) =>
    selectMyAttendanceStatus(state, selectedDate, selectedMeal),
  );

  /** 早 / 午 / 晚胶囊选项：吸顶胶囊与滑动容器共用同一份 */
  const mealOptions = useMemo<SegmentedOption<MealType>[]>(
    () =>
      MEAL_TYPES.map((mealType) => ({
        key: mealType,
        label: MEAL_TYPE_LABELS[mealType],
        dot: familyOrders.some(
          (order) =>
            order.mealDate === selectedDate &&
            order.mealType === mealType &&
            order.status !== 'CANCELLED',
        ),
      })),
    [familyOrders, selectedDate],
  );

  /** 编辑模式回填用的当前购物车行（找不到说明菜品已不在菜单里） */
  const addTargetLine = addTarget
    ? (cart.find((line) => line.dishId === addTarget.dish.id) ?? null)
    : null;

  const confirmAddSheet = (payload: { remarkTags: string[]; remark: string }) => {
    if (!addTarget) {
      return;
    }
    const target = addTarget;
    setAddTarget(null);

    if (target.mode === 'EDIT') {
      // review P2-2：弹层开着的时候这行可能已被移出（或换餐次被清空），
      // 先确认它还在购物车里，再写入口味，避免“保存成功但什么都没发生”。
      const stillInCart = useAppStore
        .getState()
        .cart.some((line) => line.dishId === target.dish.id);
      if (!stillInCart) {
        showToast('这道菜已经不在待选里了，重新挑一次吧', 'info');
        return;
      }
      setCartLineRemark(target.dish.id, payload);
      showToast('口味已保存', 'success');
      return;
    }

    // review P1-1：口味卡可能开着就跳过了截单时刻，
    // 落单前用最新订单（而非渲染时的 familyOrders 快照）复核一次。
    const latest = useAppStore.getState();
    const latestOrders = latest.activeFamilyId
      ? (latest.ordersByFamily[latest.activeFamilyId] ?? [])
      : [];
    if (isMealSlotEnded(target.mealDate, target.mealType, latestOrders).ended) {
      showToast('这一餐刚截单了，换下一餐再点吧', 'warn');
      return;
    }

    // 防御性对齐：任何路径加菜都要落到弹出时那一餐，否则会出现
    // 「在晚餐卡片里点＋、菜却进了早餐单」。
    const store = useAppStore.getState();
    if (
      store.cartMealDate !== target.mealDate ||
      store.cartMealType !== target.mealType
    ) {
      if (store.cart.length > 0 || store.cartWishes.length > 0) {
        clearCart();
        showToast('换了餐次，之前的待选已经清空', 'info');
      }
      setMealSlot(target.mealDate, target.mealType);
    }

    const before = useAppStore.getState().cart.length;
    addToCart(target.dish, payload);
    // 真加进去了才放飞入动效（被「已被家人点过 / 已在待选」拦下时不动）
    const added = useAppStore.getState().cart.length > before;
    if (added && target.start) {
      launchFlyToCart(target.dish.name, target.start);
    }
  };

  // 深链守卫：厨师没有「三餐」这个视角，直接回厨房
  if (myRole === 'CHEF') {
    return <Redirect href="/(tabs)/kitchen" />;
  }

  const cartOnThisSlot = cartMealDate === selectedDate && cartMealType === selectedMeal;
  const cartTotal = cartOnThisSlot ? cart.reduce((total, line) => total + line.quantity, 0) : 0;
  const scheduledCount = todayOrdersByMeal.size;

  /** 心愿菜提交：mode = 'cart' 放进本单待选，'send' 立刻连购物车一起发给大厨 */
  async function handleWishSubmit(mode: 'cart' | 'send') {
    if (wishSending) {
      return;
    }
    const name = wishName.trim();
    if (name.length === 0) {
      showToast('写个想吃的菜名吧，比如「玉米排骨汤」', 'warn');
      return;
    }
    const normalized = name.toLowerCase();
    if (
      useAppStore
        .getState()
        .cartWishes.some((wish) => wish.dishName.trim().toLowerCase() === normalized)
    ) {
      showToast(`「${name}」已经在本单的心愿菜里了`, 'warn');
      return;
    }
    const remark = wishRemark.trim();
    if (mode === 'send') {
      setWishSending(true);
    }
    addCartWish({ dishName: name, remark: remark.length > 0 ? remark : null });
    setWishName('');
    setWishRemark('');
    setWishOpen(false);

    if (mode === 'cart') {
      showToast('心愿菜已经放进本单待选了', 'success');
      return;
    }

    const result = await useAppStore.getState().submitOrder();
    setWishSending(false);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    router.push({
      pathname: '/order/result',
      params: { orderId: result.id ?? useAppStore.getState().lastSubmittedOrderId ?? '' },
    });
  }

  return (
    <View style={styles.screenWrap}>
      <TabScaffold
        title="三餐"
        subtitle={
          scheduledCount > 0
            ? `今天已安排 ${scheduledCount} 餐`
            : '挑一餐点几道想吃的'
        }
        // 切日期 / 切餐次后视角归顶：短页面（如早餐只有一张卡）底部就是最后一张卡片，
        // 不会再把上一页的纵向偏移带过来滑进空白区（v1.9.1）
        scrollResetKey={`${selectedDate}#${selectedMeal}`}
        headerRight={
          // 今天 / 明天 不占纵向空间：跟「三餐」标题挤在同一行
          <View style={styles.dateCapsule}>
            <SegmentedCapsule
              options={[
                { key: today, label: '今天' },
                { key: tomorrow, label: '明天' },
              ]}
              value={selectedDate}
              onChange={(date) => {
                // 手动切过日期就不再让「今日自动对焦」插手，否则切到明天会被拉回今天
                hasAutoAlignedRef.current = true;
                changeSlot(date, selectedMeal);
              }}
              tone="card"
              size="sm"
            />
          </View>
        }
        stickyHeader={
          // ① 早 / 午 / 晚：吸顶胶囊，往下滑到顶就钉住
          <SegmentedCapsule
            options={mealOptions}
            value={selectedMeal}
            onChange={(nextMeal) => {
              hasAutoAlignedRef.current = true;
              const pager = mealPagerRef.current;
              if (pager) {
                pager.scrollToKey(nextMeal);
              } else {
                changeSlot(selectedDate, nextMeal);
              }
            }}
            scrollProgress={mealScrollProgress}
            tone="ink"
            size="md"
          />
        }
        footer={
          cartTotal > 0 && myStatus === 'DINING' ? (
            <FloatingCartBar
              count={cartTotal}
              pulseNonce={cartPulseNonce}
              caption={`${mealSlotLabel(cartMealDate, cartMealType)} · ${
                cartWishes.length > 0 ? `含 ${cartWishes.length} 道心愿菜` : `${cart.length} 道待提交`
              }`}
              ctaLabel="去提交"
              onPress={() => setCartOpen(true)}
            />
          ) : null
        }
      >
        {/* ② 左右滑动卡片：胶囊已吸顶，这里只留滑动容器 */}
        <SegmentedSwipePager
          options={mealOptions}
          value={selectedMeal}
          hideCapsule
          externalProgress={mealScrollProgress}
          pagerRef={mealPagerRef}
          onChange={(nextMeal) => {
            hasAutoAlignedRef.current = true;
            changeSlot(selectedDate, nextMeal);
          }}
          tone="ink"
          size="md"
          hint="左右滑动卡片或点上方胶囊切换早 / 午 / 晚餐"
          renderPage={(option) => {
            const slotState = isMealSlotEnded(selectedDate, option.key, familyOrders);
            return (
              <MealBoard
                mealDate={selectedDate}
                mealType={option.key}
                order={
                  familyOrders.find(
                    (order) =>
                      order.mealDate === selectedDate &&
                      order.mealType === option.key &&
                      order.status !== 'CANCELLED',
                  ) ?? null
                }
                slotEnded={slotState.ended}
                endedReason={slotState.reason}
                chefName={chef?.nickname ?? null}
                userId={userId}
                dishes={dishes}
                onSetAttendance={async (status) => {
                  const result = await useAppStore
                    .getState()
                    .setMealAttendance(selectedDate, option.key, status);
                  if (!result.ok) {
                    showToast(result.message, 'warn');
                    return;
                  }
                  showToast(result.message, 'success');
                  // P1-7：标「这顿不回」后本餐不能再点菜，残留在该餐次的待选必须清掉，
                  // 否则底部购物车条还悬着，点进去只会撞 E4011
                  if (status === 'NOT_DINING') {
                    const store = useAppStore.getState();
                    const onThisSlot =
                      store.cartMealDate === selectedDate &&
                      store.cartMealType === option.key;
                    if (
                      onThisSlot &&
                      (store.cart.length > 0 || store.cartWishes.length > 0)
                    ) {
                      clearCart();
                      showToast('这一顿不回家吃，待选的菜已经清空', 'info');
                    }
                  }
                }}
                onOpenDetail={(orderId) =>
                  router.push({ pathname: '/order/[orderId]', params: { orderId } })
                }
                onGoNextMeal={() => {
                  // 只在「今天 / 明天」两天的范围内往后找（与日期胶囊一致），
                  // 不再跳到胶囊里根本看不到的后天。
                  for (let offset = 0; offset <= 1; offset += 1) {
                    const date = addDaysToCalendarDate(today, offset);
                    for (const mealType of MEAL_TYPES) {
                      if (!isMealSlotEnded(date, mealType, familyOrders).ended) {
                        changeSlot(date, mealType);
                        return;
                      }
                    }
                  }
                  showToast('今明两天的餐次都结束了，等新的一天再点吧', 'info');
                }}
                onRequestAddDish={(dish, point) => {
                  // 点「＋」不再直接入车：先把口味卡弹出来（Item #3），
                  // 确认后才真正 addToCart，并把点击坐标交给飞入动效。
                  setAddTarget({
                    dish,
                    mode: 'ADD',
                    mealDate: selectedDate,
                    mealType: option.key,
                    start: point,
                  });
                }}
                onEditDish={(dish) => {
                  setAddTarget({
                    dish,
                    mode: 'EDIT',
                    mealDate: selectedDate,
                    mealType: option.key,
                    start: null,
                  });
                }}
                onRemoveDish={(dishId) => removeFromCart(dishId)}
                onWish={() => setWishOpen(true)}
                onBlindbox={() => {
                  const cookable = dishes.filter((dish) => dish.status === 'CAN_COOK').length;
                  if (cookable < 2) {
                    showToast('拿手菜太少了，盲盒不够摇 🎲 让大厨先添两道', 'warn');
                    return;
                  }
                  setBlindboxOpen(true);
                }}
              />
            );
          }}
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

      {/* 点「＋」/ 点已选菜的口味摘要：口味卡（新增 / 编辑共用） */}
      <DishAddSheet
        visible={addTarget !== null}
        dish={addTarget?.dish ?? null}
        mode={addTarget?.mode ?? 'ADD'}
        mealSlotLabel={
          addTarget ? mealSlotLabel(addTarget.mealDate, addTarget.mealType) : ''
        }
        initialTags={addTargetLine?.remarkTags ?? []}
        initialNote={addTargetLine?.remark ?? ''}
        onClose={() => setAddTarget(null)}
        onConfirm={confirmAddSheet}
        onRemove={() => {
          if (!addTarget) {
            return;
          }
          removeFromCart(addTarget.dish.id);
          setAddTarget(null);
        }}
      />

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
              label="加入本单待选"
              size="lg"
              fullWidth
              disabled={wishName.trim().length === 0}
              onPress={() => {
                void handleWishSubmit('cart');
              }}
            />
            <Button
              label={cart.length > 0 ? `连待选 ${cart.length} 道一起发给大厨` : '直接发给大厨'}
              variant="secondary"
              size="md"
              fullWidth
              loading={wishSending}
              disabled={wishName.trim().length === 0 || myStatus !== 'DINING'}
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
        onGoToDishes={() => router.navigate('/(tabs)/dishes')}
        initialHeadcount={
          useAppStore.getState().cartDinersCount ?? undefined
        }
      />

      <OrderCheckoutWizard
        visible={cartOpen}
        onClose={() => setCartOpen(false)}
        slotEnded={
          isMealSlotEnded(cartMealDate, cartMealType, familyOrders).ended
        }
        existingOrder={
          familyOrders.find(
            (order) =>
              order.mealDate === cartMealDate &&
              order.mealType === cartMealType &&
              (order.status === 'OPEN' ||
                order.status === 'LOCKED' ||
                order.status === 'APPROVED'),
          ) ?? null
        }
        onSubmitted={(orderId) => {
          setCartOpen(false);
          router.push({ pathname: '/order/result', params: { orderId } });
        }}
      />
    </View>
  );
}

// ---------------------------------------------------------------- 餐次卡片

interface MealBoardProps {
  mealDate: string;
  mealType: MealType;
  order: MealOrder | null;
  slotEnded: boolean;
  endedReason: 'COMPLETED' | 'PAST_TIME' | null;
  chefName: string | null;
  userId: string | null;
  dishes: DishSummary[];
  /** 返回 Promise 时面板的 busy 会真实等请求结束，不会一按就弹回去 */
  onSetAttendance: (status: AttendanceStatus) => Promise<unknown> | void;
  onOpenDetail: (orderId: string) => void;
  onGoNextMeal: () => void;
  /** 点「＋」：交给页面弹口味卡，不再直接入车 */
  onRequestAddDish: (dish: DishSummary, point: { x: number; y: number }) => void;
  /** 点已选菜 / 口味标签：打开口味卡编辑 */
  onEditDish: (dish: DishSummary) => void;
  onRemoveDish: (dishId: string) => void;
  onWish: () => void;
  onBlindbox: () => void;
}

function MealBoard({
  mealDate,
  mealType,
  order,
  slotEnded,
  endedReason,
  chefName,
  userId,
  dishes,
  onSetAttendance,
  onOpenDetail,
  onGoNextMeal,
  onRequestAddDish,
  onEditDish,
  onRemoveDish,
  onWish,
  onBlindbox,
}: MealBoardProps) {
  const router = useRouter();
  const mealLabel = mealSlotLabel(mealDate, mealType);
  const slot = useAppStore((state) => selectSlotAttendance(state, mealDate, mealType));
  const myStatus = useAppStore((state) => selectMyAttendanceStatus(state, mealDate, mealType));
  const cart = useAppStore((state) => state.cart);
  const cartMealDate = useAppStore((state) => state.cartMealDate);
  const cartMealType = useAppStore((state) => state.cartMealType);
  const showToast = useAppStore((state) => state.showToast);
  const [category, setCategory] = useState<DishCategory | 'ALL'>('ALL');
  const [attendanceBusy, setAttendanceBusy] = useState(false);

  const onThisSlot = cartMealDate === mealDate && cartMealType === mealType;
  const cartDishIds = useMemo(
    () => new Set(onThisSlot ? cart.map((line) => line.dishId) : []),
    [cart, onThisSlot],
  );

  const items = order ? order.items.filter((item) => item.status !== 'REJECTED') : [];
  const rejectedItems = order ? order.items.filter((item) => item.status === 'REJECTED') : [];
  const wishes = order?.wishRequests ?? [];
  const myItems = order && userId ? order.items.filter((item) => item.requesterId === userId) : [];
  const ratableMyItems = myItems.filter(
    (item) => item.status === 'CONFIRMED' || item.status === 'ADJUSTED',
  );
  const unratedCount =
    order?.status === 'COMPLETED'
      ? ratableMyItems.filter(
          (item) =>
            !(order.reviews ?? []).some(
              (review) => review.dishId === item.dishId && review.authorId === userId,
            ),
        ).length
      : 0;
  const daysLeft = order?.status === 'COMPLETED' ? reviewDaysLeft(order) : 0;
  const requesters = Array.from(new Set(items.map((item) => item.requesterName)));

  /** 本餐还能点菜吗：已确认回家 + 未截单 + 订单未锁单/开火 */
  const canOrder =
    myStatus === 'DINING' && !slotEnded && (order === null || order.status === 'OPEN');
  const openAndCutoff = order?.status === 'OPEN' && slotEnded;
  const progressCopy = openAndCutoff
    ? '已过截单时间 · 等大厨锁单或收尾'
    : order
      ? PROGRESS_COPY[order.status]
      : '';

  /** 本餐已被家人点过的菜：卡片上标「谁已选」并置灰 */
  const takenByFamily = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      if (!map.has(item.dishId)) {
        map.set(item.dishId, item.requesterName);
      }
    }
    return map;
  }, [items]);

  const filtered = useMemo(
    () => (category === 'ALL' ? dishes : dishes.filter((dish) => dish.category === category)),
    [category, dishes],
  );

  const handleSetAttendance = (status: AttendanceStatus) => {
    if (attendanceBusy) {
      return;
    }
    setAttendanceBusy(true);
    void Promise.resolve(onSetAttendance(status)).finally(() => setAttendanceBusy(false));
  };

  return (
    <View style={styles.board}>
      {/*
        ③ 本餐回家吃饭：
          - 餐次已结束且本餐没有订单 → 什么都不问（都吃完了还问「回家吃吗」很荒谬）；
          - 餐次已结束但有历史订单 → 只读一行人数，不给任何切换按钮；
          - 餐次还没结束 → 正常表态 / 修改。
      */}
      {slotEnded && !order ? null : (
        <MealAttendancePanel
          slot={slot}
          myStatus={myStatus}
          mealLabel={mealLabel}
          isChef={false}
          readOnly={slotEnded}
          busy={attendanceBusy}
          onSetStatus={handleSetAttendance}
        />
      )}

      {order ? (
        <Card padding={space.md} style={styles.mealCard}>
          {/* 掌勺与进度 */}
          <View style={styles.chefRow}>
            <View style={styles.chefBadge}>
              <Text style={styles.chefBadgeText}>
                {(order.chefNickname ?? chefName ?? '大厨').slice(0, 1)}
              </Text>
            </View>
            <View style={styles.chefText}>
              <Text style={styles.chefName} numberOfLines={1}>
                {order.chefNickname ?? chefName ?? '大厨'}掌勺 · {mealLabel}
              </Text>
              <Text
                style={[
                  typography.caption,
                  openAndCutoff ? styles.cutoffHint : styles.progressText,
                ]}
              >
                {progressCopy}
              </Text>
            </View>
            <OrderStatusTag status={order.status} />
          </View>

          {/* 开饭时间 / 口味摘要：人数已在上方的出勤区说清楚了，这里只补另外两项 */}
          <DiningMetaBar
            expectedServeTime={order.expectedServeTime}
            tasteTags={order.tasteTags}
            compact
          />

          {/* ④ 本餐菜单：图文并茂，区分我点的 / 家人点的 */}
          {items.length === 0 && rejectedItems.length === 0 ? (
            <Text style={[typography.caption, styles.muted]}>
              这一餐还没有菜{wishes.length > 0 ? '，只有心愿菜在等大厨回复。' : '，去点几道吧。'}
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
                    <DishThumb
                      name={item.dishName}
                      uri={resolveDishImageUrl(item, dishes)}
                      size={44}
                    />
                    <View style={styles.itemMain}>
                      <View style={styles.itemNameRow}>
                        <Text style={styles.itemName} numberOfLines={1}>
                          {item.dishName}
                          {item.quantity > 1 ? (
                            <Text style={styles.itemQty}> ×{item.quantity}</Text>
                          ) : null}
                        </Text>
                        <TagBadge
                          label={item.requesterId === userId ? '我点的' : `${item.requesterName}点`}
                          tone={item.requesterId === userId ? 'cinnabar' : 'muted'}
                        />
                      </View>
                      {item.remark ? (
                        <Text style={[typography.caption, styles.itemRemark]}>
                          口味：{item.remark}
                        </Text>
                      ) : null}
                      {item.status === 'ADJUSTED' ? (
                        <Text style={[typography.caption, styles.itemRemark]}>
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
                  item.requesterId === userId &&
                  (item.status === 'CONFIRMED' || item.status === 'ADJUSTED') ? (
                    <DishFeedbackBar
                      orderId={order.id}
                      dishId={item.dishId}
                      dishName={item.dishName}
                    />
                  ) : null}
                </View>
              ))}

              {rejectedItems.length > 0 ? (
                <Text style={[typography.caption, styles.muted]}>
                  大厨这次没做：{rejectedItems.map((item: OrderItem) => item.dishName).join('、')}
                </Text>
              ) : null}
            </View>
          )}

          {wishes.length > 0 ? (
            <View style={styles.wishLines}>
              {wishes.map((wish) => (
                <Text key={wish.id} style={styles.wishLine} numberOfLines={1}>
                  ✨ 心愿：{wish.dishName}
                  {wish.status === 'ACCEPTED'
                    ? ' · 大厨记下了'
                    : wish.status === 'DECLINED'
                      ? ' · 大厨说下次做'
                      : ' · 等大厨回复'}
                </Text>
              ))}
            </View>
          ) : null}

          {order.note ? (
            <View style={styles.noteBox}>
              <Text style={[typography.caption, styles.noteText]}>捎给大厨的话：{order.note}</Text>
            </View>
          ) : null}

          {order.status === 'COMPLETED' ? (
            <Text
              style={[
                typography.caption,
                unratedCount > 0 ? styles.pendingHint : styles.doneHint,
              ]}
            >
              {ratableMyItems.length === 0
                ? '这一餐已经收尾，等下一顿再点吧。'
                : unratedCount > 0
                  ? `还有 ${unratedCount} 道菜待评价 · 剩 ${daysLeft} 天默认好评`
                  : '我点的菜已全部评价 ✓'}
            </Text>
          ) : null}

          <Button
            label="看完整拼单"
            variant="secondary"
            size="sm"
            onPress={() => onOpenDetail(order.id)}
          />
        </Card>
      ) : slotEnded ? (
        <Card padding={space.md} style={styles.mealCard}>
          <Text style={styles.mealEmptyTitle}>{mealLabel}已过点餐时间</Text>
          <Text style={[typography.caption, styles.muted]}>
            {endedReason === 'COMPLETED'
              ? '这一餐已经吃完收尾了，看看下一餐想吃点什么。'
              : `${MEAL_TYPE_LABELS[mealType]}截单时间是 ${MEAL_CUTOFF_TIMES[mealType]}，下次记得早点说。`}
          </Text>
          <Button label="去点下一餐 →" size="md" fullWidth onPress={onGoNextMeal} />
        </Card>
      ) : null}

      {/* ⑤ 大厨今日菜单：一站式在「三餐」里直接点菜 */}
      {canOrder ? (
        <View style={styles.menuBlock}>
          <View style={styles.menuHeader}>
            <Text style={styles.menuTitle}>大厨今日菜单</Text>
            <View style={styles.menuTools}>
              <Button
                label="✨ 许愿"
                variant="ghost"
                size="sm"
                compact
                onPress={onWish}
                textStyle={styles.menuToolLabel}
              />
              <Button
                label="摇盲盒"
                variant="ghost"
                size="sm"
                compact
                onPress={onBlindbox}
                textStyle={styles.menuToolLabel}
              />
            </View>
          </View>

          {/* 已选待提交：只留「菜名 + 口味标签」，点标签进口味卡改（不再堆厚重选择器） */}
          {onThisSlot && cart.length > 0 ? (
            <View style={styles.cartStrip}>
              <Text style={styles.cartStripTitle}>已选待提交 · {cart.length} 道</Text>
              {cart.map((line) => {
                const lineDish = dishes.find((item) => item.id === line.dishId) ?? null;
                const lineTags = line.remarkTags ?? [];
                const openEdit = () => {
                  if (lineDish) {
                    onEditDish(lineDish);
                  }
                };
                return (
                  <View key={line.dishId} style={styles.cartStripRow}>
                    <DishThumb
                      name={line.dishName}
                      uri={resolveDishImageUrl(
                        { dishId: line.dishId, dishCoverUrl: line.coverUrl },
                        dishes,
                      )}
                      size={32}
                    />
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`调整 ${line.dishName} 的口味`}
                      onPress={openEdit}
                      style={styles.cartStripBody}
                    >
                      <Text style={styles.cartStripName} numberOfLines={1}>
                        {line.dishName}
                      </Text>
                      <View style={styles.cartTagRow}>
                        {lineTags.length > 0 ? (
                          lineTags.map((tag) => (
                            <Pressable
                              key={tag}
                              accessibilityRole="button"
                              accessibilityLabel={`修改 ${line.dishName} 的口味 ${tag}`}
                              onPress={openEdit}
                              style={styles.cartTagChip}
                            >
                              <Text style={styles.cartTagChipText}>{tag}</Text>
                            </Pressable>
                          ))
                        ) : (
                          <Text style={styles.cartTagHint}>点这里选口味</Text>
                        )}
                        {line.remark ? (
                          <Text style={styles.cartTagNote} numberOfLines={1}>
                            {line.remark}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`把 ${line.dishName} 移出待选`}
                      onPress={() => onRemoveDish(line.dishId)}
                      hitSlop={6}
                      style={styles.cartStripRemove}
                    >
                      <Text style={styles.cartStripRemoveText}>移出</Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          ) : null}

          {/* 分类筛选胶囊 */}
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
              title="大厨还没添加拿手菜"
              description="催一催大厨录几道，今晚就不用再问了。"
              actionLabel="看看我的菜库"
              onAction={() => router.navigate('/(tabs)/dishes')}
              illustrationWidth={140}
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
                <MenuDishCard
                  key={dish.id}
                  dish={dish}
                  takenBy={takenByFamily.get(dish.id) ?? null}
                  inCart={cartDishIds.has(dish.id)}
                  onOpen={() =>
                    router.push({ pathname: '/dish/[dishId]', params: { dishId: dish.id } })
                  }
                  onEdit={() => onEditDish(dish)}
                  onAdd={(event) => {
                    if (takenByFamily.has(dish.id)) {
                      showToast(
                        `「${dish.name}」这顿已经被${takenByFamily.get(dish.id)}点过了，换一道吧`,
                        'warn',
                      );
                      return;
                    }
                    // 把点击坐标带出去，确认口味后从原位飞入购物车
                    onRequestAddDish(dish, {
                      x: event.nativeEvent.pageX,
                      y: event.nativeEvent.pageY,
                    });
                  }}
                  onRemove={() => onRemoveDish(dish.id)}
                />
              ))}
            </View>
          )}
        </View>
      ) : myStatus !== 'DINING' && !slotEnded ? (
        <Card tone="wash" padding={space.sm} style={styles.hintCard}>
          <Text style={[typography.caption, styles.hintText]}>
            确认回家吃饭即可点菜 · 现在只显示本餐已点的菜与进度
          </Text>
        </Card>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------- 菜品卡片

function MenuDishCard({
  dish,
  takenBy,
  inCart,
  onOpen,
  onEdit,
  onAdd,
  onRemove,
}: {
  dish: DishSummary;
  /** 本餐已被谁点过；null = 没人点过 */
  takenBy: string | null;
  inCart: boolean;
  onOpen: () => void;
  /** 已在待选时点卡片 = 改口味 */
  onEdit: () => void;
  onAdd: (event: GestureResponderEvent) => void;
  onRemove: () => void;
}) {
  const btnScale = useRef(new Animated.Value(1)).current;
  const popButton = () => {
    btnScale.stopAnimation();
    Animated.sequence([
      Animated.timing(btnScale, { toValue: 0.84, duration: 70, useNativeDriver: true }),
      Animated.spring(btnScale, { toValue: 1, tension: 240, friction: 10, useNativeDriver: true }),
    ]).start();
  };

  const taken = takenBy !== null;

  return (
    <Card padding={0} style={styles.dishCard} onPress={inCart ? onEdit : onOpen}>
      <DishThumb
        name={dish.name}
        uri={resolveDishImageUrl(
          { dishId: dish.id, dishCoverUrl: dish.thumbUrl ?? dish.coverUrl ?? null },
          [dish],
        )}
        size={132}
        radius={0}
        style={styles.dishCover}
      />
      <View style={styles.dishBody}>
        <Text style={styles.dishName} numberOfLines={1}>
          {dish.name}
        </Text>
        {taken ? (
          <View style={styles.orderedBadge}>
            <Text style={styles.orderedBadgeText} numberOfLines={1}>
              {takenBy}已选
            </Text>
          </View>
        ) : inCart ? (
          <View style={[styles.orderedBadge, styles.cartBadge]}>
            <Text style={[styles.orderedBadgeText, styles.cartBadgeText]} numberOfLines={1}>
              已在待选 · 改口味
            </Text>
          </View>
        ) : null}
        <View style={styles.dishMetaRow}>
          <Text style={styles.dishMeta}>
            {dish.prepTimeMinutes ? `${dish.prepTimeMinutes} 分钟` : '用时不定'}
          </Text>
          <TagBadge label={DISH_CATEGORY_LABELS[dish.category]} tone="muted" />
        </View>
        <View style={styles.dishFooter}>
          <Text style={styles.dishCuisine} numberOfLines={1}>
            {DISH_CATEGORY_LABELS[dish.category]}
          </Text>
          {taken ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${dish.name} 已被${takenBy}点过`}
              onPress={onAdd}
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
                style={styles.addButton}
              >
                <Text style={styles.addButtonText}>＋</Text>
              </Pressable>
            </Animated.View>
          )}
        </View>
      </View>
    </Card>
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
  const peakY = Math.min(0, dy * 0.3) - 52;

  const translateX = progress.interpolate({ inputRange: [0, 1], outputRange: [0, dx] });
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

const styles = StyleSheet.create({
  screenWrap: {
    flex: 1,
  },
  /** 「今天 / 明天」胶囊在标题行右侧，固定宽度避免标题被挤压跳动 */
  dateCapsule: {
    width: 124,
  },
  board: {
    gap: space.sm,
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
  // 餐次卡片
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
  muted: {
    color: colors.inkMuted,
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
  wishLines: {
    gap: 2,
  },
  wishLine: {
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 17,
    color: colors.amber,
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
  pendingHint: {
    color: colors.cinnabar,
    fontWeight: '600',
  },
  doneHint: {
    color: colors.moss,
  },
  // 菜单区
  menuBlock: {
    gap: space.sm,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  menuHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  menuTitle: {
    fontFamily: fonts.brand,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    color: colors.ink,
    letterSpacing: 0.5,
  },
  menuTools: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  menuToolLabel: {
    fontSize: 12,
    fontWeight: '700',
  },
  // 已选待提交紧凑条
  cartStrip: {
    gap: 6,
    borderRadius: radius.md,
    backgroundColor: colors.cinnabarWash,
    borderWidth: hairline,
    borderColor: colors.cinnabar,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
  },
  cartStripTitle: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '700',
    color: colors.cinnabar,
  },
  cartStripRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  cartStripBody: {
    flex: 1,
    gap: 3,
  },
  cartStripName: {
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '600',
    color: colors.ink,
  },
  cartTagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexWrap: 'wrap',
  },
  cartTagChip: {
    paddingHorizontal: 7,
    paddingVertical: 1,
    minHeight: 22,
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.cinnabar,
    backgroundColor: colors.bgCard,
  },
  cartTagChipText: {
    fontFamily: fonts.body,
    fontSize: 11,
    fontWeight: '600',
    color: colors.cinnabar,
  },
  cartTagHint: {
    fontFamily: fonts.body,
    fontSize: 11,
    color: colors.inkMuted,
  },
  cartTagNote: {
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: 11,
    color: colors.inkMuted,
  },
  cartStripRemove: {
    paddingHorizontal: space.xs,
    paddingVertical: 4,
  },
  cartStripRemoveText: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkMuted,
  },
  // 分类胶囊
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
  // 菜品网格（2 列图文卡）
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  dishCard: {
    width: '48%',
    overflow: 'hidden',
  },
  dishCover: {
    width: '100%',
    height: 108,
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
  cartBadge: {
    backgroundColor: colors.bgSunken,
    borderColor: colors.line,
  },
  cartBadgeText: {
    color: colors.inkSoft,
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
  dishCuisine: {
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: 11,
    color: colors.inkMuted,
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
  hintCard: {
    gap: space.xxs,
  },
  hintText: {
    color: colors.inkSoft,
  },
  // 浮层
  scrim: {
    flex: 1,
    backgroundColor: colors.scrim,
    justifyContent: 'flex-end',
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
  sheetTitle: {
    flexShrink: 1,
  },
  blockHint: {
    color: colors.inkMuted,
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
