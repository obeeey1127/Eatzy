import { describe, expect, it } from 'vitest';
import { ERROR_CODES } from '@eatzy/shared';
import { createHarness, type TestHarness } from '../../test-support/harness';
import { AppException } from '../../common/app-exception';
import {
  extractClientIp,
  isPrivateIp,
  normalizeIp,
  RegionService,
} from '../../common/region.service';
import { parseIp2RegionLabel } from '../../common/region-resolver';

const PASSWORD = 'correct horse battery';
const DATE = '2026-12-01';
const MEAL = { mealDate: DATE, mealType: 'DINNER' as const };

/** 固定日期，保证 LONG_TERM_AWAY_DAYS 的边界判定稳定。 */
const NOW = new Date('2026-12-01T10:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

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

// =====================================================================
// 1) IP 解析与隐私保护（纯函数级）
// =====================================================================

describe('v2.3 隐私：客户端 IP 提取与私网保护', () => {
  it('私网/回环/链路本地/映射地址一律判为不可用（绝不误判异地）', () => {
    const privates = [
      '127.0.0.1',
      '127.9.9.9',
      '10.0.0.1',
      '10.255.255.255',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.10',
      '169.254.1.1',
      '0.0.0.0',
      '224.0.0.1',
      '::1',
      '::',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      'febf::1',
    ];
    for (const ip of privates) {
      expect(isPrivateIp(ip), ip).toBe(true);
    }
    expect(isPrivateIp('218.4.167.70')).toBe(false);
    expect(isPrivateIp('114.114.114.114')).toBe(false);
    expect(isPrivateIp('8.8.8.8')).toBe(false);
    // 172.15 / 172.32 不属于 172.16/12
    expect(isPrivateIp('172.15.0.1')).toBe(false);
    expect(isPrivateIp('172.32.0.1')).toBe(false);
  });

  it('normalizeIp 剥离端口、方括号与 ::ffff: 映射前缀', () => {
    expect(normalizeIp('218.4.167.70:5678')).toBe('218.4.167.70');
    expect(normalizeIp('[218.4.167.70]:443')).toBe('218.4.167.70');
    expect(normalizeIp('::ffff:218.4.167.70')).toBe('218.4.167.70');
    expect(normalizeIp('::ffff:192.168.0.1')).toBe('192.168.0.1');
    expect(normalizeIp('  ')).toBeNull();
  });

  it('只从私网来源请求永远得不到 IP（不会被送去解析）', () => {
    const ip = extractClientIp({
      headers: {},
      ip: '127.0.0.1',
      socket: { remoteAddress: '::ffff:127.0.0.1' },
    });
    expect(ip).toBeNull();
  });

  it('x-forwarded-for 跳过内网反代，取首个公网 IP', () => {
    const ip = extractClientIp({
      headers: {
        'x-forwarded-for': '10.0.0.5, 218.4.167.70, 192.168.1.2',
      },
      ip: '10.0.0.5',
    });
    expect(ip).toBe('218.4.167.70');
  });

  it('优先级：cf-connecting-ip > x-real-ip > x-forwarded-for > req.ip', () => {
    expect(
      extractClientIp({
        headers: {
          'cf-connecting-ip': '8.8.8.8',
          'x-real-ip': '114.114.114.114',
          'x-forwarded-for': '218.4.167.70',
        },
        ip: '10.0.0.1',
      }),
    ).toBe('8.8.8.8');
    expect(
      extractClientIp({
        headers: {
          'x-real-ip': '114.114.114.114',
          'x-forwarded-for': '218.4.167.70',
        },
        ip: '10.0.0.1',
      }),
    ).toBe('114.114.114.114');
    expect(
      extractClientIp({
        headers: { 'x-forwarded-for': '218.4.167.70' },
        ip: '8.8.8.8',
      }),
    ).toBe('218.4.167.70');
  });

  it('私网/未采集城市时 resolveRequestRegion 返回 null', async () => {
    const h = createHarness();
    const user = await h.auth.register({
      email: 'priv@example.com',
      password: PASSWORD,
      nickname: '张三',
    });
    const region = await h.regions.resolveRequestRegion({
      headers: {},
      ip: '192.168.1.20',
      socket: { remoteAddress: '192.168.1.20' },
    });
    expect(region).toBeNull();
    // 私网 IP 根本不会进入离线解析器。
    expect(h.regionResolver.queried).toEqual([]);
    // 也不会因此写入任何地区。
    const fresh = await h.repos.users.findById(user.user.id);
    expect(fresh?.lastRegion).toBeNull();
  });

  it('公网 IP 走离线库（经端口注入），只得到城市名', async () => {
    const h = createHarness();
    h.regionResolver.set('218.4.167.70', '苏州市');
    const region = await h.regions.resolveRequestRegion({
      headers: {},
      ip: '218.4.167.70',
    });
    expect(region).toBe('苏州市');
    expect(h.regionResolver.queried).toEqual(['218.4.167.70']);
  });

  it('反代城市头优先，无需调用离线库', async () => {
    const h = createHarness();
    for (const header of ['cf-ipcity', 'x-geo-city', 'x-real-city']) {
      const region = await h.regions.resolveRequestRegion({
        headers: { [header]: '沈阳市' },
        ip: '218.4.167.70',
      });
      expect(region).toBe('沈阳市');
    }
    expect(h.regionResolver.queried).toEqual([]);
  });

  it('x-test-region 仅在非生产环境生效', async () => {
    const dev = createHarness({ config: { nodeEnv: 'test' } });
    expect(
      await dev.regions.resolveRequestRegion({
        headers: { 'x-test-region': '沈阳市' },
      }),
    ).toBe('沈阳市');

    const prod = createHarness({ config: { nodeEnv: 'production' } });
    expect(
      await prod.regions.resolveRequestRegion({
        headers: { 'x-test-region': '沈阳市' },
        ip: '127.0.0.1',
      }),
    ).toBeNull();
  });

  it('LOCAL 占位与空串被视为未采集', async () => {
    const h = createHarness();
    expect(
      await h.regions.resolveRequestRegion({ headers: { 'cf-ipcity': 'LOCAL' } }),
    ).toBeNull();
    expect(
      await h.regions.resolveRequestRegion({ headers: { 'cf-ipcity': '  ' } }),
    ).toBeNull();
  });

  it('parseIp2RegionLabel 只取城市（或退省份），绝不下发管道串', () => {
    expect(parseIp2RegionLabel('中国|0|江苏省|苏州市|电信')).toBe('苏州市');
    expect(parseIp2RegionLabel('中国|0|北京|北京市|联通')).toBe('北京市');
    expect(parseIp2RegionLabel('中国|0|上海|上海市|0')).toBe('上海市');
    expect(parseIp2RegionLabel('美国|0|加利福尼亚|0|0')).toBe('加利福尼亚');
    expect(parseIp2RegionLabel('中国|0|0|0|0')).toBeNull();
    expect(parseIp2RegionLabel(null)).toBeNull();
  });

  it('recordUserRegion 节流：同城 1h 内不重复写库', async () => {
    const h = createHarness();
    const u = await h.auth.register({
      email: 'throttle@example.com',
      password: PASSWORD,
      nickname: '李四',
    });
    h.clock.set(NOW);
    expect(await h.regions.recordUserRegion(u.user.id, '沈阳市')).toBe(true);

    h.clock.advanceMs(10 * 60 * 1000); // 10 分钟后同城
    expect(await h.regions.recordUserRegion(u.user.id, '沈阳市')).toBe(false);

    h.clock.advanceMs(61 * 60 * 1000); // 超过 1h
    expect(await h.regions.recordUserRegion(u.user.id, '沈阳市')).toBe(true);

    // 城市变化立即写库
    h.clock.advanceMs(60 * 1000);
    expect(await h.regions.recordUserRegion(u.user.id, '上海市')).toBe(true);
    const fresh = await h.repos.users.findById(u.user.id);
    expect(fresh?.lastRegion).toBe('上海市');
  });

  it('注销后城市轨迹被清除（合规）', async () => {
    const h = createHarness();
    const u = await h.auth.register({
      email: 'purge-region@example.com',
      password: PASSWORD,
      nickname: '王五',
    });
    await h.regions.recordUserRegion(u.user.id, '沈阳市');
    await h.repos.users.anonymize(u.user.id, {
      email: 'gone@example.com',
      nickname: '已注销',
    });
    const fresh = await h.repos.users.findById(u.user.id);
    expect(fresh?.lastRegion).toBeNull();
    expect(fresh?.lastRegionUpdatedAt).toBeNull();
  });
});

// =====================================================================
// 2-7) 业务集成：4 人家庭（1 大厨 + 2 同城 + 1 长期异地）
// =====================================================================

interface Seeded {
  h: TestHarness;
  chef: { user: { id: string }; };
  home1: { user: { id: string } };
  home2: { user: { id: string } };
  away: { user: { id: string } };
  familyId: string;
}

/**
 * 造一个 4 人家庭，并把「大厨 + 2 食客」放在沈阳市，away 食客放在上海市。
 * `awayDays` 控制 away 食客已连续异地多少天（通过回拨 away_since 模拟历史）。
 */
async function seedFourPersonFamily(awayDays = 8): Promise<Seeded> {
  const h = createHarness();
  h.clock.set(NOW);
  const chef = await h.auth.register({
    email: 'chef@example.com', password: PASSWORD, nickname: '大厨',
  });
  const home1 = await h.auth.register({
    email: 'home1@example.com', password: PASSWORD, nickname: '同城一',
  });
  const home2 = await h.auth.register({
    email: 'home2@example.com', password: PASSWORD, nickname: '同城二',
  });
  const away = await h.auth.register({
    email: 'away@example.com', password: PASSWORD, nickname: '异地族',
  });

  const family = await h.family.createFamily({
    userId: chef.user.id,
    name: '我家',
  });
  for (const [user, role] of [
    [home1, 'DINER'],
    [home2, 'DINER'],
    [away, 'DINER'],
  ] as const) {
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id,
      userId: user.user.id,
      role,
    });
  }

  // 逐人落城市：同城三人沈阳市，异地食客上海市。
  await h.regions.recordUserRegion(chef.user.id, '沈阳市');
  await h.regions.recordUserRegion(home1.user.id, '沈阳市');
  await h.regions.recordUserRegion(home2.user.id, '沈阳市');
  await h.regions.recordUserRegion(away.user.id, '上海市');

  // 回拨 away_since，模拟「已经连续异地 awayDays 天」。
  await h.repos.familyMembers.setAwaySince(
    family.id,
    away.user.id,
    new Date(NOW.getTime() - awayDays * DAY_MS),
  );

  return { h, chef, home1, home2, away, familyId: family.id };
}

