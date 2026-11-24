import { describe, expect, it } from 'vitest';
import { ERROR_CODES, WS_EVENTS } from '@eatzy/shared';
import { createHarness } from '../test-support/harness';
import { AppException } from '../common/app-exception';
import { UniqueSlotConflictError } from '../db/repositories/ports';
import { OrdersService } from './orders.service';
import { PushDispatcherService } from '../realtime/push-dispatcher.service';
import { RealtimeService } from '../realtime/realtime.service';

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

const MEAL = { mealDate: '2026-11-23', mealType: 'DINNER' as const };

async function seedFamily() {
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

  // v1.8：食客点单前必须先确认「本餐回家吃饭」。既有用例默认全员已确认，
  // 仅 v1.8 专项用例会显式改为 UNCONFIRMED / NOT_DINING 验证 E4011。
  for (const mealDate of ['2026-11-22', '2026-11-23', '2026-11-24']) {
    for (const mealType of ['BREAKFAST', 'LUNCH', 'DINNER'] as const) {
      for (const member of [diner, diner2]) {
        await h.attendance.setAttendance({
          familyId: family.id,
          userId: member.user.id,
          userName: member.user.nickname,
          body: { mealDate, mealType, status: 'DINING' },
        });
      }
    }
  }

  const dish = await h.dishes.create({
    familyId: family.id,
    userId: chef.user.id,
    userName: '大厨',
    body: {
      name: '红烧排骨',
      category: 'MEAT',
      status: 'CAN_COOK',
      externalLinks: [],
      ingredients: [
        { displayName: '排骨', amount: 500, unit: 'g', category: 'MAIN', isPantryStaple: false },
        { displayName: '生抽', amount: 2, unit: '勺', category: 'SEASONING', isPantryStaple: true },
        { displayName: '盐', amount: null, unit: '适量', category: 'SEASONING', isPantryStaple: true },
      ],
    },
  });
  const dish2 = await h.dishes.create({
    familyId: family.id,
    userId: chef.user.id,
    userName: '大厨',
    body: {
      name: '番茄炒蛋',
      category: 'VEGETABLE',
      status: 'WANT_TO_TRY',
      externalLinks: [],
      ingredients: [
        { displayName: '西红柿', amount: 2, unit: '个', category: 'MAIN', isPantryStaple: false },
        { displayName: '鸡蛋', amount: 3, unit: '个', category: 'MAIN', isPantryStaple: false },
      ],
    },
  });

  return { h, chef, diner, diner2, family, dish, dish2 };
}

describe('OrdersService — O2 提交/追加拼单', () => {
  it('creates a new OPEN order and snapshots dish names', async () => {
    const { h, diner, family, dish } = await seedFamily();
    const res = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: {
        ...MEAL,
        items: [{ dishId: dish.id, quantity: 1, remark: '少辣' }],
      },
    });
    expect(res.appendedToExisting).toBe(false);
    expect(res.status).toBe('OPEN');
    expect(res.items).toHaveLength(1);
    expect(res.items[0]!.dishName).toBe('红烧排骨');
    expect(res.items[0]!.quantity).toBe(1);
    expect(res.items[0]!.status).toBe('PENDING');
  });

  it('appends to an existing OPEN order (multi-diner 拼单)', async () => {
    const { h, diner, diner2, family, dish, dish2 } = await seedFamily();
    const first = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    const second = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner2.user.id,
      userName: '食客二号',
      body: { ...MEAL, items: [{ dishId: dish2.id, quantity: 1 }] },
    });
    expect(second.appendedToExisting).toBe(true);
    expect(second.orderId).toBe(first.orderId);
    const detail = await h.orders.detail(family.id, first.orderId);
    expect(detail.items).toHaveLength(2);
  });

  it('falls back to appending on a concurrent 23505 unique-slot conflict', async () => {
    const { h, diner, family, dish, dish2 } = await seedFamily();
    // 预置一个活跃订单，然后让 create 触发唯一键冲突（模拟并发首创）。
    await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });

    const originalCreate = h.repos.mealOrders.create.bind(h.repos.mealOrders);
    const originalFind = h.repos.mealOrders.findActiveBySlot.bind(
      h.repos.mealOrders,
    );
    let findCalls = 0;
    // 模拟竞态：首次查槽位「查不到」→ 插入时被并发请求抢先触发 23505
    // → 回退后再次查询即可拿到对方的活跃单。
    h.repos.mealOrders.findActiveBySlot = async (...args) => {
      findCalls += 1;
      if (findCalls === 1) return null;
      return originalFind(...args);
    };
    h.repos.mealOrders.create = async () => {
      throw new UniqueSlotConflictError('23505');
    };
    void originalCreate;

    const res = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish2.id, quantity: 1 }] },
    });
    expect(res.appendedToExisting).toBe(true);
    expect(findCalls).toBeGreaterThanOrEqual(2);
  });

  it('rejects submission when the order is LOCKED (E4003)', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await h.orders.decideItem({
      familyId: family.id,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: created.orderId,
      itemId: created.items[0]!.id,
      body: { action: 'CONFIRM' },
    });
    await h.orders.lock({
      familyId: family.id,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: created.orderId,
    });
    await expectAppError(
      () =>
        h.orders.createOrAppend({
          familyId: family.id,
          userId: diner.user.id,
          userName: '食客',
          body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
        }),
      ERROR_CODES.ORDER_LOCKED_FOR_EDIT,
    );
  });

  it('rejects submission when the order is COMPLETED (E4001)', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await h.orders.decideItem({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId, itemId: created.items[0]!.id, body: { action: 'CONFIRM' },
    });
    await h.orders.lock({ familyId: family.id, chefId: chef.user.id, chefName: '大厨', orderId: created.orderId });
    await h.orders.approve({ familyId: family.id, chefId: chef.user.id, orderId: created.orderId });
    await h.orders.complete({ familyId: family.id, chefId: chef.user.id, orderId: created.orderId });

    await expectAppError(
      () =>
        h.orders.createOrAppend({
          familyId: family.id,
          userId: diner.user.id,
          userName: '食客',
          body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
        }),
      ERROR_CODES.ORDER_SLOT_CLOSED,
    );
  });

  it('rejects a dish from another family (E3001)', async () => {
    const { h, diner, family, chef } = await seedFamily();
    const otherFamily = await h.family.createFamily({
      userId: chef.user.id,
      name: '另一家',
    });
    const foreignDish = await h.dishes.create({
      familyId: otherFamily.id,
      userId: chef.user.id,
      userName: '大厨',
      body: {
        name: '外家菜', category: 'OTHER', status: 'CAN_COOK',
        externalLinks: [], ingredients: [],
      },
    });
    await expectAppError(
      () =>
        h.orders.createOrAppend({
          familyId: family.id,
          userId: diner.user.id,
          userName: '食客',
          body: { ...MEAL, items: [{ dishId: foreignDish.id, quantity: 1 }] },
        }),
      ERROR_CODES.DISH_NOT_FOUND,
    );
  });
});

describe('OrdersService — O4/O5 食客增删改', () => {
  it('lets the requester modify their own PENDING item', async () => {
    const { h, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    const updated = await h.orders.updateItem({
      familyId: family.id, userId: diner.user.id, orderId: created.orderId,
      itemId: created.items[0]!.id, body: { quantity: 1, remark: '多加辣' },
    });
    expect(updated.quantity).toBe(1);
    expect(updated.remark).toBe('多加辣');
  });

  it('rejects modifying someone else\'s item (E4002)', async () => {
    const { h, diner, diner2, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await expectAppError(
      () =>
        h.orders.updateItem({
          familyId: family.id, userId: diner2.user.id, orderId: created.orderId,
          itemId: created.items[0]!.id, body: { quantity: 1 },
        }),
      ERROR_CODES.ORDER_ITEM_ALREADY_DECIDED,
    );
  });

  it('cancels the order when the last item is withdrawn, freeing the slot', async () => {
    const { h, diner, family, dish, dish2 } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    const res = await h.orders.removeItem({
      familyId: family.id, userId: diner.user.id, orderId: created.orderId,
      itemId: created.items[0]!.id,
    });
    expect(res.orderCancelled).toBe(true);
    const detail = await h.orders.detail(family.id, created.orderId);
    expect(detail.status).toBe('CANCELLED');

    // 槽位已释放：同一餐次可重新开单。
    const reopened = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish2.id, quantity: 1 }] },
    });
    expect(reopened.appendedToExisting).toBe(false);
    expect(reopened.orderId).not.toBe(created.orderId);
  });
});

describe('OrdersService — O6 审批 CAS', () => {
  it('decides PENDING → CONFIRMED', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    const decided = await h.orders.decideItem({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId, itemId: created.items[0]!.id,
      body: { action: 'CONFIRM' },
    });
    expect(decided.status).toBe('CONFIRMED');
    expect(decided.decidedBy).toBe(chef.user.id);
  });

  it('rejects double-decision by two chefs (CAS → E4002)', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    const itemId = created.items[0]!.id;
    await h.orders.decideItem({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId, itemId, body: { action: 'CONFIRM' },
    });
    await expectAppError(
      () =>
        h.orders.decideItem({
          familyId: family.id, chefId: chef.user.id, chefName: '大厨',
          orderId: created.orderId, itemId, body: { action: 'REJECT', reason: '没了' },
        }),
      ERROR_CODES.ORDER_ITEM_ALREADY_DECIDED,
    );
  });

  it('requires a reason when rejecting (E4005)', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await expectAppError(
      () =>
        h.orders.decideItem({
          familyId: family.id, chefId: chef.user.id, chefName: '大厨',
          orderId: created.orderId, itemId: created.items[0]!.id,
          body: { action: 'REJECT' } as never,
        }),
      ERROR_CODES.ORDER_REJECT_REASON_REQUIRED,
    );
  });

  it('records an ADJUST with editedBy and updates quantity/dish snapshot', async () => {
    const { h, chef, diner, family, dish, dish2 } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    const adjusted = await h.orders.decideItem({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId, itemId: created.items[0]!.id,
      body: {
        action: 'ADJUST',
        adjustment: { newQuantity: 2, newDishId: dish2.id, reason: '换成番茄炒蛋' },
      },
    });
    expect(adjusted.status).toBe('ADJUSTED');
    expect(adjusted.quantity).toBe(2);
    expect(adjusted.dishId).toBe(dish2.id);
    expect(adjusted.dishName).toBe('番茄炒蛋');
    expect(adjusted.adjustment?.editedBy).toBe(chef.user.id);
  });
});

