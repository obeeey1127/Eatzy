import { ERROR_CODES } from './errors';

/** 买菜清单离线打勾待同步操作（v2.4） */
export interface ShoppingSyncOp {
  familyId: string;
  orderId: string;
  itemId: string;
  isBought: boolean;
  updatedAt: number;
  attempts?: number;
}

const MAX_SHOPPING_SYNC_QUEUE = 500;

/**
 * 将一条勾选操作合入待同步队列：
 * - 按 `orderId:itemId` 去重，保留 `updatedAt` 更新（或同时间戳后写入）的最新意图；
 * - 按 `updatedAt` 升序排列以便串行幂等重放；
 * - 超出 500 条上限时丢弃最旧条目防内存/存储膨胀。
 */
export function enqueueShoppingSync(
  queue: readonly ShoppingSyncOp[],
  op: ShoppingSyncOp,
): ShoppingSyncOp[] {
  const key = `${op.orderId}:${op.itemId}`;
  const next: ShoppingSyncOp[] = [];
  let merged = false;

  for (const existing of queue) {
    const existingKey = `${existing.orderId}:${existing.itemId}`;
    if (existingKey === key) {
      merged = true;
      if (op.updatedAt >= existing.updatedAt) {
        next.push({ ...op, attempts: op.attempts ?? 0 });
      } else {
        next.push(existing);
      }
    } else {
      next.push(existing);
    }
  }

  if (!merged) {
    next.push({ ...op, attempts: op.attempts ?? 0 });
  }

  next.sort((a, b) => a.updatedAt - b.updatedAt);
  if (next.length > MAX_SHOPPING_SYNC_QUEUE) {
    return next.slice(next.length - MAX_SHOPPING_SYNC_QUEUE);
  }
  return next;
}

const TERMINAL_SHOPPING_SYNC_CODES = new Set<string>([
  ERROR_CODES.FAMILY_CHEF_REQUIRED,
  ERROR_CODES.DISH_NOT_FOUND,
  ERROR_CODES.ORDER_SLOT_CLOSED,
  ERROR_CODES.ORDER_STATE_CONFLICT,
  ERROR_CODES.ORDER_CANCEL_NOT_ALLOWED,
  ERROR_CODES.MEAL_ATTENDANCE_CLOSED,
  ERROR_CODES.ORDER_SLOT_DINE_OUT,
  ERROR_CODES.NOTIFICATION_NOT_FOUND,
]);

/**
 * 判断买菜清单离线重放报错是否属于「终态错误」（重放再多次也不会成功）：
 * - 返回 `true`：队列应直接丢弃该操作并刷新清单，避免无限死循环；
 * - 返回 `false`：属于网络抖动 / 5xx / 429 / 401，应保留队列稍后重试。
 */
export function isTerminalShoppingSyncError(
  code: string | null | undefined,
  httpStatus?: number,
): boolean {
  if (httpStatus === 404) {
    return true;
  }
  if (!code) {
    return false;
  }
  return TERMINAL_SHOPPING_SYNC_CODES.has(code);
}
