/**
 * P30 菜库（v3.0 当代东方食谱册重塑）：
 *  - 淘汰 4 排大药丸压顶与 🥩/🥬/🍲/🔍/⭐/☆ emoji；
 *  - 搜索框升级为端方宣纸搜索条 + lucide Search / X；
 *  - 餐次与菜类筛选合并为紧凑清爽的两行轻筛条，把首屏空间还给菜品本身；
 *  - 菜品缩略图统一使用 DishThumb（支持实拍封面图，无图则呈宣纸方印宋体首字）；
 *  - 「今日推荐」取消巨宽灰药丸，改做卡片底栏轻量书签式操作条（真实 >=44pt 热区）。
 */
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  DISH_CATEGORIES,
  DISH_CATEGORY_LABELS,
  dishMatchesMealType,
  isFeaturedToday,
  type DishCategory,
  type DishSummary,
} from '@eatzy/shared';
import { Plus, Search, Star, X } from 'lucide-react-native';

import {
  Button,
  Card,
  DishThumb,
  EmptyState,
  FeaturedNoteSheet,
  SegmentedSwipePager,
  TabScaffold,
  TagBadge,
} from '../../src/components';
import { todayCalendarDate } from '../../src/services/mock-data';
import { resolveImageUrl } from '../../src/services/remote';
import {
  selectActiveMembersStable,
  selectMyDishes,
  selectMyRole,
  selectOtherFamilyDishes,
  useAppStore,
} from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, touch, typography } from '../../src/theme/tokens';

type LibraryScope = 'MINE' | 'FAMILY';

const MEAL_FILTERS = [
  { key: 'ALL', label: '全部餐次' },
  { key: 'BREAKFAST', label: '早餐' },
  { key: 'MAIN_MEAL', label: '午/晚餐' },
] as const;
type MealFilterKey = (typeof MEAL_FILTERS)[number]['key'];

const CATEGORY_TABS: { key: DishCategory | 'ALL'; label: string }[] = [
  { key: 'ALL', label: '全部' },
  ...DISH_CATEGORIES.map((category) => ({
    key: category,
    label: DISH_CATEGORY_LABELS[category],
  })),
];

