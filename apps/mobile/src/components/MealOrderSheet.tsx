/**
 * v2.0「大厨今日菜单」单 Modal 视图机（三餐页唯一的点菜入口）。
 *
 * 为什么必须是一个 Modal：v1.9 的三餐页同时挂了 4 个兄弟 Modal
 * （口味卡 / 心愿 / 盲盒 / 三步向导）。人一旦在「菜单浮层」里再点「＋」，
 * 就是 **Modal 套 Modal**——iOS 的 UIKit 不允许同一个 presenter 同时 present 两个 VC，
 * 表现是第二个弹不出来、或第一个卡死关不掉。这不是概率问题，是必现的架构错误。
 *
 * 所以这里：**整页只挂一个 `BottomSheet`**，内部用 `view` 状态切换五个视图：
 *
 *   MENU ⇄ TASTE ⇄ WISH ⇄ BLINDBOX ⇄ CHECKOUT
 *
 * 每个视图自己的底部按钮由该视图决定（TASTE / WISH / BLINDBOX / CHECKOUT 各自渲染），
 * MENU 的吸底「待选摘要 + 去提交」由这里统一渲染，因为它是全流程的枢纽。
 *
 * 硬规则（Review Checklist）：**任何 `BottomSheet` / `Modal` 不得出现在本组件的 children 里。**
 */
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  DISH_CATEGORIES,
  DISH_CATEGORY_LABELS,
  DISH_STATUS_LABELS,
  MEAL_TYPE_LABELS,
  dishMatchesMealType,
  isFeaturedToday,
  type DishCategory,
  type DishSummary,
  type MealOrder,
  type MealType,
} from '@eatzy/shared';

import { Check, ChevronLeft, Dices, Plus, Search, Sparkles } from 'lucide-react-native';

import { useTodayCalendarDate } from '../hooks/useTodayCalendarDate';
import { resolveDishImageUrl } from '../services/dish-image';
import { mealSlotLabel } from '../services/mock-data';
import {
  selectCartTotalCount,
  selectChefMenu,
  useAppStore,
} from '../store/useAppStore';
import { colors, fonts, hairline, radius, space, touch } from '../theme/tokens';
import { BlindboxContent } from './BlindboxContent';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';
import { DishTasteContent } from './DishTasteContent';
import { DishThumb } from './DishThumb';
import { EmptyState } from './EmptyState';
import { OrderCheckoutSteps, type OrderSubmittedMeta } from './OrderCheckoutSteps';
import { TagBadge } from './TagBadge';

export type MealOrderSheetView = 'MENU' | 'TASTE' | 'WISH' | 'BLINDBOX' | 'CHECKOUT';

export interface MealOrderSheetProps {
  visible: boolean;
  onClose: () => void;
  mealDate: string;
  mealType: MealType;
  /** 本餐已有订单（OPEN / LOCKED / APPROVED）：决定 CHECKOUT 是「新建」还是「追加」 */
  existingOrder: MealOrder | null;
  /** 餐次已结束（截单 / 完成） */
  slotEnded: boolean;
  /** 提交成功：页面负责关 Sheet 并给出 Toast（携带真实提交餐次与是否追加） */
  onSubmitted: (orderId: string, meta?: OrderSubmittedMeta) => void;
  /** 拿手菜不够时的出口 */
  onGoToDishes: () => void;
  /** 打开时落在哪个视图（「去提交」直接落 CHECKOUT） */
  initialView?: MealOrderSheetView;
  /**
   * v2.2 需求 1：提交前的“前置落库”门。
   * 未开单时点「我回家吃」只是暂行态（未落库），真正提交点单前才把
   * `setMealAttendance('DINING')` 走掉；返回 false 就中断提交（不落单）。
   */
  onBeforeSubmit?: () => Promise<boolean>;
  /**
   * v2.2 需求 1：当前是「点了回家吃但还没提交」的暂行态。
   * 仅用于把第 1 步的人数徐章预览成「含我」的真实人数，不涉及任何写入。
   */
  pendingSelfDining?: boolean;
  /**
   * v2.3：本餐正式菜品数上限（含异地家人回家的团聚 +1，已由页面算好）。
   * 组件只负责「把剩余名额说清楚、到顶就拦」，不重复推算上限。
   */
  effectiveDishLimit?: number;
  /** 本餐单子里已被家人点上的有效菜数（被驳回的不算，它们不占名额） */
  existingActiveDishCount?: number;
}