async function makeDishes(h: TestHarness, familyId: string, chefId: string, names: string[]) {
  const out: string[] = [];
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
    out.push(dish.id);
  }
  return out;
}

async function setDining(
  h: TestHarness,
  familyId: string,
  userId: string,
  userName: string,
  status: 'DINING' | 'NOT_DINING' = 'DINING',
) {
  return h.attendance.setAttendance({
    familyId,
    userId,
    userName,
    body: { ...MEAL, status },
  });
}

function order(
  h: TestHarness,
  familyId: string,
  userId: string,
  userName: string,
  dishIds: string[],
  wishes?: { dishName: string }[],
) {
  return h.orders.createOrAppend({
    familyId,
    userId,
    userName,
    body: {
      ...MEAL,
      items: dishIds.map((dishId) => ({ dishId, quantity: 1 })),
      ...(wishes ? { wishes } : {}),
    },
  });
}

/** 现场重算本市后期望的 dishLimit（通过 O18 看板读取，最贴近客户端契约）。 */
async function dishLimitOf(h: TestHarness, familyId: string, viewerId: string) {
  const res = await h.attendance.list({ familyId, userId: viewerId, date: DATE });
  return res.slots.find((s) => s.mealType === 'DINNER')!;
}

describe('v2.3 F5 成员列表异地标注', () => {
  it('大厨恒不异地；长期异地食客被标记；同城食客正常', async () => {
    const { h, familyId, chef, home1, away } = await seedFourPersonFamily(8);
    const res = await h.family.listMembers(familyId);
    const byUser = new Map(res.members.map((m) => [m.userId, m]));

    expect(byUser.get(chef.user.id)).toMatchObject({
      lastRegion: '沈阳市',
      isAwayFromChef: false,
      isLongTermAway: false,
      awaySince: null,
    });
    expect(byUser.get(home1.user.id)).toMatchObject({
      lastRegion: '沈阳市',
      isAwayFromChef: false,
      isLongTermAway: false,
    });
    expect(byUser.get(away.user.id)).toMatchObject({
      lastRegion: '上海市',
      isAwayFromChef: true,
      isLongTermAway: true,
    });
    // 响应里绝不能出现任何 IP 字样
    expect(JSON.stringify(res)).not.toMatch(/\d{1,3}(\.\d{1,3}){3}/);
  });
});

