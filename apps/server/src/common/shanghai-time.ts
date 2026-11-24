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