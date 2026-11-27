import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  ERROR_CODES,
  MEAL_CUTOFF_TIMES,
  MEAL_TYPES,
  aggregateDietaryAlerts,
  computeServeTimePlan,
  isServeTimeWithinMealWindow,
  type AttendanceDisplayStatus,
  type AttendanceStatus,
  type DietaryAvoidTag,
  type MealAttendanceEntry,
  type MealAttendanceListResponse,
  type MealSlotAttendance,
  type MealType,
  type MemberRole,
  type ServeTimePlan,
  type SetMealAttendanceRequest,
  type SetMealAttendanceResponse,
  type SetServeTimeRequest,
  type SetServeTimeResponse,
} from '@eatzy/shared';
import { AppException } from '../common/app-exception';
import { CLOCK, type Clock } from '../common/clock';
import {
  describeFamilyAway,
  type MemberAwayStatus,
} from '../common/region.service';
import { isMealSlotEnded, toShanghaiSnapshot } from '../common/shanghai-time';
import {
  REPOSITORIES,
  type MealAttendanceRecord,
  type MealSlotSettingRecord,
  type MemberWithUser,
  type NewNotification,
  type Repositories,
} from '../db/repositories/ports';
import { RealtimeService } from '../realtime/realtime.service';
import { NotificationsService } from '../notifications/notifications.service';
import { computeDishCapForSlot } from './dish-cap';

/** 会同步 `dinersCount` 的「未完结订单」状态。 */
const UNFINISHED_ORDER_STATUSES = new Set(['OPEN', 'LOCKED', 'APPROVED']);

/** 餐次成员展示态：大厨恒 DINING，其余按记录或 UNCONFIRMED。 */
function membershipStatus(
  role: MemberRole,
  record: MealAttendanceRecord | undefined,
): AttendanceDisplayStatus {
  if (role === 'CHEF') return 'DINING';
  return record?.status ?? 'UNCONFIRMED';
}

/**
 * 实时统计本餐确认回家吃饭的人数。
 *
 * 大厨默认且恒为 DINING（无论是否落库）；食客仅在显式 `DINING` 时计入。
 * v2.4：叠加本餐访客数 `guestCount`（0..12），结果保底为 1，与
 * `MealSlotAttendanceSchema.diningCount` 的 `min(1)` 约束一致。
 */
export function countDiningMembers(
  members: MemberWithUser[],
  records: MealAttendanceRecord[],
  guestCount = 0,
): number {
  const statusByUser = new Map(records.map((r) => [r.userId, r.status]));
  let count = 0;
  for (const member of members) {
    const { role, userId } = member.membership;
    if (role === 'CHEF' || statusByUser.get(userId) === 'DINING') {
      count += 1;
    }
  }
  const guests = Number.isFinite(guestCount)
    ? Math.max(0, Math.floor(guestCount))
    : 0;
  return Math.max(1, count + guests);
}

/**
 * v2.0：由本餐全部「DINING 且有期望时间」的成员（含大厨）计算综合开饭时间。
 * 复用 `@eatzy/shared` 的纯函数，前后端 / Mock 单机模式共用同一算法。
 */
export function buildServeTimePlanForSlot(
  members: MemberWithUser[],
  records: MealAttendanceRecord[],
  mealType: MealType,
): ServeTimePlan {
  const byUser = new Map(
    records
      .filter((r) => r.mealType === mealType)
      .map((r) => [r.userId, r] as const),
  );
  const entries: {
    userId: string;
    nickname: string;
    role: MemberRole;
    expectedServeTime: string;
  }[] = [];
  for (const member of members) {
    const { userId, role } = member.membership;
    const record = byUser.get(userId);
    const status = membershipStatus(role as MemberRole, record);
    if (status !== 'DINING') continue;
    const expectedServeTime = record?.expectedServeTime ?? null;
    if (!expectedServeTime) continue;
    entries.push({
      userId,
      nickname: member.user.nickname,
      role: role as MemberRole,
      expectedServeTime,
    });
  }
  return computeServeTimePlan(mealType, entries);
}

/** 期望时间窗口校验（非 null 才校验）→ 越界 E4012。 */
function assertServeTimeWithinWindow(
  mealType: MealType,
  expectedServeTime: string | null | undefined,
): void {
  if (expectedServeTime === null || expectedServeTime === undefined) return;
  if (!isServeTimeWithinMealWindow(mealType, expectedServeTime)) {
    throw new AppException(ERROR_CODES.ORDER_SERVE_TIME_OUT_OF_WINDOW, undefined, {
      mealType,
      expectedServeTime,
    });
  }
}

