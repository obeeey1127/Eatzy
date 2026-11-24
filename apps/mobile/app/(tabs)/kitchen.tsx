/**
 * P20 厨房今日看板（大厨视角第二门面）。
 *
 * 这一页只做「决策」，不把长内容塞进来：
 *  - P20-1 逐菜审批（同意 / 微调 / 驳回必填理由）→ 锁单 → 开火，都在卡片里完成；
 *  - P20-2 拼单汇总：同一餐次按人 / 按菜两种看法一键切换；
 *  - P21 买菜清单与 P22 烹饪视图是独立沉浸页，卡片上只放入口按钮。
 * 这样大厨在菜市场或灶台前能直接进对应的沉浸页，而不是在长列表里滚。
 */
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { MealOrder, OrderItem, ShoppingListResponse } from '@eatzy/shared';

import {
  Button,
  Card,
  EmptyState,
  ItemStatusTag,
  OrderStatusTag,
  TabScaffold,
  TagBadge,
} from '../../src/components';
import { mealSlotLabel, todayCalendarDate } from '../../src/services/mock-data';
import { useAppStore } from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../../src/theme/tokens';

interface DecisionDraft {
  orderId: string;
  itemId: string;
  dishName: string;
  mode: 'REJECT' | 'ADJUST';
  reason: string;
  quantity: number;
  remark: string;
}

type DecideHandler = (item: OrderItem, mode: 'REJECT' | 'ADJUST') => void;

