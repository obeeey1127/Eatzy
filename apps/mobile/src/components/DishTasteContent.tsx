/**
 * 菜式口味卡的内容体（v2.0 从 `DishAddSheet` 抽出）。
 *
 * 抽出来的唯一原因：三餐页的「大厨今日菜单」走**单 Modal 视图机**，
 * 口味卡不能再是一个独立 `<Modal>`（iOS 上两个 Modal 同时 present 必翻车）。
 * 现在它只是一个可复用的**受控内容体**：
 *  - 状态（tags / note）由调用方持有，因为调用方的底部按钮要直接读它；
 *  - 自己不渲染任何容器，放进 `BottomSheet` 的 children 里即可。
 */
import { StyleSheet, Text, View } from 'react-native';
import { DISH_CATEGORY_LABELS, type DishSummary } from '@eatzy/shared';

import { resolveDishImageUrl } from '../services/dish-image';
import { colors, fonts, hairline, radius, space, typography } from '../theme/tokens';
import { DishRemarkPicker } from './DishRemarkPicker';
import { DishThumb } from './DishThumb';

export interface DishTasteContentProps {
  dish: DishSummary;
  /** 已选快捷口味标签 */
  tags: string[];
  onToggleTag: (tag: string) => void;
  /** 自由备注 */
  note: string;
  onChangeNote: (text: string) => void;
}

export function DishTasteContent({
  dish,
  tags,
  onToggleTag,
  note,
  onChangeNote,
}: DishTasteContentProps) {
  const tagsSummary = tags.length > 0 ? tags.join('、') : '';

  return (
    <>
      {/* 菜式卡片：大图 + 菜名 + 分类 + 耗时 + 大厨备注 */}
      <View style={styles.dishCard}>
        <DishThumb
          name={dish.name}
          uri={resolveDishImageUrl(
            { dishId: dish.id, dishCoverUrl: dish.thumbUrl ?? dish.coverUrl ?? null },
            [dish],
          )}
          size={72}
        />
        <View style={styles.dishBody}>
          <Text style={styles.dishName} numberOfLines={1}>
            {dish.name}
          </Text>
          <View style={styles.metaRow}>
            <View style={styles.categoryPill}>
              <Text style={styles.categoryText}>{DISH_CATEGORY_LABELS[dish.category]}</Text>
            </View>
            <Text style={styles.metaText}>
              {dish.prepTimeMinutes ? `约 ${dish.prepTimeMinutes} 分钟` : '用时不定'}
            </Text>
          </View>
          {dish.myNotes ? (
            <Text style={[typography.caption, styles.notes]} numberOfLines={3}>
              大厨备注：{dish.myNotes}
            </Text>
          ) : null}
        </View>
      </View>

      <View style={styles.remarkBlock}>
        <View style={styles.remarkHead}>
          <Text style={styles.remarkTitle}>口味 / 忌口</Text>
          <Text style={[typography.caption, styles.remarkHint]} numberOfLines={1}>
            {tagsSummary.length > 0 ? `已选：${tagsSummary}` : '不选也可以，原味上桌'}
          </Text>
        </View>
        <DishRemarkPicker
          tags={tags}
          onToggle={onToggleTag}
          note={note}
          onChangeNote={onChangeNote}
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  dishCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
    borderRadius: radius.md,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
    padding: space.sm,
  },
  dishBody: {
    flex: 1,
    gap: 4,
  },
  dishName: {
    fontFamily: fonts.brand,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.ink,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    flexWrap: 'wrap',
  },
  categoryPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.bgCard,
    borderWidth: hairline,
    borderColor: colors.line,
  },
  categoryText: {
    fontFamily: fonts.body,
    fontSize: 11,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  metaText: {
    fontFamily: fonts.num,
    fontSize: 11,
    color: colors.inkMuted,
  },
  notes: {
    color: colors.inkSoft,
  },
  remarkBlock: {
    gap: 6,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  remarkHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  remarkTitle: {
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '700',
    color: colors.ink,
  },
  remarkHint: {
    flexShrink: 1,
    textAlign: 'right',
    color: colors.inkMuted,
  },
});

export default DishTasteContent;