describe('OrdersService — O7/O9 锁单与解锁', () => {
  it('refuses to lock while items are still PENDING (E4004)', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    const err = await expectAppError(
      () =>
        h.orders.lock({
          familyId: family.id, chefId: chef.user.id, chefName: '大厨',
          orderId: created.orderId,
        }),
      ERROR_CODES.ORDER_STATE_CONFLICT,
    );
    expect(err.details?.pendingCount).toBe(1);
  });

  it('locks with CAS and bumps version; a second lock loses (E4004)', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await h.orders.decideItem({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId, itemId: created.items[0]!.id, body: { action: 'CONFIRM' },
    });
    const locked = await h.orders.lock({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨', orderId: created.orderId,
    });
    expect(locked.status).toBe('LOCKED');
    expect(locked.version).toBe(1);
    expect(locked.lockedByName).toBe('大厨');

    await expectAppError(
      () =>
        h.orders.lock({
          familyId: family.id, chefId: chef.user.id, chefName: '大厨', orderId: created.orderId,
        }),
      ERROR_CODES.ORDER_STATE_CONFLICT,
    );
  });

  it('unlocks LOCKED → OPEN and clears lockedBy', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await h.orders.decideItem({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId, itemId: created.items[0]!.id, body: { action: 'CONFIRM' },
    });
    await h.orders.lock({ familyId: family.id, chefId: chef.user.id, chefName: '大厨', orderId: created.orderId });
    const unlocked = await h.orders.unlock({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨', orderId: created.orderId,
    });
    expect(unlocked.status).toBe('OPEN');
    expect(unlocked.lockedBy).toBeNull();
    expect(unlocked.version).toBe(2);
  });
});

describe('OrdersService — O8/O11 开火与采购清单', () => {
  it('refuses to approve when all items were rejected (E4006)', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await h.orders.decideItem({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId, itemId: created.items[0]!.id,
      body: { action: 'REJECT', reason: '今天没排骨' },
    });
    await h.orders.lock({ familyId: family.id, chefId: chef.user.id, chefName: '大厨', orderId: created.orderId });
    await expectAppError(
      () => h.orders.approve({ familyId: family.id, chefId: chef.user.id, orderId: created.orderId }),
      ERROR_CODES.ORDER_NO_CONFIRMED_ITEMS,
    );
  });

  it('generates a merged shopping list on approve with category counts', async () => {
    const { h, chef, diner, family, dish, dish2 } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: {
        ...MEAL,
        items: [
          { dishId: dish.id, quantity: 1 },
          { dishId: dish2.id, quantity: 1 },
        ],
      },
    });
    for (const item of created.items) {
      await h.orders.decideItem({
        familyId: family.id, chefId: chef.user.id, chefName: '大厨',
        orderId: created.orderId, itemId: item.id, body: { action: 'CONFIRM' },
      });
    }
    await h.orders.lock({ familyId: family.id, chefId: chef.user.id, chefName: '大厨', orderId: created.orderId });
    const approved = await h.orders.approve({ familyId: family.id, chefId: chef.user.id, orderId: created.orderId });
    expect(approved.status).toBe('APPROVED');
    // 主料：猪排骨 + 番茄 + 鸡蛋 = 3
    expect(approved.shoppingListSummary.MAIN).toBe(3);
    expect(approved.shoppingListSummary.SEASONING).toBe(2);

    const list = await h.orders.shoppingList(family.id, created.orderId);
    const mainGroup = list.groups.find((g) => g.category === 'MAIN');
    expect(mainGroup).toBeDefined();
    const pork = mainGroup!.items.find((i) => i.nameNormalized === '猪排骨');
    expect(pork?.displayText).toBe('500 g');
    // 生抽 / 盐 常备 → 折叠区
    expect([...list.pantryItems.map((i) => i.nameNormalized)].sort()).toEqual(
      ['盐', '生抽'].sort(),
    );
  });

  it('multiplies ingredient amounts by order-item quantity', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    // v1.4：食客下单 quantity 恒为 1；份数改由大厨 ADJUST 放大到 2 份。
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    const adjusted = await h.orders.decideItem({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId, itemId: created.items[0]!.id,
      body: { action: 'ADJUST', adjustment: { newQuantity: 2 } },
    });
    expect(adjusted.quantity).toBe(2);
    await h.orders.lock({ familyId: family.id, chefId: chef.user.id, chefName: '大厨', orderId: created.orderId });
    await h.orders.approve({ familyId: family.id, chefId: chef.user.id, orderId: created.orderId });
    const list = await h.orders.shoppingList(family.id, created.orderId);
    const pork = list.groups
      .flatMap((g) => g.items)
      .find((i) => i.nameNormalized === '猪排骨');
    expect(pork?.totalAmount).toBe(1000);
    expect(pork?.displayText).toBe('1 kg');
  });

  it('preserves manual items and isBought across regeneration', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await h.orders.decideItem({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId, itemId: created.items[0]!.id, body: { action: 'CONFIRM' },
    });
    await h.orders.lock({ familyId: family.id, chefId: chef.user.id, chefName: '大厨', orderId: created.orderId });
    await h.orders.approve({ familyId: family.id, chefId: chef.user.id, orderId: created.orderId });

    const before = await h.orders.shoppingList(family.id, created.orderId);
    const pork = before.groups.flatMap((g) => g.items).find((i) => i.nameNormalized === '猪排骨')!;
    await h.orders.toggleShoppingItem({
      familyId: family.id, orderId: created.orderId, itemId: pork.id, isBought: true,
    });
    await h.orders.addManualItem({
      familyId: family.id, orderId: created.orderId,
      body: { name: '保鲜膜', displayText: '1 卷', category: 'AUXILIARY', isPantryStaple: false },
    });

    // 模拟「再审批」：APPROVED → LOCKED → 再开火（重新生成清单）。
    const approvedDetail = await h.orders.detail(family.id, created.orderId);
    const relocked = await h.repos.mealOrders.transition(family.id, created.orderId, {
      from: 'APPROVED',
      to: 'LOCKED',
      version: approvedDetail.version,
    });
    expect(relocked?.status).toBe('LOCKED');
    await h.orders.approve({ familyId: family.id, chefId: chef.user.id, orderId: created.orderId });

    const after = await h.orders.shoppingList(family.id, created.orderId);
    const porkAfter = after.groups.flatMap((g) => g.items).find((i) => i.nameNormalized === '猪排骨')!;
    expect(porkAfter.isBought).toBe(true);
    const manual = after.groups.flatMap((g) => g.items).find((i) => i.nameNormalized === '保鲜膜');
    expect(manual?.isManual).toBe(true);
    expect(manual?.displayText).toBe('1 卷');
  });
});

describe('OrdersService — O10 完成 + O14 复盘', () => {
  it('increments successCookCount for CONFIRMED/ADJUSTED incl. WANT_TO_TRY', async () => {
    const { h, chef, diner, family, dish, dish2 } = await seedFamily();
    expect(dish2.status).toBe('WANT_TO_TRY');
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: {
        ...MEAL,
        items: [
          { dishId: dish.id, quantity: 1 },
          { dishId: dish2.id, quantity: 1 },
        ],
      },
    });
    for (const item of created.items) {
      await h.orders.decideItem({
        familyId: family.id, chefId: chef.user.id, chefName: '大厨',
        orderId: created.orderId, itemId: item.id, body: { action: 'CONFIRM' },
      });
    }
    await h.orders.lock({ familyId: family.id, chefId: chef.user.id, chefName: '大厨', orderId: created.orderId });
    await h.orders.approve({ familyId: family.id, chefId: chef.user.id, orderId: created.orderId });
    const completed = await h.orders.complete({ familyId: family.id, chefId: chef.user.id, orderId: created.orderId });
    expect(completed.status).toBe('COMPLETED');

    const d1 = await h.dishes.detail(family.id, dish.id);
    const d2 = await h.dishes.detail(family.id, dish2.id);
    expect(d1.successCookCount).toBe(1);
    expect(d2.successCookCount).toBe(1);
  });

  it('writes a cooking review and surfaces it on the dish myNotes', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    const review = await h.orders.createReview({
      familyId: family.id, userId: chef.user.id, userName: '大厨',
      orderId: created.orderId,
      body: { dishId: dish.id, content: '下次少放糖，火候刚好' },
    });
    expect(review.dishId).toBe(dish.id);

    const detail = await h.dishes.detail(family.id, dish.id);
    expect(detail.myNotes).toContain('下次少放糖');
    expect(detail.recentReviews[0]?.content).toBe('下次少放糖，火候刚好');
    expect(detail.recentReviews[0]?.authorName).toBe('大厨');
  });
});

