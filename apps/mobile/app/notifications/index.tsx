/**
 * 站内通知中心（v2.0 N1/N2/N3）。
 *
 * 为什么单独一页：铃铛以前点一下只弹一句 Toast，消息读完即焚——
 * 「昨晚谁点了菜 / 大厨回了我什么 / 我改回家吃之后菜撤了几道」这些事都找不到记录。
 *
 * 三条与后端对齐的硬约定：
 *  ① 列表**跨家庭**：通知是「人的资产」，切家庭不该让消息消失，行内用家庭名区分；
 *  ② 点击先**乐观**标已读再打 N2，失败回滚（否则会出现「显示已读、服务端还红着」）；
 *  ③ 未读数只信服务端返回的 `unreadCount`，本地只做乐观加减。
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Bell, ChevronRight } from 'lucide-react-native';
import {
  NOTIFICATION_TYPE_LABELS,
  type Notification,
  type NotificationType,
} from '@eatzy/shared';

import { Button, EmptyState, StackScaffold, TagBadge } from '../../src/components';
import { useAppStore } from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, touch, typography } from '../../src/theme/tokens';

/** 通知类型 → 角标色义（与 TagBadge 的色义一致：朱砂=需注意、苔绿=好消息） */
const TYPE_TONES: Record<NotificationType, 'ink' | 'cinnabar' | 'amber' | 'moss' | 'muted'> = {
  ORDER_SUBMITTED: 'amber',
  ORDER_ITEM_DECIDED: 'ink',
  ORDER_LOCKED: 'ink',
  ORDER_APPROVED: 'cinnabar',
  ORDER_COMPLETED: 'moss',
  ORDER_CANCELLED: 'muted',
  ORDER_WISH_REPLIED: 'moss',
  ORDER_REVIEW_ADDED: 'moss',
  ORDER_ATTENDANCE_WITHDRAWN: 'amber',
  ORDER_SERVE_TIME_UPDATED: 'amber',
  CHEF_HANDOVER_CHANGED: 'cinnabar',
  FAMILY_MEMBER_CHANGED: 'ink',
  ORDER_DINE_OUT_SET: 'amber',
  ORDER_DINE_OUT_REVOKED: 'moss',
};

const TONE_COLORS: Record<string, string> = {
  ink: colors.ink,
  cinnabar: colors.cinnabar,
  amber: colors.amber,
  moss: colors.moss,
  muted: colors.inkMuted,
};

/** 本地日历日（YYYY-MM-DD）：分组只看「是不是同一天」，与时区相关 */
function localCalendarDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDays(date: string, offsetDays: number): string {
  const [y, m, d] = date.split('-').map((part) => Number(part));
  const base = new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  base.setDate(base.getDate() + offsetDays);
  return localCalendarDate(base.toISOString());
}

function timeLabel(iso: string, today: string, yesterday: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const day = localCalendarDate(iso);
  if (day === today || day === yesterday) {
    return `${hh}:${mm}`;
  }
  return `${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getDate()).padStart(2, '0')} ${hh}:${mm}`;
}

interface Group {
  key: 'today' | 'yesterday' | 'earlier';
  label: string;
  items: Notification[];
}

