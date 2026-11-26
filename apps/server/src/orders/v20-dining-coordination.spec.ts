import { describe, expect, it } from 'vitest';
import { ERROR_CODES } from '@eatzy/shared';
import { createHarness, type TestHarness } from '../test-support/harness';
import { AppException } from '../common/app-exception';

const DATE = '2026-12-01';
const MEAL = { mealDate: DATE, mealType: 'DINNER' as const };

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

async function seed() {
  const h = createHarness();
  const chef = await h.auth.register({
    email: 'chef@example.com',
    password: 'correct horse battery',
    nickname: '大厨',
  });
  const diner = await h.auth.register({
    email: 'diner@example.com',
    password: 'correct horse battery',
    nickname: '食客',
  });
  const diner2 = await h.auth.register({
    email: 'diner2@example.com',
    password: 'correct horse battery',
    nickname: '食客二号',
  });
  const family = await h.family.createFamily({
    userId: chef.user.id,
    name: '我家',
  });
  for (const [user, role] of [
    [diner, 'DINER'],
    [diner2, 'DINER'],
  ] as const) {
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id,
      userId: user.user.id,
      role,
    });
  }

  const makeDish = (name: string) =>
    h.dishes.create({
      familyId: family.id,
      userId: chef.user.id,
      userName: '大厨',
      body: {
        name,
        category: 'MEAT',
        status: 'CAN_COOK',
        externalLinks: [],
        ingredients: [],
      },
    });
  const dish = await makeDish('红烧排骨');
  const plainDish = await makeDish('清炒时蔬');
  const thirdDish = await makeDish('番茄炒蛋');

  return { h, chef, diner, diner2, family, dish, plainDish, thirdDish };
}

function dining(
  h: TestHarness,
  familyId: string,
  userId: string,
  userName: string,
  status: 'DINING' | 'NOT_DINING' = 'DINING',
  expectedServeTime?: string | null,
) {
  return h.attendance.setAttendance({
    familyId,
    userId,
    userName,
    body: { ...MEAL, status, expectedServeTime },
  });
}

async function orderFor(
  h: TestHarness,
  familyId: string,
  userId: string,
  userName: string,
  dishId: string,
  expectedServeTime?: string,
) {
  return h.orders.createOrAppend({
    familyId,
    userId,
    userName,
    body: {
      ...MEAL,
      items: [{ dishId, quantity: 1 }],
      ...(expectedServeTime !== undefined ? { expectedServeTime } : {}),
    },
  });
}

async function recipe(
  h: TestHarness,
  familyId: string,
  orderId: string,
  chefId: string,
) {
  const detail = await h.orders.detail(familyId, orderId);
  for (const item of detail.items.filter((i) => i.status === 'PENDING')) {
    await h.orders.decideItem({
      familyId,
      chefId,
      chefName: '大厨',
      orderId,
      itemId: item.id,
      body: { action: 'CONFIRM' },
    });
  }
  await h.orders.lock({
    familyId,
    chefId,
    chefName: '大厨',
    orderId,
  });
  await h.orders.approve({ familyId, chefId, orderId });
  return h.orders.detail(familyId, orderId);
}

async function notificationsOfType(
  h: TestHarness,
  userId: string,
  type: string,
) {
  const res = await h.notifications.list(userId, { limit: 50 });
  return res.items.filter((n) => n.type === type);
}

