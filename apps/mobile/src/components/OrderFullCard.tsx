/**
 * v2.0 完整拼单卡（三餐卡片 / 订单详情 / 通知深链共用）。
 *
 * 为什么抽出来：v1.9 的三餐卡片和详情页各写一套渲染，结果「三餐看到一半、详情看到另一半」——
 * 驳回理由只在详情有、心愿回复正文只在详情有、自己的待审菜撤回也只在详情有。
 * 现在只有这一份：三餐卡能完成食客的全部日常操作，不需要跳页。
 *
 * 详情的「四步进度条 / 大厨一键开火 / 买菜清单入口」仍在 `/order/[orderId]` 里，
 * 那是详情页专属，不属于卡片。
 *
 * 三条硬约束：
 *  ① 卡片里**没有**「查看完整拼单」主按钮（v2.0 明确删掉，避免把用户赶去详情页）；
 *  ② 驳回理由默认折叠成一行摘要，点一下在**卡片内**展开，不跳页；
 *  ③ 自己的 PENDING 菜才有行内「改口味 / 撤回」，其余行只读。
 */
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type ViewStyle } from 'react-native';
import {
  AUTO_REVIEW_DAYS,
  type DishSummary,
  type MealOrder,
  type OrderItem,
  type OrderStatus,
} from '@eatzy/shared';
import { ChevronDown, ChevronRight, ChevronUp, Pencil, Plus, Sparkles } from 'lucide-react-native';

import { confirmDestructive } from '../services/confirm';
import { resolveDishImageUrl } from '../services/dish-image';
import { mealSlotLabel } from '../services/mock-data';
import { selectMyRole, useAppStore } from '../store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../theme/tokens';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';
import { Card } from './Card';
import { DiningMetaBar } from './DiningMeta';
import { DishFeedbackBar } from './DishFeedbackBar';
import { DishThumb } from './DishThumb';
import { ItemStatusTag, OrderStatusTag, TagBadge } from './TagBadge';
import { ServeTimePlanBar } from './ServeTimePlanBar';

/** 食客视角的白话进度语：只说「我现在到哪一步了」，不暴露内部状态机 */
export const ORDER_PROGRESS_COPY: Record<OrderStatus, string> = {
  OPEN: '拼单中 · 可继续加菜',
  LOCKED: '已锁单备菜',
  APPROVED: '做菜中',
  COMPLETED: '已上桌开饭',
  CANCELLED: '已取消',
};

/** 折叠时默认展示几道菜：3 道刚好一屏内，多了就占满首屏 */
const COLLAPSED_ITEM_COUNT = 3;

/** 卡片内联面板（本卡唯一一个 BottomSheet）的两种用途 */
type CardSheetState =
  | { kind: 'ITEM_REMARK'; item: OrderItem; remark: string }
  | { kind: 'ORDER_NOTE'; note: string };

function reviewDaysLeft(order: MealOrder): number {
  const completedMs = Date.parse(order.completedAt ?? order.updatedAt);
  if (!Number.isFinite(completedMs)) {
    return AUTO_REVIEW_DAYS;
  }
  const elapsedDays = (Date.now() - completedMs) / (24 * 60 * 60 * 1000);
  return Math.max(0, Math.ceil(AUTO_REVIEW_DAYS - elapsedDays));
}

