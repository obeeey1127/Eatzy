import { describe, expect, it, vi } from 'vitest';
import {
  ERROR_CODES,
  MEAL_TYPE_LABELS,
  type MealType,
  type UpdateMealSlotSettingRequest,
} from '@eatzy/shared';
import { createHarness, type TestHarness } from '../../test-support/harness';
import { AppException } from '../../common/app-exception';
import type { NotificationRecord } from '../../db/repositories/ports';

const PASSWORD = 'correct horse battery';
const DATE = '2026-12-01';
/** 上海时间 10:00（UTC 02:00）：早/午/晚均未过截单。 */
const NOW = new Date('2026-12-01T02:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

interface Seeded {
  h: TestHarness;
  chef: { user: { id: string } };
  diner: { user: { id: string } };
  familyId: string;
}

async function expectAppError(
  fn: () => Promise<unknown>,
  code: string,
): Promise<AppException> {
  try {
    await fn();
  } catch (err) {
    expect(err).toBeInstanceOf(AppException);
    expect((err as AppException).code).toBe(code);
    return err as AppException;
  }
  throw new Error(`expected AppException ${code}, nothing thrown`);
}

async function seed(): Promise<Seeded> {
  const h = createHarness();
  h.clock.set(NOW);
  const chef = await h.auth.register({
    email: 'chef@example.com',
    password: PASSWORD,
    nickname: '大厨',
  });
  const diner = await h.auth.register({
    email: 'diner@example.com',
    password: PASSWORD,
    nickname: '食客',
  });
  const family = await h.family.createFamily({
    userId: chef.user.id,
    name: '我家',
  });
  await h.repos.familyMembers.addOrReactivate({
    familyId: family.id,
    userId: diner.user.id,
    role: 'DINER',
  });
  return { h, chef, diner, familyId: family.id };
}

async function makeDishes(
  h: TestHarness,
  familyId: string,
  chefId: string,
  names: string[],
): Promise<string[]> {
  const ids: string[] = [];
  for (const name of names) {
    const dish = await h.dishes.create({
      familyId,
      userId: chefId,
      userName: '大厨',
      body: {
        name,
        category: 'MEAT',
        status: 'CAN_COOK',
        externalLinks: [],
        ingredients: [],
      },
    });
    ids.push(dish.id);
  }
  return ids;
}

function setSlot(
  s: Seeded,
  body: Partial<UpdateMealSlotSettingRequest> & {
    mealType?: MealType;
    mealDate?: string;
  },
) {
  return s.h.mealSlots.setSlot({
    familyId: s.familyId,
    userId: s.chef.user.id,
    userName: '大厨',
    body: {
      mealDate: DATE,
      mealType: 'DINNER',
      ...body,
    } as UpdateMealSlotSettingRequest,
  });
}

/** 以食客身份下单一道菜（前置 DINING），返回 orderId。 */
async function placeOrder(s: Seeded, mealType: MealType = 'DINNER') {
  const [dishId] = await makeDishes(s.h, s.familyId, s.chef.user.id, ['红烧排骨']);
  await s.h.attendance.setAttendance({
    familyId: s.familyId,
    userId: s.diner.user.id,
    userName: '食客',
    body: { mealDate: DATE, mealType, status: 'DINING' },
  });
  const res = await s.h.orders.createOrAppend({
    familyId: s.familyId,
    userId: s.diner.user.id,
    userName: '食客',
    body: {
      mealDate: DATE,
      mealType,
      items: [{ dishId: dishId!, quantity: 1 }],
    },
  });
  return res.orderId;
}

async function advanceToOrderStatus(
  s: Seeded,
  orderId: string,
  status: 'OPEN' | 'LOCKED' | 'APPROVED' | 'COMPLETED' | 'CANCELLED',
) {
  if (status === 'OPEN') return;
  if (status === 'CANCELLED') {
    await s.h.orders.cancel({
      familyId: s.familyId,
      orderId,
      chefId: s.chef.user.id,
      chefName: '大厨',
      reason: '临时有变',
    });
    return;
  }
  // 锁单要求先处理完所有待审批菜品。
  const detail = await s.h.orders.detail(s.familyId, orderId);
  for (const item of detail.items.filter((i) => i.status === 'PENDING')) {
    await s.h.orders.decideItem({
      familyId: s.familyId,
      chefId: s.chef.user.id,
      chefName: '大厨',
      orderId,
      itemId: item.id,
      body: { action: 'CONFIRM' },
    });
  }
  await s.h.orders.lock({
    familyId: s.familyId,
    chefId: s.chef.user.id,
    chefName: '大厨',
    orderId,
  });
  if (status === 'LOCKED') return;
  await s.h.orders.approve({
    familyId: s.familyId,
    chefId: s.chef.user.id,
    orderId,
  });
  if (status === 'APPROVED') return;
  await s.h.orders.complete({
    familyId: s.familyId,
    chefId: s.chef.user.id,
    chefName: '大厨',
    orderId,
  });
}

async function noticesOf(
  h: TestHarness,
  userId: string,
): Promise<NotificationRecord[]> {
  const res = await h.repos.notifications.listByRecipient({
    recipientUserId: userId,
    limit: 100,
  });
  return res.items;
}

// =====================================================================
// O23：单餐次设置 · 外出 vs 订单状态矩阵（docs §4.1）
// =====================================================================

describe('v2.4 O23 外出 vs 订单状态矩阵', () => {
  it('无订单：可直接标记外出，设置携带操作者与时间', async () => {
    const s = await seed();
    const res = await setSlot(s, {
      dineOut: true,
      venueName: ' 海底捞 ',
      dineOutNote: ' 早点去 ',
    });
    expect(res.setting).toMatchObject({
      mealDate: DATE,
      mealType: 'DINNER',
      dineOut: true,
      venueName: '海底捞',
      dineOutNote: '早点去',
      guestCount: 0,
      dineOutSetBy: s.chef.user.id,
      dineOutSetByName: '大厨',
    });
    expect(res.setting.dineOutSetAt).not.toBeNull();
    expect(res.cancelledOrderId).toBeNull();
  });

  it('OPEN 未确认 → E4020；确认后同事务取消订单并通知家人', async () => {
    const s = await seed();
    const orderId = await placeOrder(s);

    await expectAppError(
      () => setSlot(s, { dineOut: true }),
      ERROR_CODES.MEAL_SLOT_DINE_OUT_CONFIRM_REQUIRED,
    );
    expect((await s.h.orders.detail(s.familyId, orderId)).status).toBe('OPEN');

    const res = await setSlot(s, { dineOut: true, confirmCancelExisting: true });
    expect(res.cancelledOrderId).toBe(orderId);
    expect((await s.h.orders.detail(s.familyId, orderId)).status).toBe(
      'CANCELLED',
    );
    const dinerNotices = await noticesOf(s.h, s.diner.user.id);
    expect(dinerNotices.some((n) => n.type === 'ORDER_CANCELLED')).toBe(true);
  });

  it('LOCKED 未确认 → E4020；确认后取消', async () => {
    const s = await seed();
    const orderId = await placeOrder(s);
    await advanceToOrderStatus(s, orderId, 'LOCKED');

    await expectAppError(
      () => setSlot(s, { dineOut: true }),
      ERROR_CODES.MEAL_SLOT_DINE_OUT_CONFIRM_REQUIRED,
    );
    const res = await setSlot(s, { dineOut: true, confirmCancelExisting: true });
    expect(res.cancelledOrderId).toBe(orderId);
    expect((await s.h.orders.detail(s.familyId, orderId)).status).toBe(
      'CANCELLED',
    );
  });

  it('APPROVED → E4021（已开火不可外出）', async () => {
    const s = await seed();
    const orderId = await placeOrder(s);
    await advanceToOrderStatus(s, orderId, 'APPROVED');
    await expectAppError(
      () => setSlot(s, { dineOut: true, confirmCancelExisting: true }),
      ERROR_CODES.MEAL_SLOT_DINE_OUT_BLOCKED,
    );
  });

  it('COMPLETED → E4021', async () => {
    const s = await seed();
    const orderId = await placeOrder(s);
    await advanceToOrderStatus(s, orderId, 'COMPLETED');
    await expectAppError(
      () => setSlot(s, { dineOut: true, confirmCancelExisting: true }),
      ERROR_CODES.MEAL_SLOT_DINE_OUT_BLOCKED,
    );
  });

  it('CANCELLED 订单不阻塞外出', async () => {
    const s = await seed();
    const orderId = await placeOrder(s);
    await advanceToOrderStatus(s, orderId, 'CANCELLED');
    const res = await setSlot(s, { dineOut: true });
    expect(res.setting.dineOut).toBe(true);
    expect(res.cancelledOrderId).toBeNull();
  });

  it('餐次已结束：外部/撤销均 E4019', async () => {
    const s = await seed();
    // 上海 22:00，晚餐 21:30 已过。
    s.h.clock.set(new Date('2026-12-01T14:00:00.000Z'));
    await expectAppError(
      () => setSlot(s, { dineOut: true }),
      ERROR_CODES.MEAL_SLOT_SETTINGS_CLOSED,
    );
    await expectAppError(
      () => setSlot(s, { dineOut: false }),
      ERROR_CODES.MEAL_SLOT_SETTINGS_CLOSED,
    );
  });
});

describe('v2.4 O23 撤销与访客数规则', () => {
  it('撤销清空地点/备注/设置人，但保留访客数', async () => {
    const s = await seed();
    await setSlot(s, {
      dineOut: true,
      venueName: '海底捞',
      dineOutNote: '包间',
      guestCount: 2,
    });

    const revoked = await setSlot(s, { dineOut: false });
    expect(revoked.setting).toMatchObject({
      dineOut: false,
      venueName: null,
      dineOutNote: null,
      dineOutSetBy: null,
      dineOutSetAt: null,
      guestCount: 2,
    });
    const row = await s.h.repos.mealSlotSettings.findBySlot(
      s.familyId,
      DATE,
      'DINNER',
    );
    expect(row).toMatchObject({
      dineOut: false,
      venueName: null,
      dineOutNote: null,
      dineOutSetBy: null,
      dineOutSetAt: null,
      guestCount: 2,
    });
  });

  it('非大厨不能改设置（E4002）', async () => {
    const s = await seed();
    await expectAppError(
      () =>
        s.h.mealSlots.setSlot({
          familyId: s.familyId,
          userId: s.diner.user.id,
          userName: '食客',
          body: { mealDate: DATE, mealType: 'DINNER', dineOut: true },
        }),
      ERROR_CODES.FAMILY_CHEF_REQUIRED,
    );
  });

  it('未外出时带地点/备注 → E4026；只改访客数允许', async () => {
    const s = await seed();
    await expectAppError(
      () => setSlot(s, { venueName: '海底捞' }),
      ERROR_CODES.MEAL_SLOT_NOT_DINE_OUT,
    );
    const res = await setSlot(s, { guestCount: 3 });
    expect(res.setting).toMatchObject({ dineOut: false, guestCount: 3 });
  });

  it('已外出再改访客数 → E4019', async () => {
    const s = await seed();
    await setSlot(s, { dineOut: true, guestCount: 1 });
    await expectAppError(
      () => setSlot(s, { guestCount: 2 }),
      ERROR_CODES.MEAL_SLOT_SETTINGS_CLOSED,
    );
  });

  it('COMPLETED 餐次不能改访客数（E4019）', async () => {
    const s = await seed();
    const orderId = await placeOrder(s);
    await advanceToOrderStatus(s, orderId, 'COMPLETED');
    await expectAppError(
      () => setSlot(s, { guestCount: 2 }),
      ERROR_CODES.MEAL_SLOT_SETTINGS_CLOSED,
    );
  });

  it('开启外出时可同时设访客数，并计算含访客的上限与人数', async () => {
    const s = await seed();
    const orderId = await placeOrder(s);
    const res = await setSlot(s, {
      dineOut: true,
      confirmCancelExisting: true,
      guestCount: 12,
    });
    expect(res.setting.guestCount).toBe(12);

    // 大厨 + 食客 = 2 常住；12 访客 → dishLimit 14。
    const slot = (
      await s.h.attendance.list({
        familyId: s.familyId,
        userId: s.chef.user.id,
        date: DATE,
      })
    ).slots.find((x) => x.mealType === 'DINNER')!;
    expect(slot.diningCount).toBe(14);
    expect(slot.dishLimit).toBe(14);
    expect(slot.guestCount).toBe(12);
    expect(slot.dineOut).toBe(true);

    // 外出会取消 OPEN 订单，故改访客数只影响后续单（此单已 CANCELLED）。
    expect((await s.h.orders.detail(s.familyId, orderId)).status).toBe(
      'CANCELLED',
    );
  });

  it('未外出时改访客数会同步活跃订单 dinersCount', async () => {
    const s = await seed();
    const orderId = await placeOrder(s);
    const res = await setSlot(s, { guestCount: 3 });
    expect(res.setting.guestCount).toBe(3);

    const order = await s.h.orders.detail(s.familyId, orderId);
    expect(order.dinersCount).toBe(5); // 大厨 + 食客 + 3 访客
  });

  it('设置成功广播 MEAL_SLOT_SETTINGS_UPDATED（含人数/上限）', async () => {
    const s = await seed();
    const emit = vi.spyOn(s.h.realtime, 'mealSlotSettingsUpdated');
    await setSlot(s, { dineOut: true, guestCount: 2 });
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit.mock.calls[0]?.[1]).toMatchObject({
      mealDate: DATE,
      mealType: 'DINNER',
      dineOut: true,
      guestCount: 2,
      diningCount: 3, // 大厨 DINING + 2 访客（食客未确认）
      dishLimit: 4,
      byName: '大厨',
    });
  });
});

