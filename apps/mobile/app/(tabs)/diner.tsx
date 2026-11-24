/**
 * P10 点餐首页（食客视角门面）。
 *   今日掌勺卡片 → 餐次切换 → 盲盒入口 → 分类筛选 → 菜品卡片流 → 购物车浮条 → P12 结果页。
 *
 * v1.1 单厨师制：数据源改成 `selectChefMenu`（只展示当前活跃厨师的菜），
 * 并进入页 / 厨师变化时把购物车裁到当前厨师菜单内——后端 O2 会强校验归属，
 * 前端不能让人选了又报 E3004。
 */
import { Redirect, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  DISH_CATEGORIES,
  DISH_CATEGORY_LABELS,
  MEAL_TYPES,
  MEAL_TYPE_LABELS,
  type DishCategory,
  type DishSummary,
  type MealType,
} from '@eatzy/shared';

import {
  BlindboxModal,
  Button,
  Card,
  DishStatusTag,
  EmptyState,
  FloatingCartBar,
  TabScaffold,
  TagBadge,
} from '../../src/components';
import {
  addDaysToCalendarDate,
  mealSlotLabel,
  todayCalendarDate,
} from '../../src/services/mock-data';
import {
  selectChefMenu,
  selectCartCount,
  selectCurrentChef,
  selectMyRole,
  useAppStore,
} from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../../src/theme/tokens';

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
  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const ordersByFamily = useAppStore((state) => state.ordersByFamily);

  const setMealSlot = useAppStore((state) => state.setMealSlot);
  const addToCart = useAppStore((state) => state.addToCart);
  const setCartQuantity = useAppStore((state) => state.setCartQuantity);
  const setCartRemark = useAppStore((state) => state.setCartRemark);
  const setCartNote = useAppStore((state) => state.setCartNote);
  const applyBlindbox = useAppStore((state) => state.applyBlindbox);
  const submitOrder = useAppStore((state) => state.submitOrder);
  const showToast = useAppStore((state) => state.showToast);

  const [category, setCategory] = useState<DishCategory | 'ALL'>('ALL');
  const [cartOpen, setCartOpen] = useState(false);
  const [blindboxOpen, setBlindboxOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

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

  // 深链守卫：厨师直接打开 /(tabs)/diner 时回厨房（Tab 隐藏不阻止深链，§5 风险 14）
  if (myRole === 'CHEF') {
    return <Redirect href="/(tabs)/kitchen" />;
  }

  function handleRollBlindbox() {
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

  return (
    <TabScaffold
      title="今晚吃什么"
      subtitle={`${mealSlotLabel(cartMealDate, cartMealType)} · ${dishes.length} 道菜`}
      headerRight={
        <Button
          label="摇盲盒"
          variant="ghost"
          size="sm"
          onPress={handleRollBlindbox}
          textStyle={styles.blindboxLabel}
        />
      }
      footer={
        <FloatingCartBar
          count={cartCount}
          caption={mealSlotLabel(cartMealDate, cartMealType)}
          onPress={() => setCartOpen(true)}
        />
      }
    >
      {/* 今日掌勺：新中式卡片，把「谁在做饭」放到第一屏最上面 */}
      {chef ? (
        <Card tone="plain" padding={space.md} style={styles.chefCard}>
          <View style={styles.chefRow}>
            <View style={styles.chefAvatar}>
              <Text style={styles.chefAvatarText}>{chef.nickname.slice(0, 1)}</Text>
            </View>
            <View style={styles.chefText}>
              <View style={styles.chefTitleRow}>
                <Text style={styles.chefLabel}>今日掌勺</Text>
                <TagBadge label="唯一大厨" tone="cinnabar" solid />
              </View>
              <Text style={styles.chefName} numberOfLines={1}>
                {chef.nickname}
              </Text>
              <Text style={[typography.caption, styles.chefMeta]}>
                {dishes.length > 0 ? `${dishes.length} 道拿手菜` : '菜库还空着'}
              </Text>
            </View>
          </View>
          <View style={styles.chefActions}>
            <Button
              label="申请我来做"
              variant="secondary"
              size="sm"
              onPress={() => router.push('/family/members')}
              style={styles.chefAction}
            />
            <Button
              label="查看交接"
              variant="ghost"
              size="sm"
              onPress={() => router.push('/family/members')}
              style={styles.chefAction}
            />
          </View>
        </Card>
      ) : (
        <EmptyState
          illustration="empty-menu"
          title="家里还没有掌勺的大厨"
          description="去家庭成员页看看，让一位家人接手大厨，今晚才有菜可点。"
          actionLabel="去家庭成员"
          onAction={() => router.push('/family/members')}
        />
      )}

      {/* 餐次切换：今天/明天 × 早/午/晚 */}
      <View style={styles.slotBar}>
        <View style={styles.chipRow}>
          {[today, tomorrow].map((date) => {
            const active = cartMealDate === date;
            return (
              <Pressable
                key={date}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setMealSlot(date, cartMealType)}
                style={[styles.chip, active ? styles.chipActive : null]}
              >
                <Text style={[styles.chipText, active ? styles.chipTextActive : null]}>
                  {date === today ? '今天' : '明天'}
                </Text>
              </Pressable>
            );
          })}
          <View style={styles.chipDivider} />
          {MEAL_TYPES.map((mealType: MealType) => {
            const active = cartMealType === mealType;
            return (
              <Pressable
                key={mealType}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setMealSlot(cartMealDate, mealType)}
                style={[styles.chip, active ? styles.chipActive : null]}
              >
                <Text style={[styles.chipText, active ? styles.chipTextActive : null]}>
                  {MEAL_TYPE_LABELS[mealType]}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {existingOrder ? (
        <Card tone="wash" padding={space.sm}>
          <Pressable onPress={() => router.push({ pathname: '/order/[orderId]', params: { orderId: existingOrder.id } })}>
            <Text style={[typography.caption, styles.existingHint]}>
              {existingOrder.status === 'OPEN'
                ? `${mealSlotLabel(existingOrder.mealDate, existingOrder.mealType)}已经有单子了，提交会追加进同一单。点这里看已点的菜 →`
                : existingOrder.status === 'LOCKED'
                  ? '这餐大厨已经锁单在备菜，暂时不能再追加，下一餐再点吧。'
                  : '这餐已经开火了，下一餐再点吧。'}
            </Text>
          </Pressable>
        </Card>
      ) : null}

      {/* 分类筛选 */}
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
              onPress={() => router.push({ pathname: '/dish/[dishId]', params: { dishId: dish.id } })}
              onAdd={() => {
                addToCart(dish, 1);
                showToast(`「${dish.name}」进购物车了`, 'success');
              }}
            />
          ))}
        </View>
      )}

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
                {mealSlotLabel(cartMealDate, cartMealType)} · 共 {cartCount} 道
              </Text>
              <Pressable onPress={() => setCartOpen(false)} hitSlop={8}>
                <Text style={[typography.caption, styles.sheetClose]}>收起 ▾</Text>
              </Pressable>
            </View>

            {cart.length === 0 ? (
              <Text style={[typography.body, styles.emptyCart]}>
                购物车还是空的，挑两道菜再提交。
              </Text>
            ) : (
              cart.map((line) => (
                <View key={line.dishId} style={styles.cartLine}>
                  <View style={styles.cartLineTop}>
                    <Text style={styles.cartLineName} numberOfLines={1}>
                      {line.dishName}
                    </Text>
                    <View style={styles.stepper}>
                      <Pressable
                        accessibilityLabel={`减少一份 ${line.dishName}`}
                        onPress={() => setCartQuantity(line.dishId, line.quantity - 1)}
                        hitSlop={6}
                        style={styles.stepButton}
                      >
                        <Text style={styles.stepText}>−</Text>
                      </Pressable>
                      <Text style={styles.stepValue}>{line.quantity}</Text>
                      <Pressable
                        accessibilityLabel={`增加一份 ${line.dishName}`}
                        onPress={() => setCartQuantity(line.dishId, line.quantity + 1)}
                        hitSlop={6}
                        style={styles.stepButton}
                      >
                        <Text style={styles.stepText}>＋</Text>
                      </Pressable>
                    </View>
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

            <TextInput
              value={cartNote}
              onChangeText={setCartNote}
              placeholder="给大厨捎句话：我 7 点到家，早点开火"
              placeholderTextColor={colors.inkMuted}
              maxLength={300}
              style={styles.noteInput}
              multiline
            />

            <Button
              label={existingOrder?.status === 'OPEN' ? '追加进这一单' : '提交点单'}
              size="lg"
              fullWidth
              loading={submitting}
              disabled={
                cart.length === 0 || (existingOrder != null && existingOrder.status !== 'OPEN')
              }
              onPress={() => {
                void handleSubmit();
              }}
            />
          </Pressable>
        </Pressable>
      </Modal>

      <BlindboxModal
        visible={blindboxOpen}
        onClose={() => setBlindboxOpen(false)}
        onApply={(plan) => applyBlindbox(plan)}
        onGoToDishes={() => router.push('/(tabs)/dishes')}
      />
    </TabScaffold>
  );
}

function DishCard({
  dish,
  onPress,
  onAdd,
}: {
  dish: DishSummary;
  onPress: () => void;
  onAdd: () => void;
}) {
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
        <View style={styles.dishMetaRow}>
          <Text style={styles.dishMeta}>
            {dish.prepTimeMinutes ? `${dish.prepTimeMinutes} 分钟` : '用时不定'}
          </Text>
          <DishStatusTag status={dish.status} />
        </View>
        <View style={styles.dishFooter}>
          <TagBadge label={DISH_CATEGORY_LABELS[dish.category]} tone="muted" />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`把 ${dish.name} 加进购物车`}
            onPress={onAdd}
            hitSlop={6}
            style={styles.addButton}
          >
            <Text style={styles.addButtonText}>＋</Text>
          </Pressable>
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  blindboxLabel: {
    fontWeight: '700',
  },
  chefCard: {
    gap: space.sm,
  },
  chefRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  chefAvatar: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.cinnabar,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chefAvatarText: {
    fontFamily: fonts.brand,
    fontSize: 20,
    fontWeight: '700',
    color: colors.onCinnabar,
  },
  chefText: {
    flex: 1,
    gap: 1,
  },
  chefTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  chefLabel: {
    fontFamily: fonts.body,
    fontSize: 11,
    letterSpacing: 1,
    color: colors.inkMuted,
  },
  chefName: {
    fontFamily: fonts.brand,
    fontSize: 20,
    lineHeight: 27,
    fontWeight: '700',
    color: colors.ink,
  },
  chefMeta: {
    color: colors.inkMuted,
  },
  chefActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.xs,
  },
  chefAction: {
    flex: 1,
  },
  slotBar: {
    marginBottom: space.xxs,
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  chip: {
    paddingHorizontal: space.sm,
    paddingVertical: 7,
    borderRadius: radius.pill,
    backgroundColor: colors.bgSunken,
    borderWidth: hairline,
    borderColor: colors.line,
    minHeight: 34,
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
  chipDivider: {
    width: hairline,
    height: 20,
    backgroundColor: colors.line,
    marginHorizontal: 2,
  },
  existingHint: {
    color: colors.cinnabar,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  dishCard: {
    width: '48%',
  },
  dishCover: {
    height: 96,
    backgroundColor: colors.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dishCoverChar: {
    fontFamily: fonts.brand,
    fontSize: 40,
    color: colors.ink,
    opacity: 0.8,
  },
  dishCoverDish: {
    position: 'absolute',
    width: 64,
    height: 64,
    borderRadius: 32,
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
    maxHeight: '88%',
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
    minWidth: 16,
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
});