describe('OrdersService — v1.1 O2 菜品归属校验', () => {
  it('rejects a dish that is not owned by the active chef (E3004 + dishId)', async () => {
    const { h, diner, family } = await seedFamily();
    // 食客自己的菜 —— 不在当前厨师（chef）的菜单里
    const dinerDish = await h.dishes.create({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: {
        name: '食客的拿手菜', category: 'OTHER', status: 'CAN_COOK',
        externalLinks: [], ingredients: [],
      },
    });
    const err = await expectAppError(
      () =>
        h.orders.createOrAppend({
          familyId: family.id, userId: diner.user.id, userName: '食客',
          body: { ...MEAL, items: [{ dishId: dinerDish.id, quantity: 1 }] },
        }),
      ERROR_CODES.DISH_NOT_BY_CURRENT_CHEF,
    );
    expect(err.details).toMatchObject({ dishId: dinerDish.id });
  });

  it('records the active chef as chefUserId on a new order', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    const detail = await h.orders.detail(family.id, created.orderId);
    expect(detail.chefUserId).toBe(chef.user.id);
    expect(detail.chefNickname).toBe('大厨');
  });

  it('lets the chef add their own dish through O2 (reuses the same endpoint)', async () => {
    const { h, chef, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: chef.user.id, userName: '大厨',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    expect(created.status).toBe('OPEN');
    expect(created.items[0]!.requesterId).toBe(chef.user.id);
  });

  it('rejects a mixed batch where one dish is not the chef’s (E3004)', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const dinerDish = await h.dishes.create({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: {
        name: '食客菜', category: 'OTHER', status: 'CAN_COOK',
        externalLinks: [], ingredients: [],
      },
    });
    void chef;
    await expectAppError(
      () =>
        h.orders.createOrAppend({
          familyId: family.id, userId: diner.user.id, userName: '食客',
          body: {
            ...MEAL,
            items: [
              { dishId: dish.id, quantity: 1 },
              { dishId: dinerDish.id, quantity: 1 },
            ],
          },
        }),
      ERROR_CODES.DISH_NOT_BY_CURRENT_CHEF,
    );
  });
});

describe('OrdersService — v1.1 O15 取消订单', () => {
  it('cancels an OPEN order and releases the meal slot for re-ordering', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });

    const cancelled = await h.orders.cancel({
      familyId: family.id, orderId: created.orderId,
      chefId: chef.user.id, chefName: '大厨', reason: '今天想出去吃',
    });
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.cancelledBy).toBe(chef.user.id);
    expect(cancelled.cancelledAt).not.toBeNull();
    expect(cancelled.cancelReason).toBe('今天想出去吃');

    // 槽位已释放 → 同餐次可重新下单
    const recreated = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    expect(recreated.orderId).not.toBe(created.orderId);
    expect(recreated.status).toBe('OPEN');
  });

  it('cancels a LOCKED order', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await h.orders.decideItem({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId, itemId: created.items[0]!.id, body: { action: 'CONFIRM' },
    });
    await h.orders.lock({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨', orderId: created.orderId,
    });
    const cancelledLocked = await h.orders.cancel({
      familyId: family.id, orderId: created.orderId, chefId: chef.user.id, chefName: '大厨',
    });
    expect(cancelledLocked.status).toBe('CANCELLED');
  });

  it('cancels an APPROVED order and releases the slot', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await h.orders.decideItem({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId, itemId: created.items[0]!.id, body: { action: 'CONFIRM' },
    });
    await h.orders.lock({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨', orderId: created.orderId,
    });
    await h.orders.approve({
      familyId: family.id, chefId: chef.user.id, orderId: created.orderId,
    });
    const cancelled = await h.orders.cancel({
      familyId: family.id, orderId: created.orderId, chefId: chef.user.id, chefName: '大厨',
    });
    expect(cancelled.status).toBe('CANCELLED');
    // 采购清单保留供历史查看
    const list = await h.orders.shoppingList(family.id, created.orderId);
    expect(list.orderId).toBe(created.orderId);
    // 槽位释放，可重新下单
    const again = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    expect(again.status).toBe('OPEN');
  });

  it('rejects cancelling a COMPLETED order (E4007)', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await h.orders.decideItem({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId, itemId: created.items[0]!.id, body: { action: 'CONFIRM' },
    });
    await h.orders.lock({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨', orderId: created.orderId,
    });
    await h.orders.approve({
      familyId: family.id, chefId: chef.user.id, orderId: created.orderId,
    });
    await h.orders.complete({
      familyId: family.id, chefId: chef.user.id, orderId: created.orderId,
    });
    await expectAppError(
      () =>
        h.orders.cancel({
          familyId: family.id, orderId: created.orderId, chefId: chef.user.id, chefName: '大厨',
        }),
      ERROR_CODES.ORDER_CANCEL_NOT_ALLOWED,
    );
  });

  it('rejects cancelling an already CANCELLED order (E4007)', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await h.orders.cancel({
      familyId: family.id, orderId: created.orderId, chefId: chef.user.id, chefName: '大厨',
    });
    await expectAppError(
      () =>
        h.orders.cancel({
          familyId: family.id, orderId: created.orderId, chefId: chef.user.id, chefName: '大厨',
        }),
      ERROR_CODES.ORDER_CANCEL_NOT_ALLOWED,
    );
  });

  it('lets a handover proceed after the blocking order is cancelled', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await expectAppError(
      () =>
        h.handovers.create({
          familyId: family.id, actorId: chef.user.id,
          body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
        }),
      ERROR_CODES.FAMILY_HANDOVER_BLOCKED_BY_ORDER,
    );
    await h.orders.cancel({
      familyId: family.id, orderId: created.orderId, chefId: chef.user.id, chefName: '大厨',
    });
    const req = await h.handovers.create({
      familyId: family.id, actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    expect(req.status).toBe('PENDING');
  });

  it('defends O6/O7/O9/O10 against an order owned by a different chef (E2011)', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    // 篡改快照，模拟「历史脏数据 + 并发窗口」：订单归属另一位厨师
    const state = (h.repos as unknown as {
      _state: { mealOrders: { id: string; chefUserId: string | null }[] };
    })._state;
    const row = state.mealOrders.find((o) => o.id === created.orderId)!;
    row.chefUserId = '00000000-0000-4000-8000-000000000099';

    await expectAppError(
      () =>
        h.orders.decideItem({
          familyId: family.id, chefId: chef.user.id, chefName: '大厨',
          orderId: created.orderId, itemId: created.items[0]!.id,
          body: { action: 'CONFIRM' },
        }),
      ERROR_CODES.FAMILY_CHEF_STATE_CONFLICT,
    );
    await expectAppError(
      () =>
        h.orders.lock({
          familyId: family.id, chefId: chef.user.id, chefName: '大厨',
          orderId: created.orderId,
        }),
      ERROR_CODES.FAMILY_CHEF_STATE_CONFLICT,
    );
    await expectAppError(
      () =>
        h.orders.cancel({
          familyId: family.id, orderId: created.orderId, chefId: chef.user.id, chefName: '大厨',
        }),
      ERROR_CODES.FAMILY_CHEF_STATE_CONFLICT,
    );
  });
});

// ============ v1.2 用餐元数据 + 临时心愿菜 + O16 大厨回复 ============
/** 用可观测的 RealtimeService 重建 OrdersService，捕获 WS 广播。 */
function withRecordingRealtime(h: ReturnType<typeof createHarness>) {
  const realtime = new RealtimeService();
  const emitted: { room: string; event: string; payload: Record<string, unknown> }[] = [];
  realtime.attachServer({
    to(room: string) {
      return {
        emit(event: string, payload: unknown) {
          emitted.push({ room, event, payload: payload as Record<string, unknown> });
        },
      };
    },
  });
  const orders = new OrdersService(
    h.repos,
    h.clock,
    h.merge,
    realtime,
    new PushDispatcherService({ dispatch() {} }),
  );
  return { orders, emitted };
}

