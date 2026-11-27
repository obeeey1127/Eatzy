/**
 * v2.4 买菜清单「弱网离线打勾」队列的持久化层。
 *
 * 为什么单独一个文件：队列要跨 App 重启活下来（菜市场里信号一断就得等回到有网的地方），
 * 所以它必须落 AsyncStorage；但 AsyncStorage 读写、字段清洗、退避这些事不该塞进
 * store（那边已经有 6000 行状态机）。这里只做「存/取/清洗/退避」，重放由 store 驱动。
 *
 * 合并语义来自 `@eatzy/shared` 的 `enqueueShoppingSync`（按 `orderId:itemId` 去重、
 * 保留最新意图、按 updatedAt 升序），前后端 / Mock 同一份实现，这里不重复造规则。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ShoppingSyncOp } from '@eatzy/shared';

/** 契约固定的存储键（docs/07 §4.7），改名等于把用户没同步的勾选全丢掉 */
export const SHOPPING_SYNC_QUEUE_KEY = 'eatzy.shoppingSyncQueue.v1';

/**
 * 本地扩展的队列条目：在契约字段之外额外记一个 `lastAttemptAt`。
 *
 * 为什么不直接用 `updatedAt` 算退避：`updatedAt` 是「用户什么时候勾的」，
 * 一次失败后拿它当起点会让退避窗口立刻过期（间隔早超过 1s），结果变成
 * 连发重试——真正的指数退避必须从「上一次真正发请求的时间」起算。
 * 该字段不进 `@eatzy/shared` 契约（服务端不需要它对账）。
 */
export type ShoppingSyncOpLocal = ShoppingSyncOp & {
  /** 上一次真正发出请求的毫秒时间戳（从未发过则缺省） */
  lastAttemptAt?: number;
};

/**
 * 重放失败后的指数退避：首次发送 0ms，失败后 1s → 2s → 4s → … → 上限 60s。
 * 菜市场里断网往往是几十秒的隧道，退避太激进只会白耗电。
 */
export function shoppingSyncBackoffMs(attempts: number): number {
  const safe = Math.max(0, Math.floor(attempts));
  if (safe === 0) {
    return 0;
  }
  return Math.min(60_000, 1000 * 2 ** Math.min(safe - 1, 6));
}

/** 旧缓存 / 手写数据可能缺字段：只认契约里有的，避免脏数据把重放循环搞死 */
export function sanitizeShoppingSyncQueue(parsed: unknown): ShoppingSyncOpLocal[] {
  if (!Array.isArray(parsed)) {
    return [];
  }
  const seen = new Set<string>();
  const queue: ShoppingSyncOpLocal[] = [];
  for (const row of parsed) {
    if (typeof row !== 'object' || row === null) {
      continue;
    }
    const raw = row as Record<string, unknown>;
    const familyId = typeof raw.familyId === 'string' ? raw.familyId : null;
    const orderId = typeof raw.orderId === 'string' ? raw.orderId : null;
    const itemId = typeof raw.itemId === 'string' ? raw.itemId : null;
    if (!familyId || !orderId || !itemId || typeof raw.isBought !== 'boolean') {
      continue;
    }
    const key = `${orderId}:${itemId}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    queue.push({
      familyId,
      orderId,
      itemId,
      isBought: raw.isBought,
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
      attempts:
        typeof raw.attempts === 'number' && raw.attempts >= 0 ? Math.floor(raw.attempts) : 0,
      ...(typeof raw.lastAttemptAt === 'number' && Number.isFinite(raw.lastAttemptAt)
        ? { lastAttemptAt: raw.lastAttemptAt }
        : {}),
    });
  }
  queue.sort((a, b) => a.updatedAt - b.updatedAt);
  return queue;
}

export async function readShoppingSyncQueue(): Promise<ShoppingSyncOpLocal[]> {
  try {
    const raw = await AsyncStorage.getItem(SHOPPING_SYNC_QUEUE_KEY);
    if (!raw) {
      return [];
    }
    return sanitizeShoppingSyncQueue(JSON.parse(raw));
  } catch {
    // 读不出来就当成空队列：宁可丢一次离线勾选，也不能让 App 启动失败
    return [];
  }
}

export async function writeShoppingSyncQueue(
  queue: readonly ShoppingSyncOpLocal[],
): Promise<void> {
  try {
    if (queue.length === 0) {
      await AsyncStorage.removeItem(SHOPPING_SYNC_QUEUE_KEY);
      return;
    }
    await AsyncStorage.setItem(SHOPPING_SYNC_QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // 本地存储失败不该阻断勾选本身（内存队列仍在，本次会话内仍会重放）
  }
}

/** 切家庭 / 退出登录时按 familyId 清理，避免把别的家的待同步项带进新上下文 */
export function pruneShoppingSyncQueue(
  queue: readonly ShoppingSyncOpLocal[],
  familyId: string | null,
): ShoppingSyncOpLocal[] {
  if (!familyId) {
    return [];
  }
  return queue.filter((op) => op.familyId === familyId);
}
