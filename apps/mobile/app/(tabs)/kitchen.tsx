/**
 * P20 厨房今日看板（大厨视角唯一门面）。
 *
 * 布局原则（v1.4 重构）：一屏只炸一张单。
 *  - 主屏永远只渲染 1 张 `KitchenOrderCard`：默认是「离此刻最近」的未完结餐次，
 *    多个未完结餐次时在卡片上方给一排紧凑胶囊切着看，不再满屏堆叠；
 *  - 已完结 / 已取消的单不进厨房看板（去「我的订单」里查历史）；
 *  - 「＋ 大厨加菜」绑定当前聚焦的这张单，不再全局乱找 OPEN 单；
 *  - 「取消这单」收进卡片内部次级操作行（O15），不再露在卡片外面。
 */
import { Redirect, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  CheckCircle2,
  ChefHat,
  ChevronRight,
  Flame,
  MoreHorizontal,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react-native';
import {
  DISH_CATEGORY_LABELS,
  MEAL_TYPES,
  MEAL_TYPE_LABELS,
  QUICK_SERVE_TIMES_BY_MEAL,
  dishMatchesMealType,
  mealSlotKey,
  type DishSummary,
  type MealOrder,
  type MealType,
  type OrderItem,
  type OrderStatus,
  type OrderWish,
  type ShoppingListResponse,
} from '@eatzy/shared';

import {
  BottomSheet,
  Button,
  Card,
  DietaryAlertBar,
  DineOutCard,
  EmptyState,
  ItemStatusTag,
  MealAttendancePanel,
  MealPhotoSheet,
  MealPhotoStrip,
  MealSlotSettingsSheet,
  OrderStatusTag,
  OrderWishes,
  SegmentedCapsule,
  SegmentedSwipePager,
  ServeTimePlanBar,
  TabScaffold,
  TagBadge,
  type MealPhotoSheetTarget,
  type SegmentedSwipePagerHandle,
} from '../../src/components';
import {
  defaultMealSlot,
  mealSlotLabel,
  getOrderAnchorTimestamp,
  isMealSlotEnded,
  addDaysToCalendarDate,
} from '../../src/services/mock-data';
import { useTodayCalendarDate } from '../../src/hooks/useTodayCalendarDate';
import { confirmAction, confirmDestructive } from '../../src/services/confirm';
import { myExpectedServeTime } from '../../src/services/meal-plan';
import {
  mergeMealSlotSetting,
  selectMyAttendanceStatus,
  selectMyDishes,
  selectMyRole,
  selectSlotAttendance,
  selectUnfinishedOrderCount,
  useAppStore,
  type AuthResult,
} from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, touch, typography } from '../../src/theme/tokens';

interface DecisionDraft {
  orderId: string;
  itemId: string;
  dishName: string;
  mode: 'REJECT' | 'ADJUST';
  reason: string;
  quantity: number;
  remark: string;
}

type DecideHandler = (item: OrderItem, mode: 'REJECT' | 'ADJUST') => void;

/** 活跃 = 还需要大厨动手的餐次；COMPLETED / CANCELLED 不再堆在看板上 */
const ACTIVE_STATUSES: OrderStatus[] = ['OPEN', 'LOCKED', 'APPROVED'];

function isActiveOrder(order: MealOrder): boolean {
  return ACTIVE_STATUSES.includes(order.status);
}

/**
 * 看板上的单：活跃单 + **今天刚收尾**的单。
 *
 * v2.0.2 需求 5：大厨点了「通知家人开饭啦 / 这一餐收尾」之后，卡片不能立刻消失——
 * 那个人刚做完饭，回头还想看一眼这餐做了什么、谁点的菜。
 * 所以今天（`today`）的 COMPLETED 单继续留在看板，跨过次日 0 点 `today` 滚动后自然清除。
 */
function isBoardOrder(order: MealOrder, today: string): boolean {
  return isActiveOrder(order) || (order.status === 'COMPLETED' && order.mealDate === today);
}

