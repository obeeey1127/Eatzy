/**
 * v2.4「今日推荐 / 清冰箱」设置浮层（D8）。
 *
 * 入口只在「大厨 + 自己名下菜品」出现（docs/07 §4.4 的权限口径），
 * 所以这个浮层不做任何权限判断——调用方已经把关，这里只负责「写一句 ≤30 字的小字」。
 */
import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput } from 'react-native';
import { MEAL_SLOT_LIMITS, isFeaturedToday, type DishSummary } from '@eatzy/shared';

import { todayCalendarDate } from '../services/mock-data';
import { useAppStore } from '../store/useAppStore';
import { colors, fonts, radius, space, typography } from '../theme/tokens';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';

export interface FeaturedNoteSheetProps {
  visible: boolean;
  onClose: () => void;
  dish: DishSummary | null;
}

export function FeaturedNoteSheet({ visible, onClose, dish }: FeaturedNoteSheetProps) {
  const setDishFeatured = useAppStore((state) => state.setDishFeatured);
  const showToast = useAppStore((state) => state.showToast);

  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const featuredToday = dish
    ? isFeaturedToday(dish.featuredDate, todayCalendarDate())
    : false;

  useEffect(() => {
    if (!visible) {
      return;
    }
    setNote(featuredToday ? dish?.featuredNote ?? '' : '');
  }, [visible, featuredToday, dish?.featuredNote]);

  const save = async (featured: boolean) => {
    if (!dish || busy) {
      return;
    }
    setBusy(true);
    const result = await setDishFeatured(dish.id, {
      featured,
      featuredNote: featured ? (note.trim().length > 0 ? note.trim() : null) : null,
    });
    setBusy(false);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    showToast(result.message, 'success');
    onClose();
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="今日推荐"
      subtitle={
        dish ? `把「${dish.name}」置顶给家人看，过了 0 点自动失效` : undefined
      }
      scrollable={false}
      footer={
        <>
          <Button
            label={featuredToday ? '更新推荐小字' : '设为今日推荐'}
            size="lg"
            fullWidth
            loading={busy}
            disabled={!dish}
            onPress={() => {
              void save(true);
            }}
          />
          {featuredToday ? (
            <Button
              label="取消今日推荐"
              variant="ghost"
              size="sm"
              disabled={busy}
              onPress={() => {
                void save(false);
              }}
            />
          ) : (
            <Button label="先不设" variant="ghost" size="sm" onPress={onClose} />
          )}
        </>
      }
    >
      <Text style={[typography.caption, styles.hint]}>
        小字可留空。写清「为什么推荐」会更像家里人说的话，比如「冰箱剩半颗白菜」。
      </Text>
      <TextInput
        value={note}
        onChangeText={setNote}
        placeholder="比如：冰箱剩半颗白菜"
        placeholderTextColor={colors.inkMuted}
        maxLength={MEAL_SLOT_LIMITS.featuredNoteMax}
        style={styles.input}
      />
      <Text style={[typography.caption, styles.counter]}>
        {note.length}/{MEAL_SLOT_LIMITS.featuredNoteMax}
      </Text>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  hint: {
    color: colors.inkMuted,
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
  counter: {
    alignSelf: 'flex-end',
    fontFamily: fonts.num,
    fontVariant: ['tabular-nums'],
    color: colors.inkMuted,
  },
});

export default FeaturedNoteSheet;
