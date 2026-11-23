import { describe, expect, it } from 'vitest';
import { ERROR_CODES } from '@eatzy/shared';
import { createHarness } from '../test-support/harness';
import { AppException } from '../common/app-exception';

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
    email: 'chef@example.com', password: 'correct horse battery', nickname: '大厨',
  });
  const diner = await h.auth.register({
    email: 'diner@example.com', password: 'correct horse battery', nickname: '食客',
  });
  const family = await h.family.createFamily({ userId: chef.user.id, name: '我家' });
  await h.repos.familyMembers.addOrReactivate({
    familyId: family.id, userId: diner.user.id, role: 'DINER',
  });
  const otherFamily = await h.family.createFamily({
    userId: diner.user.id, name: '另一家',
  });
  return { h, chef, diner, family, otherFamily };
}

const baseDish = {
  name: '红烧排骨',
  category: 'MEAT' as const,
  status: 'CAN_COOK' as const,
  externalLinks: [],
  ingredients: [
    { displayName: '排骨', amount: 500, unit: 'g', category: 'MAIN' as const, isPantryStaple: false },
    { displayName: '生抽', amount: 2, unit: '勺', category: 'SEASONING' as const, isPantryStaple: true },
  ],
};

describe('DishesService — D2/D3 建菜与详情', () => {
  it('creates a dish and normalizes ingredient names/units', async () => {
    const { h, chef, family } = await seed();
    const detail = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨', body: baseDish,
    });
    expect(detail.name).toBe('红烧排骨');
    expect(detail.ingredients).toHaveLength(2);
    const pork = detail.ingredients.find((i) => i.displayName === '排骨')!;
    expect(pork.nameNormalized).toBe('猪排骨');
    expect(pork.unitGroup).toBe('WEIGHT');
    expect(pork.amount).toBe(500);
    const soy = detail.ingredients.find((i) => i.displayName === '生抽')!;
    expect(soy.unitGroup).toBe('SPOON');
    expect(soy.isPantryStaple).toBe(true);
  });

  it('orders ingredients by sortOrder', async () => {
    const { h, chef, family } = await seed();
    const detail = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨',
      body: {
        ...baseDish,
        ingredients: [
          { displayName: '生抽', amount: 1, unit: '勺', category: 'SEASONING', isPantryStaple: true, sortOrder: 2 },
          { displayName: '排骨', amount: 500, unit: 'g', category: 'MAIN', isPantryStaple: false, sortOrder: 0 },
          { displayName: '葱', amount: 1, unit: '根', category: 'AUXILIARY', isPantryStaple: false, sortOrder: 1 },
        ],
      },
    });
    expect(detail.ingredients.map((i) => i.displayName)).toEqual(['排骨', '葱', '生抽']);
  });

  it('renders a purged author as 已注销用户 in reviews', async () => {
    const { h, chef, family } = await seed();
    const dish = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨', body: baseDish,
    });
    await h.repos.cookingReviews.create({
      familyId: family.id, dishId: dish.id, orderId: null,
      authorId: chef.user.id, content: '第一次做很成功',
    });
    await h.repos.users.anonymize(chef.user.id, {
      email: `deleted+${chef.user.id}@invalid`, nickname: '已注销用户',
    });
    const detail = await h.dishes.detail(family.id, dish.id);
    expect(detail.recentReviews[0]?.authorName).toBe('已注销用户');
  });
});

