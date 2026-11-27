/**
 * v2.0 餐次协同纯函数层（Mock 单机与真机共用同一套规则）。
 *
 * 为什么单独一个文件：store、mock-transport 各自有一份状态（一个在 zustand，
 * 一个在模块级 `world`），但它们对「综合开饭时间」「改不回家要撤哪些菜」的
 * 结论必须逐字一致，否则单机体验与线上会是两套行为。把判定全部收敛到这里的
 * 纯函数，两边只负责把结果写回自己的状态。
 *
 * 算法本体来自 `@eatzy/shared` 的 `computeServeTimePlan`（前后端同一份实现），
 * 这里只做「出勤成员 → 算法入参」的投影与订单改写。
 */
import {
  computeHouseholdDishCap,
  computeServeTimePlan,
  isDifferentRegion,
  isLongTermAwayFromChef,
  type AttendanceDisplayStatus,
  type DishCapMemberInput,
  type HouseholdDishCap,
  type MealAttendanceEntry,
  type MealOrder,
  type MealType,
  type MemberRole,
  type ServeTime,
  type ServeTimePlan,
  type SetMealAttendanceImpact,
} from '@eatzy/shared';

const SERVE_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * 演示家庭里大厨的默认期望开饭时间。
 * 没有它，单机一进 App「综合建议时间」永远是空的，用户看不到这一轮的核心能力；
 * 真后端由大厨自己在面板上定，这里只是给演示数据一个合理初值。
 */
export const DEFAULT_CHEF_SERVE_TIME: Record<MealType, ServeTime> = {
  BREAKFAST: '08:00',
  LUNCH: '12:00',
  DINNER: '18:30',
};

export function isServeTimeFormat(value: string): boolean {
  return SERVE_TIME_PATTERN.test(value);
}

