/**
 * 订单详情（v2.0：降级为「通知 / 历史 / 深链直达」页）。
 *
 * v1.9 时这里是食客拼单的唯一完整视图，三餐卡片只显示一半。
 * v2.0 把完整拼单抽成 `<OrderFullCard>` 给三餐卡与这里共用，
 * 于是本页只剩三件**详情页专属**的事：
 *  ① 四步进度条（拼单中 → 审批锁单 → 已开火 → 已完成）；
 *  ② 大厨操作区（一键开火 / 取消这单 / 进买菜清单）；
 *  ③ 通知、历史记录、厨房看板「查看详情」的落点。
 *
 * 食客的日常动作（看菜、改口味、撤回、看驳回理由）现在在卡片里就能完成，
 * 不需要专门进这一页。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { AUTO_REVIEW_DAYS, MEAL_TYPE_LABELS, type OrderStatus } from '@eatzy/shared';

import {
  Button,
  Card,
  EmptyState,
  OrderFullCard,
  OrderStatusTag,
  StackScaffold,
} from '../../src/components';
import { isMealSlotEnded, mealSlotLabel } from '../../src/services/mock-data';
import { confirmAction } from '../../src/services/confirm';
import {
  selectChefMenu,
  selectCurrentChef,
  selectMyRole,
  selectOrderById,
  useAppStore,
} from '../../src/store/useAppStore';
import { colors, fonts, hairline, space, typography } from '../../src/theme/tokens';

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

export default function OrderDetailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ orderId?: string }>();
  const orderId = params.orderId ?? '';

  const order = useAppStore((state) => selectOrderById(state, orderId));
  const myRole = useAppStore(selectMyRole);
  const userId = useAppStore((state) => state.user?.id ?? null);
  const dishes = useAppStore(selectChefMenu);
  const chef = useAppStore(selectCurrentChef);
  const fastApproveOrder = useAppStore((state) => state.fastApproveOrder);
  const cancelOrder = useAppStore((state) => state.cancelOrder);
  const loadOrderDetail = useAppStore((state) => state.loadOrderDetail);
  const showToast = useAppStore((state) => state.showToast);

  /**
   * 开火 + 「要不要直接进买菜清单」这条链路全是异步的：
   * 用户在确认框上停留时这一页可能已退到后台 / 被卸载，卸载后再 setState 会报 warning。
   */
  const [fireBusy, setFireBusy] = useState(false);
  const firingRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    void loadOrderDetail(orderId);
  }, [orderId, loadOrderDetail]);

  const pendingItemCount = useMemo(
    () => (order?.items ?? []).filter((item) => item.status === 'PENDING').length,
    [order],
  );
  const pendingWishCount = useMemo(
    () => (order?.wishRequests ?? []).filter((wish) => wish.status === 'PENDING').length,
    [order],
  );

  if (!order) {
    return (
      <StackScaffold title="订单详情">
        <EmptyState
          illustration="empty-orders"
          title="没找到这一单"
          description="可能已经被撤空了，回「三餐」看看其他餐次。"
          actionLabel="回三餐"
          onAction={() => router.replace('/(tabs)/orders')}
        />
      </StackScaffold>
    );
  }

  const stepIndex = progressIndex(order.status);
  const wishCount = (order.wishRequests ?? []).length;
  const participantCount = new Set([
    ...order.items.map((item) => item.requesterId),
    ...(order.wishRequests ?? []).map((wish) => wish.requesterId),
  ]).size;
  const canFastApprove =
    order.items.some((item) => item.status !== 'REJECTED') ||
    (order.wishRequests ?? []).some((wish) => wish.status !== 'DECLINED');
  const isActive =
    order.status === 'OPEN' || order.status === 'LOCKED' || order.status === 'APPROVED';

  /** 需求 3 + T-041 P2-3/P2-4：同步闸防双发，开火后直问是否进买菜清单 */
  const handleFastApprove = async () => {
    if (firingRef.current || fireBusy) {
      return;
    }
    firingRef.current = true;
    setFireBusy(true);
    try {
      const result = await fastApproveOrder(order.id, true);
      if (!mountedRef.current) {
        return;
      }
      if (!result.ok) {
        showToast(result.message, 'warn');
        return;
      }
      const goShopping = await confirmAction({
        title: '去看看买菜清单？',
        message: '本餐买菜清单已生成，要现在直接进入核对食材吗？',
        confirmLabel: '进入买菜清单',
        cancelLabel: '留在这里',
      });
      if (!mountedRef.current || !goShopping) {
        return;
      }
      router.push({
        pathname: '/kitchen/shopping/[orderId]',
        params: { orderId: order.id },
      });
    } finally {
      firingRef.current = false;
      if (mountedRef.current) {
        setFireBusy(false);
      }
    }
  };

  const handleCancelOrder = () => {
    void cancelOrder(order.id).then((result) => {
      if (!result.ok) {
        showToast(result.message, 'warn');
        return;
      }
      showToast('这一单已经取消了', 'info');
    });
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
              loading={fireBusy}
              disabled={!canFastApprove || fireBusy}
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
        ) : order.status === 'APPROVED' ? (
          <Button
            label="🛒 看买菜清单"
            variant="secondary"
            size="lg"
            fullWidth
            onPress={() =>
              router.push({
                pathname: '/kitchen/shopping/[orderId]',
                params: { orderId: order.id },
              })
            }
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

      {/* 已完结餐次的评价说明（三档打分在卡片里逐道菜出现） */}
      {myRole !== 'CHEF' && order.status === 'COMPLETED' ? (
        <Card tone="wash" padding={space.sm} style={styles.metaCard}>
          <Text style={styles.metaTitle}>🌟 本餐餐品评价</Text>
          <Text style={[typography.caption, styles.metaHint]}>
            请为下面你点过的菜选择「优 / 良 / 中」打分；超过 {AUTO_REVIEW_DAYS} 天未评价将自动默认好评。
          </Text>
        </Card>
      ) : null}

      {/* 完整拼单：与三餐卡片同一份渲染（菜品 / 心愿回复 / 驳回理由 / 行内改口味与撤回） */}
      <OrderFullCard
        order={order}
        userId={userId}
        dishes={dishes}
        chefName={chef?.nickname ?? null}
        slotEnded={
          order.status === 'CANCELLED' ||
          isMealSlotEnded(order.mealDate, order.mealType, [order]).ended
        }
        onGoKitchen={(orderId) =>
          router.push({ pathname: '/kitchen/cook/[orderId]', params: { orderId } })
        }
      />

      {/* 大厨的取消入口：卡片内完结，不用再退回厨房看板找按钮 */}
      {myRole === 'CHEF' && isActive ? (
        <Card tone="wash" padding={space.md} style={styles.dangerCard}>
          <Text style={[typography.caption, styles.dangerHint]}>
            这餐不做了？取消后家人都不能再在这餐点菜，想吃得重新开一单。
          </Text>
          <Button
            label="取消这单"
            variant="danger"
            size="md"
            fullWidth
            onPress={handleCancelOrder}
          />
        </Card>
      ) : null}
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
  dangerCard: {
    gap: space.xs,
    borderWidth: hairline,
    borderColor: colors.cinnabar,
  },
  dangerHint: {
    color: colors.cinnabar,
  },
});