describe('DishesService — D1 列表与筛选', () => {
  it('filters by category and status, excludes soft-deleted', async () => {
    const { h, chef, family } = await seed();
    const meat = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨',
      body: { ...baseDish, name: '红烧排骨', category: 'MEAT' },
    });
    await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨',
      body: { ...baseDish, name: '清炒时蔬', category: 'VEGETABLE', status: 'WANT_TO_TRY' },
    });
    await h.dishes.remove({ familyId: family.id, dishId: meat.id });

    const all = await h.dishes.list(family.id, { page: 1, pageSize: 20 });
    expect(all.total).toBe(1);
    const veg = await h.dishes.list(family.id, { category: 'VEGETABLE', page: 1, pageSize: 20 });
    expect(veg.items.map((i) => i.name)).toEqual(['清炒时蔬']);
    const wantTry = await h.dishes.list(family.id, { status: 'WANT_TO_TRY', page: 1, pageSize: 20 });
    expect(wantTry.total).toBe(1);
  });

  it('matches q against dish name and ingredient names', async () => {
    const { h, chef, family } = await seed();
    await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨',
      body: { ...baseDish, name: '家常小炒' },
    });
    const byDish = await h.dishes.list(family.id, { q: '小炒', page: 1, pageSize: 20 });
    expect(byDish.total).toBe(1);
    const byIngredient = await h.dishes.list(family.id, { q: '排骨', page: 1, pageSize: 20 });
    expect(byIngredient.total).toBe(1);
    const byAliasNormalized = await h.dishes.list(family.id, { q: '猪排骨', page: 1, pageSize: 20 });
    expect(byAliasNormalized.total).toBe(1);
  });

  it('paginates', async () => {
    const { h, chef, family } = await seed();
    for (let i = 0; i < 5; i += 1) {
      await h.dishes.create({
        familyId: family.id, userId: chef.user.id, userName: '大厨',
        body: { ...baseDish, name: `菜${i}` },
      });
    }
    const page1 = await h.dishes.list(family.id, { page: 1, pageSize: 2 });
    expect(page1.items).toHaveLength(2);
    expect(page1.total).toBe(5);
  });
});

describe('DishesService — 跨家庭隔离', () => {
  it('cannot read a dish from another family (E3001)', async () => {
    const { h, chef, family, otherFamily, diner } = await seed();
    const dish = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨', body: baseDish,
    });
    await expectAppError(
      () => h.dishes.detail(otherFamily.id, dish.id),
      ERROR_CODES.DISH_NOT_FOUND,
    );
    // 另一家的列表也看不到
    const list = await h.dishes.list(otherFamily.id, { page: 1, pageSize: 20 });
    expect(list.total).toBe(0);
    void diner;
  });
});

describe('DishesService — D4 编辑与 D5 软删除', () => {
  it('replaces ingredients on update and re-normalizes', async () => {
    const { h, chef, family } = await seed();
    const dish = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨', body: baseDish,
    });
    const updated = await h.dishes.update({
      familyId: family.id, userId: chef.user.id, userName: '大厨', dishId: dish.id,
      body: {
        ingredients: [
          { displayName: '西红柿', amount: 2, unit: '个', category: 'MAIN', isPantryStaple: false },
        ],
      },
    });
    expect(updated.ingredients).toHaveLength(1);
    expect(updated.ingredients[0]!.nameNormalized).toBe('番茄');
  });

  it('soft delete removes it from the list but keeps order history', async () => {
    const { h, chef, diner, family } = await seed();
    const dish = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨', body: baseDish,
    });
    const order = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { mealDate: '2026-11-23', mealType: 'DINNER', items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await h.dishes.remove({ familyId: family.id, dishId: dish.id });

    const list = await h.dishes.list(family.id, { page: 1, pageSize: 20 });
    expect(list.total).toBe(0);
    // 历史订单快照仍在
    const detail = await h.orders.detail(family.id, order.orderId);
    expect(detail.items[0]!.dishName).toBe('红烧排骨');
  });

  it('returns E3001 when editing a missing dish', async () => {
    const { h, chef, family } = await seed();
    await expectAppError(
      () =>
        h.dishes.update({
          familyId: family.id, userId: chef.user.id, userName: '大厨',
          dishId: '00000000-0000-4000-8000-000000000000', body: { name: 'x' },
        }),
      ERROR_CODES.DISH_NOT_FOUND,
    );
  });
});
