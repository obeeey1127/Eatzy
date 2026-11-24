/**
 * v1.3 食客餐后夸菜 / 口味反馈操作栏。
 *
 * 我的订单卡片（orders.tsx）和订单详情（order/[orderId].tsx）共用，避免两处各写一份
 * 标签弹窗与重复点赞判断。
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { QUICK_FEEDBACK_TAGS } from '@eatzy/shared';

import { selectDishDetail, useAppStore } from '../store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../theme/tokens';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';

export interface DishFeedbackBarProps {
  orderId: string;
  dishId: string;
  dishName: string;
}

export function DishFeedbackBar({ orderId, dishId, dishName }: DishFeedbackBarProps) {
  const userId = useAppStore((state) => state.user?.id ?? null);
  const detail = useAppStore((state) => selectDishDetail(state, dishId));
  const createOrderReview = useAppStore((state) => state.createOrderReview);
  const showToast = useAppStore((state) => state.showToast);

  const [justLiked, setJustLiked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [note, setNote] = useState('');

  const alreadyLiked =
    justLiked ||
    (detail?.recentReviews ?? []).some(
      (review) =>
        review.orderId === orderId &&
        review.authorId === userId &&
        review.reaction === 'LIKE',
    );

  const handleLike = async () => {
    if (alreadyLiked || busy) {
      return;
    }
    setBusy(true);
    const result = await createOrderReview(orderId, dishId, { reaction: 'LIKE' });
    setBusy(false);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    setJustLiked(true);
  };

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag].slice(0, 6),
    );
  };

  const submitFeedback = async () => {
    if (busy) {
      return;
    }
    if (selectedTags.length === 0 && note.trim().length === 0) {
      showToast('点个快捷标签或写一句口味感受吧', 'warn');
      return;
    }
    setBusy(true);
    const result = await createOrderReview(orderId, dishId, {
      reaction: 'NOTE',
      quickTags: selectedTags,
      content: note.trim(),
    });
    setBusy(false);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    setSelectedTags([]);
    setNote('');
    setSheetOpen(false);
  };

  return (
    <>
      <View style={styles.row}>
        <Button
          label={alreadyLiked ? '👍 已夸好吃' : '👍 好吃再做'}
          variant={alreadyLiked ? 'ghost' : 'secondary'}
          size="sm"
          disabled={alreadyLiked || busy}
          onPress={() => {
            void handleLike();
          }}
        />
        <Button
          label="💬 留反馈"
          variant="ghost"
          size="sm"
          disabled={busy}
          onPress={() => setSheetOpen(true)}
        />
      </View>

      <BottomSheet
        visible={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={`给「${dishName}」留句反馈`}
        subtitle="选几个快捷标签或写句话，大厨下次做之前会先看到"
        footer={
          <>
            <Button
              label="发给大厨看"
              size="lg"
              fullWidth
              loading={busy}
              onPress={() => {
                void submitFeedback();
              }}
            />
            <Button label="先不写了" variant="ghost" size="sm" onPress={() => setSheetOpen(false)} />
          </>
        }
      >
        <Text style={[typography.caption, styles.label]}>快捷印象（可多选）</Text>
        <View style={styles.chipRow}>
          {QUICK_FEEDBACK_TAGS.map((tag) => {
            const active = selectedTags.includes(tag);
            return (
              <Pressable
                key={tag}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => toggleTag(tag)}
                style={[styles.chip, active ? styles.chipActive : null]}
              >
                <Text style={[styles.chipText, active ? styles.chipTextActive : null]}>{tag}</Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={[typography.caption, styles.label]}>补充一句（可留空）</Text>
        <TextInput
          value={note}
          onChangeText={setNote}
          placeholder="比如：排骨很入味，下次汤汁多留一点拌饭"
          placeholderTextColor={colors.inkMuted}
          maxLength={300}
          multiline
          style={styles.input}
        />
      </BottomSheet>
    </>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    flexWrap: 'wrap',
    marginTop: 4,
  },
  label: {
    color: colors.inkSoft,
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    paddingHorizontal: space.sm,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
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
  input: {
    fontFamily: fonts.body,
    fontSize: 15,
    color: colors.ink,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.md,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    minHeight: 80,
    textAlignVertical: 'top',
  },
});

export default DishFeedbackBar;
