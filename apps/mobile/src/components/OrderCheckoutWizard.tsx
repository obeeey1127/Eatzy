/**
 * v1.7 三步引导式点单向导（食客提交点单的唯一入口）。
 *
 * 为什么改：v1.6 之前购物车是一张「菜品清单 + 心愿菜 + 用餐人数 + 开饭时间 +
 * 口味忌口 + 留言」的超长表单，一屏塞不下、填到一半就失去耐心。现在拆成三张
 * 小卡片，每步只问一件事：
 *   ① 选菜（顺带心愿菜）→ ② 几人几点 → ③ 口味留言 → 提交
 *
 * 两条不能破坏的底线：
 *  - 「跳过细节，直接提交」永远在第 1 步，不强制任何人填满三步；
 *  - 餐次已结束 / 已锁单开火时主按钮保持禁用，并给出明确原因，不做「点了才报错」。
 *
 * 步骤切换用纯 Animated 水平滑入 + 淡入（零新增原生依赖，三端一致）。
 */
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  Animated,
  Easing,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  MEAL_CUTOFF_TIMES,
  MEAL_TYPE_LABELS,
  QUICK_SERVE_TIMES_BY_MEAL,
  QUICK_TASTE_TAGS,
  type MealOrder,
} from '@eatzy/shared';

import { mealSlotLabel } from '../services/mock-data';
import { selectCartTotalCount, useAppStore } from '../store/useAppStore';
import { colors, fonts, hairline, motion, radius, space, touch, typography } from '../theme/tokens';
import { Button } from './Button';

type WizardStep = 1 | 2 | 3;

const STEPS: { key: WizardStep; label: string }[] = [
  { key: 1, label: '选菜' },
  { key: 2, label: '人数时间' },
  { key: 3, label: '口味确认' },
];

/** 快捷人数胶囊：6 表示「6 人以上」，后端上限 20，这里只做家常饭的常用档 */
const DINER_COUNT_OPTIONS = [1, 2, 3, 4, 5, 6] as const;

export interface OrderCheckoutWizardProps {
  visible: boolean;
  onClose: () => void;
  /** 当前餐次已结束（已过当天截单时刻或已完成） */
  slotEnded: boolean;
  /** 当前餐次已有的订单（OPEN / LOCKED / APPROVED），决定「新建」还是「追加」 */
  existingOrder: MealOrder | null;
  /** 提交成功：把 orderId 交回页面去跳结果页 */
  onSubmitted: (orderId: string) => void;
}

