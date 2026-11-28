/**
 * 食客「三餐」看板（v2.0：卡片内嵌完整拼单 + 单 Modal 点菜）。
 *
 * v2.0 的三处结构性改动（都在这一版收口）：
 *  ① **卡片里就能完成全部日常操作**：菜图/点菜人/口味/审批态/驳回理由/心愿回复/撤回与改口味
 *     全部收进 `<OrderFullCard>`，「查看完整拼单」按钮彻底删除。
 *  ② **点菜不再堆在页面里**：大厨菜单从「页面内联长列表」移进 `<MealOrderSheet>`，
 *     整页只挂**一个** Modal，内部 MENU ⇄ TASTE ⇄ WISH ⇄ BLINDBOX ⇄ CHECKOUT 切换，
 *     从根上消灭「Modal 套 Modal」的 iOS 必现崩溃。
 *  ③ **改「不回家」先问一句**：OPEN 会撤菜、锁单/开火会保留菜，两种后果差异巨大，
 *     所以有已提交菜或已锁单/开火时先列清楚再提交（Web 用 window.confirm，原生用 Alert）。
 *
 * 这一页仍然承担食客的全部日常动作，所以结构必须极清晰：
 *   ① 今天 / 明天（紧凑胶囊）
 *   ② 早 / 午 / 晚（大胶囊 + 左右滑动，滑块跟手）
 *   ③ 每个餐次卡片：🏠 本餐回家吃饭 + ⏰ 我的期望时间
 *   ④ 完整拼单卡（含综合建议开饭时间与每人明细）
 *   ⑤ 吸底：空车时「看看大厨今日菜单」，有菜时购物车条（左回菜单 / 右去提交）
 */
