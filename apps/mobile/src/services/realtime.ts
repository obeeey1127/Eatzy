/**
 * WebSocket 实时通道（Wave 4 联调用，Mock 模式下完全不启动）。
 *
 * 三个约定，和后端 T-006 对齐：
 *  1) 连接地址就是 EXPO_PUBLIC_API_URL，socket.io 走 `path: '/ws'`；
 *  2) 连上之后第一帧必须是 `{"type":"AUTH","token":<accessToken>}`，鉴权失败服务端直接断开；
 *  3) 事件名全部取自 @eatzy/shared 的 WS_EVENTS，不在这里手写字符串。
 *
 * 本文件刻意不 import store：事件通过回调抛给调用方（useAppStore 的 applyRealtimeEvent），
 * 这样 realtime.ts ↔ useAppStore.ts 不会形成循环依赖，Metro 打包也不会踩坑。
 */
import { io, type Socket } from 'socket.io-client';
import { WS_EVENTS, type WsEventName } from '@eatzy/shared';

export type RealtimeStatus = 'idle' | 'connecting' | 'online' | 'offline' | 'rejected';

/** 需要监听的业务事件：AUTH / AUTH_OK / AUTH_ERROR 由本类内部消化，不抛给业务层 */
export const REALTIME_EVENTS: WsEventName[] = [
  WS_EVENTS.ORDER_SUBMITTED,
  WS_EVENTS.ORDER_ITEM_DECIDED,
  WS_EVENTS.ORDER_LOCKED,
  WS_EVENTS.ORDER_UNLOCKED,
  WS_EVENTS.ORDER_APPROVED,
  WS_EVENTS.ORDER_COMPLETED,
  // v1.1：交接与取消订单必须同步监听，否则 socket 收到了也不会派发给 store
  WS_EVENTS.ORDER_CANCELLED,
  // v1.2：大厨回复临时心愿菜（记下了 / 下次吧），食客侧要实时收到
  WS_EVENTS.ORDER_WISH_REPLIED,
  // v1.3：食客夸菜 / 留反馈，大厨与家人实时收到
  WS_EVENTS.ORDER_REVIEW_ADDED,
  WS_EVENTS.SHOPPING_ITEM_BOUGHT,
  WS_EVENTS.DISH_CREATED,
  WS_EVENTS.DISH_UPDATED,
  WS_EVENTS.FAMILY_MEMBER_CHANGED,
  WS_EVENTS.CHEF_HANDOVER_CHANGED,
  // v1.8：家人确认「这顿饭回不回家吃」，三餐看板的人数与名单要实时跟着变
  WS_EVENTS.MEAL_ATTENDANCE_UPDATED,
  // v2.0：餐次协同。退菜事件让大厨/家人立刻看到「谁的菜被撤了」；
  // 通知事件由服务端发到「用户房间」，客户端只信它带的 unreadCount
  WS_EVENTS.ORDER_ATTENDANCE_WITHDRAWN,
  WS_EVENTS.NOTIFICATION_CREATED,
  // v2.4：本餐外出 / 有客 / 补记备注。家人端要实时看到「这顿不在家吃了」
  WS_EVENTS.MEAL_SLOT_SETTINGS_UPDATED,
  // v2.4 Wave B：餐桌实拍。有人往某一餐传了张照片 / 删了一张，
  // 记录页与厨房看板的餐桌相册要实时跟着变（不用等下拉刷新）
  WS_EVENTS.MEAL_PHOTO_ADDED,
  WS_EVENTS.MEAL_PHOTO_DELETED,
];

export interface RealtimeClientOptions {
  /** 形如 https://api.example.com，和 EXPO_PUBLIC_API_URL 同一个源 */
  baseUrl: string;
  /** socket.io 命名空间路径，后端固定 '/ws' */
  path?: string;
  /** 每次（重）连接都重新取，避免刷新 token 后还拿旧 token 鉴权 */
  getAccessToken: () => string | null;
  onEvent: (event: WsEventName, payload: unknown) => void;
  onStatusChange?: (status: RealtimeStatus) => void;
}

export class RealtimeClient {
  private socket: Socket | null = null;
  private authTimer: ReturnType<typeof setTimeout> | null = null;
  private currentStatus: RealtimeStatus = 'idle';
  private readonly options: RealtimeClientOptions;

  constructor(options: RealtimeClientOptions) {
    this.options = options;
  }

  get status(): RealtimeStatus {
    return this.currentStatus;
  }

  get isConnected(): boolean {
    return this.socket?.connected === true && this.currentStatus === 'online';
  }

  connect(): void {
    if (this.socket) {
      return;
    }
    const token = this.options.getAccessToken();
    if (!token) {
      return;
    }

    this.setStatus('connecting');
    const socket = io(this.options.baseUrl, {
      path: this.options.path ?? '/ws',
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 1500,
      reconnectionDelayMax: 15000,
      timeout: 8000,
      forceNew: true,
      autoConnect: true,
    });
    this.socket = socket;

    const clearAuthTimer = () => {
      if (this.authTimer) {
        clearTimeout(this.authTimer);
        this.authTimer = null;
      }
    };

    socket.on('connect', () => {
      const freshToken = this.options.getAccessToken();
      if (!freshToken) {
        this.teardownSocket();
        this.setStatus('offline');
        return;
      }
      clearAuthTimer();
      this.authTimer = setTimeout(() => {
        if (this.currentStatus !== 'online') {
          this.teardownSocket();
          this.setStatus('rejected');
        }
      }, 6000);
      socket.emit(WS_EVENTS.AUTH, { type: 'AUTH', token: freshToken });
    });

    socket.on(WS_EVENTS.AUTH_OK, () => {
      clearAuthTimer();
      this.setStatus('online');
    });

    socket.on(WS_EVENTS.AUTH_ERROR, () => {
      // 彻底清理 socket 引用，让上层刷新 Token 后可以重新 connect() 恢复实时推送
      clearAuthTimer();
      this.teardownSocket();
      this.setStatus('rejected');
    });

    socket.on('disconnect', () => {
      clearAuthTimer();
      if (this.socket === socket) {
        this.setStatus('offline');
      }
    });

    socket.on('connect_error', () => {
      clearAuthTimer();
      if (this.socket === socket) {
        this.setStatus('offline');
      }
    });

    for (const eventName of REALTIME_EVENTS) {
      socket.on(eventName, (payload: unknown) => {
        this.options.onEvent(eventName, payload);
      });
    }
  }

  disconnect(): void {
    this.teardownSocket();
    this.setStatus('idle');
  }

  private teardownSocket(): void {
    if (this.authTimer) {
      clearTimeout(this.authTimer);
      this.authTimer = null;
    }
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.removeAllListeners();
      socket.disconnect();
    }
  }

  private setStatus(status: RealtimeStatus): void {
    if (this.currentStatus === status) {
      return;
    }
    this.currentStatus = status;
    this.options.onStatusChange?.(status);
  }
}

/** 人话状态，直接给「我的 → 推送设置」里的连接状态行用 */
export const REALTIME_STATUS_LABEL: Record<RealtimeStatus, string> = {
  idle: '未连接（Mock 模式或未登录）',
  connecting: '正在连接…',
  online: '已连接，点单会实时提醒',
  offline: '连接断开，正在重试',
  rejected: '登录态失效，重新登录后再连',
};
