import { describe, expect, it } from 'vitest';
import { ERROR_CODES, WS_EVENTS, type WsEventName } from '@eatzy/shared';
import { createHarness, type TestHarness } from '../test-support/harness';
import { AppException } from '../common/app-exception';
import { ChefHandoverService, HANDOVER_TTL_MS } from './chef-handover.service';
import { RealtimeService } from '../realtime/realtime.service';
import { PushDispatcherService } from '../realtime/push-dispatcher.service';

const PASSWORD = 'correct horse battery';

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
  throw new Error(`expected AppException ${code}, but nothing was thrown`);
}

interface CapturedEvent {
  room: string;
  event: WsEventName;
  payload: Record<string, unknown>;
}

/** 用一个可观测的 RealtimeService 重建 handover 服务。 */
function withCapturingRealtime(h: TestHarness): {
  handovers: ChefHandoverService;
  events: CapturedEvent[];
} {
  const events: CapturedEvent[] = [];
  const realtime = new RealtimeService();
  realtime.attachServer({
    to(room: string) {
      return {
        emit(event: string, payload: unknown) {
          events.push({
            room,
            event: event as WsEventName,
            payload: payload as Record<string, unknown>,
          });
        },
      };
    },
  });
  const handovers = new ChefHandoverService(
    h.repos,
    h.clock,
    realtime,
    new PushDispatcherService({ dispatch() {} }),
  );
  return { handovers, events };
}

async function seed() {
  const h = createHarness();
  const chef = await h.auth.register({
    email: 'chef@example.com', password: PASSWORD, nickname: '王建国',
  });
  const diner = await h.auth.register({
    email: 'diner@example.com', password: PASSWORD, nickname: '李慧',
  });
  const diner2 = await h.auth.register({
    email: 'diner2@example.com', password: PASSWORD, nickname: '王小宝',
  });
  const family = await h.family.createFamily({ userId: chef.user.id, name: '我家' });
  await h.repos.familyMembers.addOrReactivate({
    familyId: family.id, userId: diner.user.id, role: 'DINER',
  });
  await h.repos.familyMembers.addOrReactivate({
    familyId: family.id, userId: diner2.user.id, role: 'DINER',
  });
  // v1.8：食客点单前需先确认本餐回家吃饭。
  for (const member of [diner, diner2]) {
    await h.attendance.setAttendance({
      familyId: family.id,
      userId: member.user.id,
      userName: member.user.nickname,
      body: { mealDate: '2026-11-24', mealType: 'DINNER', status: 'DINING' },
    });
  }
  return { h, chef, diner, diner2, family };
}

async function activeChefId(h: TestHarness, familyId: string): Promise<string | null> {
  const chef = await h.repos.familyMembers.findActiveChef(familyId);
  return chef?.membership.userId ?? null;
}

