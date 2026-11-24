/**
 * P20 厨房今日看板（大厨视角唯一门面）。
 *
 * v1.1 单厨师制新增两件事：
 *  - 「＋ 大厨加菜」：从自己的菜库里选菜，直接走 O2 追加进当前 OPEN 餐次
 *    （大厨也是家人，`createdBy === activeChef` 天然通过归属校验）；
 *  - 「取消这单」：O15，方便大厨在交接大厨前清空未完结订单。
 */
import { Redirect, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  DISH_CATEGORY_LABELS,
  type DishSummary,
  type MealOrder,
  type OrderItem,
  type OrderWish,
  type ShoppingListResponse,
} from '@eatzy/shared';

import {
  BottomSheet,
  Button,
  Card,
  DiningMetaBar,
  EmptyState,
  ItemStatusTag,
  OrderStatusTag,
  OrderWishes,
  TabScaffold,
  TagBadge,
} from '../../src/components';
import { mealSlotLabel, todayCalendarDate } from '../../src/services/mock-data';
import { selectMyDishes, selectMyRole, useAppStore } from '../../src/store/useAppStore';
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
  const myRole = useAppStore(selectMyRole);
  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const ordersByFamily = useAppStore((state) => state.ordersByFamily);
  const shoppingListByOrder = useAppStore((state) => state.shoppingListByOrder);
  const myDishes = useAppStore(selectMyDishes);
  const cartMealDate = useAppStore((state) => state.cartMealDate);
  const cartMealType = useAppStore((state) => state.cartMealType);
  const addToCart = useAppStore((state) => state.addToCart);
  const clearCart = useAppStore((state) => state.clearCart);
  const submitOrder = useAppStore((state) => state.submitOrder);
  const decideItem = useAppStore((state) => state.decideItem);
  const showToast = useAppStore((state) => state.showToast);

  const [draft, setDraft] = useState<DecisionDraft | null>(null);
  const [addDishOpen, setAddDishOpen] = useState(false);
  const [addBusy, setAddBusy] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<MealOrder | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelBusy, setCancelBusy] = useState(false);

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

  /** 「大厨加菜」只能往当前餐次的 OPEN 单里加：LOCKED/APPROVED 要先解锁（§5 风险 13） */
  const openOrderForSlot = useMemo(() => {
    return (
      sortedOrders.find(
        (order) =>
          order.mealDate === cartMealDate &&
          order.mealType === cartMealType &&
          order.status === 'OPEN',
      ) ?? null
    );
  }, [cartMealDate, cartMealType, sortedOrders]);

  const lockedOrderForSlot = useMemo(() => {
    return (
      sortedOrders.find(
        (order) =>
          order.mealDate === cartMealDate &&
          order.mealType === cartMealType &&
          (order.status === 'LOCKED' || order.status === 'APPROVED'),
      ) ?? null
    );
  }, [cartMealDate, cartMealType, sortedOrders]);

  // 深链守卫：食客直接打开 /(tabs)/kitchen 时回点餐页
  if (myRole === 'DINER') {
    return <Redirect href="/(tabs)/diner" />;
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

  /** 大厨加菜：选好菜 → 走 O2（requesterId = 大厨本人）追加进当前 OPEN 单 */
  const handleAddDish = async (dish: DishSummary, quantity: number) => {
    if (!openOrderForSlot) {
      showToast('这餐还没有拼单中（OPEN）的订单，先让家人点一道菜，或换个餐次', 'warn');
      return;
    }
    if (addBusy) {
      return;
    }
    setAddBusy(true);
    clearCart();
    addToCart(dish, quantity);
    const result = await submitOrder();
    setAddBusy(false);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    setAddDishOpen(false);
    showToast(`「${dish.name}」已经加进${mealSlotLabel(openOrderForSlot.mealDate, openOrderForSlot.mealType)}了`, 'success');
  };

  const confirmCancelOrder = (order: MealOrder) => {
    // 二次确认 + 可选取消原因：先收原因再弹确认，避免「点了取消就不可逆」
    setCancelTarget(order);
    setCancelReason('');
  };

  const submitCancel = async () => {
    if (!cancelTarget || cancelBusy) {
      return;
    }
    setCancelBusy(true);
    const result = await useAppStore
      .getState()
      .cancelOrder(cancelTarget.id, cancelReason.trim() || undefined);
    setCancelBusy(false);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    setCancelTarget(null);
    setCancelReason('');
  };

  return (
    <TabScaffold
      title="厨房看板"
      subtitle={`今天 · ${today} · ${todayOrders.length} 个餐次有动静`}
      headerRight={
        <Button
          label="＋ 大厨加菜"
          variant="ghost"
          size="sm"
          onPress={() => {
            if (lockedOrderForSlot) {
              showToast('这餐已经锁单或开火了，先解锁订单再加菜', 'warn');
              return;
            }
            setAddDishOpen(true);
          }}
        />
      }
    >
      {/* 大厨常用三件事的直达入口 */}
      <View style={styles.quickRow}>
        <Button
          label="我的菜库"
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

      {/* 交接入口：有未完结订单时置灰并说明原因（§5 风险 2 / D-2） */}
      <Card tone="wash" padding={space.sm}>
        <Text style={[typography.caption, styles.handoverHint]}>
          {todayOrders.some(
            (order) => order.status === 'OPEN' || order.status === 'LOCKED' || order.status === 'APPROVED',
          )
            ? '还有没做完的订单，先把这几单做完或取消，才能交接大厨。'
            : '想换个人掌勺？去家庭成员页发起厨师交接，需双方同意。'}
        </Text>
        <Button
          label="厨师交接 →"
          variant="ghost"
          size="sm"
          onPress={() => router.push('/family/members')}
        />
      </Card>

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
              {todayOrders.map((order) => (
                <View key={order.id} style={styles.orderWrap}>
                  {renderOrder(order)}
                  {order.status === 'OPEN' || order.status === 'LOCKED' || order.status === 'APPROVED' ? (
                    <Button
                      label="取消这单"
                      variant="ghost"
                      size="sm"
                      onPress={() => confirmCancelOrder(order)}
                    />
                  ) : null}
                </View>
              ))}
            </>
          ) : null}
          {otherOrders.length > 0 ? (
            <>
              <Text style={[styles.sectionLabel, styles.sectionLabelGap]}>其他餐次</Text>
              {otherOrders.map((order) => (
                <View key={order.id} style={styles.orderWrap}>
                  {renderOrder(order)}
                  {order.status === 'OPEN' || order.status === 'LOCKED' || order.status === 'APPROVED' ? (
                    <Button
                      label="取消这单"
                      variant="ghost"
                      size="sm"
                      onPress={() => confirmCancelOrder(order)}
                    />
                  ) : null}
                </View>
              ))}
            </>
          ) : null}
        </>
      )}

      {/* 大厨加菜：只列自己的菜（大厨加菜必须通过归属校验），带份数步进 */}
      <BottomSheet
        visible={addDishOpen}
        onClose={() => setAddDishOpen(false)}
        title="大厨加菜"
        subtitle={
          openOrderForSlot
            ? `加进${mealSlotLabel(openOrderForSlot.mealDate, openOrderForSlot.mealType)}这一单`
            : '这餐还没有拼单中的订单'
        }
        footer={
          <Button label="收起" variant="ghost" size="md" fullWidth onPress={() => setAddDishOpen(false)} />
        }
      >
        {myDishes.length === 0 ? (
          <EmptyState
            illustration="empty-menu"
            title="你的菜库还是空的"
            description="先录两道拿手菜，之后才能直接往订单里加。"
            actionLabel="去录菜"
            onAction={() => {
              setAddDishOpen(false);
              router.push('/dish/edit');
            }}
            illustrationWidth={140}
          />
        ) : (
          myDishes.map((dish) => (
            <AddDishRow
              key={dish.id}
              dish={dish}
              disabled={!openOrderForSlot || addBusy}
              onAdd={(quantity) => {
                void handleAddDish(dish, quantity);
              }}
            />
          ))
        )}
      </BottomSheet>

      {/* 取消未完结订单（O15）：二次确认 + 可选原因，方便交接前清场 */}
      <BottomSheet
        visible={cancelTarget !== null}
        onClose={() => setCancelTarget(null)}
        title="取消这一单？"
        subtitle={
          cancelTarget
            ? `${mealSlotLabel(cancelTarget.mealDate, cancelTarget.mealType)} · ${
                cancelTarget.items.length > 0
                  ? `${cancelTarget.items.length} 道菜`
                  : `${(cancelTarget.wishRequests ?? []).length} 道心愿菜`
              }`
            : undefined
        }
        footer={
          <>
            <Button
              label="确认取消这单"
              variant="danger"
              size="lg"
              fullWidth
              loading={cancelBusy}
              onPress={() => {
                void submitCancel();
              }}
            />
            <Button label="先不取消" variant="ghost" size="md" fullWidth onPress={() => setCancelTarget(null)} />
          </>
        }
      >
        <Text style={[typography.caption, styles.sheetHint]}>
          取消后这一单会标为「已取消」，同一餐次可以重新点。交接大厨前建议先把未完结的单清掉。
        </Text>
        <TextInput
          value={cancelReason}
          onChangeText={setCancelReason}
          placeholder="取消原因（可留空，会告诉家人）"
          placeholderTextColor={colors.inkMuted}
          maxLength={200}
          style={styles.textArea}
          multiline
        />
      </BottomSheet>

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
  const router = useRouter();
  const decideItem = useAppStore((state) => state.decideItem);
  const lockOrder = useAppStore((state) => state.lockOrder);
  const fastApproveOrder = useAppStore((state) => state.fastApproveOrder);
  const completeOrder = useAppStore((state) => state.completeOrder);
  const showToast = useAppStore((state) => state.showToast);

  const [byPerson, setByPerson] = useState(false);
  const [busy, setBusy] = useState(false);
  // 心愿菜回复：记下了直接提交，「下次吧」先收一句理由（可留空）
  const [wishBusyId, setWishBusyId] = useState<string | null>(null);
  const [declineWish, setDeclineWish] = useState<OrderWish | null>(null);
  const [declineNote, setDeclineNote] = useState('');

  const replyWish = async (
    wish: OrderWish,
    status: 'ACCEPTED' | 'DECLINED',
    note?: string,
  ) => {
    if (wishBusyId) {
      return;
    }
    setWishBusyId(wish.id);
    const result = await useAppStore
      .getState()
      .replyOrderWish(order.id, wish.id, status, note);
    setWishBusyId(null);
    if (!result.ok) {
      showToast(result.message, 'warn');
    }
  };

  const pendingCount = order.items.filter((item) => item.status === 'PENDING').length;
  const confirmedCount = order.items.filter(
    (item) => item.status === 'CONFIRMED' || item.status === 'ADJUSTED',
  ).length;
  const wishCount = (order.wishRequests ?? []).length;
  const pendingWishCount = (order.wishRequests ?? []).filter(
    (wish) => wish.status === 'PENDING',
  ).length;
  const acceptedWishCount = (order.wishRequests ?? []).filter(
    (wish) => wish.status === 'ACCEPTED',
  ).length;
  const canFastApprove =
    order.items.some((item) => item.status !== 'REJECTED') ||
    (order.wishRequests ?? []).some((wish) => wish.status !== 'DECLINED');
  const requesters = Array.from(
    new Set([
      ...order.items.map((item) => item.requesterName),
      ...(order.wishRequests ?? []).map((wish) => wish.requesterName),
    ]),
  );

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
    <>
    <Card padding={space.md} style={styles.orderCard}>
      <Pressable onPress={onOpenOrder} accessibilityLabel="查看这一餐的完整订单">
        <View style={styles.orderHeader}>
          <View style={styles.orderHeaderText}>
            <Text style={styles.orderTitle}>{mealSlotLabel(order.mealDate, order.mealType)}</Text>
            <Text style={[typography.caption, styles.orderMeta]}>
              {requesters.join('、')} ·{' '}
              {order.items.length > 0
                ? `共 ${order.items.length} 道${wishCount > 0 ? ` · ${wishCount} 心愿` : ''}`
                : `${wishCount} 道心愿菜`}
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

      {/* v1.2 用餐信息：人数 / 开饭时间 / 口味忌口，一眼知道今天做几人份、几点上桌 */}
      <DiningMetaBar
        dinersCount={order.dinersCount}
        expectedServeTime={order.expectedServeTime}
        tasteTags={order.tasteTags}
      />

      {/* v1.2 家人心愿菜：待回复的两颗按钮，还能顺手收进自己的菜库 */}
      <OrderWishes
        wishes={order.wishRequests ?? []}
        busyWishId={wishBusyId}
        onReply={(wish, status) => {
          if (status === 'ACCEPTED') {
            void replyWish(wish, 'ACCEPTED');
            return;
          }
          setDeclineNote('');
          setDeclineWish(wish);
        }}
        onAddToDishBook={(wish) =>
          router.push({
            pathname: '/dish/edit',
            params: { prefillName: wish.dishName },
          })
        }
      />

      {/* P20-2 拼单汇总：同一批数据，按人看还是按菜看由大厨决定 */}
      {order.items.length > 0 ? (
        <>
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
        </>
      ) : null}

      {order.note ? (
        <View style={styles.noteBox}>
          <Text style={[typography.caption, styles.noteText]}>捎给大厨的话：{order.note}</Text>
        </View>
      ) : null}

      {order.status === 'OPEN' ? (
        <View style={styles.openActions}>
          <Button
            label={
              pendingCount > 0 || pendingWishCount > 0
                ? '🔥 全部同意并开火（生成买菜清单）'
                : '🔥 直接开火（生成买菜清单）'
            }
            size="lg"
            fullWidth
            loading={busy}
            disabled={!canFastApprove}
            onPress={() => {
              void run(fastApproveOrder(order.id, true));
            }}
          />
          {pendingCount === 0 && (confirmedCount > 0 || acceptedWishCount > 0) ? (
            <Button
              label="先仅锁单（暂不生成清单）"
              variant="ghost"
              size="sm"
              disabled={busy}
              onPress={() => {
                void run(lockOrder(order.id));
              }}
            />
          ) : null}
        </View>
      ) : null}

      {order.status === 'LOCKED' ? (
        <View style={styles.openActions}>
          {/* 锁单后开火同样走 O17：锁单时可能还帖着几条没回的心愿菜，一键开火顺手接上，
              免得大厨在「开火」和「回心愿菜」之间来回切页面。 */}
          <Button
            label={
              pendingWishCount > 0
                ? `🔥 开火并答应 ${pendingWishCount} 道心愿菜`
                : '🔥 直接开火（生成买菜清单）'
            }
            size="lg"
            fullWidth
            loading={busy}
            disabled={!canFastApprove}
            onPress={() => {
              void run(fastApproveOrder(order.id, true));
            }}
          />
        </View>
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

    {/* 心愿菜「下次吧」：一句理由比沉默体面，但允许留空（大厨可能正忙） */}
    <BottomSheet
      visible={declineWish !== null}
      onClose={() => setDeclineWish(null)}
      title={declineWish ? `「${declineWish.dishName}」下次再做` : '下次再做'}
      subtitle={declineWish ? `${declineWish.requesterName} 会收到你的回复` : undefined}
      footer={
        <>
          <Button
            label="告诉 TA 下次吧"
            variant="danger"
            size="lg"
            fullWidth
            loading={wishBusyId !== null}
            onPress={() => {
              const target = declineWish;
              if (!target) {
                return;
              }
              setDeclineWish(null);
              void replyWish(target, 'DECLINED', declineNote);
            }}
          />
          <Button label="先不回复" variant="ghost" size="md" fullWidth onPress={() => setDeclineWish(null)} />
        </>
      }
    >
      <Text style={[typography.caption, styles.sheetHint]}>
        补一句原因更好懂，比如「今天没买到排骨」「明天给你做」。
      </Text>
      <TextInput
        value={declineNote}
        onChangeText={setDeclineNote}
        placeholder="回复一句（可留空）"
        placeholderTextColor={colors.inkMuted}
        maxLength={120}
        style={styles.textArea}
        multiline
      />
    </BottomSheet>
    </>
  );
}

