import {
  computeHouseholdDishCap,
  type AttendanceDisplayStatus,
  type HouseholdDishCap,
  type MemberRole,
} from '@eatzy/shared';
import type {
  MealAttendanceRecord,
  MemberWithUser,
} from '../db/repositories/ports';
import { describeFamilyAway, type MemberAwayStatus } from '../common/region.service';

/**
 * v2.3 家庭成员与本餐考勤的合并视图：判定长期异地 + 本餐就餐态，
 * 交给 shared 的 `computeHouseholdDishCap` 算「常住人数 + 团聚 +1」。
 *
 * - 大厨恒按 DINING 计入（与考勤看板语义一致）；
 * - 食客按其本餐显式表态（未表态 = UNCONFIRMED）；
 * - 长期异地成员默认移出常住人数，只有本餐显式 DINING 才临时 +1。
 */
export function computeDishCapForSlot(input: {
  members: readonly Pick<MemberWithUser, 'membership' | 'user'>[];
  records: readonly MealAttendanceRecord[];
  nowMs: number;
  /**
   * 视为「本餐回家吃」的用户（通常是下单者本人）。
   *
   * 下单者必然会在本餐出现（大厨恒 DINING；食客下单前置 `O19` 已强制 DINING），
   * 因此算上限时把下单者本人视为 DINING，避免长期异地成员回家下单时
   * 因自身未落考勤记录而被自己的上限锁死（自锁）。
   */
  vouchAsDining?: readonly string[];
  /** v2.4 本餐大厨设置的临时访客数（0..12）。 */
  guestCount?: number;
}): { cap: HouseholdDishCap; away: Map<string, MemberAwayStatus> } {
  const away = describeFamilyAway(input.members, input.nowMs);
  const statusByUser = new Map(
    input.records.map((r) => [r.userId, r.status] as const),
  );
  const vouched = new Set(input.vouchAsDining ?? []);

  const capMembers = input.members.map((member) => {
    const { userId, role } = member.membership;
    const status: AttendanceDisplayStatus =
      role === 'CHEF' || vouched.has(userId)
        ? 'DINING'
        : (statusByUser.get(userId) ?? 'UNCONFIRMED');
    return {
      userId,
      role: role as MemberRole,
      status,
      isLongTermAway: away.get(userId)?.isLongTermAway ?? false,
    };
  });

  return {
    cap: computeHouseholdDishCap(capMembers, {
      guestCount: input.guestCount ?? 0,
    }),
    away,
  };
}