export default function KitchenScreen() {
  const router = useRouter();
  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const ordersByFamily = useAppStore((state) => state.ordersByFamily);
  const shoppingListByOrder = useAppStore((state) => state.shoppingListByOrder);
  const activeViewMode = useAppStore((state) => state.activeViewMode);
  const toggleViewMode = useAppStore((state) => state.toggleViewMode);
  const decideItem = useAppStore((state) => state.decideItem);
  const showToast = useAppStore((state) => state.showToast);

  const [draft, setDraft] = useState<DecisionDraft | null>(null);

  const today = todayCalendarDate();

  const sortedOrders = useMemo(() => {
    if (!activeFamilyId) {
      return [];
    }
    return [...(ordersByFamily[activeFamilyId] ?? [])].sort((a, b) =>
      a.mealDate === b.mealDate
        ? a.updatedAt < b.updatedAt
          ? 1
          : -1
        : a.mealDate < b.mealDate
          ? 1
          : -1,
    );
  }, [activeFamilyId, ordersByFamily]);

  const todayOrders = sortedOrders.filter((order) => order.mealDate === today);
  const otherOrders = sortedOrders.filter((order) => order.mealDate !== today);

  /** 最近一个已开火的餐次：给「去买菜 / 去做菜」两个快捷入口用 */
  const latestApproved = useMemo(
    () => sortedOrders.find((order) => order.status === 'APPROVED') ?? null,
    [sortedOrders],
  );

  if (activeViewMode !== 'CHEF') {
    return (
      <TabScaffold title="厨房看板">
        <EmptyState
          illustration="blindbox-hero"
          title="厨房只有大厨进得去"
          description="点菜、看订单在食客视角；想审批和看买菜清单，先切回大厨视角。"
          actionLabel="切到大厨视角"
          onAction={toggleViewMode}
        />
      </TabScaffold>
    );
  }

  const openDraft: DecideHandler = (item, mode) => {
    // 驳回/微调都要落到具体订单上，从当前列表里反查所属订单
    const owner = sortedOrders.find((order) => order.items.some((row) => row.id === item.id));
    if (!owner) {
      showToast('这道菜所在的单子找不到了，刷新看看', 'warn');
      return;
    }
    setDraft({
      orderId: owner.id,
      itemId: item.id,
      dishName: item.dishName,
      mode,
      reason: '',
      quantity: item.quantity,
      remark: item.remark ?? '',
    });
  };

  const submitDraft = async () => {
    if (!draft) {
      return;
    }
    const result =
      draft.mode === 'REJECT'
        ? await decideItem(draft.orderId, draft.itemId, {
            action: 'REJECT',
            reason: draft.reason,
          })
        : await decideItem(draft.orderId, draft.itemId, {
            action: 'ADJUST',
            newQuantity: draft.quantity,
            newRemark: draft.remark.trim().length > 0 ? draft.remark : null,
            reason: draft.reason.trim().length > 0 ? draft.reason : undefined,
          });
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    setDraft(null);
  };

  const renderOrder = (order: MealOrder) => (
    <KitchenOrderCard
      key={order.id}
      order={order}
      shoppingList={shoppingListByOrder[order.id] ?? null}
      onDecide={openDraft}
      onOpenShopping={() => router.push({ pathname: '/kitchen/shopping/[orderId]', params: { orderId: order.id } })}
      onOpenCook={() => router.push({ pathname: '/kitchen/cook/[orderId]', params: { orderId: order.id } })}
      onOpenOrder={() => router.push({ pathname: '/order/[orderId]', params: { orderId: order.id } })}
    />
  );

  return (
    <TabScaffold
      title="厨房看板"
      subtitle={`今天 · ${today} · ${todayOrders.length} 个餐次有动静`}
      headerRight={
        <Button
          label="＋ 新建菜品"
          variant="ghost"
          size="sm"
          onPress={() => router.push('/dish/edit')}
        />
      }
    >
      {/* 大厨常用三件事的直达入口 */}
      <View style={styles.quickRow}>
        <Button
          label="菜库"
          variant="secondary"
          size="sm"
          onPress={() => router.push('/(tabs)/dishes')}
        />
        <Button
          label="买菜清单"
          variant={latestApproved ? 'primary' : 'secondary'}
          size="sm"
          disabled={!latestApproved}
          onPress={() =>
            latestApproved ? router.push({ pathname: '/kitchen/shopping/[orderId]', params: { orderId: latestApproved.id } }) : undefined
          }
        />
        <Button
          label="进厨房做菜"
          variant={latestApproved ? 'primary' : 'secondary'}
          size="sm"
          disabled={!latestApproved}
          onPress={() =>
            latestApproved ? router.push({ pathname: '/kitchen/cook/[orderId]', params: { orderId: latestApproved.id } }) : undefined
          }
        />
      </View>

      {sortedOrders.length === 0 ? (
        <EmptyState
          illustration="empty-orders"
          title="今天还没有人点单"
          description="把菜单放进菜库，家人就能像点外卖一样点了。"
          actionLabel="去菜库添菜"
          onAction={() => router.push('/(tabs)/dishes')}
        />
      ) : (
        <>
          {todayOrders.length > 0 ? (
            <>
              <Text style={styles.sectionLabel}>今天</Text>
              {todayOrders.map(renderOrder)}
            </>
          ) : null}
          {otherOrders.length > 0 ? (
            <>
              <Text style={[styles.sectionLabel, styles.sectionLabelGap]}>其他餐次</Text>
              {otherOrders.map(renderOrder)}
            </>
          ) : null}
        </>
      )}

      <Modal
        visible={draft !== null}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setDraft(null)}
      >
        <Pressable style={styles.scrim} onPress={() => setDraft(null)}>
          <Pressable style={styles.sheet} onPress={() => undefined}>
            <View style={styles.sheetHandle} />
            <Text style={[typography.h2, styles.sheetTitle]}>
              {draft?.mode === 'REJECT' ? '驳回' : '微调'}「{draft?.dishName}」
            </Text>

            {draft?.mode === 'REJECT' ? (
              <>
                <Text style={[typography.caption, styles.sheetHint]}>
                  驳回要写一句理由，家人才知道换成什么。比如「今天排骨没了，换可乐鸡翅？」
                </Text>
                <TextInput
                  value={draft.reason}
                  onChangeText={(text) => setDraft({ ...draft, reason: text })}
                  placeholder="写个理由"
                  placeholderTextColor={colors.inkMuted}
                  maxLength={200}
                  style={styles.textArea}
                  multiline
                />
              </>
            ) : draft ? (
              <>
                <View style={styles.stepperRow}>
                  <Text style={[typography.body, styles.stepperLabel]}>份数</Text>
                  <View style={styles.stepper}>
                    <Pressable
                      accessibilityLabel="减少份数"
                      onPress={() =>
                        setDraft({ ...draft, quantity: Math.max(1, draft.quantity - 1) })
                      }
                      style={styles.stepButton}
                      hitSlop={6}
                    >
                      <Text style={styles.stepText}>−</Text>
                    </Pressable>
                    <Text style={styles.stepValue}>{draft.quantity}</Text>
                    <Pressable
                      accessibilityLabel="增加份数"
                      onPress={() =>
                        setDraft({ ...draft, quantity: Math.min(20, draft.quantity + 1) })
                      }
                      style={styles.stepButton}
                      hitSlop={6}
                    >
                      <Text style={styles.stepText}>＋</Text>
                    </Pressable>
                  </View>
                </View>
                <TextInput
                  value={draft.remark}
                  onChangeText={(text) => setDraft({ ...draft, remark: text })}
                  placeholder="改备注（可留空）"
                  placeholderTextColor={colors.inkMuted}
                  maxLength={200}
                  style={styles.textArea}
                />
                <TextInput
                  value={draft.reason}
                  onChangeText={(text) => setDraft({ ...draft, reason: text })}
                  placeholder="微调原因（可留空，会留痕给家人看）"
                  placeholderTextColor={colors.inkMuted}
                  maxLength={200}
                  style={styles.textArea}
                />
              </>
            ) : null}

            <Button
              label="确认"
              size="lg"
              fullWidth
              onPress={() => {
                void submitDraft();
              }}
            />
            <Button label="先不处理" variant="ghost" size="sm" onPress={() => setDraft(null)} />
          </Pressable>
        </Pressable>
      </Modal>
    </TabScaffold>
  );
}

