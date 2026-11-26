import { Inject, Injectable, Logger } from '@nestjs/common';

/** 推送事件（MVP 仅这几类触发离线通知）。 */
export type PushEvent =
  | 'order.submitted'
  | 'order.approved'
  | 'order.item.decided'
  | 'order.cancelled'
  | 'order.completed'
  | 'order.wish.replied'
  | 'order.review.added'
  | 'chef.handover.changed'
  | 'notification.created';

export interface PushMessage {
  event: PushEvent;
  familyId: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  /** v2.0：定向推送的接收人（站内通知按用户房间投递；空/缺省表示家庭级广播）。 */
  recipientUserIds?: string[];
}

/** 可注入推送派发端口：默认只写日志，预留 APNs / 厂商通道接线位。 */
export interface PushDispatcher {
  dispatch(message: PushMessage): void;
}

export const PUSH_DISPATCHER = Symbol('PUSH_DISPATCHER');

/**
 * MVP 默认实现：只记录日志（非阻塞，不等待网络）。
 *
 * 接入 APNs / 小米 / 华为 等真实通道时，实现同一接口并在
 * `RealtimeModule` 里替换 provider 即可，调用方零改动。
 */
@Injectable()
export class NoopLoggingPushDispatcher implements PushDispatcher {
  private readonly logger = new Logger(NoopLoggingPushDispatcher.name);

  dispatch(message: PushMessage): void {
    this.logger.debug(
      `[push:${message.event}] family=${message.familyId} title=${message.title}`,
    );
  }
}

/**
 * 非阻塞触发推送：任何异常都吞掉，绝不影响主业务事务。
 */
@Injectable()
export class PushDispatcherService {
  constructor(
    @Inject(PUSH_DISPATCHER) private readonly dispatcher: PushDispatcher,
  ) {}

  fire(message: PushMessage): void {
    try {
      this.dispatcher.dispatch(message);
    } catch {
      // 推送失败不影响业务
    }
  }
}
