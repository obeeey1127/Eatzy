/**
 * v2.4「我的常驻忌口」浮层（A11）。
 *
 * 两个取舍：
 *  - 标签只给 `DIETARY_AVOID_TAGS` 固定词表：自定义需求走自由备注，
 *    否则一年后家里会攒出 40 个同义标签，厨房提醒条变成噪音；
 *  - 每个胶囊都是真实的 44pt 命中面（不是 32pt + hitSlop）：手上有油时也要点得中。
 */
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Check } from 'lucide-react-native';
import { DIETARY_AVOID_TAGS, MEAL_SLOT_LIMITS, type DietaryAvoidTag } from '@eatzy/shared';

import { useAppStore } from '../store/useAppStore';
import { colors, fonts, radius, space, touch, typography } from '../theme/tokens';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';

export interface DietaryProfileSheetProps {
  visible: boolean;
  onClose: () => void;
}

export function DietaryProfileSheet({ visible, onClose }: DietaryProfileSheetProps) {
  const user = useAppStore((state) => state.user);
  const updateDietaryProfile = useAppStore((state) => state.updateDietaryProfile);
  const showToast = useAppStore((state) => state.showToast);

  const [tags, setTags] = useState<DietaryAvoidTag[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!visible) {
      return;
    }
    const raw = user?.dietaryAvoidTags ?? [];
    setTags(
      raw.filter((tag): tag is DietaryAvoidTag =>
        (DIETARY_AVOID_TAGS as readonly string[]).includes(tag),
      ),
    );
    setNote(user?.dietaryNote ?? '');
  }, [visible, user?.dietaryAvoidTags, user?.dietaryNote]);

  const toggleTag = (tag: DietaryAvoidTag) => {
    setTags((current) => {
      if (current.includes(tag)) {
        return current.filter((item) => item !== tag);
      }
      // 到上限就不再默默吞掉点击：给出明确一句，用户知道该先取消一个
      if (current.length >= MEAL_SLOT_LIMITS.dietaryTagsMax) {
        showToast(`最多选 ${MEAL_SLOT_LIMITS.dietaryTagsMax} 个忌口标签`, 'warn');
        return current;
      }
      return [...current, tag];
    });
  };

  const save = async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    const result = await updateDietaryProfile({
      dietaryAvoidTags: tags,
      dietaryNote: note.trim().length > 0 ? note.trim() : null,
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
      title="我的常驻忌口"
      subtitle="家里人备菜前会看到这些，改一次长期有效"
      footer={
        <>
          <Button
            label="保存忌口"
            size="lg"
            fullWidth
            loading={busy}
            onPress={() => {
              void save();
            }}
          />
          <Button label="先不改" variant="ghost" size="sm" onPress={onClose} />
        </>
      }
    >
      <View style={styles.hintRow}>
        <Text style={[typography.caption, styles.hint]}>
          最多选 {MEAL_SLOT_LIMITS.dietaryTagsMax} 个
        </Text>
        <Text style={[typography.caption, styles.hintCount]}>
          已选 {tags.length} 个
        </Text>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipRow}
      >
        {DIETARY_AVOID_TAGS.map((tag) => {
          const active = tags.includes(tag);
          return (
            <Pressable
              key={tag}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: active }}
              accessibilityLabel={tag}
              onPress={() => toggleTag(tag)}
              style={({ pressed }) => [
                styles.chip,
                active ? styles.chipActive : null,
                pressed ? styles.chipPressed : null,
              ]}
            >
              {active ? <Check size={14} strokeWidth={2.2} color={colors.onCinnabar} /> : null}
              <Text style={[styles.chipText, active ? styles.chipTextActive : null]}>
                {tag}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <Text style={[typography.caption, styles.fieldLabel]}>再补一句（可留空）</Text>
      <TextInput
        value={note}
        onChangeText={setNote}
        placeholder="比如：汤别太咸，辣椒另放一碟"
        placeholderTextColor={colors.inkMuted}
        maxLength={MEAL_SLOT_LIMITS.dietaryNoteMax}
        multiline
        style={styles.input}
      />
      <Text style={[typography.caption, styles.counter]}>
        {note.length}/{MEAL_SLOT_LIMITS.dietaryNoteMax}
      </Text>
      <Text style={[typography.caption, styles.hint]}>
        忌口只在本家庭内可见；注销账号时会被清空。
      </Text>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  hintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  hint: {
    color: colors.inkMuted,
  },
  hintCount: {
    fontFamily: fonts.num,
    fontVariant: ['tabular-nums'],
    color: colors.inkSoft,
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingVertical: 2,
  },
  chip: {
    minHeight: touch.min,
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: space.sm,
    borderRadius: radius.sm,
    backgroundColor: colors.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipActive: {
    backgroundColor: colors.cinnabar,
  },
  chipPressed: {
    opacity: 0.85,
  },
  chipText: {
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  chipTextActive: {
    color: colors.onCinnabar,
  },
  fieldLabel: {
    color: colors.inkSoft,
    marginTop: space.xs,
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
    minHeight: 72,
    textAlignVertical: 'top',
  },
  counter: {
    alignSelf: 'flex-end',
    fontFamily: fonts.num,
    fontVariant: ['tabular-nums'],
    color: colors.inkMuted,
  },
});

export default DietaryProfileSheet;
