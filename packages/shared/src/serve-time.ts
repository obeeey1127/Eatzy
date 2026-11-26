import { MEAL_SERVE_WINDOWS, type MealType, type MemberRole } from './enums';
import type { ServeTime, ServeTimePlan } from './schemas/order';

export interface ServeTimeInputEntry {
  userId: string;
  nickname: string;
  role: MemberRole;
  expectedServeTime: ServeTime;
}

const MINUTES_PER_DAY = 24 * 60;
const OUTLIER_THRESHOLD_MINUTES = 90;
const ALIGNED_SPREAD_MAX_MINUTES = 60;
const DEFAULT_STEP_MINUTES = 15;

export function parseServeTimeMinutes(hhmm: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!match) {
    throw new Error(`Invalid serve time format: ${hhmm}`);
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

export function formatMinutesToServeTime(logicalMinutes: number): ServeTime {
  const wrapped = ((Math.round(logicalMinutes) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const hours = Math.floor(wrapped / 60);
  const mins = wrapped % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

function getWindowBounds(win: { start: string; end: string }): {
  startMin: number;
  endMin: number;
  rawEndMin: number;
  crossesMidnight: boolean;
} {
  const startMin = parseServeTimeMinutes(win.start);
  const rawEndMin = parseServeTimeMinutes(win.end);
  const crossesMidnight = rawEndMin < startMin;
  return {
    startMin,
    endMin: crossesMidnight ? rawEndMin + MINUTES_PER_DAY : rawEndMin,
    rawEndMin,
    crossesMidnight,
  };
}

/** 将 HH:mm 归一化为逻辑分钟数（跨午夜窗口如晚餐 00:00–02:00 映射为 +1440）。 */
export function toLogicalMinutes(
  hhmm: string,
  win: { start: string; end: string },
): number {
  const raw = parseServeTimeMinutes(hhmm);
  const bounds = getWindowBounds(win);
  if (bounds.crossesMidnight && raw <= bounds.rawEndMin) {
    return raw + MINUTES_PER_DAY;
  }
  return raw;
}

/** 判断期望开饭时间是否落在该餐次允许的合理窗口内。 */
export function isServeTimeWithinMealWindow(
  mealType: MealType,
  hhmm: string,
): boolean {
  if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(hhmm.trim())) {
    return false;
  }
  const win = MEAL_SERVE_WINDOWS[mealType];
  const bounds = getWindowBounds(win);
  const logical = toLogicalMinutes(hhmm, win);
  return logical >= bounds.startMin && logical <= bounds.endMin;
}

/** 向上取整到给定步长（默认 15 分钟），避免比期望更早出锅让人吃凉菜。 */
export function ceilToStep(minutes: number, step: number = DEFAULT_STEP_MINUTES): number {
  if (step <= 0) {
    return Math.ceil(minutes);
  }
  return Math.ceil(minutes / step) * step;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function weightedMedian(
  sortedPts: readonly { minutes: number; weight: number }[],
): number {
  const totalWeight = sortedPts.reduce((sum, p) => sum + p.weight, 0);
  const half = totalWeight / 2;
  let acc = 0;
  for (let i = 0; i < sortedPts.length; i += 1) {
    const cur = sortedPts[i]!;
    acc += cur.weight;
    if (acc > half) {
      return cur.minutes;
    }
    if (acc === half) {
      const next = sortedPts[i + 1];
      return next ? (cur.minutes + next.minutes) / 2 : cur.minutes;
    }
  }
  return sortedPts[sortedPts.length - 1]!.minutes;
}

/**
 * v2.0 多人期望开饭时间综合计算（前后端与 Mock 单机模式共用同一纯函数）：
 *  - 0 人：返回 NONE / null；
 *  - 1 人：本人期望上取整至 15 分钟（钳制在餐次窗口内），SINGLE；
 *  - 2 人：不剔除离群者，直接取最晚并上取整至 15 分钟；
 *  - ≥3 人：按大厨权重 2 / 其余 1 计算加权中位数，剔除「晚于中位数 > 90 分钟」的
 *    极端晚归者标为 `lateArrivals`（留一份），其余人群取最晚并上取整至 15 分钟。
 */
export function computeServeTimePlan(
  mealType: MealType,
  entries: readonly ServeTimeInputEntry[],
): ServeTimePlan {
  const win = MEAL_SERVE_WINDOWS[mealType];
  const bounds = getWindowBounds(win);

  const pts = entries
    .map((entry) => ({
      ...entry,
      minutes: toLogicalMinutes(entry.expectedServeTime, win),
      weight: entry.role === 'CHEF' ? 2 : 1,
    }))
    .sort((a, b) => a.minutes - b.minutes || a.userId.localeCompare(b.userId));

  if (pts.length === 0) {
    return {
      suggestedServeTime: null,
      earliest: null,
      latest: null,
      spreadMinutes: null,
      alignment: 'NONE',
      lateArrivals: [],
      participants: [],
    };
  }

  const participants = pts.map((p) => ({
    userId: p.userId,
    nickname: p.nickname,
    role: p.role,
    expectedServeTime: p.expectedServeTime,
  }));

  if (pts.length === 1) {
    const only = pts[0]!;
    const suggested = clamp(ceilToStep(only.minutes, DEFAULT_STEP_MINUTES), bounds.startMin, bounds.endMin);
    return {
      suggestedServeTime: formatMinutesToServeTime(suggested),
      earliest: only.expectedServeTime,
      latest: only.expectedServeTime,
      spreadMinutes: 0,
      alignment: 'SINGLE',
      lateArrivals: [],
      participants,
    };
  }

  const earliestPt = pts[0]!;
  const latestPt = pts[pts.length - 1]!;
  const spreadMinutes = Math.max(0, latestPt.minutes - earliestPt.minutes);

  let kept = pts;
  let latePts: typeof pts = [];
  if (pts.length >= 3) {
    const median = weightedMedian(pts);
    kept = pts.filter((p) => p.minutes - median <= OUTLIER_THRESHOLD_MINUTES);
    latePts = pts.filter((p) => p.minutes - median > OUTLIER_THRESHOLD_MINUTES);
    if (kept.length === 0) {
      kept = pts;
      latePts = [];
    }
  }

  const anchorMinutes = kept[kept.length - 1]!.minutes;
  const suggestedMinutes = clamp(
    ceilToStep(anchorMinutes, DEFAULT_STEP_MINUTES),
    bounds.startMin,
    bounds.endMin,
  );

  return {
    suggestedServeTime: formatMinutesToServeTime(suggestedMinutes),
    earliest: earliestPt.expectedServeTime,
    latest: latestPt.expectedServeTime,
    spreadMinutes,
    alignment: spreadMinutes <= ALIGNED_SPREAD_MAX_MINUTES ? 'ALIGNED' : 'SPLIT',
    lateArrivals: latePts.map((p) => ({
      userId: p.userId,
      nickname: p.nickname,
      expectedServeTime: p.expectedServeTime,
    })),
    participants,
  };
}