export interface OrderFullCardProps {
  order: MealOrder;
  /** 当前用户 id（判断「我点的」、自己的 PENDING 能否编辑） */
  userId: string | null;
  /** 当前厨师菜单（缩略图回退用） */
  dishes: DishSummary[];
  /** 订单上没带掌勺昵称时的兜底 */
  chefName?: string | null;
  /** 餐次已结束（已过截单 / 已完成）：不再显示「去厨房 / 加菜」类引导 */
  slotEnded?: boolean;
  /** 大厨快捷跳厨房 */
  onGoKitchen?: (orderId: string) => void;
  /**
   * 隐藏「👥 N人」：三餐页上方已有 `MealAttendancePanel` 展示回家吃饭人数与名单，
   * 同一屏连着说两遍是纯重复信息（T-042）。详情页默认仍会展示。
   */
  hideDinersCount?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function OrderFullCard({
  order,
  userId,
  dishes,
  chefName,
  slotEnded = false,
  onGoKitchen,
  hideDinersCount = false,
  style,
}: OrderFullCardProps) {
  const myRole = useAppStore(selectMyRole);
  const updateOrderItem = useAppStore((state) => state.updateOrderItem);
  const withdrawOrderItem = useAppStore((state) => state.withdrawOrderItem);
  const updateOrderNote = useAppStore((state) => state.updateOrderNote);
  const showToast = useAppStore((state) => state.showToast);
  const isChef = myRole === 'CHEF';

  const [itemsExpanded, setItemsExpanded] = useState(false);
  const [rejectsExpanded, setRejectsExpanded] = useState(false);
  /**
   * 卡片内联编辑面板：改口味的是**已提交到订单**的明细，不是购物车。
   * 本卡**只允许存在这一个 BottomSheet**（v2.0 单 Modal 纪律），
   * 所以「改口味」与「改留言」共用它，靠 kind 区分子视图。
   */
  const [sheet, setSheet] = useState<CardSheetState | null>(null);
  const [busy, setBusy] = useState(false);

  const items = useMemo(
    () => order.items.filter((item) => item.status !== 'REJECTED'),
    [order.items],
  );
  const rejectedItems = useMemo(
    () => order.items.filter((item) => item.status === 'REJECTED'),
    [order.items],
  );
  const wishes = order.wishRequests ?? [];

  /** 「我点的」置顶，其余保持提交先后（后端返回顺序就是真实顺序） */
  const orderedItems = useMemo(() => {
    if (!userId) {
      return items;
    }
    return [
      ...items.filter((item) => item.requesterId === userId),
      ...items.filter((item) => item.requesterId !== userId),
    ];
  }, [items, userId]);

  const visibleItems = itemsExpanded
    ? orderedItems
    : orderedItems.slice(0, COLLAPSED_ITEM_COUNT);
  const hiddenCount = Math.max(0, orderedItems.length - visibleItems.length);

  const requesters = Array.from(new Set(items.map((item) => item.requesterName)));

  const ratableMyItems = items.filter(
    (item) =>
      item.requesterId === userId &&
      (item.status === 'CONFIRMED' || item.status === 'ADJUSTED'),
  );
  const unratedCount =
    order.status === 'COMPLETED'
      ? ratableMyItems.filter(
          (item) =>
            !(order.reviews ?? []).some(
              (review) => review.dishId === item.dishId && review.authorId === userId,
            ),
        ).length
      : 0;
  const daysLeft = reviewDaysLeft(order);

  /** O21：留言只能改拼单中的单子（锁单 / 开火 / 收尾都不允许） */
  const canEditNote = order.status === 'OPEN' && !slotEnded;

  const confirmWithdraw = async (item: OrderItem) => {
    // P2-16：await 确认结果，用户点「撤回」才真的发请求
    const confirmed = await confirmDestructive({
      title: `撤回「${item.dishName}」？`,
      message: '撤回后这一道就从这餐里删掉了，想再吃要重新点一次。',
      confirmLabel: '撤回',
    });
    if (!confirmed) {
      return;
    }
    const result = await withdrawOrderItem(order.id, item.id);
    if (!result.ok) {
      showToast(result.message, 'warn');
    }
  };

  const saveDraft = async () => {
    if (!sheet || sheet.kind !== 'ITEM_REMARK') {
      return;
    }
    setBusy(true);
    const result = await updateOrderItem(order.id, sheet.item.id, {
      remark: sheet.remark.trim().length > 0 ? sheet.remark.trim() : null,
    });
    setBusy(false);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    setSheet(null);
    showToast('改好了，大厨看到的是最新版本', 'success');
  };

  /** O21：保存 / 清空「给大厨的留言」，改完就在卡片上直接看到新内容 */
  const saveNote = async () => {
    if (!sheet || sheet.kind !== 'ORDER_NOTE') {
      return;
    }
    const trimmed = sheet.note.trim();
    setBusy(true);
    const result = await updateOrderNote(order.id, trimmed.length > 0 ? trimmed : null);
    setBusy(false);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    setSheet(null);
    showToast(result.message, 'success');
  };

  const renderItem = (item: OrderItem) => {
    const mine = item.requesterId === userId;
    const editable = mine && item.status === 'PENDING' && order.status === 'OPEN';
    return (
      <View key={item.id} style={styles.itemWrap}>
        <View style={styles.itemRow}>
          <DishThumb
            name={item.dishName}
            uri={resolveDishImageUrl(item, dishes)}
            size={44}
          />
          <View style={styles.itemMain}>
            <View style={styles.itemNameRow}>
              <Text style={styles.itemName} numberOfLines={1}>
                {item.dishName}
                {item.quantity > 1 ? <Text style={styles.itemQty}> ×{item.quantity}</Text> : null}
              </Text>
              {mine ? <TagBadge label="我点的" tone="cinnabar" /> : null}
            </View>
            {!mine ? (
              <Text style={styles.itemBy} numberOfLines={1}>
                {item.requesterName} 点的
              </Text>
            ) : null}
            {item.remark ? (
              <Text style={styles.itemRemark} numberOfLines={2}>
                口味：{item.remark}
              </Text>
            ) : null}
            {item.status === 'ADJUSTED' ? (
              <Text style={styles.itemAdjusted} numberOfLines={2}>
                大厨微调：
                {(item.adjustment?.newQuantity ?? item.quantity) > 1
                  ? `份数改为 ×${item.adjustment?.newQuantity ?? item.quantity}`
                  : '口味备注更新了'}
                {item.adjustment?.newRemark ? ` · ${item.adjustment.newRemark}` : ''}
              </Text>
            ) : null}
            {editable ? (
              <View style={styles.itemActions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`修改 ${item.dishName} 的口味`}
                  onPress={() => setSheet({ kind: 'ITEM_REMARK', item, remark: item.remark ?? '' })}
                  style={styles.miniActionTouch}
                >
                  <View style={styles.miniAction}>
                    <Pencil size={11} strokeWidth={2.4} color={colors.inkSoft} />
                    <Text style={styles.miniActionText}>改口味</Text>
                  </View>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`撤回 ${item.dishName}`}
                  onPress={() => {
                    void confirmWithdraw(item);
                  }}
                  style={styles.miniActionTouch}
                >
                  <View style={styles.miniAction}>
                    <Text style={[styles.miniActionText, styles.miniActionDanger]}>撤回</Text>
                  </View>
                </Pressable>
              </View>
            ) : null}
          </View>
          <ItemStatusTag status={item.status} />
        </View>
        {order.status === 'COMPLETED' && !isChef && mine &&
        (item.status === 'CONFIRMED' || item.status === 'ADJUSTED') ? (
          <DishFeedbackBar
            orderId={order.id}
            dishId={item.dishId}
            dishName={item.dishName}
          />
        ) : null}
      </View>
    );
  };

