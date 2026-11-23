/**
 * P20 厨房今日看板（大厨视角第二门面）——Wave 2 骨架版。
 * 已接通：拼单汇总、逐菜同意/微调/驳回（驳回必填理由）、锁单、开火、
 * 买菜清单勾选（双单位并排 + 「家里已有」折叠）、完成收尾。
 * 烹饪视图 P22 / 复盘弹层 P22-1 留到 Wave 3。
 */
import { useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  INGREDIENT_CATEGORY_LABELS,
  type IngredientCategory,
  type MealOrder,
  type OrderItem,
  type ShoppingListResponse,
} from '@eatzy/shared';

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
  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const ordersByFamily = useAppStore((state) => state.ordersByFamily);
  const shoppingListByOrder = useAppStore((state) => state.shoppingListByOrder);
  const activeViewMode = useAppStore((state) => state.activeViewMode);
  const toggleViewMode = useAppStore((state) => state.toggleViewMode);
  const decideItem = useAppStore((state) => state.decideItem);
  const showToast = useAppStore((state) => state.showToast);

  const [draft, setDraft] = useState<DecisionDraft | null>(null);
  const [pantryOpen, setPantryOpen] = useState<Record<string, boolean>>({});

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

  function submitDraft() {
    if (!draft) {
      return;
    }
    const result =
      draft.mode === 'REJECT'
        ? decideItem(draft.orderId, draft.itemId, { action: 'REJECT', reason: draft.reason })
        : decideItem(draft.orderId, draft.itemId, {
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
  }

  /** 每个订单卡片只传「跟卡片自身相关的」状态，其余动作由卡片直接调 store */
  const renderOrder = (order: MealOrder) => (
    <KitchenOrderCard
      key={order.id}
      order={order}
      shoppingList={shoppingListByOrder[order.id] ?? null}
      pantryOpen={pantryOpen[order.id] ?? false}
      onTogglePantry={() =>
        setPantryOpen((current) => ({ ...current, [order.id]: !current[order.id] }))
      }
      onDecide={openDraft}
    />
  );

  return (
    <TabScaffold
      title="厨房看板"
      subtitle={`今天 · ${today} · ${todayOrders.length} 个餐次有动静`}
    >
      {sortedOrders.length === 0 ? (
        <EmptyState
          illustration="empty-orders"
          title="今天还没有人点单"
          description="把菜单放进菜库，家人就能像点外卖一样点了。"
          actionLabel="去菜库添菜"
          onAction={() => showToast('菜库编辑在 Wave 3 上线', 'info')}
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

            <Button label="确认" size="lg" fullWidth onPress={submitDraft} />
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
  pantryOpen: boolean;
  onTogglePantry: () => void;
  onDecide: DecideHandler;
}

function KitchenOrderCard({
  order,
  shoppingList,
  pantryOpen,
  onTogglePantry,
  onDecide,
}: KitchenOrderCardProps) {
  const decideItem = useAppStore((state) => state.decideItem);
  const lockOrder = useAppStore((state) => state.lockOrder);
  const approveOrder = useAppStore((state) => state.approveOrder);
  const completeOrder = useAppStore((state) => state.completeOrder);
  const toggleShoppingItem = useAppStore((state) => state.toggleShoppingItem);
  const markAllShoppingBought = useAppStore((state) => state.markAllShoppingBought);
  const showToast = useAppStore((state) => state.showToast);

  const pendingCount = order.items.filter((item) => item.status === 'PENDING').length;
  const confirmedCount = order.items.filter(
    (item) => item.status === 'CONFIRMED' || item.status === 'ADJUSTED',
  ).length;
  const requesters = Array.from(new Set(order.items.map((item) => item.requesterName)));

  function run(action: { ok: boolean; message: string }) {
    if (!action.ok) {
      showToast(action.message, 'warn');
    }
  }

  return (
    <Card padding={space.md} style={styles.orderCard}>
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

      <View style={styles.items}>
        {order.items.map((item) => (
          <View key={item.id} style={styles.itemBlock}>
            <View style={styles.itemRow}>
              <View style={styles.itemMain}>
                <Text style={styles.itemName}>
                  {item.dishName}
                  <Text style={styles.itemQty}> ×{item.quantity}</Text>
                  <Text style={styles.itemRequester}> · {item.requesterName}</Text>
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
                  onPress={() => run(decideItem(order.id, item.id, { action: 'CONFIRM' }))}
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
        ))}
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
          disabled={pendingCount > 0 || confirmedCount === 0}
          onPress={() => run(lockOrder(order.id))}
        />
      ) : null}

      {order.status === 'LOCKED' ? (
        <Button
          label="开火（生成买菜清单）"
          size="lg"
          fullWidth
          onPress={() => run(approveOrder(order.id))}
        />
      ) : null}

      {order.status === 'APPROVED' && shoppingList ? (
        <View style={styles.shoppingBlock}>
          <View style={styles.shoppingHeader}>
            <Text style={styles.shoppingTitle}>买菜清单</Text>
            <Pressable onPress={() => markAllShoppingBought(order.id)} hitSlop={8}>
              <Text style={styles.shoppingAll}>全部已买</Text>
            </Pressable>
          </View>

          {shoppingList.groups.map((group) => (
            <View key={group.category} style={styles.shoppingGroup}>
              <Text style={[typography.caption, styles.shoppingGroupLabel]}>
                {INGREDIENT_CATEGORY_LABELS[group.category as IngredientCategory]}（
                {group.items.length}）
              </Text>
              {group.items.map((item) => (
                <Pressable
                  key={item.id}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: item.isBought }}
                  onPress={() => toggleShoppingItem(order.id, item.id)}
                  style={styles.shoppingRow}
                >
                  <View style={[styles.checkbox, item.isBought ? styles.checkboxDone : null]}>
                    {item.isBought ? <Text style={styles.checkMark}>✓</Text> : null}
                  </View>
                  <Text
                    style={[styles.shoppingName, item.isBought ? styles.shoppingNameDone : null]}
                  >
                    {item.displayName ?? item.nameNormalized}
                  </Text>
                  <Text
                    style={[styles.shoppingAmount, item.isBought ? styles.shoppingNameDone : null]}
                  >
                    {item.displayText}
                  </Text>
                </Pressable>
              ))}
            </View>
          ))}

          {shoppingList.pantryItems.length > 0 ? (
            <View style={styles.pantryBlock}>
              <Pressable onPress={onTogglePantry} hitSlop={8} style={styles.pantryHeader}>
                <Text style={[typography.caption, styles.pantryTitle]}>
                  家里已有（{shoppingList.pantryItems.length}）{pantryOpen ? ' ▴' : ' ▾'}
                </Text>
              </Pressable>
              {pantryOpen
                ? shoppingList.pantryItems.map((item) => (
                    <Pressable
                      key={item.id}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: item.isBought }}
                      onPress={() => toggleShoppingItem(order.id, item.id)}
                      style={styles.shoppingRow}
                    >
                      <View style={[styles.checkbox, item.isBought ? styles.checkboxDone : null]}>
                        {item.isBought ? <Text style={styles.checkMark}>✓</Text> : null}
                      </View>
                      <Text style={styles.shoppingName}>
                        {item.displayName ?? item.nameNormalized}
                      </Text>
                      <Text style={styles.shoppingAmount}>{item.displayText}</Text>
                    </Pressable>
                  ))
                : null}
            </View>
          ) : null}

          <Button
            label="这一餐收尾"
            variant="secondary"
            size="md"
            fullWidth
            onPress={() => run(completeOrder(order.id))}
          />
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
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
  items: {
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
    gap: space.sm,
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
  shoppingBlock: {
    gap: space.sm,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  shoppingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  shoppingTitle: {
    fontFamily: fonts.brand,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    color: colors.ink,
  },
  shoppingAll: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.moss,
    fontWeight: '600',
  },
  shoppingGroup: {
    gap: 2,
  },
  shoppingGroupLabel: {
    color: colors.inkMuted,
    letterSpacing: 0.5,
  },
  shoppingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    minHeight: 34,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: radius.sm - 3,
    borderWidth: 1.4,
    borderColor: colors.inkMuted,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgCard,
  },
  checkboxDone: {
    backgroundColor: colors.moss,
    borderColor: colors.moss,
  },
  checkMark: {
    fontSize: 12,
    lineHeight: 15,
    color: colors.bgCard,
    fontWeight: '700',
  },
  shoppingName: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.ink,
  },
  shoppingNameDone: {
    textDecorationLine: 'line-through',
    color: colors.inkMuted,
  },
  shoppingAmount: {
    fontFamily: fonts.num,
    fontSize: 13,
    color: colors.inkSoft,
  },
  pantryBlock: {
    gap: 2,
  },
  pantryHeader: {
    paddingVertical: 4,
  },
  pantryTitle: {
    color: colors.inkMuted,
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