describe('O19 自动退菜 — NOT_DINING × 订单状态', () => {
  it('无单：只落 RSVP，impact 无副作用', async () => {
    const { h, diner, family } = await seed();
    const res = await dining(h, family.id, diner.user.id, '食客', 'NOT_DINING');
    expect(res.impact).toEqual({
      orderId: null,
      orderStatus: null,
      withdrawnItemCount: 0,
      withdrawnItemNames: [],
      withdrawnWishCount: 0,
      orderCancelled: false,
      dishesKept: false,
      suggestedServeTime: null,
    });
    expect(res.slot.myStatus).toBe('NOT_DINING');
  });

  it('OPEN：物理删除本人非驳回菜与心愿，保留他人菜，人数按实时重算', async () => {
    const { h, chef, diner, diner2, family, dish, plainDish } = await seed();
    await dining(h, family.id, diner2.user.id, '食客二号');
    await dining(h, family.id, diner.user.id, '食客');
    const created = await orderFor(
      h,
      family.id,
      diner.user.id,
      '食客',
      dish.id,
    );
    await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner2.user.id,
      userName: '食客二号',
      body: {
        ...MEAL,
        items: [{ dishId: plainDish.id, quantity: 1 }],
        wishes: [{ dishName: '想吃的蛋糕' }],
      },
    });
    // 本人再加一条心愿。
    await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: { ...MEAL, items: [], wishes: [{ dishName: '本人心愿' }] },
    });

    const res = await dining(h, family.id, diner.user.id, '食客', 'NOT_DINING');
    expect(res.impact).toMatchObject({
      orderId: created.orderId,
      orderStatus: 'OPEN',
      withdrawnItemCount: 1,
      withdrawnItemNames: ['红烧排骨'],
      withdrawnWishCount: 1,
      orderCancelled: false,
      dishesKept: false,
    });

    const detail = await h.orders.detail(family.id, created.orderId);
    expect(detail.status).toBe('OPEN');
    expect(detail.items.map((i) => i.dishName)).toEqual(['清炒时蔬']);
    expect(detail.wishRequests.map((w) => w.dishName)).toEqual(['想吃的蛋糕']);
    expect(detail.dinersCount).toBe(2); // 大厨 + 食客二号

    const withdrawn = await notificationsOfType(
      h,
      chef.user.id,
      'ORDER_ATTENDANCE_WITHDRAWN',
    );
    expect(withdrawn).toHaveLength(1);
    expect(withdrawn[0]!.orderId).toBe(created.orderId);
  });

  it('OPEN 退空：0 有效菜 0 有效心愿 → 自动取消并释放餐次槽位', async () => {
    const { h, chef, diner, diner2, family, dish, plainDish } = await seed();
    await dining(h, family.id, diner.user.id, '食客');
    const created = await orderFor(
      h,
      family.id,
      diner.user.id,
      '食客',
      dish.id,
    );

    const res = await dining(h, family.id, diner.user.id, '食客', 'NOT_DINING');
    expect(res.impact).toMatchObject({
      orderId: created.orderId,
      orderStatus: 'CANCELLED',
      withdrawnItemCount: 1,
      orderCancelled: true,
    });
    expect((await h.orders.detail(family.id, created.orderId)).status).toBe(
      'CANCELLED',
    );
    // 餐次槽位已释放：别人可以重新开单。
    await dining(h, family.id, diner2.user.id, '食客二号');
    const again = await orderFor(
      h,
      family.id,
      diner2.user.id,
      '食客二号',
      plainDish.id,
    );
    expect(again.orderId).not.toBe(created.orderId);
    expect(again.status).toBe('OPEN');

    // 大厨收到撤回 + 自动取消；操作者本人不收到取消通知。
    const chefTypes = (await h.notifications.list(chef.user.id, { limit: 50 }))
      .items.map((n) => n.type);
    expect(chefTypes).toContain('ORDER_ATTENDANCE_WITHDRAWN');
    expect(chefTypes).toContain('ORDER_CANCELLED');
    const selfTypes = (await h.notifications.list(diner.user.id, { limit: 50 }))
      .items.map((n) => n.type);
    expect(selfTypes).not.toContain('ORDER_ATTENDANCE_WITHDRAWN');
    expect(selfTypes).not.toContain('ORDER_CANCELLED');
    // 另一位食客收到订单取消通知。
    expect(
      (await h.notifications.list(diner2.user.id, { limit: 50 })).items.map(
        (n) => n.type,
      ),
    ).toContain('ORDER_CANCELLED');
  });

  it('纯心愿单退空也自动取消', async () => {
    const { h, diner, family } = await seed();
    await dining(h, family.id, diner.user.id, '食客');
    const created = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: { ...MEAL, items: [], wishes: [{ dishName: '红烧肉' }] },
    });
    const res = await dining(h, family.id, diner.user.id, '食客', 'NOT_DINING');
    expect(res.impact).toMatchObject({
      withdrawnItemCount: 0,
      withdrawnWishCount: 1,
      orderCancelled: true,
      orderStatus: 'CANCELLED',
    });
    expect((await h.orders.detail(family.id, created.orderId)).status).toBe(
      'CANCELLED',
    );
  });

  it('LOCKED：不删菜，只更新人数与综合时间，并通知大厨', async () => {
    const { h, chef, diner, diner2, family, dish } = await seed();
    await dining(h, family.id, diner2.user.id, '食客二号');
    await dining(h, family.id, diner.user.id, '食客');
    const created = await orderFor(
      h,
      family.id,
      diner.user.id,
      '食客',
      dish.id,
      '18:00',
    );
    const detail = await h.orders.detail(family.id, created.orderId);
    for (const item of detail.items) {
      await h.orders.decideItem({
        familyId: family.id,
        chefId: chef.user.id,
        chefName: '大厨',
        orderId: created.orderId,
        itemId: item.id,
        body: { action: 'CONFIRM' },
      });
    }
    await h.orders.lock({
      familyId: family.id,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: created.orderId,
    });

    const res = await dining(h, family.id, diner.user.id, '食客', 'NOT_DINING');
    expect(res.impact).toMatchObject({
      orderId: created.orderId,
      orderStatus: 'LOCKED',
      withdrawnItemCount: 0,
      orderCancelled: false,
      dishesKept: true,
    });
    const after = await h.orders.detail(family.id, created.orderId);
    expect(after.status).toBe('LOCKED');
    expect(after.items).toHaveLength(1); // 菜保留
    expect(after.dinersCount).toBe(2); // 大厨 + 食客二号

    const withdrawn = await notificationsOfType(
      h,
      chef.user.id,
      'ORDER_ATTENDANCE_WITHDRAWN',
    );
    expect(
      withdrawn.some(
        (n) => n.payload.dishesKept === true && n.orderId === created.orderId,
      ),
    ).toBe(true);
  });

  it('APPROVED：菜保留，综合时间冻结，只更新人数', async () => {
    const { h, chef, diner, diner2, family, dish } = await seed();
    await dining(h, family.id, diner2.user.id, '食客二号');
    await dining(h, family.id, diner.user.id, '食客');
    const created = await orderFor(
      h,
      family.id,
      diner.user.id,
      '食客',
      dish.id,
      '18:00',
    );
    const approved = await recipe(h, family.id, created.orderId, chef.user.id);
    const frozenTime = approved.expectedServeTime;
    expect(frozenTime).not.toBeNull();

    const res = await dining(h, family.id, diner.user.id, '食客', 'NOT_DINING');
    expect(res.impact).toMatchObject({
      orderId: created.orderId,
      orderStatus: 'APPROVED',
      withdrawnItemCount: 0,
      orderCancelled: false,
      dishesKept: true,
      suggestedServeTime: frozenTime,
    });
    const after = await h.orders.detail(family.id, created.orderId);
    expect(after.items).toHaveLength(1);
    expect(after.expectedServeTime).toBe(frozenTime);
    expect(after.dinersCount).toBe(2); // 大厨 + 食客二号

    // 改回 DINING：人数恢复，时间仍然冻结。
    await dining(h, family.id, diner.user.id, '食客', 'DINING');
    const restored = await h.orders.detail(family.id, created.orderId);
    expect(restored.dinersCount).toBe(3);
    expect(restored.expectedServeTime).toBe(frozenTime);
  });

  it('COMPLETED：餐次已收尾，改出勤与改时间均返回 E4013 且不改订单与 RSVP', async () => {
    const { h, chef, diner, family, dish } = await seed();
    await dining(h, family.id, diner.user.id, '食客');
    const created = await orderFor(
      h,
      family.id,
      diner.user.id,
      '食客',
      dish.id,
    );
    await recipe(h, family.id, created.orderId, chef.user.id);
    await h.orders.complete({
      familyId: family.id,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: created.orderId,
    });
    const before = await h.orders.detail(family.id, created.orderId);

    await expectAppError(
      () => dining(h, family.id, diner.user.id, '食客', 'NOT_DINING'),
      ERROR_CODES.MEAL_ATTENDANCE_CLOSED,
    );
    await expectAppError(
      () =>
        h.attendance.setServeTime({
          familyId: family.id,
          userId: diner.user.id,
          userName: '食客',
          body: { ...MEAL, expectedServeTime: '19:00' },
        }),
      ERROR_CODES.MEAL_ATTENDANCE_CLOSED,
    );
    const after = await h.orders.detail(family.id, created.orderId);
    expect(after.status).toBe('COMPLETED');
    expect(after.items).toHaveLength(before.items.length);
    expect(after.dinersCount).toBe(before.dinersCount);
  });

  it('已过截止时刻 → E4013，越窗期望时间 → E4012', async () => {
    const { h, diner, family } = await seed();
    await expectAppError(
      () =>
        h.attendance.setAttendance({
          familyId: family.id,
          userId: diner.user.id,
          userName: '食客',
          body: {
            mealDate: '2025-12-01',
            mealType: 'DINNER',
            status: 'DINING',
          },
        }),
      ERROR_CODES.MEAL_ATTENDANCE_CLOSED,
    );
    await expectAppError(
      () =>
        dining(h, family.id, diner.user.id, '食客', 'DINING', '15:00'),
      ERROR_CODES.ORDER_SERVE_TIME_OUT_OF_WINDOW,
    );
  });

  it('并发 O2 追加 vs O19 退菜：最终无孤儿菜（餐次锁串行）', async () => {
    const { h, diner, diner2, family, dish, plainDish } = await seed();
    await dining(h, family.id, diner.user.id, '食客');
    await dining(h, family.id, diner2.user.id, '食客二号');
    const created = await orderFor(
      h,
      family.id,
      diner.user.id,
      '食客',
      dish.id,
    );

    const [appendRes, withdrawRes] = await Promise.allSettled([
      h.orders.createOrAppend({
        familyId: family.id,
        userId: diner2.user.id,
        userName: '食客二号',
        body: { ...MEAL, items: [{ dishId: plainDish.id, quantity: 1 }] },
      }),
      dining(h, family.id, diner.user.id, '食客', 'NOT_DINING'),
    ]);
    expect(appendRes.status).toBe('fulfilled');
    expect(withdrawRes.status).toBe('fulfilled');

    const orders = await h.repos.mealOrders.findAnyBySlot(
      family.id,
      DATE,
      'DINNER',
    );
    const active = orders.filter((o) => o.status !== 'CANCELLED');
    const activeItems = [];
    for (const o of active) {
      activeItems.push(...(await h.repos.orderItems.listForOrder(o.id)));
    }
    const live = activeItems.filter((i) => i.status !== 'REJECTED');
    // 食客二号这单一定落在活跃单里，不会随被取消的单蒸发。
    expect(live.some((i) => i.dishId === plainDish.id)).toBe(true);
    // 退菜的人不会又被并发加回自己的菜。
    expect(live.every((i) => i.requesterId !== diner.user.id)).toBe(true);
    // 取消单里没有残留明细（孤儿菜）。
    for (const o of orders.filter((x) => x.status === 'CANCELLED')) {
      const items = await h.repos.orderItems.listForOrder(o.id);
      expect(items.filter((i) => i.status !== 'REJECTED')).toHaveLength(0);
    }
    if (orders.some((o) => o.id === created.orderId && o.status !== 'CANCELLED')) {
      const kept = await h.repos.orderItems.listForOrder(created.orderId);
      expect(kept.filter((i) => i.status !== 'REJECTED')).toHaveLength(1);
      expect(kept[0]!.dishId).toBe(plainDish.id);
    }
  });
});