export default function DishesScreen() {
  const router = useRouter();
  const userId = useAppStore((state) => state.user?.id ?? null);
  const myDishes = useAppStore(selectMyDishes);
  const otherDishes = useAppStore(selectOtherFamilyDishes);
  const members = useAppStore(selectActiveMembersStable);
  const dishDetails = useAppStore((state) => state.dishDetails);
  const myRole = useAppStore(selectMyRole);

  const [scope, setScope] = useState<LibraryScope>('MINE');
  const [featuredDish, setFeaturedDish] = useState<DishSummary | null>(null);
  const [selectedMemberId, setSelectedMemberId] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<DishCategory | 'ALL'>('ALL');
  const [mealTypeFilter, setMealTypeFilter] = useState<MealFilterKey>('ALL');
  const [keyword, setKeyword] = useState('');

  const otherMembers = useMemo(
    () => members.filter((member) => member.userId !== userId),
    [members, userId],
  );

  const memberNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const member of members) {
      map.set(member.userId, member.nickname);
    }
    return map;
  }, [members]);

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

  const filterList = (list: DishSummary[], currentScope: LibraryScope) => {
    const query = keyword.trim().toLowerCase();
    return list.filter((dish) => {
      if (
        currentScope === 'FAMILY' &&
        selectedMemberId !== 'ALL' &&
        dish.createdBy !== selectedMemberId
      ) {
        return false;
      }
      if (categoryFilter !== 'ALL' && dish.category !== categoryFilter) {
        return false;
      }
      if (mealTypeFilter === 'BREAKFAST' && !dishMatchesMealType(dish.mealTypes, 'BREAKFAST')) {
        return false;
      }
      if (
        mealTypeFilter === 'MAIN_MEAL' &&
        !dishMatchesMealType(dish.mealTypes, 'LUNCH') &&
        !dishMatchesMealType(dish.mealTypes, 'DINNER')
      ) {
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
  };

  const filteredMine = useMemo(
    () => filterList(myDishes, 'MINE'),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [myDishes, categoryFilter, mealTypeFilter, ingredientIndex, keyword],
  );
  const filteredFamily = useMemo(
    () => filterList(otherDishes, 'FAMILY'),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [otherDishes, categoryFilter, mealTypeFilter, ingredientIndex, keyword, selectedMemberId],
  );

  const isMine = scope === 'MINE';

  const renderDishCards = (
    baseList: DishSummary[],
    filteredList: DishSummary[],
    pageScope: LibraryScope,
  ) => {
    const minePage = pageScope === 'MINE';
    return (
      <View style={styles.pageContent}>
        {!minePage && otherMembers.length > 0 ? (
          <View style={styles.chipRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: selectedMemberId === 'ALL' }}
              onPress={() => setSelectedMemberId('ALL')}
              style={styles.filterChipTouch}
            >
              <View
                style={[
                  styles.filterChip,
                  selectedMemberId === 'ALL' ? styles.filterChipActive : null,
                ]}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    selectedMemberId === 'ALL' ? styles.filterChipTextActive : null,
                  ]}
                >
                  全部家人
                </Text>
              </View>
            </Pressable>
            {otherMembers.map((member) => {
              const active = selectedMemberId === member.userId;
              return (
                <Pressable
                  key={member.userId}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => setSelectedMemberId(member.userId)}
                  style={styles.filterChipTouch}
                >
                  <View style={[styles.filterChip, active ? styles.filterChipActive : null]}>
                    <Text
                      style={[styles.filterChipText, active ? styles.filterChipTextActive : null]}
                    >
                      {member.nickname}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {baseList.length === 0 ? (
          minePage ? (
            <EmptyState
              illustration="empty-menu"
              title="你的私房菜库还是空的"
              description="先把第一道拿手菜放进来，当你掌勺时家人就能点到它。"
              actionLabel="去建第一道菜"
              onAction={() => router.push('/dish/edit')}
            />
          ) : (
            <EmptyState
              illustration="empty-menu"
              title="其他家人还没有录入菜品"
              description="等家里其他成员录好自己的拿手菜，这里就能按成员查看他们的菜谱。"
            />
          )
        ) : filteredList.length === 0 ? (
          <EmptyState
            illustration="empty-menu"
            title={keyword.trim().length > 0 ? `没搜到「${keyword.trim()}」` : '这个筛选下没有菜'}
            description={
              keyword.trim().length > 0
                ? '换个说法试试，菜名和配料都能搜。'
                : '换个成员或分类试试。'
            }
            actionLabel="清空筛选"
            onAction={() => {
              setSelectedMemberId('ALL');
              setCategoryFilter('ALL');
              setMealTypeFilter('ALL');
              setKeyword('');
            }}
            illustrationWidth={140}
          />
        ) : (
          filteredList.map((dish) => {
            const ownerName =
              dish.ownerNickname ?? memberNameById.get(dish.createdBy) ?? '家人';
            const summary = dish.ratingSummary;
            const canFeature = myRole === 'CHEF' && dish.createdBy === userId;
            const featured = canFeature && isFeaturedToday(dish.featuredDate, todayCalendarDate());
            return (
              <Card
                key={dish.id}
                padding={space.md}
                style={styles.dishCard}
                onPress={() =>
                  router.push({
                    pathname: '/dish/[dishId]',
                    params: { dishId: dish.id, source: 'library' },
                  })
                }
                accessibilityLabel={`${dish.name}，${DISH_CATEGORY_LABELS[dish.category]}`}
              >
                <View style={styles.dishRow}>
                  <DishThumb
                    name={dish.name}
                    uri={resolveImageUrl(dish.coverUrl)}
                    size={56}
                  />
                  <View style={styles.dishBody}>
                    <View style={styles.dishTitleRow}>
                      <Text style={styles.dishName} numberOfLines={1}>
                        {dish.name}
                      </Text>
                      {dishMatchesMealType(dish.mealTypes, 'BREAKFAST') ? (
                        <TagBadge
                          label={
                            dishMatchesMealType(dish.mealTypes, 'LUNCH') ||
                            dishMatchesMealType(dish.mealTypes, 'DINNER')
                              ? '早午晚'
                              : '早餐'
                          }
                          tone="amber"
                        />
                      ) : null}
                      {!minePage ? <TagBadge label={`${ownerName}`} tone="ink" /> : null}
                    </View>

                    <View style={styles.metaRow}>
                      <TagBadge label={DISH_CATEGORY_LABELS[dish.category]} tone="muted" />
                      <Text style={[typography.caption, styles.meta]}>
                        {dish.prepTimeMinutes ? `${dish.prepTimeMinutes} 分钟` : '用时不定'}
                      </Text>
                      <Text style={[typography.caption, styles.meta]}>
                        做过 {dish.successCookCount} 次
                      </Text>
                      {summary && summary.EXCELLENT + summary.GOOD + summary.AVERAGE > 0 ? (
                        <Text style={[typography.caption, styles.metaGood]}>
                          优 {summary.EXCELLENT}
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

                {canFeature ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      featured
                        ? `修改「${dish.name}」的今日推荐`
                        : `把「${dish.name}」设为今日推荐`
                    }
                    onPress={() => setFeaturedDish(dish)}
                    style={({ pressed }) => [
                      styles.featuredRow,
                      featured ? styles.featuredRowActive : null,
                      pressed ? styles.featuredRowPressed : null,
                    ]}
                  >
                    <Star
                      size={14}
                      strokeWidth={1.85}
                      color={featured ? colors.amber : colors.inkMuted}
                      fill={featured ? colors.amber : 'none'}
                    />
                    <Text
                      style={featured ? styles.featuredTextActive : styles.featuredText}
                      numberOfLines={1}
                    >
                      {featured
                        ? `今日推荐${dish.featuredNote ? `：${dish.featuredNote}` : ''}`
                        : '设为今日推荐'}
                    </Text>
                  </Pressable>
                ) : null}
              </Card>
            );
          })
        )}
      </View>
    );
  };

  return (
    <TabScaffold
      title={isMine ? '我的菜库' : '家人的菜库'}
      scrollResetKey={`${scope}#${categoryFilter}#${mealTypeFilter}#${selectedMemberId}`}
      subtitle={
        keyword.trim().length > 0 ||
        categoryFilter !== 'ALL' ||
        mealTypeFilter !== 'ALL' ||
        (!isMine && selectedMemberId !== 'ALL')
          ? `匹配 ${isMine ? filteredMine.length : filteredFamily.length} 道`
          : `共 ${isMine ? myDishes.length : otherDishes.length} 道`
      }
      headerRight={
        isMine ? (
          <Button
            label="新建"
            leftIcon={<Plus size={15} strokeWidth={2.1} color={colors.cinnabar} />}
            variant="ghost"
            size="sm"
            compact
            onPress={() => router.push('/dish/edit')}
          />
        ) : undefined
      }
    >
      <View style={styles.searchWrap}>
        <Search size={16} strokeWidth={1.8} color={colors.inkMuted} />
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
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="清空搜索"
            onPress={() => setKeyword('')}
            style={styles.searchClearBtn}
          >
            <X size={15} strokeWidth={2} color={colors.inkMuted} />
          </Pressable>
        ) : null}
      </View>

      {/* 合并为精简两层：餐次轻切 + 横向端方分类条（无 emoji、无重阴影） */}
      <View style={styles.filterBlock}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.categoryRow}
        >
          {CATEGORY_TABS.map((tab) => {
            const active = categoryFilter === tab.key;
            return (
              <Pressable
                key={tab.key}
                accessibilityRole="button"
                accessibilityLabel={`${tab.label}分类`}
                accessibilityState={{ selected: active }}
                onPress={() => setCategoryFilter(tab.key)}
                style={styles.categoryChipTouch}
              >
                {({ pressed }) => (
                  <View
                    style={[
                      styles.categoryChip,
                      active ? styles.categoryChipActive : null,
                      pressed && !active ? styles.categoryChipPressed : null,
                    ]}
                  >
                    <Text
                      style={[
                        styles.categoryChipText,
                        active ? styles.categoryChipTextActive : null,
                      ]}
                      numberOfLines={1}
                    >
                      {tab.label}
                    </Text>
                  </View>
                )}
              </Pressable>
            );
          })}
        </ScrollView>

        <View style={styles.mealFilterRow}>
          {MEAL_FILTERS.map((item) => {
            const active = mealTypeFilter === item.key;
            return (
              <Pressable
                key={item.key}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setMealTypeFilter(item.key)}
                style={styles.mealTab}
              >
                <View style={[styles.mealTabVisual, active ? styles.mealTabVisualActive : null]}>
                  <Text style={[styles.mealTabText, active ? styles.mealTabTextActive : null]}>
                    {item.label}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      </View>

      <SegmentedSwipePager
        options={[
          { key: 'MINE', label: '我的菜库', badge: filteredMine.length },
          { key: 'FAMILY', label: '家人的菜库', badge: filteredFamily.length },
        ]}
        value={scope}
        onChange={(nextScope) => {
          setScope(nextScope);
          if (nextScope === 'MINE') {
            setSelectedMemberId('ALL');
          }
        }}
        tone="card"
        size="md"
        renderPage={(option) =>
          option.key === 'MINE'
            ? renderDishCards(myDishes, filteredMine, 'MINE')
            : renderDishCards(otherDishes, filteredFamily, 'FAMILY')
        }
      />

      <FeaturedNoteSheet
        visible={featuredDish !== null}
        onClose={() => setFeaturedDish(null)}
        dish={featuredDish}
      />
    </TabScaffold>
  );
}

const styles = StyleSheet.create({
  pageContent: {
    gap: space.sm,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    backgroundColor: colors.bgCard,
    borderRadius: radius.control,
    borderWidth: hairline,
    borderColor: colors.line,
    paddingLeft: space.sm,
    paddingRight: space.xs,
    minHeight: touch.min,
  },
  searchInput: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 15,
    color: colors.ink,
    paddingVertical: space.xs,
  },
  searchClearBtn: {
    width: touch.min,
    height: touch.min,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
  },
  filterBlock: {
    gap: 2,
  },
  categoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingRight: space.lg,
  },
  categoryChipTouch: {
    minHeight: touch.min,
    justifyContent: 'center',
  },
  categoryChip: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: radius.sm,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryChipPressed: {
    backgroundColor: colors.bgSunken,
  },
  categoryChipActive: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  categoryChipText: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '500',
    color: colors.inkSoft,
  },
  categoryChipTextActive: {
    color: colors.onCinnabar,
    fontWeight: '600',
  },
  mealFilterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: 2,
  },
  mealTab: {
    minHeight: touch.min,
    justifyContent: 'center',
  },
  mealTabVisual: {
    paddingVertical: 5,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  mealTabVisualActive: {
    borderBottomColor: colors.cinnabar,
  },
  mealTabText: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.inkMuted,
    fontWeight: '500',
  },
  mealTabTextActive: {
    color: colors.cinnabar,
    fontWeight: '600',
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  filterChipTouch: {
    minHeight: touch.min,
    justifyContent: 'center',
  },
  filterChip: {
    paddingHorizontal: space.sm,
    paddingVertical: 7,
    borderRadius: radius.sm,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
    justifyContent: 'center',
  },
  filterChipActive: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  filterChipText: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '500',
    color: colors.inkSoft,
  },
  filterChipTextActive: {
    color: colors.onCinnabar,
    fontWeight: '600',
  },
  dishCard: {
    gap: space.sm,
  },
  dishRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
  },
  dishBody: {
    flex: 1,
    gap: 5,
  },
  dishTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  dishName: {
    flex: 1,
    fontFamily: fonts.brand,
    fontSize: 17,
    lineHeight: 23,
    fontWeight: '700',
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
  metaGood: {
    color: colors.cinnabar,
    fontWeight: '600',
  },
  notes: {
    color: colors.inkSoft,
    lineHeight: 19,
  },
  featuredRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: touch.min,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.xs,
    marginBottom: -space.xs,
  },
  featuredRowActive: {
    borderTopColor: colors.amberLine,
  },
  featuredRowPressed: {
    opacity: 0.72,
  },
  featuredText: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '500',
    color: colors.inkMuted,
  },
  featuredTextActive: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.amber,
  },
});