describe('ChefHandoverService — F10 发起交接（权限矩阵）', () => {
  it('CHEF_INVITE: chef invites a diner, creating a 24h PENDING request', async () => {
    const { h, chef, diner, family } = await seed();
    const req = await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE', message: '帮我顶两天' },
    });
    expect(req.status).toBe('PENDING');
    expect(req.direction).toBe('CHEF_INVITE');
    expect(req.initiatorNickname).toBe('王建国');
    expect(req.targetNickname).toBe('李慧');
    expect(req.message).toBe('帮我顶两天');
    expect(new Date(req.expiresAt).getTime() - new Date(req.createdAt).getTime())
      .toBe(HANDOVER_TTL_MS);
  });

  it('DINER_APPLY: diner applies to become chef', async () => {
    const { h, diner, family } = await seed();
    const req = await h.handovers.create({
      familyId: family.id,
      actorId: diner.user.id,
      body: { targetUserId: (await h.repos.familyMembers.findActiveChef(family.id))!.membership.userId, direction: 'DINER_APPLY' },
    });
    expect(req.status).toBe('PENDING');
    expect(req.direction).toBe('DINER_APPLY');
    expect(req.initiatorNickname).toBe('李慧');
  });

  it('rejects self-handover with E2012', async () => {
    const { h, chef, family } = await seed();
    await expectAppError(
      () =>
        h.handovers.create({
          familyId: family.id,
          actorId: chef.user.id,
          body: { targetUserId: chef.user.id, direction: 'CHEF_INVITE' },
        }),
      ERROR_CODES.FAMILY_HANDOVER_SELF,
    );
  });

  it('rejects a direction that does not match roles with E2009', async () => {
    const { h, chef, diner, family } = await seed();
    // 食客发起 CHEF_INVITE（他不是厨师）
    await expectAppError(
      () =>
        h.handovers.create({
          familyId: family.id,
          actorId: diner.user.id,
          body: { targetUserId: chef.user.id, direction: 'CHEF_INVITE' },
        }),
      ERROR_CODES.FAMILY_HANDOVER_NOT_ALLOWED,
    );
    // 厨师发起 DINER_APPLY（他不是食客）
    await expectAppError(
      () =>
        h.handovers.create({
          familyId: family.id,
          actorId: chef.user.id,
          body: { targetUserId: diner.user.id, direction: 'DINER_APPLY' },
        }),
      ERROR_CODES.FAMILY_HANDOVER_NOT_ALLOWED,
    );
  });

  it('rejects a target who is not a member with E2014', async () => {
    const { h, chef, family } = await seed();
    const outsider = await h.auth.register({
      email: 'outsider@example.com', password: PASSWORD, nickname: '路人',
    });
    await expectAppError(
      () =>
        h.handovers.create({
          familyId: family.id,
          actorId: chef.user.id,
          body: { targetUserId: outsider.user.id, direction: 'CHEF_INVITE' },
        }),
      ERROR_CODES.FAMILY_HANDOVER_TARGET_UNAVAILABLE,
    );
  });

  it('rejects a second PENDING with E2007', async () => {
    const { h, chef, diner, diner2, family } = await seed();
    await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    await expectAppError(
      () =>
        h.handovers.create({
          familyId: family.id,
          actorId: chef.user.id,
          body: { targetUserId: diner2.user.id, direction: 'CHEF_INVITE' },
        }),
      ERROR_CODES.FAMILY_HANDOVER_PENDING,
    );
  });

  it('blocks creation while an unfinished order exists (E2010)', async () => {
    const { h, chef, diner, family } = await seed();
    const dish = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '王建国',
      body: { name: '红烧排骨', category: 'MEAT', status: 'CAN_COOK', externalLinks: [], ingredients: [] },
    });
    await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '李慧',
      body: { mealDate: '2026-11-24', mealType: 'DINNER', items: [{ dishId: dish.id, quantity: 1 }] },
    });
    const err = await expectAppError(
      () =>
        h.handovers.create({
          familyId: family.id,
          actorId: chef.user.id,
          body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
        }),
      ERROR_CODES.FAMILY_HANDOVER_BLOCKED_BY_ORDER,
    );
    expect(err.details).toMatchObject({ blockingOrders: 1 });
  });

  it('allows creation again once the blocking order is cancelled', async () => {
    const { h, chef, diner, family } = await seed();
    const dish = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '王建国',
      body: { name: '红烧排骨', category: 'MEAT', status: 'CAN_COOK', externalLinks: [], ingredients: [] },
    });
    const order = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '李慧',
      body: { mealDate: '2026-11-24', mealType: 'DINNER', items: [{ dishId: dish.id, quantity: 1 }] },
    });
    await h.orders.cancel({
      familyId: family.id, orderId: order.orderId, chefId: chef.user.id, chefName: '王建国',
    });
    const req = await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    expect(req.status).toBe('PENDING');
  });
});

