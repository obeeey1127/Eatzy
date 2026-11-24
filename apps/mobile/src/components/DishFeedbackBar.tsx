/**
 * v1.5 电商式三档餐品评价操作栏（优 / 良 / 中 + 可选快捷标签与评语）。
 *
 * 我的订单卡片（orders.tsx）和订单详情（order/[orderId].tsx）共用：
 *  - 未评：展示三档清晰按钮（🌟 优 / 👍 良 / 🤔 中），点击后弹出确认面板可一键提交或附带口味标签/评语；
 *  - 已评：展示已评档位（若由 15 天规则自动补评，标注「默认好评」），禁止重复评价。
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  AUTO_REVIEW_DAYS,
  QUICK_FEEDBACK_TAGS,
  REVIEW_RATINGS,
  REVIEW_RATING_LABELS,
  type ReviewRating,
} from '@eatzy/shared';

import { selectDishDetail, selectOrderById, useAppStore } from '../store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../theme/tokens';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';

export interface DishFeedbackBarProps {
  orderId: string;
  dishId: string;
  dishName: string;
}

const RATING_SHORT: Record<ReviewRating, string> = {
  EXCELLENT: '🌟 优',
  GOOD: '👍 良',
  AVERAGE: '🤔 中',
};

const RATING_DETAIL: Record<ReviewRating, string> = {
  EXCELLENT: '🌟 优 · 超赞',
  GOOD: '👍 良 · 不错',
  AVERAGE: '🤔 中 · 一般',
};

export function DishFeedbackBar({ orderId, dishId, dishName }: DishFeedbackBarProps) {
  const userId = useAppStore((state) => state.user?.id ?? null);
  const order = useAppStore((state) => selectOrderById(state, orderId));
  const detail = useAppStore((state) => selectDishDetail(state, dishId));
  const createOrderReview = useAppStore((state) => state.createOrderReview);
  const showToast = useAppStore((state) => state.showToast);

  const [busy, setBusy] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [selectedRating, setSelectedRating] = useState<ReviewRating>('EXCELLENT');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [note, setNote] = useState('');

  // 同时读取订单内嵌 reviews 与菜品详情 recentReviews，保证刷新前后都准确识别已评价状态
  const orderReview = (order?.reviews ?? []).find(
    (review) => review.dishId === dishId && review.authorId === userId,
  );
  const detailReview = (detail?.recentReviews ?? []).find(
    (review) => review.orderId === orderId && review.authorId === userId,
  );
  const existing = orderReview ?? detailReview ?? null;

  const existingRating: ReviewRating | null = existing
    ? existing.rating ?? (existing.reaction === 'LIKE' ? 'EXCELLENT' : 'GOOD')
    : null;

  const openWithRating = (rating: ReviewRating) => {
    setSelectedRating(rating);
    setSheetOpen(true);
  };

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag].slice(0, 6),
    );
  };

  const submitRating = async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    const result = await createOrderReview(orderId, dishId, {
      rating: selectedRating,
      reaction: selectedRating === 'EXCELLENT' ? 'LIKE' : 'NOTE',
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

  if (existing && existingRating) {
    const isAuto = Boolean(existing.isAutoDefault);
    const tags = existing.quickTags ?? [];
    const snippet = existing.content?.trim() ?? '';
    return (
      <View style={styles.ratedBox}>
        <View style={styles.ratedHeader}>
          <Text style={styles.ratedBadge}>
            已评：{RATING_DETAIL[existingRating]}
          </Text>
          {isAuto ? <Text style={styles.autoTag}>系统默认好评</Text> : null}
        </View>
        {tags.length > 0 ? (
          <Text style={styles.ratedMeta}>{tags.join(' · ')}</Text>
        ) : null}
        {snippet.length > 0 && !isAuto ? (
          <Text style={styles.ratedSnippet} numberOfLines={2}>
            “{snippet}”
          </Text>
        ) : null}
      </View>
    );
  }

  return (
    <>
      <View style={styles.unratedWrap}>
        <View style={styles.tierRow}>
          {REVIEW_RATINGS.map((tier) => (
            <Pressable
              key={tier}
              accessibilityRole="button"
              accessibilityLabel={`给${dishName}评${REVIEW_RATING_LABELS[tier]}`}
              disabled={busy}
              onPress={() => openWithRating(tier)}
              style={({ pressed }) => [
                styles.tierBtn,
                tier === 'EXCELLENT' ? styles.tierBtnPrimary : null,
                pressed ? styles.tierBtnPressed : null,
              ]}
            >
              <Text
                style={[
                  styles.tierBtnText,
                  tier === 'EXCELLENT' ? styles.tierBtnTextPrimary : null,
                ]}
              >
                {RATING_SHORT[tier]}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      <BottomSheet
        visible={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={`评价「${dishName}」`}
        subtitle={`选个档位即可提交，超过 ${AUTO_REVIEW_DAYS} 天未评价将自动默认好评`}
        footer={
          <>
            <Button
              label={`提交「${REVIEW_RATING_LABELS[selectedRating]}」`}
              size="lg"
              fullWidth
              loading={busy}
              onPress={() => {
                void submitRating();
              }}
            />
            <Button label="稍后再评" variant="ghost" size="sm" onPress={() => setSheetOpen(false)} />
          </>
        }
      >
        <Text style={[typography.caption, styles.label]}>这顿吃着怎么样？（必选）</Text>
        <View style={styles.sheetTierRow}>
          {REVIEW_RATINGS.map((tier) => {
            const active = selectedRating === tier;
            return (
              <Pressable
                key={tier}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setSelectedRating(tier)}
                style={[styles.sheetTierPill, active ? styles.sheetTierPillActive : null]}
              >
                <Text
                  style={[
                    styles.sheetTierText,
                    active ? styles.sheetTierTextActive : null,
                  ]}
                >
                  {RATING_DETAIL[tier]}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={[typography.caption, styles.label]}>快捷印象（可选）</Text>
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
  unratedWrap: {
    marginTop: 6,
  },
  tierRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tierBtn: {
    flex: 1,
    minHeight: 36,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tierBtnPrimary: {
    backgroundColor: colors.cinnabarWash,
    borderColor: colors.cinnabar,
  },
  tierBtnPressed: {
    opacity: 0.78,
  },
  tierBtnText: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.ink,
    textAlign: 'center',
  },
  tierBtnTextPrimary: {
    color: colors.cinnabar,
  },
  ratedBox: {
    marginTop: 6,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.sm,
    backgroundColor: colors.bgSunken,
    gap: 2,
  },
  ratedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  ratedBadge: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.moss,
  },
  autoTag: {
    fontFamily: fonts.body,
    fontSize: 11,
    color: colors.inkMuted,
  },
  ratedMeta: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkSoft,
  },
  ratedSnippet: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkSoft,
  },
  label: {
    color: colors.inkSoft,
  },
  sheetTierRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  sheetTierPill: {
    paddingHorizontal: space.sm,
    paddingVertical: 10,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
    minHeight: 42,
    justifyContent: 'center',
  },
  sheetTierPillActive: {
    backgroundColor: colors.cinnabar,
    borderColor: colors.cinnabar,
  },
  sheetTierText: {
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '600',
    color: colors.ink,
  },
  sheetTierTextActive: {
    color: colors.onCinnabar,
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