/** 「＋」当前操作的菜：ADD = 还没进待选，EDIT = 已在待选改口味 */
interface TasteTarget {
  dish: DishSummary;
  mode: 'ADD' | 'EDIT';
}

export function MealOrderSheet({
  visible,
  onClose,
  mealDate,
  mealType,
  existingOrder,
  slotEnded,
  onSubmitted,
  onGoToDishes,
  initialView = 'MENU',
  onBeforeSubmit,
  pendingSelfDining = false,
  effectiveDishLimit = 1,
  existingActiveDishCount = 0,
}: MealOrderSheetProps) {
  const chefMenu = useAppStore(selectChefMenu);
  /**
   * P2-1：今日推荐的置顶与徽标都按「上海日历日」判定。
   * 这个浮层可能长时间开着（边看菜边聊），必须跟着 `useTodayCalendarDate`
   * 在跨 0 点后自然翻页，否则昨天的推荐会一直挂在最前面。
   */
  const today = useTodayCalendarDate();
  /**
   * v2.2 需求 2：菜单按餐次切。
   * 早餐只给早餐菜，午餐与晚餐共用同一份正餐菜单——同一份 `dishes` 全局只算一次，
   * 分类筛选、搜索、盲盒、空态全部跟着这份“本餐菜单”走，不会出现“列表说 0 道、盲盒却摇出晚餐菜”。
   */
  const dishes = useMemo(() => {
    const pool = chefMenu.filter((dish) => dishMatchesMealType(dish.mealTypes, mealType));
    /**
     * v2.4 今日推荐置顶：按上海日历日判定，跨 0 点自然失效（同一份 shared 纯函数）。
     * 用稳定排序：推荐菜在最前面，其余保持菜库原顺序，不会因为「点过一次」而跳动。
     * `today` 进依赖数组，跨 0 点时排序与徽标一起刷新。
     */
    return [...pool].sort(
      (a, b) =>
        Number(isFeaturedToday(b.featuredDate, today)) -
        Number(isFeaturedToday(a.featuredDate, today)),
    );
  }, [chefMenu, mealType, today]);
  const cart = useAppStore((state) => state.cart);
  const cartWishes = useAppStore((state) => state.cartWishes);
  const cartMealDate = useAppStore((state) => state.cartMealDate);
  const cartMealType = useAppStore((state) => state.cartMealType);
  const cartTotal = useAppStore(selectCartTotalCount);
  const addToCart = useAppStore((state) => state.addToCart);
  const setCartLineRemark = useAppStore((state) => state.setCartLineRemark);
  const removeFromCart = useAppStore((state) => state.removeFromCart);
  const setMealSlot = useAppStore((state) => state.setMealSlot);
  const clearCart = useAppStore((state) => state.clearCart);
  const addCartWish = useAppStore((state) => state.addCartWish);
  const applyBlindbox = useAppStore((state) => state.applyBlindbox);
  const submitOrder = useAppStore((state) => state.submitOrder);
  const showToast = useAppStore((state) => state.showToast);

  const [view, setView] = useState<MealOrderSheetView>(initialView);
  const [keyword, setKeyword] = useState('');
  const [category, setCategory] = useState<DishCategory | 'ALL'>('ALL');
  const [tasteTarget, setTasteTarget] = useState<TasteTarget | null>(null);
  const [tasteTags, setTasteTags] = useState<string[]>([]);
  const [tasteNote, setTasteNote] = useState('');
  const [wishName, setWishName] = useState('');
  const [wishRemark, setWishRemark] = useState('');
  const [wishSending, setWishSending] = useState(false);

  const onThisSlot = cartMealDate === mealDate && cartMealType === mealType;
  /**
   * P2-18：购物车是「一餐一份」的草稿。跨餐次时（刚换过来还没 setMealSlot 完成）
   * 不能把上一餐的道数算进本餐的吸底条，否则会出现「显示 3 道、去提交却是空单」。
   */
  const slotCartTotal = onThisSlot ? cartTotal : 0;
  const slotWishCount = onThisSlot ? cartWishes.length : 0;
  /**
   * v2.0.1：本餐已经有「拼单中」的单子 = 再次加菜。
   * 加菜不需要重走「希望开饭时间 / 留言确认」：这两项已经定过了，
   * 后续随时能在三餐卡片里直接改（O21）。
   */
  const isAppend = existingOrder?.status === 'OPEN';

  /**
   * v2.3 名额：已点上（家人）+ 我待选 = 本餐占位。
   * 心愿菜不占名额，所以全程只数真菜。
   */
  const dishLimit = Math.max(1, Math.round(effectiveDishLimit));
  const mySelectedCount = onThisSlot ? cart.length : 0;
  const takenDishCount = Math.max(0, existingActiveDishCount) + mySelectedCount;
  const dishQuotaReached = takenDishCount >= dishLimit;
  const remainingDishQuota = Math.max(0, dishLimit - Math.max(0, existingActiveDishCount));
  /**
   * 盲盒能摇的道数：本餐剩余名额再扣掉我待选里已经挑好的菜。
   * 直接用 `remainingDishQuota` 去摇，会在「待选已经有 2 道」时把总数撑破上限。
   */
  const blindboxQuota = Math.max(0, remainingDishQuota - mySelectedCount);

  // 每次打开：按入口视图初始化，并清掉上一次的临时草稿态
  useEffect(() => {
    if (!visible) {
      return;
    }
    setView(initialView);
    setTasteTarget(null);
    setWishName('');
    setWishRemark('');
    setKeyword('');
    setCategory('ALL');
  }, [visible, initialView]);

  /** 加菜 / 改口味前把购物车对齐到「弹出菜单时的那一餐」 */
  const ensureSlot = () => {
    if (cartMealDate === mealDate && cartMealType === mealType) {
      return;
    }
    if (cart.length > 0 || cartWishes.length > 0) {
      // P2-17：提示「已清空」就必须真的清空。
      // 只弹提示不清购物车，用户会看到「已清空」却仍能把上一餐的菜提交出去。
      clearCart();
      showToast('换了餐次，之前的待选已经清空', 'info');
    }
    setMealSlot(mealDate, mealType);
  };

  const openTaste = (dish: DishSummary, mode: 'ADD' | 'EDIT') => {
    const line = cart.find((item) => item.dishId === dish.id) ?? null;
    setTasteTarget({ dish, mode });
    setTasteTags(mode === 'EDIT' ? (line?.remarkTags ?? []) : []);
    setTasteNote(mode === 'EDIT' ? (line?.remark ?? '') : '');
    setView('TASTE');
  };

  /**
   * v2.3.1 需求 1 + T-051 P2-2：关闭浮层统一走这里，**绝不把子卡片里的关闭当成「关掉整个点菜弹窗」**。
   *
   * 规则：
   *  - TASTE：一律回到 MENU（保留待选与暂行回家态）；
   *  - WISH / BLINDBOX / CHECKOUT：当本次弹窗是从 MENU 打开（`initialView === 'MENU'`）时，
   *    点右上角 X / 遮罩 / 安卓返回统一退回 MENU，避免误关时把刚挑好的待选和暂行回家态一起清掉；
   *  - MENU（以及从悬浮底栏直接以 CHECKOUT 打开时）：调用页面 `onClose()` 关闭整个弹窗。
   */
  const handleSheetClose = () => {
    if (view === 'TASTE') {
      setTasteTarget(null);
      setView('MENU');
      return;
    }
    if (view !== 'MENU' && initialView === 'MENU') {
      setView('MENU');
      return;
    }
    onClose();
  };

  const confirmTaste = () => {
    if (!tasteTarget) {
      return;
    }
    const { dish, mode } = tasteTarget;
    setTasteTarget(null);
    if (mode === 'EDIT') {
      const still = useAppStore.getState().cart.some((line) => line.dishId === dish.id);
      if (!still) {
        showToast('这道菜已经不在待选里了，重新挑一次吧', 'info');
        setView('MENU');
        return;
      }
      setCartLineRemark(dish.id, { remarkTags: tasteTags, remark: tasteNote.trim() });
      showToast('口味已保存', 'success');
      setView('MENU');
      return;
    }
    ensureSlot();
    // v2.3：口味页停着时名额可能已被限额改变 / 已到顶，最后一道门留在此处
    if (dishQuotaReached) {
      showToast(`本餐最多点 ${dishLimit} 道菜，想加可以点「许愿」`, 'warn');
      setView('MENU');
      return;
    }
    const before = useAppStore.getState().cart.length;
    addToCart(dish, { remarkTags: tasteTags, remark: tasteNote.trim() });
    const added = useAppStore.getState().cart.length > before;
    // addToCart 内部会拦住「已在待选 / 已被家人点过」，只有真加进去才提示
    if (added) {
      showToast(`「${dish.name}」已放进待选`, 'success');
    }
    setView('MENU');
  };

  /** 心愿菜：cart = 放进待选继续挑；send = 直接连购物车一起发给大厨 */
  const submitWish = async (mode: 'cart' | 'send') => {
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
    ensureSlot();
    addCartWish({ dishName: name, remark: remark.length > 0 ? remark : null });
    setWishName('');
    setWishRemark('');
    if (mode === 'cart') {
      showToast('心愿菜已经放进本单待选了', 'success');
      setView('MENU');
      return;
    }
    const submittedState = useAppStore.getState();
    const submittedDate = submittedState.cartMealDate;
    const submittedMeal = submittedState.cartMealType;
    setWishSending(true);
    try {
      // v2.2 需求 1：「直接发给大厨」也是一次真实提交，同样要先把暂行的「回家吃」落库
      if (onBeforeSubmit) {
        const ready = await onBeforeSubmit();
        if (!ready) {
          return;
        }
      }
      const result = await submitOrder({ silent: true, omitNote: isAppend });
      if (!result.ok) {
        showToast(result.message, 'warn');
        return;
      }
      onSubmitted(result.id ?? useAppStore.getState().lastSubmittedOrderId ?? '', {
        appendedToExisting: result.appendedToExisting ?? isAppend,
        mealDate: submittedDate,
        mealType: submittedMeal,
      });
    } finally {
      // 无论成败都要复位：失败后按钮不能永远卡在 loading 上
      setWishSending(false);
    }
  };

  // ---------------------------------------------------------------- MENU

  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return dishes.filter((dish) => {
      if (category !== 'ALL' && dish.category !== category) {
        return false;
      }
      if (q.length === 0) {
        return true;
      }
      return dish.name.toLowerCase().includes(q);
    });
  }, [category, dishes, keyword]);

  /** 本餐已被家人点过的菜：卡片标「谁已选」并置灰，避免提交才撞 E4009 */
  const takenByFamily = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of existingOrder?.items ?? []) {
      if (item.status !== 'REJECTED' && !map.has(item.dishId)) {
        map.set(item.dishId, item.requesterName);
      }
    }
    return map;
  }, [existingOrder]);

  const cartDishIds = useMemo(
    () => new Set(onThisSlot ? cart.map((line) => line.dishId) : []),
    [cart, onThisSlot],
  );

  const menuBody = (
    <>
      {/*
        v2.3 名额计数：克制的一行小字，不做常驻警告横幅。
        满额时只把颜色换成朱砂，多出来的字只是 “满了可以许愿”，不吓人。
      */}
      <View style={styles.quotaRow} accessibilityLiveRegion="polite">
        <Text style={[styles.quotaText, dishQuotaReached ? styles.quotaTextFull : null]}>
          已选 {takenDishCount}/{dishLimit} 道
        </Text>
        {dishQuotaReached ? (
          <Text style={styles.quotaHint}>本餐已满，可点「许愿」</Text>
        ) : null}
      </View>

      <View style={styles.toolRow}>
        <View style={styles.searchBox}>
          <Search size={15} strokeWidth={1.75} color={colors.inkMuted} />
          <TextInput
            value={keyword}
            onChangeText={setKeyword}
            placeholder="搜菜名，比如 排骨"
            placeholderTextColor={colors.inkMuted}
            style={styles.searchInput}
            returnKeyType="search"
          />
        </View>
        <Button
          label="许愿"
          leftIcon={<Sparkles size={15} strokeWidth={1.75} color={colors.cinnabar} />}
          variant="ghost"
          size="sm"
          compact
          onPress={() => setView('WISH')}
        />
        <Button
          label="盲盒"
          leftIcon={<Dices size={15} strokeWidth={1.75} color={colors.cinnabar} />}
          variant="ghost"
          size="sm"
          compact
          onPress={() => {
            const cookable = dishes.filter((dish) => dish.status === 'CAN_COOK').length;
            if (cookable < 2) {
              showToast('拿手菜太少了，盲盒不够摇，让大厨先添两道', 'warn');
              return;
            }
            setView('BLINDBOX');
          }}
        />
      </View>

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

      {/* 已选待提交：点菜名回 TASTE 改口味，右侧可移出 */}
      {onThisSlot && cart.length > 0 ? (
        <View style={styles.cartStrip}>
          <View style={styles.cartStripHeader}>
            <Text style={styles.cartStripTitle}>待提交 {cart.length} 道</Text>
            {keyword.trim() ? (
              <Text style={styles.cartStripSearchCount}>搜到 {filtered.length} 道</Text>
            ) : null}
          </View>
          {cart.map((line) => {
            const lineDish = dishes.find((dish) => dish.id === line.dishId) ?? null;
            return (
              <View key={line.dishId} style={styles.cartStripRow}>
                <DishThumb
                  name={line.dishName}
                  uri={resolveDishImageUrl(
                    { dishId: line.dishId, dishCoverUrl: line.coverUrl },
                    dishes,
                  )}
                  size={30}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`调整 ${line.dishName} 的口味`}
                  disabled={!lineDish}
                  onPress={() => {
                    if (lineDish) {
                      openTaste(lineDish, 'EDIT');
                    }
                  }}
                  style={styles.cartStripBody}
                >
                  <Text style={styles.cartStripName} numberOfLines={1}>
                    {line.dishName}
                  </Text>
                  <Text style={styles.cartStripTags} numberOfLines={1}>
                    {(line.remarkTags ?? []).length > 0
                      ? (line.remarkTags ?? []).join('、')
                      : '点这里选口味'}
                    {line.remark ? `，${line.remark}` : ''}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`把 ${line.dishName} 移出待选`}
                  onPress={() => removeFromCart(line.dishId)}
                  style={styles.cartStripRemove}
                >
                  <Text style={styles.cartStripRemoveText}>移出</Text>
                </Pressable>
              </View>
            );
          })}
        </View>
      ) : null}

      {chefMenu.length === 0 ? (
        <EmptyState
          illustration="empty-menu"
          title="大厨还没添加拿手菜"
          description="催一催大厨录几道，今晚就不用再问了。"
          actionLabel="看看我的菜库"
          onAction={() => {
            onClose();
            onGoToDishes();
          }}
          illustrationWidth={140}
        />
      ) : dishes.length === 0 ? (
        // v2.2：本餐菜单为空 ≠ 菜库为空。早餐菜单还没录时也要说清楚「是这一餐没菜」
        <EmptyState
          illustration="empty-menu"
          title={`大厨还没录${MEAL_TYPE_LABELS[mealType]}菜`}
          description={`这一餐的菜单还是空的，换一餐看看，或者直接许个愿。`}
          actionLabel="留个心愿菜"
          onAction={() => setView('WISH')}
          illustrationWidth={140}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          illustration="empty-menu"
          title={keyword.trim() ? '没搜到这道菜' : '这个分类还没有菜'}
          description="换个关键词或分类看看，也可以许个愿。"
          actionLabel="清空筛选"
          onAction={() => {
            setKeyword('');
            setCategory('ALL');
          }}
          illustrationWidth={140}
        />
      ) : (
        <View style={styles.grid}>
          {filtered.map((dish) => {
            const takenBy = takenByFamily.get(dish.id);
            const inCart = cartDishIds.has(dish.id);
            return (
              <View key={dish.id} style={styles.dishCard}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    takenBy
                      ? `${dish.name} 已被${takenBy}点过`
                      : inCart
                        ? `调整 ${dish.name} 的口味`
                        : `先给 ${dish.name} 选口味再加入`
                  }
                  disabled={Boolean(takenBy)}
                  onPress={() => {
                    if (takenBy) {
                      return;
                    }
                    // v2.3：改口味不受限；新加菜必须先过名额关（否则这里会绕过「＋」的拦截）
                    if (!inCart && dishQuotaReached) {
                      showToast(
                        `本餐最多点 ${dishLimit} 道菜，想加可以点「许愿」`,
                        'warn',
                      );
                      return;
                    }
                    openTaste(dish, inCart ? 'EDIT' : 'ADD');
                  }}
                >
                  <DishThumb
                    name={dish.name}
                    uri={resolveDishImageUrl(
                      { dishId: dish.id, dishCoverUrl: dish.thumbUrl ?? dish.coverUrl ?? null },
                      [dish],
                    )}
                    size={104}
                    radius={radius.sm}
                  />
                </Pressable>
                <Text style={styles.dishName} numberOfLines={1}>
                  {dish.name}
                </Text>
                {/* v2.4：今日推荐小徽标 + 一句清冰箱小字；没有推荐时这个块完全不占空间 */}
                {isFeaturedToday(dish.featuredDate, today) ? (
                  <View style={styles.featuredRow}>
                    <TagBadge label="今日推荐" tone="cinnabar" />
                    {dish.featuredNote ? (
                      <Text style={styles.featuredNote} numberOfLines={1}>
                        {dish.featuredNote}
                      </Text>
                    ) : null}
                  </View>
                ) : null}
                <View style={styles.dishMetaRow}>
                  <TagBadge
                    label={takenBy ? `${takenBy}已选` : DISH_STATUS_LABELS[dish.status]}
                    tone={takenBy ? 'muted' : dish.status === 'CAN_COOK' ? 'moss' : 'amber'}
                  />
                  {/* 已进待选的菜：行内给一个 ≥44pt 真实触控热区的「口味」入口（T-043 P1-3）；
                      读屏避免与上方菜图按钮重复播报，交由菜图入口统一发声（T-043 P2-5）。 */}
                  {inCart ? (
                    <Pressable
                      accessibilityElementsHidden
                      importantForAccessibility="no-hide-descendants"
                      onPress={() => openTaste(dish, 'EDIT')}
                      style={styles.tastePill}
                    >
                      <Text style={styles.tastePillText}>口味</Text>
                    </Pressable>
                  ) : (
                    <Text style={styles.dishTime} numberOfLines={1}>
                      {dish.prepTimeMinutes ? `${dish.prepTimeMinutes} 分钟` : '用时不定'}
                    </Text>
                  )}
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    takenBy
                      ? `${dish.name} 已被${takenBy}点过`
                      : inCart
                        ? `从待选移出 ${dish.name}`
                        : `给 ${dish.name} 选口味并加入待选`
                  }
                  disabled={Boolean(takenBy)}
                  onPress={() => {
                    if (takenBy) {
                      showToast(`「${dish.name}」这顿已经被${takenBy}点过了，换一道吧`, 'warn');
                      return;
                    }
                    if (inCart) {
                      removeFromCart(dish.id);
                      return;
                    }
                    // v2.3：名额已满就拦在加菜前，并明确给出“许愿”这条出路
                    if (dishQuotaReached) {
                      showToast(
                        `本餐最多点 ${dishLimit} 道菜，想加可以点「许愿」`,
                        'warn',
                      );
                      return;
                    }
                    // v2.3.1 需求 1：点「＋」直接进口味卡，一次就能选完口味并加入待选。
                    // 不再先静默加进购物车再让用户二次点菜图 / 「口味」胶囊——
                    // 那条路径让人以为「＋」只是加了道菜，口味永远没人填。
                    openTaste(dish, 'ADD');
                  }}
                  accessibilityState={{
                    disabled: Boolean(takenBy) || (!inCart && dishQuotaReached),
                  }}
                  style={styles.addButtonHit}
                >
                  <View
                    style={[
                      styles.addButton,
                      takenBy ? styles.addButtonDone : null,
                      inCart ? styles.addButtonOn : null,
                      !takenBy && !inCart && dishQuotaReached ? styles.addButtonFull : null,
                    ]}
                  >
                    {takenBy ? (
                      <Text style={[styles.addButtonText, styles.addButtonTextDone]}>已点</Text>
                    ) : inCart ? (
                      <Check size={15} strokeWidth={2.2} color={colors.onCinnabar} />
                    ) : (
                      <Plus
                        size={16}
                        strokeWidth={2.2}
                        color={dishQuotaReached ? colors.inkMuted : colors.onCinnabar}
                      />
                    )}
                  </View>
                </Pressable>
              </View>
            );
          })}
        </View>
      )}
    </>
  );

  // ---------------------------------------------------------------- 视图切换

  const titleByView: Record<MealOrderSheetView, string> = {
    // v2.0.1：标题直接写清「给哪一餐点」，用户从头到尾不用猜
    MENU: `${mealSlotLabel(mealDate, mealType)} 大厨菜单`,
    TASTE: tasteTarget?.mode === 'EDIT' ? '调整这道菜的口味' : '加点口味，大厨更好下手',
    WISH: '留个心愿菜',
    BLINDBOX: '今晚吃什么？',
    CHECKOUT: `${isAppend ? '给' : '提交'}${mealSlotLabel(mealDate, mealType)}${
      isAppend ? '加菜' : ''
    }`,
  };

  const body = (() => {
    switch (view) {
      case 'TASTE':
        return tasteTarget ? (
          <DishTasteContent
            dish={tasteTarget.dish}
            tags={tasteTags}
            onToggleTag={(tag) =>
              setTasteTags((prev) =>
                prev.includes(tag)
                  ? prev.filter((item) => item !== tag)
                  : [...prev, tag].slice(0, 6),
              )
            }
            note={tasteNote}
            onChangeNote={setTasteNote}
          />
        ) : null;
      case 'WISH':
        return (
          <View style={styles.wishForm}>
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
          </View>
        );
      case 'BLINDBOX':
        return (
          <BlindboxContent
            // v2.2：早餐只从早餐菜里摇，午/晚餐从正餐菜里摇（菜池与阈值同源）
            mealType={mealType}
            // v2.3：盲盒最多只能占满剩余名额，摇出放不进去的一桌没意义
            maxDishes={blindboxQuota}
            onGoToWish={() => setView('WISH')}
            onApply={(plan) => {
              ensureSlot();
              applyBlindbox(plan, blindboxQuota);
            }}
            onGoToDishes={onGoToDishes}
            onClose={() => setView('MENU')}
            initialHeadcount={useAppStore.getState().cartDinersCount ?? undefined}
            excludeDishIds={Array.from(takenByFamily.keys())}
          />
        );
      case 'CHECKOUT':
        return (
          <OrderCheckoutSteps
            onClose={onClose}
            onBackToMenu={() => setView('MENU')}
            slotEnded={slotEnded}
            existingOrder={existingOrder}
            onSubmitted={onSubmitted}
            onBeforeSubmit={onBeforeSubmit}
            pendingSelfDining={pendingSelfDining}
            effectiveDishLimit={dishLimit}
            hideHeader
          />
        );
      case 'MENU':
      default:
        return menuBody;
    }
  })();

  const footer = (() => {
    if (view === 'MENU') {
      return (
        <View style={styles.footerRow}>
          <View style={styles.footerSummary}>
            <Text style={styles.footerCount} numberOfLines={1}>
              {slotCartTotal > 0 ? `已选 ${slotCartTotal} 道` : '还没挑菜'}
              {slotWishCount > 0 ? `，${slotWishCount} 个心愿` : ''}
            </Text>
          </View>
          <Button
            label={isAppend ? '确认加菜' : '去提交'}
            size="md"
            disabled={slotCartTotal === 0 && slotWishCount === 0}
            onPress={() => setView('CHECKOUT')}
          />
        </View>
      );
    }
    if (view === 'TASTE') {
      return (
        <>
          <Button
            label={tasteTarget?.mode === 'EDIT' ? '保存口味' : '加入待选并继续挑'}
            size="lg"
            fullWidth
            onPress={confirmTaste}
          />
          {tasteTarget?.mode === 'EDIT' ? (
            <Button
              label="移出待选"
              variant="danger"
              size="md"
              fullWidth
              onPress={() => {
                if (tasteTarget) {
                  removeFromCart(tasteTarget.dish.id);
                }
                setTasteTarget(null);
                setView('MENU');
              }}
            />
          ) : (
            <Button
              label="回到菜单"
              variant="ghost"
              size="md"
              fullWidth
              onPress={() => {
                setTasteTarget(null);
                setView('MENU');
              }}
            />
          )}
        </>
      );
    }
    if (view === 'WISH') {
      return (
        <>
          <Button
            label="加入本单待选"
            size="lg"
            fullWidth
            disabled={wishName.trim().length === 0}
            onPress={() => {
              void submitWish('cart');
            }}
          />
          <Button
            label={
              slotCartTotal > 0 ? `连待选 ${slotCartTotal} 道一起发给大厨` : '直接发给大厨'
            }
            variant="secondary"
            size="md"
            fullWidth
            loading={wishSending}
            disabled={wishName.trim().length === 0}
            onPress={() => {
              void submitWish('send');
            }}
          />
        </>
      );
    }
    // BLINDBOX / CHECKOUT 自带动作区或自带底部按钮
    return null;
  })();

  const showBack = view !== 'MENU' && view !== 'CHECKOUT';

  return (
    <BottomSheet
      visible={visible}
      onClose={handleSheetClose}
      title={titleByView[view]}
      maxHeightRatio={0.92}
      // CHECKOUT 自带内部滚动区：再套一层 ScrollView 会变成嵌套滚动（手势打架、
      // Web 上滚不动），所以这一屏把外层滚动关掉，高度交给内层 flexShrink 分配
      scrollable={view !== 'CHECKOUT'}
      // P0-1：非滚动分支必须显式给一个可收缩的盒子，
      // 否则内滚区域的高度链断在小屏 / 键盘弹起时，底部「下一步」按钮会被顶出可视区
      contentStyle={view === 'CHECKOUT' ? styles.checkoutContent : undefined}
      footer={footer}
    >
      {showBack ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="回到菜单"
          onPress={() => {
            setTasteTarget(null);
            setView('MENU');
          }}
          hitSlop={6}
          style={styles.backLink}
        >
          <ChevronLeft size={14} strokeWidth={2.6} color={colors.cinnabar} />
          <Text style={styles.backLinkText}>回到菜单</Text>
        </Pressable>
      ) : null}
      {body}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  checkoutContent: {
    flexShrink: 1,
    minHeight: 0,
  },
  backLink: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    minHeight: 44,
  },
  backLinkText: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '700',
    color: colors.cinnabar,
  },
  // v2.3 名额计数：一行极简小字，不抢搜索框的视线
  quotaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
    paddingHorizontal: 2,
  },
  quotaText: {
    fontFamily: fonts.num,
    fontSize: 12,
    fontWeight: '700',
    color: colors.inkMuted,
    fontVariant: ['tabular-nums'],
  },
  quotaTextFull: {
    color: colors.cinnabar,
  },
  quotaHint: {
    fontFamily: fonts.body,
    fontSize: 11,
    color: colors.cinnabar,
  },
  toolRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.control,
    paddingHorizontal: space.sm,
    minHeight: touch.min,
  },
  searchInput: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.ink,
    paddingVertical: 8,
    minHeight: touch.min,
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.sm,
    backgroundColor: colors.bgSunken,
    minHeight: touch.min,
    justifyContent: 'center',
  },
  chipActive: {
    backgroundColor: colors.cinnabar,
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
  cartStrip: {
    gap: 6,
    borderRadius: radius.sm,
    backgroundColor: colors.bgSunken,
    padding: space.sm,
  },
  cartStripHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  cartStripTitle: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '700',
    color: colors.inkSoft,
  },
  cartStripSearchCount: {
    fontFamily: fonts.num,
    fontSize: 12,
    color: colors.inkMuted,
    fontVariant: ['tabular-nums'],
  },
  cartStripRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: 6,
  },
  cartStripBody: {
    flex: 1,
    gap: 1,
    minHeight: touch.min,
    justifyContent: 'center',
  },
  cartStripName: {
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '600',
    color: colors.ink,
  },
  cartStripTags: {
    fontFamily: fonts.body,
    fontSize: 11,
    lineHeight: 15,
    color: colors.cinnabar,
  },
  cartStripRemove: {
    minHeight: touch.min,
    paddingHorizontal: space.sm,
    borderRadius: radius.sm,
    backgroundColor: colors.bgCard,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cartStripRemoveText: {
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 16,
    color: colors.inkSoft,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: space.sm,
  },
  featuredRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
  },
  featuredNote: {
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: 11,
    lineHeight: 15,
    color: colors.cinnabar,
  },
  dishCard: {
    width: '48%',
    alignItems: 'center',
    gap: 4,
    borderRadius: radius.md,
    backgroundColor: colors.bgSunken,
    padding: space.xs,
  },
  dishName: {
    alignSelf: 'stretch',
    fontFamily: fonts.brand,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '700',
    color: colors.ink,
  },
  dishMetaRow: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
    minHeight: touch.min,
    flexWrap: 'wrap',
  },
  /** 已进待选的菜：真实 ≥44pt 触控热区（T-043 P1-3） */
  tastePill: {
    paddingHorizontal: 10,
    minHeight: touch.min,
    justifyContent: 'center',
    borderRadius: radius.sm,
    borderWidth: hairline,
    borderColor: colors.cinnabarLine,
    backgroundColor: colors.cinnabarWash,
  },
  tastePillText: {
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    color: colors.cinnabar,
  },
  dishTime: {
    fontFamily: fonts.num,
    fontSize: 11,
    color: colors.inkMuted,
    flexShrink: 1,
    fontVariant: ['tabular-nums'],
  },
  addButtonHit: {
    position: 'absolute',
    right: 0,
    top: 0,
    minWidth: touch.min,
    minHeight: touch.min,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addButton: {
    width: 30,
    height: 30,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.cinnabar,
  },
  addButtonOn: {
    backgroundColor: colors.moss,
  },
  addButtonDone: {
    backgroundColor: colors.bgCard,
    borderWidth: hairline,
    borderColor: colors.line,
  },
  addButtonFull: {
    backgroundColor: colors.bgCard,
    borderWidth: hairline,
    borderColor: colors.line,
    opacity: 0.7,
  },
  addButtonText: {
    fontFamily: fonts.num,
    fontSize: 15,
    fontWeight: '700',
    color: colors.onCinnabar,
  },
  addButtonTextDone: {
    fontSize: 11,
    color: colors.inkMuted,
  },
  wishForm: {
    gap: space.xs,
  },
  wishInput: {
    fontFamily: fonts.body,
    fontSize: 15,
    color: colors.ink,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.control,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    minHeight: 48,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  footerSummary: {
    flex: 1,
    gap: 1,
  },
  footerCount: {
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '700',
    color: colors.ink,
  },
});

export default MealOrderSheet;