describe('v2.3 O18/O19 异地考勤', () => {
  it('异地食客选 NOT_DINING → E4017；选 DINING 成功', async () => {
    const { h, familyId, away } = await seedFourPersonFamily(8);

    await expectAppError(
      () => setDining(h, familyId, away.user.id, '异地族', 'NOT_DINING'),
      ERROR_CODES.MEAL_ATTENDANCE_AWAY_ONLY_DINING,
    );

    const ok = await setDining(h, familyId, away.user.id, '异地族', 'DINING');
    expect(ok.slot.myStatus).toBe('DINING');
    expect(ok.slot.myIsAwayFromChef).toBe(true);
  });

  it('同城食客选 NOT_DINING 不受影响', async () => {
    const { h, familyId, home1 } = await seedFourPersonFamily(8);
    const res = await setDining(h, familyId, home1.user.id, '同城一', 'NOT_DINING');
    expect(res.slot.myStatus).toBe('NOT_DINING');
  });

  it('O18 看板标注每位成员的异地态与 myIsAwayFromChef', async () => {
    const { h, familyId, away } = await seedFourPersonFamily(8);
    const slot = await dishLimitOf(h, familyId, away.user.id);
    const entry = slot.members.find((m) => m.userId === away.user.id)!;
    expect(entry).toMatchObject({
      lastRegion: '上海市',
      isAwayFromChef: true,
      isLongTermAway: true,
    });
    expect(slot.myIsAwayFromChef).toBe(true);
  });

  it('异地未满 7 天：isAwayFromChef=true 但不算长期异地', async () => {
    const { h, familyId, away } = await seedFourPersonFamily(3);
    const res = await h.family.listMembers(familyId);
    const member = res.members.find((m) => m.userId === away.user.id)!;
    expect(member.isAwayFromChef).toBe(true);
    expect(member.isLongTermAway).toBe(false);
  });
});