describe('OrdersService — v1.2 O2 用餐元数据与心愿菜', () => {
  it('persists and returns dinersCount/expectedServeTime/tasteTags/wishes on a new order', async () => {
    const { h, diner, family, dish } = await seedFamily();
    const res = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: {
        ...MEAL,
        dinersCount: 4,
        expectedServeTime: '18:30',
        tasteTags: ['少辣', '不要香菜', '少辣', '  '],
        items: [{ dishId: dish.id, quantity: 1 }],
        wishes: [
          { dishName: '可乐鸡翅', remark: '多一点汤汁' },
          { dishName: '糖醋里脊' },
        ],
      },
    });

    expect(res.wishRequests).toHaveLength(2);
    expect(res.wishRequests![0]).toMatchObject({
      requesterId: diner.user.id,
      requesterName: '食客',
      dishName: '可乐鸡翅',
      remark: '多一点汤汁',
      status: 'PENDING',
      replyNote: null,
      repliedBy: null,
      repliedAt: null,
    });
    expect(res.wishRequests![1]!.remark).toBeNull();

    const detail = await h.orders.detail(family.id, res.orderId);
    // v1.8：人数以实时确认回家吃饭人数为准（大厨 + 两位食客 = 3），
    // 调用方传入的 4 不再生效。
    expect(detail.dinersCount).toBe(3);
    expect(detail.expectedServeTime).toBe('18:30');
    // 去空 + 去重（保序）
    expect(detail.tasteTags).toEqual(['少辣', '不要香菜']);
    expect(detail.wishRequests).toHaveLength(2);
    expect(detail.wishRequests[0]!.id).toBe(res.wishRequests![0]!.id);
  });

  it('unions taste tags without overwriting and updates diners/time on append', async () => {
    const { h, diner, diner2, family, dish, dish2 } = await seedFamily();
    const first = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: {
        ...MEAL,
        dinersCount: 2,
        expectedServeTime: '18:00',
        tasteTags: ['少辣', '不要香菜'],
        items: [{ dishId: dish.id, quantity: 1 }],
        wishes: [{ dishName: '可乐鸡翅' }],
      },
    });

    const second = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner2.user.id,
      userName: '食客二号',
      body: {
        ...MEAL,
        dinersCount: 5,
        expectedServeTime: '19:00',
        tasteTags: ['不要香菜', '清淡'],
        items: [{ dishId: dish2.id, quantity: 1 }],
        wishes: [{ dishName: '糖醋里脊' }],
      },
    });
    expect(second.appendedToExisting).toBe(true);
    expect(second.orderId).toBe(first.orderId);

    const detail = await h.orders.detail(family.id, first.orderId);
    // v1.8：实时就餐人数覆盖调用方传入的 5。
    expect(detail.dinersCount).toBe(3);
    expect(detail.expectedServeTime).toBe('19:00');
    // 并集去重保序：原单在前
    expect(detail.tasteTags).toEqual(['少辣', '不要香菜', '清淡']);
    expect(detail.wishRequests.map((w) => w.dishName)).toEqual([
      '可乐鸡翅',
      '糖醋里脊',
    ]);
    expect(detail.wishRequests[1]!.requesterId).toBe(diner2.user.id);
    expect(detail.items).toHaveLength(2);
  });

  it('keeps existing diners/time when an append omits them', async () => {
    const { h, diner, diner2, family, dish, dish2 } = await seedFamily();
    const first = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: {
        ...MEAL,
        dinersCount: 3,
        expectedServeTime: '18:15',
        items: [{ dishId: dish.id, quantity: 1 }],
      },
    });
    await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner2.user.id,
      userName: '食客二号',
      body: { ...MEAL, items: [{ dishId: dish2.id, quantity: 1 }] },
    });
    const detail = await h.orders.detail(family.id, first.orderId);
    expect(detail.dinersCount).toBe(3);
    expect(detail.expectedServeTime).toBe('18:15');
  });

  it('creates an order with only wish dishes (items: []) and assigns the chef', async () => {
    const { h, chef, diner, family } = await seedFamily();
    const res = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: { ...MEAL, items: [], wishes: [{ dishName: '想吃火锅' }] },
    });
    expect(res.appendedToExisting).toBe(false);
    expect(res.items).toHaveLength(0);
    expect(res.wishRequests).toHaveLength(1);

    const detail = await h.orders.detail(family.id, res.orderId);
    expect(detail.chefUserId).toBe(chef.user.id);
    expect(detail.items).toHaveLength(0);
    expect(detail.wishRequests[0]!.dishName).toBe('想吃火锅');
  });

  it('appends wish-only submissions to an existing order', async () => {
    const { h, diner, diner2, family, dish } = await seedFamily();
    const first = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    const second = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner2.user.id,
      userName: '食客二号',
      body: { ...MEAL, items: [], wishes: [{ dishName: '来碗汤' }] },
    });
    expect(second.appendedToExisting).toBe(true);
    expect(second.items).toHaveLength(0);
    expect(second.wishRequests).toHaveLength(1);
    const detail = await h.orders.detail(family.id, first.orderId);
    expect(detail.items).toHaveLength(1);
    expect(detail.wishRequests).toHaveLength(1);
  });

  it('broadcasts order.submitted with count = items + new wishes', async () => {
    const { h, diner, family, dish } = await seedFamily();
    const { orders, emitted } = withRecordingRealtime(h);
    await orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: {
        ...MEAL,
        items: [{ dishId: dish.id, quantity: 1 }],
        wishes: [{ dishName: '心愿一' }, { dishName: '心愿二' }],
      },
    });
    const submitted = emitted.find((e) => e.event === WS_EVENTS.ORDER_SUBMITTED);
    expect(submitted).toBeDefined();
    expect(submitted!.room).toBe(`family:${family.id}`);
    expect(submitted!.payload.count).toBe(3);
  });

  it('rejects an append that would exceed the 20-wish cap (E1001)', async () => {
    const { h, diner, diner2, family, dish } = await seedFamily();
    const first = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    // 直接预置 19 条心愿，模拟已接近上限的一餐。
    const state = (h.repos as unknown as {
      _state: {
        mealOrders: { id: string; wishRequests: unknown[] }[];
      };
    })._state;
    const row = state.mealOrders.find((o) => o.id === first.orderId)!;
    row.wishRequests = Array.from({ length: 19 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      requesterId: diner.user.id,
      requesterName: '食客',
      dishName: `心愿${i}`,
      remark: null,
      status: 'PENDING',
      replyNote: null,
      repliedBy: null,
      repliedAt: null,
      createdAt: '2026-01-01T00:00:00.000Z',
    }));

    await expectAppError(
      () =>
        h.orders.createOrAppend({
          familyId: family.id,
          userId: diner2.user.id,
          userName: '食客二号',
          body: {
            ...MEAL,
            items: [],
            wishes: [{ dishName: '第20条' }, { dishName: '第21条' }],
          },
        }),
      ERROR_CODES.VALIDATION_FAILED,
    );
  });
});

describe('OrdersService — v1.2 O16 大厨回复心愿菜', () => {
  async function seedWishOrder() {
    const seeded = await seedFamily();
    const { h, diner, family, dish } = seeded;
    const created = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: {
        ...MEAL,
        items: [{ dishId: dish.id, quantity: 1 }],
        wishes: [{ dishName: '可乐鸡翅', remark: '少甜' }],
      },
    });
    return { ...seeded, created, wishId: created.wishRequests![0]!.id };
  }

  it('accepts a wish and records replyNote/repliedBy/repliedAt', async () => {
    const { h, chef, family, created, wishId } = await seedWishOrder();
    h.clock.set(new Date('2026-02-02T10:00:00.000Z'));
    const order = await h.orders.replyWish({
      familyId: family.id,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: created.orderId,
      wishId,
      body: { status: 'ACCEPTED', replyNote: '  明天做  ' },
    });
    const wish = order.wishRequests.find((w) => w.id === wishId)!;
    expect(wish.status).toBe('ACCEPTED');
    expect(wish.replyNote).toBe('明天做');
    expect(wish.repliedBy).toBe(chef.user.id);
    expect(wish.repliedAt).toBe('2026-02-02T10:00:00.000Z');
  });

  it('declines a wish and nulls a blank replyNote', async () => {
    const { h, chef, family, created, wishId } = await seedWishOrder();
    const order = await h.orders.replyWish({
      familyId: family.id,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: created.orderId,
      wishId,
      body: { status: 'DECLINED', replyNote: '   ' },
    });
    const wish = order.wishRequests.find((w) => w.id === wishId)!;
    expect(wish.status).toBe('DECLINED');
    expect(wish.replyNote).toBeNull();
  });

  it('broadcasts order.wish.replied to the family room', async () => {
    const { h, chef, family, created, wishId } = await seedWishOrder();
    const { orders, emitted } = withRecordingRealtime(h);
    await orders.replyWish({
      familyId: family.id,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: created.orderId,
      wishId,
      body: { status: 'ACCEPTED', replyNote: '安排' },
    });
    const replied = emitted.find((e) => e.event === WS_EVENTS.ORDER_WISH_REPLIED);
    expect(replied).toBeDefined();
    expect(replied!.room).toBe(`family:${family.id}`);
    expect(replied!.payload).toMatchObject({
      orderId: created.orderId,
      wishId,
      dishName: '可乐鸡翅',
      status: 'ACCEPTED',
      byChefName: '大厨',
      replyNote: '安排',
    });
  });

  it('throws E4008 for an unknown wishId', async () => {
    const { h, chef, family, created } = await seedWishOrder();
    await expectAppError(
      () =>
        h.orders.replyWish({
          familyId: family.id,
          chefId: chef.user.id,
          chefName: '大厨',
          orderId: created.orderId,
          wishId: '00000000-0000-4000-8000-0000000000ff',
          body: { status: 'ACCEPTED' },
        }),
      ERROR_CODES.ORDER_WISH_NOT_FOUND,
    );
  });

  it('throws E4004 when the order is COMPLETED', async () => {
    const { h, chef, family, created, wishId } = await seedWishOrder();
    await h.orders.decideItem({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId, itemId: created.items[0]!.id,
      body: { action: 'CONFIRM' },
    });
    await h.orders.lock({ familyId: family.id, chefId: chef.user.id, chefName: '大厨', orderId: created.orderId });
    await h.orders.approve({ familyId: family.id, chefId: chef.user.id, orderId: created.orderId });
    await h.orders.complete({ familyId: family.id, chefId: chef.user.id, orderId: created.orderId });

    await expectAppError(
      () =>
        h.orders.replyWish({
          familyId: family.id, chefId: chef.user.id, chefName: '大厨',
          orderId: created.orderId, wishId, body: { status: 'ACCEPTED' },
        }),
      ERROR_CODES.ORDER_STATE_CONFLICT,
    );
  });

  it('throws E4004 when the order is CANCELLED', async () => {
    const { h, chef, family, created, wishId } = await seedWishOrder();
    await h.orders.cancel({
      familyId: family.id, orderId: created.orderId,
      chefId: chef.user.id, chefName: '大厨',
    });
    await expectAppError(
      () =>
        h.orders.replyWish({
          familyId: family.id, chefId: chef.user.id, chefName: '大厨',
          orderId: created.orderId, wishId, body: { status: 'ACCEPTED' },
        }),
      ERROR_CODES.ORDER_STATE_CONFLICT,
    );
  });

  it('blocks a chef who does not own the order (E2011)', async () => {
    const { h, chef, family, created, wishId } = await seedWishOrder();
    const state = (h.repos as unknown as {
      _state: { mealOrders: { id: string; chefUserId: string | null }[] };
    })._state;
    const row = state.mealOrders.find((o) => o.id === created.orderId)!;
    row.chefUserId = '00000000-0000-4000-8000-000000000099';

    await expectAppError(
      () =>
        h.orders.replyWish({
          familyId: family.id, chefId: chef.user.id, chefName: '大厨',
          orderId: created.orderId, wishId, body: { status: 'ACCEPTED' },
        }),
      ERROR_CODES.FAMILY_CHEF_STATE_CONFLICT,
    );
  });

  it('keeps an OPEN order alive when withdrawing the last dish item if active wishes remain', async () => {
    const { h, diner, family, created } = await seedWishOrder();
    const res = await h.orders.removeItem({
      familyId: family.id,
      userId: diner.user.id,
      orderId: created.orderId,
      itemId: created.items[0]!.id,
    });
    expect(res).toEqual({ removed: true, orderCancelled: false });

    const detail = await h.orders.detail(family.id, created.orderId);
    expect(detail.status).toBe('OPEN');
    expect(detail.items).toHaveLength(0);
    expect(detail.wishRequests).toHaveLength(1);
  });

  it('allows wish-only orders with an ACCEPTED wish to lock, approve, and complete', async () => {
    const { h, chef, diner, family } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: { ...MEAL, items: [], wishes: [{ dishName: '妈妈牌红烧排骨' }] },
    });
    const wishId = created.wishRequests![0]!.id;

    // 未接单前锁单开火 → 无有效菜品（E4003）
    await h.orders.lock({
      familyId: family.id,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: created.orderId,
    });
    await expectAppError(
      () =>
        h.orders.approve({
          familyId: family.id,
          chefId: chef.user.id,
          orderId: created.orderId,
        }),
      ERROR_CODES.ORDER_NO_CONFIRMED_ITEMS,
    );

    // 接单后（LOCKED 状态下 O16 仍允许回复）即可正常开火并完结
    await h.orders.replyWish({
      familyId: family.id,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: created.orderId,
      wishId,
      body: { status: 'ACCEPTED', replyNote: '安排' },
    });
    const approved = await h.orders.approve({
      familyId: family.id,
      chefId: chef.user.id,
      orderId: created.orderId,
    });
    expect(approved.status).toBe('APPROVED');

    const completed = await h.orders.complete({
      familyId: family.id,
      chefId: chef.user.id,
      orderId: created.orderId,
    });
    expect(completed.status).toBe('COMPLETED');
  });
});