/**
 * v1.8 / v2.0 餐次就餐确认（O18 / O19 / O20）。
 *
 * - 大厨默认吃饭，不可改为 NOT_DINING，但可写自己的期望时间；
 * - 食客可切换 DINING / NOT_DINING，未表态即 UNCONFIRMED；
 * - 改 NOT_DINING 在 `OPEN` 单上自动退菜，退空自动取消（详见 §5.2）；
 * - 每次变更实时同步本餐未完结订单的 `dinersCount` / 综合时间并广播 WS。
 */
@Injectable()
export class MealAttendanceService {
  private readonly notifications: NotificationsService;

  constructor(
    @Inject(REPOSITORIES) private readonly repos: Repositories,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly realtime: RealtimeService,
    @Optional() notifications?: NotificationsService,
  ) {
    // 单测里直接 new 时可不注入通知服务，回退到仅基于当前仓库的实例（无 push）。
    this.notifications =
      notifications ?? new NotificationsService(this.repos, this.realtime, this.clock);
  }

  /** O18：某日三餐的成员就餐确认看板（含每人的期望时间与综合计划）。 */
  async list(input: {
    familyId: string;
    userId: string;
    date?: string;
  }): Promise<MealAttendanceListResponse> {
    const date = input.date ?? toShanghaiSnapshot(this.clock.now()).today;
    const [members, records, settings] = await Promise.all([
      this.repos.familyMembers.listActive(input.familyId),
      this.repos.mealAttendances.listByDate(input.familyId, date),
      this.repos.mealSlotSettings.listByDate(input.familyId, date),
    ]);
    const settingByType = new Map(settings.map((s) => [s.mealType, s]));
    const slots = MEAL_TYPES.map((mealType) =>
      this.buildSlot(
        members,
        records,
        date,
        mealType,
        input.userId,
        settingByType.get(mealType) ?? null,
      ),
    );
    return { date, slots };
  }