import { Redirect, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { Flame, Lock, Plus, UtensilsCrossed } from 'lucide-react-native';
import {
  MEAL_CUTOFF_TIMES,
  MEAL_TYPES,
  MEAL_TYPE_LABELS,
  QUICK_SERVE_TIMES_BY_MEAL,
  type AttendanceDisplayStatus,
  type AttendanceStatus,
  type DishSummary,
  type MealOrder,
  type MealType,
} from '@eatzy/shared';

import {
  Button,
  Card,
  DineOutCard,
  EmptyState,
  FloatingCartBar,
  MealAttendancePanel,
  MealOrderSheet,
  OrderFullCard,
  SegmentedCapsule,
  SegmentedSwipePager,
  TabScaffold,
  type MealOrderSheetView,
  type SegmentedOption,
  type SegmentedSwipePagerHandle,
} from '../../src/components';
import { confirmDestructive } from '../../src/services/confirm';
import {
  addDaysToCalendarDate,
  getOrderAnchorTimestamp,
  isMealSlotEnded,
  mealSlotLabel,
} from '../../src/services/mock-data';
import { useTodayCalendarDate } from '../../src/hooks/useTodayCalendarDate';
import {
  memberRegionFields,
  myExpectedServeTime,
  resolveDishLimit,
} from '../../src/services/meal-plan';
import {
  selectActiveMembersStable,
  selectChefMenu,
  selectCurrentChef,
  selectMealSlotSetting,
  selectMyAttendanceStatus,
  selectMyRole,
  selectSlotAttendance,
  useAppStore,
} from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../../src/theme/tokens';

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
  const showToast = useAppStore((state) => state.showToast);
  const loadMealAttendance = useAppStore((state) => state.loadMealAttendance);
  /** v2.4「照这顿点」的一次性信号：进页面就把菜单浮层打开（P1-5） */
  const pendingOpenOrderSheet = useAppStore((state) => state.pendingOpenOrderSheet);
  const consumePendingOpenOrderSheet = useAppStore(
    (state) => state.consumePendingOpenOrderSheet,
  );

  // 需求 5：日期必须跟着真实时间走。这个页面常驻 Tab，写死一次的话
  // 跨过 0 点后昨天那批卡片会一直挂着。
  const today = useTodayCalendarDate();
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
  /**
   * 需求 5 + T-041 P2-1 + T-046 P2-1：跨过 0 点后 `today` 会往后滚一天。
   * 同步把过期视角钳回新今天，清理昨天的暂行回家态与弹窗，并对账清空昨日旧待选草稿。
   */
  useEffect(() => {
    setSelectedDate((prev) => (prev < today ? today : prev));
    setPendingSelfDining((prev) => {
      if (prev && prev.mealDate < today) {
        setSheetView(null);
        return null;
      }
      return prev;
    });
    const store = useAppStore.getState();
    if (store.cartMealDate < today) {
      if (store.cart.length > 0 || store.cartWishes.length > 0) {
        store.clearCart();
        store.showToast('新的一天开始了，昨天的待选已清空', 'info');
      }
      store.setMealSlot(today, store.cartMealType);
    }
  }, [today]);
  /** 持久化草稿对齐只跑一次，避免每次 orders 回包都把用户的餐次选择拉回去 */
  const draftAlignedRef = useRef(false);
  /** 本餐唯一 Modal 的当前视图；null = 不显示 */
  const [sheetView, setSheetView] = useState<MealOrderSheetView | null>(null);
  /** 「确认回家吃」后自动弹菜单：每个餐次每次会话只弹一次，避免反复改状态被骚扰 */
  const autoOpenedSlotsRef = useRef<Set<string>>(new Set());
  /**
   * v2.2 需求 1：未开单时点「我回家吃」的**暂行槽位**。
   *
   * 为何不直接 `setMealAttendance('DINING')`：
   *  食客常常只是想去菜单看一眼，点完就关。若看完又关掉但在后端已经落了「回家吃」，
   *  看板人数、菜量预估与大厨通知全部被一次误触改掉。所以先弹菜单，真正点提交时才落库；
   *  关掉不提交就回到「回家 / 不回」选择态，零副作用，也不会被 `autoOpenedSlotsRef` 记上
   *  （否则下次再点「我回家吃」就弹不出菜单了）。
   */
  const [pendingSelfDining, setPendingSelfDining] = useState<{
    mealDate: string;
    mealType: MealType;
  } | null>(null);

  /**
   * v1.8 review P1-3：持久化草稿不能静默「改嫁」到其他餐次。
   * 挂载时先看本地缓存里的购物车属于哪一餐：
   *  - 落在今天 / 明天且未截单 → 直接把视角切过去，用户回来接着点；
   *  - 已过截单或压根不在范围内 → 清空并温和告知，绝不把昨晚的草稿绑到今早。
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
    const draftEnded = !inWindow || isMealSlotEnded(draftDate, draftMeal, familyOrders).ended;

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
    if (selectedDate !== today) {
      return;
    }
    const target = pickDefaultMeal(todayOrdersByMeal, today, familyOrders);
    hasAutoAlignedRef.current = true;
    setSelectedMeal(target);
    const store = useAppStore.getState();
    if (store.cartMealDate !== today || store.cartMealType !== target) {
      setMealSlot(today, target);
    }
  }, [familyOrders, selectedDate, setMealSlot, today, todayOrdersByMeal]);

  // 出勤表按天拉：切到今天 / 明天都要有数据，否则人数与「我回家吃」按钮全是空的
  useEffect(() => {
    void loadMealAttendance(selectedDate);
  }, [loadMealAttendance, selectedDate]);

  // 切登录账号 / Mock 切成员时清掉暂行回家态，避免把上一位成员的暂行态带给新成员（T-049 P2-2）
  useEffect(() => {
    setPendingSelfDining(null);
  }, [userId]);

  /**
   * 切餐次 = 切「我要点的这一餐」。
   * 购物车是单一草稿且绑定餐次，跨餐次搬运会造成「在早餐里看到晚餐的菜」，
   * 所以换餐次时把待选清空并明确告知一句。
   */
  const changeSlot = (nextDate: string, nextMeal: MealType) => {
    setSelectedDate(nextDate);
    setSelectedMeal(nextMeal);
    // 换餐次必须先把 Sheet 收掉：否则它还在给上一餐挑菜，提交却落到新餐次
    setSheetView(null);
    // 暂行回家态绑定在旧餐次上，换餐次就该作废（否则下次关 Sheet 会误清新餐次的待选）
    setPendingSelfDining(null);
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

  const myStatus = useAppStore((state) =>
    selectMyAttendanceStatus(state, selectedDate, selectedMeal),
  );
  const selectedSlot = useAppStore((state) =>
    selectSlotAttendance(state, selectedDate, selectedMeal),
  );
  /**
   * v2.4：本餐是否外出聚餐。外出时三餐页必须整块隐藏「🏠 回家吃饭吗」询问区
   * 和底部点菜按钮——饭不在家吃，这两块都是纯误导。
   */
  const selectedSetting = useAppStore((state) =>
    selectMealSlotSetting(state, selectedDate, selectedMeal),
  );
  const selectedDineOut = selectedSetting.dineOut;
  const activeMembers = useAppStore(selectActiveMembersStable);

  /** 我自己是不是长期异地成员（决定「暂行回家」要不要提前 +1 道菜） */
  const myIsLongTermAway = useMemo(() => {
    const mine = activeMembers.find((member) => member.userId === userId);
    return mine ? memberRegionFields(mine).isLongTermAway : false;
  }, [activeMembers, userId]);

  /**
   * v2.3：本餐点菜上限。
   * 以服务端下发的 `slot.dishLimit` 为准；slot 还没拉到时按成员与表态现算，
   * 与 Mock / 真后端调用的是同一份 `computeHouseholdDishCap`。
   */
  const baseDishLimit = useMemo(
    () =>
      resolveDishLimit({
        members: activeMembers,
        slot: selectedSlot,
      }),
    [selectedSlot, activeMembers],
  );

  const pendingSelfDiningHere =
    pendingSelfDining !== null &&
    pendingSelfDining.mealDate === selectedDate &&
    pendingSelfDining.mealType === selectedMeal;

  /**
   * v2.3 + v2.2 联动：长期异地家人按下「我回家吃」的**暂行态**下，
   * 预览上限提前 +1。提交时 `onBeforeSubmit` 会先落库 O19(DINING) 再发 O2，
   * 所以这里的预览与后端最终算出的上限完全一致，不会“先拦住、提交后又变宽”。
   */
  const effectiveDishLimit =
    baseDishLimit +
    (pendingSelfDiningHere && myIsLongTermAway && myStatus !== 'DINING' ? 1 : 0);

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

  const mealPagerRef = useRef<SegmentedSwipePagerHandle<MealType> | null>(null);
  const mealScrollProgress = useRef(
    new Animated.Value(Math.max(0, MEAL_TYPES.indexOf(selectedMeal))),
  ).current;

  // 深链守卫：厨师没有「三餐」这个视角，直接回厨房
  if (myRole === 'CHEF') {
    return <Redirect href="/(tabs)/kitchen" />;
  }

  /** 当前选中餐次的订单（已取消的不进看板） */
  const selectedOrder =
    familyOrders.find(
      (order) =>
        order.mealDate === selectedDate &&
        order.mealType === selectedMeal &&
        order.status !== 'CANCELLED',
    ) ?? null;
  const selectedSlotState = isMealSlotEnded(selectedDate, selectedMeal, familyOrders);

  /** 本餐还能点菜吗：已确认回家 + 未截单 + 订单未锁单/开火 */
  const canOrderHere =
    myStatus === 'DINING' &&
    !selectedSlotState.ended &&
    !selectedDineOut &&
    (selectedOrder === null || selectedOrder.status === 'OPEN');

  const cartOnThisSlot = cartMealDate === selectedDate && cartMealType === selectedMeal;
  const cartTotal = cartOnThisSlot ? cart.reduce((total, line) => total + line.quantity, 0) : 0;
  const scheduledCount = todayOrdersByMeal.size;

  /** 本餐在界面上怎么称呼（今天早餐 / 今天晚餐 / 明天午餐） */
  const slotLabel = mealSlotLabel(selectedDate, selectedMeal);
  /** 本餐已有拼单中订单 = 这次是「加菜」而不是「点菜」 */
  const isAppendHere = selectedOrder?.status === 'OPEN';
  /** 购物车所属餐次的订单：吸底条的按钮文案要跟着它说话，不是跟着当前选中餐次 */
  const cartSlotOrder =
    familyOrders.find(
      (order) =>
        order.mealDate === cartMealDate &&
        order.mealType === cartMealType &&
        order.status !== 'CANCELLED',
    ) ?? null;

  const openSheet = (view: MealOrderSheetView) => {
    setSheetView(view);
  };

  /**
   * v2.4：本餐被标记外出时，正在打开的点菜单必须立刻收掉——
   * 否则用户还能在「外出聚餐」状态下继续挑菜，提交只会撞 E4018。
   */
  useEffect(() => {
    if (selectedDineOut && sheetView !== null) {
      setSheetView(null);
      setPendingSelfDining(null);
    }
  }, [selectedDineOut, sheetView]);

  /**
   * v2.4「照这顿点」：记录页把菜写进购物车并切到目标餐次后跳到这里，
   * 三餐页要自动对齐到那餐，用户不需要再自己点胶囊找。
   */
  useEffect(() => {
    if (cart.length === 0 && cartWishes.length === 0) {
      return;
    }
    if (cartMealDate === selectedDate && cartMealType === selectedMeal) {
      return;
    }
    if (cartMealDate !== today && cartMealDate !== tomorrow) {
      return;
    }
    hasAutoAlignedRef.current = true;
    setSelectedDate(cartMealDate);
    setSelectedMeal(cartMealType);
  }, [
    cart.length,
    cartMealType,
    cartMealDate,
    cartWishes.length,
    selectedDate,
    selectedMeal,
    today,
    tomorrow,
  ]);

  /**
   * v2.4 P1-5（docs/07 §4.6 第 5 步）：「照这顿点」写完购物车并跳到本页后，
   * 直接切到目标餐次并打开菜单浮层让用户预选确认。
   *
   * 判断能不能打开必须读 store 的**最新**快照而不是本页的 `selectedDineOut` /
   * `selectedSlotState`：信号到达的这一次渲染里，`selectedDate` 还停在上一餐。
   * 已外出或已结束的餐次不弹（弹出来也只会撞 E4018 / E4001），但信号一律消费掉，
   * 否则下次进本页会莫名其妙弹菜单。
   */
  useEffect(() => {
    if (!pendingOpenOrderSheet) {
      return;
    }
    const { mealDate, mealType } = pendingOpenOrderSheet;
    const store = useAppStore.getState();
    const familyId = store.activeFamilyId;
    const orders = familyId ? store.ordersByFamily[familyId] ?? [] : [];
    // 双保险：O22 计划优先，缺失时读 O18 slot 上同名字段（与服务端下发一致）
    const setting = selectMealSlotSetting(store, mealDate, mealType);
    const slot = selectSlotAttendance(store, mealDate, mealType);
    const dineOut = setting.dineOut || slot?.dineOut === true;
    const ended = isMealSlotEnded(mealDate, mealType, orders).ended;
    hasAutoAlignedRef.current = true;
    setSelectedDate(mealDate);
    setSelectedMeal(mealType);
    setPendingSelfDining(null);
    consumePendingOpenOrderSheet();
    if (!dineOut && !ended) {
      setSheetView('MENU');
    }
  }, [consumePendingOpenOrderSheet, pendingOpenOrderSheet]);

  /**
   * v2.0 A1：改「不回家」前必须二次确认。
   * 只有「本餐已有我的有效菜」或「订单已锁单/开火」才需要问——
   * 无菜又一键切换时加一层确认只是徒增摩擦。
   *
   * 注意：这三页是**同时挂载**的（SwipePager），所以必须按传入的 mealType 去查，
   * 不能用「当前选中那一餐」的订单，否则在午餐卡上点会拿到晚餐的菜名去确认。
   */
  const attendanceContext = (mealType: MealType) => {
    const store = useAppStore.getState();
    const orders = store.activeFamilyId
      ? (store.ordersByFamily[store.activeFamilyId] ?? [])
      : [];
    const order =
      orders.find(
        (candidate) =>
          candidate.mealDate === selectedDate &&
          candidate.mealType === mealType &&
          candidate.status !== 'CANCELLED',
      ) ?? null;
    const myItems =
      order?.items.filter(
        (item) => item.requesterId === store.user?.id && item.status !== 'REJECTED',
      ) ?? [];
    return { order, myItems };
  };

  const applyAttendance = async (mealType: MealType, status: AttendanceStatus) => {
    // P2-15：先记下切换前的状态，才能把「第一次确认回家」和「改主意又回来」分开说
    const storeBefore = useAppStore.getState();
    const beforeStatus =
      storeBefore.attendanceByFamily[storeBefore.activeFamilyId ?? '']?.[
        `${selectedDate}#${mealType}`
      ]?.members.find((entry) => entry.userId === storeBefore.user?.id)?.status ?? 'UNCONFIRMED';

    const result = await useAppStore
      .getState()
      .setMealAttendance(selectedDate, mealType, status);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }

    if (status === 'NOT_DINING') {
      // 标「这顿不回」后本餐不能再点菜，残留在该餐次的待选必须清掉，
      // 否则底部购物车条还悬着，点进去只会撞 E4011
      const store = useAppStore.getState();
      const onThisSlot =
        store.cartMealDate === selectedDate && store.cartMealType === mealType;
      if (onThisSlot && (store.cart.length > 0 || store.cartWishes.length > 0)) {
        clearCart();
      }
      setSheetView(null);
      setPendingSelfDining(null);
      // 文案直接用服务端 impact 拼出来的那一句：撤回几道 / 自动取消 / 锁单保留
      showToast(result.message, result.impact?.dishesKept ? 'info' : 'success');
      return;
    }

    // 改回「回家吃」：三种状态的后果完全不同，必须说清楚
    const order = attendanceContext(mealType).order;
    if (order?.status === 'APPROVED') {
      showToast('欢迎回来！已开火，这顿不能再加菜了，大厨会按现有菜量准备', 'info');
      return;
    }
    if (order?.status === 'LOCKED') {
      showToast('欢迎回来！这餐已锁单，不能再加菜，大厨会按现有菜量准备', 'info');
      return;
    }
    // P2-15：第一次表态（UNCONFIRMED → DINING）不该说「之前的菜已撤掉」——
    // 那句话只在「本来不回家吃、菜已经被撤掉过」时才成立
    showToast(
      beforeStatus === 'NOT_DINING'
        ? '已恢复回家吃饭，之前的菜已撤掉，重新点几道吧'
        : '已确认回家吃饭，去点几道想吃的吧',
      'success',
    );

    // 需求 4：确认回家吃 → 自动弹一次菜单（每餐每次会话最多一次）
    if (mealType !== selectedMeal) {
      return;
    }
    const key = `${selectedDate}#${mealType}`;
    if (!autoOpenedSlotsRef.current.has(key)) {
      autoOpenedSlotsRef.current.add(key);
      openSheet('MENU');
    }
  };

  // ---------------------------------------------------------------- 需求 1：暂行回家态

  /**
   * 本餐我本人的出勤态（直接读 store，不依赖当前渲染的快照）。
   * 暂行态的判定靠它区分「首次表态 UNCONFIRMED」与「本来不回家、现在改主意」。
   */
  const slotMyStatus = (mealType: MealType): AttendanceDisplayStatus =>
    selectMyAttendanceStatus(useAppStore.getState(), selectedDate, mealType);

  /**
   * 提交前把暂行的「回家吃」落库。放在提交前而不是弹菜单时，
   * 是为了让「看一眼就关」这件事永远不产生副作用。
   * 返回 false 时调用方必须中止提交（例如已过截单 / 断网）。
   */
  const commitPendingSelfDining = async (): Promise<boolean> => {
    const pending = pendingSelfDining;
    if (!pending) {
      return true;
    }
    // T-046 P2-1：槽位一致性守卫，防止跨午夜/切换边界把过期暂行槽位提交到后端
    if (pending.mealDate !== selectedDate || pending.mealType !== selectedMeal) {
      setPendingSelfDining(null);
      return false;
    }
    const result = await useAppStore
      .getState()
      .setMealAttendance(pending.mealDate, pending.mealType, 'DINING');
    if (!result.ok) {
      showToast(result.message, 'warn');
      return false;
    }
    setPendingSelfDining(null);
    // 真的表态了才记「这一餐已经自动开过菜单」，避免之后每次切回都被弹一次
    autoOpenedSlotsRef.current.add(`${pending.mealDate}#${pending.mealType}`);
    return true;
  };

  /**
   * 关掉点菜单浮层（右上角 X 或点遮罩）。
   * 暂行回家态下关闭 = 用户反悔：清掉暂行槽位与本槽位未提交的待选，
   * 直接回到「🏠 本餐回家吃饭吗？[我回家吃] [这顿不回]」选择态。
   */
  const handleSheetClose = () => {
    setSheetView(null);
    const pending = pendingSelfDining;
    if (!pending) {
      return;
    }
    setPendingSelfDining(null);
    const store = useAppStore.getState();
    const onPendingSlot =
      store.cartMealDate === pending.mealDate && store.cartMealType === pending.mealType;
    // 未提交就关：吸底购物车条不能在 UNCONFIRMED 态下赖着，否则点进去必定撞 E4011
    if (onPendingSlot && (store.cart.length > 0 || store.cartWishes.length > 0)) {
      clearCart();
      // T-046 P2-2：显式告知已清空，避免用户误以为选好的菜无声丢失
      showToast('已取消，这餐的待选已清空', 'info');
    }
  };

  const handleSetAttendance = async (mealType: MealType, status: AttendanceStatus) => {
    const { order, myItems } = attendanceContext(mealType);
    const needsWithdrawConfirm =
      myItems.length > 0 || (order !== null && order.status !== 'OPEN');
    if (status !== 'NOT_DINING' || !needsWithdrawConfirm) {
      // v2.2 需求 1：本餐**还没开单** + 我原来未确认 → 点「我回家吃」先弹菜单（暂行态）
      if (status === 'DINING' && order === null && slotMyStatus(mealType) === 'UNCONFIRMED') {
        if (mealType !== selectedMeal) {
          changeSlot(selectedDate, mealType);
        }
        setPendingSelfDining({ mealDate: selectedDate, mealType });
        openSheet('MENU');
        return;
      }
      return applyAttendance(mealType, status);
    }
    // 二次确认：把「会撤哪些菜 / 会保留哪些菜」摆在最前面。
    // P2-20：`!order` 分支不可达（没有订单就不可能有我的菜，也就不会进到这里）。
    const names = myItems.map((item) => item.dishName).join('、');
    let message: string;
    if (!order) {
      return applyAttendance(mealType, status);
    }
    if (order.status === 'OPEN') {
      message = names.length
        ? `会从这一单撤掉你的 ${myItems.length} 道菜（${names}），大厨会收到通知。`
        : '这一单会因为你撤空而自动取消，大厨会收到通知。';
    } else if (order.status === 'LOCKED') {
      message = `大厨已锁单备菜。改为不回家吃后，你的 ${
        names.length ? `${myItems.length} 道菜（${names}）` : '菜'
      }会保留，只更新人数并通知大厨。`;
    } else {
      message = '大厨已经开火了。你的菜会照做，只更新人数并通知大厨。';
    }
    // P2-16：await 确认结果，期间按钮保持 busy（MealBoard 会等这个 Promise），
    // 避免连点叠出两个确认框、甚至把同一个动作提交两次
    const confirmed = await confirmDestructive({
      title: '改为不回家吃？',
      message,
      confirmLabel: '确定不回',
    });
    if (!confirmed) {
      return undefined;
    }
    return applyAttendance(mealType, status);
  };

  // ---------------------------------------------------------------- 吸底入口

  // 需求 2：明确选了「不回家吃」就不再在底部挂一句唠叨，底部保持干净
  const footerStatusKind: 'ENDED' | 'APPROVED' | 'LOCKED' | null =
    myStatus !== 'DINING'
      ? null
      : selectedSlotState.ended
        ? 'ENDED'
        : selectedOrder?.status === 'APPROVED'
          ? 'APPROVED'
          : selectedOrder?.status === 'LOCKED'
            ? 'LOCKED'
            : null;
  const footerStatus =
    footerStatusKind === 'ENDED'
      ? '这一餐已经结束'
      : footerStatusKind === 'APPROVED'
        ? '大厨已开火，无法再加菜'
        : footerStatusKind === 'LOCKED'
          ? '大厨已锁单，不能再加菜'
          : null;

  return (
    <View style={styles.screenWrap}>
      <TabScaffold
        title="三餐"
        subtitle={scheduledCount > 0 ? `今天已安排 ${scheduledCount} 餐` : undefined}
        scrollResetKey={`${selectedDate}#${selectedMeal}`}
        headerRight={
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
          canOrderHere ? (
            cartTotal > 0 ? (
              <FloatingCartBar
                count={cartTotal}
                caption={`${mealSlotLabel(cartMealDate, cartMealType)} · ${
                  cartWishes.length > 0
                    ? `含 ${cartWishes.length} 道心愿菜`
                    : `${cart.length} 道待提交`
                }`}
                // 需求 4：待提交状态也说清「加菜」还是「首次提交」
                ctaLabel={cartSlotOrder?.status === 'OPEN' ? '确认加菜' : '去提交'}
                // 左侧点回菜单继续加菜，右侧「去提交」直达提交向导
                onPress={() => openSheet('MENU')}
                onCtaPress={() => openSheet('CHECKOUT')}
              />
            ) : (
              <Button
                label={isAppendHere ? `给${slotLabel}加菜` : `为${slotLabel}点菜`}
                leftIcon={
                  isAppendHere ? (
                    <Plus size={17} strokeWidth={2.1} color={colors.onCinnabar} />
                  ) : (
                    <UtensilsCrossed size={16} strokeWidth={1.9} color={colors.onCinnabar} />
                  )
                }
                size="lg"
                fullWidth
                onPress={() => openSheet('MENU')}
              />
            )
          ) : footerStatus ? (
            <View style={styles.footerStatus}>
              {footerStatusKind === 'APPROVED' ? (
                <Flame size={15} strokeWidth={1.9} color={colors.cinnabar} />
              ) : footerStatusKind === 'LOCKED' ? (
                <Lock size={14} strokeWidth={1.9} color={colors.inkMuted} />
              ) : null}
              <Text style={styles.footerStatusText} numberOfLines={1}>
                {footerStatus}
              </Text>
            </View>
          ) : null
        }
      >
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
                onSetAttendance={(status) => handleSetAttendance(option.key, status)}
                onGoNextMeal={() => {
                  // 只在「今天 / 明天」两天的范围内往后找（与日期胶囊一致）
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
              />
            );
          }}
        />
      </TabScaffold>

      {/*
        ⚠️ 本页唯一的 Modal 就在这里。
        严禁在它内部再挂任何 BottomSheet / Modal（iOS 会卡死或第二个弹不出来）。
      */}
      <MealOrderSheet
        visible={sheetView !== null}
        initialView={sheetView ?? 'MENU'}
        onClose={handleSheetClose}
        mealDate={selectedDate}
        mealType={selectedMeal}
        existingOrder={selectedOrder}
        slotEnded={selectedSlotState.ended}
        onBeforeSubmit={commitPendingSelfDining}
        pendingSelfDining={
          pendingSelfDining !== null &&
          pendingSelfDining.mealDate === selectedDate &&
          pendingSelfDining.mealType === selectedMeal
        }
        effectiveDishLimit={effectiveDishLimit}
        existingActiveDishCount={
          selectedOrder
            ? selectedOrder.items.filter((item) => item.status !== 'REJECTED').length
            : 0
        }
        onSubmitted={(_orderId, meta) => {
          // 需求 5：关 Sheet 留在三餐页，直接看到刚更新 / 刚创建的当前餐次卡片；
          // 优先取真实提交时的餐次槽位与服务端/store 返回的 appendedToExisting（T-039B P3-2/P3-3）
          setSheetView(null);
          setPendingSelfDining(null);
          const label = mealSlotLabel(
            meta?.mealDate ?? selectedDate,
            meta?.mealType ?? selectedMeal,
          );
          showToast(
            meta?.appendedToExisting
              ? `已加菜到${label}`
              : `已为${label}提交点单，大厨会尽快看单`,
            'success',
          );
        }}
        onGoToDishes={() => router.navigate('/(tabs)/dishes')}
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
  onGoNextMeal: () => void;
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
  onGoNextMeal,
}: MealBoardProps) {
  const mealLabel = mealSlotLabel(mealDate, mealType);
  const slot = useAppStore((state) => selectSlotAttendance(state, mealDate, mealType));
  /** v2.4：本餐外出聚餐（餐厅 / 备注 + 任意家庭成员可补记一句） */
  const slotSetting = useAppStore((state) => selectMealSlotSetting(state, mealDate, mealType));
  const myStatus = useAppStore((state) => selectMyAttendanceStatus(state, mealDate, mealType));
  const showToast = useAppStore((state) => state.showToast);
  const setMyServeTime = useAppStore((state) => state.setMyServeTime);
  const [attendanceBusy, setAttendanceBusy] = useState(false);
  const [serveTimeBusy, setServeTimeBusy] = useState(false);

  const handleSetAttendance = (status: AttendanceStatus) => {
    if (attendanceBusy) {
      return;
    }
    setAttendanceBusy(true);
    void Promise.resolve(onSetAttendance(status)).finally(() => setAttendanceBusy(false));
  };

  const handleSetServeTime = (time: string | null) => {
    if (serveTimeBusy) {
      return;
    }
    setServeTimeBusy(true);
    void setMyServeTime(mealDate, mealType, time)
      .then((result) => showToast(result.message, result.ok ? 'success' : 'warn'))
      .finally(() => setServeTimeBusy(false));
  };

  const myServeTime = myExpectedServeTime(slot?.members ?? [], userId);
  const suggestedServeTime = slot?.serveTimePlan?.suggestedServeTime ?? slot?.suggestedServeTime ?? null;
  /**
   * v2.3：异地判定以「我自己的成员行」为准。
   * 不直接读 `slot.myIsAwayFromChef`：Mock 切成员后 slot 是切之前生成的（与 myStatus 同一个坑）。
   */
  const mySlotEntry = slot?.members.find((entry) => entry.userId === userId) ?? null;
  const awayFromChef = mySlotEntry?.isAwayFromChef ?? slot?.myIsAwayFromChef === true;
  /**
   * v2.3 需求 1：本餐我已经点了菜（有效菜 / 未拒的心愿菜）。
   * 已经点了菜的人一定是在家吃的，再问他「本餐回家吃饭吗」只会制造重复感。
   */
  const myOrderedInSlot = Boolean(
    order &&
      (order.items.some(
        (item) => item.requesterId === userId && item.status !== 'REJECTED',
      ) ||
        (order.wishRequests ?? []).some(
          (wish) => wish.requesterId === userId && wish.status !== 'DECLINED',
        )),
  );

  /**
   * v2.4：外出聚餐时整块换成外出卡片。
   * 这里必须 return 在「🏠 回家吃饭吗」之前：饭都不在家吃，
   * 再问他回不回家、再给点菜入口，是这一版明确要消灭的误导。
   */
  if (slotSetting.dineOut) {
    return (
      <View style={styles.board}>
        <DineOutCard
          mealDate={mealDate}
          mealType={mealType}
          venueName={slotSetting.venueName}
          dineOutNote={slotSetting.dineOutNote}
        />
      </View>
    );
  }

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
          isChef={false}
          readOnly={slotEnded}
          // T-049 P0-1：仅在「未改为不回」时折叠表态区；锁单后改了「这顿不回」菜仍保留，
          // 必须保留「改回回家吃」入口，避免把食客永久困死在 NOT_DINING。
          alreadyOrdered={myOrderedInSlot && myStatus !== 'NOT_DINING'}
          awayFromChef={awayFromChef}
          busy={attendanceBusy}
          myServeTime={myServeTime}
          suggestedServeTime={suggestedServeTime}
          serveTimeOptions={QUICK_SERVE_TIMES_BY_MEAL[mealType]}
          // P1-2：餐次已结束就不再提供改时间入口，否则点开必撞 E4013
          onEditServeTime={slotEnded ? undefined : handleSetServeTime}
          serveTimeBusy={serveTimeBusy}
          // P1-3：已开火 → 主动显示「时间锁定」禁用胶囊，不等用户点完才报错
          serveTimeLocked={order?.status === 'APPROVED'}
          onSetStatus={handleSetAttendance}
        />
      )}

      {order ? (
        <OrderFullCard
          order={order}
          userId={userId}
          dishes={dishes}
          chefName={chefName}
          slotEnded={slotEnded}
          // 上方 MealAttendancePanel 已经展示「🏠 回家吃 · N人」
          hideDinersCount
        />
      ) : slotEnded ? (
        <Card padding={space.md} style={styles.mealCard}>
          <Text style={styles.mealEmptyTitle}>{mealLabel}已过点餐时间</Text>
          <Text style={[typography.caption, styles.muted]}>
            {endedReason === 'COMPLETED'
              ? '这一餐已经吃完收尾了，看看下一餐想吃点什么。'
              : `${MEAL_TYPE_LABELS[mealType]}截单时间是 ${MEAL_CUTOFF_TIMES[mealType]}，下次记得早点说。`}
          </Text>
          <Button label="去点下一餐" size="md" fullWidth onPress={onGoNextMeal} />
        </Card>
      ) : null}

      {/*
        T-042：未表态时不再叠一张解释卡。
        正上方 `MealAttendancePanel` 已经直接问「本餐回家吃饭吗？」并给出两颗按钮，
        再挂一段「确认回家吃即可点菜」的固定提示只是重复信息。
      */}
      {!slotEnded && myStatus === 'DINING' && order === null ? (
        /* 吸底已经固定展示「🍽️ 为这一餐点菜」主按钮，这里只留插画 + 标题，避免双主按钮 */
        <EmptyState
          illustration="empty-orders"
          title={`${mealLabel}还没开单`}
          illustrationWidth={140}
        />
      ) : null}
    </View>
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
  mealCard: {
    gap: space.sm,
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
  footerStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: space.md,
    paddingVertical: 10,
    borderRadius: radius.control,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
  },
  footerStatusText: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.inkSoft,
  },
});
