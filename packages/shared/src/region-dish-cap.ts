import type { AttendanceDisplayStatus, MemberRole } from './enums';

/**
 * v2.3 连续多少天与大厨不在同一城市，即判定为「长期异地」（移出家庭长期常住人数）。
 */
export const LONG_TERM_AWAY_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

/** 规范化地区/城市名：空串与本地内网占位（LOCAL）统一视为未采集（null） */
export function normalizeRegionLabel(region: string | null | undefined): string | null {
  if (!region) {
    return null;
  }
  const trimmed = region.trim();
  if (trimmed.length === 0 || trimmed.toUpperCase() === 'LOCAL') {
    return null;
  }
  return trimmed;
}

/**
 * 判断食客与大厨是否处于不同地区（城市级）。
 * 任一方尚未采集到有效公网城市（如局域网 / 本地开发环境）时一律返回 false，避免误拦截。
 */
export function isDifferentRegion(
  memberRegion: string | null | undefined,
  chefRegion: string | null | undefined,
): boolean {
  const member = normalizeRegionLabel(memberRegion);
  const chef = normalizeRegionLabel(chefRegion);
  if (!member || !chef) {
    return false;
  }
  return member !== chef;
}

/**
 * 判断成员是否已达到「长期异地」阈值（连续 ≥ LONG_TERM_AWAY_DAYS 天与大厨不同城市）。
 */
export function isLongTermAwayFromChef(params: {
  isAwayFromChef: boolean;
  awaySince: string | null | undefined;
  nowMs?: number;
}): boolean {
  if (!params.isAwayFromChef || !params.awaySince) {
    return false;
  }
  const sinceMs = Date.parse(params.awaySince);
  if (!Number.isFinite(sinceMs)) {
    return false;
  }
  const nowMs = params.nowMs ?? Date.now();
  return nowMs - sinceMs >= LONG_TERM_AWAY_DAYS * DAY_MS;
}

export interface DishCapMemberInput {
  userId: string;
  role: MemberRole;
  status: AttendanceDisplayStatus;
  isLongTermAway?: boolean;
}

export interface HouseholdDishCap {
  /** 家庭实际同城长期生活人数（大厨恒计入，恒 >= 1） */
  residentCount: number;
  /** 本餐专门点了「我回家吃」的长期异地家人数量（动态团聚 +1） */
  returningAwayCount: number;
  /** v2.4 本餐大厨设置的临时访客数（0..12） */
  guestCount: number;
  /** 本餐整单可点正式菜品上限（心愿菜不占名额） */
  dishLimit: number;
}

/**
 * 计算本餐家庭点菜道数上限（v2.3/v2.4 前后端与 Mock 单源纯函数）：
 *  - 同城长期常住成员（含大厨）计入 `residentCount`；
 *  - 长期异地成员默认不计入 `residentCount`，但若本餐主动确认 `DINING`（回家团聚），
 *    则计入 `returningAwayCount` 临时 +1；
 *  - 若大厨设置了本餐访客数 `guestCount`，则临时 +guestCount；
 *  - 最终上限 = max(1, residentCount + returningAwayCount + guestCount)。
 */
export function computeHouseholdDishCap(
  members: readonly DishCapMemberInput[],
  options?: { guestCount?: number },
): HouseholdDishCap {
  let residentCount = 0;
  let returningAwayCount = 0;

  for (const member of members) {
    if (member.role === 'CHEF') {
      residentCount += 1;
      continue;
    }
    if (member.isLongTermAway) {
      if (member.status === 'DINING') {
        returningAwayCount += 1;
      }
      continue;
    }
    residentCount += 1;
  }

  const safeResidentCount = Math.max(1, residentCount);
  const rawGuest = options?.guestCount ?? 0;
  const guestCount = Number.isFinite(rawGuest) ? Math.max(0, Math.floor(rawGuest)) : 0;
  return {
    residentCount: safeResidentCount,
    returningAwayCount,
    guestCount,
    dishLimit: Math.max(1, safeResidentCount + returningAwayCount + guestCount),
  };
}