  /** O19：设置当前用户在某餐次是否回家吃饭（事务 + 餐次锁 + 自动退菜）。 */
  async setAttendance(input: {
    familyId: string;
    userId: string;
    userName: string;
    body: SetMealAttendanceRequest;
  }): Promise<SetMealAttendanceResponse> {
    const { familyId, userId, userName, body } = input;
    const membership = await this.repos.familyMembers.findMembership(
      familyId,
      userId,
    );
    if (!membership || membership.status !== 'active') {
      throw new AppException(ERROR_CODES.FAMILY_NOT_MEMBER);
    }
    const isChef = membership.role === 'CHEF';
    // 大厨默认吃饭：忽略降级请求，恒 DINING。
    const effectiveStatus: AttendanceStatus = isChef ? 'DINING' : body.status;

    // v2.3 异地拦截（E4017）：食客当前与大厨异地时只允许「我回家吃」（DINING），
    // 不允许选「这顿不回」——否则长期异地成员会长期占着「不回」把常住额度锁死。
    if (!isChef && body.status === 'NOT_DINING') {
      await this.assertNotAwayWhenDeclining(familyId, userId);
    }

    // 期望时间窗口校验（非 null 才校验）。
    if (effectiveStatus === 'DINING') {
      assertServeTimeWithinWindow(body.mealType, body.expectedServeTime);
    }

    const now = this.clock.now();

    const txResult = await this.repos.transaction(async (tx) => {
      await tx.mealOrders.slotLock(familyId, body.mealDate, body.mealType);

      // 事务内重读成员 + 餐次是否已结束。
      const freshMembership = await tx.familyMembers.findMembership(
        familyId,
        userId,
      );
      if (!freshMembership || freshMembership.status !== 'active') {
        throw new AppException(ERROR_CODES.FAMILY_NOT_MEMBER);
      }
      // v2.4：本餐已标记外出聚餐 → 不再接受「是否回家吃饭」的写入（E4018）。
      const slotSetting = await tx.mealSlotSettings.findBySlot(
        familyId,
        body.mealDate,
        body.mealType,
      );
      if (slotSetting?.dineOut) {
        throw new AppException(ERROR_CODES.ORDER_SLOT_DINE_OUT, undefined, {
          mealDate: body.mealDate,
          mealType: body.mealType,
        });
      }
      if (
        isMealSlotEnded(
          body.mealDate,
          MEAL_CUTOFF_TIMES[body.mealType],
          now,
        )
      ) {
        throw new AppException(ERROR_CODES.MEAL_ATTENDANCE_CLOSED);
      }

      // 先读本餐订单：已 COMPLETED 的餐次已收尾，禁止再改是否回家（docs/06 §5.1 → E4013）。
      const order = await tx.mealOrders.findActiveBySlot(
        familyId,
        body.mealDate,
        body.mealType,
      );
      if (order?.status === 'COMPLETED') {
        throw new AppException(ERROR_CODES.MEAL_ATTENDANCE_CLOSED);
      }

      // ① UPSERT 本人 attendance。
      if (effectiveStatus === 'NOT_DINING') {
        await tx.mealAttendances.upsert({
          familyId,
          mealDate: body.mealDate,
          mealType: body.mealType,
          userId,
          status: 'NOT_DINING',
          expectedServeTime: null,
          now,
        });
      } else {
        const existing = await tx.mealAttendances.findBySlotAndUser(
          familyId,
          body.mealDate,
          body.mealType,
          userId,
        );
        await tx.mealAttendances.upsert({
          familyId,
          mealDate: body.mealDate,
          mealType: body.mealType,
          userId,
          status: 'DINING',
          // undefined → 保留；null / 值 → 覆盖。
          expectedServeTime:
            body.expectedServeTime !== undefined
              ? body.expectedServeTime
              : (existing?.expectedServeTime ?? null),
          now,
        });
      }

      // ② 按订单状态处置（order 已在上方锁内读取）。
      const snapshot = await this.loadSlotSnapshot(
        tx,
        familyId,
        body.mealDate,
        body.mealType,
      );

      const impact = {
        orderId: order?.id ?? null,
        orderStatus: order?.status ?? null,
        withdrawnItemCount: 0,
        withdrawnItemNames: [] as string[],
        withdrawnWishCount: 0,
        orderCancelled: false,
        dishesKept: false,
        suggestedServeTime: snapshot.plan.suggestedServeTime,
      };
      let affected = false;
      const notificationRows: NewNotification[] = [];

      if (order && UNFINISHED_ORDER_STATUSES.has(order.status)) {
        const status = order.status;
        if (effectiveStatus === 'NOT_DINING' && status === 'OPEN') {
          const removed = await tx.orderItems.deleteActiveByRequester(
            order.id,
            userId,
          );
          impact.withdrawnItemCount = removed.length;
          impact.withdrawnItemNames = removed.map((r) => r.dishName);

          const fresh =
            (await tx.mealOrders.findByIdInFamily(familyId, order.id)) ??
            order;
          const withdrawnWishes = fresh.wishRequests.filter(
            (w) => w.requesterId === userId && w.status !== 'DECLINED',
          );
          impact.withdrawnWishCount = withdrawnWishes.length;
          const keptWishes = fresh.wishRequests.filter(
            (w) => w.requesterId !== userId || w.status === 'DECLINED',
          );

          const remainingItems = await tx.orderItems.listForOrder(order.id);
          const nonRejected = remainingItems.filter(
            (i) => i.status !== 'REJECTED',
          ).length;
          const activeWishes = keptWishes.filter(
            (w) => w.status !== 'DECLINED',
          ).length;

          if (nonRejected === 0 && activeWishes === 0) {
            const cancelled = await tx.mealOrders.transition(
              familyId,
              order.id,
              {
                from: 'OPEN',
                to: 'CANCELLED',
                version: fresh.version,
                cancelledBy: userId,
                cancelledAt: now,
                cancelReason: '点菜的人都不回家吃了，这一单自动取消',
              },
            );
            impact.orderCancelled = cancelled !== null;
            if (cancelled) impact.orderStatus = 'CANCELLED';
            impact.suggestedServeTime = snapshot.plan.suggestedServeTime;
          } else {
            await tx.mealOrders.updateMetadataAndWishes(familyId, order.id, {
              wishRequests: keptWishes,
              dinersCount: snapshot.diningCount,
              expectedServeTime: snapshot.plan.suggestedServeTime,
            });
            impact.suggestedServeTime = snapshot.plan.suggestedServeTime;
          }
          affected =
            removed.length > 0 ||
            withdrawnWishes.length > 0 ||
            impact.orderCancelled;
        } else if (effectiveStatus === 'NOT_DINING' && status === 'LOCKED') {
          impact.dishesKept = true;
          await tx.mealOrders.updateMetadataAndWishes(familyId, order.id, {
            dinersCount: snapshot.diningCount,
            expectedServeTime: snapshot.plan.suggestedServeTime,
          });
          impact.suggestedServeTime = snapshot.plan.suggestedServeTime;
          affected = true;
        } else if (effectiveStatus === 'NOT_DINING' && status === 'APPROVED') {
          impact.dishesKept = true;
          // 冻结时间：只更新人数。
          await tx.mealOrders.updateMetadataAndWishes(familyId, order.id, {
            dinersCount: snapshot.diningCount,
          });
          impact.suggestedServeTime = order.expectedServeTime;
          affected = true;
        } else {
          // 切回 DINING：重算人数与综合时间（APPROVED 冻结时间）。
          if (status === 'APPROVED') {
            await tx.mealOrders.updateMetadataAndWishes(familyId, order.id, {
              dinersCount: snapshot.diningCount,
            });
            impact.suggestedServeTime = order.expectedServeTime;
          } else {
            await tx.mealOrders.updateMetadataAndWishes(familyId, order.id, {
              dinersCount: snapshot.diningCount,
              expectedServeTime: snapshot.plan.suggestedServeTime,
            });
            impact.suggestedServeTime = snapshot.plan.suggestedServeTime;
          }
        }

        // ③ 站内通知（事务内写库；提交后广播）。
        if (effectiveStatus === 'NOT_DINING' && affected) {
          const chef = await tx.familyMembers.findActiveChef(familyId);
          if (chef && chef.membership.userId !== userId) {
            const parts: string[] = [];
            if (impact.withdrawnItemCount > 0) {
              parts.push(
                `撤了 ${impact.withdrawnItemCount} 道菜（${impact.withdrawnItemNames.join('、')}）`,
              );
            }
            if (impact.withdrawnWishCount > 0) {
              parts.push(`撤了 ${impact.withdrawnWishCount} 条心愿`);
            }
            const detailText =
              parts.length > 0 ? parts.join('，') : '菜已锁单会保留';
            notificationRows.push({
              familyId,
              recipientUserId: chef.membership.userId,
              type: 'ORDER_ATTENDANCE_WITHDRAWN',
              title: `${userName} 不回家吃饭了`,
              body: `${detailText}${
                impact.orderCancelled ? '；这一单空了已自动取消' : '；请留意调整'
              }`,
              orderId: order.id,
              mealDate: body.mealDate,
              mealType: body.mealType,
              payload: {
                withdrawnItemNames: impact.withdrawnItemNames,
                orderCancelled: impact.orderCancelled,
                dishesKept: impact.dishesKept,
              },
            });
          }
          if (impact.orderCancelled) {
            const members = await tx.familyMembers.listActive(familyId);
            for (const m of members) {
              if (m.membership.userId === userId) continue;
              notificationRows.push({
                familyId,
                recipientUserId: m.membership.userId,
                type: 'ORDER_CANCELLED',
                title: '订单已自动取消',
                body: `${userName} 不回家吃饭，这一餐的订单已自动取消`,
                orderId: order.id,
                mealDate: body.mealDate,
                mealType: body.mealType,
              });
            }
          }
        }
      }

      const records = await this.notifications.record(tx, notificationRows);
      return { impact, records, diningCount: snapshot.diningCount, plan: snapshot.plan };
    });

    const slot = await this.buildSlotForSlot(
      familyId,
      body.mealDate,
      body.mealType,
      userId,
    );

    // 事务提交后：既有事件 → 撤回事件 → 取消事件 → 通知广播。
    this.realtime.mealAttendanceUpdated(familyId, {
      mealDate: body.mealDate,
      mealType: body.mealType,
      userId,
      userName,
      status: effectiveStatus,
      diningCount: slot.diningCount,
      suggestedServeTime: slot.suggestedServeTime ?? null,
    });

    if (
      txResult.impact.orderId &&
      effectiveStatus === 'NOT_DINING' &&
      (txResult.impact.withdrawnItemCount > 0 ||
        txResult.impact.withdrawnWishCount > 0 ||
        txResult.impact.orderCancelled ||
        txResult.impact.dishesKept)
    ) {
      this.realtime.orderAttendanceWithdrawn(familyId, {
        orderId: txResult.impact.orderId,
        mealDate: body.mealDate,
        mealType: body.mealType,
        userId,
        userName,
        withdrawnItemNames: txResult.impact.withdrawnItemNames,
        withdrawnWishCount: txResult.impact.withdrawnWishCount,
        orderCancelled: txResult.impact.orderCancelled,
        dishesKept: txResult.impact.dishesKept,
        suggestedServeTime: txResult.impact.suggestedServeTime,
      });
    }
    if (txResult.impact.orderCancelled && txResult.impact.orderId) {
      this.realtime.orderCancelled(familyId, {
        orderId: txResult.impact.orderId,
        byName: userName,
        reason: '点菜的人都不回家吃了，这一单自动取消',
      });
    }
    await this.notifications.broadcast(txResult.records);

    return { slot, impact: txResult.impact };
  }

