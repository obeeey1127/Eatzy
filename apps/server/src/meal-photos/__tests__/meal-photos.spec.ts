import { afterEach, describe, expect, it } from 'vitest';
import { promises as fs } from 'node:fs';
import sharp from 'sharp';
import { ERROR_CODES, type MealType } from '@eatzy/shared';
import { createHarness, type TestHarness } from '../../test-support/harness';
import { AppException } from '../../common/app-exception';
import { mealPhotoRelativePaths } from '../meal-photo-storage';

const PASSWORD = 'correct horse battery';
const DATE = '2026-12-01';
/** 上海时间 10:00（UTC 02:00）。 */
const NOW = new Date('2026-12-01T02:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

interface Seeded {
  h: TestHarness;
  chef: { user: { id: string } };
  diner: { user: { id: string } };
  familyId: string;
  dishId: string;
}

const harnesses: TestHarness[] = [];

afterEach(async () => {
  while (harnesses.length > 0) {
    const h = harnesses.pop()!;
    await fs.rm(h.uploads.config.uploadDir, { recursive: true, force: true });
  }
});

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
  harnesses.push(h);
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
  const dish = await h.dishes.create({
    familyId: family.id,
    userId: chef.user.id,
    userName: '大厨',
    body: {
      name: '红烧排骨',
      category: 'MEAT',
      status: 'CAN_COOK',
      externalLinks: [],
      ingredients: [],
    },
  });
  return { h, chef, diner, familyId: family.id, dishId: dish.id };
}

let dinerCounter = 0;
async function addDiner(s: Seeded, nickname: string) {
  dinerCounter += 1;
  const u = await s.h.auth.register({
    email: `extra${dinerCounter}@example.com`,
    password: PASSWORD,
    nickname,
  });
  await s.h.repos.familyMembers.addOrReactivate({
    familyId: s.familyId,
    userId: u.user.id,
    role: 'DINER',
  });
  return u;
}

async function makeDish(s: Seeded, name: string): Promise<string> {
  const dish = await s.h.dishes.create({
    familyId: s.familyId,
    userId: s.chef.user.id,
    userName: '大厨',
    body: {
      name,
      category: 'MEAT',
      status: 'CAN_COOK',
      externalLinks: [],
      ingredients: [],
    },
  });
  return dish.id;
}

