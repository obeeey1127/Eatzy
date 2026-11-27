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
  // v1.8：食客点单前需先确认本餐回家吃饭。
  await h.attendance.setAttendance({
    familyId: family.id,
    userId: diner.user.id,
    userName: diner.user.nickname,
    body: { mealDate: '2026-11-23', mealType: 'DINNER', status: 'DINING' },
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
    await h.dishes.remove({ familyId: family.id, userId: chef.user.id, dishId: meat.id });

    const all = await h.dishes.list({
      familyId: family.id, viewerId: chef.user.id,
      query: { scope: 'ALL', page: 1, pageSize: 20 },
    });
    expect(all.total).toBe(1);
    const veg = await h.dishes.list({
      familyId: family.id, viewerId: chef.user.id,
      query: { scope: 'ALL', category: 'VEGETABLE', page: 1, pageSize: 20 },
    });
    expect(veg.items.map((i) => i.name)).toEqual(['清炒时蔬']);
    const wantTry = await h.dishes.list({
      familyId: family.id, viewerId: chef.user.id,
      query: { scope: 'ALL', status: 'WANT_TO_TRY', page: 1, pageSize: 20 },
    });
    expect(wantTry.total).toBe(1);
  });

  it('matches q against dish name and ingredient names', async () => {
    const { h, chef, family } = await seed();
    await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨',
      body: { ...baseDish, name: '家常小炒' },
    });
    const byDish = await h.dishes.list({
      familyId: family.id, viewerId: chef.user.id,
      query: { scope: 'ALL', q: '小炒', page: 1, pageSize: 20 },
    });
    expect(byDish.total).toBe(1);
    const byIngredient = await h.dishes.list({
      familyId: family.id, viewerId: chef.user.id,
      query: { scope: 'ALL', q: '排骨', page: 1, pageSize: 20 },
    });
    expect(byIngredient.total).toBe(1);
    const byAliasNormalized = await h.dishes.list({
      familyId: family.id, viewerId: chef.user.id,
      query: { scope: 'ALL', q: '猪排骨', page: 1, pageSize: 20 },
    });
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
    const page1 = await h.dishes.list({
      familyId: family.id, viewerId: chef.user.id,
      query: { scope: 'CHEF_MENU', page: 1, pageSize: 2 },
    });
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
    const list = await h.dishes.list({
      familyId: otherFamily.id, viewerId: diner.user.id,
      query: { scope: 'ALL', page: 1, pageSize: 20 },
    });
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
    await h.dishes.remove({ familyId: family.id, userId: chef.user.id, dishId: dish.id });

    const list = await h.dishes.list({
      familyId: family.id, viewerId: chef.user.id,
      query: { scope: 'ALL', page: 1, pageSize: 20 },
    });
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

