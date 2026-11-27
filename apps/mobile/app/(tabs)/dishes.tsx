/**
 * P30 菜库（v1.6：大胶囊滑块 + 左右滑动卡片切换「我的菜库 / 家人的菜库」）。
 *
 * - 顶部大胶囊「我的菜库（N）| 家人的菜库（M）」支持点击、拖动胶囊或左右滑动下方列表切换；
 * - 菜库点进菜品详情只展示纯粹的菜式详情（传 source=library），不展示容易混淆餐次的「加入本餐待选」。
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

import {
  Button,
  Card,
  EmptyState,
  FeaturedNoteSheet,
  SegmentedSwipePager,
  TabScaffold,
  TagBadge,
} from '../../src/components';
import { todayCalendarDate } from '../../src/services/mock-data';
import {
  selectActiveMembersStable,
  selectMyDishes,
  selectMyRole,
  selectOtherFamilyDishes,
  useAppStore,
} from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../../src/theme/tokens';

type LibraryScope = 'MINE' | 'FAMILY';

/**
 * v2.2 餐次筛选：午餐与晚餐共用同一份正餐菜单，所以只给“全部 / 早餐 / 午晚餐”三颗，
 * 不搞五颗胶囊把行撑满——家里也就这两类菜单。
 */
const MEAL_FILTERS = [
  { key: 'ALL', label: '全部' },
  { key: 'BREAKFAST', label: '早餐' },
  { key: 'MAIN_MEAL', label: '午/晚餐' },
] as const;
type MealFilterKey = (typeof MEAL_FILTERS)[number]['key'];

/**
 * v2.3 需求 4：分类胶囊条。
 * 图标写死在本地而不是进 `@eatzy/shared`：它是纯展示层决定，
 * 后端永远不该知道我们的菜类画的是哪个 emoji。
 */