/** 以食客身份下单一道菜（前置 DINING），返回 orderId。 */
async function placeOrder(
  s: Seeded,
  mealType: MealType = 'DINNER',
  mealDate = DATE,
  dishId = s.dishId,
) {
  await s.h.attendance.setAttendance({
    familyId: s.familyId,
    userId: s.diner.user.id,
    userName: '食客',
    body: { mealDate, mealType, status: 'DINING' },
  });
  const res = await s.h.orders.createOrAppend({
    familyId: s.familyId,
    userId: s.diner.user.id,
    userName: '食客',
    body: {
      mealDate,
      mealType,
      items: [{ dishId, quantity: 1 }],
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

let pngCounter = 0;
/** 生成内容唯一的小 PNG（内容寻址避免误判幂等）。 */
async function makePng(): Promise<Buffer> {
  pngCounter += 1;
  return sharp({
    create: {
      width: 48,
      height: 48,
      channels: 3,
      background: {
        r: (pngCounter * 37) % 256,
        g: (pngCounter * 73) % 256,
        b: (pngCounter * 109) % 256,
      },
    },
  })
    .png()
    .toBuffer();
}

async function upload(
  s: Seeded,
  opts: {
    buffer?: Buffer;
    mealDate?: string;
    mealType?: MealType;
    dishId?: string | null;
    caption?: string;
    userId?: string;
    userName?: string;
  } = {},
) {
  const buffer = opts.buffer ?? (await makePng());
  return s.h.mealPhotos.create({
    familyId: s.familyId,
    userId: opts.userId ?? s.diner.user.id,
    userName: opts.userName ?? '食客',
    rawFields: {
      mealDate: opts.mealDate ?? DATE,
      mealType: opts.mealType ?? 'DINNER',
      ...(opts.dishId !== undefined ? { dishId: opts.dishId } : {}),
      ...(opts.caption !== undefined ? { caption: opts.caption } : {}),
    },
    file: { buffer, size: buffer.byteLength },
  });
}

async function listWebp(dir: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dir, { recursive: true });
    return entries.filter((entry) => entry.endsWith('.webp'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
}

async function fileExists(relPath: string, dir: string): Promise<boolean> {
  try {
    await fs.access(`${dir}/${relPath}`);
    return true;
  } catch {
    return false;
  }
}

/** 造一个「已开火」的晚餐单（上海 18:00，晚于 DINNER 开火时刻）。 */
async function approvedDinnerOrder(s: Seeded): Promise<string> {
  const orderId = await placeOrder(s, 'DINNER');
  await advanceToOrderStatus(s, orderId, 'APPROVED');
  s.h.clock.set(new Date(NOW.getTime() + 8 * 60 * 60 * 1000));
  return orderId;
}

// ============================================
// O26 上传窗口（docs/07 §4.8）
// ============================================
describe('O26 上传窗口', () => {
  it('未来日期拒绝：E4025', async () => {
    const s = await seed();
    await placeOrder(s, 'DINNER');
    await expectAppError(
      () => upload(s, { mealDate: '2026-12-02', mealType: 'DINNER' }),
      ERROR_CODES.MEAL_PHOTO_SLOT_NOT_READY,
    );
  });

  it('历史餐次允许补传', async () => {
    const s = await seed();
    await placeOrder(s, 'DINNER');
    s.h.clock.set(new Date(NOW.getTime() + DAY_MS));
    const res = await upload(s, { mealDate: DATE, mealType: 'DINNER' });
    expect(res.photo.mealDate).toBe(DATE);
  });

  it('当天未到开火时刻且未外出：E4025', async () => {
    const s = await seed();
    await placeOrder(s, 'LUNCH');
    // 上海 10:00 < 午餐 10:30，且订单仅 OPEN。
    await expectAppError(
      () => upload(s, { mealType: 'LUNCH' }),
      ERROR_CODES.MEAL_PHOTO_SLOT_NOT_READY,
    );
  });

  it('当天已开火（APPROVED）允许上传', async () => {
    const s = await seed();
    const orderId = await placeOrder(s, 'LUNCH');
    await advanceToOrderStatus(s, orderId, 'APPROVED');
    // 上海 11:00，已过午餐 10:30。
    s.h.clock.set(new Date('2026-12-01T03:00:00.000Z'));
    const res = await upload(s, { mealType: 'LUNCH' });
    expect(res.photo.mealType).toBe('LUNCH');
  });

  it('当天提前完成出餐（COMPLETED）允许补传', async () => {
    const s = await seed();
    const orderId = await placeOrder(s, 'LUNCH');
    await advanceToOrderStatus(s, orderId, 'COMPLETED');
    // 仍在上菜窗口之前，但 COMPLETED 提前放行。
    const res = await upload(s, { mealType: 'LUNCH' });
    expect(res.photo.mealType).toBe('LUNCH');
  });

  it('外出聚餐（无订单）在开火时刻后允许上传', async () => {
    const s = await seed();
    s.h.clock.set(new Date('2026-12-01T09:00:00.000Z')); // 上海 17:00
    await s.h.mealSlots.setSlot({
      familyId: s.familyId,
      userId: s.chef.user.id,
      userName: '大厨',
      body: { mealDate: DATE, mealType: 'DINNER', dineOut: true },
    });
    const res = await upload(s, { mealType: 'DINNER' });
    expect(res.photo.mealType).toBe('DINNER');
  });
});

// ============================================
// O26 上限 / 幂等 / 关联菜品
// ============================================
describe('O26 上限、幂等与关联菜品', () => {
  it('6 张上限：第 7 张 E4022，且不泄漏刚写入的文件', async () => {
    const s = await seed();
    await approvedDinnerOrder(s);

    for (let i = 0; i < 6; i += 1) {
      const res = await upload(s);
      expect(res.photo.id).toBeTruthy();
    }
    const before = await listWebp(s.h.uploads.config.uploadDir);
    expect(before).toHaveLength(18); // 6 张 × 三档

    await expectAppError(
      () => upload(s),
      ERROR_CODES.MEAL_PHOTO_LIMIT_EXCEEDED,
    );
    expect(await listWebp(s.h.uploads.config.uploadDir)).toHaveLength(18);
  });

  it('同槽位同图重复上传幂等返回同一条记录', async () => {
    const s = await seed();
    await approvedDinnerOrder(s);
    const buffer = await makePng();

    const first = await upload(s, { buffer });
    const second = await upload(s, { buffer });

    expect(second.photo.id).toBe(first.photo.id);
    expect(
      await s.h.repos.mealPhotos.countBySlot(s.familyId, DATE, 'DINNER'),
    ).toBe(1);
    expect(await listWebp(s.h.uploads.config.uploadDir)).toHaveLength(3);
  });

  it('关联菜品必须属于该单非 REJECTED 明细：E4027；合法关联填充菜名', async () => {
    const s = await seed();
    const otherDishId = await makeDish(s, '宫保鸡丁');
    await approvedDinnerOrder(s);

    await expectAppError(
      () => upload(s, { dishId: otherDishId }),
      ERROR_CODES.MEAL_PHOTO_DISH_INVALID,
    );

    const ok = await upload(s, { dishId: s.dishId, caption: ' 今晚的红烧肉 ' });
    expect(ok.photo.dishId).toBe(s.dishId);
    expect(ok.photo.dishName).toBe('红烧排骨');
    expect(ok.photo.caption).toBe('今晚的红烧肉');
  });

  it('外出餐次不允许关联菜品：E4027', async () => {
    const s = await seed();
    s.h.clock.set(new Date('2026-12-01T09:00:00.000Z'));
    await s.h.mealSlots.setSlot({
      familyId: s.familyId,
      userId: s.chef.user.id,
      userName: '大厨',
      body: { mealDate: DATE, mealType: 'DINNER', dineOut: true },
    });
    await expectAppError(
      () => upload(s, { dishId: s.dishId }),
      ERROR_CODES.MEAL_PHOTO_DISH_INVALID,
    );
  });
});

// ============================================
// O27 读取
// ============================================
describe('O27 读取', () => {
  it('按餐次与日期区间读取，倒序并填充上传者/菜名', async () => {
    const s = await seed();
    await approvedDinnerOrder(s);
    const first = await upload(s, { dishId: s.dishId });
    s.h.clock.advanceMs(1000);
    const second = await upload(s, { dishId: s.dishId });

    const bySlot = await s.h.mealPhotos.list({
      familyId: s.familyId,
      query: { mealDate: DATE, mealType: 'DINNER' },
    });
    expect(bySlot.photos.map((p) => p.id)).toEqual([
      second.photo.id,
      first.photo.id,
    ]);
    expect(bySlot.photos[0]!.uploaderNickname).toBe('食客');
    expect(bySlot.photos[0]!.dishName).toBe('红烧排骨');

    const byRange = await s.h.mealPhotos.list({
      familyId: s.familyId,
      query: { fromDate: DATE, toDate: DATE },
    });
    expect(byRange.photos).toHaveLength(2);
  });
});

// ============================================
// O28 / O29 权限、删除与封面
// ============================================
describe('O28 / O29 权限与封面', () => {
  it('跨家庭访问返回 E4023', async () => {
    const s = await seed();
    await approvedDinnerOrder(s);
    const { photo } = await upload(s);

    const chef2 = await s.h.auth.register({
      email: 'chef2@example.com',
      password: PASSWORD,
      nickname: '别家大厨',
    });
    const otherFamily = await s.h.family.createFamily({
      userId: chef2.user.id,
      name: '邻居家',
    });

    await expectAppError(
      () =>
        s.h.mealPhotos.remove({
          familyId: otherFamily.id,
          userId: chef2.user.id,
          photoId: photo.id,
        }),
      ERROR_CODES.MEAL_PHOTO_NOT_FOUND,
    );
  });

  it('非上传者且非大厨：删除/设封面均 E4024；大厨可删可设封面', async () => {
    const s = await seed();
    await approvedDinnerOrder(s);
    const third = await addDiner(s, '小三');
    const { photo } = await upload(s, { dishId: s.dishId });

    await expectAppError(
      () =>
        s.h.mealPhotos.remove({
          familyId: s.familyId,
          userId: third.user.id,
          photoId: photo.id,
        }),
      ERROR_CODES.MEAL_PHOTO_FORBIDDEN,
    );
    await expectAppError(
      () =>
        s.h.mealPhotos.setDishCover({
          familyId: s.familyId,
          userId: third.user.id,
          userName: '小三',
          photoId: photo.id,
        }),
      ERROR_CODES.MEAL_PHOTO_FORBIDDEN,
    );

    // 上传者本人可设封面。
    const cover = await s.h.mealPhotos.setDishCover({
      familyId: s.familyId,
      userId: s.diner.user.id,
      userName: '食客',
      photoId: photo.id,
    });
    expect(cover.dishId).toBe(s.dishId);
    expect(cover.coverUrl).toBe(photo.coverUrl);

    // 大厨同样可设封面。
    const chefCover = await s.h.mealPhotos.setDishCover({
      familyId: s.familyId,
      userId: s.chef.user.id,
      userName: '大厨',
      photoId: photo.id,
    });
    expect(chefCover.dishId).toBe(s.dishId);

    // 大厨可删除他人照片。
    const removed = await s.h.mealPhotos.remove({
      familyId: s.familyId,
      userId: s.chef.user.id,
      photoId: photo.id,
    });
    expect(removed.deleted).toBe(true);
  });

  it('删除照片清空菜品封面并删除三档文件', async () => {
    const s = await seed();
    await approvedDinnerOrder(s);
    const { photo } = await upload(s, { dishId: s.dishId });
    await s.h.mealPhotos.setDishCover({
      familyId: s.familyId,
      userId: s.diner.user.id,
      userName: '食客',
      photoId: photo.id,
    });

    const dish = await s.h.repos.dishes.findByIdInFamily(
      s.familyId,
      s.dishId,
    );
    expect(dish!.coverUrl).toBe(photo.coverUrl);

    await s.h.mealPhotos.remove({
      familyId: s.familyId,
      userId: s.diner.user.id,
      photoId: photo.id,
    });

    const cleared = await s.h.repos.dishes.findByIdInFamily(
      s.familyId,
      s.dishId,
    );
    expect(cleared!.coverUrl).toBeNull();
    expect(await listWebp(s.h.uploads.config.uploadDir)).toHaveLength(0);
  });

  it('共享 storageKey 的其他餐次仍被引用时，不误删物理文件', async () => {
    const s = await seed();
    // 午餐、晚餐都进入「已开火」状态。
    const lunch = await placeOrder(s, 'LUNCH');
    await advanceToOrderStatus(s, lunch, 'APPROVED');
    const dinner = await placeOrder(s, 'DINNER');
    await advanceToOrderStatus(s, dinner, 'APPROVED');
    s.h.clock.set(new Date('2026-12-01T09:00:00.000Z')); // 上海 17:00

    const buffer = await makePng();
    const lunchPhoto = await upload(s, {
      buffer,
      mealType: 'LUNCH',
    });
    const dinnerPhoto = await upload(s, {
      buffer,
      mealType: 'DINNER',
    });
    expect(lunchPhoto.photo.coverUrl).toBe(dinnerPhoto.photo.coverUrl);

    const storageKey = (await s.h.repos.mealPhotos.findById(
      s.familyId,
      lunchPhoto.photo.id,
    ))!.storageKey;
    const relPaths = mealPhotoRelativePaths(storageKey);
    for (const rel of relPaths) {
      expect(await fileExists(rel, s.h.uploads.config.uploadDir)).toBe(true);
    }

    await s.h.mealPhotos.remove({
      familyId: s.familyId,
      userId: s.diner.user.id,
      photoId: lunchPhoto.photo.id,
    });
    // 晚餐仍引用同一内容寻址文件 → 不能删。
    for (const rel of relPaths) {
      expect(await fileExists(rel, s.h.uploads.config.uploadDir)).toBe(true);
    }

    await s.h.mealPhotos.remove({
      familyId: s.familyId,
      userId: s.diner.user.id,
      photoId: dinnerPhoto.photo.id,
    });
    for (const rel of relPaths) {
      expect(await fileExists(rel, s.h.uploads.config.uploadDir)).toBe(false);
    }
  });

  it('O29 要求照片关联菜品仍存在：无 dishId / 菜品已软删 → E4027', async () => {
    const s = await seed();
    await approvedDinnerOrder(s);

    const noDish = await upload(s);
    await expectAppError(
      () =>
        s.h.mealPhotos.setDishCover({
          familyId: s.familyId,
          userId: s.diner.user.id,
          userName: '食客',
          photoId: noDish.photo.id,
        }),
      ERROR_CODES.MEAL_PHOTO_DISH_INVALID,
    );

    const withDish = await upload(s, { dishId: s.dishId });
    await s.h.dishes.remove({
      familyId: s.familyId,
      dishId: s.dishId,
      userId: s.chef.user.id,
    });
    await expectAppError(
      () =>
        s.h.mealPhotos.setDishCover({
          familyId: s.familyId,
          userId: s.diner.user.id,
          userName: '食客',
          photoId: withDish.photo.id,
        }),
      ERROR_CODES.MEAL_PHOTO_DISH_INVALID,
    );
  });
});

// ============================================
// 账号注销孤儿清理
// ============================================
describe('账号注销清理餐桌照片', () => {
  it('删除该用户全部照片、清空封面并删除引用归零的文件', async () => {
    const s = await seed();
    await approvedDinnerOrder(s);
    const { photo } = await upload(s, { dishId: s.dishId });
    await s.h.mealPhotos.setDishCover({
      familyId: s.familyId,
      userId: s.diner.user.id,
      userName: '食客',
      photoId: photo.id,
    });
    expect(await listWebp(s.h.uploads.config.uploadDir)).toHaveLength(3);
    const storageKey = (
      await s.h.repos.mealPhotos.findById(s.familyId, photo.id)
    )!.storageKey;

    await s.h.purge.purgeAccount(s.diner.user.id);

    expect(await s.h.repos.mealPhotos.countByStorageKey(storageKey)).toBe(0);
    const leftover = await s.h.mealPhotos.list({
      familyId: s.familyId,
      query: { mealDate: DATE },
    });
    expect(leftover.photos).toHaveLength(0);

    const dish = await s.h.repos.dishes.findByIdInFamily(
      s.familyId,
      s.dishId,
    );
    expect(dish!.coverUrl).toBeNull();
    expect(await listWebp(s.h.uploads.config.uploadDir)).toHaveLength(0);
  });
});