  /** O20：设置当前用户在某餐次的个人期望开饭时间。 */
  async setServeTime(input: {
    familyId: string;
    userId: string;
    userName: string;
    body: SetServeTimeRequest;
  }): Promise<SetServeTimeResponse> {
    const { familyId, userId, userName, body } = input;
    const membership = await this.repos.familyMembers.findMembership(
      familyId,
      userId,
    );
    if (!membership || membership.status !== 'active') {
      throw new AppException(ERROR_CODES.FAMILY_NOT_MEMBER);
    }
    const isChef = membership.role === 'CHEF';
    assertServeTimeWithinWindow(body.mealType, body.expectedServeTime);

    const now = this.clock.now();

    const txResult = await this.repos.transaction(async (tx) => {
      await tx.mealOrders.slotLock(familyId, body.mealDate, body.mealType);

      // v2.4：本餐已外出聚餐 → 期望开饭时间无意义（E4018）。
      const slotSetting = await tx.mealSlotSettings.findBySlot(
        familyId,
        body.mealDate,
        body.mealType,
      );
      if (slotSetting?.dineOut) {
        throw new AppException(ERROR_CODES.ORDER_SLOT_DINE_OUT, undefined, {
          mealDate: body.mealDate,
          mealType: body.mealType,
        });
      }

      if (
        isMealSlotEnded(body.mealDate, MEAL_CUTOFF_TIMES[body.mealType], now)
      ) {
        throw new AppException(ERROR_CODES.MEAL_ATTENDANCE_CLOSED);
      }

      const order = await tx.mealOrders.findActiveBySlot(
        familyId,
        body.mealDate,
        body.mealType,
      );
      if (order?.status === 'COMPLETED') {
        throw new AppException(ERROR_CODES.MEAL_ATTENDANCE_CLOSED);
      }
      if (order && order.status === 'APPROVED') {
        throw new AppException(ERROR_CODES.ORDER_SERVE_TIME_LOCKED);
      }

      if (!isChef) {
        const record = await tx.mealAttendances.findBySlotAndUser(
          familyId,
          body.mealDate,
          body.mealType,
          userId,
        );
        if (!record || record.status !== 'DINING') {
          throw new AppException(ERROR_CODES.ORDER_DINER_NOT_ATTENDING);
        }
      }

      // 记录变更前的计划，用于判断是否需要落通知。
      const before = await this.loadSlotSnapshot(
        tx,
        familyId,
        body.mealDate,
        body.mealType,
      );

      if (isChef) {
        // 大厨允许写自己的期望时间，自动维持 DINING。
        await tx.mealAttendances.upsert({
          familyId,
          mealDate: body.mealDate,
          mealType: body.mealType,
          userId,
          status: 'DINING',
          expectedServeTime: body.expectedServeTime,
          now,
        });
      } else {
        const updated = await tx.mealAttendances.updateExpectedServeTime({
          familyId,
          mealDate: body.mealDate,
          mealType: body.mealType,
          userId,
          expectedServeTime: body.expectedServeTime,
          now,
        });
        if (!updated) {
          // 兜底：行缺失则补建为 DINING。
          await tx.mealAttendances.upsert({
            familyId,
            mealDate: body.mealDate,
            mealType: body.mealType,
            userId,
            status: 'DINING',
            expectedServeTime: body.expectedServeTime,
            now,
          });
        }
      }

      const after = await this.loadSlotSnapshot(
        tx,
        familyId,
        body.mealDate,
        body.mealType,
      );

      // 同步活跃订单的综合时间（OPEN / LOCKED；APPROVED 已在上方拦截）。
      if (order && (order.status === 'OPEN' || order.status === 'LOCKED')) {
        await tx.mealOrders.updateMetadataAndWishes(familyId, order.id, {
          expectedServeTime: after.plan.suggestedServeTime,
        });
      }

      // 仅当建议时间或晚到名单变化时落通知。
      const suggestedChanged =
        before.plan.suggestedServeTime !== after.plan.suggestedServeTime;
      const lateChanged = !sameLateArrivalSet(
        before.plan,
        after.plan,
      );

      const notificationRows: NewNotification[] = [];
      if ((suggestedChanged || lateChanged) && order) {
        const recipients = isChef
          ? (await tx.familyMembers.listActive(familyId))
              .filter(
                (m) =>
                  m.membership.role === 'DINER' &&
                  m.membership.userId !== userId,
              )
              .map((m) => m.membership.userId)
          : await this.chefRecipient(tx, familyId, userId);
        const timeText = after.plan.suggestedServeTime ?? '待定';
        for (const recipientUserId of recipients) {
          notificationRows.push({
            familyId,
            recipientUserId,
            type: 'ORDER_SERVE_TIME_UPDATED',
            title: '建议开饭时间更新了',
            body: `${userName} 调整了期望时间，综合建议开饭时间：${timeText}`,
            orderId: order.id,
            mealDate: body.mealDate,
            mealType: body.mealType,
            payload: {
              suggestedServeTime: after.plan.suggestedServeTime,
              lateArrivals: after.plan.lateArrivals,
            },
          });
        }
      }

      const records = await this.notifications.record(tx, notificationRows);
      return {
        orderId: order?.id ?? null,
        suggestedServeTime: after.plan.suggestedServeTime,
        diningCount: after.diningCount,
        records,
      };
    });

    const slot = await this.buildSlotForSlot(
      familyId,
      body.mealDate,
      body.mealType,
      userId,
    );
    this.realtime.mealAttendanceUpdated(familyId, {
      mealDate: body.mealDate,
      mealType: body.mealType,
      userId,
      userName,
      status: 'DINING',
      diningCount: slot.diningCount,
      suggestedServeTime: slot.suggestedServeTime ?? null,
    });
    await this.notifications.broadcast(txResult.records);

    return {
      slot,
      orderId: txResult.orderId,
      suggestedServeTime: txResult.suggestedServeTime,
    };
  }