export default function NotificationsScreen() {
  const router = useRouter();
  const notifications = useAppStore((state) => state.notifications);
  const unread = useAppStore((state) => state.notificationsUnread);
  const loading = useAppStore((state) => state.notificationsLoading);
  const nextCursor = useAppStore((state) => state.notificationsNextCursor);
  const loadNotifications = useAppStore((state) => state.loadNotifications);
  const markNotificationRead = useAppStore((state) => state.markNotificationRead);
  const markAllNotificationsRead = useAppStore((state) => state.markAllNotificationsRead);
  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const families = useAppStore((state) => state.families);
  const switchFamily = useAppStore((state) => state.switchFamily);
  const refreshWorkspace = useAppStore((state) => state.refreshWorkspace);
  const showToast = useAppStore((state) => state.showToast);

  const [refreshing, setRefreshing] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);

  // 进页面就重拉第一页：可能是从推送 / 通知点击直接冷启动进来的
  useEffect(() => {
    void loadNotifications({ reset: true });
  }, [loadNotifications]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadNotifications({ reset: true });
    setRefreshing(false);
  }, [loadNotifications]);

  const today = localCalendarDate(new Date().toISOString());
  const yesterday = addDays(today, -1);

  const groups = useMemo<Group[]>(() => {
    const buckets: Record<Group['key'], Notification[]> = {
      today: [],
      yesterday: [],
      earlier: [],
    };
    for (const item of notifications) {
      const day = localCalendarDate(item.createdAt);
      if (day === today) {
        buckets.today.push(item);
      } else if (day === yesterday) {
        buckets.yesterday.push(item);
      } else {
        buckets.earlier.push(item);
      }
    }
    return [
      { key: 'today', label: '今天', items: buckets.today },
      { key: 'yesterday', label: '昨天', items: buckets.yesterday },
      { key: 'earlier', label: '更早', items: buckets.earlier },
    ].filter((group) => group.items.length > 0) as Group[];
  }, [notifications, today, yesterday]);

  const openNotification = async (item: Notification) => {
    // ① 先乐观标已读（用户点进去就不该再红着），随后按类型跳转
    void markNotificationRead(item.id);

    /**
     * P1-4：通知是跨家庭的，但订单详情页是按「当前家庭」拉数据的。
     * 直接 push 到别的家庭的订单 → 详情页显示「没找到这一单」。
     * 所以先切家庭、等工作区拉完，再跳。
     */
    if (item.familyId && item.familyId !== activeFamilyId) {
      const targetExists = families.some((f) => f.id === item.familyId);
      if (!targetExists) {
        showToast(
          `这条消息来自「${item.familyName ?? '其他家庭'}」，当前账号里暂时没有该家庭`,
          'info',
        );
        return;
      }
      switchFamily(item.familyId);
      await refreshWorkspace();
      showToast(`已切换到 ${item.familyName ?? '对应家庭'}`, 'info');
    }

    if (item.orderId) {
      router.push({ pathname: '/order/[orderId]', params: { orderId: item.orderId } });
      return;
    }
    if (item.type === 'CHEF_HANDOVER_CHANGED' || item.type === 'FAMILY_MEMBER_CHANGED') {
      router.push('/family/members');
      return;
    }
    // 订单被取消 / 已删除时的兜底：回三餐看板，别把用户丢在原地
    router.push('/(tabs)/orders');
  };

  const handleMarkAll = async () => {
    if (unread === 0 || markingAll) {
      return;
    }
    setMarkingAll(true);
    await markAllNotificationsRead();
    setMarkingAll(false);
  };

  return (
    <StackScaffold
      title="通知"
      subtitle={unread > 0 ? `${unread} 条未读` : '都看过啦'}
      headerRight={
        <Button
          label="全部已读"
          variant="ghost"
          size="sm"
          compact
          disabled={unread === 0}
          loading={markingAll}
          onPress={() => {
            void handleMarkAll();
          }}
        />
      }
      refreshing={refreshing}
      onRefresh={() => {
        void handleRefresh();
      }}
    >
      {unread > 0 ? (
        <View style={styles.summary}>
          {/* P2-5：只做未读摘要，不再放第二颗「全部已读」——
              右上角已经有一颗，两颗并存会让用户以为它们作用不同 */}
          <View style={styles.summaryLead}>
            <Bell size={14} strokeWidth={1.75} color={colors.cinnabar} />
            <Text style={styles.summaryText}>{unread} 条未读</Text>
          </View>
          <Text style={styles.summaryAction}>点开即已读</Text>
        </View>
      ) : null}

      {notifications.length === 0 ? (
        <EmptyState
          illustration="empty-orders"
          title={loading ? '正在加载…' : '还没有消息'}
          description="家人点单、大厨回复心愿菜、这餐开火，都会在这里留一条记录。"
          illustrationWidth={150}
        />
      ) : (
        groups.map((group) => (
          <View key={group.key} style={styles.group}>
            <Text style={styles.groupLabel}>{group.label}</Text>
            {group.items.map((item) => {
              const unreadItem = item.readAt === null;
              const tone = TYPE_TONES[item.type];
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${item.title}，${unreadItem ? '未读' : '已读'}`}
                  onPress={() => {
                    void openNotification(item);
                  }}
                  style={({ pressed }) => [
                    styles.row,
                    unreadItem ? styles.rowUnread : null,
                    pressed ? styles.rowPressed : null,
                  ]}
                >
                  <View style={styles.rowHead}>
                    {unreadItem ? <TagBadge label="未读" tone="cinnabar" /> : null}
                    <Text
                      style={[styles.typeTag, { color: TONE_COLORS[tone] ?? colors.inkSoft }]}
                      numberOfLines={1}
                    >
                      {NOTIFICATION_TYPE_LABELS[item.type]}
                    </Text>
                    <Text style={styles.time} numberOfLines={1}>
                      {timeLabel(item.createdAt, today, yesterday)}
                    </Text>
                  </View>
                  <Text style={styles.title} numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text style={styles.body} numberOfLines={2}>
                    {item.body}
                  </Text>
                  {item.familyName ? (
                    <Text style={styles.family} numberOfLines={1}>
                      {item.familyName}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        ))
      )}

      {nextCursor ? (
        <Button
          label={loading ? '加载中…' : '加载更多'}
          variant="secondary"
          size="md"
          fullWidth
          disabled={loading}
          onPress={() => {
            void loadNotifications();
          }}
        />
      ) : null}

      {/* 底部出口：这一页管「消息」，推送权限与保活是系统层设置，分开放 */}
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push('/settings/notifications')}
        style={({ pressed }) => [styles.settingsLink, pressed ? styles.settingsLinkPressed : null]}
      >
        <Text style={styles.settingsLinkText}>推送权限与保活设置</Text>
        <ChevronRight size={16} strokeWidth={1.75} color={colors.inkMuted} />
      </Pressable>
    </StackScaffold>
  );
}

const styles = StyleSheet.create({
  summary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.md,
    paddingVertical: space.xs + 2,
    borderRadius: radius.sm,
    borderWidth: hairline,
    borderColor: colors.cinnabarLine,
    backgroundColor: colors.cinnabarWash,
  },
  summaryLead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  summaryText: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '700',
    color: colors.cinnabar,
  },
  summaryAction: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '600',
    color: colors.cinnabar,
  },
  group: {
    gap: 8,
  },
  groupLabel: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '700',
    color: colors.inkMuted,
    letterSpacing: 1,
    paddingTop: space.xs,
  },
  row: {
    gap: 4,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
    minHeight: touch.min,
  },
  rowUnread: {
    borderColor: colors.cinnabarLine,
    backgroundColor: colors.cinnabarWash,
  },
  rowPressed: {
    backgroundColor: colors.bgPressed,
  },
  rowHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  typeTag: {
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },
  time: {
    fontFamily: fonts.num,
    fontSize: 11,
    color: colors.inkMuted,
    marginLeft: 'auto',
    fontVariant: ['tabular-nums'],
  },
  title: {
    fontFamily: fonts.brand,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    color: colors.ink,
  },
  body: {
    fontFamily: fonts.body,
    fontSize: 13,
    lineHeight: 19,
    color: colors.inkSoft,
  },
  family: {
    fontFamily: fonts.body,
    fontSize: 11,
    lineHeight: 15,
    color: colors.inkMuted,
  },
  settingsLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 48,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.bgSunken,
  },
  settingsLinkPressed: {
    backgroundColor: colors.bgPressed,
  },
  settingsLinkText: {
    ...typography.caption,
    fontSize: 13,
    fontWeight: '600',
    color: colors.inkSoft,
  },
});
