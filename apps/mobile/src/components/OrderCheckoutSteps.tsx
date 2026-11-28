/**
 * 三步点单向导的内容体（v2.0 从 `OrderCheckoutWizard` 抽出）。
 *
 * 抽出来的原因：三餐页的「大厨今日菜单」只允许**一个** Modal，
 * 提交向导必须是那个 Sheet 里的一个视图（`CHECKOUT`），而不是第二个 Modal。
 *
 * 相对 v1.9 保持四条底线不变：
 *  - 「跳过细节，直接提交」永远在第 1 步，不强制任何人填满三步；
 *  - 餐次已结束 / 已锁单开火时主按钮保持禁用，并给出明确原因，不做「点了才报错」；
 *  - 人数完全取「本餐回家吃饭人数」（只读徽章），不允许用户手填；
 *  - 单菜口味在「点菜当下」选好，这里只回显 + 按需微调。
 *
 * v2.0 第 2 步文案改为「我希望几点开饭」，副提示说清「大厨会综合大家的期望」——
 * 这个时间从此写进「我」的出勤行，而不是整单共用一份。
 */
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Animated, Easing, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Plus,
  Sparkles,
  Users,
  X,
} from 'lucide-react-native';
import {
  ERROR_CODES,
  MEAL_CUTOFF_TIMES,
  MEAL_TYPE_LABELS,
  QUICK_SERVE_TIMES_BY_MEAL,
  QUICK_TASTE_TAGS,
  type MealOrder,
  type MealType,
} from '@eatzy/shared';

import { resolveDishImageUrl } from '../services/dish-image';
import { mealSlotLabel } from '../services/mock-data';
import {
  selectCartTotalCount,
  selectChefMenu,
  selectDiningCount,
  useAppStore,
} from '../store/useAppStore';
import { colors, fonts, hairline, motion, radius, space, touch, typography } from '../theme/tokens';
import { Button } from './Button';
import { DishRemarkPicker } from './DishRemarkPicker';
import { DishThumb } from './DishThumb';

type WizardStep = 1 | 2 | 3;

const STEPS: { key: WizardStep; label: string }[] = [
  { key: 1, label: '确认菜品与口味' },
  { key: 2, label: '希望开饭时间' },
  { key: 3, label: '留言确认' },
];

export interface OrderSubmittedMeta {
  appendedToExisting?: boolean;
  mealDate?: string;
  mealType?: MealType;
}

export interface OrderCheckoutStepsProps {
  /** 收起整个浮层（提交成功后由调用方关 Sheet / 关 Modal） */
  onClose: () => void;
  /** 回到菜单视图继续挑菜（加菜移空时提供就地退路，T-041 P1-1） */
  onBackToMenu?: () => void;
  /** 当前餐次已结束（已过当天截单时刻或已完成） */
  slotEnded: boolean;
  /** 当前餐次已有的订单（OPEN / LOCKED / APPROVED），决定「新建」还是「追加」 */
  existingOrder: MealOrder | null;
  /** 提交成功：把 orderId 与真实提交元信息（是否追加、所属餐次）交回页面 */
  onSubmitted: (orderId: string, meta?: OrderSubmittedMeta) => void;
  /** 隐藏标题行（外层 Sheet 已有标题时可关掉，避免两行标题） */
  hideHeader?: boolean;
  /**
   * v2.2 需求 1：提交前的前置落库门。
   * 未开单时点「我回家吃」只是暂行态（不落库），真正点提交时先 `setMealAttendance('DINING')`，
   * 成功了再下单；返回 false 则中止提交并保持待选不变。
   */
  onBeforeSubmit?: () => Promise<boolean>;
  /** v2.2 需求 1：暂行回家态 → 人数徐章预览把「我」算进去 */
  pendingSelfDining?: boolean;
  /** v2.3：本餐点菜上限，用于把 E4016 的拒绝话说成具体道数 */
  effectiveDishLimit?: number;
}

