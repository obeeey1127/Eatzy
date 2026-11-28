/**
 * P22 厨房烹饪视图（严格按 docs/02 §6.4 厨房模式规范实现）。
 *
 * 这里的每个尺寸都是「灶台前看得清、手上有油也不会点错」换来的：
 *  - 屏幕常亮（expo-keep-awake）+ 顶部「屏幕常亮」徽标，让人知道屏幕不会自己黑；
 *  - 禁用手势返回，左上角自定义返回必须二次确认；安卓物理返回键同样拦截；
 *  - 正文 22pt / 行高 34，底部按钮 ≥56pt；
 *  - 历史踩坑置顶朱砂警示框，做法笔记 + 一键跳外部教学视频；
 *  - 「这道完成」→ P22-1 快捷复盘（可跳过）→ 复盘追加进时间线并刷新置顶心得。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
// 屏幕常亮是静态 import：`expo-keep-awake` 由 expo 核心打包，缺它会连本页都加载不了；
// 它自己的 `activateKeepAwakeAsync().catch()` 已做降级，这里不需要再包一层。
import { useKeepAwake } from 'expo-keep-awake';
import {
  Alert,
  Animated,
  BackHandler,
  Linking,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  Vibration,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  AlertTriangle,
  Camera,
  Check,
  ChefHat,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Flame,
  PartyPopper,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Sun,
  Timer,
  Tv,
  Undo2,
  Utensils,
  X,
} from 'lucide-react-native';
import {
  EXTERNAL_LINK_PLATFORM_LABELS,
  KITCHEN_TIMER_PRESET_MINUTES,
  type DishDetail,
  type OrderItem,
} from '@eatzy/shared';

import {
  BottomSheet,
  Button,
  Card,
  DietaryAlertBar,
  DiningMetaBar,
  EmptyState,
  MealPhotoUploadBody,
} from '../../../src/components';
import { mealSlotLabel } from '../../../src/services/mock-data';
import {
  selectMyDishes,
  selectOrderById,
  selectSlotAttendance,
  useAppStore,
} from '../../../src/store/useAppStore';
import {
  colors,
  fonts,
  hairline,
  kitchen,
  kitchenTypography,
  radius,
  space,
  touch,
} from '../../../src/theme/tokens';

interface CookTimer {
  id: string;
  label: string;
  totalSec: number;
  remainingSec: number;
  running: boolean;
  finished: boolean;
}

let cookTimerSeq = 0;

/** 灶台上同时开 3 个已经够用（炖锅 / 汤 / 电饭煲），再多反而容易看错 */
const MAX_COOK_TIMERS = 3;

function formatClock(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60)
    .toString()
    .padStart(2, '0');
  const seconds = (totalSeconds % 60).toString().padStart(2, '0');
  return `${minutes}:${seconds}`;
}

function formatAmount(amount: number | null, unit: string | null): string {
  if (amount === null) {
    return unit ?? '适量';
  }
  const pretty = Number.isInteger(amount)
    ? String(amount)
    : String(Math.round(amount * 100) / 100);
  return unit ? `${pretty} ${unit}` : pretty;
}