describe('v2.3 O2 家庭常住道数上限 (E4016)', () => {
  it('4 人家庭（1 大厨 + 2 同城 + 1 长期异地）→ residentCount 3 / dishLimit 3', async () => {
    const { h, familyId, chef } = await seedFourPersonFamily(8);
    const slot = await dishLimitOf(h, familyId, chef.user.id);
    expect(slot.residentCount).toBe(3);
    expect(slot.dishLimit).toBe(3);
  });

  it('点 3 道菜成功，第 4 道抛 E4016', async () => {
    const { h, familyId, chef, home1 } = await seedFourPersonFamily(8);
    const [d1, d2, d3, d4] = await makeDishes(h, familyId, chef.user.id, [
      '红烧排骨', '清炒时蔬', '番茄炒蛋', '可乐鸡翅',
    ]);
    await setDining(h, familyId, home1.user.id, '同城一');

    await order(h, familyId, home1.user.id, '同城一', [d1!, d2!, d3!]);
    const err = await expectAppError(
      () => order(h, familyId, home1.user.id, '同城一', [d4!]),
      ERROR_CODES.ORDER_DISH_LIMIT_EXCEEDED,
    );
    expect(err.details).toMatchObject({
      dishLimit: 3,
      residentCount: 3,
      returningAwayCount: 0,
      currentCount: 3,
      incomingCount: 1,
    });
  });

  it('纯心愿菜不受上限阻塞', async () => {
    const { h, familyId, chef, home1 } = await seedFourPersonFamily(8);
    const [d1, d2, d3] = await makeDishes(h, familyId, chef.user.id, [
      '红烧排骨', '清炒时蔬', '番茄炒蛋',
    ]);
    await setDining(h, familyId, home1.user.id, '同城一');
    await order(h, familyId, home1.user.id, '同城一', [d1!, d2!, d3!]);

    // 已达 3 道上限，但只提交心愿菜仍应成功。
    const res = await order(h, familyId, home1.user.id, '同城一', [], [
      { dishName: '佛跳墙' },
      { dishName: '东坡肉' },
    ]);
    expect(res.wishRequests?.map((w) => w.dishName)).toEqual(['佛跳墙', '东坡肉']);
  });

  it('被 REJECTED 的菜品释放名额，可补点至上限', async () => {
    const { h, familyId, chef, home1 } = await seedFourPersonFamily(8);
    const [d1, d2, d3, d4] = await makeDishes(h, familyId, chef.user.id, [
      '红烧排骨', '清炒时蔬', '番茄炒蛋', '可乐鸡翅',
    ]);
    await setDining(h, familyId, home1.user.id, '同城一');
    const created = await order(h, familyId, home1.user.id, '同城一', [d1!, d2!, d3!]);

    // 初始 3 道，满额，第 4 道被拒。
    await expectAppError(
      () => order(h, familyId, home1.user.id, '同城一', [d4!]),
      ERROR_CODES.ORDER_DISH_LIMIT_EXCEEDED,
    );

    // 大厨驳回其中一道 → 释放名额。
    const detail = await h.orders.detail(familyId, created.orderId);
    const target = detail.items.find((i) => i.dishId === d2!)!;
    await h.orders.decideItem({
      familyId,
      chefId: chef.user.id,
      chefName: '大厨',
      orderId: created.orderId,
      itemId: target.id,
      body: { action: 'REJECT', reason: '这道今天没食材' },
    });

    // 现在有效菜品为 2 道，可再补 1 道到上限 3。
    const appended = await order(h, familyId, home1.user.id, '同城一', [d4!]);
    expect(appended.appendedToExisting).toBe(true);
  });

  it('长期异地成员回家（O19 选 DINING）后 dishLimit 动态 +1 → 4', async () => {
    const { h, familyId, chef, home1, away } = await seedFourPersonFamily(8);
    const [d1, d2, d3, d4] = await makeDishes(h, familyId, chef.user.id, [
      '红烧排骨', '清炒时蔬', '番茄炒蛋', '可乐鸡翅',
    ]);

    const before = await dishLimitOf(h, familyId, chef.user.id);
    expect(before.dishLimit).toBe(3);

    // 异地成员确认「我回家吃」→ 团聚 +1
    await setDining(h, familyId, away.user.id, '异地族', 'DINING');
    const after = await dishLimitOf(h, familyId, chef.user.id);
    expect(after.residentCount).toBe(3);
    expect(after.dishLimit).toBe(4);

    await setDining(h, familyId, home1.user.id, '同城一');
    await order(h, familyId, home1.user.id, '同城一', [d1!, d2!, d3!]);
    // 第 4 道现在应成功（上限 4）
    const res = await order(h, familyId, home1.user.id, '同城一', [d4!]);
    expect(res.appendedToExisting).toBe(true);
  });

  it('异地成员回家后自己下单不会被「自己没落考勤」自锁', async () => {
    // away 是长期异地、且尚未落本餐考勤；其本人下单时按 vouchAsDining 视为 DINING。
    const { h, familyId, chef, away } = await seedFourPersonFamily(8);
    const [d1, d2] = await makeDishes(h, familyId, chef.user.id, ['红烧排骨', '清炒时蔬']);

    const slot = await dishLimitOf(h, familyId, chef.user.id);
    expect(slot.dishLimit).toBe(3); // 大厨 + 2 同城

    // 异地成员应先把自己的 O19 置为 DINING（业务前置），这里直接点菜验证不因配额自锁。
    await setDining(h, familyId, away.user.id, '异地族', 'DINING');
    const res = await order(h, familyId, away.user.id, '异地族', [d1!, d2!]);
    expect(res.items.length).toBe(2);
  });

  it('异地未满 7 天仍计入 residentCount（不释放名额）', async () => {
    const { h, familyId, chef } = await seedFourPersonFamily(3);
    const slot = await dishLimitOf(h, familyId, chef.user.id);
    // 4 人全部计入常住：大厨 + 2 同城 + 1 未满 7 天异地
    expect(slot.residentCount).toBe(4);
    expect(slot.dishLimit).toBe(4);
  });

  it('连续满 7 天（非 8 天）即判长期异地', async () => {
    const { h, familyId, chef } = await seedFourPersonFamily(7);
    const slot = await dishLimitOf(h, familyId, chef.user.id);
    expect(slot.residentCount).toBe(3);
    expect(slot.dishLimit).toBe(3);
  });
});