describe('O20 个人期望时间 — 窗口 / 冻结 / 重算 / 通知', () => {
  it('E4011：未确认回家吃饭的食客不能改时间', async () => {
    const { h, diner, family } = await seed();
    await expectAppError(
      () =>
        h.attendance.setServeTime({
          familyId: family.id,
          userId: diner.user.id,
          userName: '食客',
          body: { ...MEAL, expectedServeTime: '18:00' },
        }),
      ERROR_CODES.ORDER_DINER_NOT_ATTENDING,
    );
  });

  it('E4012 / E4013：越窗与已结束', async () => {
    const { h, diner, family } = await seed();
    await dining(h, family.id, diner.user.id, '食客');
    await expectAppError(
      () =>
        h.attendance.setServeTime({
          familyId: family.id,
          userId: diner.user.id,
          userName: '食客',
          body: { ...MEAL, expectedServeTime: '09:00' },
        }),
      ERROR_CODES.ORDER_SERVE_TIME_OUT_OF_WINDOW,
    );
    await expectAppError(
      () =>
        h.attendance.setServeTime({
          familyId: family.id,
          userId: diner.user.id,
          userName: '食客',
          body: {
            mealDate: '2025-12-01',
            mealType: 'DINNER',
            expectedServeTime: '18:00',
          },
        }),
      ERROR_CODES.MEAL_ATTENDANCE_CLOSED,
    );
  });

  it('E4015：APPROVED 后时间已锁定', async () => {
    const { h, chef, diner, family, dish } = await seed();
    await dining(h, family.id, diner.user.id, '食客');
    const created = await orderFor(
      h,
      family.id,
      diner.user.id,
      '食客',
      dish.id,
      '18:00',
    );
    await recipe(h, family.id, created.orderId, chef.user.id);
    await expectAppError(
      () =>
        h.attendance.setServeTime({
          familyId: family.id,
          userId: diner.user.id,
          userName: '食客',
          body: { ...MEAL, expectedServeTime: '19:00' },
        }),
      ERROR_CODES.ORDER_SERVE_TIME_LOCKED,
    );
  });

  it('重算并同步订单，只在建议时间变化时通知大厨，且不推给自己', async () => {
    const { h, chef, diner, family, dish } = await seed();
    await dining(h, family.id, diner.user.id, '食客');
    const created = await orderFor(
      h,
      family.id,
      diner.user.id,
      '食客',
      dish.id,
    );
    expect(
      (await h.orders.detail(family.id, created.orderId)).expectedServeTime,
    ).toBeNull();

    const first = await h.attendance.setServeTime({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: { ...MEAL, expectedServeTime: '18:00' },
    });
    expect(first.suggestedServeTime).toBe('18:00');
    expect(first.orderId).toBe(created.orderId);
    expect(first.slot.members.find((m) => m.userId === diner.user.id)
      ?.expectedServeTime).toBe('18:00');
    expect(
      (await h.orders.detail(family.id, created.orderId)).expectedServeTime,
    ).toBe('18:00');

    let chefNotices = await notificationsOfType(
      h,
      chef.user.id,
      'ORDER_SERVE_TIME_UPDATED',
    );
    expect(chefNotices).toHaveLength(1);
    expect(chefNotices[0]!.payload.suggestedServeTime).toBe('18:00');

    // 同值重设：建议时间没变 → 不重复通知。
    await h.attendance.setServeTime({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: { ...MEAL, expectedServeTime: '18:00' },
    });
    chefNotices = await notificationsOfType(
      h,
      chef.user.id,
      'ORDER_SERVE_TIME_UPDATED',
    );
    expect(chefNotices).toHaveLength(1);

    // 改成 18:40 → 建议 18:45，订单物化值同步。
    const second = await h.attendance.setServeTime({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: { ...MEAL, expectedServeTime: '18:40' },
    });
    expect(second.suggestedServeTime).toBe('18:45');
    expect(
      (await h.orders.detail(family.id, created.orderId)).expectedServeTime,
    ).toBe('18:45');
    chefNotices = await notificationsOfType(
      h,
      chef.user.id,
      'ORDER_SERVE_TIME_UPDATED',
    );
    expect(chefNotices).toHaveLength(2);

    // 操作者本人不会收到自己触发的「时间更新」通知。
    expect(
      await notificationsOfType(h, diner.user.id, 'ORDER_SERVE_TIME_UPDATED'),
    ).toHaveLength(0);
  });

  it('大厨可写自己的期望时间并保持 DINING，通知全体食客但不通知自己', async () => {
    const { h, chef, diner, diner2, family, dish } = await seed();
    await dining(h, family.id, diner.user.id, '食客');
    await dining(h, family.id, diner2.user.id, '食客二号');
    const created = await orderFor(
      h,
      family.id,
      diner.user.id,
      '食客',
      dish.id,
      '18:00',
    );
    await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner2.user.id,
      userName: '食客二号',
      body: { ...MEAL, items: [], wishes: [{ dishName: '想吃的鱼' }] },
    });

    const res = await h.attendance.setServeTime({
      familyId: family.id,
      userId: chef.user.id,
      userName: '大厨',
      body: { ...MEAL, expectedServeTime: '21:00' },
    });
    expect(res.suggestedServeTime).toBe('21:00'); // 最晚期望决定建议时间
    expect(res.slot.myStatus).toBe('DINING');
    expect(
      res.slot.members.find((m) => m.userId === chef.user.id)?.status,
    ).toBe('DINING');
    expect(
      res.slot.members.find((m) => m.userId === chef.user.id)
        ?.expectedServeTime,
    ).toBe('21:00');

    for (const u of [diner, diner2]) {
      const list = await notificationsOfType(
        h,
        u.user.id,
        'ORDER_SERVE_TIME_UPDATED',
      );
      expect(list).toHaveLength(1);
      expect(list[0]!.payload.suggestedServeTime).toBe('21:00');
    }
    // 不推给自己。
    expect(
      await notificationsOfType(h, chef.user.id, 'ORDER_SERVE_TIME_UPDATED'),
    ).toHaveLength(0);
    void created;
  });

  it('list/detail 附带 serveTimePlan 且 APPROVED 冻结', async () => {
    const { h, chef, diner, diner2, family, dish } = await seed();
    await dining(h, family.id, diner.user.id, '食客', 'DINING', '18:00');
    await dining(
      h,
      family.id,
      diner2.user.id,
      '食客二号',
      'DINING',
      '18:30',
    );
    const created = await orderFor(
      h,
      family.id,
      diner.user.id,
      '食客',
      dish.id,
    );

    const detail = await h.orders.detail(family.id, created.orderId);
    expect(detail.expectedServeTime).toBe('18:30');
    expect(detail.serveTimePlan).toMatchObject({
      suggestedServeTime: '18:30',
      participants: [
        { userId: diner.user.id, expectedServeTime: '18:00' },
        { userId: diner2.user.id, expectedServeTime: '18:30' },
      ],
    });

    const list = await h.orders.list(family.id, { date: DATE });
    expect(list.orders[0]!.serveTimePlan?.suggestedServeTime).toBe('18:30');

    await recipe(h, family.id, created.orderId, chef.user.id);
    // APPROVED 后不可再改时间；详情中的计划仍为冻结值。
    const after = await h.orders.detail(family.id, created.orderId);
    expect(after.expectedServeTime).toBe('18:30');
    expect(after.serveTimePlan?.suggestedServeTime).toBe('18:30');
  });
});

