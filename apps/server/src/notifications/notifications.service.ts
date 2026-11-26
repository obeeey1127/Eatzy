import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  ERROR_CODES,
  type MarkAllNotificationsReadResponse,
  type MarkNotificationReadResponse,
  type Notification,
  type NotificationListQuery,
  type NotificationListResponse,
} from '@eatzy/shared';
import { AppException } from '../common/app-exception';
import { CLOCK, type Clock } from '../common/clock';
import {
  REPOSITORIES,
  type NewNotification,
  type NotificationRecord,
  type Repositories,
} from '../db/repositories/ports';
import { RealtimeService } from '../realtime/realtime.service';
import { PushDispatcherService } from '../realtime/push-dispatcher.service';

/** 通知记录 → 对外 DTO（不暴露 recipientUserId）。 */
export function toNotificationDto(row: NotificationRecord): Notification {
  return {
    id: row.id,
    familyId: row.familyId,
    familyName: row.familyName ?? null,
    type: row.type,
    title: row.title,
    body: row.body,
    orderId: row.orderId,
    mealDate: row.mealDate,
    mealType: row.mealType,
    payload: row.payload ?? {},
    readAt: row.readAt ? row.readAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * v2.0 站内通知中心（N1/N2/N3）。
 *
 * 双入口：
 * - `record(tx, rows)`：业务事务内写库（与业务同事务，绝不丢通知）；
 * - `broadcast(rows)`：事务提交后逐条查未读数 → 发用户房间 WS + 定向推送。
 */
@Injectable()
export class NotificationsService {
  constructor(
    @Inject(REPOSITORIES) private readonly repos: Repositories,
    private readonly realtime: RealtimeService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Optional() private readonly push?: PushDispatcherService,
  ) {}

  // ============ 业务侧入口 ============
  /** 与业务同事务写库；不 emit、不 push。 */
  async record(
    tx: Repositories,
    rows: NewNotification[],
  ): Promise<NotificationRecord[]> {
    if (rows.length === 0) return [];
    return tx.notifications.createMany(rows);
  }

  /** 事务提交后广播：逐接收人查未读数 → 用户房间 WS + 推送。 */
  async broadcast(rows: NotificationRecord[]): Promise<void> {
    for (const row of rows) {
      try {
        const unreadCount = await this.repos.notifications.countUnread(
          row.recipientUserId,
        );
        this.realtime.notificationCreated(row.recipientUserId, {
          familyId: row.familyId,
          notification: toNotificationDto(row),
          unreadCount,
        });
        this.push?.fire({
          event: 'notification.created',
          familyId: row.familyId,
          title: row.title,
          body: row.body,
          data: { notificationId: row.id, orderId: row.orderId },
          recipientUserIds: [row.recipientUserId],
        });
      } catch {
        // 广播失败不影响业务：客户端重连/聚焦会重拉 N1。
      }
    }
  }

  // ============ N1 通知列表 ============
  async list(
    userId: string,
    query: NotificationListQuery,
  ): Promise<NotificationListResponse> {
    const [result, unreadCount] = await Promise.all([
      this.repos.notifications.listByRecipient({
        recipientUserId: userId,
        cursor: query.cursor,
        limit: query.limit,
        unreadOnly: query.unreadOnly,
        familyId: query.familyId,
      }),
      this.repos.notifications.countUnread(userId),
    ]);
    return {
      items: result.items.map(toNotificationDto),
      nextCursor: result.nextCursor,
      unreadCount,
    };
  }

  // ============ N2 单条已读（幂等，防他人探测） ============
  async markRead(
    userId: string,
    id: string,
  ): Promise<MarkNotificationReadResponse> {
    const row = await this.repos.notifications.markRead(id, userId, this.clock.now());
    if (!row) throw new AppException(ERROR_CODES.NOTIFICATION_NOT_FOUND);
    const unreadCount = await this.repos.notifications.countUnread(userId);
    return {
      id: row.id,
      readAt: (row.readAt ?? this.clock.now()).toISOString(),
      unreadCount,
    };
  }

  // ============ N3 全部已读（只清本人） ============
  async markAllRead(userId: string): Promise<MarkAllNotificationsReadResponse> {
    const updatedCount = await this.repos.notifications.markAllRead(
      userId,
      this.clock.now(),
    );
    return { updatedCount, unreadCount: 0 };
  }
}
