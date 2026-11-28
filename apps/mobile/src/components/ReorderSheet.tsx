/**
 * v2.4「照这顿点」浮层（docs/07 §4.6）。
 *
 * 纯客户端闭环：源订单的明细 + 现有 O1/D1/O18 数据就够，不新增任何后端接口。
 * 目标餐次默认由 shared 的 `resolveNextOpenMealSlot` 选（跳过已截单、外出、已锁单/开火），
 * 用户也可以在浮层里改选——但只列出真正可用的槽位，不给「选了也提交不了」的选项。
 */
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  MEAL_TYPES,
  resolveNextOpenMealSlot,
  type MealOrder,
  type MealType,
} from '@eatzy/shared';

import { addDaysToCalendarDate, isMealSlotEnded, mealSlotLabel } from '../services/mock-data';
import { resolveDishLimit } from '../services/meal-plan';
import { buildReorderPlan, describeReorderResult } from '../services/reorder';
import {
  selectActiveDishes,
  selectActiveMembersStable,
  selectCurrentChef,
  useAppStore,
} from '../store/useAppStore';
import { useTodayCalendarDate } from '../hooks/useTodayCalendarDate';
import { colors, fonts, radius, space, touch, typography } from '../theme/tokens';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';

export interface ReorderSheetProps {
  visible: boolean;
  onClose: () => void;
  /** 作为模板的已完结订单 */
  sourceOrder: MealOrder | null;
}

interface TargetSlot {
  mealDate: string;
  mealType: MealType;
  key: string;
}