// ============ v1.3 O17 一键接单开火 ============
describe('OrdersService — v1.3 O17 一键同意并开火', () => {
  it('confirms all PENDING items and accepts PENDING wishes, then generates the shopping list', async () => {
    const { h, chef, diner, family, dish, dish2 } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: {
        ...MEAL,
        items: [
          { dishId: dish.id, quantity: 1 },
          { dishId: dish2.id, quantity: 1 },
        ],
        wishes: [{ dishName: '可乐鸡翅' }, { dishName: '糖醋里脊' }],
      },
    });

    h.clock.set(new Date('2026-03-03T11:00:00.000Z'));
    const res = await h.orders.fastApprove({
      familyId: family.id,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: created.orderId,
    });

    expect(res.status).toBe('APPROVED');
    expect(res.approvedAt).toBe('2026-03-03T11:00:00.000Z');
    expect(res.autoConfirmedItemCount).toBe(2);
    expect(res.autoAcceptedWishCount).toBe(2);
    expect(res.shoppingListSummary.MAIN).toBeGreaterThan(0);

    expect(res.order.status).toBe('APPROVED');
    expect(res.order.items.every((i) => i.status === 'CONFIRMED')).toBe(true);
    expect(res.order.wishRequests.every((w) => w.status === 'ACCEPTED')).toBe(true);
    expect(res.order.wishRequests[0]!.repliedBy).toBe(chef.user.id);
    expect(res.order.wishRequests[0]!.repliedAt).toBe('2026-03-03T11:00:00.000Z');
    // OPEN 直接开火：补写锁单人/锁单时间
    expect(res.order.lockedBy).toBe(chef.user.id);
    expect(res.order.lockedAt).toBe('2026-03-03T11:00:00.000Z');

    const list = await h.orders.shoppingList(family.id, created.orderId);
    expect(list.groups.length).toBeGreaterThan(0);
  });

  it('works directly from LOCKED and keeps the existing lock snapshot', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await h.orders.decideItem({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId, itemId: created.items[0]!.id,
      body: { action: 'CONFIRM' },
    });
    await h.orders.lock({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId,
    });
    const locked = await h.orders.detail(family.id, created.orderId);
    h.clock.advanceMs(60_000);

    const res = await h.orders.fastApprove({
      familyId: family.id,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: created.orderId,
    });
    expect(res.status).toBe('APPROVED');
    expect(res.autoConfirmedItemCount).toBe(0);
    expect(res.order.lockedBy).toBe(chef.user.id);
    // 保留原锁单时间，不覆盖成开火时间
    expect(res.order.lockedAt).toBe(locked.lockedAt);
  });

  it('can skip accepting pending wishes (acceptPendingWishes: false)', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: {
        ...MEAL,
        items: [{ dishId: dish.id, quantity: 1 }],
        wishes: [{ dishName: '可乐鸡翅' }],
      },
    });
    const res = await h.orders.fastApprove({
      familyId: family.id,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: created.orderId,
      acceptPendingWishes: false,
    });
    expect(res.autoAcceptedWishCount).toBe(0);
    expect(res.order.wishRequests[0]!.status).toBe('PENDING');
  });

  it('throws E4006 when there are no confirmed items and no wishes left', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await h.orders.decideItem({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId, itemId: created.items[0]!.id,
      body: { action: 'REJECT', reason: '今天没排骨' },
    });
    await expectAppError(
      () =>
        h.orders.fastApprove({
          familyId: family.id, chefId: chef.user.id, chefName: '大厨',
          orderId: created.orderId,
        }),
      ERROR_CODES.ORDER_NO_CONFIRMED_ITEMS,
    );
  });

  it('rejects a repeated fast-approve on an APPROVED order (E4004)', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await h.orders.fastApprove({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId,
    });
    await expectAppError(
      () =>
        h.orders.fastApprove({
          familyId: family.id, chefId: chef.user.id, chefName: '大厨',
          orderId: created.orderId,
        }),
      ERROR_CODES.ORDER_STATE_CONFLICT,
    );
  });

  it('broadcasts order.approved to the family room', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    const { orders, emitted } = withRecordingRealtime(h);
    await orders.fastApprove({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId,
    });
    const approved = emitted.find((e) => e.event === WS_EVENTS.ORDER_APPROVED);
    expect(approved).toBeDefined();
    expect(approved!.room).toBe(`family:${family.id}`);
    expect(approved!.payload.orderId).toBe(created.orderId);
  });
});

// ============ v1.3 O12 常备调料切换 + 重新开火保持 ============
describe('OrdersService — v1.3 O12 采购项常备调料切换', () => {
  it('toggles isPantryStaple both ways and reports inPantrySection', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await h.orders.fastApprove({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId,
    });
    const list = await h.orders.shoppingList(family.id, created.orderId);
    const pork = list.groups.flatMap((g) => g.items).find((i) => i.nameNormalized === '猪排骨')!;
    expect(pork.isPantryStaple).toBe(false);

    const marked = await h.orders.toggleShoppingItem({
      familyId: family.id, orderId: created.orderId, itemId: pork.id,
      isPantryStaple: true,
    });
    expect(marked.isPantryStaple).toBe(true);
    expect(marked.inPantrySection).toBe(true);

    const afterMark = await h.orders.shoppingList(family.id, created.orderId);
    expect(afterMark.pantryItems.map((i) => i.nameNormalized)).toContain('猪排骨');

    const unmarked = await h.orders.toggleShoppingItem({
      familyId: family.id, orderId: created.orderId, itemId: pork.id,
      isPantryStaple: false,
    });
    expect(unmarked.isPantryStaple).toBe(false);
    expect(unmarked.inPantrySection).toBe(false);
  });

  it('keeps the chef’s isPantryStaple choice across re-firing', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await h.orders.fastApprove({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId,
    });
    const before = await h.orders.shoppingList(family.id, created.orderId);
    const pork = before.groups.flatMap((g) => g.items).find((i) => i.nameNormalized === '猪排骨')!;
    await h.orders.toggleShoppingItem({
      familyId: family.id, orderId: created.orderId, itemId: pork.id,
      isPantryStaple: true,
    });

    // APPROVED → LOCKED → 重新开火
    const detail = await h.orders.detail(family.id, created.orderId);
    await h.repos.mealOrders.transition(family.id, created.orderId, {
      from: 'APPROVED', to: 'LOCKED', version: detail.version,
    });
    await h.orders.fastApprove({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId,
    });

    const after = await h.orders.shoppingList(family.id, created.orderId);
    const porkAfter = after.pantryItems.find((i) => i.nameNormalized === '猪排骨');
    expect(porkAfter).toBeDefined();
    expect(porkAfter!.isPantryStaple).toBe(true);
    // 已买状态同样保留
    expect(porkAfter!.isBought).toBe(false);
  });
});

