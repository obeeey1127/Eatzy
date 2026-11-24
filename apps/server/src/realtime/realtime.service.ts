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
}
