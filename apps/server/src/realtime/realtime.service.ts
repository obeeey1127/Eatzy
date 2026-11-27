import { Injectable, Logger } from '@nestjs/common';
import { WS_EVENTS, type WsEventName } from '@eatzy/shared';

/** 可注入的广播端口：服务层不直接依赖 socket.io，便于单测。 */
export interface RealtimeBroadcaster {
  emitToFamily(
    familyId: string,
    event: WsEventName,
    payload: Record<string, unknown>,
  ): void;
}

export const REALTIME_BROADCASTER = Symbol('REALTIME_BROADCASTER');

/**
 * 家庭房间广播服务（docs/03 §10）。
 *
 * 只向 `family:{fid}` 房间发送；房间成员资格在 WS 握手鉴权时确定。
 * MVP 不追求 MQ 级投递：断线由客户端重连后 REST 拉平。
 */
@Injectable()
export class RealtimeService implements RealtimeBroadcaster {
  private readonly logger = new Logger(RealtimeService.name);
  /** 由 RealtimeGateway 在启动时注入真实 server（避免循环依赖）。 */
  private server: {
    to(room: string): { emit(event: string, payload: unknown): unknown };
  } | null = null;

  attachServer(server: {
    to(room: string): { emit(event: string, payload: unknown): unknown };
  }): void {
    this.server = server;
  }

  familyRoom(familyId: string): string {
    return `family:${familyId}`;
  }

  /** v2.0：按用户房间投递（站内通知等私人消息，绝不发到家庭房间）。 */
  userRoom(userId: string): string {
    return `user:${userId}`;
  }

  /** v2.0：向单个用户的房间投递事件（隐私边界：只有本人 socket 在 `user:{id}`）。 */
  emitToUser(
    userId: string,
    event: WsEventName,
    payload: Record<string, unknown>,
  ): void {
    if (!this.server) {
      this.logger.debug(`realtime not attached; drop ${event} -> user:${userId}`);
      return;
    }
    try {
      this.server.to(this.userRoom(userId)).emit(event, payload);
    } catch (err) {
      this.logger.warn(
        `realtime emitToUser failed (${event}): ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  emitToFamily(
    familyId: string,
    event: WsEventName,
    payload: Record<string, unknown>,
  ): void {
    if (!this.server) {
      this.logger.debug(`realtime not attached; drop ${event} -> ${familyId}`);
      return;
    }
    try {
      this.server.to(this.familyRoom(familyId)).emit(event, {
        familyId,
        ...payload,
      });
    } catch (err) {
      this.logger.warn(
        `realtime emit failed (${event}): ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  // ============ 便捷方法（避免调用方拼字符串出错） ============
  orderSubmitted(familyId: string, payload: Record<string, unknown>): void {
    this.emitToFamily(familyId, WS_EVENTS.ORDER_SUBMITTED, payload);
  }
  orderItemDecided(familyId: string, payload: Record<string, unknown>): void {
    this.emitToFamily(familyId, WS_EVENTS.ORDER_ITEM_DECIDED, payload);
  }
  orderLocked(familyId: string, payload: Record<string, unknown>): void {
    this.emitToFamily(familyId, WS_EVENTS.ORDER_LOCKED, payload);
  }
  orderUnlocked(familyId: string, payload: Record<string, unknown>): void {
    this.emitToFamily(familyId, WS_EVENTS.ORDER_UNLOCKED, payload);
  }
  orderApproved(familyId: string, payload: Record<string, unknown>): void {
    this.emitToFamily(familyId, WS_EVENTS.ORDER_APPROVED, payload);
  }
  orderCompleted(familyId: string, payload: Record<string, unknown>): void {
    this.emitToFamily(familyId, WS_EVENTS.ORDER_COMPLETED, payload);
  }
  shoppingItemBought(familyId: string, payload: Record<string, unknown>): void {
    this.emitToFamily(familyId, WS_EVENTS.SHOPPING_ITEM_BOUGHT, payload);
  }
  dishCreated(familyId: string, payload: Record<string, unknown>): void {
    this.emitToFamily(familyId, WS_EVENTS.DISH_CREATED, payload);
  }
  dishUpdated(familyId: string, payload: Record<string, unknown>): void {
    this.emitToFamily(familyId, WS_EVENTS.DISH_UPDATED, payload);
  }
  familyMemberChanged(
    familyId: string,
    payload: Record<string, unknown>,
  ): void {
    this.emitToFamily(familyId, WS_EVENTS.FAMILY_MEMBER_CHANGED, payload);
  }
  chefHandoverChanged(
    familyId: string,
    payload: Record<string, unknown>,
  ): void {
    this.emitToFamily(familyId, WS_EVENTS.CHEF_HANDOVER_CHANGED, payload);
  }
  orderCancelled(familyId: string, payload: Record<string, unknown>): void {
    this.emitToFamily(familyId, WS_EVENTS.ORDER_CANCELLED, payload);
  }
  orderWishReplied(familyId: string, payload: Record<string, unknown>): void {
    this.emitToFamily(familyId, WS_EVENTS.ORDER_WISH_REPLIED, payload);
  }
  orderReviewAdded(familyId: string, payload: Record<string, unknown>): void {
    this.emitToFamily(familyId, WS_EVENTS.ORDER_REVIEW_ADDED, payload);
  }
  /** v1.8：餐次就餐确认变化（是否回家吃饭）。 */
  mealAttendanceUpdated(
    familyId: string,
    payload: Record<string, unknown>,
  ): void {
    this.emitToFamily(familyId, WS_EVENTS.MEAL_ATTENDANCE_UPDATED, payload);
  }
  /** v2.0：改「不回家」后撤回菜品事件。 */
  orderAttendanceWithdrawn(
    familyId: string,
    payload: Record<string, unknown>,
  ): void {
    this.emitToFamily(familyId, WS_EVENTS.ORDER_ATTENDANCE_WITHDRAWN, payload);
  }
  /** v2.4：餐次计划（外出聚餐 / 访客数 / 备注）变更。 */
  mealSlotSettingsUpdated(
    familyId: string,
    payload: Record<string, unknown>,
  ): void {
    this.emitToFamily(familyId, WS_EVENTS.MEAL_SLOT_SETTINGS_UPDATED, payload);
  }
  /** v2.4 Wave B：餐桌实拍新增 / 删除。 */
  mealPhotoAdded(familyId: string, payload: Record<string, unknown>): void {
    this.emitToFamily(familyId, WS_EVENTS.MEAL_PHOTO_ADDED, payload);
  }
  mealPhotoDeleted(familyId: string, payload: Record<string, unknown>): void {
    this.emitToFamily(familyId, WS_EVENTS.MEAL_PHOTO_DELETED, payload);
  }
  /** v2.0：站内通知创建（发到用户房间，不泄露给其他家庭成员）。 */
  notificationCreated(
    userId: string,
    payload: Record<string, unknown>,
  ): void {
    this.emitToUser(userId, WS_EVENTS.NOTIFICATION_CREATED, payload);
  }
}
