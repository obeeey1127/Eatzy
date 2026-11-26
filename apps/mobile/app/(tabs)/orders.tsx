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
import {
  MEAL_CUTOFF_TIMES,
  MEAL_TYPES,
  MEAL_TYPE_LABELS,
  QUICK_SERVE_TIMES_BY_MEAL,
  type AttendanceStatus,
  type DishSummary,
  type MealOrder,
  type MealType,
} from '@eatzy/shared';

import {
  Button,
  Card,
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
import { myExpectedServeTime } from '../../src/services/meal-plan';
import {
  selectChefMenu,
  selectCurrentChef,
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
   * 需求 5 + T-041 P2-1：跨过 0 点后 `today` 会往后滚一天。
   * 同步把过期视角钳回新今天，并对账清空绑定在昨天的旧购物车草稿，避免菜单里误弹「换了餐次」。
   */
  useEffect(() => {
    setSelectedDate((prev) => (prev < today ? today : prev));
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

  const handleSetAttendance = async (mealType: MealType, status: AttendanceStatus) => {
    const { order, myItems } = attendanceContext(mealType);
    const needsWithdrawConfirm =
      myItems.length > 0 || (order !== null && order.status !== 'OPEN');
    if (status !== 'NOT_DINING' || !needsWithdrawConfirm) {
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
  const footerStatus =
    myStatus !== 'DINING'
      ? null
      : selectedSlotState.ended
        ? '这一餐已经结束'
        : selectedOrder?.status === 'APPROVED'
          ? '🔥 大厨已开火，无法再加菜'
          : selectedOrder?.status === 'LOCKED'
            ? '🔒 大厨已锁单，不能再加菜'
            : null;

  return (
    <View style={styles.screenWrap}>
      <TabScaffold
        title="三餐"
        subtitle={scheduledCount > 0 ? `今天已安排 ${scheduledCount} 餐` : '挑一餐点几道想吃的'}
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
                // 需求 4：按钮直接点名「为哪一餐点菜 / 给哪一餐加菜」
                label={isAppendHere ? `＋ 给${slotLabel}加菜` : `🍽️ 为${slotLabel}点菜`}
                size="lg"
                fullWidth
                onPress={() => openSheet('MENU')}
              />
            )
          ) : footerStatus ? (
            <View style={styles.footerStatus}>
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
                onSetAttendance={(status) => handleSetAttendance(option.key, status)}
                onOpenDetail={(orderId) =>
                  router.push({ pathname: '/order/[orderId]', params: { orderId } })
                }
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
                onOpenMenu={() => openSheet('MENU')}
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
        onClose={() => setSheetView(null)}
        mealDate={selectedDate}
        mealType={selectedMeal}
        existingOrder={selectedOrder}
        slotEnded={selectedSlotState.ended}
        onSubmitted={(_orderId, meta) => {
          // 需求 5：关 Sheet 留在三餐页，直接看到刚更新 / 刚创建的当前餐次卡片；
          // 优先取真实提交时的餐次槽位与服务端/store 返回的 appendedToExisting（T-039B P3-2/P3-3）
          setSheetView(null);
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
  onOpenDetail: (orderId: string) => void;
  onGoNextMeal: () => void;
  onOpenMenu: () => void;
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
  onOpenMenu,
}: MealBoardProps) {
  const mealLabel = mealSlotLabel(mealDate, mealType);
  const slot = useAppStore((state) => selectSlotAttendance(state, mealDate, mealType));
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
          onOpenDetail={onOpenDetail}
        />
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

      {/* 需求 2 + T-041 P2-2：只有「还没表态」才提醒确认回家吃饭；
          已锁单/已开火时准确说明确认仅更新人数，避免许诺「即可点菜」却点不了 */}
      {!slotEnded && myStatus === 'UNCONFIRMED' ? (
        <Card tone="wash" padding={space.sm} style={styles.hintCard}>
          <Text style={[typography.caption, styles.hintText]}>
            {order === null || order.status === 'OPEN'
              ? '确认回家吃饭即可点菜 · 现在只显示本餐已点的菜与进度'
              : order.status === 'APPROVED'
                ? '大厨已开火，现在确认回家吃饭仅更新本餐人数'
                : '大厨已锁单备菜，现在确认回家吃饭仅更新本餐人数'}
          </Text>
        </Card>
      ) : null}

      {!slotEnded && myStatus === 'DINING' && order === null ? (
        <EmptyState
          illustration="empty-orders"
          title={`${mealLabel}还没开单`}
          description="点一道想吃的，大厨就会收到这顿饭的拼单。"
          actionLabel={`🍽️ 为${mealLabel}点菜`}
          onAction={onOpenMenu}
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
  hintCard: {
    gap: 2,
  },
  hintText: {
    color: colors.inkSoft,
  },
  // 吸底「不能点菜」的状态行：替代按钮，避免误以为还能加菜
  footerStatus: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.md,
    paddingVertical: 10,
    borderRadius: radius.pill,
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