  return (
    <Card padding={space.md} style={[styles.card, style]}>
      {/* ① 掌勺 / 进度 / 状态，一行说清这餐现在到哪了 */}
      <View style={styles.chefRow}>
        <View style={styles.chefBadge}>
          <Text style={styles.chefBadgeText}>
            {(order.chefNickname ?? chefName ?? '大厨').slice(0, 1)}
          </Text>
        </View>
        <View style={styles.chefText}>
          <Text style={styles.chefName} numberOfLines={1}>
            {order.chefNickname ?? chefName ?? '大厨'}掌勺 · {mealSlotLabel(order.mealDate, order.mealType)}
          </Text>
          <View style={styles.progressRow}>
            <Text style={[typography.caption, styles.progressText]} numberOfLines={1}>
              {ORDER_PROGRESS_COPY[order.status]}
            </Text>
            {(order.tasteTags ?? [])
              .filter((tag) => tag.trim().length > 0)
              .map((tag) => (
                <TagBadge key={tag} label={tag} tone="muted" />
              ))}
          </View>
        </View>
        <OrderStatusTag status={order.status} />
      </View>

      {/* ② 人数（仅详情页展示）+ 综合建议时间 */}
      {!hideDinersCount ? (
        <DiningMetaBar dinersCount={order.dinersCount} compact />
      ) : null}
      <ServeTimePlanBar
        plan={order.serveTimePlan ?? null}
        fallbackServeTime={order.expectedServeTime ?? null}
        currentUserId={userId}
      />

      {/* ③ 菜品图文列表：我点的置顶，默认 3 道，卡内展开 */}
      {orderedItems.length === 0 && rejectedItems.length === 0 ? (
        <Text style={[typography.caption, styles.muted]}>
          这一餐还没有菜{wishes.length > 0 ? '，只有心愿菜在等大厨回复。' : '。'}
        </Text>
      ) : orderedItems.length > 0 ? (
        <View style={styles.items}>
          <Text style={styles.itemsTitle}>
            本餐菜单 · {items.length} 道
            {requesters.length > 0 ? ` · ${requesters.join('、')}` : ''}
          </Text>
          {visibleItems.map(renderItem)}
          {hiddenCount > 0 || itemsExpanded ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: itemsExpanded }}
              hitSlop={{ left: 6, right: 8 }}
              onPress={() => setItemsExpanded((prev) => !prev)}
              style={styles.expandToggle}
            >
              <Text style={styles.expandToggleText}>
                {itemsExpanded ? '收起菜单' : `展开全部 ${orderedItems.length} 道`}
              </Text>
              {itemsExpanded ? (
                <ChevronUp size={13} strokeWidth={2.6} color={colors.cinnabar} />
              ) : (
                <ChevronDown size={13} strokeWidth={2.6} color={colors.cinnabar} />
              )}
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {/* 驳回摘要：默认一行，点开看每道的理由（不再跳详情页） */}
      {rejectedItems.length > 0 ? (
        <View style={styles.rejects}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: rejectsExpanded }}
            onPress={() => setRejectsExpanded((prev) => !prev)}
            style={styles.rejectHead}
          >
            <Text style={[typography.caption, styles.muted]} numberOfLines={1}>
              大厨这次没做：{rejectedItems.map((item) => item.dishName).join('、')} · 看理由
            </Text>
            {rejectsExpanded ? (
              <ChevronUp size={12} strokeWidth={2.6} color={colors.inkMuted} />
            ) : (
              <ChevronDown size={12} strokeWidth={2.6} color={colors.inkMuted} />
            )}
          </Pressable>
          {rejectsExpanded
            ? rejectedItems.map((item) => (
                <Text key={item.id} style={styles.rejectLine} numberOfLines={2}>
                  · {item.dishName}：{item.rejectReason?.trim().length ? item.rejectReason : '大厨没写理由'}
                </Text>
              ))
            : null}
        </View>
      ) : null}

