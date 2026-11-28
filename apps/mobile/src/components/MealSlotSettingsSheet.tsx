/**
 * v2.4 餐次计划浮层：本餐外出聚餐 / 今日有客 +N / 今日全天外出。
 *
 * 三条硬约束（docs/07 §4.1 / §4.3 / §5.2）：
 *  1) **单 Modal 原则**：本组件只用一个 `BottomSheet`，内部靠步骤切换（正常 ⇄ 全天外出确认），
 *     绝不出现 Modal 套 Modal；
 *  2) **两阶段外出**：先以 `confirmCancelExisting: false` 提交；若返回 E4020（本餐有进行中点单），
 *     二次确认后只对失败餐次带 `confirmCancelExisting: true` 重试；E4021（已开火）如实跳过；
 *  3) **触控热区 ≥44pt**：加减号 / 开关 / 快捷动作全部是真实 44pt，不靠 hitSlop 糊过去。
 */
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Minus, Plus, UtensilsCrossed } from 'lucide-react-native';
import {
  ERROR_CODES,
  MEAL_SLOT_LIMITS,
  MEAL_TYPES,
  MEAL_TYPE_LABELS,
  type MealType,
  type OrderStatus,
} from '@eatzy/shared';

import { useTodayCalendarDate } from '../hooks/useTodayCalendarDate';
import { confirmDestructive } from '../services/confirm';
import { addDaysToCalendarDate, mealSlotLabel } from '../services/mock-data';
import { slotDishCap } from '../services/meal-plan';
import { selectMealSlotSetting, selectSlotAttendance, useAppStore } from '../store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../theme/tokens';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';

export interface MealSlotSettingsSheetProps {
  visible: boolean;
  onClose: () => void;
  mealDate: string;
  mealType: MealType;
  /** 本餐是否已结束（结束后禁止一切修改，含撤销外出） */
  slotEnded: boolean;
  /** 本餐现有订单状态（只用于文案，真正的门禁在服务端） */
  orderStatus: OrderStatus | null;
  /** 当天三餐的订单状态，用于「今日全天外出」提示哪几餐有进行中的单 */
  todayOrderStatus?: Partial<Record<MealType, OrderStatus | null>>;
}