export default function KitchenScreen() {
  const router = useRouter();
  const myRole = useAppStore(selectMyRole);
  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const ordersByFamily = useAppStore((state) => state.ordersByFamily);
  const shoppingListByOrder = useAppStore((state) => state.shoppingListByOrder);
  const myDishes = useAppStore(selectMyDishes);
  const setMealSlot = useAppStore((state) => state.setMealSlot);
  const addToCart = useAppStore((state) => state.addToCart);
  const clearCart = useAppStore((state) => state.clearCart);
  const submitOrder = useAppStore((state) => state.submitOrder);
  const decideItem = useAppStore((state) => state.decideItem);
  const showToast = useAppStore((state) => state.showToast);

  const [draft, setDraft] = useState<DecisionDraft | null>(null);
  const [addDishOpen, setAddDishOpen] = useState(false);
  /** 选菜浮层里的快捷搜索（v1.8：菜库大了之后逐条扫很痛苦） */
  const [addDishQuery, setAddDishQuery] = useState('');
  /**
   * v2.2 需求 2：选菜浮层默认只看「当前餐次适用的菜」。
   * 早餐只能加早餐菜，午/晚餐只能加正餐菜——大厨手一滑把红烧排骨加进早餐单里，
   * 整张早餐菜单就废了。临时想跨界加菜时切到「全部菜库」。
   */
  const [addDishScope, setAddDishScope] = useState<'SLOT' | 'ALL'>('SLOT');
  /** 「更多 ⋯」：把餐次记录 / 厨师交接这类次级管理入口收进浮层，首屏让给今日餐次 */
  const [moreOpen, setMoreOpen] = useState(false);
  /** v2.4 餐次计划浮层（外出 / 今日有客 / 全天外出） */
  const [slotPlanOpen, setSlotPlanOpen] = useState(false);
  const [revokingDineOut, setRevokingDineOut] = useState(false);
  const [addBusy, setAddBusy] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<MealOrder | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelBusy, setCancelBusy] = useState(false);
  const [wishPromptNames, setWishPromptNames] = useState<string[]>([]);
  /**
   * v2.4 Wave B 餐桌实拍浮层（UPLOAD / VIEW）。
   * 全页唯一的「照片」浮层，打开时会把选菜 / 餐次计划 / 更多这些浮层一起关掉，
   * 保证「同一时刻只有一个 BottomSheet」。
   */
  const [photoTarget, setPhotoTarget] = useState<MealPhotoSheetTarget | null>(null);

  // 需求 5：实时「今天」——跨过 0 点会自动翻日，昨天保留的卡片才会真的消失
  const today = useTodayCalendarDate();
  const tomorrow = addDaysToCalendarDate(today, 1);

  const sortedOrders = useMemo(() => {
    if (!activeFamilyId) {
      return [];
    }
    return [...(ordersByFamily[activeFamilyId] ?? [])].sort((a, b) =>
      a.mealDate === b.mealDate
        ? a.updatedAt < b.updatedAt
          ? 1
          : -1
        : a.mealDate < b.mealDate
          ? 1
          : -1,
    );
  }, [activeFamilyId, ordersByFamily]);

  /** 厨房只看未完结餐次：已完成 / 已取消不再占屏 */
  const activeOrders = useMemo(() => sortedOrders.filter(isActiveOrder), [sortedOrders]);

  /** 看板实际渲染的集合：活跃单 + 今天已收尾的（保留到次日 0 点） */
  const boardOrders = useMemo(
    () => sortedOrders.filter((order) => isBoardOrder(order, today)),
    [sortedOrders, today],
  );

  const unfinishedCount = useAppStore(selectUnfinishedOrderCount);
  /** v2.4 餐次计划表：按餐次判断「外出」「+N 位客人」 */
  const mealSlotSettingsByFamily = useAppStore((state) => state.mealSlotSettingsByFamily);
  /** P1-2 兜底层：O22 还没拉到时用出勤 slot 上同名下发字段顶上 */
  const attendanceByFamily = useAppStore((state) => state.attendanceByFamily);
  const updateMealSlotSetting = useAppStore((state) => state.updateMealSlotSetting);
  /** v2.4 Wave B：餐桌实拍（真机按天拉，Mock 直接读本地） */
  const loadMealPhotos = useAppStore((state) => state.loadMealPhotos);

  /**
   * 离当前时间点最近的一餐：首次进入厨房时自动落在对应日期与餐次。
   * 没有待处理的单、但今天刚收尾了某一餐时，回退到这批（`boardOrders`）——
   * 从做菜页点「🎉 通知家人开饭啦」回到看板时，刚做完的那张卡还在原位。
   */
  const nearestOrder = useMemo(() => {
    const now = Date.now();
    const closest = (list: MealOrder[]): MealOrder | null =>
      [...list].sort(
        (a, b) =>
          Math.abs(getOrderAnchorTimestamp(a) - now) - Math.abs(getOrderAnchorTimestamp(b) - now),
      )[0] ?? null;
    return (
      closest(activeOrders) ??
      closest(boardOrders.filter((order) => order.status === 'COMPLETED'))
    );
  }, [activeOrders, boardOrders]);

  const initialSlot = useMemo(() => defaultMealSlot(), []);
  const [selectedDate, setSelectedDate] = useState<string>(
    () => nearestOrder?.mealDate ?? initialSlot.mealDate,
  );
  const [selectedMeal, setSelectedMeal] = useState<MealType>(
    () => nearestOrder?.mealType ?? initialSlot.mealType,
  );
  const hasAutoAlignedRef = useMemo(() => ({ done: false }), []);

  // 远端订单首次拉回后，若当前还没手动切过且存在活跃订单，自动对焦到离此刻最近的那一餐
  useEffect(() => {
    if (!hasAutoAlignedRef.done && nearestOrder) {
      hasAutoAlignedRef.done = true;
      setSelectedDate(nearestOrder.mealDate);
      setSelectedMeal(nearestOrder.mealType);
    }
  }, [hasAutoAlignedRef, nearestOrder]);

  /** 可选日期：始终含今天 + 所有还在看板上的订单日期 */
  const availableDates = useMemo(() => {
    const set = new Set<string>([today]);
    for (const order of boardOrders) {
      set.add(order.mealDate);
    }
    return Array.from(set).sort();
  }, [boardOrders, today]);

  useEffect(() => {
    if (!availableDates.includes(selectedDate)) {
      setSelectedDate(availableDates[0] ?? today);
    }
  }, [availableDates, selectedDate, today]);

  // v1.8：出勤表跟着当前看的这一天拉，卡片顶部的「回家吃饭 N 人」才不会是空的
  const loadMealAttendance = useAppStore((state) => state.loadMealAttendance);
  useEffect(() => {
    void loadMealAttendance(selectedDate);
  }, [loadMealAttendance, selectedDate]);

  /**
   * 当前选中日期下，按早/中/晚映射看板订单。
   * 同一槽位优先放待处理的单，再补今天已收尾的（保留到次日 0 点）。
   */
  const orderByMeal = useMemo(() => {
    const map = new Map<MealType, MealOrder>();
    for (const order of boardOrders) {
      if (order.mealDate !== selectedDate) {
        continue;
      }
      const current = map.get(order.mealType);
      if (!current || (!isActiveOrder(current) && isActiveOrder(order))) {
        map.set(order.mealType, order);
      }
    }
    return map;
  }, [boardOrders, selectedDate]);

  const focusedOrder = orderByMeal.get(selectedMeal) ?? null;

  /**
   * v2.4：某餐次的计划（外出/访客）。
   * P1-2：O22 还没拉到（真机冷启动 / 换设备）时，必须用 O18 slot 上的同名字段兜底，
   * 否则厨房会把「今天已外出」当成「在家没安排」，给出一张等着开火的空卡。
   */
  const settingFor = (mealDate: string, mealType: MealType) =>
    mergeMealSlotSetting(
      activeFamilyId,
      mealSlotSettingsByFamily,
      attendanceByFamily,
      mealDate,
      mealType,
    );

  const selectedSetting = settingFor(selectedDate, selectedMeal);
  const selectedDineOut = selectedSetting?.dineOut === true;
  const selectedGuestCount = selectedSetting?.guestCount ?? 0;

  // v2.4 Wave B：切日期顺手拉这一天的餐桌实拍（真机才有网络请求，Mock 是纯本地）
  useEffect(() => {
    void loadMealPhotos({ mealDate: selectedDate });
  }, [loadMealPhotos, selectedDate]);

  /**
   * v1.7：当前选中的这一餐是否已结束（已过当天截单时刻，或这一餐已经收尾）。
   * 结束后既不能新建订单也不能加菜，所以「＋ 加菜」与空餐次卡片都要先看它。
   */
  const slotState = isMealSlotEnded(selectedDate, selectedMeal, sortedOrders);
  const slotEnded = slotState.ended;

  /**
   * 大厨能不能给「当前选中的这一餐」添菜：
   *  - 餐次没结束；
   *  - 且这一餐要么还没有订单（大厨主动安排这顿饭 → 新建 OPEN 单），
   *    要么订单还在拼单中（OPEN → 追加）。
   * 后端 O2 createOrAppend 与 Mock submitOrder 都天然支持这两条路径，
   * 所以 v1.7 起不再要求「必须先有一张 OPEN 单」才能加菜。
   */
  const canChefAddToSlot =
    !slotEnded && (focusedOrder === null || focusedOrder.status === 'OPEN');

  /** 选菜浮层里的搜索结果：先按餐次限菜池，再按菜名 / 分类名模糊匹配 */
  const filteredMyDishes = useMemo(() => {
    const pool =
      addDishScope === 'ALL'
        ? myDishes
        : myDishes.filter((dish) => dishMatchesMealType(dish.mealTypes, selectedMeal));
    const keyword = addDishQuery.trim().toLowerCase();
    if (keyword.length === 0) {
      return pool;
    }
    return pool.filter(
      (dish) =>
        dish.name.toLowerCase().includes(keyword) ||
        DISH_CATEGORY_LABELS[dish.category].toLowerCase().includes(keyword),
    );
  }, [addDishQuery, addDishScope, myDishes, selectedMeal]);

  const mealOptions = useMemo(
    () =>
      MEAL_TYPES.map((mealType) => ({
        key: mealType,
        label: MEAL_TYPE_LABELS[mealType],
        dot: orderByMeal.has(mealType),
      })),
    [orderByMeal],
  );

  /**
   * v1.9 吸顶：胶囊被提到 `TabScaffold.stickyHeader`，
   * 滑动进度通过 externalProgress 写回胶囊，点击胶囊则走 pagerRef.scrollToKey，
   * 保证「点胶囊」与「滑卡片」两条路径共用同一套顺滑动画。
   */
  const mealPagerRef = useRef<SegmentedSwipePagerHandle<MealType> | null>(null);
  const mealScrollProgress = useRef(
    new Animated.Value(Math.max(0, MEAL_TYPES.indexOf(selectedMeal))),
  ).current;

  // 深链守卫：食客直接打开 /(tabs)/kitchen 时回「三餐」看板
  if (myRole === 'DINER') {
    return <Redirect href="/(tabs)/orders" />;
  }

  const openDraft: DecideHandler = (item, mode) => {
    // 驳回/微调都要落到具体订单上，从当前列表里反查所属订单
    const owner = sortedOrders.find((order) => order.items.some((row) => row.id === item.id));
    if (!owner) {
      showToast('这道菜所在的单子找不到了，刷新看看', 'warn');
      return;
    }
    setDraft({
      orderId: owner.id,
      itemId: item.id,
      dishName: item.dishName,
      mode,
      reason: '',
      quantity: item.quantity,
      remark: item.remark ?? '',
    });
  };

  const submitDraft = async () => {
    if (!draft) {
      return;
    }
    const result =
      draft.mode === 'REJECT'
        ? await decideItem(draft.orderId, draft.itemId, {
            action: 'REJECT',
            reason: draft.reason,
          })
        : await decideItem(draft.orderId, draft.itemId, {
            action: 'ADJUST',
            newQuantity: draft.quantity,
            newRemark: draft.remark.trim().length > 0 ? draft.remark : null,
            reason: draft.reason.trim().length > 0 ? draft.reason : undefined,
          });
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    setDraft(null);
  };

  const handleOrderCompleted = (completedOrder: MealOrder) => {
    const existingNames = new Set(myDishes.map((dish) => dish.name.trim().toLowerCase()));
    const uncollected = (completedOrder.wishRequests ?? [])
      .filter((wish) => wish.status === 'ACCEPTED')
      .map((wish) => wish.dishName.trim())
      .filter((name, idx, arr) => name.length > 0 && arr.indexOf(name) === idx)
      .filter((name) => !existingNames.has(name.toLowerCase()));
    if (uncollected.length > 0) {
      setWishPromptNames(uncollected);
    }
  };

  /**
   * 打开餐桌实拍浮层：先把同页其他浮层关掉。
   * 反过来，`setSlotPlanOpen(true)` / `openAddDishFor` / `setMoreOpen(true)` 也会把它关掉，
   * 双向互斥才不会出现两个 Modal 叠在一起。
   */
  const openPhotoSheet = (target: MealPhotoSheetTarget) => {
    setSlotPlanOpen(false);
    setMoreOpen(false);
    setAddDishOpen(false);
    setPhotoTarget(target);
  };

  const renderOrder = (order: MealOrder) => (
    <KitchenOrderCard
      key={order.id}
      order={order}
      shoppingList={shoppingListByOrder[order.id] ?? null}
      onDecide={openDraft}
      onOpenShopping={() => router.push({ pathname: '/kitchen/shopping/[orderId]', params: { orderId: order.id } })}
      onOpenCook={() => router.push({ pathname: '/kitchen/cook/[orderId]', params: { orderId: order.id } })}
      onOpenOrder={() => router.push({ pathname: '/order/[orderId]', params: { orderId: order.id } })}
      onCancelOrder={() => confirmCancelOrder(order)}
      onOrderCompleted={() => handleOrderCompleted(order)}
      onRequestAddDish={() => openAddDishFor(order.mealDate, order.mealType)}
      onOpenPhotoSheet={openPhotoSheet}
      canRequestAddDish={
        order.status === 'OPEN' &&
        !isMealSlotEnded(order.mealDate, order.mealType, sortedOrders).ended
      }
    />
  );

  /** 打开选菜浮层并把「要加到哪一餐」先钉死，避免滑动中加到错餐次 */
  const openAddDishFor = (mealDate: string, mealType: MealType) => {
    setSelectedDate(mealDate);
    setSelectedMeal(mealType);
    hasAutoAlignedRef.done = true;
    setAddDishQuery('');
    // 每次重开都回到「只看本餐」：上次切过的「全部菜库」不该静默粘到下一餐
    setAddDishScope('SLOT');
    setPhotoTarget(null);
    setAddDishOpen(true);
  };

  /**
   * 大厨加菜（v1.7 重构）：直接针对「当前选中的日期 + 餐次」走 O2 createOrAppend。
   * 空餐次会自动新建一张 OPEN 单，已有 OPEN 单则往里追加，两条路径一次提交都能成功。
   *
   * v1.7 review P1-3：提交读的是购物车草稿，所以先整份快照、提交后原样还回去——
   * 大厨加菜不该顺手清空用户正在填的点单草稿（人数 / 开饭时间 / 口味 / 心愿菜）。
   */
  const handleAddDish = async (dish: DishSummary) => {
    if (slotEnded) {
      showToast('该餐次已结束，切到下一餐再安排吧', 'warn');
      return;
    }
    if (focusedOrder && focusedOrder.status !== 'OPEN') {
      showToast('这一餐已锁单或开火，先处理当前进度', 'warn');
      return;
    }
    // 一菜一餐只能选一次：本单已有（非驳回）这道菜就直接拦住
    if (
      focusedOrder &&
      focusedOrder.items.some((item) => item.dishId === dish.id && item.status !== 'REJECTED')
    ) {
      showToast(`「${dish.name}」本餐已经点过了，换一道吧`, 'warn');
      return;
    }
    if (addBusy) {
      return;
    }
    setAddBusy(true);
    const store = useAppStore.getState();
    const draftSnapshot = {
      cart: store.cart,
      cartNote: store.cartNote,
      cartDinersCount: store.cartDinersCount,
      cartExpectedServeTime: store.cartExpectedServeTime,
      cartTasteTags: store.cartTasteTags,
      cartWishes: store.cartWishes,
      cartMealDate: store.cartMealDate,
      cartMealType: store.cartMealType,
    };
    let result: AuthResult | null = null;
    try {
      // 提交动作读的是购物车餐次，先把购物车对到当前选中的这一餐
      clearCart();
      setMealSlot(selectedDate, selectedMeal);
      addToCart(dish);
      // silent：成功 toast 由这里自己弹，带菜名才说得清，store 不再重复弹
      result = await submitOrder({ silent: true });
    } finally {
      // 无论成败都把草稿整份放回去：失败时更不能把别人的购物车留在半路
      useAppStore.setState(draftSnapshot);
      setAddBusy(false);
    }
    if (!result || !result.ok) {
      showToast(result?.message ?? '加菜没成功，稍后再试', 'warn');
      return;
    }
    setAddDishOpen(false);
    showToast(`「${dish.name}」已经加进${mealSlotLabel(selectedDate, selectedMeal)}了`, 'success');
  };

  const confirmCancelOrder = (order: MealOrder) => {
    // 二次确认 + 可选取消原因：先收原因再弹确认，避免「点了取消就不可逆」
    setCancelTarget(order);
    setCancelReason('');
  };

  const submitCancel = async () => {
    if (!cancelTarget || cancelBusy) {
      return;
    }
    setCancelBusy(true);
    const result = await useAppStore
      .getState()
      .cancelOrder(cancelTarget.id, cancelReason.trim() || undefined);
    setCancelBusy(false);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    setCancelTarget(null);
    setCancelReason('');
  };

  /**
   * v2.4 撤销外出：只有大厨在厨房页能撤回。
   * 必须二次确认并说清「原订单不会自动恢复」——这是用户最容易误解的一点。
   */
  const revokeDineOut = async (mealDate: string, mealType: MealType) => {
    if (revokingDineOut) {
      return;
    }
    const confirmed = await confirmDestructive({
      title: '撤销本餐外出？',
      message: '撤销后本餐恢复可点菜，家人可以重新点单；被取消的原订单不会自动恢复。',
      confirmLabel: '撤销外出',
      cancelLabel: '保持外出',
    });
    if (!confirmed) {
      return;
    }
    setRevokingDineOut(true);
    const result = await updateMealSlotSetting({
      mealDate,
      mealType,
      dineOut: false,
      venueName: null,
      dineOutNote: null,
    });
    setRevokingDineOut(false);
    showToast(
      result.ok ? '本餐已恢复可点菜，原订单不会自动恢复' : result.message,
      result.ok ? 'success' : 'warn',
    );
  };

  return (
    <TabScaffold
      title="厨房看板"
      subtitle={activeOrders.length > 0 ? `${activeOrders.length} 餐待处理` : undefined}
      // 切日期 / 切餐次后视角归顶，避免短页面底部被上一页的纵向偏移拖出空白（v1.9.1）
      scrollResetKey={`${selectedDate}#${selectedMeal}`}
      headerRight={
        <View style={styles.headerActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${mealSlotLabel(selectedDate, selectedMeal)}的餐次计划`}
            onPress={() => {
              setPhotoTarget(null);
              setSlotPlanOpen(true);
            }}
            style={({ pressed }) => [
              styles.headerPlanBtn,
              selectedDineOut || selectedGuestCount > 0 ? styles.headerPlanBtnActive : null,
              pressed ? styles.headerActionPressed : null,
            ]}
          >
            <SlidersHorizontal
              size={14}
              strokeWidth={1.85}
              color={selectedDineOut || selectedGuestCount > 0 ? colors.cinnabar : colors.inkSoft}
            />
            <Text
              style={[
                styles.headerPlanText,
                selectedDineOut || selectedGuestCount > 0 ? styles.headerPlanTextActive : null,
              ]}
              numberOfLines={1}
            >
              {selectedGuestCount > 0 && !selectedDineOut
                ? `计划 +${selectedGuestCount}客`
                : '餐次计划'}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="更多厨房操作"
            onPress={() => {
              setPhotoTarget(null);
              setMoreOpen(true);
            }}
            style={({ pressed }) => [
              styles.headerMoreBtn,
              pressed ? styles.headerActionPressed : null,
            ]}
          >
            <MoreHorizontal size={19} strokeWidth={1.9} color={colors.inkSoft} />
          </Pressable>
        </View>
      }
      stickyHeader={
        <View style={styles.stickyStack}>
          {/* 日期切换大胶囊（存在跨天未完结订单时展示） */}
          {availableDates.length >= 2 ? (
            <SegmentedCapsule
              options={availableDates.map((date) => ({
                key: date,
                label:
                  date === today ? '今天' : date === tomorrow ? '明天' : date.slice(5).replace('-', '/'),
                // 有收尾保留的单也算「这一天有东西看」，否则胶囊上看不出它的存在
                dot: boardOrders.some((order) => order.mealDate === date),
              }))}
              value={selectedDate}
              onChange={(nextDate) => {
                hasAutoAlignedRef.done = true;
                setSelectedDate(nextDate);
              }}
              tone="card"
              size="sm"
            />
          ) : null}

          {/* 早 / 中 / 晚胶囊：吸顶，往下滑到顶就钉住 */}
          <SegmentedCapsule
            options={mealOptions}
            value={selectedMeal}
            onChange={(nextMeal) => {
              hasAutoAlignedRef.done = true;
              const pager = mealPagerRef.current;
              if (pager) {
                pager.scrollToKey(nextMeal);
              } else {
                setSelectedMeal(nextMeal);
              }
            }}
            scrollProgress={mealScrollProgress}
            tone="ink"
            size="md"
          />
        </View>
      }
    >
      {/* 大胶囊包裹早/中/晚 + 左右滑动切换餐次卡片（滑块跟手滑动） */}
      <SegmentedSwipePager
        options={mealOptions}
        value={selectedMeal}
        hideCapsule
        externalProgress={mealScrollProgress}
        pagerRef={mealPagerRef}
        onChange={(nextMeal) => {
          hasAutoAlignedRef.done = true;
          setSelectedMeal(nextMeal);
        }}
        tone="ink"
        size="md"
        renderPage={(option) => {
          /**
           * v2.4：本餐外出时整块换成「🍜 本餐外出聚餐」卡片。
           * 饭都不在家吃，还渲染「点菜 / 开火」空态就是纯误导。
           */
          const optionSetting = settingFor(selectedDate, option.key);
          if (optionSetting?.dineOut) {
            /**
             * P2-10：餐次结束后「撤销外出」是必然失败的硬门禁（服务端 E4019）。
             * 已结束就不给这颗胶囊，别让大厨点了才收到一句「这一餐已经结束了」，
             * 但「补记一句」仍然保留——餐次结束后补笔记本身是合法动作。
             */
            const optionEnded = isMealSlotEnded(selectedDate, option.key, sortedOrders).ended;
            return (
              <DineOutCard
                mealDate={selectedDate}
                mealType={option.key}
                venueName={optionSetting.venueName}
                dineOutNote={optionSetting.dineOutNote}
                onRevoke={
                  optionEnded
                    ? undefined
                    : () => {
                        // 显式传参：不要依赖 selectedMeal 的异步更新，否则可能撤错餐次
                        void revokeDineOut(selectedDate, option.key);
                      }
                }
                revokeBusy={revokingDineOut}
              >
                {/* 外出这一餐也能打卡：照片按餐次归档、不关联菜品 */}
                <MealPhotoStrip
                  mealDate={selectedDate}
                  mealType={option.key}
                  canUpload
                  withTopDivider
                  onOpenPhoto={(photoId) =>
                    openPhotoSheet({
                      mode: 'VIEW',
                      mealDate: selectedDate,
                      mealType: option.key,
                      photoId,
                    })
                  }
                  onRequestUpload={() =>
                    openPhotoSheet({
                      mode: 'UPLOAD',
                      mealDate: selectedDate,
                      mealType: option.key,
                    })
                  }
                />
              </DineOutCard>
            );
          }
          const mealOrder = orderByMeal.get(option.key) ?? null;
          if (mealOrder) {
            return renderOrder(mealOrder);
          }
          // 空餐次：先看这一餐是不是已经结束（过截单时刻 / 已收尾）
          const optionSlot = isMealSlotEnded(selectedDate, option.key, sortedOrders);
          return (
            <EmptyMealSlotCard
              mealLabel={mealSlotLabel(selectedDate, option.key)}
              ended={optionSlot.ended}
              // T-046 P2-7：按当前餐次过滤判断有没有菜，避免早餐没菜却引导去「从菜库选菜」看到空列表
              hasDishes={myDishes.some((dish) => dishMatchesMealType(dish.mealTypes, option.key))}
              onPickFromLibrary={() => openAddDishFor(selectedDate, option.key)}
              onGoCreateDish={() =>
                router.push({
                  pathname: '/dish/edit',
                  // v2.2：空餐次去新建时把这一餐带过去，适用餐次自动预选
                  params: { prefillMealType: option.key },
                })
              }
            />
          );
        }}
      />

      {/* 大厨加菜：只列自己的菜（加菜必须通过归属校验），绑定当前选中的这一餐 */}
      <BottomSheet
        visible={addDishOpen}
        onClose={() => setAddDishOpen(false)}
        title="从菜库选菜"
        subtitle={`加进${mealSlotLabel(selectedDate, selectedMeal)}${
          focusedOrder ? '这一单' : '（这一餐还没人点，会自动新建）'
        }`}
      >
        {/* 顶部：新建菜品入口 + 快捷搜索 */}
        <Button
          label="＋ 新建一道菜品"
          variant="secondary"
          size="md"
          fullWidth
          onPress={() => {
            setAddDishOpen(false);
            // v2.2：把当前餐次带进新建页，适用餐次直接预选好（早餐拦住误录成正餐）
            router.push({
              pathname: '/dish/edit',
              params: { prefillMealType: selectedMeal },
            });
          }}
        />
        <TextInput
          value={addDishQuery}
          onChangeText={setAddDishQuery}
          placeholder="搜菜名或分类，比如「排骨」「汤」"
          placeholderTextColor={colors.inkMuted}
          maxLength={20}
          style={styles.searchInput}
        />

        {/* 餐次菜池切换：默认只看本餐，临时跨界加菜才切到全部菜库 */}
        <View style={styles.scopeRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: addDishScope === 'SLOT' }}
            onPress={() => setAddDishScope('SLOT')}
            style={styles.scopeChipTouch}
          >
            <View style={[styles.scopeChip, addDishScope === 'SLOT' ? styles.scopeChipActive : null]}>
              <Text
                style={[
                  styles.scopeChipText,
                  addDishScope === 'SLOT' ? styles.scopeChipTextActive : null,
                ]}
              >
                只看{MEAL_TYPE_LABELS[selectedMeal]}
              </Text>
            </View>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: addDishScope === 'ALL' }}
            onPress={() => setAddDishScope('ALL')}
            style={styles.scopeChipTouch}
          >
            <View style={[styles.scopeChip, addDishScope === 'ALL' ? styles.scopeChipActive : null]}>
              <Text
                style={[
                  styles.scopeChipText,
                  addDishScope === 'ALL' ? styles.scopeChipTextActive : null,
                ]}
              >
                全部菜库
              </Text>
            </View>
          </Pressable>
        </View>

        {myDishes.length === 0 ? (
          <EmptyState
            illustration="empty-menu"
            title="你的菜库还是空的"
            description="先录两道拿手菜，之后才能直接往订单里加。"
            actionLabel="去录菜"
            onAction={() => {
              setAddDishOpen(false);
              router.push('/dish/edit');
            }}
            illustrationWidth={140}
          />
        ) : filteredMyDishes.length === 0 ? (
          <Text style={[typography.caption, styles.sheetHint]}>
            {addDishQuery.trim().length > 0
              ? `没搜到「${addDishQuery}」，换个词或切到「全部菜库」。`
              : `菜库里还没有适用于${MEAL_TYPE_LABELS[selectedMeal]}的菜，点上面「＋ 新建一道菜品」录一道。`}
          </Text>
        ) : (
          filteredMyDishes.map((dish) => (
            <AddDishRow
              key={dish.id}
              dish={dish}
              disabled={!canChefAddToSlot || addBusy}
              added={
                focusedOrder != null &&
                focusedOrder.items.some(
                  (item) => item.dishId === dish.id && item.status !== 'REJECTED',
                )
              }
              onAdd={() => {
                void handleAddDish(dish);
              }}
            />
          ))
        )}
      </BottomSheet>

      {/* v2.4 餐次计划：外出 / 今日有客 / 今日全天外出 */}
      <MealSlotSettingsSheet
        visible={slotPlanOpen}
        onClose={() => setSlotPlanOpen(false)}
        mealDate={selectedDate}
        mealType={selectedMeal}
        slotEnded={slotEnded}
        orderStatus={
          sortedOrders.find(
            (order) =>
              order.mealDate === selectedDate &&
              order.mealType === selectedMeal &&
              order.status !== 'CANCELLED',
          )?.status ?? null
        }
        todayOrderStatus={Object.fromEntries(
          MEAL_TYPES.map((mealType) => [
            mealType,
            sortedOrders.find(
              (order) =>
                order.mealDate === selectedDate &&
                order.mealType === mealType &&
                order.status !== 'CANCELLED',
            )?.status ?? null,
          ]),
        )}
      />

      {/*
        v2.4 Wave B 餐桌实拍浮层（UPLOAD / VIEW）——**页面唯一实例**。
        以前这里漏了挂载：厨房看板上的「📷 拍一张」和缩略图都能点，但点了什么也不发生。
        缩略图 / 拍一张都走 `photoTarget`，与餐次计划、选菜、更多三者双向互斥（见 `openPhotoSheet`）。
      */}
      <MealPhotoSheet
        visible={photoTarget !== null}
        mode={photoTarget?.mode ?? 'UPLOAD'}
        onClose={() => setPhotoTarget(null)}
        onUploaded={() => setPhotoTarget(null)}
        mealDate={photoTarget?.mealDate ?? selectedDate}
        mealType={photoTarget?.mealType ?? selectedMeal}
        dishes={photoTarget?.dishes}
        initialPhotoId={photoTarget?.photoId ?? null}
      />

      {/* 更多 ⋯：厨师交接这类次级管理入口收进浮层（餐次记录已是底部 Tab） */}
      <BottomSheet
        visible={moreOpen}
        onClose={() => setMoreOpen(false)}
        title="更多"
        subtitle="把锅铲交给家人"
        scrollable={false}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="厨师交接"
          onPress={() => {
            setMoreOpen(false);
            router.push('/family/members');
          }}
          style={styles.moreRow}
        >
          <View style={styles.moreRowText}>
            <View style={styles.moreRowTitleWrap}>
              <RefreshCw size={15} strokeWidth={1.85} color={colors.ink} />
              <Text style={styles.moreRowTitle}>厨师交接</Text>
            </View>
            <Text style={[typography.caption, styles.moreRowSub]}>
              {unfinishedCount > 0
                ? `还有 ${unfinishedCount} 个未完结餐次，处理完后可交接`
                : '邀请家人接班掌勺，需双方同意'}
            </Text>
          </View>
          <ChevronRight size={16} strokeWidth={1.8} color={colors.inkMuted} />
        </Pressable>
      </BottomSheet>

      {/* 取消未完结订单（O15）：二次确认 + 可选原因，方便交接前清场 */}
      <BottomSheet
        visible={cancelTarget !== null}
        onClose={() => setCancelTarget(null)}
        title="取消这一单？"
        subtitle={
          cancelTarget
            ? `${mealSlotLabel(cancelTarget.mealDate, cancelTarget.mealType)} · ${
                cancelTarget.items.length > 0
                  ? `${cancelTarget.items.length} 道菜`
                  : `${(cancelTarget.wishRequests ?? []).length} 道心愿菜`
              }`
            : undefined
        }
        footer={
          <>
            <Button
              label="确认取消这单"
              variant="danger"
              size="lg"
              fullWidth
              loading={cancelBusy}
              onPress={() => {
                void submitCancel();
              }}
            />
            <Button label="先不取消" variant="ghost" size="md" fullWidth onPress={() => setCancelTarget(null)} />
          </>
        }
      >
        <Text style={[typography.caption, styles.sheetHint]}>
          取消后这一单会标为「已取消」，同一餐次可以重新点。交接大厨前建议先把未完结的单清掉。
        </Text>
        <TextInput
          value={cancelReason}
          onChangeText={setCancelReason}
          placeholder="取消原因（可留空，会告诉家人）"
          placeholderTextColor={colors.inkMuted}
          maxLength={200}
          style={styles.textArea}
          multiline
        />
      </BottomSheet>

      {/* v1.9.2：手写 Modal + scrim + 卡片壳已统一到 <BottomSheet />，
          让驳回 / 微调弹层也拿到 KeyboardAvoidingView + 顶部安全区保护 */}
      <BottomSheet
        visible={draft !== null}
        onClose={() => setDraft(null)}
        title={draft ? `${draft.mode === 'REJECT' ? '驳回' : '微调'}「${draft.dishName}」` : ''}
        footer={
          <>
            <Button
              label="确认"
              size="lg"
              fullWidth
              onPress={() => {
                void submitDraft();
              }}
            />
            <Button label="先不处理" variant="ghost" size="sm" onPress={() => setDraft(null)} />
          </>
        }
      >
        {draft?.mode === 'REJECT' ? (
          <>
            <Text style={[typography.caption, styles.sheetHint]}>
              驳回要写一句理由，家人才知道换成什么。比如「今天排骨没了，换可乐鸡翅？」
            </Text>
            <TextInput
              value={draft.reason}
              onChangeText={(text) => setDraft({ ...draft, reason: text })}
              placeholder="写个理由"
              placeholderTextColor={colors.inkMuted}
              maxLength={200}
              style={styles.textArea}
              multiline
            />
          </>
        ) : draft ? (
          <>
            <View style={styles.stepperRow}>
              <Text style={[typography.body, styles.stepperLabel]}>份数</Text>
              <View style={styles.stepper}>
                <Pressable
                  accessibilityLabel="减少份数"
                  onPress={() => setDraft({ ...draft, quantity: Math.max(1, draft.quantity - 1) })}
                  style={styles.stepButton}
                  hitSlop={6}
                >
                  <Text style={styles.stepText}>−</Text>
                </Pressable>
                <Text style={styles.stepValue}>{draft.quantity}</Text>
                <Pressable
                  accessibilityLabel="增加份数"
                  onPress={() => setDraft({ ...draft, quantity: Math.min(20, draft.quantity + 1) })}
                  style={styles.stepButton}
                  hitSlop={6}
                >
                  <Text style={styles.stepText}>＋</Text>
                </Pressable>
              </View>
            </View>
            <TextInput
              value={draft.remark}
              onChangeText={(text) => setDraft({ ...draft, remark: text })}
              placeholder="改备注（可留空）"
              placeholderTextColor={colors.inkMuted}
              maxLength={200}
              style={styles.textArea}
            />
            <TextInput
              value={draft.reason}
              onChangeText={(text) => setDraft({ ...draft, reason: text })}
              placeholder="微调原因（可留空，会留痕给家人看）"
              placeholderTextColor={colors.inkMuted}
              maxLength={200}
              style={styles.textArea}
            />
          </>
        ) : null}
      </BottomSheet>

      {/* v1.5 需求 #13：收尾包含已答应心愿菜时，邀请大厨一键收入自己的菜库 */}
      <BottomSheet
        visible={wishPromptNames.length > 0}
        onClose={() => setWishPromptNames([])}
        title="把刚做完的心愿菜收入菜库？"
        subtitle="收进你的菜库后，家人以后就能直接点到它"
        footer={
          <Button
            label="先不加"
            variant="ghost"
            size="md"
            fullWidth
            onPress={() => setWishPromptNames([])}
          />
        }
      >
        {wishPromptNames.map((dishName) => (
          <View key={dishName} style={styles.addRow}>
            <View style={styles.wishPromptRow}>
              <Sparkles size={15} strokeWidth={1.85} color={colors.amber} />
              <Text style={[styles.addRowName, styles.addRowText]} numberOfLines={1}>
                {dishName}
              </Text>
            </View>
            <Button
              label="收入菜库"
              leftIcon={<Plus size={14} strokeWidth={2} color={colors.onCinnabar} />}
              size="sm"
              onPress={() => {
                setWishPromptNames([]);
                router.push({ pathname: '/dish/edit', params: { prefillName: dishName } });
              }}
            />
          </View>
        ))}
      </BottomSheet>
    </TabScaffold>
  );
}

interface KitchenOrderCardProps {
  order: MealOrder;
  shoppingList: ShoppingListResponse | null;
  onDecide: DecideHandler;
  onOpenShopping: () => void;
  onOpenCook: () => void;
  onOpenOrder: () => void;
  /** 取消这单（O15）：按钮现在长在卡片内部，不再露在卡片外面 */
  onCancelOrder: () => void;
  /** 订单收尾成功回调：用于检查是否需要弹窗把心愿菜收入大厨菜库 */
  onOrderCompleted: () => void;
  /** v1.8：卡片内部的「＋ 加一道菜」，打开选菜浮层 */
  onRequestAddDish: () => void;
  /** v2.4 Wave B：打开餐桌实拍浮层（由页面统一管，保证单 Modal） */
  onOpenPhotoSheet: (target: MealPhotoSheetTarget) => void;
  /** 这一餐还能加菜吗（拼单中且未截单） */
  canRequestAddDish: boolean;
}

function KitchenOrderCard({
  order,
  shoppingList,
  onDecide,
  onOpenShopping,
  onOpenCook,
  onOpenOrder,
  onCancelOrder,
  onOrderCompleted,
  onRequestAddDish,
  canRequestAddDish,
  onOpenPhotoSheet,
}: KitchenOrderCardProps) {
  const router = useRouter();
  const decideItem = useAppStore((state) => state.decideItem);
  const lockOrder = useAppStore((state) => state.lockOrder);
  const fastApproveOrder = useAppStore((state) => state.fastApproveOrder);
  const completeOrder = useAppStore((state) => state.completeOrder);
  const showToast = useAppStore((state) => state.showToast);
  // v1.8：本餐「回家吃饭人数」直接挂在卡片顶部，大厨不用再去算人头
  const attendance = useAppStore((state) =>
    selectSlotAttendance(state, order.mealDate, order.mealType),
  );
  const myAttendanceStatus = useAppStore((state) =>
    selectMyAttendanceStatus(state, order.mealDate, order.mealType),
  );
  // v2.0：大厨也有自己的期望开饭时间，卡片里直接能定/改
  const userId = useAppStore((state) => state.user?.id ?? null);
  const setMyServeTime = useAppStore((state) => state.setMyServeTime);
  const [serveTimeBusy, setServeTimeBusy] = useState(false);

  const handleSetServeTime = (time: string | null) => {
    if (serveTimeBusy) {
      return;
    }
    setServeTimeBusy(true);
    void setMyServeTime(order.mealDate, order.mealType, time)
      .then((result) => showToast(result.message, result.ok ? 'success' : 'warn'))
      .finally(() => setServeTimeBusy(false));
  };

  const [byPerson, setByPerson] = useState(false);
  const [busy, setBusy] = useState(false);
  /**
   * 开火后的确认框是异步的（`confirmAction` 等用户点）。
   * 这期间卡片可能因为订单状态变化 / 切页而卸载，卸载后再 setState 会报 warning，
   * 跳转也只能在还挂着的时候发。
   */
  const mountedRef = useRef(true);
  /** 同步防重入与并发互斥闸（T-041 P2-3 + T-043 P1-1）：同一订单的逐道审批/全部同意/锁单/开火严格互斥 */
  const busyRef = useRef(false);
  const firingRef = useRef(false);
  const approveAllRef = useRef(false);
  /** T-042：一键「全部同意」状态（UI 禁用反馈，互斥以 approveAllRef 为准） */
  const [approveAllBusy, setApproveAllBusy] = useState(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  // 心愿菜回复：记下了直接提交，「下次吧」先收一句理由（可留空）
  const [wishBusyId, setWishBusyId] = useState<string | null>(null);
  const [declineWish, setDeclineWish] = useState<OrderWish | null>(null);
  const [declineNote, setDeclineNote] = useState('');

  const replyWish = async (
    wish: OrderWish,
    status: 'ACCEPTED' | 'DECLINED',
    note?: string,
  ) => {
    if (wishBusyId) {
      return;
    }
    setWishBusyId(wish.id);
    const result = await useAppStore
      .getState()
      .replyOrderWish(order.id, wish.id, status, note);
    setWishBusyId(null);
    if (!result.ok) {
      showToast(result.message, 'warn');
    }
  };

  const pendingCount = order.items.filter((item) => item.status === 'PENDING').length;
  const confirmedCount = order.items.filter(
    (item) => item.status === 'CONFIRMED' || item.status === 'ADJUSTED',
  ).length;
  const wishCount = (order.wishRequests ?? []).length;
  const pendingWishCount = (order.wishRequests ?? []).filter(
    (wish) => wish.status === 'PENDING',
  ).length;
  const acceptedWishCount = (order.wishRequests ?? []).filter(
    (wish) => wish.status === 'ACCEPTED',
  ).length;
  const canFastApprove =
    order.items.some((item) => item.status !== 'REJECTED') ||
    (order.wishRequests ?? []).some((wish) => wish.status !== 'DECLINED');
  const requesters = Array.from(
    new Set([
      ...order.items.map((item) => item.requesterName),
      ...(order.wishRequests ?? []).map((wish) => wish.requesterName),
    ]),
  );

  // v1.5 需求 #1：常备调料不计入今日待买项
  const buyShoppingItems = shoppingList
    ? shoppingList.groups.flatMap((group) => group.items)
    : [];
  const boughtCount = buyShoppingItems.filter((item) => item.isBought).length;

  const personGroups = useMemo(() => {
    const buckets = new Map<string, OrderItem[]>();
    for (const item of order.items) {
      const list = buckets.get(item.requesterName) ?? [];
      list.push(item);
      buckets.set(item.requesterName, list);
    }
    return Array.from(buckets.entries());
  }, [order.items]);

  const run = async (action: () => Promise<{ ok: boolean; message: string }>) => {
    if (busyRef.current || approveAllRef.current || firingRef.current || busy) {
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      const result = await action();
      if (!mountedRef.current) {
        return;
      }
      if (!result.ok) {
        showToast(result.message, 'warn');
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  /**
   * T-042 + T-043 P1-1/P2-1/P2-2/P2-3：「全部同意」
   *  - 与逐道决策 / 锁单 / 开火通过同步 ref 严格互斥；
   *  - 批量模式走 decideItem(..., { silent: true })，只出最终汇总 toast；
   *  - 遇到「这道菜不见了 / 已处理过」这类家人并发撤回或幂等飘移时跳过继续，避免半途而废；
   *  - 结束后重读最新订单核对剩余 PENDING 数，文案如实汇报。
   */
  const approveAllPending = async () => {
    if (approveAllRef.current || firingRef.current || busyRef.current || busy) {
      return;
    }
    const pendingItems = order.items.filter((item) => item.status === 'PENDING');
    if (pendingItems.length === 0) {
      return;
    }
    approveAllRef.current = true;
    setApproveAllBusy(true);
    let approvedCount = 0;
    let skippedCount = 0;
    try {
      for (const item of pendingItems) {
        const result = await decideItem(order.id, item.id, { action: 'CONFIRM' }, { silent: true });
        if (!mountedRef.current) {
          return;
        }
        if (!result.ok) {
          const isDrift =
            result.message.includes('不见了') || result.message.includes('处理过');
          if (isDrift) {
            skippedCount += 1;
            continue;
          }
          showToast(
            approvedCount > 0
              ? `已同意 ${approvedCount} 道，后续中断：${result.message}`
              : result.message,
            'warn',
          );
          return;
        }
        approvedCount += 1;
      }
      const latestState = useAppStore.getState();
      const latestOrder = latestState.activeFamilyId
        ? (latestState.ordersByFamily[latestState.activeFamilyId] ?? []).find(
            (candidate) => candidate.id === order.id,
          )
        : undefined;
      const remainingPending = (latestOrder?.items ?? []).filter(
        (candidate) => candidate.status === 'PENDING',
      ).length;

      if (skippedCount > 0) {
        showToast(
          approvedCount > 0
            ? `已同意 ${approvedCount} 道（${skippedCount} 道家人刚撤回或已处理）`
            : `${skippedCount} 道菜已被撤回或处理`,
          'info',
        );
      } else if (remainingPending > 0) {
        showToast(
          `已同意 ${approvedCount} 道，还有 ${remainingPending} 道新加菜待确认`,
          'success',
        );
      } else if (approvedCount > 0) {
        showToast(`已全部同意 ${approvedCount} 道菜`, 'success');
      }
    } finally {
      approveAllRef.current = false;
      if (mountedRef.current) {
        setApproveAllBusy(false);
      }
    }
  };

  /**
   * 开火（需求 3）：开完火当场问一句「要不要直接看买菜清单」，而不是只弹一条 toast。
   *
   * 开火后的下一步十有八九就是去买菜，让用户自己再找一遍「去买菜清单」按钮
   * 正是实测里最多余的一步跳转。
   */
  const handleFireOrder = async () => {
    if (firingRef.current || approveAllRef.current || busyRef.current || busy) {
      return;
    }
    firingRef.current = true;
    setBusy(true);
    try {
      const result = await fastApproveOrder(order.id, true);
      if (!mountedRef.current) {
        return;
      }
      if (!result.ok) {
        showToast(result.message, 'warn');
        return;
      }
      const goShopping = await confirmAction({
        title: '去看看买菜清单？',
        message: '本餐买菜清单已生成，要现在直接进入核对食材吗？',
        confirmLabel: '进入买菜清单',
        cancelLabel: '留在这里',
      });
      if (!mountedRef.current) {
        return;
      }
      if (goShopping) {
        onOpenShopping();
      }
    } finally {
      firingRef.current = false;
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  const renderItem = (item: OrderItem) => (
    <View key={item.id} style={styles.itemBlock}>
      <View style={styles.itemRow}>
        <View style={styles.itemMain}>
          <Text style={styles.itemName}>
            {item.dishName}
            {item.quantity > 1 ? <Text style={styles.itemQty}> ×{item.quantity}</Text> : null}
            {byPerson ? null : (
              <Text style={styles.itemRequester}> · {item.requesterName}</Text>
            )}
          </Text>
          {item.remark ? (
            <Text style={[typography.caption, styles.itemRemark]}>备注：{item.remark}</Text>
          ) : null}
          {item.status === 'REJECTED' && item.rejectReason ? (
            <Text style={[typography.caption, styles.rejectReason]}>
              驳回理由：{item.rejectReason}
            </Text>
          ) : null}
          {item.status === 'ADJUSTED' ? (
            <Text style={[typography.caption, styles.itemRemark]}>
              微调：
              {(item.adjustment?.newQuantity ?? item.quantity) > 1
                ? `份数改为 ×${item.adjustment?.newQuantity ?? item.quantity}`
                : '口味备注更新了'}
              {item.adjustment?.newRemark ? ` · ${item.adjustment.newRemark}` : ''}
            </Text>
          ) : null}
        </View>
        <ItemStatusTag status={item.status} />
      </View>
      {item.status === 'PENDING' && order.status === 'OPEN' ? (
        <View style={styles.decisionRow}>
          <Button
            label="同意"
            size="sm"
            disabled={busy || approveAllBusy}
            onPress={() => {
              void run(() => decideItem(order.id, item.id, { action: 'CONFIRM' }));
            }}
          />
          <Button
            label="微调"
            variant="secondary"
            size="sm"
            disabled={busy || approveAllBusy}
            onPress={() => {
              if (busyRef.current || approveAllRef.current || firingRef.current) {
                return;
              }
              onDecide(item, 'ADJUST');
            }}
          />
          <Button
            label="驳回"
            variant="ghost"
            size="sm"
            disabled={busy || approveAllBusy}
            onPress={() => {
              if (busyRef.current || approveAllRef.current || firingRef.current) {
                return;
              }
              onDecide(item, 'REJECT');
            }}
          />
        </View>
      ) : null}
    </View>
  );

  return (
    <>
    <Card padding={space.md} style={styles.orderCard}>
      <Pressable onPress={onOpenOrder} accessibilityLabel="查看这一餐的完整订单">
        <View style={styles.orderHeader}>
          <View style={styles.orderHeaderText}>
            <Text style={styles.orderTitle}>{mealSlotLabel(order.mealDate, order.mealType)}</Text>
            <View style={styles.orderMetaRow}>
              <Text style={[typography.caption, styles.orderMeta]}>
                {requesters.join('、')} ·{' '}
                {order.items.length > 0
                  ? `共 ${order.items.length} 道${wishCount > 0 ? ` · ${wishCount} 心愿` : ''}`
                  : `${wishCount} 道心愿菜`}
              </Text>
              {(order.tasteTags ?? [])
                .filter((tag) => tag.trim().length > 0)
                .map((tag) => (
                  <TagBadge key={tag} label={tag} tone="muted" />
                ))}
            </View>
          </View>
          <View style={styles.headerTags}>
            <OrderStatusTag status={order.status} />
          </View>
        </View>
      </Pressable>

      {/* 忌口提醒：有忌口才渲染（零噪点） */}
      <DietaryAlertBar alerts={attendance?.dietaryAlerts ?? null} />

      {/* 一体化宣纸餐前备忘井：用餐人数 + 综合开饭时间自然合为一体，1px 发丝线分隔 */}
      {(() => {
        const effectivePlan = order.serveTimePlan ?? attendance?.serveTimePlan ?? null;
        const effectiveFallbackTime = order.expectedServeTime ?? null;
        const hasServeTimeBar = Boolean(
          effectivePlan?.suggestedServeTime ||
            effectiveFallbackTime ||
            (effectivePlan?.participants?.length ?? 0) > 0 ||
            (effectivePlan?.lateArrivals?.length ?? 0) > 0,
        );
        return (
          <View style={styles.briefWell}>
            <MealAttendancePanel
              slot={attendance}
              myStatus={myAttendanceStatus}
              isChef
              readOnly
              embedded
              serveTimeLocked={order.status === 'APPROVED'}
              myServeTime={myExpectedServeTime(attendance?.members ?? [], userId)}
              suggestedServeTime={
                attendance?.serveTimePlan?.suggestedServeTime ??
                attendance?.suggestedServeTime ??
                null
              }
              serveTimeOptions={QUICK_SERVE_TIMES_BY_MEAL[order.mealType]}
              onEditServeTime={order.status === 'COMPLETED' ? undefined : handleSetServeTime}
              serveTimeBusy={serveTimeBusy}
              onSetStatus={() => undefined}
            />
            {hasServeTimeBar ? (
              <>
                <View style={styles.briefDivider} />
                <ServeTimePlanBar
                  plan={effectivePlan}
                  fallbackServeTime={effectiveFallbackTime}
                  currentUserId={userId}
                  embedded
                />
              </>
            ) : null}
          </View>
        );
      })()}

      {pendingCount > 0 ? (
        <View style={styles.pendingCapsule}>
          <View style={styles.pendingAccent} />
          <View style={styles.pendingLead}>
            <ChefHat size={15} strokeWidth={1.85} color={colors.cinnabar} />
            <Text style={styles.pendingCapsuleText}>
              还有 {pendingCount} 道菜等你点头
            </Text>
          </View>
          {order.status === 'OPEN' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`全部同意本单待审批的 ${pendingCount} 道菜`}
              disabled={approveAllBusy || busy}
              onPress={() => {
                void approveAllPending();
              }}
              style={styles.approveAllTouch}
            >
              {({ pressed }) => (
                <View
                  style={[
                    styles.approveAllButton,
                    pressed || approveAllBusy || busy ? styles.approveAllButtonPressed : null,
                  ]}
                >
                  <Text style={styles.approveAllText}>
                    {approveAllBusy ? '处理中…' : '全部同意'}
                  </Text>
                </View>
              )}
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {/* v1.2 家人心愿菜：待回复的两颗按钮，还能顺手收进自己的菜库 */}
      <OrderWishes
        wishes={order.wishRequests ?? []}
        busyWishId={wishBusyId}
        // 需求 5：已收尾的卡片只读——保留心愿内容与回复结果，不再给「记下了 / 下次吧」按钮
        onReply={
          order.status === 'COMPLETED'
            ? undefined
            : (wish, status) => {
                if (status === 'ACCEPTED') {
                  void replyWish(wish, 'ACCEPTED');
                  return;
                }
                setDeclineNote('');
                setDeclineWish(wish);
              }
        }
        onAddToDishBook={(wish) =>
          router.push({
            pathname: '/dish/edit',
            params: { prefillName: wish.dishName },
          })
        }
      />

      {/* P20-2 拼单汇总：同一批数据，按人看还是按菜看由大厨决定 */}
      {order.items.length > 0 ? (
        <>
          <View style={styles.viewToggle}>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: !byPerson }}
              onPress={() => setByPerson(false)}
              style={[styles.viewTab, !byPerson ? styles.viewTabActive : null]}
            >
              <Text style={[styles.viewTabText, !byPerson ? styles.viewTabTextActive : null]}>
                按菜看
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: byPerson }}
              onPress={() => setByPerson(true)}
              style={[styles.viewTab, byPerson ? styles.viewTabActive : null]}
            >
              <Text style={[styles.viewTabText, byPerson ? styles.viewTabTextActive : null]}>
                按人看
              </Text>
            </Pressable>
          </View>

          <View style={styles.items}>
            {byPerson
              ? personGroups.map(([name, items]) => (
                  <View key={name} style={styles.personGroup}>
                    <Text style={styles.personName}>
                      {name} · {items.length} 道
                    </Text>
                    {items.map(renderItem)}
                  </View>
                ))
              : order.items.map(renderItem)}
          </View>
        </>
      ) : null}

      {/* v1.8：拼单中直接在卡片里加菜（从菜库选 / 新建），不再去右上角找按钮 */}
      {canRequestAddDish ? (
        <Button
          label="＋ 加一道菜"
          variant="secondary"
          size="sm"
          fullWidth
          onPress={onRequestAddDish}
        />
      ) : null}

      {order.note ? (
        <View style={styles.noteBox}>
          <Text style={[typography.caption, styles.noteText]}>捎给大厨的话：{order.note}</Text>
        </View>
      ) : null}

      {order.status === 'OPEN' ? (
        <View style={styles.openActions}>
          <Button
            label={
              pendingCount > 0 || pendingWishCount > 0
                ? '全部同意并开火'
                : '直接开火'
            }
            leftIcon={<Flame size={17} strokeWidth={1.9} color={colors.onCinnabar} />}
            size="lg"
            fullWidth
            loading={busy}
            disabled={!canFastApprove || approveAllBusy || busy}
            onPress={() => {
              void handleFireOrder();
            }}
          />
          {pendingCount === 0 && (confirmedCount > 0 || acceptedWishCount > 0) ? (
            <Button
              label="先仅锁单（暂不开火）"
              variant="ghost"
              size="sm"
              disabled={busy || approveAllBusy}
              onPress={() => {
                void run(() => lockOrder(order.id));
              }}
            />
          ) : null}
        </View>
      ) : null}

      {order.status === 'LOCKED' ? (
        <View style={styles.openActions}>
          <Button
            label={
              pendingWishCount > 0
                ? `开火并答应 ${pendingWishCount} 道心愿菜`
                : '直接开火'
            }
            leftIcon={<Flame size={17} strokeWidth={1.9} color={colors.onCinnabar} />}
            size="lg"
            fullWidth
            loading={busy}
            disabled={!canFastApprove || approveAllBusy || busy}
            onPress={() => {
              void handleFireOrder();
            }}
          />
        </View>
      ) : null}

      {order.status === 'APPROVED' ? (
        <View style={styles.approvedBlock}>
          <View style={styles.approvedSummary}>
            <Text style={styles.approvedTitle}>买菜清单</Text>
            <Text style={[typography.caption, styles.approvedMeta]}>
              {shoppingList
                ? `待买 ${buyShoppingItems.length} 项 · 已买 ${boughtCount}${
                    shoppingList.pantryItems.length > 0
                      ? ` · 常备 ${shoppingList.pantryItems.length}`
                      : ''
                  }`
                : '清单还在生成，进去会重新拉一次'}
            </Text>
          </View>
          <View style={styles.approvedActions}>
            <Button
              label="去买菜清单"
              variant="secondary"
              size="md"
              onPress={onOpenShopping}
              style={styles.approvedButton}
            />
            <Button
              label="进厨房做菜"
              leftIcon={<Flame size={16} strokeWidth={1.9} color={colors.onCinnabar} />}
              size="md"
              onPress={onOpenCook}
              style={styles.approvedButton}
            />
          </View>
          <Button
            label="这一餐收尾"
            variant="ghost"
            size="sm"
            onPress={() => {
              void (async () => {
                if (busy) {
                  return;
                }
                setBusy(true);
                const result = await completeOrder(order.id);
                setBusy(false);
                if (!result.ok) {
                  showToast(result.message, 'warn');
                  return;
                }
                onOrderCompleted();
              })();
            }}
          />
        </View>
      ) : null}

      {order.status === 'COMPLETED' ? (
        <>
          <View style={styles.completedRow}>
            <CheckCircle2 size={14} strokeWidth={1.9} color={colors.moss} />
            <Text style={[typography.caption, styles.completedHint]}>
              已通知开饭 · 今日保留查看
            </Text>
          </View>
          {/* v2.4 Wave B：出完餐回厨房就能看到家人补传的餐桌照，也能自己怼一张 */}
          <MealPhotoStrip
            mealDate={order.mealDate}
            mealType={order.mealType}
            canUpload
            onOpenPhoto={(photoId) =>
              onOpenPhotoSheet({
                mode: 'VIEW',
                mealDate: order.mealDate,
                mealType: order.mealType,
                photoId,
              })
            }
            onRequestUpload={() =>
              onOpenPhotoSheet({
                mode: 'UPLOAD',
                mealDate: order.mealDate,
                mealType: order.mealType,
                dishes: order.items
                  .filter((item) => item.status !== 'REJECTED')
                  .map((item) => ({ id: item.dishId, name: item.dishName })),
              })
            }
          />
        </>
      ) : null}

      {/* 次级操作行：取消这单收在卡片里，不再挂在卡片外面当裸按钮 */}
      {isActiveOrder(order) ? (
        <View style={styles.cardDangerRow}>
          <Button
            label="取消这单"
            variant="ghost"
            size="sm"
            onPress={onCancelOrder}
          />
        </View>
      ) : null}
    </Card>

    {/* 心愿菜「下次吧」：一句理由比沉默体面，但允许留空（大厨可能正忙） */}
    <BottomSheet
      visible={declineWish !== null}
      onClose={() => setDeclineWish(null)}
      title={declineWish ? `「${declineWish.dishName}」下次再做` : '下次再做'}
      subtitle={declineWish ? `${declineWish.requesterName} 会收到你的回复` : undefined}
      footer={
        <>
          <Button
            label="告诉 TA 下次吧"
            variant="danger"
            size="lg"
            fullWidth
            loading={wishBusyId !== null}
            onPress={() => {
              const target = declineWish;
              if (!target) {
                return;
              }
              setDeclineWish(null);
              void replyWish(target, 'DECLINED', declineNote);
            }}
          />
          <Button label="先不回复" variant="ghost" size="md" fullWidth onPress={() => setDeclineWish(null)} />
        </>
      }
    >
      <TextInput
        value={declineNote}
        onChangeText={setDeclineNote}
        placeholder="回复一句，如今天没买到排骨（可留空）"
        placeholderTextColor={colors.inkMuted}
        maxLength={120}
        style={styles.textArea}
        multiline
      />
    </BottomSheet>
    </>
  );
}

interface EmptyMealSlotCardProps {
  /** 「今天午餐」这类人类可读标签 */
  mealLabel: string;
  ended: boolean;
  /** 大厨菜库里是否已经有菜 */
  hasDishes: boolean;
  /** 大厨自己定这一餐：打开本页选菜浮层（从菜库选） */
  onPickFromLibrary: () => void;
  /** 菜库里没有想做的：直接去新建一道 */
  onGoCreateDish: () => void;
}

/**
 * 空餐次卡片（v1.7）：大厨想主动安排这一顿饭时的入口。
 *
 * 三种状态分开写，是因为「已结束」「菜库为空」「还没人点」对应三种完全不同的下一步。
 * T-042：每种状态只留一句短标题 + 直接可点的下一步，删掉那些「左右滑看看其他餐次吧」
 * 一类的长篇说明（滑动手势本身就在屏幕上）。
 */
function EmptyMealSlotCard({
  mealLabel,
  ended,
  hasDishes,
  onPickFromLibrary,
  onGoCreateDish,
}: EmptyMealSlotCardProps) {
  if (ended) {
    return (
      <Card padding={space.md} style={styles.emptyCard}>
        <Text style={styles.emptyTitle}>{mealLabel}已结束</Text>
      </Card>
    );
  }

  if (!hasDishes) {
    return (
      <Card padding={space.md} style={styles.emptyCard}>
        <Text style={styles.emptyTitle}>你的菜库还是空的</Text>
        <Button label="＋ 新建第一道菜品" size="md" onPress={onGoCreateDish} />
      </Card>
    );
  }

  return (
    <Card padding={space.md} style={styles.emptyCard}>
      <Text style={styles.emptyTitle}>{mealLabel}暂时没人点单</Text>
      <View style={styles.emptyActions}>
        <Button
          label="＋ 从菜库选菜"
          size="md"
          style={styles.emptyPrimary}
          onPress={onPickFromLibrary}
        />
        <Button label="＋ 新建菜品" variant="ghost" size="md" onPress={onGoCreateDish} />
      </View>
    </Card>
  );
}

interface AddDishRowProps {
  dish: DishSummary;
  disabled: boolean;
  /** 这道菜本餐已被点过：v1.4 一菜一餐只能选一次，直接置灰 */
  added: boolean;
  onAdd: () => void;
}

/** 加菜行：一顿里每样菜只能选一次，所以没有份数步进器，一键加 1 道 */
function AddDishRow({ dish, disabled, added, onAdd }: AddDishRowProps) {
  return (
    <View style={styles.addRow}>
      <View style={styles.addRowText}>
        <Text style={styles.addRowName} numberOfLines={1}>
          {dish.name}
        </Text>
        <Text style={[typography.caption, styles.addRowMeta]}>
          {DISH_CATEGORY_LABELS[dish.category]} ·
          {dish.prepTimeMinutes ? ` ${dish.prepTimeMinutes} 分钟` : ' 用时不定'}
          {added ? ' · 本餐已点' : ''}
        </Text>
      </View>
      <Button
        label={added ? '已在本餐' : '加进订单'}
        size="sm"
        variant={added ? 'secondary' : 'primary'}
        disabled={disabled || added}
        onPress={onAdd}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    marginRight: -space.xs,
  },
  headerPlanBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: touch.min,
    paddingHorizontal: space.xs + 2,
    borderRadius: radius.sm,
  },
  headerPlanBtnActive: {
    backgroundColor: colors.cinnabarWash,
  },
  headerPlanText: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  headerPlanTextActive: {
    color: colors.cinnabar,
  },
  headerMoreBtn: {
    width: touch.min,
    height: touch.min,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerActionPressed: {
    backgroundColor: colors.bgSunken,
  },
  orderMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  briefWell: {
    borderRadius: radius.sm,
    backgroundColor: colors.bgSunken,
    overflow: 'hidden',
  },
  briefDivider: {
    height: hairline,
    backgroundColor: colors.line,
    marginHorizontal: space.sm,
  },
  stickyStack: {
    gap: space.xs,
  },
  moreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: touch.min,
    paddingVertical: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
  },
  moreRowText: {
    flex: 1,
    gap: 2,
  },
  moreRowTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  moreRowTitle: {
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: 15,
    fontWeight: '600',
    color: colors.ink,
  },
  moreRowSub: {
    color: colors.inkMuted,
  },
  wishPromptRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  // 空餐次卡片：大厨主动安排这一顿饭的入口
  emptyCard: {
    gap: space.xs,
  },
  emptyTitle: {
    fontFamily: fonts.brand,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.ink,
  },
  emptyActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: space.xs,
    marginTop: space.xxs,
  },
  emptyPrimary: {
    flexGrow: 1,
  },
  // 卡片内部的次级操作行：取消这单
  cardDangerRow: {
    alignItems: 'flex-end',
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.xxs,
  },
  addRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.xs,
  },
  addRowText: {
    flex: 1,
    gap: 1,
  },
  addRowName: {
    fontFamily: fonts.body,
    fontSize: 15,
    fontWeight: '600',
    color: colors.ink,
  },
  addRowMeta: {
    color: colors.inkMuted,
  },
  orderCard: {
    gap: space.sm,
  },
  pendingCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
    minHeight: touch.min,
    paddingVertical: 2,
    paddingRight: space.sm,
    paddingLeft: 12,
    borderRadius: radius.sm,
    backgroundColor: colors.cinnabarWash,
    overflow: 'hidden',
  },
  pendingAccent: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 3,
    backgroundColor: colors.cinnabar,
  },
  pendingLead: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pendingCapsuleText: {
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.cinnabar,
  },
  approveAllTouch: {
    minHeight: touch.min,
    justifyContent: 'center',
  },
  approveAllButton: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.xs,
    borderWidth: hairline,
    borderColor: colors.cinnabarLine,
    backgroundColor: colors.bgCard,
    justifyContent: 'center',
  },
  approveAllButtonPressed: {
    opacity: 0.65,
  },
  approveAllText: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '600',
    color: colors.cinnabar,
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
  headerTags: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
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
  viewToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    borderBottomWidth: hairline,
    borderBottomColor: colors.line,
  },
  viewTab: {
    minHeight: touch.min,
    justifyContent: 'center',
    paddingHorizontal: 2,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
    marginBottom: -hairline,
  },
  viewTabActive: {
    borderBottomColor: colors.ink,
  },
  viewTabText: {
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '500',
    color: colors.inkMuted,
  },
  viewTabTextActive: {
    color: colors.ink,
    fontWeight: '700',
  },
  items: {
    gap: space.sm,
  },
  personGroup: {
    gap: 6,
  },
  personName: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '700',
    color: colors.cinnabar,
    letterSpacing: 0.5,
  },
  itemBlock: {
    gap: 6,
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
    fontWeight: '400',
    color: colors.inkSoft,
  },
  itemRequester: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkMuted,
    fontWeight: '400',
  },
  itemRemark: {
    color: colors.inkMuted,
  },
  rejectReason: {
    color: colors.cinnabar,
  },
  decisionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: space.xs,
    marginLeft: 2,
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
  openActions: {
    gap: space.xxs,
  },
  approvedBlock: {
    gap: space.sm,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  approvedSummary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  approvedTitle: {
    fontFamily: fonts.brand,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    color: colors.ink,
  },
  approvedMeta: {
    color: colors.inkMuted,
  },
  approvedActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  approvedButton: {
    flex: 1,
  },
  completedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  completedHint: {
    color: colors.moss,
    fontWeight: '500',
  },
  sheetHint: {
    color: colors.inkMuted,
  },
  searchInput: {
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.ink,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.control,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    minHeight: 44,
  },
  scopeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  scopeChipTouch: {
    minHeight: touch.min,
    justifyContent: 'center',
  },
  scopeChip: {
    paddingHorizontal: space.sm,
    paddingVertical: 7,
    borderRadius: radius.sm,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
    justifyContent: 'center',
  },
  scopeChipActive: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  scopeChipText: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  scopeChipTextActive: {
    color: colors.bgCard,
  },
  textArea: {
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.ink,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.md,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    minHeight: 56,
    textAlignVertical: 'top',
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  stepperLabel: {
    color: colors.inkSoft,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  stepButton: {
    width: touch.min,
    height: touch.min,
    borderRadius: touch.min / 2,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepText: {
    fontFamily: fonts.num,
    fontSize: 16,
    color: colors.inkSoft,
  },
  stepValue: {
    fontFamily: fonts.num,
    fontSize: 16,
    color: colors.ink,
    minWidth: 20,
    textAlign: 'center',
  },
});