const CATEGORY_TABS: { key: DishCategory | 'ALL'; icon: string; label: string }[] = [
  { key: 'ALL', icon: '', label: '全部' },
  ...DISH_CATEGORIES.map((category) => ({
    key: category,
    icon:
      category === 'MEAT'
        ? '🥩'
        : category === 'VEGETABLE'
          ? '🥬'
          : category === 'SOUP'
            ? '🍲'
            : category === 'STAPLE'
              ? '🍚'
              : category === 'DESSERT'
                ? '🍮'
                : '✨',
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

  /** v2.4：只有大厨能给自己名下菜品设「今日推荐」 */
  const myRole = useAppStore(selectMyRole);

  const [scope, setScope] = useState<LibraryScope>('MINE');
  /** v2.4 今日推荐浮层（D8）：null = 关闭 */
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
      // v2.2 + T-046 P2-4：早餐菜单与正餐菜单是两套，正餐同时兼容仅 LUNCH / 仅 DINNER 历史菜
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
        {/* 家人的菜库：按家庭成员筛选 */}
        {!minePage && otherMembers.length > 0 ? (
          <View style={styles.chipRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: selectedMemberId === 'ALL' }}
              onPress={() => setSelectedMemberId('ALL')}
              style={[
                styles.memberChip,
                selectedMemberId === 'ALL' ? styles.memberChipActive : null,
              ]}
            >
              <Text
                style={[
                  styles.memberChipText,
                  selectedMemberId === 'ALL' ? styles.memberChipTextActive : null,
                ]}
              >
                全部家人
              </Text>
            </Pressable>
            {otherMembers.map((member) => {
              const active = selectedMemberId === member.userId;
              return (
                <Pressable
                  key={member.userId}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => setSelectedMemberId(member.userId)}
                  style={[styles.memberChip, active ? styles.memberChipActive : null]}
                >
                  <Text
                    style={[styles.memberChipText, active ? styles.memberChipTextActive : null]}
                  >
                    {member.nickname}
                  </Text>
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
                  <View style={styles.thumb}>
                    <Text style={styles.thumbChar}>{dish.name.slice(0, 1)}</Text>
                  </View>
                  <View style={styles.dishBody}>
                    <View style={styles.dishTitleRow}>
                      <Text style={styles.dishName} numberOfLines={1}>
                        {dish.name}
                      </Text>
                      {/* v2.2 + T-046 P2-4：含早餐且含任一正餐标「早午晚」，纯早餐标「早餐」 */}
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
                      {!minePage ? <TagBadge label={`${ownerName} 的菜`} tone="ink" /> : null}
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
                        <Text style={[typography.caption, styles.meta]}>
                          🌟 优 {summary.EXCELLENT}
                        </Text>
                      ) : null}
                    </View>
                    {/*
                      v2.4 今日推荐：仅「大厨 + 自己名下菜品」显示入口。
                      已是今日推荐时把理由一起写在胶囊里，一眼看到现在推荐的是什么。
                    */}
                    {myRole === 'CHEF' && dish.createdBy === userId ? (
                      isFeaturedToday(dish.featuredDate, todayCalendarDate()) ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`修改「${dish.name}」的今日推荐`}
                          onPress={() => setFeaturedDish(dish)}
                          style={[styles.featuredPill, styles.featuredPillActive]}
                        >
                          <Text style={styles.featuredPillTextActive} numberOfLines={1}>
                            ⭐ 今日推荐{dish.featuredNote ? ` · ${dish.featuredNote}` : ''}
                          </Text>
                        </Pressable>
                      ) : (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`把「${dish.name}」设为今日推荐`}
                          onPress={() => setFeaturedDish(dish)}
                          style={styles.featuredPill}
                        >
                          <Text style={styles.featuredPillText}>☆ 设为今日推荐</Text>
                        </Pressable>
                      )
                    ) : null}

                    {dish.myNotes ? (
                      <Text style={[typography.caption, styles.notes]} numberOfLines={2}>
                        {dish.myNotes}
                      </Text>
                    ) : null}
                  </View>
                </View>
              </Card>
            );
          })
        )}
      </View>
    );
  };

  // 切「我的 / 家人的」、切分类、切家人筛选后一律归顶：
  // 两边卡数差得极大（我的 37 张 ↔ 家人的 2 张），不归顶就会停在底部「一片空白」
  return (
    <TabScaffold
      title={isMine ? '我的菜库' : '家人的菜库'}
      scrollResetKey={`${scope}#${categoryFilter}#${mealTypeFilter}#${selectedMemberId}`}
      subtitle={
        // 口径与当前激活页卡片数严格一致（T-043 P2-4）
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
            label="＋ 新建"
            variant="ghost"
            size="sm"
            compact
            onPress={() => router.push('/dish/edit')}
          />
        ) : undefined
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

      {/* v2.2 餐次筛选：刻意用紧凑胶囊而不是按钮，和下一行的分类按钮拉开视觉区别 */}
      <View style={styles.mealChipRow}>
        {MEAL_FILTERS.map((item) => {
          const active = mealTypeFilter === item.key;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => setMealTypeFilter(item.key)}
              style={[styles.memberChip, active ? styles.memberChipActive : null]}
            >
              <Text style={[styles.memberChipText, active ? styles.memberChipTextActive : null]}>
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/*
        v2.3 需求 4：横向可滚动的分类胶囊条。
        以前是一行换行堆叠的 Button，7 颗挤成两三行、把菜品推下去半屏；
        现在是单行滑动 + 选中态朱砂实底，与上面的餐次胶囊（更小、无阴影）拉开层级。
      */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.categoryRow}
        style={styles.categoryScroll}
      >
        {CATEGORY_TABS.map((tab) => {
          const active = categoryFilter === tab.key;
          return (
            <Pressable
              key={tab.key}
              accessibilityRole="button"
              accessibilityLabel={`${tab.label}分类`}
              accessibilityState={{ selected: active }}
              // 38pt 胶囊 + 上下 4pt hitSlop = 46pt 垂直热区（≥44pt 规范）
              hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
              onPress={() => setCategoryFilter(tab.key)}
              style={({ pressed }) => [
                styles.categoryChip,
                active ? styles.categoryChipActive : null,
                pressed && !active ? styles.categoryChipPressed : null,
              ]}
            >
              <Text
                style={[styles.categoryChipText, active ? styles.categoryChipTextActive : null]}
                numberOfLines={1}
              >
                {tab.icon ? `${tab.icon} ${tab.label}` : tab.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* 大胶囊滑块 + 左右滑动切换「我的菜库 / 家人的菜库」 */}
      <SegmentedSwipePager
        options={[
          // v1.9：胶囊上的数字必须跟着搜索 / 分类筛选走，
          // 否则搜「番茄」只剩 2 道，Tab 上还写着「我的菜库（37）」.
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

      {/* v2.4 今日推荐浮层：填一句 ≤30 字的小字，或取消推荐 */}
      <FeaturedNoteSheet
        visible={featuredDish !== null}
        onClose={() => setFeaturedDish(null)}
        dish={featuredDish}
      />
    </TabScaffold>
  );
}

const styles = StyleSheet.create({
  // v2.4 今日推荐胶囊：44pt 真实热区（写在卡片内部，不靠父级 hitSlop）
  featuredPill: {
    alignSelf: 'flex-start',
    marginTop: 4,
    minHeight: 44,
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
    justifyContent: 'center',
  },
  featuredPillActive: {
    backgroundColor: colors.amberWash,
    borderColor: colors.amber,
  },
  featuredPillText: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  featuredPillTextActive: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.amber,
  },
  pageContent: {
    gap: space.sm,
  },
  /** v2.2 餐次筛选行（胶囊样式复用 memberChip 那套三件套，与家人筛选视觉一致） */
  mealChipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  memberChip: {
    paddingHorizontal: space.sm,
    paddingVertical: 5,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
    minHeight: 32,
    justifyContent: 'center',
  },
  memberChipActive: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  memberChipText: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  memberChipTextActive: {
    color: colors.bgCard,
  },
  /**
   * v2.3 分类胶囊条（横向滚动）。
   * 滑到底不留白：右内边距给到 space.lg，否则最后一颗总是贴着屏幕边。
   */
  categoryScroll: {
    marginTop: 2,
  },
  categoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingRight: space.lg,
  },
  categoryChip: {
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryChipPressed: {
    backgroundColor: colors.cinnabarWash,
  },
  /** 选中态：朱砂实底 + 柔和微投影，把「当前在看哪一类」变成一眼能看见的事 */
  categoryChipActive: {
    backgroundColor: colors.cinnabar,
    borderColor: colors.cinnabar,
    shadowColor: colors.cinnabar,
    shadowOpacity: 0.26,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },
  categoryChipText: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.inkMuted,
  },
  categoryChipTextActive: {
    color: colors.onCinnabar,
    fontWeight: '700',
  },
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