export function ReorderSheet({ visible, onClose, sourceOrder }: ReorderSheetProps) {
  const router = useRouter();
  const today = useTodayCalendarDate();
  const tomorrow = addDaysToCalendarDate(today, 1);

  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const ordersByFamily = useAppStore((state) => state.ordersByFamily);
  const settingsByFamily = useAppStore((state) => state.mealSlotSettingsByFamily);
  const attendanceByFamily = useAppStore((state) => state.attendanceByFamily);
  const dishes = useAppStore(selectActiveDishes);
  const members = useAppStore(selectActiveMembersStable);
  const chef = useAppStore(selectCurrentChef);

  const cart = useAppStore((state) => state.cart);
  const cartWishes = useAppStore((state) => state.cartWishes);
  const cartMealDate = useAppStore((state) => state.cartMealDate);
  const cartMealType = useAppStore((state) => state.cartMealType);
  const setMealSlot = useAppStore((state) => state.setMealSlot);
  const clearCart = useAppStore((state) => state.clearCart);
  const addToCart = useAppStore((state) => state.addToCart);
  const showToast = useAppStore((state) => state.showToast);
  const requestOpenOrderSheet = useAppStore((state) => state.requestOpenOrderSheet);

  const familyOrders = useMemo(
    () => (activeFamilyId ? ordersByFamily[activeFamilyId] ?? [] : []),
    [activeFamilyId, ordersByFamily],
  );
  const settings = useMemo(
    () => (activeFamilyId ? settingsByFamily[activeFamilyId] ?? {} : {}),
    [activeFamilyId, settingsByFamily],
  );
  const attendance = useMemo(
    () => (activeFamilyId ? attendanceByFamily[activeFamilyId] ?? {} : {}),
    [activeFamilyId, attendanceByFamily],
  );

  const orderInSlot = (mealDate: string, mealType: MealType): MealOrder | null =>
    familyOrders.find(
      (order) =>
        order.mealDate === mealDate &&
        order.mealType === mealType &&
        order.status !== 'CANCELLED',
    ) ?? null;

  /** 可用槽位：未结束 + 未外出 + 无单或仍在拼单（锁单后不可追加） */
  const availableSlots = useMemo<TargetSlot[]>(() => {
    const slots: TargetSlot[] = [];
    for (const mealDate of [today, tomorrow]) {
      for (const mealType of MEAL_TYPES) {
        if (isMealSlotEnded(mealDate, mealType, familyOrders).ended) {
          continue;
        }
        if (settings[`${mealDate}:${mealType}`]?.dineOut) {
          continue;
        }
        const order = orderInSlot(mealDate, mealType);
        if (order && order.status !== 'OPEN') {
          continue;
        }
        slots.push({ mealDate, mealType, key: `${mealDate}:${mealType}` });
      }
    }
    return slots;
    // orderInSlot 是纯函数派生，不需要进依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [familyOrders, settings, today, tomorrow]);

  /** 默认目标：shared 纯函数选下一个可用餐次 */
  const defaultSlot = useMemo(() => {
    const now = new Date();
    const minutes = now.getHours() * 60 + now.getMinutes();
    const slot = resolveNextOpenMealSlot({
      today,
      minutes,
      isUnavailable: (mealDate, mealType) =>
        isMealSlotEnded(mealDate, mealType, familyOrders).ended ||
        settings[`${mealDate}:${mealType}`]?.dineOut === true ||
        (() => {
          const order = orderInSlot(mealDate, mealType);
          return order !== null && order.status !== 'OPEN';
        })(),
    });
    return { mealDate: slot.mealDate, mealType: slot.mealType, key: `${slot.mealDate}:${slot.mealType}` };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [familyOrders, settings, today]);

  const [target, setTarget] = useState<TargetSlot>(defaultSlot);

  /**
   * 目标餐次必须落在「真正可用」的槽位里。
   * `resolveNextOpenMealSlot` 在两天全满时会兜底返回明天早餐，
   * 那个槽位此时不可选——不能让用户对着一个提交不了的餐次按确认。
   */
  const resolvedTarget = useMemo(
    () =>
      availableSlots.find((slot) => slot.key === target.key) ??
      availableSlots[0] ??
      defaultSlot,
    [availableSlots, defaultSlot, target.key],
  );

  useEffect(() => {
    if (!visible) {
      return;
    }
    // 每次打开都回到「函数算出来的那个餐次」，不沿用上次手动选的
    setTarget(
      availableSlots.find((slot) => slot.key === defaultSlot.key) ??
        availableSlots[0] ??
        defaultSlot,
    );
  }, [visible, defaultSlot, availableSlots]);

  const targetOrder = orderInSlot(resolvedTarget.mealDate, resolvedTarget.mealType);
  const targetAttendance =
    attendance[`${resolvedTarget.mealDate}#${resolvedTarget.mealType}`] ?? null;
  const targetGuestCount = settings[resolvedTarget.key]?.guestCount ?? 0;

  const dishLimit = useMemo(
    () =>
      resolveDishLimit({
        members,
        slot: targetAttendance
          ? { ...targetAttendance, guestCount: targetAttendance.guestCount ?? targetGuestCount }
          : null,
        guestCount: targetGuestCount,
      }),
    [members, targetAttendance, targetGuestCount],
  );

  const existingActiveDishCount = (targetOrder?.items ?? []).filter(
    (item) => item.status !== 'REJECTED',
  ).length;

  const plan = useMemo(() => {
    if (!sourceOrder) {
      return null;
    }
    return buildReorderPlan({
      sourceOrder,
      targetMealType: resolvedTarget.mealType,
      dishes,
      chefUserId: chef?.userId ?? null,
      targetItems: targetOrder?.items ?? [],
      dishLimit,
      existingActiveDishCount,
    });
  }, [
    chef?.userId,
    dishLimit,
    dishes,
    existingActiveDishCount,
    resolvedTarget.mealType,
    sourceOrder,
    targetOrder,
  ]);

  const confirm = () => {
    if (!plan || plan.picks.length === 0) {
      return;
    }
    const onTargetSlot =
      cartMealDate === resolvedTarget.mealDate && cartMealType === resolvedTarget.mealType;
    if ((cart.length > 0 || cartWishes.length > 0) && !onTargetSlot) {
      // 购物车只能绑一个餐次：跨餐次搬运会制造「早餐里看到晚餐的菜」
      clearCart();
    }
    setMealSlot(resolvedTarget.mealDate, resolvedTarget.mealType);
    for (const dish of plan.picks) {
      addToCart(dish);
    }
    showToast(`${describeReorderResult(plan, dishLimit)}，点底部按钮就能提交`, 'success');
    /**
     * v2.4 P1-5（docs/07 §4.6 第 5 步）：跳过去之后要**直接把菜单浮层打开**，
     * 让用户在预选好的那一屏上确认，而不是只切好餐次等他再点一次底部按钮。
     * 这里只写一个一次性信号，真正的「打开」由 orders.tsx 在切到目标餐次后做：
     * 它才知道那一餐有没有外出 / 是否已结束（这两个条件不满足就不该弹）。
     */
    requestOpenOrderSheet(resolvedTarget.mealDate, resolvedTarget.mealType);
    onClose();
    // 三餐页会跟着购物车餐次自动对齐（见 orders.tsx 的购物车对齐 effect）
    router.navigate('/(tabs)/orders');
  };

  const targetLabel = mealSlotLabel(resolvedTarget.mealDate, resolvedTarget.mealType);

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="照这顿点"
      subtitle={
        sourceOrder
          ? `以${mealSlotLabel(sourceOrder.mealDate, sourceOrder.mealType)}为模板，带到下一餐`
          : undefined
      }
      footer={
        <>
          <Button
            label={
              plan && plan.picks.length > 0
                ? `带入 ${plan.picks.length} 道到${targetLabel}`
                : '这一餐暂时带不了'
            }
            size="lg"
            fullWidth
            disabled={availableSlots.length === 0 || !plan || plan.picks.length === 0}
            onPress={confirm}
          />
          <Button label="先不带" variant="ghost" size="sm" onPress={onClose} />
        </>
      }
    >
      <Text style={[typography.caption, styles.hint]}>带回哪一餐</Text>
      {availableSlots.length === 0 ? (
        <Text style={[typography.caption, styles.hint]}>
          今明两天都没有可点菜的餐次了（可能都截单或已外出）。
        </Text>
      ) : (
        <View style={styles.slotRow}>
          {availableSlots.map((slot) => {
            const active = slot.key === resolvedTarget.key;
            return (
              <Pressable
                key={slot.key}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`选择${mealSlotLabel(slot.mealDate, slot.mealType)}`}
                onPress={() => setTarget(slot)}
                style={({ pressed }) => [
                  styles.slotChip,
                  active ? styles.slotChipActive : null,
                  pressed ? styles.slotChipPressed : null,
                ]}
              >
                <Text style={[styles.slotChipText, active ? styles.slotChipTextActive : null]}>
                  {mealSlotLabel(slot.mealDate, slot.mealType)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}

      {/* 预览：带入哪些、跳过哪些，先把话说清楚再让人按按钮 */}
      <View style={styles.preview}>
        <View style={styles.previewHeader}>
          <Text style={styles.previewTitle}>{targetLabel}</Text>
          <Text style={styles.previewQuota}>
            可点 {existingActiveDishCount}/{dishLimit} 道
          </Text>
        </View>
        {plan && plan.picks.length > 0 ? (
          <Text style={[typography.caption, styles.previewLine]}>
            会带入：{plan.picks.map((dish) => dish.name).join('、')}
          </Text>
        ) : (
          <Text style={[typography.caption, styles.previewLine]}>
            这一餐没有可以带过来的菜
          </Text>
        )}
        {plan && plan.skipped.length > 0 ? (
          <Text style={[typography.caption, styles.previewSkip]}>
            跳过：
            {plan.skipped.map((item) => `${item.dishName}（${item.label}）`).join('、')}
          </Text>
        ) : null}
        {plan && plan.picks.length > 0 ? (
          <Text style={[typography.caption, styles.previewHint]}>
            口味备注不会一起带过来，带入后可在菜单里再点「口味」补一句。
          </Text>
        ) : null}
      </View>
      <Text style={[typography.caption, styles.hint]}>
        最多只带到本餐上限（{dishLimit} 道），超出的会标「超出本餐名额」。
      </Text>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  hint: {
    color: colors.inkMuted,
  },
  slotRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.xs,
  },
  slotChip: {
    minHeight: touch.min,
    paddingHorizontal: space.sm,
    borderRadius: radius.sm,
    backgroundColor: colors.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  slotChipActive: {
    backgroundColor: colors.cinnabar,
  },
  slotChipPressed: {
    opacity: 0.85,
  },
  slotChipText: {
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  slotChipTextActive: {
    color: colors.onCinnabar,
  },
  preview: {
    backgroundColor: colors.bgSunken,
    borderRadius: radius.md,
    padding: space.sm,
    gap: 4,
  },
  previewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  previewTitle: {
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '700',
    color: colors.ink,
  },
  previewQuota: {
    fontFamily: fonts.num,
    fontSize: 12,
    fontWeight: '600',
    color: colors.inkSoft,
    fontVariant: ['tabular-nums'],
  },
  previewLine: {
    color: colors.inkSoft,
  },
  previewSkip: {
    color: colors.cinnabar,
  },
  previewHint: {
    color: colors.inkMuted,
  },
});

export default ReorderSheet;