interface KitchenOrderCardProps {
  order: MealOrder;
  shoppingList: ShoppingListResponse | null;
  onDecide: DecideHandler;
  onOpenShopping: () => void;
  onOpenCook: () => void;
  onOpenOrder: () => void;
}

function KitchenOrderCard({
  order,
  shoppingList,
  onDecide,
  onOpenShopping,
  onOpenCook,
  onOpenOrder,
}: KitchenOrderCardProps) {
  const decideItem = useAppStore((state) => state.decideItem);
  const lockOrder = useAppStore((state) => state.lockOrder);
  const approveOrder = useAppStore((state) => state.approveOrder);
  const completeOrder = useAppStore((state) => state.completeOrder);
  const showToast = useAppStore((state) => state.showToast);

  const [byPerson, setByPerson] = useState(false);
  const [busy, setBusy] = useState(false);

  const pendingCount = order.items.filter((item) => item.status === 'PENDING').length;
  const confirmedCount = order.items.filter(
    (item) => item.status === 'CONFIRMED' || item.status === 'ADJUSTED',
  ).length;
  const requesters = Array.from(new Set(order.items.map((item) => item.requesterName)));

  const allShoppingItems = shoppingList
    ? [...shoppingList.groups.flatMap((group) => group.items), ...shoppingList.pantryItems]
    : [];
  const boughtCount = allShoppingItems.filter((item) => item.isBought).length;

  const personGroups = useMemo(() => {
    const buckets = new Map<string, OrderItem[]>();
    for (const item of order.items) {
      const list = buckets.get(item.requesterName) ?? [];
      list.push(item);
      buckets.set(item.requesterName, list);
    }
    return Array.from(buckets.entries());
  }, [order.items]);

  const run = async (action: Promise<{ ok: boolean; message: string }>) => {
    if (busy) {
      return;
    }
    setBusy(true);
    const result = await action;
    setBusy(false);
    if (!result.ok) {
      showToast(result.message, 'warn');
    }
  };

  const renderItem = (item: OrderItem) => (
    <View key={item.id} style={styles.itemBlock}>
      <View style={styles.itemRow}>
        <View style={styles.itemMain}>
          <Text style={styles.itemName}>
            {item.dishName}
            <Text style={styles.itemQty}> ×{item.quantity}</Text>
            {byPerson ? null : (
              <Text style={styles.itemRequester}> · {item.requesterName}</Text>
            )}
          </Text>
          {item.remark ? (
            <Text style={[typography.caption, styles.itemRemark]}>备注：{item.remark}</Text>
          ) : null}
          {item.status === 'REJECTED' && item.rejectReason ? (
            <Text style={[typography.caption, styles.rejectReason]}>
              驳回理由：{item.rejectReason}
            </Text>
          ) : null}
          {item.status === 'ADJUSTED' ? (
            <Text style={[typography.caption, styles.itemRemark]}>
              微调为 ×{item.adjustment?.newQuantity ?? item.quantity}
              {item.adjustment?.newRemark ? ` · ${item.adjustment.newRemark}` : ''}
            </Text>
          ) : null}
        </View>
        <ItemStatusTag status={item.status} />
      </View>
      {item.status === 'PENDING' && order.status === 'OPEN' ? (
        <View style={styles.decisionRow}>
          <Button
            label="同意"
            size="sm"
            onPress={() => {
              void run(decideItem(order.id, item.id, { action: 'CONFIRM' }));
            }}
          />
          <Button
            label="微调"
            variant="secondary"
            size="sm"
            onPress={() => onDecide(item, 'ADJUST')}
          />
          <Button
            label="驳回"
            variant="ghost"
            size="sm"
            onPress={() => onDecide(item, 'REJECT')}
          />
        </View>
      ) : null}
    </View>
  );

  return (
    <Card padding={space.md} style={styles.orderCard}>
      <Pressable onPress={onOpenOrder} accessibilityLabel="查看这一餐的完整订单">
        <View style={styles.orderHeader}>
          <View style={styles.orderHeaderText}>
            <Text style={styles.orderTitle}>{mealSlotLabel(order.mealDate, order.mealType)}</Text>
            <Text style={[typography.caption, styles.orderMeta]}>
              {requesters.join('、')} · 共 {order.items.length} 道
            </Text>
          </View>
          <View style={styles.headerTags}>
            {pendingCount > 0 ? (
              <TagBadge label={`${pendingCount} 待处理`} tone="cinnabar" solid />
            ) : null}
            <OrderStatusTag status={order.status} />
          </View>
        </View>
      </Pressable>

      {/* P20-2 拼单汇总：同一批数据，按人看还是按菜看由大厨决定 */}
      <View style={styles.viewToggle}>
        <Button
          label="按菜看"
          size="sm"
          variant={byPerson ? 'ghost' : 'secondary'}
          onPress={() => setByPerson(false)}
        />
        <Button
          label="按人看"
          size="sm"
          variant={byPerson ? 'secondary' : 'ghost'}
          onPress={() => setByPerson(true)}
        />
        <Text style={[typography.caption, styles.toggleHint]}>
          {byPerson ? '同一个人点的菜并在一起' : '按点单先后排列'}
        </Text>
      </View>

      <View style={styles.items}>
        {byPerson
          ? personGroups.map(([name, items]) => (
              <View key={name} style={styles.personGroup}>
                <Text style={styles.personName}>
                  {name} · {items.length} 道
                </Text>
                {items.map(renderItem)}
              </View>
            ))
          : order.items.map(renderItem)}
      </View>

      {order.note ? (
        <View style={styles.noteBox}>
          <Text style={[typography.caption, styles.noteText]}>捎给大厨的话：{order.note}</Text>
        </View>
      ) : null}

      {order.status === 'OPEN' ? (
        <Button
          label={pendingCount > 0 ? `还有 ${pendingCount} 道没处理` : '锁单并确认开火'}
          size="lg"
          fullWidth
          loading={busy}
          disabled={pendingCount > 0 || confirmedCount === 0}
          onPress={() => {
            void run(lockOrder(order.id));
          }}
        />
      ) : null}

      {order.status === 'LOCKED' ? (
        <Button
          label="开火（生成买菜清单）"
          size="lg"
          fullWidth
          loading={busy}
          onPress={() => {
            void run(approveOrder(order.id));
          }}
        />
      ) : null}

      {order.status === 'APPROVED' ? (
        <View style={styles.approvedBlock}>
          <View style={styles.approvedSummary}>
            <Text style={styles.approvedTitle}>买菜清单</Text>
            <Text style={[typography.caption, styles.approvedMeta]}>
              {shoppingList
                ? `${allShoppingItems.length} 项 · 已买 ${boughtCount}`
                : '清单还在生成，进去会重新拉一次'}
            </Text>
          </View>
          <View style={styles.approvedActions}>
            <Button
              label="去买菜清单"
              variant="secondary"
              size="md"
              onPress={onOpenShopping}
              style={styles.approvedButton}
            />
            <Button
              label="进厨房做菜 🔥"
              size="md"
              onPress={onOpenCook}
              style={styles.approvedButton}
            />
          </View>
          <Button
            label="这一餐收尾"
            variant="ghost"
            size="sm"
            onPress={() => {
              void run(completeOrder(order.id));
            }}
          />
        </View>
      ) : null}

      {order.status === 'COMPLETED' ? (
        <Text style={[typography.caption, styles.completedHint]}>
          这一餐已经收尾，复盘留在菜库里，下次做同一道菜会置顶提醒。
        </Text>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  quickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    flexWrap: 'wrap',
  },
  sectionLabel: {
    fontFamily: fonts.brand,
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '700',
    color: colors.inkMuted,
    letterSpacing: 2,
    marginTop: space.xs,
  },
  sectionLabelGap: {
    marginTop: space.md,
  },
  orderCard: {
    gap: space.sm,
  },
  orderHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  orderHeaderText: {
    flex: 1,
    gap: 1,
  },
  headerTags: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  orderTitle: {
    fontFamily: fonts.brand,
    fontSize: 18,
    lineHeight: 25,
    fontWeight: '700',
    color: colors.ink,
  },
  orderMeta: {
    color: colors.inkMuted,
  },
  viewToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.xs,
  },
  toggleHint: {
    color: colors.inkMuted,
    marginLeft: 'auto',
    flexShrink: 1,
  },
  items: {
    gap: space.sm,
  },
  personGroup: {
    gap: 6,
  },
  personName: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '700',
    color: colors.cinnabar,
    letterSpacing: 0.5,
  },
  itemBlock: {
    gap: 6,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  itemMain: {
    flex: 1,
    gap: 1,
  },
  itemName: {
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
  itemRequester: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkMuted,
    fontWeight: '400',
  },
  itemRemark: {
    color: colors.inkMuted,
  },
  rejectReason: {
    color: colors.cinnabar,
  },
  decisionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    marginLeft: 2,
  },
  noteBox: {
    backgroundColor: colors.bgSunken,
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
  },
  noteText: {
    color: colors.inkSoft,
  },
  approvedBlock: {
    gap: space.sm,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  approvedSummary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  approvedTitle: {
    fontFamily: fonts.brand,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    color: colors.ink,
  },
  approvedMeta: {
    color: colors.inkMuted,
  },
  approvedActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  approvedButton: {
    flex: 1,
  },
  completedHint: {
    color: colors.moss,
  },
  scrim: {
    flex: 1,
    backgroundColor: colors.scrim,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.bgCard,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: space.xl,
    gap: space.sm,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.line,
    marginBottom: space.xs,
  },
  sheetTitle: {
    fontFamily: fonts.brand,
  },
  sheetHint: {
    color: colors.inkMuted,
  },
  textArea: {
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.ink,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.md,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    minHeight: 56,
    textAlignVertical: 'top',
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  stepperLabel: {
    color: colors.inkSoft,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  stepButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepText: {
    fontFamily: fonts.num,
    fontSize: 16,
    color: colors.inkSoft,
  },
  stepValue: {
    fontFamily: fonts.num,
    fontSize: 16,
    color: colors.ink,
    minWidth: 20,
    textAlign: 'center',
  },
});