describe('v2.4 O23 通知降噪与幂等', () => {
  it('外出/撤销各一条；当天反复外出不会因 dedupe 冲突回滚', async () => {
    const s = await seed();
    await setSlot(s, { dineOut: true });
    await setSlot(s, { dineOut: false });
    await expect(setSlot(s, { dineOut: true })).resolves.toBeTruthy();

    const notices = await noticesOf(s.h, s.diner.user.id);
    const sets = notices.filter((n) => n.type === 'ORDER_DINE_OUT_SET');
    const revoked = notices.filter((n) => n.type === 'ORDER_DINE_OUT_REVOKED');
    expect(sets).toHaveLength(1);
    expect(revoked).toHaveLength(1);
    expect(sets[0]?.dedupeKey).toBe(
      `dine_out_set:${s.familyId}:${DATE}:DINNER`,
    );
    // 操作者自己永远不会收到该通知。
    const chefNotices = await noticesOf(s.h, s.chef.user.id);
    expect(chefNotices.some((n) => n.type.startsWith('ORDER_DINE_OUT'))).toBe(
      false,
    );
  });
});

// =====================================================================
// O24：批量外出（部分成功）
// =====================================================================

describe('v2.4 O24 批量外出', () => {
  it('逐餐次独立事务：已结束/待确认餐次失败，其余成功', async () => {
    const s = await seed();
    // 上海 11:00：早餐已截单；午餐 OPEN 未确认 ⇒ E4020；晚餐成功。
    s.h.clock.set(new Date('2026-12-01T03:00:00.000Z'));
    const lunchOrder = await placeOrder(s, 'LUNCH');

    const res = await s.h.mealSlots.bulkDineOut({
      familyId: s.familyId,
      userId: s.chef.user.id,
      userName: '大厨',
      body: {
        mealDate: DATE,
        mealTypes: ['BREAKFAST', 'LUNCH', 'DINNER'],
      },
    });

    const byType = new Map(res.results.map((r) => [r.mealType, r]));
    expect(byType.get('BREAKFAST')).toMatchObject({
      ok: false,
      code: ERROR_CODES.MEAL_SLOT_SETTINGS_CLOSED,
    });
    expect(byType.get('LUNCH')).toMatchObject({
      ok: false,
      code: ERROR_CODES.MEAL_SLOT_DINE_OUT_CONFIRM_REQUIRED,
    });
    expect(byType.get('DINNER')).toMatchObject({ ok: true });
    // 失败的餐次没有副作用。
    expect((await s.h.orders.detail(s.familyId, lunchOrder)).status).toBe(
      'OPEN',
    );
  });

  it('多餐次成功合并为一条通知，正文列出全部餐次', async () => {
    const s = await seed();
    const res = await s.h.mealSlots.bulkDineOut({
      familyId: s.familyId,
      userId: s.chef.user.id,
      userName: '大厨',
      body: { mealDate: DATE, venueName: '海底捞' },
    });
    expect(res.results.every((r) => r.ok)).toBe(true);

    const notices = await noticesOf(s.h, s.diner.user.id);
    const sets = notices.filter((n) => n.type === 'ORDER_DINE_OUT_SET');
    expect(sets).toHaveLength(1);
    expect(sets[0]?.body).toContain('海底捞');
    for (const type of ['BREAKFAST', 'LUNCH', 'DINNER'] as MealType[]) {
      expect(sets[0]?.body).toContain(MEAL_TYPE_LABELS[type]);
    }
    expect(sets[0]?.dedupeKey).toBe(
      `dine_out_set:${s.familyId}:${DATE}:BREAKFAST,DINNER,LUNCH`,
    );
  });

  it('非大厨批量外出整体失败（不伪装成部分成功）', async () => {
    const s = await seed();
    await expectAppError(
      () =>
        s.h.mealSlots.bulkDineOut({
          familyId: s.familyId,
          userId: s.diner.user.id,
          userName: '食客',
          body: { mealDate: DATE },
        }),
      ERROR_CODES.FAMILY_CHEF_REQUIRED,
    );
  });
});

