import { Inject, Injectable } from '@nestjs/common';
import {
  ERROR_CODES,
  MEAL_TYPES,
  type AttendanceDisplayStatus,
  type AttendanceStatus,
  type MealAttendanceEntry,
  type MealAttendanceListResponse,
  type MealSlotAttendance,
  type MealType,
  type MemberRole,
  type SetMealAttendanceRequest,
  type SetMealAttendanceResponse,
} from '@eatzy/shared';
import { AppException } from '../common/app-exception';
import { CLOCK, type Clock } from '../common/clock';
import { toShanghaiSnapshot } from '../common/shanghai-time';
import {
  REPOSITORIES,
  type MealAttendanceRecord,
  type MemberWithUser,
  type Repositories,
} from '../db/repositories/ports';
import { RealtimeService } from '../realtime/realtime.service';

/** 会同步 `dinersCount` 的「未完结订单」状态。 */
const UNFINISHED_ORDER_STATUSES = new Set(['OPEN', 'LOCKED', 'APPROVED']);

/**
 * 实时统计本餐确认回家吃饭的人数。
 *
 * 大厨默认且恒为 DINING（无论是否落库）；食客仅在显式 `DINING` 时计入。
 * 家庭至少有一位活跃大厨，因此结果保底为 1，与 `MealSlotAttendanceSchema`
 * 的 `min(1)` 约束一致。
 */
export function countDiningMembers(
  members: MemberWithUser[],
  records: MealAttendanceRecord[],
): number {
  const statusByUser = new Map(records.map((r) => [r.userId, r.status]));
  let count = 0;
  for (const member of members) {
    const { role, userId } = member.membership;
    if (role === 'CHEF' || statusByUser.get(userId) === 'DINING') {
      count += 1;
    }
  }
  return Math.max(1, count);
}

/**
 * v1.8 餐次就餐确认（O18 / O19）。
 *
 * - 大厨默认吃饭，不可改为 NOT_DINING；
 * - 食客可切换 DINING / NOT_DINING，未表态即 UNCONFIRMED；
 * - 每次变更实时同步本餐未完结订单的 `dinersCount` 并广播 WS 事件。
 */
@Injectable()
export class MealAttendanceService {
  constructor(
    @Inject(REPOSITORIES) private readonly repos: Repositories,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly realtime: RealtimeService,
  ) {}

  /** O18：某日三餐的成员就餐确认看板。 */
  async list(input: {
    familyId: string;
    userId: string;
    date?: string;
  }): Promise<MealAttendanceListResponse> {
    const date =
      input.date ?? toShanghaiSnapshot(this.clock.now()).today;
    const [members, records] = await Promise.all([
      this.repos.familyMembers.listActive(input.familyId),
      this.repos.mealAttendances.listByDate(input.familyId, date),
    ]);
    const slots = MEAL_TYPES.map((mealType) =>
      this.buildSlot(members, records, date, mealType, input.userId),
    );
    return { date, slots };
  }

  /** O19：设置当前用户在某餐次是否回家吃饭。 */
  async setAttendance(input: {
    familyId: string;
    userId: string;
    userName: string;
    body: SetMealAttendanceRequest;
  }): Promise<SetMealAttendanceResponse> {
    const { familyId, userId, body } = input;
    const membership = await this.repos.familyMembers.findMembership(
      familyId,
      userId,
    );
    if (!membership || membership.status !== 'active') {
      throw new AppException(ERROR_CODES.FAMILY_NOT_MEMBER);
    }

    // 大厨默认吃饭：忽略降级请求，幂等返回当前 DINING 状态。
    const effectiveStatus: AttendanceStatus =
      membership.role === 'CHEF' ? 'DINING' : body.status;
    if (membership.role !== 'CHEF') {
      await this.repos.mealAttendances.upsert({
        familyId,
        mealDate: body.mealDate,
        mealType: body.mealType,
        userId,
        status: effectiveStatus,
        now: this.clock.now(),
      });
    }

    const slot = await this.buildSlotForSlot(
      familyId,
      body.mealDate,
      body.mealType,
      userId,
    );

    await this.syncActiveOrderDiners(
      familyId,
      body.mealDate,
      body.mealType,
      slot.diningCount,
    );

    this.realtime.mealAttendanceUpdated(familyId, {
      mealDate: body.mealDate,
      mealType: body.mealType,
      userId,
      userName: input.userName,
      status: effectiveStatus,
      diningCount: slot.diningCount,
    });

    return { slot };
  }

  private async buildSlotForSlot(
    familyId: string,
    mealDate: string,
    mealType: MealType,
    viewerId: string,
  ): Promise<MealSlotAttendance> {
    const [members, records] = await Promise.all([
      this.repos.familyMembers.listActive(familyId),
      this.repos.mealAttendances.listBySlot(familyId, mealDate, mealType),
    ]);
    return this.buildSlot(members, records, mealDate, mealType, viewerId);
  }

  private buildSlot(
    members: MemberWithUser[],
    records: MealAttendanceRecord[],
    mealDate: string,
    mealType: MealType,
    viewerId: string,
  ): MealSlotAttendance {
    const byUser = new Map(
      records
        .filter((r) => r.mealType === mealType)
        .map((r) => [r.userId, r] as const),
    );

    const entries: MealAttendanceEntry[] = members.map((member) => {
      const { userId, role } = member.membership;
      const record = byUser.get(userId);
      // 大厨恒为 DINING，即使库中没有任何记录。
      const status: AttendanceDisplayStatus =
        role === 'CHEF'
          ? 'DINING'
          : (record?.status ?? 'UNCONFIRMED');
      return {
        userId,
        nickname: member.user.nickname,
        avatarUrl: member.user.avatarUrl ?? null,
        role: role as MemberRole,
        status,
        updatedAt:
          role === 'CHEF' || !record
            ? null
            : record.updatedAt.toISOString(),
      };
    });

    const diningCount = Math.max(
      1,
      entries.filter((e) => e.status === 'DINING').length,
    );
    const mine = entries.find((e) => e.userId === viewerId);

    return {
      mealDate,
      mealType,
      diningCount,
      myStatus: mine?.status ?? 'UNCONFIRMED',
      members: entries,
    };
  }

  /** 本餐存在未完结订单时，实时把人数同步为确认回家吃饭人数。 */
  private async syncActiveOrderDiners(
    familyId: string,
    mealDate: string,
    mealType: MealType,
    diningCount: number,
  ): Promise<void> {
    const order = await this.repos.mealOrders.findActiveBySlot(
      familyId,
      mealDate,
      mealType,
    );
    if (!order || !UNFINISHED_ORDER_STATUSES.has(order.status)) return;
    if (order.dinersCount === diningCount) return;
    await this.repos.mealOrders.updateMetadataAndWishes(
      familyId,
      order.id,
      { dinersCount: diningCount },
    );
  }
}
