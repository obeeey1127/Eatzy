/**
 * P11-1 订单详情（食客跟踪一餐的完整拼单状态）。
 *
 * 三件事必须一眼看清：
 *  1) 这一餐走到哪一步了（拼单中 → 审批锁单 → 已开火 → 已完成）；
 *  2) 家里每个人点了什么、大厨怎么处理的（同意 / 微调明细 / 驳回理由）；
 *  3) 还没锁单时，我自己那几道 PENDING 的还能改、能撤。
 */
import { useEffect, useMemo, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  AUTO_REVIEW_DAYS,
  MEAL_TYPE_LABELS,
  type OrderItem,
  type OrderStatus,
} from '@eatzy/shared';

import {
  BottomSheet,
  Button,
  Card,
  DiningMetaBar,
  DishFeedbackBar,
  EmptyState,
  ItemStatusTag,
  OrderStatusTag,
  OrderWishes,
  StackScaffold,
  TagBadge,
} from '../../src/components';
import { mealSlotLabel } from '../../src/services/mock-data';
import { selectMyRole, selectOrderById, useAppStore } from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../../src/theme/tokens';

const PROGRESS_STEPS: { status: OrderStatus; label: string; hint: string }[] = [
  { status: 'OPEN', label: '拼单中', hint: '家人可以继续点' },
  { status: 'LOCKED', label: '审批锁单', hint: '大厨在处理' },
  { status: 'APPROVED', label: '已开火', hint: '正在做菜' },
  { status: 'COMPLETED', label: '已完成', hint: '这餐收尾了' },
];

function progressIndex(status: OrderStatus): number {
  const index = PROGRESS_STEPS.findIndex((step) => step.status === status);
  return index < 0 ? 0 : index;
}

interface EditDraft {
  itemId: string;
  dishName: string;
  quantity: number;
  remark: string;
}