describe('ChefHandoverService — F11 同意（原子互换）', () => {
  it('CHEF_INVITE accept swaps roles atomically, keeping exactly one active chef', async () => {
    const { h, chef, diner, family } = await seed();
    const req = await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });

    const res = await h.handovers.accept({
      familyId: family.id,
      requestId: req.id,
      actorId: diner.user.id,
    });
    expect(res.currentChefUserId).toBe(diner.user.id);
    expect(res.request.status).toBe('ACCEPTED');
    expect(res.members).toHaveLength(3);
    expect(res.members.find((m) => m.userId === diner.user.id)?.role).toBe('CHEF');
    expect(res.members.find((m) => m.userId === chef.user.id)?.role).toBe('DINER');

    const active = await h.repos.familyMembers.listActive(family.id);
    expect(active.filter((m) => m.membership.role === 'CHEF')).toHaveLength(1);
    expect(await activeChefId(h, family.id)).toBe(diner.user.id);
  });

  it('DINER_APPLY accept promotes the applicant', async () => {
    const { h, chef, diner, family } = await seed();
    const req = await h.handovers.create({
      familyId: family.id,
      actorId: diner.user.id,
      body: { targetUserId: chef.user.id, direction: 'DINER_APPLY' },
    });
    const res = await h.handovers.accept({
      familyId: family.id,
      requestId: req.id,
      actorId: chef.user.id, // 接收人是当前厨师
    });
    expect(res.currentChefUserId).toBe(diner.user.id);
    expect(await activeChefId(h, family.id)).toBe(diner.user.id);
  });

  it('E2009 takes precedence over E2008 once the row is found', async () => {
    const { h, chef, diner, family } = await seed();
    const req = await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    // 指挥官裁定：本家庭查无此 hid → E2008（先存在、后权限）
    await expectAppError(
      () =>
        h.handovers.accept({
          familyId: family.id,
          requestId: '00000000-0000-4000-8000-000000000000',
          actorId: diner.user.id,
        }),
      ERROR_CODES.FAMILY_HANDOVER_NOT_FOUND,
    );
    // 行存在但调用者不是接收人 → E2009（即便该行已是终态，也不得泄露）
    const bystander = (await h.repos.familyMembers.listActive(family.id)).find(
      (m) =>
        m.membership.role === 'DINER' &&
        m.membership.userId !== diner.user.id,
    )!;
    await expectAppError(
      () =>
        h.handovers.accept({
          familyId: family.id,
          requestId: req.id,
          actorId: bystander.membership.userId,
        }),
      ERROR_CODES.FAMILY_HANDOVER_NOT_ALLOWED,
    );
  });

  it('a second accept of the same request fails and does not swap twice', async () => {
    const { h, chef, diner, family } = await seed();
    const req = await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    await h.handovers.accept({
      familyId: family.id, requestId: req.id, actorId: diner.user.id,
    });
    await expectAppError(
      () =>
        h.handovers.accept({
          familyId: family.id, requestId: req.id, actorId: diner.user.id,
        }),
      ERROR_CODES.FAMILY_HANDOVER_NOT_FOUND,
    );
    expect(await activeChefId(h, family.id)).toBe(diner.user.id);
  });

  it('concurrent double accept: exactly one succeeds', async () => {
    const { h, chef, diner, family } = await seed();
    const req = await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    const results = await Promise.allSettled([
      h.handovers.accept({ familyId: family.id, requestId: req.id, actorId: diner.user.id }),
      h.handovers.accept({ familyId: family.id, requestId: req.id, actorId: diner.user.id }),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    expect(fulfilled).toHaveLength(1);
    const active = await h.repos.familyMembers.listActive(family.id);
    expect(active.filter((m) => m.membership.role === 'CHEF')).toHaveLength(1);
  });

  it('blocks accept while an order is unfinished (E2010), leaving roles untouched', async () => {
    const { h, chef, diner, family } = await seed();
    const req = await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    const dish = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '王建国',
      body: { name: '红烧排骨', category: 'MEAT', status: 'CAN_COOK', externalLinks: [], ingredients: [] },
    });
    await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '李慧',
      body: { mealDate: '2026-11-24', mealType: 'DINNER', items: [{ dishId: dish.id, quantity: 1 }] },
    });

    await expectAppError(
      () =>
        h.handovers.accept({
          familyId: family.id, requestId: req.id, actorId: diner.user.id,
        }),
      ERROR_CODES.FAMILY_HANDOVER_BLOCKED_BY_ORDER,
    );
    expect(await activeChefId(h, family.id)).toBe(chef.user.id);
    const still = await h.repos.chefHandovers.findByIdForUpdate(family.id, req.id);
    expect(still?.status).toBe('PENDING');
  });

  it('rejects accept when a participant has left (E2014)', async () => {
    const { h, chef, diner, family } = await seed();
    const req = await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    await h.repos.familyMembers.setLeft(family.id, diner.user.id, new Date());
    await expectAppError(
      () =>
        h.handovers.accept({
          familyId: family.id, requestId: req.id, actorId: diner.user.id,
        }),
      ERROR_CODES.FAMILY_HANDOVER_TARGET_UNAVAILABLE,
    );
  });

  it('rejects accept when roles no longer match the direction (E2011)', async () => {
    const { h, chef, diner, family } = await seed();
    const req = await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    // 直接改库模拟「期间被其它路径改变角色」
    await h.repos.familyMembers.setRole(family.id, chef.user.id, 'DINER');
    await expectAppError(
      () =>
        h.handovers.accept({
          familyId: family.id, requestId: req.id, actorId: diner.user.id,
        }),
      ERROR_CODES.FAMILY_CHEF_STATE_CONFLICT,
    );
  });
});