// =====================================================================
// O25：补记外出备注
// =====================================================================

describe('v2.4 O25 补记外出备注', () => {
  it('任意成员可在餐后补记，仅广播不通知', async () => {
    const s = await seed();
    await setSlot(s, { dineOut: true, venueName: '海底捞' });
    const emit = vi.spyOn(s.h.realtime, 'mealSlotSettingsUpdated');
    // 上海 22:00：晚餐已结束，仍允许补记。
    s.h.clock.set(new Date('2026-12-01T14:00:00.000Z'));

    const res = await s.h.mealSlots.updateDineOutNote({
      familyId: s.familyId,
      userId: s.diner.user.id,
      userName: '食客',
      body: { mealDate: DATE, mealType: 'DINNER', dineOutNote: ' 味道不错 ' },
    });
    expect(res.setting).toMatchObject({
      dineOut: true,
      venueName: '海底捞',
      dineOutNote: '味道不错',
    });
    expect(emit).toHaveBeenCalledTimes(1);
    const notices = await noticesOf(s.h, s.chef.user.id);
    expect(notices.some((n) => n.type.startsWith('ORDER_DINE_OUT'))).toBe(false);
  });

  it('未标记外出 → E4026', async () => {
    const s = await seed();
    await expectAppError(
      () =>
        s.h.mealSlots.updateDineOutNote({
          familyId: s.familyId,
          userId: s.diner.user.id,
          userName: '食客',
          body: { mealDate: DATE, mealType: 'DINNER', dineOutNote: '好吃' },
        }),
      ERROR_CODES.MEAL_SLOT_NOT_DINE_OUT,
    );
  });
});