export default function OrderDetailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ orderId?: string }>();
  const orderId = params.orderId ?? '';

  const order = useAppStore((state) => selectOrderById(state, orderId));
  const myRole = useAppStore(selectMyRole);
  const userId = useAppStore((state) => state.user?.id ?? null);
  const fastApproveOrder = useAppStore((state) => state.fastApproveOrder);
  const cancelOrder = useAppStore((state) => state.cancelOrder);
  const loadOrderDetail = useAppStore((state) => state.loadOrderDetail);
  const updateOrderItem = useAppStore((state) => state.updateOrderItem);
  const withdrawOrderItem = useAppStore((state) => state.withdrawOrderItem);
  const showToast = useAppStore((state) => state.showToast);

  const [draft, setDraft] = useState<EditDraft | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void loadOrderDetail(orderId);
  }, [orderId, loadOrderDetail]);

  const grouped = useMemo(() => {
    if (!order) {
      return [];
    }
    const buckets = new Map<string, { name: string; items: OrderItem[] }>();
    for (const item of order.items) {
      const bucket = buckets.get(item.requesterId) ?? {
        name: item.requesterName,
        items: [],
      };
      bucket.items.push(item);
      buckets.set(item.requesterId, bucket);
    }
    return Array.from(buckets.entries()).map(([requesterId, bucket]) => ({
      requesterId,
      ...bucket,
    }));
  }, [order]);

  const myPending = useMemo(
    () =>
      (order?.items ?? []).filter(
        (item) => item.requesterId === userId && item.status === 'PENDING',
      ),
    [order, userId],
  );

  if (!order) {
    return (
      <StackScaffold title="订单详情">
        <EmptyState
          illustration="empty-orders"
          title="没找到这一单"
          description="可能已经被撤空了，回「我的订单」看看其他餐次。"
          actionLabel="回我的订单"
          onAction={() => router.replace('/(tabs)/orders')}
        />
      </StackScaffold>
    );
  }

  const stepIndex = progressIndex(order.status);
  const canEdit = order.status === 'OPEN';
  const wishCount = (order.wishRequests ?? []).length;
  const pendingItemCount = order.items.filter((item) => item.status === 'PENDING').length;
  const pendingWishCount = (order.wishRequests ?? []).filter(
    (wish) => wish.status === 'PENDING',
  ).length;
  const canFastApprove =
    order.items.some((item) => item.status !== 'REJECTED') ||
    (order.wishRequests ?? []).some((wish) => wish.status !== 'DECLINED');
  const participantCount = new Set([
    ...order.items.map((item) => item.requesterId),
    ...(order.wishRequests ?? []).map((wish) => wish.requesterId),
  ]).size;

  const saveDraft = async () => {
    if (!draft) {
      return;
    }
    setBusy(true);
    const result = await updateOrderItem(order.id, draft.itemId, {
      // v1.4 一顿里每样菜只能选一次，只提交口味备注，不再提交份数
      remark: draft.remark.trim().length > 0 ? draft.remark.trim() : null,
    });
    setBusy(false);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    setDraft(null);
    showToast('改好了，大厨看到的是最新版本', 'success');
  };

  const confirmWithdraw = (item: OrderItem) => {
    const targetOrderId = order.id;
    Alert.alert(
      `撤回「${item.dishName}」？`,
      '撤回后这一道就从这餐里删掉了，想再吃要重新点一次。',
      [
        { text: '先不撤', style: 'cancel' },
        {
          text: '撤回',
          style: 'destructive',
          onPress: async () => {
            const result = await withdrawOrderItem(targetOrderId, item.id);
            if (!result.ok) {
              showToast(result.message, 'warn');
            }
          },
        },
      ],
    );
  };

  /** 大厨在订单详情页也能一键开火：和厨房看板走同一个 action，不另开一套逻辑 */
  const handleFastApprove = async () => {
    setBusy(true);
    const result = await fastApproveOrder(order.id, true);
    setBusy(false);
    if (!result.ok) {
      showToast(result.message, 'warn');
    }
  };

  /** 取消这单：不可逆，先问一遍再动手 */
  const handleCancelOrder = () => {
    Alert.alert('取消这一单？', '取消后家人都不能再在这餐点菜，想吃得重新开一单。', [
      { text: '先不取消', style: 'cancel' },
      {
        text: '取消这单',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          const result = await cancelOrder(order.id);
          setBusy(false);
          if (!result.ok) {
            showToast(result.message, 'warn');
            return;
          }
          showToast('这一单已经取消了', 'info');
        },
      },
    ]);
  };

  return (
    <StackScaffold
      title={mealSlotLabel(order.mealDate, order.mealType)}
      subtitle={
        order.items.length > 0
          ? `${MEAL_TYPE_LABELS[order.mealType]} · 共 ${order.items.length} 道${
              wishCount > 0 ? ` · ${wishCount} 心愿` : ''
            } · ${participantCount} 位家人拼单`
          : `${MEAL_TYPE_LABELS[order.mealType]} · ${wishCount} 道心愿菜 · ${participantCount} 位家人拼单`
      }
      headerRight={<OrderStatusTag status={order.status} />}
      footer={
        myRole === 'CHEF' && (order.status === 'OPEN' || order.status === 'LOCKED') ? (
          <View style={styles.footerStack}>
            <Button
              label={
                pendingItemCount > 0 || pendingWishCount > 0
                  ? '🔥 全部同意并开火'
                  : '🔥 直接开火'
              }
              size="lg"
              fullWidth
              loading={busy}
              disabled={!canFastApprove}
              onPress={() => {
                void handleFastApprove();
              }}
            />
            <Text style={[typography.caption, styles.footerHint]}>
              {pendingItemCount > 0 || pendingWishCount > 0
                ? `一键把 ${pendingItemCount} 道待审批菜全部点头${
                    pendingWishCount > 0 ? `、顺手答应 ${pendingWishCount} 道心愿菜` : ''
                  }，并生成买菜清单`
                : '菜品都已点头，直接开火出买菜清单'}
            </Text>
          </View>
        ) : canEdit ? (
          <Button
            label="再加两道"
            variant="secondary"
            size="lg"
            fullWidth
            onPress={() => router.replace('/(tabs)/orders')}
          />
        ) : undefined
      }
    >
      {/* 状态进度条：四步固定，当前步朱砂实心，已过的步骤苔绿 */}
      <Card padding={space.md} style={styles.progressCard}>
        <View style={styles.progressTrack}>
          {PROGRESS_STEPS.map((step, index) => {
            const done = index < stepIndex;
            const active = index === stepIndex;
            return (
              <View key={step.status} style={styles.progressStep}>
                <View style={styles.progressRow}>
                  <View
                    style={[
                      styles.progressDot,
                      done ? styles.progressDotDone : null,
                      active ? styles.progressDotActive : null,
                    ]}
                  />
                  {index < PROGRESS_STEPS.length - 1 ? (
                    <View style={[styles.progressBar, done ? styles.progressBarDone : null]} />
                  ) : null}
                </View>
                <Text
                  style={[
                    styles.progressLabel,
                    active ? styles.progressLabelActive : null,
                    done ? styles.progressLabelDone : null,
                  ]}
                >
                  {step.label}
                </Text>
                <Text style={styles.progressHint}>{step.hint}</Text>
              </View>
            );
          })}
        </View>
        {order.status === 'CANCELLED' ? (
          <Text style={[typography.caption, styles.cancelled]}>
            这一单已经取消了。想吃什么重新点一次就好。
          </Text>
        ) : null}
      </Card>

      {/* v1.2 用餐信息：人数 / 开饭时间 / 口味忌口，一进详情页就先看到 */}
      <Card padding={space.md} style={styles.metaCard}>
        <Text style={styles.metaTitle}>这一餐的安排</Text>
        <DiningMetaBar
          dinersCount={order.dinersCount}
          expectedServeTime={order.expectedServeTime}
          tasteTags={order.tasteTags}
        />
        {!order.dinersCount && !order.expectedServeTime && (order.tasteTags ?? []).length === 0 ? (
          <Text style={[typography.caption, styles.metaHint]}>
            还没填用餐人数和开饭时间，点餐时顺手填一下大厨更好安排。
          </Text>
        ) : null}
      </Card>

      {/* v1.5 需求 #7：已完结餐次直接提示食客三档打分，不再跳菜库写复盘 */}
      {myRole !== 'CHEF' && order.status === 'COMPLETED' ? (
        <Card tone="wash" padding={space.sm} style={styles.metaCard}>
          <Text style={styles.metaTitle}>🌟 本餐餐品评价</Text>
          <Text style={[typography.caption, styles.metaHint]}>
            请为下面你点过的菜选择「优 / 良 / 中」打分；超过 {AUTO_REVIEW_DAYS} 天未评价将自动默认好评。
          </Text>
        </Card>
      ) : null}

      {/* v1.2 家人心愿菜：谁许了什么、大厨怎么回的 */}
      <OrderWishes wishes={order.wishRequests ?? []} />

      {grouped.map((group) => {
        const isMe = group.requesterId === userId;
        return (
          <Card key={group.requesterId} padding={space.md} style={styles.groupCard}>
            <View style={styles.groupHeader}>
              <Text style={styles.groupName}>{group.name}</Text>
              {isMe ? <TagBadge label="我点的" tone="cinnabar" /> : null}
              <Text style={[typography.caption, styles.groupCount]}>
                {group.items.length} 道
              </Text>
            </View>

            {group.items.map((item) => (
              <View key={item.id} style={styles.itemBlock}>
                <View style={styles.itemRow}>
                  <View style={styles.itemMain}>
                    <Text style={styles.itemName}>
                      {item.dishName}
                      {item.quantity > 1 ? <Text style={styles.itemQty}> ×{item.quantity}</Text> : null}
                    </Text>
                    {item.remark ? (
                      <Text style={[typography.caption, styles.itemRemark]}>
                        备注：{item.remark}
                      </Text>
                    ) : null}
                    {item.status === 'REJECTED' ? (
                      <Text style={[typography.caption, styles.rejectReason]}>
                        大厨说：{item.rejectReason?.trim().length ? item.rejectReason : '没写理由'}
                      </Text>
                    ) : null}
                    {item.status === 'ADJUSTED' ? (
                      <Text style={[typography.caption, styles.adjusted]}>
                        大厨微调：
                        {(item.adjustment?.newQuantity ?? item.quantity) > 1
                          ? `份数改为 ×${item.adjustment?.newQuantity ?? item.quantity}`
                          : '口味备注更新了'}
                        {item.adjustment?.newRemark ? ` · ${item.adjustment.newRemark}` : ''}
                      </Text>
                    ) : null}
                  </View>
                  <ItemStatusTag status={item.status} />
                </View>

                {isMe && canEdit && item.status === 'PENDING' ? (
                  <View style={styles.itemActions}>
                    <Button
                      label="改口味备注"
                      variant="secondary"
                      size="sm"
                      onPress={() =>
                        setDraft({
                          itemId: item.id,
                          dishName: item.dishName,
                          quantity: item.quantity,
                          remark: item.remark ?? '',
                        })
                      }
                    />
                    <Button
                      label="撤回"
                      variant="ghost"
                      size="sm"
                      onPress={() => confirmWithdraw(item)}
                    />
                  </View>
                ) : null}

                {myRole !== 'CHEF' &&
                isMe &&
                order.status === 'COMPLETED' &&
                (item.status === 'CONFIRMED' || item.status === 'ADJUSTED') ? (
                  <DishFeedbackBar
                    orderId={order.id}
                    dishId={item.dishId}
                    dishName={item.dishName}
                  />
                ) : null}
              </View>
            ))}
          </Card>
        );
      })}

      {order.note ? (
        <Card tone="sunken" padding={space.md}>
          <Text style={[typography.caption, styles.noteText]}>捎给大厨的话：{order.note}</Text>
        </Card>
      ) : null}

      {myPending.length > 0 && canEdit ? (
        <Text style={[typography.caption, styles.hint]}>
          还有 {myPending.length} 道等你确认。大厨锁单后就不能再改了。
        </Text>
      ) : null}

      {/* 大厨的取消入口：卡片内完结，不用再退回厨房看板找按钮 */}
      {myRole === 'CHEF' &&
      (order.status === 'OPEN' || order.status === 'LOCKED' || order.status === 'APPROVED') ? (
        <Card tone="wash" padding={space.md} style={styles.dangerCard}>
          <Text style={[typography.caption, styles.dangerHint]}>
            这餐不做了？取消后家人都不能再在这餐点菜，想吃得重新开一单。
          </Text>
          <Button
            label="取消这单"
            variant="danger"
            size="md"
            fullWidth
            loading={busy}
            onPress={handleCancelOrder}
          />
        </Card>
      ) : null}

      <BottomSheet
        visible={draft !== null}
        onClose={() => setDraft(null)}
        title={draft ? `改「${draft.dishName}」` : '改这道菜'}
        subtitle="一顿里每样菜只能选一次，这里只能改口味备注"
        footer={
          <>
            <Button
              label="保存"
              size="lg"
              fullWidth
              loading={busy}
              onPress={() => {
                void saveDraft();
              }}
            />
            <Button label="不改了" variant="ghost" size="sm" onPress={() => setDraft(null)} />
          </>
        }
      >
        {draft ? (
          <>
            {/* v1.4：份数步进器已移除（一顿里每样菜只能选一次），食客只能改口味备注 */}
            <Text style={[typography.caption, styles.draftLabel]}>口味备注</Text>
            <TextInput
              value={draft.remark}
              onChangeText={(text) => setDraft({ ...draft, remark: text })}
              placeholder="少辣 / 不要香菜 / 多放汤"
              placeholderTextColor={colors.inkMuted}
              maxLength={200}
              style={styles.textArea}
              multiline
            />
          </>
        ) : null}
      </BottomSheet>
    </StackScaffold>
  );
}