describe('ChefHandoverService — F12 拒绝 / F13 撤回', () => {
  it('reject by recipient sets REJECTED and keeps roles', async () => {
    const { h, chef, diner, family } = await seed();
    const req = await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    const closed = await h.handovers.reject({
      familyId: family.id, requestId: req.id, actorId: diner.user.id, body: {},
    });
    expect(closed.status).toBe('REJECTED');
    expect(closed.respondedBy).toBe(diner.user.id);
    expect(await activeChefId(h, family.id)).toBe(chef.user.id);
  });

  it('reject by a non-recipient is E2009', async () => {
    const { h, chef, diner, family } = await seed();
    const req = await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    await expectAppError(
      () =>
        h.handovers.reject({
          familyId: family.id, requestId: req.id, actorId: chef.user.id, body: {},
        }),
      ERROR_CODES.FAMILY_HANDOVER_NOT_ALLOWED,
    );
  });

  it('cancel by initiator sets CANCELLED and frees the pending slot', async () => {
    const { h, chef, diner, diner2, family } = await seed();
    const req = await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    const closed = await h.handovers.cancel({
      familyId: family.id, requestId: req.id, actorId: chef.user.id,
    });
    expect(closed.status).toBe('CANCELLED');

    // 撤回后可以立刻重新发起
    const again = await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner2.user.id, direction: 'CHEF_INVITE' },
    });
    expect(again.status).toBe('PENDING');
  });

  it('cancel by a non-initiator is E2009', async () => {
    const { h, chef, diner, family } = await seed();
    const req = await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    await expectAppError(
      () =>
        h.handovers.cancel({
          familyId: family.id, requestId: req.id, actorId: diner.user.id,
        }),
      ERROR_CODES.FAMILY_HANDOVER_NOT_ALLOWED,
    );
  });

  it('reject/cancel on an already-terminal request is E2008', async () => {
    const { h, chef, diner, family } = await seed();
    const req = await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    await h.handovers.reject({
      familyId: family.id, requestId: req.id, actorId: diner.user.id, body: {},
    });
    await expectAppError(
      () =>
        h.handovers.reject({
          familyId: family.id, requestId: req.id, actorId: diner.user.id, body: {},
        }),
      ERROR_CODES.FAMILY_HANDOVER_NOT_FOUND,
    );
    await expectAppError(
      () =>
        h.handovers.cancel({
          familyId: family.id, requestId: req.id, actorId: chef.user.id,
        }),
      ERROR_CODES.FAMILY_HANDOVER_NOT_FOUND,
    );
  });
});

