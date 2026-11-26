import { describe, expect, it } from 'vitest';
import { ERROR_CODES, WS_EVENTS } from '@eatzy/shared';
import { createHarness, type TestHarness } from '../test-support/harness';
import { AppException } from '../common/app-exception';
import { RealtimeService } from '../realtime/realtime.service';
import {
  PushDispatcherService,
  type PushMessage,
} from '../realtime/push-dispatcher.service';
import type { NewNotification } from '../db/repositories/ports';
import { NotificationsService } from './notifications.service';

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
  return { h, chef, diner, diner2, family };
}

const DATE = '2026-12-01';

function row(
  base: { familyId: string; recipientUserId: string },
  overrides: Partial<NewNotification> = {},
): NewNotification {
  return {
    familyId: base.familyId,
    recipientUserId: base.recipientUserId,
    type: 'ORDER_SUBMITTED',
    title: '新点单',
    body: '有人点菜了',
    orderId: null,
    mealDate: DATE,
    mealType: 'DINNER',
    payload: {},
    ...overrides,
  };
}

/** 捕获「房间 → 事件」与 push 派发的通知服务，用于验证隐私边界。 */
function capture(h: TestHarness): {
  notifications: NotificationsService;
  rooms: Map<string, { event: string; payload: Record<string, unknown> }[]>;
  pushed: PushMessage[];
} {
  const rooms = new Map<
    string,
    { event: string; payload: Record<string, unknown> }[]
  >();
  const realtime = new RealtimeService();
  realtime.attachServer({
    to(room: string) {
      if (!rooms.has(room)) rooms.set(room, []);
      const bucket = rooms.get(room)!;
      return {
        emit(event: string, payload: unknown) {
          bucket.push({ event, payload: payload as Record<string, unknown> });
        },
      };
    },
  });
  const pushed: PushMessage[] = [];
  const push = new PushDispatcherService({
    dispatch(message: PushMessage) {
      pushed.push(message);
    },
  });
  return {
    notifications: new NotificationsService(h.repos, realtime, h.clock, push),
    rooms,
    pushed,
  };
}

