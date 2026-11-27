/**
 * v2.4「🍜 本餐外出聚餐」卡片（三餐页 / 记录页共用）。
 *
 * 为什么要有这张卡：本餐 `dineOut === true` 时，原来的「🏠 本餐回家吃饭吗？」询问区
 * 和底部点菜按钮必须整块消失——饭都不在家吃，还问回不回家、还给点菜按钮，
 * 是这一版最不能出现的误导。
 *
 * 卡内自带的「补记一句」用**本组件自己的** `BottomSheet`（不是 Modal 套 Modal）：
 * 外出聚餐没有订单，任何人（而不只是大厨）都能随时补一句餐桌日记（O25）。
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type ViewStyle } from 'react-native';
import { MEAL_SLOT_LIMITS, type MealType } from '@eatzy/shared';

import { mealSlotLabel } from '../services/mock-data';
import { useAppStore } from '../store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../theme/tokens';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';

export interface DineOutCardProps {
  mealDate: string;
  mealType: MealType;
  venueName: string | null;
  dineOutNote: string | null;
  /**
   * 是否能补记。记录页的历史餐次也允许（这正是「补记」的意义）；
   * 只有明确不该编辑的场景（比如只读的历史快照）才传 false。
   */
  editable?: boolean;
  /** 大厨在厨房页可以直接撤销外出（三餐/记录页不传） */
  onRevoke?: () => void;
  revokeBusy?: boolean;
  /**
   * 卡片底部的可选内容（v2.4 Wave B 餐桌实拍条挂在这里）。
   * 为什么用 children 而不是在卡片里直接写：外出卡片在记录页 / 三餐页 / 厨房都很常见，
   * 但「能不能传照片」只有页面知道（进行中的餐次不行），卡片不替业务下判断。
   */
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function DineOutCard({
  mealDate,
  mealType,
  venueName,
  dineOutNote,
  editable = true,
  onRevoke,
  revokeBusy = false,
  children,
  style,
}: DineOutCardProps) {
  const updateDineOutNote = useAppStore((state) => state.updateDineOutNote);
  const showToast = useAppStore((state) => state.showToast);

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(dineOutNote ?? '');
  const [busy, setBusy] = useState(false);

  // 外部数据（WS / 别人补记）变了就跟着走，避免打开时还显示旧文案
  useEffect(() => {
    if (!editing) {
      setDraft(dineOutNote ?? '');
    }
  }, [dineOutNote, editing]);

  const submit = async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    const result = await updateDineOutNote(
      mealDate,
      mealType,
      draft.trim().length > 0 ? draft.trim() : null,
    );
    setBusy(false);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    setEditing(false);
    showToast(result.message, 'success');
  };

  return (
    <>
      <View style={[styles.card, style]}>
        <View style={styles.header}>
          <Text style={styles.title}>🍜 本餐外出聚餐</Text>
          <Text style={[typography.caption, styles.slot]}>{mealSlotLabel(mealDate, mealType)}</Text>
        </View>
        {venueName ? <Text style={styles.venue}>{venueName}</Text> : null}
        {dineOutNote ? (
          <Text style={[typography.caption, styles.note]}>{dineOutNote}</Text>
        ) : (
          <Text style={[typography.caption, styles.noteEmpty]}>
            {editable ? '吃完记得留一句，下次还能翻回来看看' : '这一餐没有留下备注'}
          </Text>
        )}
        {editable || onRevoke ? (
          <View style={styles.actionRow}>
            {editable ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={dineOutNote ? '补记外出聚餐备注' : '记一句外出聚餐备注'}
                onPress={() => {
                  setDraft(dineOutNote ?? '');
                  setEditing(true);
                }}
                // 44pt 热区由 `editPill` 的 minHeight 保证（见样式注释）
                style={({ pressed }) => [styles.editPill, pressed ? styles.editPillPressed : null]}
              >
                <Text style={styles.editPillText}>{dineOutNote ? '补记一句' : '记一句'}</Text>
              </Pressable>
            ) : null}
            {onRevoke ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="撤销本餐外出"
                disabled={revokeBusy}
                onPress={onRevoke}
                style={({ pressed }) => [
                  styles.editPill,
                  styles.revokePill,
                  pressed || revokeBusy ? styles.editPillPressed : null,
                ]}
              >
                <Text style={[styles.editPillText, styles.revokeText]}>
                  {revokeBusy ? '撤销中…' : '撤销外出'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {/*
          v2.4 Wave B 餐桌实拍条挂在这里。
          分隔线由 `MealPhotoStrip` 自己画（`withTopDivider`）：它没照片也不让拍时会
          `return null`，连发丝线一起消失。以前由这张卡片包一层带 border 的 View 判断，
          而 `children` 永远是一个元素（即使它渲染成 null），于是卡片底部会多出一条空的发丝线。
        */}
        {children}
      </View>

      {/* 单 Modal 原则：卡片自己只挂这一个浮层，编辑在浮层内联完成 */}
      <BottomSheet
        visible={editing}
        onClose={() => setEditing(false)}
        title="补记一句"
        subtitle={`${mealSlotLabel(mealDate, mealType)} · 餐桌上的话，随时都能补`}
        scrollable={false}
        footer={
          <>
            <Button
              label="保存"
              size="lg"
              fullWidth
              loading={busy}
              onPress={() => {
                void submit();
              }}
            />
            <Button
              label="先不写"
              variant="ghost"
              size="sm"
              onPress={() => setEditing(false)}
            />
          </>
        }
      >
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder="比如：锅底点了鸳鸯，小宝吃了两碗虾滑"
          placeholderTextColor={colors.inkMuted}
          maxLength={MEAL_SLOT_LIMITS.dineOutNoteMax}
          multiline
          style={styles.input}
        />
        <Text style={[typography.caption, styles.counter]}>
          {draft.length}/{MEAL_SLOT_LIMITS.dineOutNoteMax}
        </Text>
      </BottomSheet>
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.bgCard,
    borderRadius: radius.lg,
    borderWidth: hairline,
    borderColor: colors.line,
    padding: space.md,
    gap: 4,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  title: {
    fontFamily: fonts.brand,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.ink,
  },
  slot: {
    color: colors.inkMuted,
  },
  venue: {
    fontFamily: fonts.body,
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '600',
    color: colors.cinnabar,
  },
  note: {
    color: colors.inkSoft,
  },
  noteEmpty: {
    color: colors.inkMuted,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    marginTop: space.xxs,
  },
  editPill: {
    // P2-7：真实 44pt 热区（不靠 hitSlop——卡片有 padding，父容器会把外扩的命中区裁掉）
    minHeight: 44,
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
    justifyContent: 'center',
  },
  editPillPressed: {
    backgroundColor: colors.cinnabarWash,
  },
  revokePill: {
    borderColor: colors.cinnabar,
  },
  revokeText: {
    color: colors.cinnabar,
  },
  editPillText: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  input: {
    fontFamily: fonts.body,
    fontSize: 16,
    lineHeight: 22,
    color: colors.ink,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.md,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    minHeight: 90,
    textAlignVertical: 'top',
  },
  counter: {
    alignSelf: 'flex-end',
    color: colors.inkMuted,
  },
});

export default DineOutCard;
