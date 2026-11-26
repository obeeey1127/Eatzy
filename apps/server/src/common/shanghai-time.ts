/**
 * 业务时区换算（v1.5）：Asia/Shanghai 固定 UTC+8，无夏令时。
 *
 * 订单日期（`mealDate`）以家庭本地日历日为准，餐次截止时刻（`MEAL_CUTOFF_TIMES`）
 * 同样按本地墙上时间比较；服务端进程时区不可依赖，故统一显式平移。
 */
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

const pad2 = (value: number): string => String(value).padStart(2, '0');

export interface ShanghaiClockSnapshot {
  /** 本地日历日 `YYYY-MM-DD`。 */
  today: string;
  /** 本地当日已过的分钟数（0 ~ 1439）。 */
  minutes: number;
}

export function toShanghaiSnapshot(now: Date): ShanghaiClockSnapshot {
  const shifted = new Date(now.getTime() + SHANGHAI_OFFSET_MS);
  return {
    today: `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(
      shifted.getUTCDate(),
    )}`,
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
  };
}

/** `HH:mm` → 当日分钟数。非法格式返回 NaN（调用方视为无截止限制）。 */
export function parseHhMm(value: string | undefined | null): number {
  if (!value) return Number.NaN;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return Number.NaN;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * v2.0：餐次是否已结束（不可再改回家状态 / 期望时间）。
 *
 * - `mealDate` 早于本地当天 → 已结束；
 * - `mealDate` 等于当天且当前分钟数已过 `cutoff`（`HH:mm`）→ 已结束；
 * - 未来日期或未到截止 → 未结束。
 */
export function isMealSlotEnded(
  mealDate: string,
  cutoff: string | undefined,
  now: Date,
): boolean {
  const { today, minutes } = toShanghaiSnapshot(now);
  if (mealDate < today) return true;
  if (mealDate === today) {
    const cutoffMinutes = parseHhMm(cutoff);
    if (!Number.isNaN(cutoffMinutes) && minutes >= cutoffMinutes) return true;
  }
  return false;
}