// ============ v1.3 O14 食客夸菜 / 反馈 ============
describe('OrdersService — v1.3 O14 食客夸菜与反馈', () => {
  async function seedOrderWithReviewDish() {
    const seeded = await seedFamily();
    const { h, diner, family, dish } = seeded;
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    return { ...seeded, created };
  }

  it('lets a diner submit a LIKE with no text and does not touch dish.myNotes', async () => {
    const { h, diner, family, dish, created } = await seedOrderWithReviewDish();
    const review = await h.orders.createReview({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      orderId: created.orderId,
      body: { dishId: dish.id, reaction: 'LIKE' },
    });
    expect(review.dishId).toBe(dish.id);

    const detail = await h.dishes.detail(family.id, dish.id);
    expect(detail.myNotes).toBeNull();
    expect(detail.recentReviews[0]!.reaction).toBe('LIKE');
    expect(detail.recentReviews[0]!.content).toBe('好吃，下次还想吃！');
    expect(detail.recentReviews[0]!.authorRole).toBe('DINER');
  });

  it('stores quickTags deduped and derives content from them when body text is empty', async () => {
    const { h, diner, family, dish, created } = await seedOrderWithReviewDish();
    await h.orders.createReview({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      orderId: created.orderId,
      body: {
        dishId: dish.id,
        reaction: 'LIKE',
        quickTags: ['超下饭', ' 超下饭 ', '咸淡刚好', '', '火候绝了'],
      },
    });
    const detail = await h.dishes.detail(family.id, dish.id);
    expect(detail.recentReviews[0]!.quickTags).toEqual([
      '超下饭', '咸淡刚好', '火候绝了',
    ]);
    expect(detail.recentReviews[0]!.content).toBe('超下饭 · 咸淡刚好 · 火候绝了');
  });

  it('still writes 【复盘】 into myNotes when the chef reviews their own dish', async () => {
    const { h, chef, family, dish, created } = await seedOrderWithReviewDish();
    await h.orders.createReview({
      familyId: family.id, userId: chef.user.id, userName: '大厨',
      orderId: created.orderId,
      body: { dishId: dish.id, reaction: 'NOTE', content: '下次少放糖' },
    });
    const detail = await h.dishes.detail(family.id, dish.id);
    expect(detail.myNotes).toContain('【复盘】下次少放糖');
    expect(detail.recentReviews[0]!.authorRole).toBe('CHEF');
  });

  it('rejects reviewing a CANCELLED order (E4004)', async () => {
    const { h, chef, diner, family, dish, created } = await seedOrderWithReviewDish();
    await h.orders.cancel({
      familyId: family.id, orderId: created.orderId,
      chefId: chef.user.id, chefName: '大厨',
    });
    await expectAppError(
      () =>
        h.orders.createReview({
          familyId: family.id, userId: diner.user.id, userName: '食客',
          orderId: created.orderId,
          body: { dishId: dish.id, reaction: 'LIKE' },
        }),
      ERROR_CODES.ORDER_STATE_CONFLICT,
    );
  });

  it('rejects a dish from another family (E3001)', async () => {
    const { h, chef, diner, family, created } = await seedOrderWithReviewDish();
    const other = await h.family.createFamily({ userId: chef.user.id, name: '另一家' });
    const foreignDish = await h.dishes.create({
      familyId: other.id, userId: chef.user.id, userName: '大厨',
      body: {
        name: '外家菜', category: 'OTHER', status: 'CAN_COOK',
        externalLinks: [], ingredients: [],
      },
    });
    await expectAppError(
      () =>
        h.orders.createReview({
          familyId: family.id, userId: diner.user.id, userName: '食客',
          orderId: created.orderId,
          body: { dishId: foreignDish.id, reaction: 'LIKE' },
        }),
      ERROR_CODES.DISH_NOT_FOUND,
    );
  });

  it('rejects an order belonging to another family (family isolation)', async () => {
    const { h, diner, family, dish } = await seedFamily();
    const other = await h.family.createFamily({ userId: diner.user.id, name: '另一家' });
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    // 用「另一家」做隔离条件访问本家订单 → 视为订单不存在
    await expectAppError(
      () =>
        h.orders.createReview({
          familyId: other.id, userId: diner.user.id, userName: '食客',
          orderId: created.orderId,
          body: { dishId: dish.id, reaction: 'LIKE' },
        }),
      ERROR_CODES.VALIDATION_FAILED,
    );
  });

  it('aggregates likeCount on dish DTOs and broadcasts ORDER_REVIEW_ADDED', async () => {
    const { h, chef, diner, diner2, family, dish, created } = await seedOrderWithReviewDish();
    const { orders, emitted } = withRecordingRealtime(h);
    await orders.createReview({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      orderId: created.orderId,
      body: { dishId: dish.id, reaction: 'LIKE' },
    });
    await orders.createReview({
      familyId: family.id, userId: diner2.user.id, userName: '食客二号',
      orderId: created.orderId,
      body: { dishId: dish.id, reaction: 'LIKE', quickTags: ['超下饭'] },
    });
    // NOTE 不计入点赞
    await orders.createReview({
      familyId: family.id, userId: chef.user.id, userName: '大厨',
      orderId: created.orderId,
      body: { dishId: dish.id, reaction: 'NOTE', content: '咸了' },
    });

    const detail = await h.dishes.detail(family.id, dish.id);
    expect(detail.likeCount).toBe(2);
    const list = await h.dishes.list({
      familyId: family.id, viewerId: diner.user.id,
      query: { scope: 'ALL', page: 1, pageSize: 20 },
    });
    expect(list.items.find((i) => i.id === dish.id)!.likeCount).toBe(2);

    const added = emitted.filter((e) => e.event === WS_EVENTS.ORDER_REVIEW_ADDED);
    expect(added).toHaveLength(3);
    expect(added[0]!.room).toBe(`family:${family.id}`);
    expect(added[0]!.payload).toMatchObject({
      orderId: created.orderId,
      dishId: dish.id,
      dishName: '红烧排骨',
      authorName: '食客',
      reaction: 'LIKE',
    });
  });
});

// ============ v1.3 边界补强：纯心愿单 / O12 双字段 / O8 重开火 ============
describe('OrdersService — v1.3 边界补强', () => {
  it('fast-approves a wish-only order (0 dishes) when pending wishes are accepted', async () => {
    const { h, chef, diner, family } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [], wishes: [{ dishName: '可乐鸡翅' }] },
    });
    expect(created.items).toHaveLength(0);

    const res = await h.orders.fastApprove({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId,
    });
    expect(res.status).toBe('APPROVED');
    expect(res.autoConfirmedItemCount).toBe(0);
    expect(res.autoAcceptedWishCount).toBe(1);
    expect(res.order.wishRequests[0]!.status).toBe('ACCEPTED');
    expect(res.shoppingListSummary).toEqual({ MAIN: 0, AUXILIARY: 0, SEASONING: 0 });

    const list = await h.orders.shoppingList(family.id, created.orderId);
    expect(list.groups.flatMap((g) => g.items)).toHaveLength(0);
    expect(list.pantryItems).toHaveLength(0);
  });

  it('rejects a wish-only order with acceptPendingWishes=false (E4006)', async () => {
    const { h, chef, diner, family } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [], wishes: [{ dishName: '可乐鸡翅' }] },
    });
    await expectAppError(
      () =>
        h.orders.fastApprove({
          familyId: family.id, chefId: chef.user.id, chefName: '大厨',
          orderId: created.orderId, acceptPendingWishes: false,
        }),
      ERROR_CODES.ORDER_NO_CONFIRMED_ITEMS,
    );
    // 事务回滚：订单仍停留在 OPEN，心愿菜仍是 PENDING
    const detail = await h.orders.detail(family.id, created.orderId);
    expect(detail.status).toBe('OPEN');
    expect(detail.wishRequests[0]!.status).toBe('PENDING');
  });

  it('updates isBought and isPantryStaple in the same O12 patch', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await h.orders.fastApprove({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId,
    });
    const list = await h.orders.shoppingList(family.id, created.orderId);
    const pork = list.groups.flatMap((g) => g.items)
      .find((i) => i.nameNormalized === '猪排骨')!;

    const updated = await h.orders.toggleShoppingItem({
      familyId: family.id, orderId: created.orderId, itemId: pork.id,
      isBought: true, isPantryStaple: true,
    });
    expect(updated.isBought).toBe(true);
    expect(updated.isPantryStaple).toBe(true);
    expect(updated.inPantrySection).toBe(true);

    const after = await h.orders.shoppingList(family.id, created.orderId);
    const moved = after.pantryItems.find((i) => i.id === pork.id)!;
    expect(moved.isBought).toBe(true);
    expect(after.groups.flatMap((g) => g.items).some((i) => i.id === pork.id)).toBe(false);
  });

  it('rejects an O12 patch with neither field (E1001)', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await h.orders.fastApprove({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId,
    });
    const list = await h.orders.shoppingList(family.id, created.orderId);
    const pork = list.groups.flatMap((g) => g.items)
      .find((i) => i.nameNormalized === '猪排骨')!;
    await expectAppError(
      () => h.orders.toggleShoppingItem({
        familyId: family.id, orderId: created.orderId, itemId: pork.id,
      }),
      ERROR_CODES.VALIDATION_FAILED,
    );
  });

  it('preserves a chef-toggled isPantryStaple across an O8 re-approve', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await h.orders.fastApprove({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId,
    });
    const list = await h.orders.shoppingList(family.id, created.orderId);
    const pork = list.groups.flatMap((g) => g.items)
      .find((i) => i.nameNormalized === '猪排骨')!;
    await h.orders.toggleShoppingItem({
      familyId: family.id, orderId: created.orderId, itemId: pork.id,
      isPantryStaple: true,
    });

    const detail = await h.orders.detail(family.id, created.orderId);
    await h.repos.mealOrders.transition(family.id, created.orderId, {
      from: 'APPROVED', to: 'LOCKED', version: detail.version,
    });
    const approved = await h.orders.approve({
      familyId: family.id, chefId: chef.user.id, orderId: created.orderId,
    });
    expect(approved.status).toBe('APPROVED');

    const after = await h.orders.shoppingList(family.id, created.orderId);
    expect(after.pantryItems.some((i) => i.nameNormalized === '猪排骨')).toBe(true);
  });

  it('keeps myNotes untouched for a diner NOTE with quickTags, and stores the tags', async () => {
    const { h, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });

    await h.orders.createReview({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      orderId: created.orderId,
      body: {
        dishId: dish.id,
        reaction: 'NOTE',
        quickTags: ['偏咸', '火候刚好', '偏咸'],
        content: '今天盐多了一点点',
      },
    });
    const detail = await h.dishes.detail(family.id, dish.id);
    expect(detail.myNotes).toBeNull();
    expect(detail.recentReviews[0]!.reaction).toBe('NOTE');
    expect(detail.recentReviews[0]!.quickTags).toEqual(['偏咸', '火候刚好']);
    expect(detail.recentReviews[0]!.content).toBe('今天盐多了一点点');
    expect(detail.likeCount).toBe(0);
  });
});