describe('O2 个人期望时间语义', () => {
  it('只写当前用户的行，订单物化值为综合建议', async () => {
    const { h, diner, diner2, family, dish, plainDish, thirdDish } =
      await seed();
    await dining(h, family.id, diner.user.id, '食客');
    await dining(h, family.id, diner2.user.id, '食客二号');
    await orderFor(h, family.id, diner.user.id, '食客', dish.id, '18:00');

    const second = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner2.user.id,
      userName: '食客二号',
      body: {
        ...MEAL,
        items: [{ dishId: plainDish.id, quantity: 1 }],
        expectedServeTime: '18:30',
      },
    });
    expect(second.appendedToExisting).toBe(true);

    const detail = await h.orders.detail(family.id, second.orderId);
    expect(detail.expectedServeTime).toBe('18:30'); // 2 人取最晚，上取整 15 分
    const slot = await h.attendance.list({
      familyId: family.id,
      userId: diner.user.id,
      date: DATE,
    });
    const dinner = slot.slots.find((s) => s.mealType === 'DINNER')!;
    expect(
      dinner.members.find((m) => m.userId === diner.user.id)
        ?.expectedServeTime,
    ).toBe('18:00');
    expect(
      dinner.members.find((m) => m.userId === diner2.user.id)
        ?.expectedServeTime,
    ).toBe('18:30');

    // 追加时不带期望时间 → 不覆盖本人旧值。
    await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner2.user.id,
      userName: '食客二号',
      body: { ...MEAL, items: [{ dishId: thirdDish.id, quantity: 1 }] },
    });
    const after = await h.attendance.list({
      familyId: family.id,
      userId: diner.user.id,
      date: DATE,
    });
    expect(
      after.slots
        .find((s) => s.mealType === 'DINNER')!
        .members.find((m) => m.userId === diner2.user.id)?.expectedServeTime,
    ).toBe('18:30');
  });

  it('APPROVED 单不可再加菜（E4014）', async () => {
    const { h, chef, diner, diner2, family, dish, plainDish } = await seed();
    await dining(h, family.id, diner.user.id, '食客');
    const created = await orderFor(
      h,
      family.id,
      diner.user.id,
      '食客',
      dish.id,
    );
    await recipe(h, family.id, created.orderId, chef.user.id);
    await dining(h, family.id, diner2.user.id, '食客二号');
    await expectAppError(
      () => orderFor(h, family.id, diner2.user.id, '食客二号', plainDish.id),
      ERROR_CODES.ORDER_ALREADY_COOKING,
    );
  });
});
describe('O21 卡片内修改订单留言', () => {
  async function updateNote(
    h: TestHarness,
    familyId: string,
    userId: string,
    orderId: string,
    note: string | null,
  ) {
    return h.orders.updateNote({
      familyId,
      userId,
      orderId,
      body: { note },
    });
  }

  async function confirmAndLock(
    h: TestHarness,
    familyId: string,
    orderId: string,
    chefId: string,
  ) {
    const detail = await h.orders.detail(familyId, orderId);
    for (const item of detail.items.filter((i) => i.status === 'PENDING')) {
      await h.orders.decideItem({
        familyId,
        chefId,
        chefName: '大厨',
        orderId,
        itemId: item.id,
        body: { action: 'CONFIRM' },
      });
    }
    return h.orders.lock({ familyId, chefId, chefName: '大厨', orderId });
  }

  it('OPEN：改写留言并回读详情，空串 / null 都能清空', async () => {
    const { h, diner, family, dish } = await seed();
    await dining(h, family.id, diner.user.id, '食客');
    const created = await orderFor(
      h,
      family.id,
      diner.user.id,
      '食客',
      dish.id,
    );
    expect((await h.orders.detail(family.id, created.orderId)).note).toBeNull();

    const updated = await updateNote(
      h,
      family.id,
      diner.user.id,
      created.orderId,
      '少放辣，排骨多炖一会儿',
    );
    expect(updated.note).toBe('少放辣，排骨多炖一会儿');
    expect((await h.orders.detail(family.id, created.orderId)).note).toBe(
      '少放辣，排骨多炖一会儿',
    );

    // 空串 → 归一化为 NULL（shared schema trim 后同样为空串）。
    const cleared = await updateNote(
      h,
      family.id,
      diner.user.id,
      created.orderId,
      '   ',
    );
    expect(cleared.note).toBeNull();

    // 重新写入后用显式 null 清空。
    await updateNote(h, family.id, diner.user.id, created.orderId, '加点香菜');
    const clearedAgain = await updateNote(
      h,
      family.id,
      diner.user.id,
      created.orderId,
      null,
    );
    expect(clearedAgain.note).toBeNull();

    // 清空留言不应改动订单状态与明细。
    expect(clearedAgain.status).toBe('OPEN');
    expect(clearedAgain.items).toHaveLength(1);
  });

  it('订单不存在 → E0001（沿用 requireOrder 既有语义）', async () => {
    const { h, diner, family } = await seed();
    await expectAppError(
      () =>
        updateNote(
          h,
          family.id,
          diner.user.id,
          '00000000-0000-4000-8000-000000000000',
          '你好',
        ),
      ERROR_CODES.VALIDATION_FAILED,
    );
  });

  it('OPEN 但已过当天截单时刻 → E4001', async () => {
    const { h, diner, family, dish } = await seed();
    // 上海时间 12-01 08:00，DINNER 截单 21:30 之前，允许建单。
    h.clock.set(new Date('2026-12-01T00:00:00.000Z'));
    await dining(h, family.id, diner.user.id, '食客');
    const created = await orderFor(
      h,
      family.id,
      diner.user.id,
      '食客',
      dish.id,
    );
    // 上海时间 22:00，已过截单。
    h.clock.set(new Date('2026-12-01T14:00:00.000Z'));

    await expectAppError(
      () => updateNote(h, family.id, diner.user.id, created.orderId, '改一句'),
      ERROR_CODES.ORDER_SLOT_CLOSED,
    );
    expect((await h.orders.detail(family.id, created.orderId)).note).toBeNull();
  });

  it('LOCKED → E4003', async () => {
    const { h, chef, diner, family, dish } = await seed();
    await dining(h, family.id, diner.user.id, '食客');
    const created = await orderFor(
      h,
      family.id,
      diner.user.id,
      '食客',
      dish.id,
    );
    await confirmAndLock(h, family.id, created.orderId, chef.user.id);

    await expectAppError(
      () => updateNote(h, family.id, diner.user.id, created.orderId, '改一句'),
      ERROR_CODES.ORDER_LOCKED_FOR_EDIT,
    );
    expect((await h.orders.detail(family.id, created.orderId)).note).toBeNull();
  });

  it('APPROVED → E4014', async () => {
    const { h, chef, diner, family, dish } = await seed();
    await dining(h, family.id, diner.user.id, '食客');
    const created = await orderFor(
      h,
      family.id,
      diner.user.id,
      '食客',
      dish.id,
    );
    await recipe(h, family.id, created.orderId, chef.user.id);

    await expectAppError(
      () => updateNote(h, family.id, diner.user.id, created.orderId, '改一句'),
      ERROR_CODES.ORDER_ALREADY_COOKING,
    );
    expect((await h.orders.detail(family.id, created.orderId)).note).toBeNull();
  });

  it('COMPLETED → E4001', async () => {
    const { h, chef, diner, family, dish } = await seed();
    await dining(h, family.id, diner.user.id, '食客');
    const created = await orderFor(
      h,
      family.id,
      diner.user.id,
      '食客',
      dish.id,
    );
    await recipe(h, family.id, created.orderId, chef.user.id);
    await h.orders.complete({
      familyId: family.id,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: created.orderId,
    });

    await expectAppError(
      () => updateNote(h, family.id, diner.user.id, created.orderId, '改一句'),
      ERROR_CODES.ORDER_SLOT_CLOSED,
    );
    expect((await h.orders.detail(family.id, created.orderId)).note).toBeNull();
  });
});