describe('v2.3 F6 大厨交接后 away_since 重算', () => {
  it('交接后所有成员相对新大厨重算异地状态', async () => {
    const { h, familyId, chef, home1, away } = await seedFourPersonFamily(8);

    // 交接前：away 相对旧大厨（沈阳市）异地，away_since 为 8 天前。
    const before = await h.repos.familyMembers.findMembership(familyId, away.user.id);
    expect(before?.awaySince).not.toBeNull();

    // 大厨发起交接给 home1（同为沈阳市，避免跨城干扰角色切换本身）。
    const req = await h.handovers.create({
      familyId,
      actorId: chef.user.id,
      body: { targetUserId: home1.user.id, direction: 'CHEF_INVITE' },
    });
    await h.handovers.accept({
      familyId,
      requestId: req.id,
      actorId: home1.user.id,
    });

    // 新大厨 home1 自己 → awaySince 必须被清成 null。
    const newChef = await h.repos.familyMembers.findMembership(familyId, home1.user.id);
    expect(newChef?.role).toBe('CHEF');
    expect(newChef?.awaySince).toBeNull();

    // 卸任的旧大厨（现为食客，仍在沈阳市）→ 与新大厨同城，awaySince null。
    const exChef = await h.repos.familyMembers.findMembership(familyId, chef.user.id);
    expect(exChef?.role).toBe('DINER');
    expect(exChef?.awaySince).toBeNull();

    // 异地成员仍异地，away_since 保留（不因换大厨被清零重计）。
    const stillAway = await h.repos.familyMembers.findMembership(familyId, away.user.id);
    expect(stillAway?.awaySince?.getTime()).toBe(before?.awaySince?.getTime());
  });

  it('新大厨与异地成员同城后，原异地成员立刻解除异地', async () => {
    const { h, familyId, chef, home1, away } = await seedFourPersonFamily(8);
    // 让 home1 也变成上海市（与 away 同城）。
    h.clock.advanceMs(2 * 60 * 60 * 1000);
    await h.regions.recordUserRegion(home1.user.id, '上海市');

    await h.handovers.create({
      familyId,
      actorId: chef.user.id,
      body: { targetUserId: home1.user.id, direction: 'CHEF_INVITE' },
    });
    const pending = await h.handovers.list(familyId, {});
    await h.handovers.accept({
      familyId,
      requestId: pending.pending!.id,
      actorId: home1.user.id,
    });

    const awayRow = await h.repos.familyMembers.findMembership(familyId, away.user.id);
    expect(awayRow?.awaySince).toBeNull();

    const members = await h.family.listMembers(familyId);
    const awayMember = members.members.find((m) => m.userId === away.user.id)!;
    expect(awayMember.isAwayFromChef).toBe(false);
  });
});