interface AddDishRowProps {
  dish: DishSummary;
  disabled: boolean;
  onAdd: (quantity: number) => void;
}

/** 加菜行：份数先在本地步进，点「加进订单」时才真正走 O2 */
function AddDishRow({ dish, disabled, onAdd }: AddDishRowProps) {
  const [quantity, setQuantity] = useState(1);
  return (
    <View style={styles.addRow}>
      <View style={styles.addRowText}>
        <Text style={styles.addRowName} numberOfLines={1}>
          {dish.name}
        </Text>
        <Text style={[typography.caption, styles.addRowMeta]}>
          {DISH_CATEGORY_LABELS[dish.category]} ·
          {dish.prepTimeMinutes ? ` ${dish.prepTimeMinutes} 分钟` : ' 用时不定'}
        </Text>
      </View>
      <View style={styles.stepper}>
        <Pressable
          accessibilityLabel={`减少 ${dish.name} 份数`}
          onPress={() => setQuantity((prev) => Math.max(1, prev - 1))}
          hitSlop={6}
          style={styles.stepButton}
        >
          <Text style={styles.stepText}>−</Text>
        </Pressable>
        <Text style={styles.stepValue}>{quantity}</Text>
        <Pressable
          accessibilityLabel={`增加 ${dish.name} 份数`}
          onPress={() => setQuantity((prev) => Math.min(20, prev + 1))}
          hitSlop={6}
          style={styles.stepButton}
        >
          <Text style={styles.stepText}>＋</Text>
        </Pressable>
      </View>
      <Button
        label="加进订单"
        size="sm"
        disabled={disabled}
        onPress={() => onAdd(quantity)}
      />
    </View>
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
  orderWrap: {
    gap: space.xxs,
  },
  handoverHint: {
    color: colors.inkSoft,
  },
  addRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.xs,
  },
  addRowText: {
    flex: 1,
    gap: 1,
  },
  addRowName: {
    fontFamily: fonts.body,
    fontSize: 15,
    fontWeight: '600',
    color: colors.ink,
  },
  addRowMeta: {
    color: colors.inkMuted,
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
  openActions: {
    gap: space.xxs,
  },
  fastApproveHint: {
    textAlign: 'center',
    color: colors.inkMuted,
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