export function OrderCheckoutWizard({
  visible,
  onClose,
  slotEnded,
  existingOrder,
  onSubmitted,
}: OrderCheckoutWizardProps) {
  const cart = useAppStore((state) => state.cart);
  const cartWishes = useAppStore((state) => state.cartWishes);
  const cartNote = useAppStore((state) => state.cartNote);
  const cartMealDate = useAppStore((state) => state.cartMealDate);
  const cartMealType = useAppStore((state) => state.cartMealType);
  const cartDinersCount = useAppStore((state) => state.cartDinersCount);
  const cartExpectedServeTime = useAppStore((state) => state.cartExpectedServeTime);
  const cartTasteTags = useAppStore((state) => state.cartTasteTags);
  const cartTotalCount = useAppStore(selectCartTotalCount);

  const setCartRemark = useAppStore((state) => state.setCartRemark);
  const removeFromCart = useAppStore((state) => state.removeFromCart);
  const addCartWish = useAppStore((state) => state.addCartWish);
  const removeCartWish = useAppStore((state) => state.removeCartWish);
  const setCartNote = useAppStore((state) => state.setCartNote);
  const setCartDinersCount = useAppStore((state) => state.setCartDinersCount);
  const setCartExpectedServeTime = useAppStore((state) => state.setCartExpectedServeTime);
  const toggleCartTasteTag = useAppStore((state) => state.toggleCartTasteTag);
  const submitOrder = useAppStore((state) => state.submitOrder);
  const showToast = useAppStore((state) => state.showToast);

  const [step, setStep] = useState<WizardStep>(1);
  const [wishName, setWishName] = useState('');
  const [submitting, setSubmitting] = useState(false);

  /** 步骤内容滚动容器：换步必须回到顶部，否则第 3 步会继承第 1 步的滚到下半截 */
  const bodyScrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);

  // 步骤切换动效：direction 决定从左侧还是右侧滑入
  const slide = useRef(new Animated.Value(1)).current;
  const directionRef = useRef(1);

  // 每次打开都从第 1 步开始：上次填到第 3 步的人重新进来不该直接看到留言框
  useEffect(() => {
    if (!visible) {
      return;
    }
    directionRef.current = 1;
    setStep(1);
    setWishName('');
    slide.setValue(1);
  }, [slide, visible]);

  // 换步回到顶部：在第 1 步滚到菜品中段时切到第 3 步，不该一睁眼就看见留言框
  useEffect(() => {
    bodyScrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [step]);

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
  const canSubmit = cart.length > 0 || cartWishes.length > 0;
  const isAppend = existingOrder?.status === 'OPEN';

  const summary = useMemo(() => {
    const parts = [
      mealSlotLabel(cartMealDate, cartMealType),
      `${cartTotalCount} 道菜`,
    ];
    if (cartWishes.length > 0) {
      parts.push(`${cartWishes.length} 道心愿菜`);
    }
    if (typeof cartDinersCount === 'number' && cartDinersCount > 0) {
      parts.push(`${cartDinersCount}人`);
    }
    if (cartExpectedServeTime) {
      parts.push(`${cartExpectedServeTime}开饭`);
    }
    return parts.join(' · ');
  }, [
    cartDinersCount,
    cartExpectedServeTime,
    cartMealDate,
    cartMealType,
    cartTotalCount,
    cartWishes.length,
  ]);

  const blockedHint = slotEnded
    ? `这一餐已经结束（${
        MEAL_TYPE_LABELS[cartMealType]
      }截单 ${MEAL_CUTOFF_TIMES[cartMealType]} 或已收尾），换一餐再点吧`
    : lockedOrApproved
      ? existingOrder?.status === 'LOCKED'
        ? '大厨已经锁单备菜，这一餐暂时不能再追加'
        : '大厨已经开火，这一餐就等开饭吧'
      : null;

  const addWish = () => {
    const name = wishName.trim();
    if (name.length === 0) {
      showToast('写个想吃的菜名吧，比如「玉米排骨汤」', 'warn');
      return;
    }
    // 回车提交与「＋ 加」按钮可能前后脚一起触发，按菜名（忽略大小写）去重，
    // 否则同一道心愿菜会被加两遍（v1.7 review P1-8）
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
    setSubmitting(true);
    const result = await submitOrder();
    setSubmitting(false);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    onSubmitted(result.id ?? useAppStore.getState().lastSubmittedOrderId ?? '');
  };

  const submitLabel = slotEnded
    ? '该餐次已结束，不可点餐'
    : lockedOrApproved
      ? '这一餐已锁单 / 开火'
      : isAppend
        ? '确认追加进本单 ✓'
        : cart.length === 0
          ? '把心愿菜发给大厨 ✓'
          : '确认提交点单 ✓';

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.flex}
        // Android 上 padding 会把整块往上顶出一截空白，用 height 更稳（v1.7 review P1-7）
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="收起点单面板">
          <Pressable style={styles.sheet} onPress={() => undefined}>
            <View style={styles.sheetHandle} />

            <View style={styles.sheetHeader}>
              <Text style={[typography.h2, styles.sheetTitle]} numberOfLines={1}>
                {mealSlotLabel(cartMealDate, cartMealType)} · 共 {cartTotalCount} 道
              </Text>
              <Pressable onPress={onClose} hitSlop={8}>
                <Text style={[typography.caption, styles.sheetClose]}>收起 ▾</Text>
              </Pressable>
            </View>

            {/* 步骤指示条：可点击回跳 */}
            <View style={styles.stepBar}>
              {STEPS.map((item, index) => {
                const active = item.key === step;
                const done = item.key < step;
                return (
                  <View key={item.key} style={styles.stepBarItem}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      accessibilityLabel={`第 ${item.key} 步 ${item.label}`}
                      onPress={() => goStep(item.key)}
                      hitSlop={6}
                      style={styles.stepPressable}
                    >
                      <View
                        style={[
                          styles.stepDot,
                          done ? styles.stepDotDone : null,
                          active ? styles.stepDotActive : null,
                        ]}
                      >
                        <Text
                          style={[
                            styles.stepDotText,
                            done || active ? styles.stepDotTextOn : null,
                          ]}
                        >
                          {done ? '✓' : item.key}
                        </Text>
                      </View>
                      <Text
                        style={[styles.stepLabel, active ? styles.stepLabelActive : null]}
                        numberOfLines={1}
                      >
                        {item.label}
                      </Text>
                    </Pressable>
                    {index < STEPS.length - 1 ? <Text style={styles.stepArrow}>→</Text> : null}
                  </View>
                );
              })}
            </View>

            <Animated.View
              style={[styles.stepBodyWrap, { opacity: slide, transform: [{ translateX }] }]}
            >
              <ScrollView
                ref={bodyScrollRef}
                style={styles.stepBody}
                contentContainerStyle={styles.stepBodyContent}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
              >
                {step === 1 ? (
                  <>
                    {cart.length === 0 ? (
                      <Text style={[typography.body, styles.emptyCart]}>
                        还没挑菜，往下写一道心愿菜也可以直接发大厨。
                      </Text>
                    ) : (
                      cart.map((line) => (
                        <View key={line.dishId} style={styles.cartLine}>
                          <View style={styles.cartLineTop}>
                            <Text style={styles.cartLineName} numberOfLines={1}>
                              {line.dishName}
                            </Text>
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

                    {/* 心愿菜：紧凑一块，不用再单开一个弹窗 */}
                    <View style={styles.wishBlock}>
                      <Text style={styles.blockTitle}>✨ 顺手加一道心愿菜</Text>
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
                        <Button label="＋ 加" size="sm" onPress={addWish} />
                      </View>
                      {cartWishes.length === 0 ? (
                        <Text style={[typography.caption, styles.blockHint]}>
                          菜库里没有的菜也能点，大厨看到会回「记下了」或「下次吧」。
                        </Text>
                      ) : (
                        cartWishes.map((wish, index) => (
                          <View key={`${wish.dishName}-${index}`} style={styles.wishRow}>
                            <Text style={styles.wishName} numberOfLines={1}>
                              {wish.dishName}
                            </Text>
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
                  </>
                ) : null}

                {step === 2 ? (
                  <>
                    <View style={styles.stepCard}>
                      <Text style={styles.blockTitle}>今天几人吃饭？</Text>
                      <View style={styles.chipRow}>
                        {DINER_COUNT_OPTIONS.map((count) => {
                          const active = cartDinersCount === count;
                          return (
                            <Pressable
                              key={count}
                              accessibilityRole="button"
                              accessibilityState={{ selected: active }}
                              onPress={() =>
                                // 再点一次同一个档位 = 取消，不强迫用户必须选人数
                                setCartDinersCount(active ? null : count)
                              }
                              style={[styles.chip, active ? styles.chipActive : null]}
                            >
                              <Text
                                style={[styles.chipText, active ? styles.chipTextActive : null]}
                              >
                                {count >= 6 ? '6人+' : `${count}人`}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                      <Text style={[typography.caption, styles.blockHint]}>
                        {cartDinersCount
                          ? `按 ${cartDinersCount} 人份准备`
                          : '不选也行，大厨按家里人数估'}
                      </Text>
                    </View>

                    <View style={styles.stepCard}>
                      <Text style={styles.blockTitle}>希望几点开饭？</Text>
                      <View style={styles.chipRow}>
                        {QUICK_SERVE_TIMES_BY_MEAL[cartMealType].map((time) => {
                          const active = cartExpectedServeTime === time;
                          return (
                            <Pressable
                              key={time}
                              accessibilityRole="button"
                              accessibilityState={{ selected: active }}
                              onPress={() => setCartExpectedServeTime(time)}
                              style={[styles.chip, active ? styles.chipActive : null]}
                            >
                              <Text
                                style={[styles.chipText, active ? styles.chipTextActive : null]}
                              >
                                {time}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                      <Text style={[typography.caption, styles.blockHint]}>
                        {cartExpectedServeTime
                          ? `预计 ${cartExpectedServeTime} 开饭，大厨会照着备菜`
                          : '不选也行，按这一餐的常规时间开饭'}
                      </Text>
                    </View>
                  </>
                ) : null}

                {step === 3 ? (
                  <>
                    <View style={styles.summaryBar}>
                      <Text style={styles.summaryText} numberOfLines={1}>
                        {summary}
                      </Text>
                    </View>

                    <View style={styles.stepCard}>
                      <Text style={styles.blockTitle}>口味 / 忌口（可多选）</Text>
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
                              <Text
                                style={[styles.chipText, active ? styles.chipTextActive : null]}
                              >
                                {tag}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>

                    <View style={styles.stepCard}>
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
                  </>
                ) : null}
              </ScrollView>
            </Animated.View>

            {blockedHint ? (
              <Text style={[typography.caption, styles.blockedHint]}>{blockedHint}</Text>
            ) : null}

            {/* 底部按钮区：一步一颗主按钮，绝不让文字被截断 */}
            {step === 1 ? (
              <View style={styles.footer}>
                <Button
                  label="下一步：安排时间人数 →"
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
            ) : null}

            {step === 2 ? (
              <View style={styles.footerRow}>
                <Button
                  label="← 上一步"
                  variant="secondary"
                  size="md"
                  style={styles.footerButton}
                  onPress={() => goStep(1)}
                />
                <Button
                  label="下一步：口味留言 →"
                  size="md"
                  style={styles.footerButton}
                  onPress={() => goStep(3)}
                />
              </View>
            ) : null}

            {step === 3 ? (
              <View style={styles.footerRow}>
                <Button
                  label="← 上一步"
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
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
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
    gap: space.xs,
    maxHeight: '92%',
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
  // 步骤指示条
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
    minHeight: touch.min - 8,
  },
  stepDot: {
    width: 20,
    height: 20,
    borderRadius: 10,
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
  stepArrow: {
    fontFamily: fonts.num,
    fontSize: 12,
    color: colors.line,
    marginHorizontal: 2,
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
  emptyCart: {
    color: colors.inkMuted,
    textAlign: 'center',
    paddingVertical: space.md,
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
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    minHeight: 40,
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
  wishName: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '600',
    color: colors.ink,
  },
  wishRemove: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.cinnabar,
  },
  // 每一步的独立小卡片
  stepCard: {
    gap: 6,
    borderWidth: hairline,
    borderColor: colors.line,
    borderRadius: radius.md,
    backgroundColor: colors.bgCard,
    padding: space.sm,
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
  // 本单摘要条
  summaryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.bgSunken,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
  },
  summaryText: {
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkSoft,
  },
  blockedHint: {
    color: colors.cinnabar,
  },
  footer: {
    gap: space.xxs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  footerButton: {
    flex: 1,
  },
});

export default OrderCheckoutWizard;
