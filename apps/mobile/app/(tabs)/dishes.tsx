/**
 * P30 个人私房菜库（v1.1：所有成员都能维护**自己的**菜）。
 *
 * 标题按角色：大厨「菜库」/ 食客「我的菜库」；数据源统一为 `selectMyDishes`，
 * 新建按钮对所有角色可见（去掉旧的「仅大厨可建菜」限制）。
 * 搜索按「菜名 + 配料」双通道模糊匹配：家人常常只记得「有排骨的那道」。
 */
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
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
import { selectMyDishes, selectMyRole, useAppStore } from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../../src/theme/tokens';

type StatusFilter = DishStatus | 'ALL';

export default function DishesScreen() {
  const router = useRouter();
  const dishes = useAppStore(selectMyDishes);
  const dishDetails = useAppStore((state) => state.dishDetails);
  const myRole = useAppStore(selectMyRole);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<DishCategory | 'ALL'>('ALL');
  const [keyword, setKeyword] = useState('');

  const canCookCount = dishes.filter((dish) => dish.status === 'CAN_COOK').length;
  const wantToTryCount = dishes.filter((dish) => dish.status === 'WANT_TO_TRY').length;

  /** 菜名 → 配料名 的倒排索引，搜索时一次命中两类 */
  const ingredientIndex = useMemo(() => {
    const map = new Map<string, string>();
    for (const detail of dishDetails) {
      map.set(
        detail.id,
        detail.ingredients.map((ingredient) => ingredient.displayName).join(' '),
      );
    }
    return map;
  }, [dishDetails]);

  const filtered = useMemo(() => {
    const query = keyword.trim().toLowerCase();
    return dishes.filter((dish) => {
      if (statusFilter !== 'ALL' && dish.status !== statusFilter) {
        return false;
      }
      if (categoryFilter !== 'ALL' && dish.category !== categoryFilter) {
        return false;
      }
      if (query.length === 0) {
        return true;
      }
      if (dish.name.toLowerCase().includes(query)) {
        return true;
      }
      const ingredients = ingredientIndex.get(dish.id) ?? '';
      return ingredients.toLowerCase().includes(query);
    });
  }, [categoryFilter, dishes, ingredientIndex, keyword, statusFilter]);

  const isChef = myRole === 'CHEF';

  return (
    <TabScaffold
      title={isChef ? '菜库' : '我的菜库'}
      subtitle={`${canCookCount} 道拿手菜 · ${wantToTryCount} 道心愿单`}
      headerRight={
        <Button
          label="＋ 新建"
          variant="ghost"
          size="sm"
          onPress={() => router.push('/dish/edit')}
        />
      }
    >
      <View style={styles.searchWrap}>
        <Text style={styles.searchIcon}>🔍</Text>
        <TextInput
          value={keyword}
          onChangeText={setKeyword}
          placeholder="搜菜名或配料，比如「排骨」"
          placeholderTextColor={colors.inkMuted}
          returnKeyType="search"
          maxLength={30}
          style={styles.searchInput}
        />
        {keyword.length > 0 ? (
          <Text onPress={() => setKeyword('')} style={styles.searchClear}>
            ✕
          </Text>
        ) : null}
      </View>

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
          title={isChef ? '你的菜库还是一张白纸' : '你的私房菜库还是空的'}
          description={
            isChef
              ? '先把第一道拿手菜放进来，家人今晚就能点到它。'
              : '录入你的拿手菜，等你当大厨时家人就能点啦。'
          }
          actionLabel="去建第一道菜"
          onAction={() => router.push('/dish/edit')}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          illustration="empty-menu"
          title={keyword.trim().length > 0 ? `没搜到「${keyword.trim()}」` : '这个组合下没有菜'}
          description={
            keyword.trim().length > 0
              ? '换个说法试试，菜名和配料都能搜。'
              : '换个分类或状态试试。'
          }
          actionLabel="清空筛选"
          onAction={() => {
            setStatusFilter('ALL');
            setCategoryFilter('ALL');
            setKeyword('');
          }}
          illustrationWidth={140}
        />
      ) : (
        filtered.map((dish) => (
          <Card
            key={dish.id}
            padding={space.md}
            style={styles.dishCard}
            onPress={() => router.push({ pathname: '/dish/[dishId]', params: { dishId: dish.id } })}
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
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    backgroundColor: colors.bgCard,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    paddingHorizontal: space.md,
    minHeight: 44,
  },
  searchIcon: {
    fontSize: 14,
  },
  searchInput: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 15,
    color: colors.ink,
    paddingVertical: space.xs,
  },
  searchClear: {
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.inkMuted,
    paddingHorizontal: 4,
  },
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
