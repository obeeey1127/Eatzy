/**
 * P11 我的订单（食客视角）：本人历史点单的跟踪页。
 * 状态机与驳回理由都按 @eatzy/shared 的 ItemStatus / OrderStatus 直接渲染，
 * 不做二次翻译，避免「已驳回」和「被拒绝」两种说法并存。
 */
import { Redirect, useRouter } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { MEAL_TYPE_LABELS } from '@eatzy/shared';

import {
  Button,
  Card,
  DiningMetaBar,
  DishFeedbackBar,
  EmptyState,
  ItemStatusTag,
  OrderStatusTag,
  OrderWishes,
  TabScaffold,
} from '../../src/components';
import { mealSlotLabel } from '../../src/services/mock-data';
import { selectMyRole, useAppStore } from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../../src/theme/tokens';

export default function OrdersScreen() {
  const router = useRouter();
  const myRole = useAppStore(selectMyRole);
  const ordersByFamily = useAppStore((state) => state.ordersByFamily);
  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const userId = useAppStore((state) => state.user?.id ?? null);

  const myOrders = useMemo(() => {
    if (!activeFamilyId || !userId) {
      return [];
    }
    const list = ordersByFamily[activeFamilyId] ?? [];
    return list
      .filter(
        (order) =>
          order.items.some((item) => item.requesterId === userId) ||
          (order.wishRequests ?? []).some((wish) => wish.requesterId === userId),
      )
      .sort((a, b) => (a.mealDate === b.mealDate ? (a.updatedAt < b.updatedAt ? 1 : -1) : a.mealDate < b.mealDate ? 1 : -1));
  }, [activeFamilyId, ordersByFamily, userId]);

  // 深链守卫：厨师没有「我的订单」这个视角，直接回厨房
  if (myRole === 'CHEF') {
    return <Redirect href="/(tabs)/kitchen" />;
  }

  return (
    <TabScaffold
      title="我的订单"
      subtitle={myOrders.length > 0 ? `${myOrders.length} 个餐次点过菜` : '还没点过菜'}
    >
      {myOrders.length === 0 ? (
        <EmptyState
          illustration="empty-orders"
          title="还没有点过菜"
          description="挑几道想吃的，提交后大厨会在「厨房」里看到。"
          actionLabel="去点餐"
          onAction={() => router.replace('/(tabs)/diner')}
        />
      ) : (
        myOrders.map((order) => {
          const myItems = order.items.filter((item) => item.requesterId === userId);
          const myWishes = (order.wishRequests ?? []).filter(
            (wish) => wish.requesterId === userId,
          );
          const pendingCount = myItems.filter((item) => item.status === 'PENDING').length;
          return (
            <Card
              key={order.id}
              padding={space.md}
              style={styles.orderCard}
              onPress={() => router.push({ pathname: '/order/[orderId]', params: { orderId: order.id } })}
              accessibilityLabel={`查看${mealSlotLabel(order.mealDate, order.mealType)}的订单详情`}
            >
              <View style={styles.orderHeader}>
                <View style={styles.orderHeaderText}>
                  <Text style={styles.orderTitle}>
                    {mealSlotLabel(order.mealDate, order.mealType)}
                  </Text>
                  <Text style={[typography.caption, styles.orderMeta]}>
                    {MEAL_TYPE_LABELS[order.mealType]} ·{' '}
                    {myItems.length > 0
                      ? `我点了 ${myItems.length} 道`
                      : `我许了 ${myWishes.length} 道心愿菜`}
                    {pendingCount > 0 ? ` · ${pendingCount} 道等大厨点头` : ''}
                  </Text>
                </View>
                <OrderStatusTag status={order.status} />
              </View>

              {/* v1.2：用餐人数 / 开饭时间 / 口味忌口 + 家人心愿菜，列表里也能一眼看到 */}
              <DiningMetaBar
                dinersCount={order.dinersCount}
                expectedServeTime={order.expectedServeTime}
                tasteTags={order.tasteTags}
                compact
              />
              <OrderWishes wishes={myWishes} />

              {myItems.length > 0 ? (
                <View style={styles.items}>
                  {myItems.map((item) => (
                    <View key={item.id} style={styles.itemWrap}>
                      <View style={styles.itemRow}>
                        <View style={styles.itemMain}>
                          <Text style={styles.itemName}>
                            {item.dishName}
                            {item.quantity > 1 ? (
                              <Text style={styles.itemQty}> ×{item.quantity}</Text>
                            ) : null}
                          </Text>
                          {item.remark ? (
                            <Text style={[typography.caption, styles.itemRemark]}>
                              备注：{item.remark}
                            </Text>
                          ) : null}
                          {item.status === 'REJECTED' && item.rejectReason ? (
                            <Text style={[typography.caption, styles.rejectReason]}>
                              大厨说：{item.rejectReason}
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
                      {(order.status === 'APPROVED' || order.status === 'COMPLETED') &&
                      (item.status === 'CONFIRMED' || item.status === 'ADJUSTED') ? (
                        <DishFeedbackBar
                          orderId={order.id}
                          dishId={item.dishId}
                          dishName={item.dishName}
                        />
                      ) : null}
                    </View>
                  ))}
                </View>
              ) : null}

              {order.note ? (
                <View style={styles.noteBox}>
                  <Text style={[typography.caption, styles.noteText]}>捎给大厨的话：{order.note}</Text>
                </View>
              ) : null}

              {order.status === 'OPEN' || order.status === 'LOCKED' ? (
                <Button
                  label="再加两道"
                  variant="secondary"
                  size="sm"
                  onPress={() => {
                    router.replace('/(tabs)/diner');
                  }}
                />
              ) : null}

              {order.status === 'APPROVED' ? (
                <Text style={[typography.caption, styles.approvedHint]}>
                  开火啦，等着开饭就好。
                </Text>
              ) : null}

              {order.status === 'COMPLETED' ? (
                <Button
                  label="去菜库写复盘"
                  variant="ghost"
                  size="sm"
                  onPress={() => router.replace('/(tabs)/dishes')}
                />
              ) : null}
            </Card>
          );
        })
      )}
    </TabScaffold>
  );
}

const styles = StyleSheet.create({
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
    gap: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  itemWrap: {
    gap: 4,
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
    color: colors.inkSoft,
    fontWeight: '400',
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
  noteBox: {
    backgroundColor: colors.bgSunken,
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
  },
  noteText: {
    color: colors.inkSoft,
  },
  approvedHint: {
    color: colors.moss,
  },
});