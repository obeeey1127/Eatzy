import { describe, expect, it } from 'vitest';
import { ERROR_CODES, WS_EVENTS, type WsEventName } from '@eatzy/shared';
import { createHarness, type TestHarness } from '../test-support/harness';
import { AppException } from '../common/app-exception';
import { RealtimeService } from '../realtime/realtime.service';
import { MealAttendanceService } from './meal-attendance.service';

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

const DATE = '2026-12-01';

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
  await h.repos.familyMembers.addOrReactivate({
    familyId: family.id,
    userId: diner.user.id,
    role: 'DINER',
  });
  await h.repos.familyMembers.addOrReactivate({
    familyId: family.id,
    userId: diner2.user.id,
    role: 'DINER',
  });

  const dish = await h.dishes.create({
    familyId: family.id,
    userId: chef.user.id,
    userName: '大厨',
    body: {
      name: '红烧排骨',
      coverUrl: 'https://cdn.example.com/fam/202612/abcd1234_cover.webp',
      category: 'MEAT',
      status: 'CAN_COOK',
      externalLinks: [],
      ingredients: [],
    },
  });
  const plainDish = await h.dishes.create({
    familyId: family.id,
    userId: chef.user.id,
    userName: '大厨',
    body: {
      name: '清炒时蔬',
      category: 'VEGETABLE',
      status: 'CAN_COOK',
      externalLinks: [],
      ingredients: [],
    },
  });

  return { h, chef, diner, diner2, family, dish, plainDish };
}

function setDining(
  h: TestHarness,
  familyId: string,
  userId: string,
  userName: string,
  mealType: 'BREAKFAST' | 'LUNCH' | 'DINNER' = 'DINNER',
  status: 'DINING' | 'NOT_DINING' = 'DINING',
) {
  return h.attendance.setAttendance({
    familyId,
    userId,
    userName,
    body: { mealDate: DATE, mealType, status },
  });
}

function withCapturingRealtime(h: TestHarness): {
  attendance: MealAttendanceService;
  events: { event: WsEventName; payload: Record<string, unknown> }[];
} {
  const events: { event: WsEventName; payload: Record<string, unknown> }[] =
    [];
  const realtime = new RealtimeService();
  realtime.attachServer({
    to() {
      return {
        emit(event: string, payload: unknown) {
          events.push({
            event: event as WsEventName,
            payload: payload as Record<string, unknown>,
          });
        },
      };
    },
  });
  return {
    attendance: new MealAttendanceService(h.repos, h.clock, realtime),
    events,
  };
}