describe('OrdersService — v1.3 O17/O12 统计口径与广播', () => {
  it('guards the OPEN/LOCKED → APPROVED transition with a version CAS', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    const snapshot = await h.orders.detail(family.id, created.orderId);

    // 不同版本的过期快照无法迁移（模拟并发下第二个请求读到旧 version）。
    const stale = await h.repos.mealOrders.transition(family.id, created.orderId, {
      from: 'OPEN', to: 'APPROVED', version: snapshot.version + 99,
    });
    expect(stale).toBeNull();

    const first = await h.repos.mealOrders.transition(family.id, created.orderId, {
      from: 'OPEN', to: 'APPROVED', version: snapshot.version,
      lockedBy: chef.user.id, lockedAt: h.clock.now(), approvedAt: h.clock.now(),
    });
    expect(first?.status).toBe('APPROVED');
    expect(first?.version).toBe(snapshot.version + 1);

    // 同一快照的第二次提交（状态与版本均已变化）→ 拒绝。
    const replay = await h.repos.mealOrders.transition(family.id, created.orderId, {
      from: 'OPEN', to: 'APPROVED', version: snapshot.version,
    });
    expect(replay).toBeNull();
  });

  it('keeps shoppingListSummary recipe-based when isPantryStaple is overridden and manual items exist', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    const first = await h.orders.fastApprove({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId,
    });
    // 红烧排骨：排骨 MAIN、生抽 + 盐 SEASONING
    expect(first.shoppingListSummary).toEqual({ MAIN: 1, AUXILIARY: 0, SEASONING: 2 });

    const list = await h.orders.shoppingList(family.id, created.orderId);
    const pork = list.groups.flatMap((g) => g.items)
      .find((i) => i.nameNormalized === '猪排骨')!;
    await h.orders.toggleShoppingItem({
      familyId: family.id, orderId: created.orderId, itemId: pork.id,
      isPantryStaple: true,
    });
    await h.orders.addManualItem({
      familyId: family.id, orderId: created.orderId,
      body: { name: '保鲜膜', displayText: '1 卷', category: 'AUXILIARY', isPantryStaple: false },
    });

    const detail = await h.orders.detail(family.id, created.orderId);
    await h.repos.mealOrders.transition(family.id, created.orderId, {
      from: 'APPROVED', to: 'LOCKED', version: detail.version,
    });
    const second = await h.orders.approve({
      familyId: family.id, chefId: chef.user.id, orderId: created.orderId,
    });
    // 手动项不计入菜品配料统计；常备调料切换也不改变分类计数
    expect(second.shoppingListSummary).toEqual({ MAIN: 1, AUXILIARY: 0, SEASONING: 2 });

    const after = await h.orders.shoppingList(family.id, created.orderId);
    expect(after.pantryItems.some((i) => i.nameNormalized === '猪排骨')).toBe(true);
    const manual = [...after.groups.flatMap((g) => g.items), ...after.pantryItems]
      .find((i) => i.nameNormalized === '保鲜膜');
    expect(manual?.isManual).toBe(true);
  });

  it('broadcasts SHOPPING_ITEM_BOUGHT with both flags on O12', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    const { orders, emitted } = withRecordingRealtime(h);
    await orders.fastApprove({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId,
    });
    const list = await orders.shoppingList(family.id, created.orderId);
    const pork = list.groups.flatMap((g) => g.items)
      .find((i) => i.nameNormalized === '猪排骨')!;
    emitted.length = 0;

    await orders.toggleShoppingItem({
      familyId: family.id, orderId: created.orderId, itemId: pork.id,
      isBought: true, isPantryStaple: true,
    });

    const bought = emitted.find((e) => e.event === WS_EVENTS.SHOPPING_ITEM_BOUGHT);
    expect(bought).toBeDefined();
    expect(bought!.room).toBe(`family:${family.id}`);
    expect(bought!.payload).toMatchObject({
      orderId: created.orderId,
      itemId: pork.id,
      isBought: true,
      isPantryStaple: true,
    });
  });
});

// ===== v1.4 一顿饭一道菜只点一次（E4009 / uq_order_active_dish） =====
/** 用可观测的推送派发器重建 OrdersService，捕获离线推送文案。 */
function withRecordingPush(h: ReturnType<typeof createHarness>) {
  const messages: { event: string; title: string; body: string }[] = [];
  const orders = new OrdersService(
    h.repos,
    h.clock,
    h.merge,
    h.realtime,
    new PushDispatcherService({
      dispatch(m) {
        messages.push({ event: m.event, title: m.title, body: m.body });
      },
    }),
  );
  return { orders, messages };
}