describe('NotificationsService — v2.0 站内通知中心（N1/N2/N3）', () => {
  it('N1 只返回调用者自己的通知，支持分页、未读与家庭过滤', async () => {
    const { h, chef, diner, diner2, family } = await seed();
    const base = { familyId: family.id, recipientUserId: diner.user.id };
    const t0 = new Date('2026-01-01T00:00:00.000Z');

    await h.notifications.record(h.repos, [
      row(base, { title: 'A1', createdAt: new Date(t0.getTime() + 1000) }),
      row(base, { title: 'A2', createdAt: new Date(t0.getTime() + 2000) }),
      row(base, { title: 'A3', createdAt: new Date(t0.getTime() + 3000) }),
      row(
        { familyId: family.id, recipientUserId: diner2.user.id },
        { title: 'B1', createdAt: new Date(t0.getTime() + 4000) },
      ),
      row(
        { familyId: family.id, recipientUserId: diner2.user.id },
        { title: 'B2', createdAt: new Date(t0.getTime() + 5000) },
      ),
    ]);

    const first = await h.notifications.list(diner.user.id, { limit: 2 });
    expect(first.items.map((i) => i.title)).toEqual(['A3', 'A2']);
    expect(first.items.every((i) => i.familyName === '我家')).toBe(true);
    expect(first.unreadCount).toBe(3);
    expect(first.nextCursor).not.toBeNull();

    const second = await h.notifications.list(diner.user.id, {
      limit: 2,
      cursor: first.nextCursor ?? undefined,
    });
    expect(second.items.map((i) => i.title)).toEqual(['A1']);
    expect(second.nextCursor).toBeNull();

    // 每类接收人只看到自己的。
    const other = await h.notifications.list(diner2.user.id, { limit: 20 });
    expect(other.items.map((i) => i.title).sort()).toEqual(['B1', 'B2']);
    expect(other.unreadCount).toBe(2);
    // 大厨一条也没收到。
    const boss = await h.notifications.list(chef.user.id, { limit: 20 });
    expect(boss.items).toHaveLength(0);

    // 未读过滤。
    await h.notifications.markRead(diner.user.id, first.items[0]!.id);
    const unread = await h.notifications.list(diner.user.id, {
      limit: 20,
      unreadOnly: true,
    });
    expect(unread.items.map((i) => i.title)).toEqual(['A2', 'A1']);
    expect(unread.unreadCount).toBe(2);
  });

  it('N1 家庭过滤只返回指定家庭的通知', async () => {
    const { h, chef, diner, family } = await seed();
    const family2 = await h.family.createFamily({
      userId: chef.user.id,
      name: '第二家',
    });
    await h.repos.familyMembers.addOrReactivate({
      familyId: family2.id,
      userId: diner.user.id,
      role: 'DINER',
    });
    await h.notifications.record(h.repos, [
      row({ familyId: family.id, recipientUserId: diner.user.id }, { title: 'F1' }),
      row(
        { familyId: family2.id, recipientUserId: diner.user.id },
        { title: 'F2', createdAt: new Date('2026-01-02T00:00:00.000Z') },
      ),
    ]);

    const scoped = await h.notifications.list(diner.user.id, {
      limit: 20,
      familyId: family.id,
    });
    expect(scoped.items.map((i) => i.title)).toEqual(['F1']);
    // 跨家庭默认列表含两家，行内带家庭名。
    const all = await h.notifications.list(diner.user.id, { limit: 20 });
    expect(all.items.map((i) => i.familyName).sort()).toEqual([
      '我家',
      '第二家',
    ]);
  });

  it('N2 幂等，且不能把别人的通知标记为已读（E6001 防探测）', async () => {
    const { h, diner, diner2, family } = await seed();
    const [mine] = await h.notifications.record(h.repos, [
      row({ familyId: family.id, recipientUserId: diner.user.id }),
      row({ familyId: family.id, recipientUserId: diner2.user.id }),
    ]);
    const theirs = (
      await h.repos.notifications.listByRecipient({
        recipientUserId: diner2.user.id,
        limit: 10,
      })
    ).items[0]!;

    const first = await h.notifications.markRead(diner.user.id, mine!.id);
    expect(first.unreadCount).toBe(0);
    h.clock.advanceDays(1);
    const second = await h.notifications.markRead(diner.user.id, mine!.id);
    expect(second.readAt).toBe(first.readAt); // 幂等：不刷新时间
    expect(second.unreadCount).toBe(0);

    await expectAppError(
      () => h.notifications.markRead(diner.user.id, theirs.id),
      ERROR_CODES.NOTIFICATION_NOT_FOUND,
    );
    // 越权尝试没有副作用。
    expect(await h.repos.notifications.countUnread(diner2.user.id)).toBe(1);
    await expectAppError(
      () => h.notifications.markRead(diner.user.id, '00000000-0000-4000-8000-000000000000'),
      ERROR_CODES.NOTIFICATION_NOT_FOUND,
    );
  });

  it('N3 全部已读只清自己的，别人的未读数不动', async () => {
    const { h, diner, diner2, family } = await seed();
    await h.notifications.record(h.repos, [
      row({ familyId: family.id, recipientUserId: diner.user.id }),
      row({ familyId: family.id, recipientUserId: diner.user.id }, {
        createdAt: new Date('2026-01-01T00:01:00.000Z'),
      }),
      row({ familyId: family.id, recipientUserId: diner2.user.id }),
    ]);

    const res = await h.notifications.markAllRead(diner.user.id);
    expect(res).toEqual({ updatedCount: 2, unreadCount: 0 });
    expect(await h.repos.notifications.countUnread(diner2.user.id)).toBe(1);
  });

  it('广播只发到接收人的用户房间，家庭房间与其他成员收不到', async () => {
    const { h, diner, diner2, family } = await seed();
    const { notifications, rooms, pushed } = capture(h);
    const [record] = await notifications.record(h.repos, [
      row({ familyId: family.id, recipientUserId: diner.user.id }),
    ]);
    await notifications.broadcast([record!]);

    const own = rooms.get(`user:${diner.user.id}`) ?? [];
    expect(own).toHaveLength(1);
    expect(own[0]!.event).toBe(WS_EVENTS.NOTIFICATION_CREATED);
    expect(own[0]!.payload).toMatchObject({
      familyId: family.id,
      unreadCount: 1,
      notification: { id: record!.id, type: 'ORDER_SUBMITTED' },
    });
    // 隐私边界：其他成员的用户房间、家庭房间都拿不到。
    expect(rooms.get(`user:${diner2.user.id}`)).toBeUndefined();
    expect(rooms.get(`family:${family.id}`)).toBeUndefined();

    expect(pushed).toHaveLength(1);
    expect(pushed[0]).toMatchObject({
      event: 'notification.created',
      familyId: family.id,
      recipientUserIds: [diner.user.id],
      data: { notificationId: record!.id },
    });
  });

  it('一批多接收人广播：各自只收到自己的未读数', async () => {
    const { h, diner, diner2, family } = await seed();
    const { notifications, rooms, pushed } = capture(h);
    const records = await notifications.record(h.repos, [
      row({ familyId: family.id, recipientUserId: diner.user.id }),
      row({ familyId: family.id, recipientUserId: diner.user.id }),
      row({ familyId: family.id, recipientUserId: diner2.user.id }),
    ]);
    await notifications.broadcast(records);

    expect(rooms.get(`user:${diner.user.id}`)).toHaveLength(2);
    expect(
      (rooms.get(`user:${diner.user.id}`) ?? []).map(
        (e) => e.payload.unreadCount,
      ),
    ).toEqual([2, 2]); // 广播时该接收人已有 2 条未读
    expect(rooms.get(`user:${diner2.user.id}`)).toHaveLength(1);
    expect(rooms.get(`user:${diner2.user.id}`)?.[0]?.payload.unreadCount).toBe(1);
    expect(pushed.map((p) => p.recipientUserIds)).toEqual([
      [diner.user.id],
      [diner.user.id],
      [diner2.user.id],
    ]);
  });

  it('dedupeKey 按接收人唯一，重复写库被拒（模拟 uq_notifications_dedupe）', async () => {
    const { h, diner, family } = await seed();
    await h.notifications.record(h.repos, [
      row(
        { familyId: family.id, recipientUserId: diner.user.id },
        { dedupeKey: 'order:abc:submitted' },
      ),
    ]);
    await expect(
      h.notifications.record(h.repos, [
        row(
          { familyId: family.id, recipientUserId: diner.user.id },
          { dedupeKey: 'order:abc:submitted' },
        ),
      ]),
    ).rejects.toThrow(/uq_notifications_dedupe/);
  });

  it('FAMILY_MEMBER_CHANGED：新成员加入只通知原有成员，不通知自己', async () => {
    const { h, chef, diner, family } = await seed();
    const invite = await h.family.createInviteCode({
      familyId: family.id,
      userId: chef.user.id,
      options: { expiresInDays: 1, maxUses: 1 },
    });
    const joiner = await h.auth.register({
      email: 'joiner@example.com',
      password: 'correct horse battery',
      nickname: '新食客',
    });
    await h.family.joinFamily({ userId: joiner.user.id, code: invite.code });

    const typesFor = async (userId: string) =>
      (await h.notifications.list(userId, { limit: 50 })).items
        .filter((n) => n.type === 'FAMILY_MEMBER_CHANGED')
        .map((n) => n.body);
    expect(await typesFor(chef.user.id)).toEqual(['新食客 加入了家庭']);
    expect(await typesFor(diner.user.id)).toEqual(['新食客 加入了家庭']);
    expect(await typesFor(joiner.user.id)).toHaveLength(0);
  });

  it('CHEF_HANDOVER_CHANGED：发起交接通知对方，不通知操作者', async () => {
    const { h, chef, diner, family } = await seed();
    await h.handovers.create({
      familyId: family.id,
      actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });

    const dinerNotes = (await h.notifications.list(diner.user.id, { limit: 50 }))
      .items.filter((n) => n.type === 'CHEF_HANDOVER_CHANGED');
    expect(dinerNotes).toHaveLength(1);
    expect(dinerNotes[0]!.payload.status).toBe('PENDING');
    expect(
      (await h.notifications.list(chef.user.id, { limit: 50 })).items.filter(
        (n) => n.type === 'CHEF_HANDOVER_CHANGED',
      ),
    ).toHaveLength(0);

    // 接收人同意后，通知发起人（不含已操作的新大厨本人）。
    await h.handovers.accept({
      familyId: family.id,
      requestId: dinerNotes[0]!.payload.requestId as string,
      actorId: diner.user.id,
    });
    const chefNotes = (await h.notifications.list(chef.user.id, { limit: 50 }))
      .items.filter((n) => n.type === 'CHEF_HANDOVER_CHANGED');
    expect(chefNotes).toHaveLength(1);
    expect(chefNotes[0]!.payload.status).toBe('ACCEPTED');
  });
});