const styles = StyleSheet.create({
  footerStack: {
    gap: space.xs,
  },
  footerHint: {
    textAlign: 'center',
    color: colors.inkMuted,
  },
  progressCard: {
    gap: space.xs,
  },
  metaCard: {
    gap: 6,
  },
  metaTitle: {
    fontFamily: fonts.brand,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '700',
    color: colors.ink,
  },
  metaHint: {
    color: colors.inkMuted,
  },
  progressTrack: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 2,
  },
  progressStep: {
    flex: 1,
    gap: 2,
  },
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 14,
  },
  progressDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 1.4,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
  },
  progressDotDone: {
    backgroundColor: colors.moss,
    borderColor: colors.moss,
  },
  progressDotActive: {
    backgroundColor: colors.cinnabar,
    borderColor: colors.cinnabar,
  },
  progressBar: {
    flex: 1,
    height: 2,
    backgroundColor: colors.line,
    marginHorizontal: 2,
  },
  progressBarDone: {
    backgroundColor: colors.moss,
  },
  progressLabel: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '600',
    color: colors.inkMuted,
  },
  progressLabelActive: {
    color: colors.cinnabar,
  },
  progressLabelDone: {
    color: colors.moss,
  },
  progressHint: {
    fontFamily: fonts.body,
    fontSize: 10,
    lineHeight: 14,
    color: colors.inkMuted,
  },
  cancelled: {
    color: colors.cinnabar,
  },
  groupCard: {
    gap: space.xs,
  },
  groupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    borderBottomWidth: hairline,
    borderBottomColor: colors.line,
    paddingBottom: space.xs,
  },
  groupName: {
    fontFamily: fonts.brand,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.ink,
  },
  groupCount: {
    color: colors.inkMuted,
    marginLeft: 'auto',
  },
  itemBlock: {
    gap: 4,
    paddingTop: space.xs,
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
  itemRemark: {
    color: colors.inkMuted,
  },
  rejectReason: {
    color: colors.cinnabar,
  },
  adjusted: {
    color: colors.inkSoft,
  },
  itemActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    marginTop: 2,
  },
  noteText: {
    color: colors.inkSoft,
  },
  hint: {
    color: colors.inkMuted,
    textAlign: 'center',
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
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
  dangerCard: {
    gap: space.xs,
  },
  dangerHint: {
    color: colors.cinnabar,
  },
});