describe('MealAttendanceService — v1.8 就餐确认（O18/O19）', () => {
  it('blocks diner orders and wishes until DINING (E4011)', async () => {
    const { h, diner, family, dish } = await seed();
    const submit = (body: Record<string, unknown>) =>
      h.orders.createOrAppend({
        familyId: family.id,
        userId: diner.user.id,
        userName: '食客',
        body: {
          mealDate: DATE,
          mealType: 'DINNER',
          items: [{ dishId: dish.id, quantity: 1 }],
          ...body,
        },
      });

    // UNCONFIRMED：尚未表态
    await expectAppError(
      () => submit({}),
      ERROR_CODES.ORDER_DINER_NOT_ATTENDING,
    );

    // NOT_DINING：明确本餐不回家
    await setDining(h, family.id, diner.user.id, '食客', 'DINNER', 'NOT_DINING');
    await expectAppError(
      () => submit({}),
      ERROR_CODES.ORDER_DINER_NOT_ATTENDING,
    );

    // 只许愿（items: []）同样必须先确认
    await expectAppError(
      () => submit({ items: [], wishes: [{ dishName: '可乐鸡翅' }] }),
      ERROR_CODES.ORDER_DINER_NOT_ATTENDING,
    );
  });

  it('allows ordering after DINING and auto-computes dinersCount (chef + confirmed diners)', async () => {
    const { h, diner, diner2, family, dish, plainDish } = await seed();
    await setDining(h, family.id, diner.user.id, '食客', 'LUNCH');

    const first = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: {
        mealDate: DATE,
        mealType: 'LUNCH',
        dinersCount: 9, // 调用方旧值应被实时人数覆盖
        items: [{ dishId: dish.id, quantity: 1 }],
      },
    });
    let detail = await h.orders.detail(family.id, first.orderId);
    expect(detail.dinersCount).toBe(2); // 大厨 + 食客

    await setDining(h, family.id, diner2.user.id, '食客二号', 'LUNCH');
    await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner2.user.id,
      userName: '食客二号',
      body: {
        mealDate: DATE,
        mealType: 'LUNCH',
        items: [{ dishId: plainDish.id, quantity: 1 }],
      },
    });
    detail = await h.orders.detail(family.id, first.orderId);
    expect(detail.dinersCount).toBe(3); // 大厨 + 两位已确认食客
  });

  it('withdraws the diner own dishes on NOT_DINING and keeps the order alive for others', async () => {
    const { h, diner, diner2, family, dish, plainDish } = await seed();
    const { attendance, events } = withCapturingRealtime(h);

    await setDining(h, family.id, diner2.user.id, '食客二号');
    await attendance.setAttendance({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: { mealDate: DATE, mealType: 'DINNER', status: 'DINING' },
    });
    const created = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: {
        mealDate: DATE,
        mealType: 'DINNER',
        items: [{ dishId: dish.id, quantity: 1 }],
      },
    });
    await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner2.user.id,
      userName: '食客二号',
      body: {
        mealDate: DATE,
        mealType: 'DINNER',
        items: [{ dishId: plainDish.id, quantity: 1 }],
      },
    });
    const before = await h.orders.detail(family.id, created.orderId);
    expect(before.status).toBe('OPEN');
    expect(before.dinersCount).toBe(3);

    const res = await attendance.setAttendance({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: { mealDate: DATE, mealType: 'DINNER', status: 'NOT_DINING' },
    });
    expect(res.impact).toMatchObject({
      withdrawnItemCount: 1,
      withdrawnItemNames: ['红烧排骨'],
      orderCancelled: false,
      dishesKept: false,
    });

    const after = await h.orders.detail(family.id, created.orderId);
    expect(after.status).toBe('OPEN');
    expect(after.items).toHaveLength(1); // 只剩食客二号的菜
    expect(after.dinersCount).toBe(2); // 大厨 + 食客二号

    const withdrawnEvt = events.find(
      (e) => e.event === WS_EVENTS.ORDER_ATTENDANCE_WITHDRAWN,
    );
    expect(withdrawnEvt).toMatchObject({
      payload: {
        orderId: created.orderId,
        userId: diner.user.id,
        withdrawnItemNames: ['红烧排骨'],
        orderCancelled: false,
      },
    });
    expect(events).toContainEqual(
      expect.objectContaining({
        event: WS_EVENTS.MEAL_ATTENDANCE_UPDATED,
        payload: expect.objectContaining({
          userId: diner.user.id,
          status: 'NOT_DINING',
          diningCount: 2,
        }),
      }),
    );

    await attendance.setAttendance({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: { mealDate: DATE, mealType: 'DINNER', status: 'DINING' },
    });
    expect(
      (await h.orders.detail(family.id, created.orderId)).dinersCount,
    ).toBe(3);
    expect(events.at(-1)).toMatchObject({
      event: WS_EVENTS.MEAL_ATTENDANCE_UPDATED,
      payload: { status: 'DINING', diningCount: 3 },
    });
  });

  it('keeps the chef DINING even when NOT_DINING is requested, and the chef bypasses the RSVP check', async () => {
    const { h, chef, family, dish } = await seed();

    const res = await h.attendance.setAttendance({
      familyId: family.id,
      userId: chef.user.id,
      userName: '大厨',
      body: { mealDate: DATE, mealType: 'DINNER', status: 'NOT_DINING' },
    });
    expect(res.slot.myStatus).toBe('DINING');
    expect(res.slot.diningCount).toBeGreaterThanOrEqual(1);

    // 大厨免 E4011 校验，可直接建单。
    const order = await h.orders.createOrAppend({
      familyId: family.id,
      userId: chef.user.id,
      userName: '大厨',
      body: {
        mealDate: DATE,
        mealType: 'DINNER',
        items: [{ dishId: dish.id, quantity: 1 }],
      },
    });
    expect(order.status).toBe('OPEN');
    expect(
      (await h.orders.detail(family.id, order.orderId)).dinersCount,
    ).toBe(1);
  });

  it('returns three meal slots with member statuses and diningCount', async () => {
    const { h, chef, diner, diner2, family } = await seed();
    await setDining(h, family.id, diner.user.id, '食客', 'BREAKFAST');
    await setDining(
      h,
      family.id,
      diner2.user.id,
      '食客二号',
      'BREAKFAST',
      'NOT_DINING',
    );

    const list = await h.attendance.list({
      familyId: family.id,
      userId: diner.user.id,
      date: DATE,
    });
    expect(list.date).toBe(DATE);
    expect(list.slots.map((s) => s.mealType)).toEqual([
      'BREAKFAST',
      'LUNCH',
      'DINNER',
    ]);

    const breakfast = list.slots[0]!;
    expect(breakfast.members).toHaveLength(3);
    expect(breakfast.diningCount).toBe(2); // 大厨 + 食客
    expect(breakfast.myStatus).toBe('DINING');
    const byId = new Map(breakfast.members.map((m) => [m.userId, m]));
    expect(byId.get(chef.user.id)).toMatchObject({
      role: 'CHEF',
      status: 'DINING',
    });
    expect(byId.get(diner.user.id)).toMatchObject({ status: 'DINING' });
    expect(byId.get(diner2.user.id)).toMatchObject({ status: 'NOT_DINING' });

    const lunch = list.slots[1]!;
    expect(lunch.diningCount).toBe(1);
    expect(lunch.myStatus).toBe('UNCONFIRMED');
    expect(
      lunch.members.find((m) => m.userId === diner.user.id)?.status,
    ).toBe('UNCONFIRMED');

    // 缺省日期按 Asia/Shanghai 今天（FakeClock 默认 2026-01-01T00:00Z）。
    const today = await h.attendance.list({
      familyId: family.id,
      userId: diner.user.id,
    });
    expect(today.date).toBe('2026-01-01');
    expect(today.slots).toHaveLength(3);
  });

  it('fills OrderItem.dishCoverUrl with the dish cover (fallback null)', async () => {
    const { h, diner, family, dish, plainDish } = await seed();
    await setDining(h, family.id, diner.user.id, '食客', 'DINNER');

    const res = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: {
        mealDate: DATE,
        mealType: 'DINNER',
        items: [
          { dishId: dish.id, quantity: 1 },
          { dishId: plainDish.id, quantity: 1 },
        ],
      },
    });

    const covered = res.items.find((i) => i.dishId === dish.id)!;
    expect(covered.dishCoverUrl).toBe(
      'https://cdn.example.com/fam/202612/abcd1234_cover.webp',
    );
    const plain = res.items.find((i) => i.dishId === plainDish.id)!;
    expect(plain.dishCoverUrl).toBeNull();

    const detail = await h.orders.detail(family.id, res.orderId);
    expect(
      detail.items.find((i) => i.dishId === dish.id)!.dishCoverUrl,
    ).toBe('https://cdn.example.com/fam/202612/abcd1234_cover.webp');
  });
});