describe('ChefHandoverService — 24h 惰性过期', () => {
  it('list marks a stale PENDING as EXPIRED and reports no pending', async () => {
    const { h, chef, diner, family } = await seed();
    const req = await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    h.clock.advanceMs(HANDOVER_TTL_MS + 1000);

    const list = await h.handovers.list(family.id, { limit: 20 });
    expect(list.pending).toBeNull();
    expect(list.history.find((r) => r.id === req.id)?.status).toBe('EXPIRED');
  });

  it('accept after expiry transitions to EXPIRED and returns E2008', async () => {
    const { h, chef, diner, family } = await seed();
    const req = await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    h.clock.advanceMs(HANDOVER_TTL_MS + 1000);

    await expectAppError(
      () =>
        h.handovers.accept({
          familyId: family.id, requestId: req.id, actorId: diner.user.id,
        }),
      ERROR_CODES.FAMILY_HANDOVER_NOT_FOUND,
    );
    const stored = await h.repos.chefHandovers.findByIdForUpdate(family.id, req.id);
    expect(stored?.status).toBe('EXPIRED');
    expect(await activeChefId(h, family.id)).toBe(chef.user.id);
  });

  it('an expired PENDING no longer blocks a fresh create', async () => {
    const { h, chef, diner, diner2, family } = await seed();
    await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    h.clock.advanceMs(HANDOVER_TTL_MS + 1000);

    const fresh = await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner2.user.id, direction: 'CHEF_INVITE' },
    });
    expect(fresh.status).toBe('PENDING');
  });
});

describe('ChefHandoverService — F9 列表', () => {
  it('returns the current pending plus history, excluding the pending from history', async () => {
    const { h, chef, diner, diner2, family } = await seed();
    const first = await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    await h.handovers.cancel({
      familyId: family.id, requestId: first.id, actorId: chef.user.id,
    });
    const pending = await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner2.user.id, direction: 'CHEF_INVITE' },
    });

    const list = await h.handovers.list(family.id, { limit: 20 });
    expect(list.pending?.id).toBe(pending.id);
    expect(list.history.map((r) => r.id)).toEqual([first.id]);
  });

  it('filters history by status', async () => {
    const { h, chef, diner, family } = await seed();
    const req = await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    await h.handovers.reject({
      familyId: family.id, requestId: req.id, actorId: diner.user.id, body: {},
    });
    const rejected = await h.handovers.list(family.id, { status: 'REJECTED', limit: 20 });
    expect(rejected.history).toHaveLength(1);
    const accepted = await h.handovers.list(family.id, { status: 'ACCEPTED', limit: 20 });
    expect(accepted.history).toHaveLength(0);
  });
});

