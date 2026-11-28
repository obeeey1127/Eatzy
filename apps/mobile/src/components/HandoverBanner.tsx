/**
 * 全局厨师交接横幅（v1.1 单厨师制的核心提醒）。
 *
 * 为什么做成吸顶横幅而不是弹窗：交接是「别人在等你回复」的事，不需要抢走焦点，
 * 但要一直在视线里。收到 `chef.handover.changed` 或成员页发起后，横幅立刻出现；
 * 点「同意」时先弹一个轻量确认（顺带告知对方菜库有几道菜，0 道时黄色警示），
 * 交接成功后自动把用户送到新角色首页——否则食客接手大厨后还停在点餐页会一头雾水。
 */
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { HANDOVER_DIRECTION_LABELS } from '@eatzy/shared';

import { Button } from './Button';
import { Card } from './Card';
import { TagBadge } from './TagBadge';
import { confirmAction } from '../services/confirm';
import {
  selectActiveDishes,
  selectMyPendingHandover,
  selectMyRole,
  selectUnfinishedOrderCount,
  useAppStore,
} from '../store/useAppStore';
import { colors, fonts, space, touch, typography } from '../theme/tokens';

export function HandoverBanner() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const isAuthenticated = useAppStore((state) => state.isAuthenticated);
  const isOffline = useAppStore((state) => state.isOffline);
  const myPending = useAppStore(selectMyPendingHandover);
  const allDishes = useAppStore(selectActiveDishes);
  const myRole = useAppStore(selectMyRole);
  const blockingOrders = useAppStore(selectUnfinishedOrderCount);
  const acceptHandover = useAppStore((state) => state.acceptHandover);
  const rejectHandover = useAppStore((state) => state.rejectHandover);
  const showToast = useAppStore((state) => state.showToast);

  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  if (!isAuthenticated || !myPending) {
    return null;
  }

  // 我是接收人时，横幅描述的永远是「对方找我做什么」：
  // CHEF_INVITE = 现任大厨请我接班（我变厨师）；DINER_APPLY = 食客申请当大厨（我让位变食客）。
  const isBecomingChef = myPending.direction === 'CHEF_INVITE';
  const title = isBecomingChef
    ? `${myPending.initiatorNickname} 请你接班当大厨`
    : `${myPending.initiatorNickname} 申请今天当大厨`;

  const confirmAccept = async () => {
    if (busyRef.current) {
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      // 菜库为空要提前说：接手大厨后点餐页空白会被误以为是 bug（§5 风险 8）
      const nextChefId = isBecomingChef ? myPending.targetId : myPending.initiatorId;
      const nextChefName = isBecomingChef ? '你' : myPending.initiatorNickname;
      const dishCount = allDishes.filter((d) => d.createdBy === nextChefId).length;
      const dialogTitle = isBecomingChef
        ? '确认接手大厨？'
        : `确认把大厨交给 ${myPending.initiatorNickname}？`;
      const body =
        dishCount === 0
          ? `${nextChefName}的私房菜库现在还是空的。交接后家人点餐页会没有菜，建议先录两道拿手菜再同意。`
          : `${nextChefName}名下已经有 ${dishCount} 道菜，交接后家人点餐页就会切换成这些菜。`;
      const confirmed = await confirmAction({
        title: dialogTitle,
        message: body,
        confirmLabel: '同意交接',
        cancelLabel: '再想想',
      });
      if (!confirmed) {
        return;
      }
      const result = await acceptHandover(myPending.id);
      if (!result.ok) {
        showToast(result.message, 'warn');
        return;
      }
      // 交接成功后按最新真实角色跳转首页，避免留在无权 Tab
      const nextRole = selectMyRole(useAppStore.getState());
      router.replace(nextRole === 'CHEF' ? '/(tabs)/kitchen' : '/(tabs)/orders');
    } finally {
      busyRef.current = false;
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  const reject = async () => {
    if (busyRef.current) {
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      const result = await rejectHandover(myPending.id);
      if (!result.ok) {
        showToast(result.message, 'warn');
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  // 未完结订单会阻断交接（E2010），提前说清楚比让人点了才报错好
  const hasBlockingOrders = blockingOrders > 0;

  return (
    <View
      style={[
        styles.root,
        { paddingTop: isOffline ? space.xs : Math.max(insets.top, space.xs) },
      ]}
    >
      <Card tone="wash" padding={space.sm} style={styles.card}>
        <View style={styles.headerRow}>
          <TagBadge
            label={HANDOVER_DIRECTION_LABELS[myPending.direction]}
            tone="cinnabar"
            solid
          />
          <Text style={[typography.caption, styles.expiry]}>24 小时内有效</Text>
        </View>
        <Text style={styles.title}>{title}</Text>
        {myPending.message ? (
          <Text style={[typography.caption, styles.message]} numberOfLines={3}>
            「{myPending.message}」
          </Text>
        ) : null}
        {hasBlockingOrders ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push(myRole === 'CHEF' ? '/(tabs)/kitchen' : '/(tabs)/orders')}
            style={styles.linkRow}
          >
            <Text style={[typography.caption, styles.warnHint]}>
              {myRole === 'CHEF'
                ? `家里还有 ${blockingOrders} 单没做完，去厨房完成或取消后才能交接`
                : `家里还有 ${blockingOrders} 单没做完，需等大厨完成或取消后才能交接`}
            </Text>
            <ChevronRight size={14} strokeWidth={1.75} color={colors.amber} />
          </Pressable>
        ) : null}
        <View style={styles.actions}>
          <Button
            label="同意交接"
            size="sm"
            loading={busy}
            disabled={busy}
            onPress={() => {
              void confirmAccept();
            }}
            style={styles.action}
          />
          <Button
            label="暂不更换"
            variant="secondary"
            size="sm"
            disabled={busy}
            onPress={() => {
              void reject();
            }}
            style={styles.action}
          />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="打开厨师交接详情"
          onPress={() => router.push('/family/members')}
          style={styles.linkRow}
        >
          <Text style={[typography.caption, styles.detailLink]}>看完整交接详情</Text>
          <ChevronRight size={14} strokeWidth={1.75} color={colors.cinnabar} />
        </Pressable>
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    paddingHorizontal: space.md,
    paddingBottom: space.xs,
    backgroundColor: colors.bg,
  },
  card: {
    gap: 6,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  expiry: {
    color: colors.inkMuted,
  },
  title: {
    fontFamily: fonts.brand,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.ink,
  },
  message: {
    color: colors.inkSoft,
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: touch.min,
  },
  warnHint: {
    color: colors.amber,
    flexShrink: 1,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    marginTop: 2,
  },
  action: {
    flex: 1,
  },
  detailLink: {
    color: colors.cinnabar,
  },
});

export default HandoverBanner;