  // ============ 内部 ============
  /**
   * v2.3：异地食客不能选「这顿不回」（E4017）。
   *
   * 读取家庭当前大厨城市，与本成员城市比对：
   * - 任一方未采集到城市 → 不判异地（放行，绝不误杀）；
   * - 明确异地 → 抛 `MEAL_ATTENDANCE_AWAY_ONLY_DINING`。
   */
  private async assertNotAwayWhenDeclining(
    familyId: string,
    userId: string,
  ): Promise<void> {
    const members = await this.repos.familyMembers.listActive(familyId);
    const away = describeFamilyAway(members, this.clock.now().getTime());
    if (away.get(userId)?.isAwayFromChef) {
      throw new AppException(ERROR_CODES.MEAL_ATTENDANCE_AWAY_ONLY_DINING);
    }
  }

  private async chefRecipient(
    tx: Repositories,
    familyId: string,
    excludeUserId: string,
  ): Promise<string[]> {
    const chef = await tx.familyMembers.findActiveChef(familyId);
    if (!chef || chef.membership.userId === excludeUserId) return [];
    return [chef.membership.userId];
  }

  private async loadSlotSnapshot(
    tx: Repositories,
    familyId: string,
    mealDate: string,
    mealType: MealType,
  ): Promise<{
    members: MemberWithUser[];
    records: MealAttendanceRecord[];
    setting: MealSlotSettingRecord | null;
    plan: ServeTimePlan;
    diningCount: number;
  }> {
    const [members, records, setting] = await Promise.all([
      tx.familyMembers.listActive(familyId),
      tx.mealAttendances.listBySlot(familyId, mealDate, mealType),
      tx.mealSlotSettings.findBySlot(familyId, mealDate, mealType),
    ]);
    return {
      members,
      records,
      setting,
      plan: buildServeTimePlanForSlot(members, records, mealType),
      diningCount: countDiningMembers(
        members,
        records,
        setting?.guestCount ?? 0,
      ),
    };
  }