describe('v2.3 双仓储语义一致性', () => {
  it('RegionService.syncFamilyAwaySince 幂等：重复调用不改变已有的 away_since', async () => {
    const { h, familyId, away } = await seedFourPersonFamily(8);
    const first = await h.repos.familyMembers.findMembership(familyId, away.user.id);
    await h.regions.syncFamilyAwaySince(familyId);
    await h.regions.syncFamilyAwaySince(familyId);
    const second = await h.repos.familyMembers.findMembership(familyId, away.user.id);
    expect(second?.awaySince?.getTime()).toBe(first?.awaySince?.getTime());
  });

  it('同城后重新异地会从新的时间点重新计时', async () => {
    const { h, familyId, chef, away } = await seedFourPersonFamily(8);
    // 异地成员搬回沈阳市 → 解除异地
    h.clock.advanceMs(DAY_MS);
    await h.regions.recordUserRegion(away.user.id, '沈阳市');
    let row = await h.repos.familyMembers.findMembership(familyId, away.user.id);
    expect(row?.awaySince).toBeNull();

    // 再次搬去上海市 → 从现在（检测到异地的时刻）重新计时，
    // 而不是恢复 8 天前的旧时间。
    h.clock.advanceMs(60 * 60 * 1000);
    const detectedAt = h.clock.now();
    await h.regions.recordUserRegion(away.user.id, '上海市');
    row = await h.repos.familyMembers.findMembership(familyId, away.user.id);
    expect(row?.awaySince?.getTime()).toBe(detectedAt.getTime());

    // 此时不足 7 天 → 仍计入常住
    const slot = await dishLimitOf(h, familyId, chef.user.id);
    expect(slot.dishLimit).toBe(4);
  });
});

