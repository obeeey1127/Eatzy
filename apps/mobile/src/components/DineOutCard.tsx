/**
 * 本餐外出聚餐卡片（v3.0 端方手账卡片，三餐页 / 记录页 / 厨房共用）：
 * 淘汰 🍜 emoji 与圆药丸操作条，改用 lucide Utensils + 端方素笺与克制操作按钮。
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type ViewStyle } from 'react-native';
import { MEAL_SLOT_LIMITS, type MealType } from '@eatzy/shared';
import { Utensils } from 'lucide-react-native';

import { mealSlotLabel } from '../services/mock-data';
import { useAppStore } from '../store/useAppStore';
import { colors, fonts, hairline, radius, space, touch, typography } from '../theme/tokens';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';

export interface DineOutCardProps {
  mealDate: string;
  mealType: MealType;
  venueName: string | null;
  dineOutNote: string | null;
  editable?: boolean;
  onRevoke?: () => void;
  revokeBusy?: boolean;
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
          <View style={styles.titleRow}>
            <Utensils size={16} strokeWidth={1.8} color={colors.cinnabar} />
            <Text style={styles.title}>本餐外出聚餐</Text>
          </View>
          <Text style={[typography.caption, styles.slot]}>{mealSlotLabel(mealDate, mealType)}</Text>
        </View>
        {venueName ? <Text style={styles.venue}>{venueName}</Text> : null}
        {dineOutNote ? (
          <Text style={[typography.body, styles.note]}>{dineOutNote}</Text>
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
                style={({ pressed }) => [styles.actionBtn, pressed ? styles.actionBtnPressed : null]}
              >
                <Text style={styles.actionBtnText}>{dineOutNote ? '补记一句' : '记一句'}</Text>
              </Pressable>
            ) : null}
            {onRevoke ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="撤销本餐外出"
                disabled={revokeBusy}
                onPress={onRevoke}
                style={({ pressed }) => [
                  styles.actionBtn,
                  styles.revokeBtn,
                  pressed || revokeBusy ? styles.revokeBtnPressed : null,
                ]}
              >
                <Text style={[styles.actionBtnText, styles.revokeText]}>
                  {revokeBusy ? '撤销中…' : '撤销外出'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {children}
      </View>

      <BottomSheet
        visible={editing}
        onClose={() => setEditing(false)}
        title="补记一句"
        subtitle={`${mealSlotLabel(mealDate, mealType)} 餐桌记录`}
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
    borderRadius: radius.md,
    borderWidth: hairline,
    borderColor: colors.line,
    padding: space.md,
    gap: 6,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    fontFamily: fonts.brand,
    fontSize: 18,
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
    fontSize: 14,
    lineHeight: 20,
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
  actionBtn: {
    minHeight: touch.min,
    paddingHorizontal: space.md,
    borderRadius: radius.control,
    borderWidth: hairline,
    borderColor: colors.lineStrong,
    backgroundColor: colors.bgCard,
    justifyContent: 'center',
  },
  actionBtnPressed: {
    backgroundColor: colors.bgSunken,
  },
  revokeBtn: {
    borderColor: colors.cinnabarLine,
    backgroundColor: colors.cinnabarWash,
  },
  revokeBtnPressed: {
    backgroundColor: colors.cinnabarWashPressed,
  },
  revokeText: {
    color: colors.cinnabar,
  },
  actionBtnText: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.ink,
  },
  input: {
    fontFamily: fonts.body,
    fontSize: 16,
    lineHeight: 22,
    color: colors.ink,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.control,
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