  private async buildSlotForSlot(
    familyId: string,
    mealDate: string,
    mealType: MealType,
    viewerId: string,
  ): Promise<MealSlotAttendance> {
    const [members, records, setting] = await Promise.all([
      this.repos.familyMembers.listActive(familyId),
      this.repos.mealAttendances.listBySlot(familyId, mealDate, mealType),
      this.repos.mealSlotSettings.findBySlot(familyId, mealDate, mealType),
    ]);
    return this.buildSlot(members, records, mealDate, mealType, viewerId, setting);
  }

  private buildSlot(
    members: MemberWithUser[],
    records: MealAttendanceRecord[],
    mealDate: string,
    mealType: MealType,
    viewerId: string,
    setting: MealSlotSettingRecord | null = null,
  ): MealSlotAttendance {
    const byUser = new Map(
      records
        .filter((r) => r.mealType === mealType)
        .map((r) => [r.userId, r] as const),
    );

    const nowMs = this.clock.now().getTime();
    const away = describeFamilyAway(members, nowMs);
    const entries: MealAttendanceEntry[] = members.map((member) => {
      const { userId, role } = member.membership;
      const record = byUser.get(userId);
      const status = membershipStatus(role as MemberRole, record);
      const awayState = away.get(userId);
      return {
        userId,
        nickname: member.user.nickname,
        avatarUrl: member.user.avatarUrl ?? null,
        role: role as MemberRole,
        status,
        // 大厨也可有期望时间；NOT_DINING 恒 null。
        expectedServeTime:
          status === 'DINING' ? (record?.expectedServeTime ?? null) : null,
        // v2.3 异地展示态（脱敏城市，不含 IP）
        lastRegion: awayState?.lastRegion ?? null,
        isAwayFromChef: awayState?.isAwayFromChef ?? false,
        isLongTermAway: awayState?.isLongTermAway ?? false,
        // v2.4 忌口档案（家庭内可见；聚合只统计 DINING）
        dietaryAvoidTags: [
          ...(member.user.dietaryAvoidTags ?? []),
        ] as DietaryAvoidTag[],
        dietaryNote: member.user.dietaryNote ?? null,
        updatedAt:
          role === 'CHEF' || !record ? null : record.updatedAt.toISOString(),
      };
    });

    const guestCount = setting?.guestCount ?? 0;
    // 本餐次记录：`records` 可能含同日其他餐次，计数/上限必须只看本餐。
    const slotRecords = [...byUser.values()];
    const diningCount = countDiningMembers(members, slotRecords, guestCount);
    const mine = entries.find((e) => e.userId === viewerId);
    const plan = buildServeTimePlanForSlot(members, records, mealType);

    // v2.3/v2.4：本餐整单道数上限（常住人数 + 临时回家异地人数 + 访客数）。
    const { cap } = computeDishCapForSlot({
      members,
      records: slotRecords,
      nowMs,
      guestCount,
    });
    const myAway = away.get(viewerId);

    // v2.4：仅本餐确认回家（DINING）成员的忌口参与厨房提醒汇总。
    const dietaryAlerts = aggregateDietaryAlerts(
      entries.map((entry) => ({
        status: entry.status,
        dietaryAvoidTags: entry.dietaryAvoidTags,
        dietaryNote: entry.dietaryNote,
      })),
    );

    return {
      mealDate,
      mealType,
      diningCount,
      myStatus: mine?.status ?? 'UNCONFIRMED',
      myIsAwayFromChef: myAway?.isAwayFromChef ?? false,
      residentCount: cap.residentCount,
      dishLimit: cap.dishLimit,
      // v2.4 外出聚餐（与订单元数据并列，前端据此隐藏点菜/RSVP）
      dineOut: setting?.dineOut ?? false,
      venueName: setting?.venueName ?? null,
      dineOutNote: setting?.dineOutNote ?? null,
      guestCount,
      dietaryAlerts,
      suggestedServeTime: plan.suggestedServeTime,
      serveTimePlan: plan,
      members: entries,
    };
  }
}

/** 比较两份计划的「晚到名单」是否一致（按 userId 集合）。 */
function sameLateArrivalSet(a: ServeTimePlan, b: ServeTimePlan): boolean {
  const setA = new Set(a.lateArrivals.map((p) => p.userId));
  const setB = new Set(b.lateArrivals.map((p) => p.userId));
  if (setA.size !== setB.size) return false;
  for (const id of setA) if (!setB.has(id)) return false;
  return true;
}