describe('DishesService — v1.1 全员私房菜库', () => {
  it('lets a DINER create, edit and delete their own dish', async () => {
    const { h, diner, family } = await seed();
    const dish = await h.dishes.create({
      familyId: family.id, userId: diner.user.id, userName: '食客', body: baseDish,
    });
    expect(dish.createdBy).toBe(diner.user.id);

    const updated = await h.dishes.update({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      dishId: dish.id, body: { name: '食客的红烧排骨' },
    });
    expect(updated.name).toBe('食客的红烧排骨');

    await h.dishes.remove({ familyId: family.id, userId: diner.user.id, dishId: dish.id });
    const list = await h.dishes.list({
      familyId: family.id, viewerId: diner.user.id,
      query: { scope: 'MINE', page: 1, pageSize: 20 },
    });
    expect(list.total).toBe(0);
  });

  it('blocks editing another member’s dish with E3003', async () => {
    const { h, chef, diner, family } = await seed();
    const dish = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨', body: baseDish,
    });
    const err = await expectAppError(
      () =>
        h.dishes.update({
          familyId: family.id, userId: diner.user.id, userName: '食客',
          dishId: dish.id, body: { name: '偷偷改名' },
        }),
      ERROR_CODES.DISH_NOT_OWNED,
    );
    expect(err.details).toMatchObject({ dishId: dish.id, ownerId: chef.user.id });
  });

  it('blocks deleting another member’s dish with E3003', async () => {
    const { h, chef, diner, family } = await seed();
    const dish = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨', body: baseDish,
    });
    await expectAppError(
      () => h.dishes.remove({ familyId: family.id, userId: diner.user.id, dishId: dish.id }),
      ERROR_CODES.DISH_NOT_OWNED,
    );
  });

  it('D1 scope: CHEF_MENU returns only the active chef’s dishes (default)', async () => {
    const { h, chef, diner, family } = await seed();
    await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨',
      body: { ...baseDish, name: '大厨的菜' },
    });
    await h.dishes.create({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...baseDish, name: '食客的菜' },
    });

    const chefMenu = await h.dishes.list({
      familyId: family.id, viewerId: diner.user.id,
      query: { scope: 'CHEF_MENU', page: 1, pageSize: 20 },
    });
    expect(chefMenu.items.map((i) => i.name)).toEqual(['大厨的菜']);
    expect(chefMenu.items[0]!.ownerNickname).toBe('大厨');
  });

  it('D1 scope: MINE returns only the viewer’s dishes', async () => {
    const { h, chef, diner, family } = await seed();
    await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨',
      body: { ...baseDish, name: '大厨的菜' },
    });
    await h.dishes.create({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...baseDish, name: '食客的菜' },
    });
    const mine = await h.dishes.list({
      familyId: family.id, viewerId: diner.user.id,
      query: { scope: 'MINE', page: 1, pageSize: 20 },
    });
    expect(mine.items.map((i) => i.name)).toEqual(['食客的菜']);
  });

  it('D1 scope: ALL returns the whole family’s dishes', async () => {
    const { h, chef, diner, family } = await seed();
    await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨',
      body: { ...baseDish, name: '大厨的菜' },
    });
    await h.dishes.create({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...baseDish, name: '食客的菜' },
    });
    const all = await h.dishes.list({
      familyId: family.id, viewerId: diner.user.id,
      query: { scope: 'ALL', page: 1, pageSize: 20 },
    });
    expect(all.total).toBe(2);
  });

  it('D1 scope: CHEF_MENU on a chef-less family returns an empty list, not ALL', async () => {
    const { h, diner, family } = await seed();
    await h.dishes.create({
      familyId: family.id, userId: diner.user.id, userName: '食客', body: baseDish,
    });
    // 直接把唯一厨师置为 left，制造 0 厨师态
    const chef = await h.repos.familyMembers.findActiveChef(family.id);
    await h.repos.familyMembers.setLeft(family.id, chef!.membership.userId, new Date());

    const chefMenu = await h.dishes.list({
      familyId: family.id, viewerId: diner.user.id,
      query: { scope: 'CHEF_MENU', page: 1, pageSize: 20 },
    });
    expect(chefMenu).toEqual({ items: [], page: 1, pageSize: 20, total: 0 });
  });

  it('the chef menu follows a handover to the new chef', async () => {
    const { h, chef, diner, family } = await seed();
    await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨',
      body: { ...baseDish, name: '大厨的菜' },
    });
    await h.dishes.create({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { ...baseDish, name: '食客的菜' },
    });
    const req = await h.handovers.create({
      familyId: family.id, actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    await h.handovers.accept({
      familyId: family.id, requestId: req.id, actorId: diner.user.id,
    });

    const chefMenu = await h.dishes.list({
      familyId: family.id, viewerId: chef.user.id,
      query: { scope: 'CHEF_MENU', page: 1, pageSize: 20 },
    });
    expect(chefMenu.items.map((i) => i.name)).toEqual(['食客的菜']);
  });
});

describe('DishesService — v1.3 点赞统计与反馈映射', () => {
  it('fills likeCount on list/detail and maps reaction/quickTags/authorRole', async () => {
    const { h, chef, diner, family } = await seed();
    const dish = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨', body: baseDish,
    });
    // 默认 reaction = NOTE，不计入点赞
    await h.repos.cookingReviews.create({
      familyId: family.id, dishId: dish.id, orderId: null,
      authorId: chef.user.id, content: '火候刚好',
    });
    await h.repos.cookingReviews.create({
      familyId: family.id, dishId: dish.id, orderId: null,
      authorId: diner.user.id, content: '超下饭',
      reaction: 'LIKE', quickTags: ['超下饭', '咸淡刚好'],
    });

    const detail = await h.dishes.detail(family.id, dish.id);
    expect(detail.likeCount).toBe(1);
    const like = detail.recentReviews.find((r) => r.reaction === 'LIKE')!;
    expect(like.quickTags).toEqual(['超下饭', '咸淡刚好']);
    expect(like.authorRole).toBe('DINER');
    const note = detail.recentReviews.find((r) => r.reaction === 'NOTE')!;
    expect(note.quickTags).toEqual([]);
    expect(note.authorRole).toBe('CHEF');

    const list = await h.dishes.list({
      familyId: family.id, viewerId: diner.user.id,
      query: { scope: 'ALL', page: 1, pageSize: 20 },
    });
    expect(list.items.find((i) => i.id === dish.id)!.likeCount).toBe(1);
  });

  it('returns likeCount = 0 for a dish with no likes', async () => {
    const { h, chef, family } = await seed();
    const dish = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨', body: baseDish,
    });
    const detail = await h.dishes.detail(family.id, dish.id);
    expect(detail.likeCount).toBe(0);
  });
});

