/**
 * 点「＋」时的菜式口味卡（v1.9 Item #3）。
 *
 * 以前点＋是「静默入购物车」，口味要等到提交向导第 1 步才第一次出现——
 * 用户挑完菜就想走了，十有八九留空。现在点＋立刻弹出这张卡：
 *   大图 + 菜名 + 分类 + 耗时 + 大厨备注，下面直接就是口味胶囊，
 *   选完「加入待选」才真正入车，并把口味一起写进 CartLine。
 *
 * 同一张卡承担「编辑模式」：点已选菜的口味摘要再次打开，回填已有口味，
 * 主按钮变成「保存口味」，次按钮变成「移出待选」。
 */
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { DISH_CATEGORY_LABELS, type DishSummary } from '@eatzy/shared';

import { resolveDishImageUrl } from '../services/dish-image';
import { colors, fonts, hairline, radius, space, typography } from '../theme/tokens';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';
import { DishRemarkPicker } from './DishRemarkPicker';
import { DishThumb } from './DishThumb';

export type DishAddSheetMode = 'ADD' | 'EDIT';

export interface DishAddSheetPayload {
  remarkTags: string[];
  remark: string;
}

export interface DishAddSheetProps {
  visible: boolean;
  /** 当前操作的菜；为 null 时不渲染内容（关闭动画期间保持可见容器） */
  dish: DishSummary | null;
  /** ADD = 还没进待选；EDIT = 已在待选，保存时覆盖口味 */
  mode: DishAddSheetMode;
  /** 「今天晚餐」这类餐次标签，用于主按钮文案 */
  mealSlotLabel: string;
  /** 编辑模式回填：已有快捷口味标签 */
  initialTags?: string[];
  /** 编辑模式回填：已有自由备注 */
  initialNote?: string;
  onClose: () => void;
  onConfirm: (payload: DishAddSheetPayload) => void;
  /** 编辑模式的「移出待选」 */
  onRemove?: () => void;
}

export function DishAddSheet({
  visible,
  dish,
  mode,
  mealSlotLabel,
  initialTags,
  initialNote,
  onClose,
  onConfirm,
  onRemove,
}: DishAddSheetProps) {
  const [tags, setTags] = useState<string[]>(initialTags ?? []);
  const [note, setNote] = useState<string>(initialNote ?? '');

  // 每次打开 / 换菜都从「当前真实状态」重新回填：
  // 直接沿用上一次的草稿会让「点 A 选了少辣，再点 B」把少辣带到 B 身上。
  useEffect(() => {
    if (!visible) {
      return;
    }
    setTags(initialTags ?? []);
    setNote(initialNote ?? '');
    // initialTags 是数组字面量，用 join 做稳定依赖，避免父组件每次渲染都重置草稿
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, dish?.id, mode, (initialTags ?? []).join('|'), initialNote]);

  const editing = mode === 'EDIT';
  const tagsSummary = tags.length > 0 ? tags.join('、') : '';

  // 注意：不要在顶部 `if (!dish) return null`。那会把整个 Modal 直接卸载，
  // BottomSheet 的退场动画（animationType="fade"）就永远看不到；
  // 这里只让 visible 变 false、内容区置空，容器留在树上跑完动画。
  return (
    <BottomSheet
      visible={visible && dish !== null}
      onClose={onClose}
      title={editing ? '调整这道菜的口味' : '加点口味，大厨更好下手'}
      subtitle={
        editing
          ? `改完保存即可，${mealSlotLabel}的待选不会变`
          : `选好口味再放进${mealSlotLabel}待选`
      }
      footer={
        <>
          <Button
            label={editing ? '保存口味' : `加入${mealSlotLabel}待选`}
            size="lg"
            fullWidth
            onPress={() => onConfirm({ remarkTags: tags, remark: note.trim() })}
          />
          {editing ? (
            <Button
              label="移出待选"
              variant="danger"
              size="md"
              fullWidth
              disabled={!onRemove}
              onPress={onRemove}
            />
          ) : (
            <Button label="取消" variant="ghost" size="md" fullWidth onPress={onClose} />
          )}
        </>
      }
    >
      {dish ? (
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
                  <Text style={styles.categoryText}>
                    {DISH_CATEGORY_LABELS[dish.category]}
                  </Text>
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
              onToggle={(tag) =>
                setTags((prev) =>
                  prev.includes(tag)
                    ? prev.filter((item) => item !== tag)
                    : [...prev, tag].slice(0, 6),
                )
              }
              note={note}
              onChangeNote={setNote}
            />
          </View>
        </>
      ) : null}
    </BottomSheet>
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

export default DishAddSheet;