describe('ChefHandoverService — WS 事件（提交后广播）', () => {
  it('emits chef.handover.changed for PENDING / ACCEPTED / REJECTED / CANCELLED / EXPIRED', async () => {
    const { h, chef, diner, diner2, family } = await seed();
    const { handovers, events } = withCapturingRealtime(h);

    // PENDING
    const r1 = await handovers.create({
      familyId: family.id, actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    // CANCELLED
    await handovers.cancel({ familyId: family.id, requestId: r1.id, actorId: chef.user.id });
    // REJECTED
    const r2 = await handovers.create({
      familyId: family.id, actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    await handovers.reject({ familyId: family.id, requestId: r2.id, actorId: diner.user.id, body: {} });
    // ACCEPTED
    const r3 = await handovers.create({
      familyId: family.id, actorId: chef.user.id,
      body: { targetUserId: diner2.user.id, direction: 'CHEF_INVITE' },
    });
    await handovers.accept({ familyId: family.id, requestId: r3.id, actorId: diner2.user.id });
    // EXPIRED（通过 list 触发惰性过期，不直接发 WS；这里断言前四类事件）
    const statuses = events
      .filter((e) => e.event === WS_EVENTS.CHEF_HANDOVER_CHANGED)
      .map((e) => e.payload.status);
    expect(statuses).toContain('PENDING');
    expect(statuses).toContain('CANCELLED');
    expect(statuses).toContain('REJECTED');
    expect(statuses).toContain('ACCEPTED');
    for (const e of events.filter((x) => x.event === WS_EVENTS.CHEF_HANDOVER_CHANGED)) {
      expect(e.room).toBe(`family:${family.id}`);
      expect(e.payload.familyId).toBe(family.id);
    }
    const accepted = events.find(
      (e) => e.event === WS_EVENTS.CHEF_HANDOVER_CHANGED && e.payload.status === 'ACCEPTED',
    );
    expect(accepted?.payload.currentChefUserId).toBe(diner2.user.id);
  });

  it('does not emit any event when the transaction rejects', async () => {
    const { h, chef, diner, family } = await seed();
    const { handovers, events } = withCapturingRealtime(h);
    const req = await handovers.create({
      familyId: family.id, actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    events.length = 0;
    await expectAppError(
      () => handovers.accept({ familyId: family.id, requestId: req.id, actorId: chef.user.id }),
      ERROR_CODES.FAMILY_HANDOVER_NOT_ALLOWED,
    );
    expect(events).toHaveLength(0);
  });
});

describe('ChefHandoverService — 与 O2 的竞态防御', () => {
  it('O2 append refuses when the order belongs to a previous chef (E3004)', async () => {
    const { h, chef, diner, family } = await seed();
    const dish = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '王建国',
      body: { name: '红烧排骨', category: 'MEAT', status: 'CAN_COOK', externalLinks: [], ingredients: [] },
    });
    const order = await h.orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '李慧',
      body: { mealDate: '2026-11-24', mealType: 'DINNER', items: [{ dishId: dish.id, quantity: 1 }] },
    });
    // 模拟「交接已完成但仍有旧厨师在途订单」：直接篡改快照
    const state = (h.repos as unknown as {
      _state: { mealOrders: { id: string; chefUserId: string | null }[] };
    })._state;
    const row = state.mealOrders.find((o) => o.id === order.orderId)!;
    row.chefUserId = '00000000-0000-4000-8000-000000000099';

    const err = await expectAppError(
      () =>
        h.orders.createOrAppend({
          familyId: family.id, userId: diner.user.id, userName: '李慧',
          body: { mealDate: '2026-11-24', mealType: 'DINNER', items: [{ dishId: dish.id, quantity: 1 }] },
        }),
      ERROR_CODES.DISH_NOT_BY_CURRENT_CHEF,
    );
    expect(err.details).toMatchObject({ orderId: order.orderId });
  });
});

describe('ChefHandoverService — 事务内不得广播（源码级断言）', () => {
  it('never calls realtime/push inside a transaction callback', async () => {
    const { readFile } = await import('node:fs/promises');
    const { fileURLToPath } = await import('node:url');
    const path = fileURLToPath(new URL('./chef-handover.service.ts', import.meta.url));
    const source = await readFile(path, 'utf8');

    // 定位每个 `this.repos.transaction(` / `this.runInHandoverTx(` 块，断言块内无广播
    const markers = [
      'this.repos.transaction(',
      'this.runInHandoverTx(',
    ];
    for (const marker of markers) {
      let index = source.indexOf(marker);
      while (index !== -1) {
        // 粗略取到下一个方法边界（\n  this. 或 \n  private ）
        const rest = source.slice(index);
        const end = rest.search(/\n {2}(?:private |async |\/\/ )/);
        const block = end === -1 ? rest : rest.slice(0, end);
        expect(block).not.toMatch(/this\.realtime\./);
        expect(block).not.toMatch(/this\.push\.fire/);
        index = source.indexOf(marker, index + marker.length);
      }
    }
  });
});