export default function KitchenCookScreen() {
  // §6.4：厨房模式屏幕常亮
  useKeepAwake();

  const router = useRouter();
  const params = useLocalSearchParams<{ orderId?: string }>();
  const orderId = params.orderId ?? '';

  const order = useAppStore((state) => selectOrderById(state, orderId));
  /**
   * v2.4 忌口提醒：直接读 O18 下发到本餐 slot 的 `dietaryAlerts`。
   * 独立 selector + 空值兜底，避免 order 还没回来时整页崩掉。
   */
  const slotAttendance = useAppStore((state) =>
    order ? selectSlotAttendance(state, order.mealDate, order.mealType) : null,
  );
  const myDishes = useAppStore(selectMyDishes);
  const dishDetails = useAppStore((state) => state.dishDetails);
  const loadDishDetail = useAppStore((state) => state.loadDishDetail);
  const loadOrderDetail = useAppStore((state) => state.loadOrderDetail);
  const createOrderReview = useAppStore((state) => state.createOrderReview);
  const completeOrder = useAppStore((state) => state.completeOrder);
  const showToast = useAppStore((state) => state.showToast);

  const [index, setIndex] = useState(0);
  const [doneItemIds, setDoneItemIds] = useState<string[]>([]);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewText, setReviewText] = useState('');
  const [saving, setSaving] = useState(false);
  const [wishPromptNames, setWishPromptNames] = useState<string[]>([]);
  const [elapsed, setElapsed] = useState(0);
  const [running, setRunning] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [timers, setTimers] = useState<CookTimer[]>([]);
  /**
   * v2.4 终审 P0-2：出餐后的三个可选步骤共用**一个** `BottomSheet`，
   * 用它自己的状态机切换内部视图（`null` = 不开）：
   *   WISHES（心愿菜收库）→ DONE_PROMPT（出餐完成提示）→ PHOTO（拍一张成品照）。
   * 全程零 dismiss + present，iOS 不会因为「同 tick 关 A 开 B」而把第二个 Modal 丢掉。
   */
  const [postCookStep, setPostCookStep] = useState<null | 'WISHES' | 'DONE_PROMPT' | 'PHOTO'>(
    null,
  );
  const [customTimerOpen, setCustomTimerOpen] = useState(false);
  const [customMinutes, setCustomMinutes] = useState('15');
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const vibratedTimerIdsRef = useRef<Set<string>>(new Set());
  const dishFade = useRef(new Animated.Value(1)).current;
  const dishSlide = useRef(new Animated.Value(0)).current;
  const prevIndexRef = useRef(0);

  /** 只有「已同意 / 已微调」的菜才会进厨房，驳回的不做 */
  const cookItems = useMemo<OrderItem[]>(() => {
    if (!order) {
      return [];
    }
    return order.items.filter(
      (item) => item.status === 'CONFIRMED' || item.status === 'ADJUSTED',
    );
  }, [order]);

  const acceptedWishes = useMemo(
    () => (order?.wishRequests ?? []).filter((wish) => wish.status === 'ACCEPTED'),
    [order],
  );
  const wishOnlyMode = cookItems.length === 0 && acceptedWishes.length > 0;
  const safeIndex = cookItems.length === 0 ? 0 : Math.min(index, cookItems.length - 1);
  const current = cookItems[safeIndex] ?? null;

  // 切菜时顺滑的水平滑动过渡动画 + 支持手势左右滑切上一道/下一道
  useEffect(() => {
    const prev = prevIndexRef.current;
    if (prev === safeIndex) {
      return;
    }
    const dir = safeIndex > prev ? 1 : -1;
    prevIndexRef.current = safeIndex;
    dishSlide.setValue(dir * 28);
    dishFade.setValue(0.35);
    Animated.parallel([
      Animated.spring(dishSlide, {
        toValue: 0,
        tension: 120,
        friction: 16,
        useNativeDriver: true,
      }),
      Animated.timing(dishFade, {
        toValue: 1,
        duration: 180,
        useNativeDriver: true,
      }),
    ]).start();
  }, [dishFade, dishSlide, safeIndex]);

  const cookLenRef = useRef(cookItems.length);
  cookLenRef.current = cookItems.length;
  const safeIndexRef = useRef(safeIndex);
  safeIndexRef.current = safeIndex;

  const dishSwipeResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, gesture) =>
          cookLenRef.current >= 2 &&
          Math.abs(gesture.dx) > 26 &&
          Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.5,
        onPanResponderRelease: (_evt, gesture) => {
          if (gesture.dx < -40 && safeIndexRef.current < cookLenRef.current - 1) {
            setIndex((val) => Math.min(cookLenRef.current - 1, val + 1));
          } else if (gesture.dx > 40 && safeIndexRef.current > 0) {
            setIndex((val) => Math.max(0, val - 1));
          }
        },
      }),
    [],
  );

  const detailById = useMemo(() => {
    const map = new Map<string, DishDetail>();
    for (const detail of dishDetails) {
      map.set(detail.id, detail);
    }
    return map;
  }, [dishDetails]);

  const currentDetail = current ? detailById.get(current.dishId) ?? null : null;

  useEffect(() => {
    void loadOrderDetail(orderId);
  }, [orderId, loadOrderDetail]);

  // 当前这道菜的详情（配料 / 做法 / 历史心得）按需拉
  useEffect(() => {
    if (current) {
      void loadDishDetail(current.dishId);
    }
  }, [current, loadDishDetail]);

  // 计时器：开始/暂停/重置
  useEffect(() => {
    if (!running) {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      return;
    }
    timerRef.current = setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [running]);

  const hasRunningCountdown = timers.some((timer) => timer.running && timer.remainingSec > 0);
  useEffect(() => {
    if (!hasRunningCountdown) {
      if (countdownRef.current) {
        clearInterval(countdownRef.current);
        countdownRef.current = null;
      }
      return;
    }
    countdownRef.current = setInterval(() => {
      setTimers((prev) =>
        prev.map((timer) => {
          if (!timer.running) {
            return timer;
          }
          if (timer.remainingSec <= 1) {
            return { ...timer, remainingSec: 0, running: false, finished: true };
          }
          return { ...timer, remainingSec: timer.remainingSec - 1 };
        }),
      );
    }, 1000);
    return () => {
      if (countdownRef.current) {
        clearInterval(countdownRef.current);
        countdownRef.current = null;
      }
    };
  }, [hasRunningCountdown]);

  // 倒计时走完时震动一次提醒大厨看锅（Web 不调 Vibration）
  useEffect(() => {
    for (const timer of timers) {
      if (timer.finished && !vibratedTimerIdsRef.current.has(timer.id)) {
        vibratedTimerIdsRef.current.add(timer.id);
        // v2.3.1：Vibration 在部分 Web / 模拟器环境里会抛「no vibration API」，
        // 提醒只是锦上添花，绝不能让它把厨房页弄崩
        if (Platform.OS !== 'web') {
          try {
            Vibration.vibrate([0, 400, 200, 400, 200, 600]);
          } catch {
            // 无振动器 / 权限受限：静默跳过
          }
        }
      }
    }
  }, [timers]);

  /**
   * v2.3.1：一键清空所有正在跑的计时（完成出餐时必须调）。
   *
   * 之前「完成出餐」只调 `completeOrder`，多路倒计时还在 setInterval 里倒数：
   * 弹出的「心愿菜收入菜库」弹窗挡在页面上，后台两个倒计时继续走、到点继续震动，
   * 大厨会以为还有菜没出锅。这里把 interval、计时状态、已震动标记一起清干净。
   */
  const stopAllTimers = () => {
    if (countdownRef.current) {
      clearInterval(countdownRef.current);
      countdownRef.current = null;
    }
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setRunning(false);
    setTimers([]);
    vibratedTimerIdsRef.current.clear();
    try {
      Vibration.cancel();
    } catch {
      // 同上：振动器不可用时静默
    }
  };

  const addCountdownTimer = (minutes: number) => {
    const clamped = Math.max(1, Math.min(120, Math.round(minutes)));
    if (timers.length >= MAX_COOK_TIMERS) {
      showToast(`最多同时开 ${MAX_COOK_TIMERS} 个倒计时，先关掉一个不用的`, 'warn');
      return;
    }
    cookTimerSeq += 1;
    const totalSec = clamped * 60;
    const label = current?.dishName ?? acceptedWishes[0]?.dishName ?? '炖煮计时';
    setTimers((prev) => [
      ...prev,
      {
        id: `timer-${cookTimerSeq}`,
        label,
        totalSec,
        remainingSec: totalSec,
        running: true,
        finished: false,
      },
    ]);
  };

  const confirmLeave = () => {
    Alert.alert('离开厨房模式？', '已开的倒计时会全部停掉，确定先离开厨房模式吗？', [
      { text: '继续做菜', style: 'cancel' },
      {
        text: '先离开',
        style: 'destructive',
        onPress: () => {
          stopAllTimers();
          router.back();
        },
      },
    ]);
  };

  // 安卓物理返回键同样要二次确认，避免手上沾水误触退出
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      confirmLeave();
      return true;
    });
    return () => subscription.remove();
  });

  /**
   * 「标为已出锅」：1 键标绿 + 自动跳到下一道还没出锅的菜。
   * 写复盘走单独的「记心得」，两件事解耦——炖手菜出锅时绝不能被弹窗硬卡住。
   */
  const markDoneAndAdvance = (announce: boolean) => {
    if (!current || doneItemIds.includes(current.id)) {
      return;
    }
    const nextDone = [...doneItemIds, current.id];
    setDoneItemIds(nextDone);
    if (announce) {
      showToast(`「${current.dishName}」已出锅`, 'success');
    }
    // 优先往后找，到尾了再回头找前面漏掉的，最后一道也不强跳
    const nextUnfinished = cookItems.findIndex(
      (item, idx) => idx > safeIndex && !nextDone.includes(item.id),
    );
    const fallbackUnfinished =
      nextUnfinished >= 0
        ? nextUnfinished
        : cookItems.findIndex((item) => !nextDone.includes(item.id));
    if (fallbackUnfinished >= 0) {
      setIndex(fallbackUnfinished);
    }
  };

  const toggleDoneCurrent = () => {
    if (!current) {
      return;
    }
    // 再点一次 = 撤销出锅，留在原地让人看清楚撤的是哪道
    if (doneItemIds.includes(current.id)) {
      setDoneItemIds((state) => state.filter((id) => id !== current.id));
      showToast(`已撤销「${current.dishName}」的出锅标记`, 'info');
      return;
    }
    markDoneAndAdvance(true);
  };

  const finishReview = async (content: string | null) => {
    if (!current) {
      return;
    }
    if (content === null) {
      // 跳过也要把这道菜标为出锅：不能因为不想写字就卡住整餐
      markDoneAndAdvance(false);
      setReviewOpen(false);
      setReviewText('');
      return;
    }
    setSaving(true);
    const result = await createOrderReview(orderId, current.dishId, content);
    setSaving(false);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    markDoneAndAdvance(false);
    setReviewOpen(false);
    setReviewText('');
  };

  const finishMeal = async () => {
    const result = await completeOrder(orderId);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    // v2.3.1：这餐已经收尾，倒计时全部作废——先停表再弹任何后续弹窗
    stopAllTimers();
    // v1.5 需求 #13：本餐包含已答应的心愿菜且不在大厨菜库时，弹窗邀请一键收入大厨菜库
    const existingNames = new Set(myDishes.map((dish) => dish.name.trim().toLowerCase()));
    const uncollected = acceptedWishes
      .map((wish) => wish.dishName.trim())
      .filter((name, idx, arr) => name.length > 0 && arr.indexOf(name) === idx)
      .filter((name) => !existingNames.has(name.toLowerCase()));
    if (uncollected.length > 0) {
      setWishPromptNames(uncollected);
      setPostCookStep('WISHES');
      return;
    }
    // v2.4 Wave B：不再一口气把人踹回看板，先问一句「要不要拍张成品照」
    setPostCookStep('DONE_PROMPT');
  };

  if (!order || (cookItems.length === 0 && acceptedWishes.length === 0)) {
    return (
      <>
        <Stack.Screen options={{ gestureEnabled: false, headerShown: false }} />
        <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
          <EmptyState
            illustration="empty-orders"
            title="这一餐还没有可做的菜"
            description="先回厨房把家人的点单逐个点头，确认后才会进厨房模式。"
            actionLabel="回厨房看板"
            onAction={() => router.replace('/(tabs)/kitchen')}
          />
        </SafeAreaView>
      </>
    );
  }

  const allDone = wishOnlyMode || doneItemIds.length >= cookItems.length;
  const ingredients = currentDetail?.ingredients ?? [];
  const pinnedReview =
    currentDetail?.recentReviews.find((review) => review.reaction !== 'LIKE') ?? null;
  const pinnedTip = pinnedReview?.content ?? currentDetail?.myNotes ?? null;
  const teachingLink = currentDetail?.externalLinks[0] ?? null;
  const reviewHistory = currentDetail?.recentReviews ?? [];
  // 时间线只放「烹饪心得」（v1.5 需求 #5：做菜页不再展示食客评价口碑卡）
  const noteHistory = reviewHistory.filter(
    (review) =>
      review.authorRole !== 'DINER' &&
      review.reaction !== 'LIKE' &&
      review.id !== pinnedReview?.id,
  );
  const finishedTimers = timers.filter((timer) => timer.finished);
  const currentDone = current ? doneItemIds.includes(current.id) : false;

  return (
    <>
      {/* §6.4：厨房模式禁用手势返回，只走自定义按钮 */}
      <Stack.Screen options={{ gestureEnabled: false, headerShown: false }} />
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        {/* 顶部：返回 + 菜名 + 计时器 */}
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="返回（会二次确认）"
            onPress={confirmLeave}
            style={({ pressed }) => [styles.back, pressed ? styles.controlPressed : null]}
          >
            <ChevronLeft size={22} strokeWidth={1.9} color={colors.ink} />
          </Pressable>
          <View style={styles.headerText}>
            <View style={styles.headerTitleRow}>
              <Flame size={19} strokeWidth={1.75} color={colors.cinnabar} />
              <Text style={styles.headerTitle} numberOfLines={1}>
                {current?.dishName ?? acceptedWishes[0]?.dishName ?? '准备开火'}
                {current && current.quantity > 1 ? ` ×${current.quantity}` : ''}
              </Text>
            </View>
            <Text style={styles.headerMeta} numberOfLines={1}>
              {wishOnlyMode
                ? `${mealSlotLabel(order.mealDate, order.mealType)} · ${acceptedWishes.length} 道心愿菜`
                : `${mealSlotLabel(order.mealDate, order.mealType)} · 第 ${safeIndex + 1}/${
                    cookItems.length
                  } 道（已出锅 ${doneItemIds.length}）`}
            </Text>
          </View>
          <View style={styles.timerBox}>
            <Text style={styles.timerValue}>{formatClock(elapsed)}</Text>
            <View style={styles.timerButtons}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={running ? '暂停计时' : '开始计时'}
                onPress={() => setRunning((value) => !value)}
                style={({ pressed }) => [styles.timerButton, pressed ? styles.controlPressed : null]}
              >
                {running ? (
                  <Pause size={15} strokeWidth={1.75} color={colors.ink} />
                ) : (
                  <Play size={15} strokeWidth={1.75} color={colors.ink} />
                )}
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="重置计时"
                onPress={() => {
                  setRunning(false);
                  setElapsed(0);
                }}
                style={({ pressed }) => [styles.timerButton, pressed ? styles.controlPressed : null]}
              >
                <RotateCcw size={15} strokeWidth={1.75} color={colors.inkSoft} />
              </Pressable>
            </View>
          </View>
        </View>

        <View style={styles.awakeBar}>
          <View style={styles.awakeBadge}>
            <Sun size={14} strokeWidth={1.75} color={colors.amber} />
            <Text style={styles.awakeText}>屏幕常亮</Text>
          </View>
          <Text style={styles.awakeHint}>做菜不熄屏 · 切菜不停倒计时</Text>
        </View>

        {/* v2.4：本餐有人有常驻忌口时，灶台前先看到这句；没忌口时完全不渲染 */}
        {slotAttendance?.dietaryAlerts?.hasAlerts ? (
          <View style={styles.dietaryWrap}>
            <DietaryAlertBar alerts={slotAttendance.dietaryAlerts} large />
          </View>
        ) : null}

        {/* 到点高亮告警横幅：不依赖系统声音，看一眼就注意到 */}
        {finishedTimers.map((timer) => (
          <View key={timer.id} style={styles.timerAlert}>
            <Clock size={17} strokeWidth={1.75} color={colors.onCinnabar} />
            <Text style={styles.timerAlertText}>
              「{timer.label}」时间到！注意关火看锅
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setTimers((prev) => prev.filter((item) => item.id !== timer.id))}
              style={styles.timerAlertBtn}
            >
              <Text style={styles.timerAlertBtnText}>知道了</Text>
            </Pressable>
          </View>
        ))}

        {/* 快捷炖煮倒计时条（切菜不重置，最多 3 路并行） */}
        <View style={styles.countdownSection}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.countdownPresets}
          >
            <View style={styles.countdownTitleRow}>
              <Timer size={14} strokeWidth={1.75} color={colors.inkMuted} />
              <Text style={styles.countdownTitle}>倒计时</Text>
            </View>
            {KITCHEN_TIMER_PRESET_MINUTES.map((min) => (
              <Pressable
                key={min}
                accessibilityRole="button"
                disabled={timers.length >= MAX_COOK_TIMERS}
                onPress={() => addCountdownTimer(min)}
                style={[
                  styles.presetChip,
                  timers.length >= MAX_COOK_TIMERS ? styles.presetChipDisabled : null,
                ]}
              >
                <Text
                  style={[
                    styles.presetChipText,
                    timers.length >= MAX_COOK_TIMERS ? styles.presetChipTextDisabled : null,
                  ]}
                >
                  {min}分
                </Text>
              </Pressable>
            ))}
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setCustomMinutes('15');
                setCustomTimerOpen(true);
              }}
              style={[styles.presetChip, styles.presetChipCustom]}
            >
              <Plus size={13} strokeWidth={2} color={colors.cinnabar} />
              <Text style={[styles.presetChipText, styles.presetChipCustomText]}>自定义</Text>
            </Pressable>
          </ScrollView>

          {timers.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.activeTimersRow}
            >
              {timers.map((timer) => (
                <View
                  key={timer.id}
                  style={[
                    styles.timerCard,
                    timer.finished ? styles.timerCardFinished : null,
                  ]}
                >
                  <View style={styles.timerCardInfo}>
                    <Text style={styles.timerCardLabel} numberOfLines={1}>
                      {timer.label}
                    </Text>
                    <Text
                      style={[
                        styles.timerCardClock,
                        timer.finished ? styles.timerCardClockDone : null,
                      ]}
                    >
                      {timer.finished ? '00:00' : formatClock(timer.remainingSec)}
                    </Text>
                  </View>
                  {!timer.finished ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={timer.running ? '暂停倒计时' : '继续倒计时'}
                      onPress={() =>
                        setTimers((prev) =>
                          prev.map((item) =>
                            item.id === timer.id ? { ...item, running: !item.running } : item,
                          ),
                        )
                      }
                      style={styles.timerCardBtn}
                    >
                      {timer.running ? (
                        <Pause size={14} strokeWidth={1.75} color={colors.ink} />
                      ) : (
                        <Play size={14} strokeWidth={1.75} color={colors.ink} />
                      )}
                    </Pressable>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="增加 1 分钟"
                    onPress={() =>
                      setTimers((prev) =>
                        prev.map((item) =>
                          item.id === timer.id
                            ? {
                                ...item,
                                remainingSec: item.remainingSec + 60,
                                totalSec: Math.max(item.totalSec, item.remainingSec + 60),
                                finished: false,
                                running: true,
                              }
                            : item,
                        ),
                      )
                    }
                    style={styles.timerCardBtn}
                  >
                    <Text style={styles.timerCardBtnText}>+1分</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="关闭倒计时"
                    onPress={() =>
                      setTimers((prev) => prev.filter((item) => item.id !== timer.id))
                    }
                    style={styles.timerCardBtn}
                  >
                    <X size={14} strokeWidth={1.75} color={colors.inkSoft} />
                  </Pressable>
                </View>
              ))}
            </ScrollView>
          ) : null}
        </View>

        {/* 菜品快捷切换条 */}
        {cookItems.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.switcherContent}
            style={styles.switcher}
          >
            {cookItems.map((item, itemIndex) => {
              const active = itemIndex === safeIndex;
              const done = doneItemIds.includes(item.id);
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => setIndex(itemIndex)}
                  style={[
                    styles.switchChip,
                    active ? styles.switchChipActive : done ? styles.switchChipDone : null,
                  ]}
                >
                  {done ? (
                    <Check
                      size={14}
                      strokeWidth={2.2}
                      color={active ? colors.onCinnabar : colors.moss}
                    />
                  ) : null}
                  <Text
                    style={[
                      styles.switchText,
                      active ? styles.switchTextActive : done ? styles.switchTextDone : null,
                    ]}
                    numberOfLines={1}
                  >
                    {item.dishName}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        <View style={styles.bodyScroll} {...dishSwipeResponder.panHandlers}>
          <ScrollView
            style={styles.bodyScroll}
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
          >
            <Animated.View
              style={[
                styles.animatedDishBody,
                { opacity: dishFade, transform: [{ translateX: dishSlide }] },
              ]}
            >
              <DiningMetaBar
                dinersCount={order.dinersCount}
                expectedServeTime={order.expectedServeTime}
                tasteTags={order.tasteTags}
              />

              {acceptedWishes.length > 0 ? (
                <Card tone="wash" padding={space.md} style={styles.wishReminder}>
                  <View style={styles.sectionTitleRow}>
                    <Sparkles size={17} strokeWidth={1.75} color={colors.cinnabar} />
                    <Text style={styles.wishTitle}>已答应的心愿菜（别忘了顺手做上）</Text>
                  </View>
                  {acceptedWishes.map((wish) => (
                    <Text key={wish.id} style={kitchenTypography.body}>
                      · {wish.dishName}（{wish.requesterName}）
                      {wish.remark ? ` · ${wish.remark}` : ''}
                    </Text>
                  ))}
                </Card>
              ) : null}

              {current ? (
                <>
                  {/* 置顶朱砂警示框：上次踩坑 */}
                  {pinnedTip ? (
                    <View style={styles.warnBox}>
                      <View style={styles.sectionTitleRow}>
                        <AlertTriangle size={17} strokeWidth={1.75} color={colors.cinnabar} />
                        <Text style={styles.warnLabel}>上次踩坑 / 历史心得</Text>
                      </View>
                      <Text style={styles.warnBody}>{pinnedTip}</Text>
                    </View>
                  ) : null}

                  {/* v1.5 需求 #5：做菜页无需配料打勾，只读展示清爽配料表 */}
                  {ingredients.length > 0 ? (
                    <Card padding={space.md} style={styles.section}>
                      <View style={styles.sectionTitleRow}>
                        <Utensils size={17} strokeWidth={1.75} color={colors.ink} />
                        <Text style={styles.sectionTitle}>配料表</Text>
                      </View>
                      {ingredients.map((ingredient, ingIndex) => (
                        <View
                          key={ingredient.id}
                          style={[
                            styles.ingredientRow,
                            ingIndex === ingredients.length - 1 ? styles.rowLast : null,
                          ]}
                        >
                          <Text style={[kitchenTypography.body, styles.ingredientName]}>
                            {ingredient.displayName}
                          </Text>
                          <Text style={[kitchenTypography.body, styles.ingredientAmount]}>
                            {formatAmount(ingredient.amount, ingredient.unit)}
                          </Text>
                        </View>
                      ))}
                    </Card>
                  ) : null}

                  <Card padding={space.md} style={styles.section}>
                    <View style={styles.sectionTitleRow}>
                      <ChefHat size={17} strokeWidth={1.75} color={colors.ink} />
                      <Text style={styles.sectionTitle}>做法</Text>
                    </View>
                    <Text style={kitchenTypography.body}>
                      {currentDetail?.myNotes?.trim().length
                        ? currentDetail.myNotes
                        : '这道菜还没写做法笔记。做完之后在复盘里写一句，下次就顺手了。'}
                    </Text>
                    {teachingLink ? (
                      <Button
                        label={`看${EXTERNAL_LINK_PLATFORM_LABELS[teachingLink.platform]}教学`}
                        leftIcon={<Tv size={18} strokeWidth={1.75} color={colors.ink} />}
                        variant="secondary"
                        size="lg"
                        fullWidth
                        style={styles.kitchenButton}
                        onPress={() => {
                          void Linking.openURL(teachingLink.url).catch(() =>
                            showToast('没能打开链接，可以复制到浏览器试试', 'warn'),
                          );
                        }}
                      />
                    ) : null}
                  </Card>

                  {noteHistory.length > 0 ? (
                    <Card padding={space.md} style={styles.section}>
                      <View style={styles.sectionTitleRow}>
                        <FileText size={17} strokeWidth={1.75} color={colors.ink} />
                        <Text style={styles.sectionTitle}>复盘时间线</Text>
                      </View>
                      {noteHistory.slice(0, 4).map((review) => (
                        <View key={review.id} style={styles.reviewRow}>
                          <Text style={kitchenTypography.caption}>
                            {review.authorName} · {review.createdAt.slice(0, 10)}
                          </Text>
                          <Text style={kitchenTypography.body}>{review.content}</Text>
                        </View>
                      ))}
                    </Card>
                  ) : null}
                </>
              ) : null}

              {allDone ? (
                <Card tone="moss" padding={space.md} style={styles.section}>
                  <View style={styles.sectionTitleRow}>
                    <PartyPopper size={19} strokeWidth={1.75} color={colors.moss} />
                    <Text style={styles.doneTitle}>本餐全部做完了</Text>
                  </View>
                  <Text style={kitchenTypography.body}>
                    通知家人开饭吧。本餐卡片会在看板保留到今晚 24 点，次日 0 点后自动归档到餐次记录。
                  </Text>
                </Card>
              ) : null}
            </Animated.View>
          </ScrollView>
        </View>

        {/* 底部防误触大按钮（≥56pt，间距 ≥12pt）；切菜绝不清零倒计时 */}
        {allDone ? (
          <View style={styles.actionBar}>
            <Button
              label="通知家人开饭啦"
              leftIcon={<PartyPopper size={18} strokeWidth={1.75} color={colors.onCinnabar} />}
              size="lg"
              fullWidth
              style={styles.kitchenButton}
              onPress={() => {
                void finishMeal();
              }}
            />
            {cookItems.length > 0 ? (
              <Button
                label="还有菜没出锅？回去继续"
                leftIcon={<Undo2 size={15} strokeWidth={1.75} color={colors.cinnabar} />}
                variant="ghost"
                size="sm"
                onPress={() => {
                  const pendingIndex = cookItems.findIndex(
                    (item) => !doneItemIds.includes(item.id),
                  );
                  if (pendingIndex >= 0) {
                    setIndex(pendingIndex);
                  }
                }}
              />
            ) : null}
          </View>
        ) : cookItems.length > 0 && current ? (
          <View style={styles.actionBar}>
            <View style={styles.actionRow}>
              <Button
                label="上一道"
                leftIcon={<ChevronLeft size={18} strokeWidth={1.75} color={colors.ink} />}
                variant="secondary"
                size="md"
                disabled={safeIndex === 0}
                onPress={() => setIndex((value) => Math.max(0, value - 1))}
                style={[styles.actionSide, styles.kitchenButton]}
              />
              <Button
                variant="secondary"
                size="md"
                disabled={safeIndex >= cookItems.length - 1}
                onPress={() => setIndex((value) => Math.min(cookItems.length - 1, value + 1))}
                style={[styles.actionSide, styles.kitchenButton]}
                accessibilityLabel="下一道"
              >
                <View style={styles.nextBtnContent}>
                  <Text style={styles.nextBtnLabel}>下一道</Text>
                  <ChevronRight size={18} strokeWidth={1.75} color={colors.ink} />
                </View>
              </Button>
            </View>
            <View style={styles.actionRow}>
              <Button
                label="记心得"
                leftIcon={<FileText size={17} strokeWidth={1.75} color={colors.ink} />}
                variant="secondary"
                size="lg"
                onPress={() => setReviewOpen(true)}
                style={[styles.actionSide, styles.kitchenButton]}
              />
              <Button
                label={currentDone ? '已出锅（撤回）' : '标为已出锅'}
                leftIcon={
                  <Check
                    size={18}
                    strokeWidth={2}
                    color={currentDone ? colors.ink : colors.onCinnabar}
                  />
                }
                variant={currentDone ? 'secondary' : 'primary'}
                size="lg"
                onPress={toggleDoneCurrent}
                style={[styles.actionPrimary, styles.kitchenButton]}
              />
            </View>
          </View>
        ) : null}

        <BottomSheet
          visible={customTimerOpen}
          onClose={() => setCustomTimerOpen(false)}
          title="自定义炖煮倒计时"
          subtitle="输入分钟数（1~120 分钟），切菜时会在后台继续计时"
          footer={
            <>
              <Button
                label="开始倒计时"
                size="lg"
                fullWidth
                onPress={() => {
                  const mins = Number.parseInt(customMinutes.trim(), 10);
                  if (!Number.isFinite(mins) || mins < 1 || mins > 120) {
                    showToast('请填 1~120 之间的分钟数', 'warn');
                    return;
                  }
                  setCustomTimerOpen(false);
                  addCountdownTimer(mins);
                }}
              />
              <Button
                label="先不开"
                variant="ghost"
                size="sm"
                onPress={() => setCustomTimerOpen(false)}
              />
            </>
          }
        >
          <TextInput
            value={customMinutes}
            onChangeText={setCustomMinutes}
            keyboardType="number-pad"
            placeholder="分钟数，例如 25"
            placeholderTextColor={colors.inkMuted}
            maxLength={3}
            style={styles.customInput}
          />
        </BottomSheet>

        <BottomSheet
          visible={reviewOpen}
          onClose={() => setReviewOpen(false)}
          title="这道菜做得怎么样？"
          subtitle="写一句就行，下次做同一道菜时会置顶提醒你"
          footer={
            <>
              <Button
                label="保存复盘"
                size="lg"
                fullWidth
                loading={saving}
                onPress={() => {
                  const content = reviewText.trim();
                  if (content.length === 0) {
                    showToast('写一句也行，比如「冰糖小火 80 秒刚好」', 'warn');
                    return;
                  }
                  void finishReview(content);
                }}
              />
              <Button
                label="跳过，直接下一道"
                variant="ghost"
                size="md"
                onPress={() => {
                  void finishReview(null);
                }}
              />
            </>
          }
        >
          <TextInput
            value={reviewText}
            onChangeText={setReviewText}
            placeholder="比如：冰糖小火 80 秒刚好，糖色别炒过头"
            placeholderTextColor={colors.inkMuted}
            maxLength={2000}
            multiline
            style={styles.reviewInput}
          />
          <Text style={styles.reviewHint}>
            复盘会追加进这道菜的时间线，不会覆盖以前的记录。
          </Text>
        </BottomSheet>

        {/*
          v2.4 终审 P0-2：出餐后的三个可选步骤（心愿菜收库 → 出餐完成提示 → 拍一张成品照）
          **共用同一个 `<BottomSheet>`**，靠 `postCookStep` 只切换内部视图。

          为什么不能各挂一个 `<BottomSheet>`：每个 BottomSheet 底层都是一个 RN `<Modal>`。
          iOS 的 UIKit 不允许同一个 tick 里 dismiss 一个 Modal 又 present 另一个，
          第二个会被直接丢弃——表现就是「点拍一张毫无反应」、整页卡在上一层的残影里（必现）。
          只切内容不 dismiss/present，从根本上免疫；与 `MealSlotSettingsSheet` 同一范式。
        */}
        <BottomSheet
          visible={postCookStep !== null}
          onClose={() => {
            if (postCookStep === 'WISHES') {
              // 收库是可选步骤：关掉它就往下走出餐打卡，而不是把人踹回看板
              setWishPromptNames([]);
              setPostCookStep('DONE_PROMPT');
              return;
            }
            // 拍完 / 关掉都直接回厨房：做完饭的人不该还停在常亮做菜页
            setPostCookStep(null);
            router.replace('/(tabs)/kitchen');
          }}
          title={
            postCookStep === 'WISHES'
              ? '把刚做完的心愿菜收入菜库？'
              : postCookStep === 'PHOTO'
                ? '拍一张出锅实拍'
                : '出餐完成'
          }
          subtitle={
            postCookStep === 'WISHES'
              ? '心愿菜做成功了，收进你的菜库后，家人以后就能直接点到它'
              : postCookStep === 'PHOTO'
                ? `${mealSlotLabel(order.mealDate, order.mealType)} · 拍完自动回厨房看板`
                : `${mealSlotLabel(order.mealDate, order.mealType)}已经收尾，家人会收到开饭通知`
          }
          // 只有「出餐完成提示」是短内容；心愿菜列表与拍照表单都需要可滚
          scrollable={postCookStep !== 'DONE_PROMPT'}
          footer={
            postCookStep === 'WISHES' ? (
              <Button
                label="先不加"
                variant="ghost"
                size="md"
                fullWidth
                onPress={() => {
                  setWishPromptNames([]);
                  setPostCookStep('DONE_PROMPT');
                }}
              />
            ) : postCookStep === 'DONE_PROMPT' ? (
              <>
                <Button
                  label="拍一张成品照"
                  leftIcon={<Camera size={18} strokeWidth={1.75} color={colors.onCinnabar} />}
                  size="lg"
                  fullWidth
                  onPress={() => {
                    // 只切内部视图：不 dismiss、不 present，iOS 不会吞掉第二个 Modal
                    setPostCookStep('PHOTO');
                  }}
                />
                <Button
                  label="直接回厨房"
                  variant="ghost"
                  size="md"
                  fullWidth
                  onPress={() => {
                    setPostCookStep(null);
                    router.replace('/(tabs)/kitchen');
                  }}
                />
              </>
            ) : undefined
          }
        >
          {postCookStep === 'WISHES'
            ? wishPromptNames.map((dishName) => (
                <View key={dishName} style={styles.wishCollectRow}>
                  <View style={styles.wishCollectNameRow}>
                    <Sparkles size={15} strokeWidth={1.75} color={colors.amber} />
                    <Text style={styles.wishCollectName} numberOfLines={1}>
                      {dishName}
                    </Text>
                  </View>
                  <Button
                    label="收入我的菜库"
                    leftIcon={<Plus size={14} strokeWidth={2} color={colors.onCinnabar} />}
                    size="sm"
                    onPress={() => {
                      setWishPromptNames([]);
                      setPostCookStep(null);
                      router.replace({ pathname: '/dish/edit', params: { prefillName: dishName } });
                    }}
                  />
                </View>
              ))
            : postCookStep === 'PHOTO'
              ? (
                  <MealPhotoUploadBody
                    mealDate={order.mealDate}
                    mealType={order.mealType}
                    dishes={cookItems.map((item) => ({ id: item.dishId, name: item.dishName }))}
                    // 从 DONE_PROMPT 切到 PHOTO 时这个 body 是**新挂载**的，草稿自然从零开始；
                    // `resetKey` 是兜底：如果以后改成常驻渲染，也不会把上一次的选图 / 配文带过来
                    resetKey={`PHOTO|${order.id}`}
                    onUploaded={() => {
                      setPostCookStep(null);
                      router.replace('/(tabs)/kitchen');
                    }}
                    onDismiss={() => {
                      setPostCookStep(null);
                      router.replace('/(tabs)/kitchen');
                    }}
                  />
                )
              : (
                  <Text style={styles.donePromptHint}>
                    拍完会自动回到厨房看板，这张照片也会留在「记录」的餐桌日记里。
                  </Text>
                )}
        </BottomSheet>
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  donePromptHint: {
    fontFamily: fonts.body,
    fontSize: 15,
    lineHeight: 22,
    color: colors.inkSoft,
  },
  dietaryWrap: {
    paddingHorizontal: space.md,
    paddingTop: space.xs,
  },
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  header: {
    flexShrink: 0,
    flexGrow: 0,
    zIndex: 2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingTop: space.xs,
    paddingBottom: space.xs,
  },
  back: {
    width: touch.min,
    height: touch.min,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgCard,
    borderWidth: hairline,
    borderColor: colors.line,
  },
  controlPressed: {
    backgroundColor: colors.bgSunken,
  },
  headerText: {
    flex: 1,
    gap: 1,
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  headerTitle: {
    ...kitchenTypography.title,
    fontSize: 22,
    lineHeight: 28,
    flex: 1,
  },
  headerMeta: {
    fontFamily: fonts.body,
    fontSize: 13,
    lineHeight: 18,
    color: colors.inkSoft,
  },
  timerBox: {
    alignItems: 'flex-end',
    gap: 4,
  },
  timerValue: {
    fontFamily: fonts.num,
    fontSize: 20,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.ink,
    fontVariant: ['tabular-nums'],
  },
  timerButtons: {
    flexDirection: 'row',
    gap: 6,
  },
  timerButton: {
    minWidth: touch.min,
    minHeight: touch.min,
    borderRadius: radius.sm,
    backgroundColor: colors.bgCard,
    borderWidth: hairline,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  awakeBar: {
    flexShrink: 0,
    flexGrow: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingBottom: space.xs,
  },
  awakeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  awakeText: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '700',
    color: colors.amber,
  },
  awakeHint: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkMuted,
  },
  switcher: {
    flexGrow: 0,
    flexShrink: 0,
    zIndex: 2,
    borderTopWidth: hairline,
    borderBottomWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
  },
  bodyScroll: {
    flex: 1,
    minHeight: 0,
    zIndex: 1,
  },
  animatedDishBody: {
    gap: space.sm,
  },
  switcherContent: {
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
  switchChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: space.sm,
    paddingVertical: 8,
    borderRadius: radius.sm,
    backgroundColor: colors.bgSunken,
    borderWidth: hairline,
    borderColor: colors.line,
    minHeight: touch.min,
    justifyContent: 'center',
    maxWidth: 180,
  },
  switchChipActive: {
    backgroundColor: colors.cinnabar,
    borderColor: colors.cinnabar,
  },
  switchChipDone: {
    backgroundColor: colors.mossWash,
    borderColor: colors.mossLine,
  },
  switchText: {
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.inkSoft,
    flexShrink: 1,
  },
  switchTextActive: {
    color: colors.onCinnabar,
    fontWeight: '700',
  },
  switchTextDone: {
    color: colors.moss,
    fontWeight: '700',
  },
  timerAlert: {
    marginHorizontal: space.md,
    marginBottom: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.md,
    backgroundColor: colors.cinnabar,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  timerAlertText: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 15,
    fontWeight: '700',
    color: colors.onCinnabar,
  },
  timerAlertBtn: {
    minHeight: touch.min,
    paddingHorizontal: space.sm,
    borderRadius: radius.sm,
    backgroundColor: colors.bgCard,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timerAlertBtnText: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '700',
    color: colors.cinnabar,
  },
  countdownSection: {
    flexShrink: 0,
    flexGrow: 0,
    zIndex: 2,
    gap: space.xs,
    paddingBottom: space.xs,
  },
  countdownPresets: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: space.md,
  },
  countdownTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginRight: 2,
  },
  countdownTitle: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkMuted,
  },
  presetChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    minHeight: touch.min,
    paddingHorizontal: 12,
    borderRadius: radius.sm,
    backgroundColor: colors.bgCard,
    borderWidth: hairline,
    borderColor: colors.line,
    justifyContent: 'center',
  },
  presetChipCustom: {
    borderColor: colors.cinnabarLine,
    backgroundColor: colors.cinnabarWash,
  },
  /** 已开满 3 路时剩余的预设变灰：不靠 toast 才知道点不动 */
  presetChipDisabled: {
    opacity: 0.4,
  },
  presetChipText: {
    fontFamily: fonts.num,
    fontSize: 13,
    fontWeight: '600',
    color: colors.ink,
  },
  presetChipCustomText: {
    color: colors.cinnabar,
  },
  presetChipTextDisabled: {
    color: colors.inkMuted,
  },
  activeTimersRow: {
    gap: space.xs,
    paddingHorizontal: space.md,
  },
  timerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.sm,
    backgroundColor: colors.amberWash,
    borderWidth: hairline,
    borderColor: colors.amberLine,
  },
  timerCardFinished: {
    backgroundColor: colors.cinnabarWash,
    borderColor: colors.cinnabarLine,
  },
  timerCardInfo: {
    gap: 1,
    maxWidth: 110,
  },
  timerCardLabel: {
    fontFamily: fonts.body,
    fontSize: 11,
    color: colors.inkSoft,
  },
  timerCardClock: {
    fontFamily: fonts.num,
    fontSize: 16,
    fontWeight: '700',
    color: colors.ink,
    fontVariant: ['tabular-nums'],
  },
  timerCardClockDone: {
    color: colors.cinnabar,
  },
  timerCardBtn: {
    minHeight: touch.min,
    minWidth: 38,
    paddingHorizontal: 8,
    borderRadius: radius.sm,
    backgroundColor: colors.bgCard,
    borderWidth: hairline,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timerCardBtnText: {
    fontFamily: fonts.num,
    fontSize: 12,
    fontWeight: '600',
    color: colors.ink,
  },
  wishReminder: {
    gap: 6,
  },
  wishTitle: {
    fontFamily: fonts.brand,
    fontSize: 17,
    fontWeight: '700',
    color: colors.ink,
    flex: 1,
  },
  customInput: {
    fontFamily: fonts.num,
    fontSize: 20,
    color: colors.ink,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.control,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    minHeight: 52,
  },
  content: {
    paddingHorizontal: space.md,
    paddingTop: space.sm,
    paddingBottom: space.lg,
    gap: space.sm,
  },
  warnBox: {
    backgroundColor: colors.cinnabarWash,
    borderRadius: radius.md,
    borderWidth: hairline,
    borderColor: colors.cinnabarLine,
    padding: space.md,
    gap: 6,
  },
  warnLabel: {
    fontFamily: fonts.body,
    fontSize: 15,
    fontWeight: '700',
    color: colors.cinnabar,
    letterSpacing: 0.5,
  },
  warnBody: {
    fontFamily: fonts.body,
    fontSize: kitchen.body,
    lineHeight: kitchen.lineHeight,
    color: colors.ink,
  },
  section: {
    gap: space.xs,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sectionTitle: {
    fontFamily: fonts.brand,
    fontSize: 18,
    lineHeight: 26,
    fontWeight: '700',
    color: colors.ink,
  },
  ingredientRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    // §6.4：相邻可点区域间距 ≥12pt，行高不低于 56pt
    minHeight: kitchen.touchMin,
    paddingVertical: 6,
    borderBottomWidth: hairline,
    borderBottomColor: colors.line,
  },
  rowLast: {
    borderBottomWidth: 0,
  },
  ingredientName: {
    flex: 1,
  },
  ingredientAmount: {
    color: colors.inkSoft,
  },
  reviewRow: {
    gap: 2,
    paddingTop: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
  },
  doneTitle: {
    fontFamily: fonts.brand,
    fontSize: 20,
    lineHeight: 28,
    fontWeight: '700',
    color: colors.ink,
  },
  actionBar: {
    flexShrink: 0,
    flexGrow: 0,
    zIndex: 2,
    paddingHorizontal: space.md,
    paddingTop: space.xs,
    paddingBottom: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    backgroundColor: colors.bg,
    // §6.4：按钮间距 ≥12pt
    gap: kitchen.touchGap,
  },
  actionRow: {
    flexDirection: 'row',
    gap: kitchen.touchGap,
  },
  actionSide: {
    flex: 1,
  },
  actionPrimary: {
    flex: 1.4,
  },
  kitchenButton: {
    minHeight: kitchen.touchMin,
  },
  nextBtnContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  nextBtnLabel: {
    fontFamily: fonts.body,
    fontSize: 15,
    fontWeight: '600',
    color: colors.ink,
  },
  wishCollectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    paddingVertical: space.xs,
    borderBottomWidth: hairline,
    borderBottomColor: colors.line,
  },
  wishCollectNameRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  wishCollectName: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 16,
    fontWeight: '600',
    color: colors.ink,
  },
  reviewInput: {
    fontFamily: fonts.body,
    fontSize: 17,
    lineHeight: 26,
    color: colors.ink,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.control,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    minHeight: 96,
    textAlignVertical: 'top',
  },
  reviewHint: {
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 17,
    color: colors.inkMuted,
  },
});
