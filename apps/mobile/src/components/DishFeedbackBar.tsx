/**
 * 三档餐品评价操作栏（v3.0 零 emoji + 端方印章档位）：
 * 淘汰 🌟 / 👍 / 🤔 与圆药丸按钮，改用端方汉字品评档位 + lucide 细线图标 + 真实 44pt 热区。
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
import { Award, Minus, ThumbsUp } from 'lucide-react-native';

import { selectDishDetail, selectOrderById, useAppStore } from '../store/useAppStore';
import { colors, fonts, hairline, radius, space, touch, typography } from '../theme/tokens';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';

export interface DishFeedbackBarProps {
  orderId: string;
  dishId: string;
  dishName: string;
}

const RATING_SHORT: Record<ReviewRating, string> = {
  EXCELLENT: '优',
  GOOD: '良',
  AVERAGE: '中',
};

const RATING_DETAIL: Record<ReviewRating, string> = {
  EXCELLENT: '优 · 超赞',
  GOOD: '良 · 不错',
  AVERAGE: '中 · 一般',
};

function RatingGlyph({ tier, color, size = 14 }: { tier: ReviewRating; color: string; size?: number }) {
  if (tier === 'EXCELLENT') {
    return <Award size={size} strokeWidth={1.9} color={color} />;
  }
  if (tier === 'GOOD') {
    return <ThumbsUp size={size} strokeWidth={1.9} color={color} />;
  }
  return <Minus size={size} strokeWidth={1.9} color={color} />;
}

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
          <RatingGlyph tier={existingRating} color={colors.moss} size={13} />
          <Text style={styles.ratedBadge}>已评 {RATING_DETAIL[existingRating]}</Text>
          {isAuto ? <Text style={styles.autoTag}>系统默认好评</Text> : null}
        </View>
        {tags.length > 0 ? (
          <Text style={styles.ratedMeta}>{tags.join('、')}</Text>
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
          {REVIEW_RATINGS.map((tier) => {
            const isTop = tier === 'EXCELLENT';
            return (
              <Pressable
                key={tier}
                accessibilityRole="button"
                accessibilityLabel={`给${dishName}评${REVIEW_RATING_LABELS[tier]}`}
                disabled={busy}
                onPress={() => openWithRating(tier)}
                style={({ pressed }) => [
                  styles.tierBtn,
                  isTop ? styles.tierBtnPrimary : null,
                  pressed ? styles.tierBtnPressed : null,
                ]}
              >
                <RatingGlyph tier={tier} color={isTop ? colors.cinnabar : colors.inkSoft} />
                <Text style={[styles.tierBtnText, isTop ? styles.tierBtnTextPrimary : null]}>
                  {RATING_SHORT[tier]}
                </Text>
              </Pressable>
            );
          })}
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
                style={[styles.sheetTierBox, active ? styles.sheetTierBoxActive : null]}
              >
                <RatingGlyph tier={tier} color={active ? colors.onCinnabar : colors.inkSoft} />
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
                style={styles.chipTouch}
              >
                <View style={[styles.chip, active ? styles.chipActive : null]}>
                  <Text style={[styles.chipText, active ? styles.chipTextActive : null]}>{tag}</Text>
                </View>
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
    marginTop: 8,
  },
  tierRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  tierBtn: {
    flex: 1,
    flexDirection: 'row',
    gap: 5,
    minHeight: touch.min,
    paddingHorizontal: 10,
    borderRadius: radius.sm,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tierBtnPrimary: {
    backgroundColor: colors.cinnabarWash,
    borderColor: colors.cinnabarLine,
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
    marginTop: 8,
    paddingHorizontal: space.sm,
    paddingVertical: 8,
    borderRadius: radius.sm,
    backgroundColor: colors.bgSunken,
    gap: 3,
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
  sheetTierBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: space.sm,
    paddingVertical: 10,
    borderRadius: radius.control,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
    minHeight: touch.min,
    justifyContent: 'center',
  },
  sheetTierBoxActive: {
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
    gap: 8,
  },
  chipTouch: {
    minHeight: touch.min,
    justifyContent: 'center',
  },
  chip: {
    paddingHorizontal: space.sm,
    paddingVertical: 8,
    borderRadius: radius.sm,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
    justifyContent: 'center',
  },
  chipActive: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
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
    borderRadius: radius.control,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    minHeight: 80,
    textAlignVertical: 'top',
  },
});

export default DishFeedbackBar;