// =====================================================================
// 外出与考勤/点菜互斥（E4018）
// =====================================================================

describe('v2.4 E4018 外出后禁止考勤/开饭时间/点菜', () => {
  it('O19 设置回家状态 → E4018', async () => {
    const s = await seed();
    await setSlot(s, { dineOut: true });
    await expectAppError(
      () =>
        s.h.attendance.setAttendance({
          familyId: s.familyId,
          userId: s.diner.user.id,
          userName: '食客',
          body: { mealDate: DATE, mealType: 'DINNER', status: 'DINING' },
        }),
      ERROR_CODES.ORDER_SLOT_DINE_OUT,
    );
  });

  it('O20 设置期望开饭时间 → E4018', async () => {
    const s = await seed();
    await setSlot(s, { dineOut: true });
    await expectAppError(
      () =>
        s.h.attendance.setServeTime({
          familyId: s.familyId,
          userId: s.diner.user.id,
          userName: '食客',
          body: {
            mealDate: DATE,
            mealType: 'DINNER',
            expectedServeTime: '18:30',
          },
        }),
      ERROR_CODES.ORDER_SLOT_DINE_OUT,
    );
  });

  it('O2 新点单 → E4018（先于上限与归属校验）', async () => {
    const s = await seed();
    const [dishId] = await makeDishes(s.h, s.familyId, s.chef.user.id, [
      '红烧排骨',
    ]);
    // 先满足点菜前置（本人 DINING），确保只命中外出互斥 E4018。
    await s.h.attendance.setAttendance({
      familyId: s.familyId,
      userId: s.diner.user.id,
      userName: '食客',
      body: { mealDate: DATE, mealType: 'DINNER', status: 'DINING' },
    });
    await setSlot(s, { dineOut: true });
    await expectAppError(
      () =>
        s.h.orders.createOrAppend({
          familyId: s.familyId,
          userId: s.diner.user.id,
          userName: '食客',
          body: {
            mealDate: DATE,
            mealType: 'DINNER',
            items: [{ dishId: dishId!, quantity: 1 }],
          },
        }),
      ERROR_CODES.ORDER_SLOT_DINE_OUT,
    );
  });
});