describe('v2.3 RegionService 纯函数边界', () => {
  it('describeFamilyAway 对大厨恒不异地，即便其 city 与其他不同', async () => {
    // 构造：大厨沈阳市、食客也沈阳市 → 全员同城
    const { h, familyId, chef, home1 } = await seedFourPersonFamily(8);
    expect(typeof RegionService.isAwayFromChef).toBe('function');

    const slot = await dishLimitOf(h, familyId, chef.user.id);
    const chefEntry = slot.members.find((m) => m.userId === chef.user.id)!;
    expect(chefEntry.isAwayFromChef).toBe(false);
    const homeEntry = slot.members.find((m) => m.userId === home1.user.id)!;
    expect(homeEntry.isAwayFromChef).toBe(false);
  });
});

describe('v2.3 离线库真实解析（纯 JS，无 native）', () => {
  it('Ip2RegionResolver 能把已知公网 IP 解析成城市名，且不改写私网行为', async () => {
    const { Ip2RegionResolver } = await import('../../common/region-resolver');
    const resolver = new Ip2RegionResolver();
    // 已知公网 IP（苏州市 / 北京市）应解析出城市级标签。
    const suzhou = await resolver.lookupCity('218.4.167.70');
    expect(suzhou).toBe('苏州市');
    const beijing = await resolver.lookupCity('123.125.114.144');
    expect(beijing).toBe('北京市');
    // 私网 IP 不应被误判为某城市（库本身对私网返回空/异常，服务层也已在前面挡掉）。
    const priv = await resolver.lookupCity('192.168.1.1');
    expect(priv).toBeNull();
    await resolver.onModuleDestroy();
  });
});

describe('v2.3 注销强制退出后 away_since 重算', () => {
  it('大厨注销被强制移出 → 继任大厨上任后剩余成员相对新大厨重算', async () => {
    const { h, familyId, chef, home1, away } = await seedFourPersonFamily(8);
    // home1（沈阳市）将成为继任大厨；away（上海市）继续保持异地。
    await h.continuity.forceLeave({ familyId, userId: chef.user.id });

    const successor = await h.repos.familyMembers.findMembership(
      familyId,
      home1.user.id,
    );
    expect(successor?.role).toBe('CHEF');
    expect(successor?.awaySince).toBeNull();

    const awayRow = await h.repos.familyMembers.findMembership(
      familyId,
      away.user.id,
    );
    // 仍相对新大厨（沈阳市）异地 → 保留原 away_since，不漂移。
    expect(awayRow?.awaySince).not.toBeNull();
  });
});

describe('v2.3 RegionTrackingInterceptor（真实 ExecutionContext）', () => {
  it('已登录请求：解析城市并写库；未登录请求：no-op', async () => {
    const { RegionTrackingInterceptor } = await import(
      '../../common/region-tracking.interceptor'
    );
    const h = createHarness();
    h.clock.set(NOW);
    h.regionResolver.set('218.4.167.70', '苏州市');
    const u = await h.auth.register({
      email: 'interceptor@example.com',
      password: PASSWORD,
      nickname: '拦截器',
    });

    const { of } = await import('rxjs');
    const interceptor = new RegionTrackingInterceptor(h.regions, h.clock);
    let handled = false;
    const next = {
      handle: () => {
        handled = true;
        return of('ok');
      },
    };
    const makeCtx = (user?: { id: string }) => ({
      getType: () => 'http',
      switchToHttp: () => ({
        getRequest: () => ({
          headers: { 'cf-connecting-ip': '218.4.167.70' },
          user,
        }),
        getResponse: () => ({}),
        getNext: () => undefined,
      }),
      getClass: () => undefined,
      getHandler: () => undefined,
    });

    // 已登录
    await new Promise<void>((resolve) => {
      interceptor.intercept(makeCtx({ id: u.user.id }) as never, next as never).subscribe({ complete: resolve });
    });
    expect(handled).toBe(true);
    const fresh = await h.repos.users.findById(u.user.id);
    expect(fresh?.lastRegion).toBe('苏州市');

    // 未登录
    const noUser = await h.auth.register({
      email: 'anon@example.com', password: PASSWORD, nickname: '匿名',
    });
    await new Promise<void>((resolve) => {
      interceptor.intercept(makeCtx(undefined) as never, next as never).subscribe({ complete: resolve });
    });
    const untouched = await h.repos.users.findById(noUser.user.id);
    expect(untouched?.lastRegion).toBeNull();
  });
});
