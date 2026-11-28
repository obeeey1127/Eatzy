/**
 * P10-1 / P32 菜品详情（食客看菜单、属主改菜都走这一页）。
 *
 * v1.1 属主模型：`dish.createdBy === user.id` 才能编辑/删除，
 * 看家人的菜时只能只读浏览 + 加入购物车（家人也能看复盘，不再只是大厨）。
 *
 * 信息优先级按「此刻要不要做这道菜」排：
 *   大图 → 菜名与关键属性 → 上次踩坑（朱砂淡染框）→ 配料（按主/辅/佐分栏）→ 做法笔记
 *   → 教学外链 → 复盘时间线。
 * 底部行动条感知本餐状态：本餐已被家人选过 → 置灰告知；已在待选 → 可一键移出；
 * 否则才显示「加入本餐待选」（v1.4 一顿里每样菜只能选一次）。
 */
import { useEffect, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  ActivityIndicator,
  Image,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { AlertTriangle, Beef, Droplets, ExternalLink, Leaf } from 'lucide-react-native';
import {
  DISH_CATEGORY_LABELS,
  EXTERNAL_LINK_PLATFORM_LABELS,
  INGREDIENT_CATEGORY_LABELS,
  REVIEW_RATING_LABELS,
  REVIEW_REACTION_LABELS,
  type DishDetail,
  type DishIngredient,
  type IngredientCategory,
} from '@eatzy/shared';

import {
  Button,
  Card,
  DishStatusTag,
  EmptyState,
  StackScaffold,
  TagBadge,
} from '../../src/components';
import { resolveImageUrl } from '../../src/services/remote';
import {
  selectDishDetail,
  selectMyRole,
  takenDishesInSlot,
  useAppStore,
} from '../../src/store/useAppStore';
import { isMealSlotEnded, mealSlotLabel } from '../../src/services/mock-data';
import { colors, fonts, hairline, radius, space, touch, typography } from '../../src/theme/tokens';

const CATEGORY_ORDER: IngredientCategory[] = ['MAIN', 'AUXILIARY', 'SEASONING'];

function renderCategoryIcon(category: IngredientCategory) {
  if (category === 'MAIN') {
    return <Beef size={14} strokeWidth={1.75} color={colors.inkMuted} />;
  }
  if (category === 'AUXILIARY') {
    return <Leaf size={14} strokeWidth={1.75} color={colors.inkMuted} />;
  }
  return <Droplets size={14} strokeWidth={1.75} color={colors.inkMuted} />;
}

function formatAmount(ingredient: DishIngredient): string {
  if (ingredient.amount === null) {
    return ingredient.unit ?? '适量';
  }
  const pretty = Number.isInteger(ingredient.amount)
    ? String(ingredient.amount)
    : String(Math.round(ingredient.amount * 100) / 100);
  return ingredient.unit ? `${pretty} ${ingredient.unit}` : pretty;
}

export default function DishDetailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ dishId?: string; source?: string }>();
  const dishId = params.dishId ?? '';
  const myRole = useAppStore(selectMyRole);
  // 从菜库进入或大厨查看时只展示纯菜式详情，不显示「加入本餐待选」，避免混淆到底加到哪一餐
  const hideOrderingFooter = params.source === 'library' || myRole === 'CHEF';

  const detail = useAppStore((state) => selectDishDetail(state, dishId));
  const userId = useAppStore((state) => state.user?.id ?? null);
  const addToCart = useAppStore((state) => state.addToCart);
  const removeFromCart = useAppStore((state) => state.removeFromCart);
  const loadDishDetail = useAppStore((state) => state.loadDishDetail);
  const showToast = useAppStore((state) => state.showToast);
  const cartMealDate = useAppStore((state) => state.cartMealDate);
  const cartMealType = useAppStore((state) => state.cartMealType);
  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const ordersByFamily = useAppStore((state) => state.ordersByFamily);
  const cart = useAppStore((state) => state.cart);

  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    void (async () => {
      await loadDishDetail(dishId);
      if (alive) {
        setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [dishId, loadDishDetail]);

  // 属主校验取代旧的 isChef：看家人的菜只能只读，自己的菜才能改
  const isOwner = detail !== null && detail.createdBy === userId;

  // v1.4 一菜一餐只能选一人 + v1.5 当前餐次已结束拦截
  const slotLabel = mealSlotLabel(cartMealDate, cartMealType);
  const familyOrders = activeFamilyId ? (ordersByFamily[activeFamilyId] ?? []) : [];
  const slotEnded = isMealSlotEnded(cartMealDate, cartMealType, familyOrders).ended;
  const takenBy = detail
    ? (takenDishesInSlot(familyOrders, cartMealDate, cartMealType).get(detail.id) ?? null)
    : null;
  const inCart = detail !== null && cart.some((line) => line.dishId === detail.id);

  if (!detail) {
    return (
      <StackScaffold title="菜品详情">
        {loading ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator color={colors.cinnabar} />
            <Text style={[typography.caption, styles.loadingText]}>正在翻这道菜的笔记…</Text>
          </View>
        ) : (
          <EmptyState
            illustration="empty-menu"
            title="这道菜不在菜库里"
            description="可能已经被删了，回菜库看看还有哪些能点。"
            actionLabel="回菜库"
            onAction={() => router.back()}
          />
        )}
      </StackScaffold>
    );
  }

  const latestReview = detail.recentReviews[0] ?? null;
  const pinnedTip = latestReview?.content ?? detail.myNotes ?? null;
  const ownerName = detail.ownerNickname ?? null;
  const pinnedLabel = latestReview
    ? `上次踩坑 · ${ownerName ?? '属主'}心得`
    : `${ownerName ?? '属主'}笔记`;

  const grouped = CATEGORY_ORDER.map((category) => ({
    category,
    items: detail.ingredients.filter((ingredient) => ingredient.category === category),
  })).filter((group) => group.items.length > 0);

  function openLink(url: string, title: string) {
    void Linking.openURL(url).catch(() => {
      showToast(`没能打开「${title}」，可以复制链接到浏览器试试`, 'warn');
    });
  }

  return (
    <StackScaffold
      title={detail.name}
      subtitle={`${DISH_CATEGORY_LABELS[detail.category]} · ${
        detail.prepTimeMinutes ? `${detail.prepTimeMinutes} 分钟` : '用时不定'
      } · 做过 ${detail.successCookCount} 次`}
      headerRight={
        isOwner ? (
          <Button
            label="编辑"
            variant="ghost"
            size="sm"
            onPress={() => router.push({ pathname: '/dish/edit', params: { id: detail.id } })}
          />
        ) : null
      }
      footer={
        hideOrderingFooter ? undefined : (
          <View style={styles.footerRow}>
            {slotEnded ? (
              <Button
                label={`${slotLabel}已结束，不可加菜`}
                size="lg"
                fullWidth
                variant="secondary"
                disabled
                onPress={() => undefined}
              />
            ) : takenBy ? (
              <Button
                label={`这顿已被 ${takenBy.requesterName} 点过了`}
                size="lg"
                fullWidth
                variant="secondary"
                disabled
                onPress={() => undefined}
              />
            ) : inCart ? (
              <Button
                label={`已在${slotLabel}待选（点此移出）`}
                size="lg"
                fullWidth
                variant="secondary"
                onPress={() => removeFromCart(detail.id)}
              />
            ) : (
              <Button
                label={`加入${slotLabel}待选`}
                size="lg"
                fullWidth
                onPress={() => {
                  addToCart(detailToSummary(detail));
                  showToast(`「${detail.name}」已加入${slotLabel}待选`, 'success');
                }}
              />
            )}
            <Text style={[typography.caption, styles.footerHint]}>
              一顿饭里每样菜只能选一次，有人选了就换一道。
            </Text>
          </View>
        )
      }
    >
      {/* 封面：有图用图，没图用「菜名首字 + 瓷盘」占位，比灰块更像菜单 */}
      <View style={styles.cover}>
        {resolveImageUrl(detail.coverUrl) ? (
          <Image
            source={{ uri: resolveImageUrl(detail.coverUrl) ?? '' }}
            style={styles.coverImage}
            resizeMode="cover"
          />
        ) : (
          <View style={styles.coverPlaceholder}>
            <Text style={styles.coverChar}>{detail.name.slice(0, 1)}</Text>
            <View style={styles.coverPlate} />
          </View>
        )}
      </View>

      <View style={styles.titleRow}>
        <Text style={styles.dishName}>{detail.name}</Text>
        <DishStatusTag status={detail.status} />
      </View>

      <View style={styles.metaRow}>
        <TagBadge label={DISH_CATEGORY_LABELS[detail.category]} tone="muted" />
        {ownerName ? <TagBadge label={`${ownerName} 的菜`} tone="ink" /> : null}
        {detail.ratingSummary &&
        detail.ratingSummary.EXCELLENT +
          detail.ratingSummary.GOOD +
          detail.ratingSummary.AVERAGE >
          0 ? (
          <TagBadge
            label={`优 ${detail.ratingSummary.EXCELLENT} · 良 ${detail.ratingSummary.GOOD} · 中 ${detail.ratingSummary.AVERAGE}`}
            tone="moss"
          />
        ) : (detail.likeCount ?? 0) > 0 ? (
          <TagBadge label={`被夸 ${detail.likeCount} 次`} tone="amber" />
        ) : null}
        <Text style={[typography.caption, styles.meta]}>
          {detail.prepTimeMinutes ? `预计 ${detail.prepTimeMinutes} 分钟` : '用时不定'}
        </Text>
        <Text style={[typography.caption, styles.meta]}>
          {detail.successCookCount > 0 ? `已成功做过 ${detail.successCookCount} 次` : '还没做过'}
        </Text>
      </View>

      {pinnedTip ? (
        <Card tone="wash" padding={space.md} style={styles.tipCard}>
          <View style={styles.tipHeadRow}>
            <AlertTriangle size={15} strokeWidth={1.75} color={colors.cinnabar} />
            <Text style={styles.tipLabel}>{pinnedLabel}</Text>
          </View>
          <Text style={styles.tipBody}>{pinnedTip}</Text>
        </Card>
      ) : null}

      {grouped.length > 0 ? (
        <Card padding={space.md} style={styles.section}>
          <Text style={styles.sectionTitle}>配料表</Text>
          {grouped.map((group) => (
            <View key={group.category} style={styles.ingredientGroup}>
              <View style={styles.groupLabelRow}>
                {renderCategoryIcon(group.category)}
                <Text style={[typography.caption, styles.groupLabel]}>
                  {INGREDIENT_CATEGORY_LABELS[group.category]}（{group.items.length}）
                </Text>
              </View>
              {group.items.map((ingredient, itemIndex) => (
                <View
                  key={ingredient.id}
                  style={[
                    styles.ingredientRow,
                    itemIndex === group.items.length - 1 ? styles.rowLast : null,
                  ]}
                >
                  <Text style={styles.ingredientName}>{ingredient.displayName}</Text>
                  {ingredient.isPantryStaple ? (
                    <TagBadge label="常备" tone="muted" />
                  ) : null}
                  <Text style={styles.ingredientAmount}>{formatAmount(ingredient)}</Text>
                </View>
              ))}
            </View>
          ))}
        </Card>
      ) : null}

      {detail.myNotes ? (
        <Card padding={space.md} style={styles.section}>
          <Text style={styles.sectionTitle}>{ownerName ?? '属主'}做法笔记</Text>
          <Text style={[typography.body, styles.notes]}>{detail.myNotes}</Text>
        </Card>
      ) : null}

      {detail.externalLinks.length > 0 ? (
        <Card padding={space.md} style={styles.section}>
          <Text style={styles.sectionTitle}>教学链接</Text>
          {detail.externalLinks.map((link, linkIndex) => (
            <Pressable
              key={`${link.platform}-${link.url}`}
              accessibilityRole="link"
              accessibilityLabel={`打开 ${EXTERNAL_LINK_PLATFORM_LABELS[link.platform]}：${link.title}`}
              onPress={() => openLink(link.url, link.title)}
              style={({ pressed }) => [
                styles.linkRow,
                linkIndex === detail.externalLinks.length - 1 ? styles.rowLast : null,
                pressed ? styles.linkRowPressed : null,
              ]}
            >
              <TagBadge label={EXTERNAL_LINK_PLATFORM_LABELS[link.platform]} tone="ink" />
              <Text style={styles.linkTitle} numberOfLines={2}>
                {link.title}
              </Text>
              <ExternalLink size={16} strokeWidth={1.75} color={colors.cinnabar} />
            </Pressable>
          ))}
          <Text style={[typography.caption, styles.linkHint]}>
            用系统浏览器或对应 App 打开，回来时这一页还在。
          </Text>
        </Card>
      ) : null}

      <Card padding={space.md} style={styles.section}>
        <Text style={styles.sectionTitle}>家人口碑与做菜复盘</Text>
        {detail.recentReviews.length === 0 ? (
          <Text style={[typography.caption, styles.emptyReviews]}>
            还没有复盘或评价。做完这道菜写一句或点个赞，下次开火前会置顶提醒你。
          </Text>
        ) : (
          detail.recentReviews.map((review, reviewIndex) => (
            <View
              key={review.id}
              style={[styles.reviewRow, reviewIndex > 0 ? styles.reviewRowDivider : null]}
            >
              <View style={styles.reviewBody}>
                <View style={styles.reviewHead}>
                  <TagBadge
                    label={
                      review.rating
                        ? REVIEW_RATING_LABELS[review.rating]
                        : REVIEW_REACTION_LABELS[review.reaction ?? 'NOTE']
                    }
                    tone={
                      review.rating === 'EXCELLENT' || review.reaction === 'LIKE'
                        ? 'moss'
                        : review.rating === 'AVERAGE'
                          ? 'amber'
                          : 'muted'
                    }
                  />
                  {review.isAutoDefault ? <TagBadge label="15天默认好评" tone="muted" /> : null}
                  {(review.quickTags ?? []).map((tag) => (
                    <TagBadge key={tag} label={tag} tone="ink" />
                  ))}
                  <Text style={[typography.caption, styles.reviewMeta]}>
                    {review.authorName} · {review.createdAt.slice(0, 10)}
                  </Text>
                </View>
                <Text style={[typography.body, styles.reviewText]}>{review.content}</Text>
              </View>
            </View>
          ))
        )}
      </Card>
    </StackScaffold>
  );
}