// =====================================================================
// D8：今日推荐
// =====================================================================

describe('v2.4 D8 今日推荐', () => {
  it('置顶且跨上海 0 点自然失效；取消成对清空', async () => {
    const s = await seed();
    const dishIds = await makeDishes(s.h, s.familyId, s.chef.user.id, [
      '旧菜',
      '新菜',
    ]);
    const oldDish = dishIds[0]!;

    const featured = await s.h.dishes.setFeatured({
      familyId: s.familyId,
      userId: s.chef.user.id,
      userName: '大厨',
      dishId: oldDish,
      body: { featured: true, featuredNote: ' 冰箱剩半颗白菜 ' },
    });
    expect(featured.dish).toMatchObject({
      featuredDate: DATE,
      featuredToday: true,
      featuredNote: '冰箱剩半颗白菜',
    });

    const list = await s.h.dishes.list({
      familyId: s.familyId,
      viewerId: s.chef.user.id,
      query: { scope: 'ALL', page: 1, pageSize: 20 },
    });
    expect(list.items[0]?.id).toBe(oldDish);

    // 再建一道最新菜；跨日后推荐失效，排序回落到 updatedAt。
    s.h.clock.advanceMs(60 * 1000);
    await makeDishes(s.h, s.familyId, s.chef.user.id, ['更新菜']);
    s.h.clock.advanceDays(1);
    const nextDay = await s.h.dishes.list({
      familyId: s.familyId,
      viewerId: s.chef.user.id,
      query: { scope: 'ALL', page: 1, pageSize: 20 },
    });
    const oldRow = nextDay.items.find((d) => d.id === oldDish)!;
    expect(oldRow.featuredToday).toBe(false);
    expect(nextDay.items[0]?.id).not.toBe(oldDish);

    const cancelled = await s.h.dishes.setFeatured({
      familyId: s.familyId,
      userId: s.chef.user.id,
      userName: '大厨',
      dishId: oldDish,
      body: { featured: false },
    });
    expect(cancelled.dish).toMatchObject({
      featuredDate: null,
      featuredToday: false,
      featuredNote: null,
    });
  });

  it('只能推荐自己名下菜品（非属主 E3003）', async () => {
    const s = await seed();
    const [chefDish] = await makeDishes(s.h, s.familyId, s.chef.user.id, [
      '大厨菜',
    ]);
    const dinerDish = await s.h.dishes.create({
      familyId: s.familyId,
      userId: s.diner.user.id,
      userName: '食客',
      body: {
        name: '食客菜',
        category: 'VEG',
        status: 'CAN_COOK',
        externalLinks: [],
        ingredients: [],
      },
    });

    await expectAppError(
      () =>
        s.h.dishes.setFeatured({
          familyId: s.familyId,
          userId: s.diner.user.id,
          userName: '食客',
          dishId: chefDish!,
          body: { featured: true },
        }),
      ERROR_CODES.DISH_NOT_OWNED,
    );
    await expectAppError(
      () =>
        s.h.dishes.setFeatured({
          familyId: s.familyId,
          userId: s.chef.user.id,
          userName: '大厨',
          dishId: dinerDish.id,
          body: { featured: true },
        }),
      ERROR_CODES.DISH_NOT_OWNED,
    );
  });
});