export function OrderCheckoutSteps({
  onClose,
  onBackToMenu,
  slotEnded,
  existingOrder,
  onSubmitted,
  hideHeader = false,
  onBeforeSubmit,
  pendingSelfDining = false,
  effectiveDishLimit,
}: OrderCheckoutStepsProps) {
  const cart = useAppStore((state) => state.cart);
  const cartWishes = useAppStore((state) => state.cartWishes);
  const cartNote = useAppStore((state) => state.cartNote);
  const cartMealDate = useAppStore((state) => state.cartMealDate);
  const cartMealType = useAppStore((state) => state.cartMealType);
  const cartExpectedServeTime = useAppStore((state) => state.cartExpectedServeTime);
  const cartServeTimeTouched = useAppStore((state) => state.cartServeTimeTouched);
  const cartTasteTags = useAppStore((state) => state.cartTasteTags);
  const cartTotalCount = useAppStore(selectCartTotalCount);
  const dishes = useAppStore(selectChefMenu);
  const diningCount = useAppStore((state) =>
    selectDiningCount(state, state.cartMealDate, state.cartMealType),
  );
  /**
   * v2.2 需求 1：暂行的「回家吃」还没落库，出勤表里当然还没算上我。
   * 人数徐章要给用户看到「点头的话本餐就多少人」的真实预览，否则提交前后人数会跳一下。
   */
  const previewDiningCount = pendingSelfDining ? diningCount + 1 : diningCount;

  const setCartRemark = useAppStore((state) => state.setCartRemark);
  const toggleCartRemarkTag = useAppStore((state) => state.toggleCartRemarkTag);
  const removeFromCart = useAppStore((state) => state.removeFromCart);
  const addCartWish = useAppStore((state) => state.addCartWish);
  const removeCartWish = useAppStore((state) => state.removeCartWish);
  const setCartNote = useAppStore((state) => state.setCartNote);
  const setCartExpectedServeTime = useAppStore((state) => state.setCartExpectedServeTime);
  const toggleCartTasteTag = useAppStore((state) => state.toggleCartTasteTag);
  const submitOrder = useAppStore((state) => state.submitOrder);
  const showToast = useAppStore((state) => state.showToast);

  const [step, setStep] = useState<WizardStep>(1);
  const [wishName, setWishName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  /** 第 1 步里当前展开「微调口味」的那一行（一次只开一行，避免整屏输入框） */
  const [expandedRemarkId, setExpandedRemarkId] = useState<string | null>(null);

  /** 步骤内容滚动容器：换步必须回到顶部，否则第 3 步会继承第 1 步滚到下半截的位置 */
  const bodyScrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);

  // 步骤切换动效：direction 决定从左侧还是右侧滑入
  const slide = useRef(new Animated.Value(1)).current;
  const directionRef = useRef(1);

  // 每次进入都从第 1 步开始：上次填到第 3 步的人重新进来不该直接看到留言框
  useEffect(() => {
    directionRef.current = 1;
    setStep(1);
    setWishName('');
    setExpandedRemarkId(null);
    slide.setValue(1);
  }, [slide]);

  // 换步回到顶部
  useEffect(() => {
    bodyScrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [step]);

  const canSubmit = cart.length > 0 || cartWishes.length > 0;

  const goStep = (next: WizardStep) => {
    if (next === step) {
      return;
    }
    // 购物车与心愿菜都为空时只允许待在第 1 步：
    // 否则会滑到一个「没有菜可确认」的第 2 / 3 步，最后卡在提交按钮前
    if (!canSubmit && next !== 1) {
      showToast('先挑一道菜，或者写一道心愿菜', 'warn');
      return;
    }
    directionRef.current = next > step ? 1 : -1;
    slide.setValue(0);
    setStep(next);
    Animated.timing(slide, {
      toValue: 1,
      duration: motion.base,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  };

  const translateX = slide.interpolate({
    inputRange: [0, 1],
    outputRange: [directionRef.current * 28, 0],
  });

  const lockedOrApproved = existingOrder != null && existingOrder.status !== 'OPEN';
  const cannotOrderNow = slotEnded || lockedOrApproved;
  const isAppend = existingOrder?.status === 'OPEN';
  /**
   * v2.0.1（T-038 需求 3）：再次加菜不再走第 2 / 3 步。
   * 开饭时间与留言在首次点单时已经定过，之后随时能在三餐卡片里直接改（O21），
   * 一进加菜就再问一遍既是冗余摩擦，又有覆盖掉已经商量好的时间的风险。
   * 所以追加态钉在第 1 步（确认菜品与口味），并且不渲染步骤条。
   */
  const activeStep: WizardStep = isAppend ? 1 : step;

  /** 第 3 步的完整汇总：餐次 / 人数 / 时间 */
  const summarySlotLabel = useMemo(
    () => mealSlotLabel(cartMealDate, cartMealType),
    [cartMealDate, cartMealType],
  );

  const blockedHint = slotEnded
    ? `这一餐已经结束（${
        MEAL_TYPE_LABELS[cartMealType]
      }截单 ${MEAL_CUTOFF_TIMES[cartMealType]} 或已收尾），换一餐再点吧`
    : lockedOrApproved
      ? existingOrder?.status === 'LOCKED'
        ? '大厨已经锁单备菜，这一餐暂时不能再追加'
        : // v2.0 A3：开火与锁单必须是两句不同的话，否则用户以为等解锁还能点
          '大厨已经开火了，这道菜只能等下一餐再点'
      : null;

  const addWish = () => {
    const name = wishName.trim();
    if (name.length === 0) {
      showToast('写个想吃的菜名吧，比如「玉米排骨汤」', 'warn');
      return;
    }
    // 回车提交与「＋ 加」按钮可能前后脚一起触发，按菜名（忽略大小写）去重
    const normalized = name.toLowerCase();
    if (cartWishes.some((wish) => wish.dishName.trim().toLowerCase() === normalized)) {
      showToast(`「${name}」已经在本单的心愿菜里了`, 'warn');
      return;
    }
    addCartWish({ dishName: name, remark: null });
    setWishName('');
    showToast('心愿菜已经放进这一单了', 'success');
  };

  const handleSubmit = async () => {
    if (submitting) {
      return;
    }
    if (cannotOrderNow) {
      showToast(blockedHint ?? '这一餐暂时不能点', 'warn');
      return;
    }
    // 提交会清空购物车草稿，必须提前记下真实提交的餐次（T-039B P3-2）
    const submittedDate = cartMealDate;
    const submittedMeal = cartMealType;
    setSubmitting(true);
    try {
      // v2.2 需求 1：先把暂行的「回家吃」真正落库，成功之后才允许下单；
      // 失败（断网 / 已过截单）时直接中止，待选原封不动，按钮由 finally 复位。
      if (onBeforeSubmit) {
        const ready = await onBeforeSubmit();
        if (!ready) {
          return;
        }
      }
      // 加菜态跳过留言步：传 omitNote 避免把历史残留的 cartNote 悄悄挂到订单上（T-039B P2-4）；
      // silent: true 让页面统一弹一句准确 Toast，避免 store 先弹一条再被覆盖。
      const result = await submitOrder({ silent: true, omitNote: isAppend });
      if (!result.ok) {
        /**
         * v2.3 E4016：并发抢点（别人刚把最后一道菜占上）时服务端会拒。
         * 此处只提示、**不清空购物车**——用户挑的菜还在，删一道就能重新提交。
         */
        showToast(
          result.code === ERROR_CODES.ORDER_DISH_LIMIT_EXCEEDED && effectiveDishLimit
            ? `本餐最多点 ${effectiveDishLimit} 道菜，想加可以点「许愿」`
            : result.message,
          'warn',
        );
        return;
      }
      onSubmitted(result.id ?? useAppStore.getState().lastSubmittedOrderId ?? '', {
        appendedToExisting: result.appendedToExisting ?? isAppend,
        mealDate: submittedDate,
        mealType: submittedMeal,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const submitLabel = slotEnded
    ? '该餐次已结束，不可点餐'
    : lockedOrApproved
      ? '这一餐已锁单 / 开火'
      : isAppend
        ? cartTotalCount === 0
          ? '还没挑菜'
          : `确认加菜（共 ${cartTotalCount} 道）`
        : cart.length === 0
          ? '把心愿菜发给大厨'
          : '确认提交点单';

  return (
    <>
      {hideHeader ? null : (
        <View style={styles.sheetHeader}>
          <Text style={[typography.h2, styles.sheetTitle]} numberOfLines={1}>
            {mealSlotLabel(cartMealDate, cartMealType)}（共 {cartTotalCount} 道）
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="关闭"
            onPress={onClose}
            style={styles.sheetCloseButton}
          >
            <X size={18} strokeWidth={1.8} color={colors.inkSoft} />
          </Pressable>
        </View>
      )}

      {/* 只读人数徽章：人数不再让用户填，完全取本餐回家吃饭人数。
          加菜时人数早已随首单定好，再挂一条“本餐共 N 人”只是重复信息（v2.0.2 需求 1）。 */}
      {isAppend ? null : (
        <View style={styles.dinerBadge}>
          <Users size={14} strokeWidth={1.75} color={colors.moss} />
          <Text style={styles.dinerBadgeText}>
            本餐共 {previewDiningCount} 人回家吃饭（含大厨）
          </Text>
        </View>
      )}

      {/* 步骤指示条：只给**首次点单**用；加菜是单步一键提交，画条进度只会让人以为还要填两步 */}
      {isAppend ? null : (
        <View style={styles.stepBar}>
          {STEPS.map((item, index) => {
            const active = item.key === activeStep;
            const done = item.key < activeStep;
            return (
              <View key={item.key} style={styles.stepBarItem}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={`第 ${item.key} 步 ${item.label}`}
                  onPress={() => goStep(item.key)}
                  style={styles.stepPressable}
                >
                  <View
                    style={[
                      styles.stepDot,
                      done ? styles.stepDotDone : null,
                      active ? styles.stepDotActive : null,
                    ]}
                  >
                    {done ? (
                      <Check size={11} strokeWidth={2.2} color={colors.onCinnabar} />
                    ) : (
                      <Text style={[styles.stepDotText, active ? styles.stepDotTextOn : null]}>
                        {item.key}
                      </Text>
                    )}
                  </View>
                  <Text
                    style={[styles.stepLabel, active ? styles.stepLabelActive : null]}
                    numberOfLines={1}
                  >
                    {item.label}
                  </Text>
                </Pressable>
                {index < STEPS.length - 1 ? (
                  <ChevronRight size={12} strokeWidth={1.75} color={colors.lineStrong} />
                ) : null}
              </View>
            );
          })}
        </View>
      )}

      {/* v2.0.2 需求 1：加菜单步面板不再挂“开饭时间与留言已随这张单记下”的说明——
          顶部标题已经说清这是加菜，多一行只会让这一屏看起来还欠点什么。 */}

      <Animated.View style={[styles.stepBodyWrap, { opacity: slide, transform: [{ translateX }] }]}>
        <ScrollView
          ref={bodyScrollRef}
          style={styles.stepBody}
          contentContainerStyle={styles.stepBodyContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          // P0-1：在单 Modal 视图机里本组件是**内滚区**，外层不再包 ScrollView，
          // iOS 键盘弹起时必须自己把底部输入 / 按钮滚进视野（iPhone SE 667pt 实测）
          automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
        >
          {activeStep === 1 ? (
            <>
              {cart.length === 0 ? (
                isAppend ? (
                  cartWishes.length === 0 ? (
                    <View style={styles.emptyAppendBox}>
                      <Text style={[typography.body, styles.emptyCart]}>
                        这一单还没挑新菜，回去再选一道吧。
                      </Text>
                      {onBackToMenu ? (
                        <Button
                          label="回去再选"
                          leftIcon={<ChevronLeft size={15} strokeWidth={1.75} color={colors.ink} />}
                          variant="secondary"
                          size="sm"
                          onPress={onBackToMenu}
                        />
                      ) : null}
                    </View>
                  ) : null
                ) : (
                  <Text style={[typography.body, styles.emptyCart]}>
                    还没挑菜，往下写一道心愿菜也可以直接发大厨。
                  </Text>
                )
              ) : (
                cart.map((line) => {
                  const lineTags = line.remarkTags ?? [];
                  const trimmedRemark = line.remark.trim();
                  const expanded = expandedRemarkId === line.dishId;
                  return (
                    <View key={line.dishId} style={styles.cartLine}>
                      <View style={styles.cartLineTop}>
                        <DishThumb
                          name={line.dishName}
                          uri={resolveDishImageUrl(
                            { dishId: line.dishId, dishCoverUrl: line.coverUrl },
                            dishes,
                          )}
                          size={44}
                        />
                        <View style={styles.cartLineText}>
                          <Text style={styles.cartLineName} numberOfLines={1}>
                            {line.dishName}
                          </Text>
                          {/* 口味是「点菜当下」就选好的，这里只回显 + 微调；
                              T-042 + T-043 P3-3：统一用 trimmedRemark 避免空白备注拼出尾随「，」 */}
                          {lineTags.length > 0 || trimmedRemark.length > 0 ? (
                            <Text style={[typography.caption, styles.cartLineHint]}>
                              {lineTags.length > 0 ? `已选口味：${lineTags.join('、')}` : ''}
                              {trimmedRemark.length > 0
                                ? lineTags.length > 0
                                  ? `，${trimmedRemark}`
                                  : `口味：${trimmedRemark}`
                                : ''}
                            </Text>
                          ) : null}
                        </View>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`将 ${line.dishName} 移出待选`}
                          onPress={() => removeFromCart(line.dishId)}
                          style={styles.cartRemove}
                        >
                          <Text style={styles.cartRemoveText}>移除</Text>
                        </Pressable>
                      </View>
                      {/* 微调默认收起：第 1 步的定位是「确认」，不是「从零填口味」 */}
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ expanded }}
                        accessibilityLabel={`${expanded ? '收起' : '展开'} ${line.dishName} 的口味微调`}
                        onPress={() => setExpandedRemarkId(expanded ? null : line.dishId)}
                        style={styles.remarkToggle}
                      >
                        <Text style={styles.remarkToggleText}>
                          {expanded ? '收起口味微调' : '微调口味'}
                        </Text>
                        {expanded ? (
                          <ChevronUp size={13} strokeWidth={2} color={colors.cinnabar} />
                        ) : (
                          <ChevronDown size={13} strokeWidth={2} color={colors.cinnabar} />
                        )}
                      </Pressable>
                      {expanded ? (
                        <DishRemarkPicker
                          tags={lineTags}
                          onToggle={(tag) => toggleCartRemarkTag(line.dishId, tag)}
                          note={line.remark}
                          onChangeNote={(text) => setCartRemark(line.dishId, text)}
                        />
                      ) : null}
                    </View>
                  );
                })
              )}

              {/* 心愿菜：首次点单在这里直接输入；加菜时没有输入入口，
                  只紧凑回显本次要并进去的那几条（v2.0.2 需求 1）。 */}
              {isAppend ? (
                cartWishes.length > 0 ? (
                  <View style={styles.wishBlock}>
                    <View style={styles.blockTitleRow}>
                      <Sparkles size={15} strokeWidth={1.75} color={colors.amber} />
                      <Text style={styles.blockTitle}>本次加的心愿菜</Text>
                    </View>
                    {cartWishes.map((wish, index) => (
                      <View key={`${wish.dishName}-${index}`} style={styles.wishRow}>
                        <Text style={styles.wishName} numberOfLines={1}>
                          {wish.dishName}
                        </Text>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`删除心愿菜 ${wish.dishName}`}
                          onPress={() => removeCartWish(index)}
                          style={styles.wishRemoveButton}
                        >
                          <Text style={styles.wishRemove}>删掉</Text>
                        </Pressable>
                      </View>
                    ))}
                  </View>
                ) : null
              ) : (
                <View style={styles.wishBlock}>
                  <View style={styles.blockTitleRow}>
                    <Sparkles size={15} strokeWidth={1.75} color={colors.amber} />
                    <Text style={styles.blockTitle}>顺手加一道心愿菜</Text>
                  </View>
                  <View style={styles.wishInputRow}>
                    <TextInput
                      value={wishName}
                      onChangeText={setWishName}
                      placeholder="想吃的菜名，比如 玉米排骨汤"
                      placeholderTextColor={colors.inkMuted}
                      maxLength={40}
                      returnKeyType="done"
                      onSubmitEditing={addWish}
                      style={styles.wishInput}
                    />
                    <Button
                      label="加"
                      leftIcon={<Plus size={14} strokeWidth={2} color={colors.onCinnabar} />}
                      size="sm"
                      onPress={addWish}
                    />
                  </View>
                  {cartWishes.map((wish, index) => (
                    <View key={`${wish.dishName}-${index}`} style={styles.wishRow}>
                      <Text style={styles.wishName} numberOfLines={1}>
                        {wish.dishName}
                      </Text>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`删除心愿菜 ${wish.dishName}`}
                        onPress={() => removeCartWish(index)}
                        style={styles.wishRemoveButton}
                      >
                        <Text style={styles.wishRemove}>删掉</Text>
                      </Pressable>
                    </View>
                  ))}
                </View>
              )}
            </>
          ) : null}

          {activeStep === 2 ? (
            <>
              <View style={styles.stepSection}>
                <Text style={styles.blockTitle}>我希望几点开饭？</Text>
                <View style={styles.chipRow}>
                  {QUICK_SERVE_TIMES_BY_MEAL[cartMealType].map((time) => {
                    const active = cartExpectedServeTime === time;
                    return (
                      <Pressable
                        key={time}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => setCartExpectedServeTime(active ? null : time)}
                        style={[styles.chip, active ? styles.chipActive : null]}
                      >
                        <Text style={[styles.chipText, active ? styles.chipTextActive : null]}>
                          {time}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                {/* T-042 + T-043 P3-5：最多一行，未触碰预填值时用极短 5 字保住「不动则保留」语义 */}
                {cartExpectedServeTime ? (
                  <Text style={[typography.caption, styles.blockHint]}>
                    {cartServeTimeTouched
                      ? `已选 ${cartExpectedServeTime}`
                      : `当前 ${cartExpectedServeTime}，不动则保留`}
                  </Text>
                ) : null}
              </View>

              <View style={[styles.stepSection, styles.stepSectionDivided]}>
                <Text style={styles.blockTitle}>整餐口味提醒（可选）</Text>
                <View style={styles.chipRow}>
                  {QUICK_TASTE_TAGS.map((tag) => {
                    const active = cartTasteTags.includes(tag);
                    return (
                      <Pressable
                        key={tag}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => toggleCartTasteTag(tag)}
                        style={[styles.chip, active ? styles.chipActive : null]}
                      >
                        <Text style={[styles.chipText, active ? styles.chipTextActive : null]}>
                          {tag}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            </>
          ) : null}

          {activeStep === 3 ? (
            <>
              <View style={styles.stepSection}>
                <Text style={styles.blockTitle}>给大厨捎句话（可选）</Text>
                <TextInput
                  value={cartNote}
                  onChangeText={setCartNote}
                  placeholder="我 7 点到家，早点开火"
                  placeholderTextColor={colors.inkMuted}
                  maxLength={300}
                  style={styles.noteInput}
                  multiline
                />
              </View>

              {/* 最终确认：无边框温润纸井，一屏看全这一单要提交什么 */}
              <View style={styles.summaryWell}>
                <Text style={styles.blockTitle}>这一单确认</Text>
                <View style={styles.summaryMetaRow}>
                  <Text style={styles.summaryLine}>{summarySlotLabel}</Text>
                  <View style={styles.summaryMetaItem}>
                    <Users size={13} strokeWidth={1.75} color={colors.inkSoft} />
                    <Text style={styles.summaryLine}>{previewDiningCount} 人回家吃饭</Text>
                  </View>
                  {cartExpectedServeTime ? (
                    <View style={styles.summaryMetaItem}>
                      <Clock size={13} strokeWidth={1.75} color={colors.inkSoft} />
                      <Text style={styles.summaryLine}>希望 {cartExpectedServeTime} 开饭</Text>
                    </View>
                  ) : null}
                </View>

                {cart.length > 0 ? (
                  <View style={styles.summaryDishes}>
                    {cart.map((line) => (
                      <View key={line.dishId} style={styles.summaryDishRow}>
                        <DishThumb
                          name={line.dishName}
                          uri={resolveDishImageUrl(
                            { dishId: line.dishId, dishCoverUrl: line.coverUrl },
                            dishes,
                          )}
                          size={32}
                        />
                        <Text style={styles.summaryDishName} numberOfLines={1}>
                          {line.dishName}
                        </Text>
                        <Text style={[typography.caption, styles.summaryDishMeta]}>
                          {(line.remarkTags ?? []).length > 0
                            ? (line.remarkTags ?? []).join('、')
                            : line.remark.trim().length > 0
                              ? line.remark.trim()
                              : '口味默认'}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}

                {cartTasteTags.length > 0 ? (
                  <Text style={[typography.caption, styles.blockHint]}>
                    整餐口味：{cartTasteTags.join('、')}
                  </Text>
                ) : null}

                {cartWishes.length > 0 ? (
                  <View style={styles.summaryWishRow}>
                    <Sparkles size={13} strokeWidth={1.75} color={colors.amber} />
                    <Text style={[typography.caption, styles.summaryWish]}>
                      心愿菜：{cartWishes.map((wish) => wish.dishName).join('、')}
                    </Text>
                  </View>
                ) : null}
              </View>
            </>
          ) : null}
        </ScrollView>
      </Animated.View>

      {blockedHint ? (
        <Text style={[typography.caption, styles.blockedHint]}>{blockedHint}</Text>
      ) : null}

      {/* 底部按钮区：一步一颗主按钮，绝不让文字被截断 */}
      {activeStep === 1 ? (
        isAppend ? (
          // 加菜：没有“上一步 / 下一步”可走，就是一颗一键提交的主按钮
          <View style={styles.footer}>
            <Button
              label={submitLabel}
              size="lg"
              fullWidth
              loading={submitting}
              disabled={!canSubmit || cannotOrderNow}
              onPress={() => {
                void handleSubmit();
              }}
            />
          </View>
        ) : (
          <View style={styles.footer}>
            <Button
              label="下一步：开饭时间与忌口"
              size="lg"
              fullWidth
              disabled={!canSubmit}
              onPress={() => goStep(2)}
            />
            <Button
              label="跳过细节，直接提交"
              variant="ghost"
              size="md"
              fullWidth
              loading={submitting}
              disabled={!canSubmit || cannotOrderNow}
              onPress={() => {
                void handleSubmit();
              }}
            />
          </View>
        )
      ) : null}

      {activeStep === 2 ? (
        <View style={styles.footerRow}>
          <Button
            label="上一步"
            leftIcon={<ChevronLeft size={15} strokeWidth={1.75} color={colors.ink} />}
            variant="secondary"
            size="md"
            style={styles.footerButton}
            onPress={() => goStep(1)}
          />
          <Button
            label="下一步：留言确认"
            size="md"
            style={styles.footerButton}
            onPress={() => goStep(3)}
          />
        </View>
      ) : null}

      {activeStep === 3 ? (
        <View style={styles.footerRow}>
          <Button
            label="上一步"
            leftIcon={<ChevronLeft size={15} strokeWidth={1.75} color={colors.ink} />}
            variant="secondary"
            size="md"
            style={styles.footerButton}
            onPress={() => goStep(2)}
          />
          <Button
            label={submitLabel}
            size="md"
            style={styles.footerButton}
            loading={submitting}
            disabled={!canSubmit || cannotOrderNow}
            onPress={() => {
              void handleSubmit();
            }}
          />
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  sheetTitle: {
    flexShrink: 1,
  },
  sheetCloseButton: {
    width: touch.min,
    height: touch.min,
    borderRadius: radius.pill,
    backgroundColor: colors.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dinerBadge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: space.sm,
    paddingVertical: 5,
    borderRadius: radius.xs,
    backgroundColor: colors.mossWash,
    borderWidth: hairline,
    borderColor: colors.mossLine,
  },
  dinerBadgeText: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '600',
    color: colors.moss,
  },
  stepBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: space.xxs,
  },
  stepBarItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 1,
  },
  stepPressable: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: touch.min,
  },
  stepDot: {
    width: 20,
    height: 20,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepDotActive: {
    backgroundColor: colors.cinnabar,
    borderColor: colors.cinnabar,
  },
  stepDotDone: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  stepDotText: {
    fontFamily: fonts.num,
    fontSize: 11,
    fontWeight: '700',
    color: colors.inkMuted,
  },
  stepDotTextOn: {
    color: colors.onCinnabar,
  },
  stepLabel: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkMuted,
  },
  stepLabelActive: {
    color: colors.ink,
    fontWeight: '700',
  },
  stepBodyWrap: {
    flexShrink: 1,
  },
  stepBody: {
    flexShrink: 1,
  },
  stepBodyContent: {
    gap: space.sm,
    paddingVertical: space.xxs,
  },
  emptyAppendBox: {
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.md,
  },
  emptyCart: {
    color: colors.inkMuted,
    textAlign: 'center',
    paddingVertical: space.md,
  },
  cartLine: {
    gap: 4,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  cartLineTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  cartLineText: {
    flex: 1,
    gap: 1,
  },
  cartLineName: {
    fontFamily: fonts.body,
    fontSize: 15,
    fontWeight: '600',
    color: colors.ink,
  },
  cartLineHint: {
    color: colors.inkMuted,
  },
  cartRemove: {
    minHeight: touch.min,
    paddingHorizontal: space.sm,
    borderRadius: radius.sm,
    backgroundColor: colors.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cartRemoveText: {
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 16,
    color: colors.inkSoft,
  },
  remarkToggle: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: touch.min,
    paddingHorizontal: 2,
  },
  remarkToggleText: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.cinnabar,
  },
  wishBlock: {
    gap: 6,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  blockTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  wishInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  wishInput: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.ink,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.control,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    minHeight: touch.min,
  },
  wishRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    backgroundColor: colors.amberWash,
    borderRadius: radius.sm,
    paddingLeft: space.sm,
    paddingRight: space.xs,
    minHeight: touch.min,
  },
  wishName: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '600',
    color: colors.ink,
  },
  wishRemoveButton: {
    minHeight: touch.min,
    paddingHorizontal: space.xs,
    justifyContent: 'center',
  },
  wishRemove: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.cinnabar,
  },
  stepSection: {
    gap: 8,
  },
  stepSectionDivided: {
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  blockTitle: {
    fontFamily: fonts.brand,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '700',
    color: colors.ink,
  },
  blockHint: {
    color: colors.inkMuted,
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
  noteInput: {
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.ink,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.control,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    minHeight: 64,
    textAlignVertical: 'top',
  },
  summaryWell: {
    gap: 8,
    borderRadius: radius.md,
    backgroundColor: colors.bgSunken,
    padding: space.sm,
  },
  summaryMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.sm,
  },
  summaryMetaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  summaryLine: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.ink,
  },
  summaryDishes: {
    gap: 6,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.xs,
  },
  summaryDishRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  summaryDishName: {
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.ink,
  },
  summaryDishMeta: {
    marginLeft: 'auto',
    color: colors.inkSoft,
  },
  summaryWishRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  summaryWish: {
    color: colors.amber,
    flexShrink: 1,
  },
  blockedHint: {
    color: colors.cinnabar,
  },
  footer: {
    gap: space.xxs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
    flexShrink: 0,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
    flexShrink: 0,
  },
  footerButton: {
    flex: 1,
  },
});

export default OrderCheckoutSteps;