describe('OrdersService — v1.4 同餐单菜唯一', () => {
  it('rejects a second diner ordering the same dish in the same meal (E4009)', async () => {
    const { h, diner, diner2, family, dish } = await seedFamily();
    await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });

    const err = await expectAppError(
      () =>
        h.orders.createOrAppend({
          familyId: family.id, userId: diner2.user.id, userName: '食客二号',
          body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
        }),
      ERROR_CODES.ORDER_DISH_ALREADY_SELECTED,
    );
    expect(err.details).toMatchObject({ dishId: dish.id, dishName: '红烧排骨' });
  });

  it('rejects the same diner appending the same dish again (E4009)', async () => {
    const { h, diner, family, dish } = await seedFamily();
    await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await expectAppError(
      () =>
        h.orders.createOrAppend({
          familyId: family.id, userId: diner.user.id, userName: '食客',
          body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
        }),
      ERROR_CODES.ORDER_DISH_ALREADY_SELECTED,
    );
  });

  it('rejects duplicate dishIds inside a single request (E4009)', async () => {
    const { h, diner, family, dish } = await seedFamily();
    const err = await expectAppError(
      () =>
        h.orders.createOrAppend({
          familyId: family.id, userId: diner.user.id, userName: '食客',
          body: {
            ...MEAL,
            items: [
              { dishId: dish.id, quantity: 1 },
              { dishId: dish.id, quantity: 1 },
            ],
          },
        }),
      ERROR_CODES.ORDER_DISH_ALREADY_SELECTED,
    );
    expect(err.details).toMatchObject({ dishId: dish.id });
    // 事务外拦截：订单不应被创建。
    const list = await h.orders.list(family.id, { date: MEAL.mealDate });
    expect(list.orders).toHaveLength(0);
  });

  it('allows re-ordering after the diner withdraws (O5) or the chef rejects (O6)', async () => {
    const { h, chef, diner, diner2, family, dish, dish2 } = await seedFamily();
    // 场景 A：发起人撤回后，另一位家人可以再点。
    const first = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await h.orders.createOrAppend({
      familyId: family.id, userId: diner2.user.id, userName: '食客二号',
      body: { ...MEAL, items: [{ dishId: dish2.id, quantity: 1 }] },
    });
    await h.orders.removeItem({
      familyId: family.id, userId: diner.user.id, orderId: first.orderId,
      itemId: first.items[0]!.id,
    });
    const reordered = await h.orders.createOrAppend({
      familyId: family.id, userId: diner2.user.id, userName: '食客二号',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    expect(reordered.appendedToExisting).toBe(true);

    // 场景 B：大厨 REJECT 后，另一道被驳回的菜可以重新点。
    const detail = await h.orders.detail(family.id, first.orderId);
    const item2 = detail.items.find((i) => i.dishId === dish2.id)!;
    await h.orders.decideItem({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: first.orderId, itemId: item2.id,
      body: { action: 'REJECT', reason: '今天买不到番茄' },
    });
    const again = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish2.id, quantity: 1 }] },
    });
    expect(again.orderId).toBe(first.orderId);
  });

  it('rejects an O6 ADJUST that swaps to a dish already in the order (E4009)', async () => {
    const { h, chef, diner, diner2, family, dish, dish2 } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    const second = await h.orders.createOrAppend({
      familyId: family.id, userId: diner2.user.id, userName: '食客二号',
      body: { ...MEAL, items: [{ dishId: dish2.id, quantity: 1 }] },
    });
    const target = second.items[0]!.id;

    await expectAppError(
      () =>
        h.orders.decideItem({
          familyId: family.id, chefId: chef.user.id, chefName: '大厨',
          orderId: created.orderId, itemId: target,
          body: { action: 'ADJUST', adjustment: { newDishId: dish.id } },
        }),
      ERROR_CODES.ORDER_DISH_ALREADY_SELECTED,
    );
    // 事务/ CAS 未写入：该明细仍是 PENDING。
    const detail = await h.orders.detail(family.id, created.orderId);
    expect(detail.items.find((i) => i.id === target)!.status).toBe('PENDING');
  });

  it('keeps breakfast/lunch/dinner independent and labels each fire push correctly', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const { orders, messages } = withRecordingPush(h);
    const body = { items: [{ dishId: dish.id, quantity: 1 }] };
    const types = ['BREAKFAST', 'LUNCH', 'DINNER'] as const;
    const labels = { BREAKFAST: '早餐', LUNCH: '午餐', DINNER: '晚餐' };

    for (const mealType of types) {
      const created = await orders.createOrAppend({
        familyId: family.id, userId: diner.user.id, userName: '食客',
        body: { mealDate: MEAL.mealDate, mealType, ...body },
      });
      expect(created.items).toHaveLength(1);
      await orders.fastApprove({
        familyId: family.id, chefId: chef.user.id, chefName: '大厨',
        orderId: created.orderId,
      });
    }

    const approvals = messages.filter((m) => m.event === 'order.approved');
    expect(approvals).toHaveLength(3);
    for (const mealType of types) {
      expect(
        approvals.some(
          (m) => m.body.includes(labels[mealType]) && m.body.includes(MEAL.mealDate),
        ),
      ).toBe(true);
    }
    // 三餐各自独立存在
    const list = await orders.list(family.id, { date: MEAL.mealDate });
    expect(list.orders.map((o) => o.mealType).sort()).toEqual([
      'BREAKFAST',
      'DINNER',
      'LUNCH',
    ]);
  });

  it('labels the O8 approve push by meal type (breakfast shown as 早餐)', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const { orders, messages } = withRecordingPush(h);
    const created = await orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: {
        mealDate: MEAL.mealDate, mealType: 'BREAKFAST',
        items: [{ dishId: dish.id, quantity: 1 }],
      },
    });
    await orders.decideItem({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId, itemId: created.items[0]!.id,
      body: { action: 'CONFIRM' },
    });
    await orders.lock({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId,
    });
    await orders.approve({
      familyId: family.id, chefId: chef.user.id, orderId: created.orderId,
    });

    const approval = messages.find((m) => m.event === 'order.approved')!;
    expect(approval.body).toBe(`${MEAL.mealDate} 早餐已确认`);
  });

  it('rejects quantity > 1 on O2 create and O4 update (VALIDATION_FAILED)', async () => {
    const { h, diner, family, dish } = await seedFamily();
    await expectAppError(
      () =>
        h.orders.createOrAppend({
          familyId: family.id, userId: diner.user.id, userName: '食客',
          body: { ...MEAL, items: [{ dishId: dish.id, quantity: 2 }] },
        }),
      ERROR_CODES.VALIDATION_FAILED,
    );
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await expectAppError(
      () =>
        h.orders.updateItem({
          familyId: family.id, userId: diner.user.id, orderId: created.orderId,
          itemId: created.items[0]!.id, body: { quantity: 3 },
        }),
      ERROR_CODES.VALIDATION_FAILED,
    );
  });

  it('maps a raw uq_order_active_dish violation to E4009 instead of 500', async () => {
    const { h, diner, family, dish } = await seedFamily();
    const created = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    // 模拟并发：事务内预读时冲突行尚未可见，写库才被唯一索引挡下。
    const originalList = h.repos.orderItems.listForOrder.bind(h.repos.orderItems);
    h.repos.orderItems.listForOrder = async () => [];
    try {
      await expectAppError(
        () =>
          h.orders.createOrAppend({
            familyId: family.id, userId: diner.user.id, userName: '食客',
            body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
          }),
        ERROR_CODES.ORDER_DISH_ALREADY_SELECTED,
      );
    } finally {
      h.repos.orderItems.listForOrder = originalList;
    }
    const detail = await h.orders.detail(family.id, created.orderId);
    expect(detail.items).toHaveLength(1);
  });

  // ============ v1.5：三档评价 / 15 天默认好评 / 完结推送 / 按日查询 / 餐次截止 ============
  it('supports 3-tier dish ratings (EXCELLENT/GOOD/AVERAGE), blocks duplicate E4010, and computes ratingSummary', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const dish2 = await h.dishes.create({
      familyId: family.id,
      userId: chef.user.id,
      userName: '大厨',
      body: {
        name: '青椒土豆丝',
        category: 'VEGETABLE',
        status: 'CAN_COOK',
        ingredients: [],
      },
    });
    const created = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: {
        ...MEAL,
        items: [
          { dishId: dish.id, quantity: 1 },
          { dishId: dish2.id, quantity: 1 },
        ],
      },
    });
    await h.orders.fastApprove({
      familyId: family.id,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: created.orderId,
    });
    await h.orders.complete({
      familyId: family.id,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: created.orderId,
    });

    // 优 / 良 两档评价
    await h.orders.createReview({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      orderId: created.orderId,
      body: { dishId: dish.id, rating: 'EXCELLENT', quickTags: ['下饭'] },
    });
    await h.orders.createReview({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      orderId: created.orderId,
      body: { dishId: dish2.id, rating: 'GOOD', content: '火候刚刚好' },
    });

    // 同单同菜同食客重复评价 → E4010
    await expectAppError(
      () =>
        h.orders.createReview({
          familyId: family.id,
          userId: diner.user.id,
          userName: '食客',
          orderId: created.orderId,
          body: { dishId: dish.id, rating: 'AVERAGE', content: '改评' },
        }),
      ERROR_CODES.ORDER_ITEM_ALREADY_RATED,
    );

    const detail = await h.orders.detail(family.id, created.orderId);
    expect(detail.reviews).toHaveLength(2);
    expect(detail.reviews.find((r) => r.dishId === dish.id)?.rating).toBe('EXCELLENT');
    expect(detail.reviews.find((r) => r.dishId === dish2.id)?.rating).toBe('GOOD');

    const dishDetail = await h.dishes.detail(family.id, dish.id);
    expect(dishDetail.ratingSummary).toEqual({ EXCELLENT: 1, GOOD: 0, AVERAGE: 0 });
    expect(dishDetail.likeCount).toBe(1);
    const dish2Detail = await h.dishes.detail(family.id, dish2.id);
    expect(dish2Detail.ratingSummary).toEqual({ EXCELLENT: 0, GOOD: 1, AVERAGE: 0 });
    expect(dish2Detail.likeCount).toBe(0);
  });

  it('auto-fills EXCELLENT default reviews after 15 days idempotently without overwriting existing ratings', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const dish2 = await h.dishes.create({
      familyId: family.id,
      userId: chef.user.id,
      userName: '大厨',
      body: {
        name: '清炒西兰花',
        category: 'VEGETABLE',
        status: 'CAN_COOK',
        ingredients: [],
      },
    });
    const created = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: {
        ...MEAL,
        items: [
          { dishId: dish.id, quantity: 1 },
          { dishId: dish2.id, quantity: 1 },
        ],
      },
    });
    await h.orders.fastApprove({
      familyId: family.id,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: created.orderId,
    });
    await h.orders.complete({
      familyId: family.id,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: created.orderId,
    });
    // 食客先给 dish2 评了「良」，dish1 一直不评
    await h.orders.createReview({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      orderId: created.orderId,
      body: { dishId: dish2.id, rating: 'GOOD', content: '挺清爽' },
    });

    // 14 天尚未到期 → 不自动补评
    h.clock.advanceMs(14 * 24 * 60 * 60 * 1000);
    const before = await h.orders.detail(family.id, created.orderId);
    expect(before.reviews).toHaveLength(1);

    // 满 15 天 → 自动为未评的 dish1 补默认好评，不覆盖 dish2
    h.clock.advanceMs(24 * 60 * 60 * 1000);
    const after = await h.orders.detail(family.id, created.orderId);
    expect(after.reviews).toHaveLength(2);
    const autoReview = after.reviews.find((r) => r.dishId === dish.id)!;
    expect(autoReview.rating).toBe('EXCELLENT');
    expect(autoReview.isAutoDefault).toBe(true);
    expect(autoReview.content).toBe('15天未评价，系统默认好评');

    // 再次扫描幂等：不再新增
    const swept = await h.orders.sweepAutoDefaultReviews(family.id);
    expect(swept).toBe(0);
    const again = await h.orders.detail(family.id, created.orderId);
    expect(again.reviews).toHaveLength(2);
  });

  it('emits enriched order.completed WS payload and fires order.completed push on O10 complete', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    const { orders, messages } = withRecordingPush(h);
    const created = await orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: { ...MEAL, items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await orders.fastApprove({
      familyId: family.id,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: created.orderId,
    });
    await orders.complete({
      familyId: family.id,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: created.orderId,
    });

    const pushMsg = messages.find((m) => m.event === 'order.completed');
    expect(pushMsg).toBeDefined();
    expect(pushMsg!.title).toContain('开饭啦');
    expect(pushMsg!.body).toContain(MEAL.mealDate);
    expect(pushMsg!.body).toContain('晚餐');
  });

  it('defaults O1 list to today (Asia/Shanghai) and supports date range + includeActive', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    // 设为上海时间 2026-11-23 09:00（UTC 01:00）
    h.clock.set(new Date('2026-11-23T01:00:00.000Z'));

    const todayOrder = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: {
        mealDate: '2026-11-23',
        mealType: 'DINNER',
        items: [{ dishId: dish.id, quantity: 1 }],
      },
    });
    const tomorrowOrder = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: {
        mealDate: '2026-11-24',
        mealType: 'LUNCH',
        items: [{ dishId: dish.id, quantity: 1 }],
      },
    });
    // 把今日晚餐完结，只留明日午餐活跃
    await h.orders.fastApprove({
      familyId: family.id,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: todayOrder.orderId,
    });
    await h.orders.complete({
      familyId: family.id,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: todayOrder.orderId,
    });

    // 无参默认只查当天
    const defaultList = await h.orders.list(family.id, {});
    expect(defaultList.orders.map((o) => o.id)).toEqual([todayOrder.orderId]);

    // includeActive=true 并入明日活跃单
    const withActive = await h.orders.list(family.id, { includeActive: true });
    expect(withActive.orders.map((o) => o.id).sort()).toEqual(
      [todayOrder.orderId, tomorrowOrder.orderId].sort(),
    );

    // 区间查询 + status 过滤
    const rangeCompleted = await h.orders.list(family.id, {
      fromDate: '2026-11-22',
      toDate: '2026-11-24',
      status: 'COMPLETED',
    });
    expect(rangeCompleted.orders.map((o) => o.id)).toEqual([todayOrder.orderId]);
  });

  it('rejects creating/appending orders after meal cutoff time, on past dates, or when COMPLETED (E4001)', async () => {
    const { h, chef, diner, family, dish } = await seedFamily();
    // 设为上海时间 2026-11-23 21:35（晚餐 21:30 已截止，早餐 10:30 / 午餐 14:30 已截止）
    h.clock.set(new Date('2026-11-23T13:35:00.000Z'));

    // 过去日期 → E4001
    await expectAppError(
      () =>
        h.orders.createOrAppend({
          familyId: family.id,
          userId: diner.user.id,
          userName: '食客',
          body: {
            mealDate: '2026-11-22',
            mealType: 'DINNER',
            items: [{ dishId: dish.id, quantity: 1 }],
          },
        }),
      ERROR_CODES.ORDER_SLOT_CLOSED,
    );

    // 当天晚餐已过 21:30 → E4001
    await expectAppError(
      () =>
        h.orders.createOrAppend({
          familyId: family.id,
          userId: diner.user.id,
          userName: '食客',
          body: {
            mealDate: '2026-11-23',
            mealType: 'DINNER',
            items: [{ dishId: dish.id, quantity: 1 }],
          },
        }),
      ERROR_CODES.ORDER_SLOT_CLOSED,
    );

    // 明天午餐允许创建；完结后再加菜 → E4001
    const created = await h.orders.createOrAppend({
      familyId: family.id,
      userId: diner.user.id,
      userName: '食客',
      body: {
        mealDate: '2026-11-24',
        mealType: 'LUNCH',
        items: [{ dishId: dish.id, quantity: 1 }],
      },
    });
    await h.orders.fastApprove({
      familyId: family.id,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: created.orderId,
    });
    await h.orders.complete({
      familyId: family.id,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: created.orderId,
    });
    await expectAppError(
      () =>
        h.orders.createOrAppend({
          familyId: family.id,
          userId: diner.user.id,
          userName: '食客',
          body: {
            mealDate: '2026-11-24',
            mealType: 'LUNCH',
            items: [{ dishId: dish.id, quantity: 1 }],
          },
        }),
      ERROR_CODES.ORDER_SLOT_CLOSED,
    );
  });
});