/** 空计划：没人定时间时 UI 显示「还没人定」，而不是一行空白 */
export function emptyServeTimePlan(): ServeTimePlan {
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

/**
 * 出勤成员 → 综合建议计划。
 * 只算「确认回家吃」且「填了期望时间」的人：不回家的人的时间不该影响开饭。
 */
export function buildServeTimePlan(
  mealType: MealType,
  members: readonly MealAttendanceEntry[],
): ServeTimePlan {
  const entries = members
    .filter(
      (member): member is MealAttendanceEntry & { expectedServeTime: ServeTime } =>
        member.status === 'DINING' &&
        typeof member.expectedServeTime === 'string' &&
        isServeTimeFormat(member.expectedServeTime),
    )
    .map((member) => ({
      userId: member.userId,
      nickname: member.nickname,
      role: member.role,
      expectedServeTime: member.expectedServeTime,
    }));
  try {
    return computeServeTimePlan(mealType, entries);
  } catch {
    // 脏数据（历史缓存 / 手写 Mock）不该让整张卡片崩掉，退化成「还没人定」
    return emptyServeTimePlan();
  }
}

export function countDiningMembers(members: readonly MealAttendanceEntry[]): number {
  return Math.max(1, members.filter((member) => member.status === 'DINING').length);
}

/**
 * 把聚合计划写回订单。
 * `APPROVED`（以及已完结 / 已取消）**冻结时间**：大厨已经开火，改时间只会让锅里和牌面不一致，
 * 只同步「人数」这一项（人确实可能临时回不来）。
 */
export function syncOrderWithPlan(
  order: MealOrder,
  plan: ServeTimePlan,
  diningCount: number,
  stamp: string,
): MealOrder {
  const nextDiners = Math.max(1, diningCount);
  if (
    order.status === 'APPROVED' ||
    order.status === 'COMPLETED' ||
    order.status === 'CANCELLED'
  ) {
    if ((order.dinersCount ?? null) === nextDiners) {
      return order;
    }
    return { ...order, dinersCount: nextDiners };
  }
  const unchanged =
    (order.dinersCount ?? null) === nextDiners &&
    order.expectedServeTime === plan.suggestedServeTime;
  if (unchanged) {
    return order;
  }
  return {
    ...order,
    dinersCount: nextDiners,
    // v2.0：订单上的 expectedServeTime 退化为「服务端物化聚合值」，不再由用户直接编辑
    expectedServeTime: plan.suggestedServeTime,
    serveTimePlan: plan,
    version: order.version + 1,
    updatedAt: stamp,
  };
}

export interface WithdrawOutcome {
  order: MealOrder;
  impact: SetMealAttendanceImpact;
}

/**
 * 「改不回家」对订单的影响（与后端 O19 决策矩阵逐条对齐）：
 *
 * | 订单状态 | 菜 / 心愿 | 时间 | 人数 | 结果 |
 * |---|---|---|---|---|
 * | 无单 | — | — | — | 只改人 |
 * | OPEN | 删本人非 REJECTED 菜 + 未拒心愿 | 重算 | 同步 | 退空则自动取消 |
 * | LOCKED | **不动**（大厨已在备菜） | 重算 | 同步 | 菜保留，通知大厨 |
 * | APPROVED | **不动**（锅已下） | 冻结 | 同步 | 菜照做 |
 * | COMPLETED / CANCELLED | — | — | — | 调用方应先用 E4013 拦住 |
 */
export function withdrawMemberFromOrder(args: {
  order: MealOrder;
  userId: string;
  plan: ServeTimePlan;
  diningCount: number;
  stamp: string;
}): WithdrawOutcome {
  const { order, userId, plan, diningCount, stamp } = args;
  const impactBase = {
    orderId: order.id,
    withdrawnItemCount: 0,
    withdrawnItemNames: [] as string[],
    withdrawnWishCount: 0,
    orderCancelled: false,
    dishesKept: false,
    suggestedServeTime: plan.suggestedServeTime,
  } satisfies Omit<SetMealAttendanceImpact, 'orderStatus'>;

  if (order.status === 'LOCKED' || order.status === 'APPROVED') {
    return {
      order: syncOrderWithPlan(order, plan, diningCount, stamp),
      impact: {
        ...impactBase,
        orderStatus: order.status,
        dishesKept: true,
        // P2-9：APPROVED 时间已冻结，impact 里回报的「建议时间」必须与订单一致，
        // 否则前端拿到一个刚算出来、但服务端并不会写进订单的值，两边对不上。
        suggestedServeTime:
          order.status === 'APPROVED'
            ? order.expectedServeTime ?? null
            : plan.suggestedServeTime,
      },
    };
  }

  if (order.status !== 'OPEN') {
    return { order, impact: { ...impactBase, orderStatus: order.status } };
  }

  const isMineActive = (item: MealOrder['items'][number]): boolean =>
    item.requesterId === userId && item.status !== 'REJECTED';
  const withdrawnItems = order.items.filter(isMineActive);
  const keptItems = order.items.filter((item) => !isMineActive(item));

  const wishes = order.wishRequests ?? [];
  // 已驳回（DECLINED）的心愿留在单里当记录，其余本人心愿随人一起撤掉
  const keptWishes = wishes.filter(
    (wish) => wish.requesterId !== userId || wish.status === 'DECLINED',
  );
  const withdrawnWishCount = wishes.length - keptWishes.length;

  const activeItemCount = keptItems.filter((item) => item.status !== 'REJECTED').length;
  const activeWishCount = keptWishes.filter((wish) => wish.status !== 'DECLINED').length;

  if (activeItemCount === 0 && activeWishCount === 0) {
    // 退空必须自动取消：空 OPEN 单会占住餐次唯一槽位，别人既不能新建，大厨也没法开火
    const cancelled: MealOrder = {
      ...order,
      items: keptItems,
      wishRequests: keptWishes,
      status: 'CANCELLED',
      cancelledBy: userId,
      cancelledAt: stamp,
      cancelReason: '点菜的人都不回家吃了，这一单自动取消',
      dinersCount: Math.max(1, diningCount),
      version: order.version + 1,
      updatedAt: stamp,
    };
    return {
      order: cancelled,
      impact: {
        ...impactBase,
        orderStatus: 'CANCELLED',
        withdrawnItemCount: withdrawnItems.length,
        withdrawnItemNames: withdrawnItems.map((item) => item.dishName),
        withdrawnWishCount,
        orderCancelled: true,
      },
    };
  }

  // P2-11：这里**不**先 +1 再交给 syncOrderWithPlan（那会变成 +2）。
  // sync 只在「人数 / 聚合时间真的变了」时才 +1；菜被撤掉但人数与时间没变时
  // 它会原样返回，那种情况由下面自己补一次版本号。
  const modified: MealOrder = { ...order, items: keptItems, wishRequests: keptWishes };
  const synced = syncOrderWithPlan(modified, plan, diningCount, stamp);
  const next: MealOrder =
    synced === modified
      ? { ...modified, version: order.version + 1, updatedAt: stamp }
      : synced;

  return {
    order: next,
    impact: {
      ...impactBase,
      orderStatus: next.status,
      withdrawnItemCount: withdrawnItems.length,
      withdrawnItemNames: withdrawnItems.map((item) => item.dishName),
      withdrawnWishCount,
    },
  };
}

/**
 * 综合建议时间或「晚到留份」名单是否变了。
 *
 * v2.0 P2-10：O20 只在**聚合结果真的变了**时才落一条 `ORDER_SERVE_TIME_UPDATED`，
 * 否则每人改一次时间就发一条通知，大厨会被自己的家人刷屏。
 */
export function serveTimePlanChanged(
  previous: ServeTimePlan | null | undefined,
  next: ServeTimePlan,
): boolean {
  if ((previous?.suggestedServeTime ?? null) !== (next.suggestedServeTime ?? null)) {
    return true;
  }
  const fingerprint = (plan: ServeTimePlan | null | undefined): string =>
    (plan?.lateArrivals ?? [])
      .map((item) => `${item.userId}@${item.expectedServeTime}`)
      .sort()
      .join(',');
  return fingerprint(previous) !== fingerprint(next);
}

/**
 * 把服务端 / Mock 返回的 impact 翻成一句准确的中文。
 * 故意不复用「已标记不回家」这种笼统说法：用户最想知道的是「我的菜还在不在」。
 */
export function describeAttendanceImpact(impact: SetMealAttendanceImpact): string {
  if (impact.dishesKept) {
    return impact.orderStatus === 'APPROVED'
      ? '已标记不回家：大厨已开火，菜会照做；人数已更新'
      : '已标记不回家：菜已锁单会保留，已通知大厨调整';
  }
  if (impact.orderCancelled) {
    return '已标记不回家：这一单没人点了，已自动取消';
  }
  const parts: string[] = [];
  if (impact.withdrawnItemCount > 0) {
    parts.push(`撤掉 ${impact.withdrawnItemCount} 道菜`);
  }
  if (impact.withdrawnWishCount > 0) {
    parts.push(`${impact.withdrawnWishCount} 条心愿`);
  }
  if (parts.length === 0) {
    return '已标记不回家：本餐没有你的菜，人数已更新';
  }
  return `已标记不回家：${parts.join('、')}，已通知大厨`;
}

// ---------------------------------------------------------------- v2.3 异地 / 点菜上限

/**
 * 只要「算得出异地」的最小成员形状。
 * 故意不收窄成 `FamilyMember`：Mock 的 world、zustand 的 members、真机接口返回
 * 都是同一批字段，用结构类型才不会为了一个纯函数去造三份适配层。
 */
export interface RegionMemberLike {
  userId: string;
  role: MemberRole;
  lastRegion?: string | null;
  isAwayFromChef?: boolean;
  isLongTermAway?: boolean;
  awaySince?: string | null;
}

/**
 * 成员的三项异地字段（写进 `MealAttendanceEntry`）。
 *
 * `isLongTermAway` 优先用后端算好的值；缺失时按 shared 的 7 天阈值自行推算——
 * 否则 Mock 里「连续异地 14 天」的家人会被当成常住人口，点菜上限直接算错。
 * `isAwayFromChef` 同理：后端已下发就用它的，没有就拿两人城市交给 `isDifferentRegion` 比。
 */
export function memberRegionFields(
  member: RegionMemberLike,
  chefRegion?: string | null,
): {
  lastRegion: string | null;
  isAwayFromChef: boolean;
  isLongTermAway: boolean;
} {
  const isAwayFromChef =
    typeof member.isAwayFromChef === 'boolean'
      ? member.isAwayFromChef
      : isDifferentRegion(member.lastRegion, chefRegion);
  return {
    lastRegion: member.lastRegion ?? null,
    isAwayFromChef,
    isLongTermAway:
      typeof member.isLongTermAway === 'boolean'
        ? member.isLongTermAway
        : isLongTermAwayFromChef({ isAwayFromChef, awaySince: member.awaySince }),
  };
}

/**
 * 本餐点菜道数上限：把「成员 + 本餐表态」投影成 shared 的入参再算。
 * 前后端同一份 `computeHouseholdDishCap`，Mock 单机与线上不会出现两个上限。
 *
 * v2.4：`guestCount`（今日有客 +N）必须透传，否则「本餐上限将变为 X 道」的
 * 实时预览会和后端真正拦截的上限对不上。
 */
export function householdDishCap(
  members: readonly RegionMemberLike[],
  statusOf: (userId: string) => AttendanceDisplayStatus,
  chefRegion?: string | null,
  options?: { guestCount?: number },
): HouseholdDishCap {
  const entries: DishCapMemberInput[] = members.map((member) => ({
    userId: member.userId,
    role: member.role,
    status: statusOf(member.userId),
    isLongTermAway: memberRegionFields(member, chefRegion).isLongTermAway,
  }));
  return computeHouseholdDishCap(entries, { guestCount: options?.guestCount });
}

/**
 * 从已落库的出勤 slot 直接算上限（页面/组件最常用的一条路）。
 * 只看 slot 自己的成员行：slot 就是「这一餐谁在家」的唯一真相。
 */
export function slotDishCap(slot: {
  members: readonly (RegionMemberLike & { status: AttendanceDisplayStatus })[];
  /** v2.4 本餐访客数（0..12），与后端 `computeDishCapForSlot({ guestCount })` 同源 */
  guestCount?: number;
}): HouseholdDishCap {
  return householdDishCap(
    slot.members,
    (userId) => {
      const entry = slot.members.find((member) => member.userId === userId);
      return entry?.status ?? 'UNCONFIRMED';
    },
    slot.members.find((member) => member.role === 'CHEF')?.lastRegion ?? null,
    { guestCount: slot.guestCount ?? 0 },
  );
}

/**
 * 统一解析本餐点菜道数上限（store / mock-transport / 页面单源共用）。
 * 优先以 slot 成员行计算并显式补齐大厨地区；当 `vouchRequesterAsDining` 为真时，
 * 把下单者本人按 DINING 计（与后端 `computeDishCapForSlot.vouchAsDining` 完全对齐），
 * 避免长期异地成员回家首次下单被自己的配额锁死。
 */
export function resolveDishLimit(params: {
  members: readonly RegionMemberLike[];
  slot?: {
    dishLimit?: number;
    guestCount?: number;
    members: readonly (RegionMemberLike & { status: AttendanceDisplayStatus })[];
  } | null;
  requesterId?: string | null;
  vouchRequesterAsDining?: boolean;
  /**
   * v2.4：访客数的权威来源。大厨在浮层里刚把 +N 调大、O18 还没回包时，
   * 调用方传这个值就能立刻预览新上限；不传则用 slot 上的 guestCount。
   */
  guestCount?: number;
}): number {
  const { members, slot, requesterId, vouchRequesterAsDining = false } = params;
  if (!vouchRequesterAsDining && slot?.dishLimit !== undefined) {
    return slot.dishLimit;
  }
  const guestCount = params.guestCount ?? slot?.guestCount ?? 0;
  const sourceMembers = slot && slot.members.length > 0 ? slot.members : members;
  const chefRegion =
    sourceMembers.find((member) => member.role === 'CHEF')?.lastRegion ??
    members.find((member) => member.role === 'CHEF')?.lastRegion ??
    null;
  return householdDishCap(
    sourceMembers,
    (memberId) => {
      const entry = slot?.members.find((item) => item.userId === memberId);
      const baseStatus = entry?.status ?? 'UNCONFIRMED';
      if (
        vouchRequesterAsDining &&
        requesterId &&
        memberId === requesterId &&
        baseStatus !== 'DINING'
      ) {
        return 'DINING';
      }
      return baseStatus;
    },
    chefRegion,
    { guestCount },
  ).dishLimit;
}

/** 「我」在这餐的期望时间是否还没定（面板胶囊要显示「定时间」而不是空白） */
export function myExpectedServeTime(
  members: readonly MealAttendanceEntry[],
  userId: string | null,
): ServeTime | null {
  if (!userId) {
    return null;
  }
  const mine = members.find((member) => member.userId === userId);
  const value = mine?.expectedServeTime ?? null;
  return typeof value === 'string' && isServeTimeFormat(value) ? value : null;
}