describe('DishesService — v2.2 菜品适用餐次 mealTypes', () => {
  it("D2 不传 mealTypes 时默认落库为 ['LUNCH','DINNER']", async () => {
    const { h, chef, family } = await seed();
    const detail = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨',
      body: { ...baseDish, name: '未指定餐次的菜' },
    });
    expect(detail.mealTypes).toEqual(['LUNCH', 'DINNER']);

    const stored = await h.repos.dishes.findByIdInFamily(family.id, detail.id);
    expect(stored!.mealTypes).toEqual(['LUNCH', 'DINNER']);
  });

  it('D2 新建早餐菜与三餐通用菜，并归一化去重排序', async () => {
    const { h, chef, family } = await seed();
    const breakfast = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨',
      body: { ...baseDish, name: '小米粥', mealTypes: ['BREAKFAST'] },
    });
    expect(breakfast.mealTypes).toEqual(['BREAKFAST']);

    const general = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨',
      body: {
        ...baseDish,
        name: '煎蛋',
        // 乱序 + 重复，服务层归一化为早/午/晚固定顺序
        mealTypes: ['DINNER', 'BREAKFAST', 'LUNCH', 'BREAKFAST'],
      },
    });
    expect(general.mealTypes).toEqual(['BREAKFAST', 'LUNCH', 'DINNER']);

    const stored = await h.repos.dishes.findByIdInFamily(family.id, general.id);
    expect(stored!.mealTypes).toEqual(['BREAKFAST', 'LUNCH', 'DINNER']);
  });

  it('D4 编辑可切换适用餐次（正餐菜改成早餐菜）', async () => {
    const { h, chef, family } = await seed();
    const dish = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨',
      body: { ...baseDish, name: '红烧排骨' },
    });
    expect(dish.mealTypes).toEqual(['LUNCH', 'DINNER']);

    const updated = await h.dishes.update({
      familyId: family.id, userId: chef.user.id, userName: '大厨', dishId: dish.id,
      body: { mealTypes: ['BREAKFAST'] },
    });
    expect(updated.mealTypes).toEqual(['BREAKFAST']);

    const stored = await h.repos.dishes.findByIdInFamily(family.id, dish.id);
    expect(stored!.mealTypes).toEqual(['BREAKFAST']);

    // 不传 mealTypes 的更新不得覆盖原值
    const untouched = await h.dishes.update({
      familyId: family.id, userId: chef.user.id, userName: '大厨', dishId: dish.id,
      body: { myNotes: '改成早餐小份' },
    });
    expect(untouched.mealTypes).toEqual(['BREAKFAST']);
  });

  it('D1 按 mealType 精准筛选：早餐仅命中早餐/通用菜，午晚命中正餐/通用菜', async () => {
    const { h, chef, family } = await seed();
    const breakfastOnly = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨',
      body: { ...baseDish, name: '小米粥', mealTypes: ['BREAKFAST'] },
    });
    const lunchDinner = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨',
      body: { ...baseDish, name: '红烧排骨' },
    });
    const general = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨',
      body: { ...baseDish, name: '煎蛋', mealTypes: ['BREAKFAST', 'LUNCH', 'DINNER'] },
    });

    const namesFor = async (mealType: 'BREAKFAST' | 'LUNCH' | 'DINNER') => {
      const res = await h.dishes.list({
        familyId: family.id, viewerId: chef.user.id,
        query: { scope: 'ALL', mealType, page: 1, pageSize: 20 },
      });
      return res.items.map((i) => i.id).sort();
    };

    expect(await namesFor('BREAKFAST')).toEqual(
      [breakfastOnly.id, general.id].sort(),
    );
    expect(await namesFor('LUNCH')).toEqual(
      [lunchDinner.id, general.id].sort(),
    );
    expect(await namesFor('DINNER')).toEqual(
      [lunchDinner.id, general.id].sort(),
    );

    // 汇总响应同样带上归一化后的 mealTypes
    const all = await h.dishes.list({
      familyId: family.id, viewerId: chef.user.id,
      query: { scope: 'ALL', page: 1, pageSize: 20 },
    });
    expect(all.total).toBe(3);
    expect(all.items.find((i) => i.id === breakfastOnly.id)!.mealTypes).toEqual([
      'BREAKFAST',
    ]);
    expect(all.items.find((i) => i.id === lunchDinner.id)!.mealTypes).toEqual([
      'LUNCH',
      'DINNER',
    ]);
  });
});
