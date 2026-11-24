/**
 * P30 菜库（v1.5 清晰隔离「我的菜库」与「家人的菜库」）。
 *
 * 需求 #11：顶部独立分栏「我的菜库（N）」|「家人的菜库（M）」，严格互斥、绝不混淆；
 *  - 「我的菜库」：仅展示自己的菜，右上角显示「＋ 新建」，可编辑/删除；
 *  - 「家人的菜库」：展示其他家庭成员的菜，支持按成员筛选，卡片显式标注属主与「只读」，隐藏「＋ 新建」；
 * 需求 #13：彻底移除菜库里的「心愿单」过滤与计数，菜库只管理正式菜品。
 */
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  DISH_CATEGORIES,
  DISH_CATEGORY_LABELS,
  type DishCategory,
} from '@eatzy/shared';

import {
  Button,
  Card,
  EmptyState,
  TabScaffold,
  TagBadge,
} from '../../src/components';
import {
  selectActiveMembersStable,
  selectMyDishes,
  selectOtherFamilyDishes,
  useAppStore,
} from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../../src/theme/tokens';

type LibraryScope = 'MINE' | 'FAMILY';

export default function DishesScreen() {
  const router = useRouter();
  const userId = useAppStore((state) => state.user?.id ?? null);
  const myDishes = useAppStore(selectMyDishes);
  const otherDishes = useAppStore(selectOtherFamilyDishes);
  const members = useAppStore(selectActiveMembersStable);
  const dishDetails = useAppStore((state) => state.dishDetails);

  const [scope, setScope] = useState<LibraryScope>('MINE');
  const [selectedMemberId, setSelectedMemberId] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<DishCategory | 'ALL'>('ALL');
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

  const baseDishes = scope === 'MINE' ? myDishes : otherDishes;

  const filtered = useMemo(() => {
    const query = keyword.trim().toLowerCase();
    return baseDishes.filter((dish) => {
      if (scope === 'FAMILY' && selectedMemberId !== 'ALL' && dish.createdBy !== selectedMemberId) {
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
  }, [baseDishes, categoryFilter, ingredientIndex, keyword, scope, selectedMemberId]);

  const isMine = scope === 'MINE';

  return (
    <TabScaffold
      title={isMine ? '我的菜库' : '家人的菜库'}
      subtitle={
        isMine
          ? `共 ${myDishes.length} 道我的拿手菜`
          : `共 ${otherDishes.length} 道家人的菜（只读浏览）`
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
      {/* v1.5 需求 #11：我的菜库 / 家人的菜库 强分离切换 */}
      <View style={styles.segmentWrap}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: isMine }}
          onPress={() => {
            setScope('MINE');
            setSelectedMemberId('ALL');
          }}
          style={[styles.segmentBtn, isMine ? styles.segmentBtnActive : null]}
        >
          <Text style={[styles.segmentText, isMine ? styles.segmentTextActive : null]}>
            我的菜库（{myDishes.length}）
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: !isMine }}
          onPress={() => setScope('FAMILY')}
          style={[styles.segmentBtn, !isMine ? styles.segmentBtnActive : null]}
        >
          <Text style={[styles.segmentText, !isMine ? styles.segmentTextActive : null]}>
            家人的菜库（{otherDishes.length}）
          </Text>
        </Pressable>
      </View>

      {/* 家人的菜库：按家庭成员筛选 */}
      {!isMine && otherMembers.length > 0 ? (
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

      {baseDishes.length === 0 ? (
        isMine ? (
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
      ) : filtered.length === 0 ? (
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
            setKeyword('');
          }}
          illustrationWidth={140}
        />
      ) : (
        filtered.map((dish) => {
          const ownerName =
            dish.ownerNickname ?? memberNameById.get(dish.createdBy) ?? '家人';
          const summary = dish.ratingSummary;
          return (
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
                    {!isMine ? <TagBadge label={`${ownerName} 的菜`} tone="ink" /> : null}
                  </View>
                  <View style={styles.metaRow}>
                    <TagBadge label={DISH_CATEGORY_LABELS[dish.category]} tone="muted" />
                    {!isMine ? <TagBadge label="只读" tone="muted" /> : null}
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
    </TabScaffold>
  );
}

const styles = StyleSheet.create({
  segmentWrap: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.bgSunken,
    borderWidth: hairline,
    borderColor: colors.line,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.sm,
  },
  segmentBtnActive: {
    backgroundColor: colors.bgCard,
    borderWidth: hairline,
    borderColor: colors.line,
  },
  segmentText: {
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  segmentTextActive: {
    color: colors.cinnabar,
    fontWeight: '700',
  },
  memberChip: {
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
    minHeight: 34,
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