      {/* ④ 心愿菜 + 大厨回复正文 */}
      {wishes.length > 0 ? (
        <View style={styles.wishLines}>
          {wishes.map((wish) => (
            <View key={wish.id} style={styles.wishBlock}>
              <View style={styles.wishTitleRow}>
                <Sparkles size={13} strokeWidth={1.85} color={colors.amber} />
                <Text style={styles.wishLine} numberOfLines={1}>
                  {wish.requesterId === userId ? '我' : wish.requesterName}的心愿：{wish.dishName}
                  {wish.status === 'ACCEPTED'
                    ? ' · 大厨记下了'
                    : wish.status === 'DECLINED'
                      ? ' · 下次做'
                      : ' · 待回复'}
                </Text>
              </View>
              {wish.replyNote?.trim().length ? (
                <Text style={styles.wishReply} numberOfLines={2}>
                  大厨回复：{wish.replyNote}
                </Text>
              ) : wish.remark?.trim().length ? (
                <Text style={styles.wishReply} numberOfLines={2}>
                  附言：{wish.remark}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}

      {/* ⑤ 给大厨的留言（OPEN 且本餐未结束时可在卡片内直接改 / 补 / 清空） */}
      {order.note ? (
        <View style={styles.noteBox}>
          <View style={styles.noteRow}>
            <Text style={[typography.caption, styles.noteText]}>捎给大厨的话：{order.note}</Text>
            {canEditNote ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="修改给大厨的留言"
                hitSlop={8}
                onPress={() => setSheet({ kind: 'ORDER_NOTE', note: order.note ?? '' })}
                style={styles.noteAction}
              >
                <Pencil size={11} strokeWidth={2.4} color={colors.cinnabar} />
                <Text style={styles.noteActionText}>改留言</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : canEditNote ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="补一句给大厨的留言"
          hitSlop={6}
          onPress={() => setSheet({ kind: 'ORDER_NOTE', note: '' })}
          style={styles.noteAdd}
        >
          <Plus size={12} strokeWidth={2.6} color={colors.inkMuted} />
          <Text style={styles.noteAddText}>补一句给大厨的留言</Text>
        </Pressable>
      ) : null}

      {/* ⑥ 完结后的评价提示（15 天默认好评） */}
      {order.status === 'COMPLETED' ? (
        <Text
          style={[
            typography.caption,
            unratedCount > 0 ? styles.pendingHint : styles.doneHint,
          ]}
        >
          {ratableMyItems.length === 0
            ? '这一餐已经收尾，等下一顿再点吧。'
            : unratedCount > 0
              ? `还有 ${unratedCount} 道菜待评价 · 剩 ${daysLeft} 天自动默认好评`
              : '我点的菜已全部评价'}
        </Text>
      ) : null}

      {/* ⑦ 大厨的弱入口：这单要处置就回厨房（详情页才有取消/一键开火） */}
      {isChef && !slotEnded && order.status !== 'COMPLETED' && order.status !== 'CANCELLED' ? (
        onGoKitchen ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => onGoKitchen(order.id)}
            style={styles.kitchenLink}
          >
            <Text style={styles.kitchenLinkText}>去厨房处理这一单</Text>
            <ChevronRight size={14} strokeWidth={2} color={colors.cinnabar} />
          </Pressable>
        ) : null
      ) : null}

      {/*
        本卡自带的**唯一**一个 Modal（改口味 / 改留言共用）：只会在卡片可见、
        无其他浮层时打开，不会出现「Modal 套 Modal」。
      */}
      <BottomSheet
        visible={sheet !== null}
        onClose={() => setSheet(null)}
        title={
          sheet?.kind === 'ORDER_NOTE'
            ? '给大厨留言'
            : sheet
              ? `改「${sheet.item.dishName}」`
              : '改这道菜'
        }
        subtitle={
          sheet?.kind === 'ORDER_NOTE'
            ? '比如「少放点盐」「我晚点到，给我留一份」'
            : '一顿里每样菜只能选一次，这里只能改口味备注'
        }
        footer={
          <>
            <Button
              label={
                sheet?.kind === 'ORDER_NOTE'
                  ? sheet.note.trim().length > 0
                    ? '保存留言'
                    : '清除留言'
                  : '保存'
              }
              size="lg"
              fullWidth
              loading={busy}
              onPress={() => {
                if (sheet?.kind === 'ORDER_NOTE') {
                  void saveNote();
                  return;
                }
                void saveDraft();
              }}
            />
            <Button label="不改了" variant="ghost" size="sm" onPress={() => setSheet(null)} />
          </>
        }
      >
        {sheet?.kind === 'ORDER_NOTE' ? (
          <TextInput
            value={sheet.note}
            onChangeText={(text) =>
              setSheet((prev) =>
                prev?.kind === 'ORDER_NOTE' ? { ...prev, note: text } : prev,
              )
            }
            placeholder="少放辣 / 给我留一份 / 我在路上"
            placeholderTextColor={colors.inkMuted}
            maxLength={300}
            style={styles.textArea}
            multiline
            autoFocus
          />
        ) : sheet ? (
          <>
            <Text style={[typography.caption, styles.draftLabel]}>口味备注</Text>
            <TextInput
              value={sheet.remark}
              onChangeText={(text) =>
                setSheet((prev) =>
                  prev?.kind === 'ITEM_REMARK' ? { ...prev, remark: text } : prev,
                )
              }
              placeholder="少辣 / 不要香菜 / 多放汤"
              placeholderTextColor={colors.inkMuted}
              maxLength={200}
              style={styles.textArea}
              multiline
            />
          </>
        ) : null}
      </BottomSheet>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: space.sm,
  },
  chefRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  chefBadge: {
    width: 34,
    height: 34,
    borderRadius: radius.sm,
    backgroundColor: colors.cinnabar,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chefBadgeText: {
    fontFamily: fonts.brand,
    fontSize: 15,
    fontWeight: '700',
    color: colors.onCinnabar,
  },
  chefText: {
    flex: 1,
    gap: 1,
  },
  chefName: {
    fontFamily: fonts.brand,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.ink,
  },
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  progressText: {
    color: colors.cinnabar,
  },
  muted: {
    color: colors.inkMuted,
  },
  items: {
    gap: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  itemsTitle: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '700',
    color: colors.inkSoft,
  },
  itemWrap: {
    gap: 4,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.xs,
  },
  itemMain: {
    flex: 1,
    gap: 2,
  },
  itemNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  itemName: {
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: 15,
    fontWeight: '600',
    color: colors.ink,
  },
  itemQty: {
    fontFamily: fonts.num,
    fontSize: 13,
    fontWeight: '400',
    color: colors.inkSoft,
  },
  itemBy: {
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 16,
    color: colors.inkMuted,
  },
  itemRemark: {
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 16,
    color: colors.inkMuted,
  },
  itemAdjusted: {
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 16,
    color: colors.inkSoft,
  },
  itemActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    marginTop: -2,
  },
  miniActionTouch: {
    minHeight: 44,
    justifyContent: 'center',
  },
  miniAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
    justifyContent: 'center',
    borderRadius: radius.xs,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
  },
  miniActionText: {
    fontFamily: fonts.body,
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '600',
    color: colors.cinnabar,
  },
  miniActionDanger: {
    color: colors.inkMuted,
  },
  expandToggle: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    minHeight: 44,
  },
  expandToggleText: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '600',
    color: colors.cinnabar,
  },
  rejects: {
    gap: 2,
  },
  rejectHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    minHeight: 44,
    paddingVertical: 4,
  },
  rejectLine: {
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 16,
    color: colors.cinnabar,
  },
  wishLines: {
    gap: 4,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  wishBlock: {
    gap: 2,
  },
  wishTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  wishLine: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 13,
    lineHeight: 18,
    color: colors.amber,
  },
  wishReply: {
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 16,
    color: colors.inkSoft,
    paddingLeft: 18,
  },
  noteBox: {
    borderRadius: radius.sm,
    backgroundColor: colors.bgSunken,
    paddingHorizontal: space.sm,
    paddingVertical: 2,
  },
  noteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  noteText: {
    flex: 1,
    flexShrink: 1,
    paddingVertical: 6,
    color: colors.inkSoft,
  },
  /** 「改留言」弱入口：与正文同行，≥44pt 触控热区（T-039B P2-5） */
  noteAction: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: 6,
    minHeight: 44,
  },
  noteActionText: {
    fontFamily: fonts.body,
    fontSize: 11,
    fontWeight: '700',
    color: colors.cinnabar,
  },
  /** 没留言时的紧凑弱入口：「＋ 补一句给大厨的留言」（≥44pt 触控热区） */
  noteAdd: {
    flexDirection: 'row',
    alignSelf: 'flex-start',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    minHeight: 44,
  },
  noteAddText: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkMuted,
  },
  pendingHint: {
    color: colors.amber,
    fontWeight: '600',
  },
  doneHint: {
    color: colors.moss,
  },
  kitchenLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    alignSelf: 'flex-start',
    minHeight: 44,
  },
  kitchenLinkText: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '700',
    color: colors.cinnabar,
  },
  draftLabel: {
    color: colors.inkSoft,
  },
  textArea: {
    fontFamily: fonts.body,
    fontSize: 15,
    color: colors.ink,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.md,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    minHeight: 64,
    textAlignVertical: 'top',
  },
});

export default OrderFullCard;