import { MEAL_CUTOFF_TIMES, MEAL_TYPES, type MealType } from './enums';

/** 统一餐次槽位键：`YYYY-MM-DD:MEAL_TYPE` */
export function mealSlotKey(mealDate: string, mealType: MealType): string {
  return `${mealDate}:${mealType}`;
}

/**
 * 判断一道菜今天是否处于「今日推荐 / 清冰箱」状态。
 * 按上海日历日比较，跨 0 点自然失效，无需定时任务清库。
 */
export function isFeaturedToday(
  featuredDate: string | null | undefined,
  todayShanghai: string,
): boolean {
  if (!featuredDate) {
    return false;
  }
  return featuredDate.trim() === todayShanghai.trim();
}

function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

function addOneCalendarDay(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, (d ?? 1) + 1));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * 为「照这顿点」解析下一个可用的未结束餐次槽位（v2.4 单源纯函数）。
 * - 先在 `today` 的早/午/晚中寻找尚未超过截单时刻且 `isUnavailable !== true` 的餐次；
 * - 若今天所有餐次都已过截单或不可用，则按早/午/晚检查明天；
 * - 若明天也全部不可用，兜底返回明天早餐供用户在弹窗里手动改选。
 */
export function resolveNextOpenMealSlot(input: {
  today: string;
  minutes: number;
  /** true = 该槽位不可作为目标（外出 / 已开火 / 已完成 / 已锁单） */
  isUnavailable?: (date: string, type: MealType) => boolean;
}): { mealDate: string; mealType: MealType } {
  const { today, minutes, isUnavailable } = input;

  for (const mealType of MEAL_TYPES) {
    const cutoff = parseMinutes(MEAL_CUTOFF_TIMES[mealType]);
    if (minutes > cutoff) {
      continue;
    }
    if (isUnavailable?.(today, mealType)) {
      continue;
    }
    return { mealDate: today, mealType };
  }

  const tomorrow = addOneCalendarDay(today);
  for (const mealType of MEAL_TYPES) {
    if (isUnavailable?.(tomorrow, mealType)) {
      continue;
    }
    return { mealDate: tomorrow, mealType };
  }

  return { mealDate: tomorrow, mealType: 'BREAKFAST' };
}