/** 详情 → 列表摘要：购物车只存 id/名字/封面，不需要整份配料 */
function detailToSummary(detail: DishDetail) {
  const { ingredients, recentReviews, ...summary } = detail;
  void ingredients;
  void recentReviews;
  return summary;
}

const styles = StyleSheet.create({
  loadingBox: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingVertical: space.xxl,
  },
  loadingText: {
    color: colors.inkMuted,
  },
  cover: {
    height: 200,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: colors.bgSunken,
    borderWidth: hairline,
    borderColor: colors.line,
  },
  coverImage: {
    width: '100%',
    height: '100%',
  },
  coverPlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  coverChar: {
    fontFamily: fonts.brand,
    fontSize: 72,
    color: colors.ink,
    opacity: 0.82,
  },
  coverPlate: {
    position: 'absolute',
    width: 120,
    height: 120,
    borderRadius: 60,
    borderWidth: hairline,
    borderColor: colors.lineStrong,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  dishName: {
    flex: 1,
    fontFamily: fonts.brand,
    fontSize: 26,
    lineHeight: 34,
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
  tipCard: {
    gap: 6,
  },
  tipHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tipLabel: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '700',
    color: colors.cinnabar,
    letterSpacing: 0.5,
  },
  tipBody: {
    fontFamily: fonts.body,
    fontSize: 15,
    lineHeight: 23,
    color: colors.ink,
  },
  section: {
    gap: space.xs,
  },
  sectionTitle: {
    fontFamily: fonts.brand,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.ink,
  },
  ingredientGroup: {
    gap: 2,
    marginTop: space.xs,
  },
  groupLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 2,
  },
  groupLabel: {
    color: colors.inkMuted,
    letterSpacing: 0.5,
  },
  ingredientRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    minHeight: 38,
    borderBottomWidth: hairline,
    borderBottomColor: colors.line,
  },
  rowLast: {
    borderBottomWidth: 0,
  },
  ingredientName: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 15,
    color: colors.ink,
  },
  ingredientAmount: {
    fontFamily: fonts.num,
    fontSize: 14,
    color: colors.inkSoft,
    fontVariant: ['tabular-nums'],
  },
  notes: {
    color: colors.inkSoft,
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    minHeight: touch.min,
    paddingVertical: space.xxs,
    borderBottomWidth: hairline,
    borderBottomColor: colors.line,
  },
  linkRowPressed: {
    backgroundColor: colors.bgSunken,
  },
  linkTitle: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 15,
    color: colors.ink,
  },
  linkHint: {
    color: colors.inkMuted,
    marginTop: space.xxs,
  },
  emptyReviews: {
    color: colors.inkMuted,
    lineHeight: 20,
  },
  reviewRow: {
    paddingTop: space.xs,
  },
  reviewRowDivider: {
    marginTop: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  reviewBody: {
    gap: 4,
  },
  reviewHead: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  reviewMeta: {
    color: colors.inkMuted,
  },
  reviewText: {
    color: colors.inkSoft,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    flexWrap: 'wrap',
  },
  footerHint: {
    width: '100%',
    textAlign: 'center',
    color: colors.inkMuted,
  },
});
