/**
 * P30 菜库列表（双视角通用，Tab 里只在大厨视角出现）。
 * Wave 2 是「看得清、筛得动」的骨架：分类 + 拿手菜/心愿单筛选 + 菜品卡片；
 * 新建/编辑 P31 在 Wave 3 接入。
 */
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  DISH_CATEGORIES,
  DISH_CATEGORY_LABELS,
  type DishCategory,
  type DishStatus,
} from '@eatzy/shared';

import {
  Button,
  Card,
  DishStatusTag,
  EmptyState,
  TabScaffold,
  TagBadge,
} from '../../src/components';
import { selectActiveDishes, useAppStore } from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../../src/theme/tokens';

type StatusFilter = DishStatus | 'ALL';

export default function DishesScreen() {
  const dishes = useAppStore(selectActiveDishes);
  const showToast = useAppStore((state) => state.showToast);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<DishCategory | 'ALL'>('ALL');

  const canCookCount = dishes.filter((dish) => dish.status === 'CAN_COOK').length;
  const wantToTryCount = dishes.filter((dish) => dish.status === 'WANT_TO_TRY').length;

  const filtered = useMemo(() => {
    return dishes.filter((dish) => {
      if (statusFilter !== 'ALL' && dish.status !== statusFilter) {
        return false;
      }
      if (categoryFilter !== 'ALL' && dish.category !== categoryFilter) {
        return false;
      }
      return true;
    });
  }, [categoryFilter, dishes, statusFilter]);

  return (
    <TabScaffold
      title="菜库"
      subtitle={`${canCookCount} 道拿手菜 · ${wantToTryCount} 道心愿单`}
      headerRight={
        <Button
          label="＋ 新建"
          variant="ghost"
          size="sm"
          onPress={() => showToast('新建菜品（P31）在 Wave 3 上线', 'info')}
        />
      }
    >
      <View style={styles.chipRow}>
        {(
          [
            { key: 'ALL', label: '全部' },
            { key: 'CAN_COOK', label: '拿手菜' },
            { key: 'WANT_TO_TRY', label: '心愿单' },
          ] as { key: StatusFilter; label: string }[]
        ).map((item) => {
          const active = statusFilter === item.key;
          return (
            <Button
              key={item.key}
              label={item.label}
              size="sm"
              variant={active ? 'primary' : 'secondary'}
              onPress={() => setStatusFilter(item.key)}
            />
          );
        })}
      </View>

      <View style={styles.chipRow}>
        <Button
          label="全部分类"
          size="sm"
          variant={categoryFilter === 'ALL' ? 'primary' : 'ghost'}
          onPress={() => setCategoryFilter('ALL')}
        />
        {DISH_CATEGORIES.map((item) => (
          <Button
            key={item}
            label={DISH_CATEGORY_LABELS[item]}
            size="sm"
            variant={categoryFilter === item ? 'primary' : 'ghost'}
            onPress={() => setCategoryFilter(item)}
          />
        ))}
      </View>

      {dishes.length === 0 ? (
        <EmptyState
          illustration="empty-menu"
          title="大厨的菜单还是一张白纸"
          description="先把第一道拿手菜放进来，家人今晚就能点到它。"
          actionLabel="去建第一道菜"
          onAction={() => showToast('新建菜品（P31）在 Wave 3 上线', 'info')}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          illustration="empty-menu"
          title="这个组合下没有菜"
          description="换个分类或状态试试。"
          actionLabel="清空筛选"
          onAction={() => {
            setStatusFilter('ALL');
            setCategoryFilter('ALL');
          }}
          illustrationWidth={140}
        />
      ) : (
        filtered.map((dish) => (
          <Card
            key={dish.id}
            padding={space.md}
            style={styles.dishCard}
            onPress={() => showToast('菜品详情（P10-1/P32）在 Wave 3 上线', 'info')}
            accessibilityLabel={`${dish.name}，${DISH_CATEGORY_LABELS[dish.category]}`}
          >
            <View style={styles.dishRow}>
              <View style={styles.thumb}>
                <Text style={styles.thumbChar}>{dish.name.slice(0, 1)}</Text>
              </View>
              <View style={styles.dishBody}>
                <View style={styles.dishTitleRow}>
                  <Text style={styles.dishName} numberOfLines={1}>
                    {dish.name}
                  </Text>
                  <DishStatusTag status={dish.status} />
                </View>
                <View style={styles.metaRow}>
                  <TagBadge label={DISH_CATEGORY_LABELS[dish.category]} tone="muted" />
                  <Text style={[typography.caption, styles.meta]}>
                    {dish.prepTimeMinutes ? `${dish.prepTimeMinutes} 分钟` : '用时不定'}
                  </Text>
                  <Text style={[typography.caption, styles.meta]}>
                    做过 {dish.successCookCount} 次
                  </Text>
                  {dish.externalLinks.length > 0 ? (
                    <Text style={[typography.caption, styles.meta]}>
                      {dish.externalLinks.length} 个教学链接
                    </Text>
                  ) : null}
                </View>
                {dish.myNotes ? (
                  <Text style={[typography.caption, styles.notes]} numberOfLines={2}>
                    {dish.myNotes}
                  </Text>
                ) : null}
              </View>
            </View>
          </Card>
        ))
      )}
    </TabScaffold>
  );
}

const styles = StyleSheet.create({
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    flexWrap: 'wrap',
  },
  dishCard: {
    gap: space.xs,
  },
  dishRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
  },
  thumb: {
    width: 56,
    height: 56,
    borderRadius: radius.md,
    backgroundColor: colors.bgSunken,
    borderWidth: hairline,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbChar: {
    fontFamily: fonts.brand,
    fontSize: 24,
    color: colors.ink,
    opacity: 0.85,
  },
  dishBody: {
    flex: 1,
    gap: 4,
  },
  dishTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  dishName: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 16,
    fontWeight: '600',
    color: colors.ink,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    flexWrap: 'wrap',
  },
  meta: {
    color: colors.inkMuted,
  },
  notes: {
    color: colors.inkSoft,
  },
});