export function MealSlotSettingsSheet({
  visible,
  onClose,
  mealDate,
  mealType,
  slotEnded,
  orderStatus,
  todayOrderStatus,
}: MealSlotSettingsSheetProps) {
  const setting = useAppStore((state) => selectMealSlotSetting(state, mealDate, mealType));
  const attendance = useAppStore((state) => selectSlotAttendance(state, mealDate, mealType));
  const updateMealSlotSetting = useAppStore((state) => state.updateMealSlotSetting);
  const bulkDineOut = useAppStore((state) => state.bulkDineOut);
  const showToast = useAppStore((state) => state.showToast);

  const [guestCount, setGuestCount] = useState(setting.guestCount);
  const [dineOut, setDineOut] = useState(setting.dineOut);
  const [venueName, setVenueName] = useState(setting.venueName ?? '');
  const [dineOutNote, setDineOutNote] = useState(setting.dineOutNote ?? '');
  const [busy, setBusy] = useState(false);
  // P2-9：全天外出按钮要说「今日 / 明日」，日期基准必须跟着日历翻页走，不能写死「今天」
  const today = useTodayCalendarDate();
  const dayWord = mealDate === today ? '今日' : mealDate === addDaysToCalendarDate(today, 1) ? '明日' : mealDate;

  // 每次打开都从真相重置草稿：上次取消的编辑不该静默粘到下一次
  useEffect(() => {
    if (!visible) {
      return;
    }
    setGuestCount(setting.guestCount);
    setDineOut(setting.dineOut);
    setVenueName(setting.venueName ?? '');
    setDineOutNote(setting.dineOutNote ?? '');
  }, [visible, setting.guestCount, setting.dineOut, setting.venueName, setting.dineOutNote]);

  /** 访客数步进器只在「未结束 + 未外出」时可用（契约 §4.2） */
  const guestEditable = !slotEnded && !setting.dineOut && !dineOut;

  /** 本餐上限预览：把草稿里的访客数喂给同一份 shared 纯函数 */
  const previewDishLimit = useMemo(() => {
    if (!attendance) {
      return null;
    }
    return slotDishCap({ members: attendance.members, guestCount }).dishLimit;
  }, [attendance, guestCount]);

  const pendingOrderStatuses = useMemo(() => {
    const map: Partial<Record<MealType, OrderStatus | null>> = todayOrderStatus ?? {};
    return map;
  }, [todayOrderStatus]);

  /** 地点 / 备注统一按 trim 后的值比较与提交：服务端存的就是 trim 后的 */
  const trimmedVenue = venueName.trim();
  const trimmedNote = dineOutNote.trim();

  const saveSlot = async () => {
    if (busy) {
      return;
    }
    const dineOutChanged = dineOut !== setting.dineOut;
    const guestChanged = guestCount !== setting.guestCount;
    /**
     * v2.4 P1-4：地点 / 备注也是可以被单独修改的字段。
     * 只比对 `dineOut` 与 `guestCount` 会把「已外出、只想改餐厅名」的提交判成
     * 「这一餐没有改动」直接关掉浮层——用户点了保存却什么也没变。
     */
    const venueChanged = dineOut && trimmedVenue !== (setting.venueName ?? '');
    const noteChanged = dineOut && trimmedNote !== (setting.dineOutNote ?? '');
    if (!dineOutChanged && !guestChanged && !venueChanged && !noteChanged) {
      showToast('这一餐没有改动', 'info');
      onClose();
      return;
    }
    setBusy(true);
    try {
      const payloadBase = {
        mealDate,
        mealType,
        ...(guestChanged ? { guestCount } : {}),
        // 只有「本餐确实是外出」时才允许带地点 / 备注（否则服务端回 E4026）
        ...(venueChanged ? { venueName: trimmedVenue.length > 0 ? trimmedVenue : null } : {}),
        ...(noteChanged ? { dineOutNote: trimmedNote.length > 0 ? trimmedNote : null } : {}),
      };
      if (!dineOutChanged) {
        // 已外出餐次改地点 / 备注，或未外出餐次只改来客人数，都走这条正常提交路径
        const result = await updateMealSlotSetting(payloadBase);
        showToast(result.message, result.ok ? 'success' : 'warn');
        if (result.ok) {
          onClose();
        }
        return;
      }
      if (!dineOut) {
        // 撤销外出：把地点/备注一起清掉（服务端也会强制清空，这里只是显式表达意图）
        const result = await updateMealSlotSetting({
          ...payloadBase,
          dineOut: false,
          venueName: null,
          dineOutNote: null,
        });
        showToast(
          result.ok ? '本餐已恢复可点菜，原订单不会自动恢复' : result.message,
          result.ok ? 'success' : 'warn',
        );
        if (result.ok) {
          onClose();
        }
        return;
      }

      // 开启外出：两阶段
      const first = await updateMealSlotSetting({
        ...payloadBase,
        dineOut: true,
        venueName: trimmedVenue.length > 0 ? trimmedVenue : null,
        dineOutNote: trimmedNote.length > 0 ? trimmedNote : null,
        confirmCancelExisting: false,
      });
      if (first.ok) {
        showToast(first.message, 'success');
        onClose();
        return;
      }
      if (first.code === ERROR_CODES.MEAL_SLOT_DINE_OUT_CONFIRM_REQUIRED) {
        const confirmed = await confirmDestructive({
          title: '取消本餐点单并标记外出？',
          message:
            '本餐已经有进行中的点单，标记外出会把它取消（家人会收到通知）。撤销外出后原订单不会自动恢复。',
          confirmLabel: '取消点单并外出',
          cancelLabel: '先不外出',
        });
        if (!confirmed) {
          return;
        }
        const second = await updateMealSlotSetting({
          ...payloadBase,
          dineOut: true,
          venueName: trimmedVenue.length > 0 ? trimmedVenue : null,
          dineOutNote: trimmedNote.length > 0 ? trimmedNote : null,
          confirmCancelExisting: true,
        });
        showToast(second.message, second.ok ? 'success' : 'warn');
        if (second.ok) {
          onClose();
        }
        return;
      }
      if (first.code === ERROR_CODES.MEAL_SLOT_DINE_OUT_BLOCKED) {
        showToast('本餐已开火或已完成，不能切换为外出聚餐', 'warn');
        return;
      }
      showToast(first.message, 'warn');
    } finally {
      setBusy(false);
    }
  };

  const runWholeDay = async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    try {
      /**
       * P2-10：用户在浮层里填的地点 / 备注要跟着「全天外出」一起落到每一餐，
       * 否则批量标完之后还得逐餐再补一遍地点。
       */
      const venuePayload = trimmedVenue.length > 0 ? trimmedVenue : null;
      const notePayload = trimmedNote.length > 0 ? trimmedNote : null;
      // 第一步：不确认，先看哪些餐次能直接标上（部分成功非原子，与 O24 一致）
      const first = await bulkDineOut({
        mealDate,
        venueName: venuePayload,
        dineOutNote: notePayload,
        confirmCancelExisting: false,
      });
      const results = first.results ?? [];
      const labelOf = (meal: MealType) => MEAL_TYPE_LABELS[meal];
      const okTypes = results.flatMap((item) => (item.ok ? [item.mealType] : []));
      const needConfirm = results.flatMap((item) =>
        !item.ok && item.code === ERROR_CODES.MEAL_SLOT_DINE_OUT_CONFIRM_REQUIRED
          ? [item.mealType]
          : [],
      );
      const blocked = results.flatMap((item) =>
        !item.ok && item.code === ERROR_CODES.MEAL_SLOT_DINE_OUT_BLOCKED
          ? [item.mealType]
          : [],
      );
      const otherErrors = results.flatMap((item) =>
        !item.ok &&
        item.code !== ERROR_CODES.MEAL_SLOT_DINE_OUT_CONFIRM_REQUIRED &&
        item.code !== ERROR_CODES.MEAL_SLOT_DINE_OUT_BLOCKED
          ? [`${labelOf(item.mealType)}：${item.message}`]
          : [],
      );

      let confirmedTypes: MealType[] = [];
      let cancelledCount = 0;
      if (needConfirm.length > 0) {
        const confirmed = await confirmDestructive({
          title: `${needConfirm.map(labelOf).join('、')}有进行中的点单`,
          message: '取消这些餐次的点单并继续标记全天外出？撤销外出后原订单不会自动恢复。',
          confirmLabel: '取消并继续',
          cancelLabel: '先不标记',
        });
        if (confirmed) {
          // 只对失败的那几餐带 confirmCancelExisting=true 重试（契约要求的两阶段交互）
          const second = await bulkDineOut({
            mealDate,
            mealTypes: needConfirm,
            venueName: venuePayload,
            dineOutNote: notePayload,
            confirmCancelExisting: true,
          });
          const secondResults = second.results ?? [];
          confirmedTypes = secondResults.flatMap((item) => (item.ok ? [item.mealType] : []));
          cancelledCount = secondResults.filter(
            (item) => item.ok && item.cancelledOrderId !== null,
          ).length;
        } else if (blocked.length === 0 && otherErrors.length === 0 && okTypes.length === 0) {
          onClose();
          return;
        }
      }

      const marked = [...okTypes, ...confirmedTypes];
      const parts: string[] = [];
      if (marked.length > 0) {
        parts.push(`已标记 ${marked.map(labelOf).join('、')}外出聚餐`);
      }
      if (cancelledCount > 0) {
        parts.push(`顺带取消了 ${cancelledCount} 个点单`);
      }
      if (blocked.length > 0) {
        parts.push(`${blocked.map(labelOf).join('、')}已开火，已跳过`);
      }
      parts.push(...otherErrors);

      showToast(
        parts.filter(Boolean).join('；') || '没标记成功，稍后再试',
        marked.length > 0 ? 'success' : 'warn',
      );
      if (marked.length > 0) {
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const adjustGuest = (delta: number) => {
    if (!guestEditable) {
      return;
    }
    setGuestCount((current) =>
      Math.max(0, Math.min(MEAL_SLOT_LIMITS.guestCountMax, current + delta)),
    );
  };

  const slotLabel = mealSlotLabel(mealDate, mealType);
  const todayHasActiveOrder = MEAL_TYPES.some((type) => {
    const status = pendingOrderStatuses[type];
    return status === 'OPEN' || status === 'LOCKED';
  });

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="餐次计划"
      subtitle={`${slotLabel}，外出吃还是在家吃，提前跟家里说一声`}
      footer={
        <>
          <Button
            label={setting.dineOut && !dineOut ? '撤销外出' : '保存这一餐'}
            size="lg"
            fullWidth
            loading={busy}
            onPress={() => {
              void saveSlot();
            }}
          />
          <Button label="先不改" variant="ghost" size="sm" onPress={onClose} />
        </>
      }
    >
      {slotEnded ? (
        <Text style={[typography.caption, styles.hint]}>
          这一餐已经结束，外出与来客人数不能再改了。
        </Text>
      ) : null}

      {/* ① 今日有客 +N */}
      <View style={styles.block}>
        <View style={styles.blockHeader}>
          <Text style={styles.blockTitle}>今日有客</Text>
          {previewDishLimit !== null && guestEditable ? (
            <Text style={[typography.caption, styles.blockHint]}>
              本餐上限将变为 {previewDishLimit} 道
            </Text>
          ) : null}
        </View>
        <View style={styles.stepperRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="减少一位客人"
            disabled={!guestEditable || guestCount === 0}
            onPress={() => adjustGuest(-1)}
            style={({ pressed }) => [
              styles.stepperButton,
              !guestEditable || guestCount === 0 ? styles.stepperDisabled : null,
              pressed && guestEditable ? styles.stepperPressed : null,
            ]}
          >
            <Minus size={18} strokeWidth={1.8} color={colors.ink} />
          </Pressable>
          <View style={styles.stepperValue}>
            <Text style={styles.stepperNumber}>{guestCount}</Text>
            <Text style={[typography.caption, styles.stepperUnit]}>位客人</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="增加一位客人"
            disabled={!guestEditable || guestCount >= MEAL_SLOT_LIMITS.guestCountMax}
            onPress={() => adjustGuest(1)}
            style={({ pressed }) => [
              styles.stepperButton,
              !guestEditable || guestCount >= MEAL_SLOT_LIMITS.guestCountMax
                ? styles.stepperDisabled
                : null,
              pressed && guestEditable ? styles.stepperPressed : null,
            ]}
          >
            <Plus size={18} strokeWidth={1.8} color={colors.ink} />
          </Pressable>
        </View>
        <Text style={[typography.caption, styles.hint]}>
          {setting.dineOut
            ? '本餐已外出聚餐，来客人数不能单独调整'
            : guestCount === 0
              ? '没有客人就保持 0，不占任何提示位'
              : `人数与点菜上限都会把 ${guestCount} 位客人算进去`}
        </Text>
      </View>

      {/* ② 本餐外出聚餐 */}
      <View style={styles.block}>
        <View style={styles.switchRow}>
          <View style={styles.switchText}>
            <Text style={styles.blockTitle}>本餐外出聚餐</Text>
            <Text style={[typography.caption, styles.blockHint]}>
              {orderStatus === 'OPEN' || orderStatus === 'LOCKED'
                ? '本餐已有进行中的点单，标记外出会取消它'
                : '标上之后，家人不用再问「回来吃吗」'}
            </Text>
          </View>
          <Switch
            value={dineOut}
            disabled={slotEnded || busy}
            onValueChange={setDineOut}
            accessibilityLabel="本餐外出聚餐"
            trackColor={{ false: colors.line, true: colors.cinnabarWash }}
            thumbColor={dineOut ? colors.cinnabar : colors.bgCard}
          />
        </View>

        {dineOut ? (
          <>
            <Text style={[typography.caption, styles.fieldLabel]}>餐厅 / 地点（可留空）</Text>
            <TextInput
              value={venueName}
              onChangeText={setVenueName}
              placeholder="比如：海底捞（万象城店）"
              placeholderTextColor={colors.inkMuted}
              maxLength={MEAL_SLOT_LIMITS.venueNameMax}
              editable={!slotEnded}
              style={styles.input}
            />
            <Text style={[typography.caption, styles.fieldLabel]}>备注（可留空）</Text>
            <TextInput
              value={dineOutNote}
              onChangeText={setDineOutNote}
              placeholder="比如：给妈妈过生日"
              placeholderTextColor={colors.inkMuted}
              maxLength={MEAL_SLOT_LIMITS.dineOutNoteMax}
              editable={!slotEnded}
              style={styles.input}
            />
          </>
        ) : null}
      </View>

      {/* ③ 今日全天外出快捷动作 */}
      {!setting.dineOut ? (
        <View style={styles.block}>
          <Text style={styles.blockTitle}>{dayWord}全天外出</Text>
          <Text style={[typography.caption, styles.blockHint]}>
            一次把{dayWord}还没结束的餐次都标成外出；已开火的餐次会自动跳过。
            {todayHasActiveOrder ? '有餐次正在拼单，会先问你一句。' : ''}
          </Text>
          <Button
            label={`${dayWord}全天外出`}
            leftIcon={<UtensilsCrossed size={16} strokeWidth={1.75} color={colors.ink} />}
            variant="secondary"
            size="md"
            fullWidth
            loading={busy}
            disabled={slotEnded && !todayHasActiveOrder}
            onPress={() => {
              void runWholeDay();
            }}
          />
        </View>
      ) : (
        <View style={styles.block}>
          <Text style={[typography.caption, styles.hint]}>
            本餐已标记外出
            {setting.dineOutSetByName ? `（${setting.dineOutSetByName}设定）` : ''}
            {setting.venueName ? `，地点：${setting.venueName}` : ''}。撤销后本餐恢复可点菜，原订单不会自动恢复。
          </Text>
        </View>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  block: {
    gap: space.xxs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  blockHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  blockTitle: {
    fontFamily: fonts.body,
    fontSize: 15,
    fontWeight: '700',
    color: colors.ink,
  },
  blockHint: {
    color: colors.inkMuted,
    flexShrink: 1,
  },
  hint: {
    color: colors.inkMuted,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginTop: space.xxs,
  },
  stepperButton: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperPressed: {
    backgroundColor: colors.cinnabarWash,
    borderColor: colors.cinnabar,
  },
  stepperDisabled: {
    opacity: 0.4,
  },
  stepperValue: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
    minWidth: 88,
    justifyContent: 'center',
  },
  stepperNumber: {
    fontFamily: fonts.num,
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700',
    color: colors.ink,
    fontVariant: ['tabular-nums'],
  },
  stepperUnit: {
    color: colors.inkSoft,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 44,
  },
  switchText: {
    flex: 1,
    gap: 2,
  },
  fieldLabel: {
    color: colors.inkSoft,
    marginTop: space.xxs,
  },
  input: {
    fontFamily: fonts.body,
    fontSize: 16,
    color: colors.ink,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.control,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    minHeight: 48,
  },
});

export default MealSlotSettingsSheet;