// =====================================================================
// A11 / O18：家庭忌口档案
// =====================================================================

describe('v2.4 A11 忌口档案与 O18 汇总', () => {
  it('更新/下发忌口；O18 仅汇总本餐 DINING 成员；注销即清空', async () => {
    const s = await seed();
    const chefProfile = await s.h.auth.updateDietary(s.chef.user.id, {
      dietaryAvoidTags: ['不吃辣', '海鲜过敏'],
      dietaryNote: ' 少放盐 ',
    });
    expect(chefProfile.user).toMatchObject({
      dietaryAvoidTags: ['不吃辣', '海鲜过敏'],
      dietaryNote: '少放盐',
    });
    await s.h.auth.updateDietary(s.diner.user.id, {
      dietaryAvoidTags: ['不吃香菜'],
      dietaryNote: '',
    });

    // F 家庭列表下发（仅家庭内可见）。
    const members = await s.h.family.listMembers(s.familyId);
    const chefMember = members.members.find(
      (m) => m.userId === s.chef.user.id,
    )!;
    const dinerMember = members.members.find(
      (m) => m.userId === s.diner.user.id,
    )!;
    expect(chefMember.dietaryAvoidTags).toEqual(['不吃辣', '海鲜过敏']);
    expect(chefMember.dietaryNote).toBe('少放盐');
    expect(dinerMember.dietaryAvoidTags).toEqual(['不吃香菜']);
    expect(dinerMember.dietaryNote).toBeNull();

    // 食客 NOT_DINING → 其忌口不进入本餐厨房提醒；大厨恒 DINING 计入。
    await s.h.attendance.setAttendance({
      familyId: s.familyId,
      userId: s.diner.user.id,
      userName: '食客',
      body: { mealDate: DATE, mealType: 'DINNER', status: 'NOT_DINING' },
    });
    let slot = (
      await s.h.attendance.list({
        familyId: s.familyId,
        userId: s.chef.user.id,
        date: DATE,
      })
    ).slots.find((x) => x.mealType === 'DINNER')!;
    expect(slot.dietaryAlerts).toMatchObject({
      tags: ['海鲜过敏', '不吃辣'],
      notes: ['少放盐'],
      hasAlerts: true,
    });

    // 食客改为 DINING → 其忌口一并汇总（固定顺序：香菜 → 海鲜 → 辣）。
    await s.h.attendance.setAttendance({
      familyId: s.familyId,
      userId: s.diner.user.id,
      userName: '食客',
      body: { mealDate: DATE, mealType: 'DINNER', status: 'DINING' },
    });
    slot = (
      await s.h.attendance.list({
        familyId: s.familyId,
        userId: s.chef.user.id,
        date: DATE,
      })
    ).slots.find((x) => x.mealType === 'DINNER')!;
    expect(slot.dietaryAlerts?.tags).toEqual([
      '不吃香菜',
      '海鲜过敏',
      '不吃辣',
    ]);

    // 注销清空忌口（健康相关数据不留存）。
    await s.h.repos.users.anonymize(s.diner.user.id, {
      email: 'gone@example.com',
      nickname: '已注销',
    });
    const purged = await s.h.repos.users.findById(s.diner.user.id);
    expect(purged?.dietaryAvoidTags).toEqual([]);
    expect(purged?.dietaryNote).toBeNull();
  });

  it('A11 去重并保留用户顺序', async () => {
    const s = await seed();
    const profile = await s.h.auth.updateDietary(s.diner.user.id, {
      dietaryAvoidTags: ['不吃辣', '不吃香菜', '不吃辣'],
      dietaryNote: null,
    });
    expect(profile.user.dietaryAvoidTags).toEqual(['不吃辣', '不吃香菜']);
    expect(profile.user.dietaryNote).toBeNull();
  });
});
