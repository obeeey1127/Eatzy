import { describe, expect, it, vi } from 'vitest';
import { WS_EVENTS } from '@eatzy/shared';
import { createHarness } from '../test-support/harness';
import { RealtimeGateway } from './realtime.gateway';
import { RealtimeService } from './realtime.service';

interface FakeSocket {
  id: string;
  data: Record<string, unknown>;
  rooms: string[];
  emitted: { event: string; payload: unknown }[];
  disconnected: boolean;
  join(room: string): Promise<void>;
  emit(event: string, payload: unknown): void;
  disconnect(close?: boolean): void;
}

function fakeSocket(): FakeSocket {
  const socket: FakeSocket = {
    id: 'socket-1',
    data: {},
    rooms: [],
    emitted: [],
    disconnected: false,
    async join(room: string) {
      socket.rooms.push(room);
    },
    emit(event: string, payload: unknown) {
      socket.emitted.push({ event, payload });
    },
    disconnect() {
      socket.disconnected = true;
    },
  };
  return socket;
}

async function seed() {
  const h = createHarness();
  const chef = await h.auth.register({
    email: 'chef@example.com', password: 'correct horse battery', nickname: '大厨',
  });
  const family = await h.family.createFamily({ userId: chef.user.id, name: '我家' });
  const family2 = await h.family.createFamily({ userId: chef.user.id, name: '第二家' });
  return { h, chef, family, family2 };
}

describe('RealtimeGateway — WS 鉴权与房间', () => {
  it('joins all active family rooms and replies AUTH_OK', async () => {
    const { h, chef, family, family2 } = await seed();
    const realtime = new RealtimeService();
    const gateway = new RealtimeGateway(h.repos, h.tokens, realtime);
    const socket = fakeSocket();

    const ok = await gateway.handleAuth(
      socket as never,
      { type: 'AUTH', token: chef.tokens.accessToken },
    );
    expect(ok).toBe(true);
    expect(socket.rooms.sort()).toEqual(
      [
        `family:${family.id}`,
        `family:${family2.id}`,
        `user:${chef.user.id}`,
      ].sort(),
    );
    expect(socket.emitted[0]?.event).toBe(WS_EVENTS.AUTH_OK);
  });

  it('rejects an invalid token with AUTH_ERROR and disconnects', async () => {
    const { h } = await seed();
    const gateway = new RealtimeGateway(h.repos, h.tokens, new RealtimeService());
    const socket = fakeSocket();
    const ok = await gateway.handleAuth(socket as never, { type: 'AUTH', token: 'bad' });
    expect(ok).toBe(false);
    expect(socket.emitted[0]?.event).toBe(WS_EVENTS.AUTH_ERROR);
    expect(socket.disconnected).toBe(true);
  });

  it('rejects a malformed AUTH message', async () => {
    const { h } = await seed();
    const gateway = new RealtimeGateway(h.repos, h.tokens, new RealtimeService());
    const socket = fakeSocket();
    const ok = await gateway.handleAuth(socket as never, { type: 'HELLO' });
    expect(ok).toBe(false);
    expect(socket.disconnected).toBe(true);
  });

  it('disconnects a socket that never authenticates within the timeout', () => {
    vi.useFakeTimers();
    try {
      const h = createHarness();
      const gateway = new RealtimeGateway(h.repos, h.tokens, new RealtimeService());
      const socket = fakeSocket();
      gateway.handleConnection(socket as never, 5000);
      vi.advanceTimersByTime(5001);
      expect(socket.disconnected).toBe(true);
      expect(socket.emitted.some((e) => e.event === WS_EVENTS.AUTH_ERROR)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('clears the auth timer on successful auth', async () => {
    vi.useFakeTimers();
    try {
      const { h, chef } = await seed();
      const gateway = new RealtimeGateway(h.repos, h.tokens, new RealtimeService());
      const socket = fakeSocket();
      gateway.handleConnection(socket as never, 5000);
      await gateway.handleAuth(socket as never, { type: 'AUTH', token: chef.tokens.accessToken });
      vi.advanceTimersByTime(10_000);
      expect(socket.disconnected).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('RealtimeService — 房间广播', () => {
  it('emits events to the family room when attached', () => {
    const svc = new RealtimeService();
    const emitted: { room: string; event: string; payload: unknown }[] = [];
    svc.attachServer({
      to(room: string) {
        return {
          emit(event: string, payload: unknown) {
            emitted.push({ room, event, payload });
          },
        };
      },
    });
    svc.orderSubmitted('fam-1', { orderId: 'o1', count: 2 });
    expect(emitted[0]).toMatchObject({
      room: 'family:fam-1',
      event: WS_EVENTS.ORDER_SUBMITTED,
      payload: { familyId: 'fam-1', orderId: 'o1', count: 2 },
    });
  });

  it('drops events gracefully when no server is attached', () => {
    const svc = new RealtimeService();
    expect(() => svc.orderApproved('fam-1', { orderId: 'o1' })).not.toThrow();
  });

  it('exposes every documented event name', () => {
    const svc = new RealtimeService();
    const emitted: string[] = [];
    svc.attachServer({
      to() {
        return { emit(event: string) { emitted.push(event); } };
      },
    });
    svc.orderSubmitted('f', {});
    svc.orderItemDecided('f', {});
    svc.orderLocked('f', {});
    svc.orderUnlocked('f', {});
    svc.orderApproved('f', {});
    svc.orderCompleted('f', {});
    svc.shoppingItemBought('f', {});
    svc.dishCreated('f', {});
    svc.dishUpdated('f', {});
    svc.familyMemberChanged('f', {});
    expect(emitted).toEqual([
      WS_EVENTS.ORDER_SUBMITTED,
      WS_EVENTS.ORDER_ITEM_DECIDED,
      WS_EVENTS.ORDER_LOCKED,
      WS_EVENTS.ORDER_UNLOCKED,
      WS_EVENTS.ORDER_APPROVED,
      WS_EVENTS.ORDER_COMPLETED,
      WS_EVENTS.SHOPPING_ITEM_BOUGHT,
      WS_EVENTS.DISH_CREATED,
      WS_EVENTS.DISH_UPDATED,
      WS_EVENTS.FAMILY_MEMBER_CHANGED,
    ]);
  });
});

describe('WS 集成 — 业务动作触发房间广播', () => {
  it('broadcasts order.submitted when a diner submits an order', async () => {
    const { h, chef, family } = await seed();
    const diner = await h.auth.register({
      email: 'd2@example.com', password: 'correct horse battery', nickname: '食客',
    });
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id, userId: diner.user.id, role: 'DINER',
    });
    await h.attendance.setAttendance({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { mealDate: '2026-11-24', mealType: 'DINNER', status: 'DINING' },
    });
    const dish = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨',
      body: {
        name: '红烧排骨', category: 'MEAT', status: 'CAN_COOK',
        externalLinks: [], ingredients: [],
      },
    });

    const realtime = new RealtimeService();
    const emitted: { room: string; event: string }[] = [];
    realtime.attachServer({
      to(room: string) {
        return { emit(event: string) { emitted.push({ room, event }); } };
      },
    });
    // 用同一 realtime 实例重建服务，确保广播可被观测。
    const { OrdersService } = await import('../orders/orders.service');
    const { PushDispatcherService } = await import('./push-dispatcher.service');
    const orders = new OrdersService(
      h.repos, h.clock, h.merge, realtime,
      new PushDispatcherService({ dispatch() {} }),
    );

    await orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { mealDate: '2026-11-24', mealType: 'DINNER', items: [{ dishId: dish.id, quantity: 1 }] },
    });
    expect(emitted).toContainEqual({
      room: `family:${family.id}`,
      event: WS_EVENTS.ORDER_SUBMITTED,
    });
  });
});

describe('RealtimeService — v1.1 新事件', () => {
  it('exposes chefHandoverChanged and orderCancelled to the family room', () => {
    const svc = new RealtimeService();
    const emitted: { room: string; event: string; payload: Record<string, unknown> }[] = [];
    svc.attachServer({
      to(room: string) {
        return {
          emit(event: string, payload: unknown) {
            emitted.push({ room, event, payload: payload as Record<string, unknown> });
          },
        };
      },
    });

    svc.chefHandoverChanged('fam-9', {
      requestId: 'h1',
      status: 'ACCEPTED',
      currentChefUserId: 'u2',
    });
    svc.orderCancelled('fam-9', { orderId: 'o1', byName: '王建国', reason: '出门吃' });

    expect(emitted).toHaveLength(2);
    expect(emitted[0]).toMatchObject({
      room: 'family:fam-9',
      event: WS_EVENTS.CHEF_HANDOVER_CHANGED,
      payload: { familyId: 'fam-9', requestId: 'h1', status: 'ACCEPTED' },
    });
    expect(emitted[1]).toMatchObject({
      room: 'family:fam-9',
      event: WS_EVENTS.ORDER_CANCELLED,
      payload: { familyId: 'fam-9', orderId: 'o1', reason: '出门吃' },
    });
  });

  it('broadcasts chef.handover.changed when a handover is accepted', async () => {
    const { h, chef, family } = await seed();
    const diner = await h.auth.register({
      email: 'h-diner@example.com', password: 'correct horse battery', nickname: '食客',
    });
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id, userId: diner.user.id, role: 'DINER',
    });

    const realtime = new RealtimeService();
    const emitted: { room: string; event: string; payload: unknown }[] = [];
    realtime.attachServer({
      to(room: string) {
        return { emit(event: string, payload: unknown) { emitted.push({ room, event, payload }); } };
      },
    });
    const { ChefHandoverService } = await import('../family/chef-handover.service');
    const { PushDispatcherService } = await import('./push-dispatcher.service');
    const handovers = new ChefHandoverService(
      h.repos, h.clock, realtime, new PushDispatcherService({ dispatch() {} }),
    );

    const req = await handovers.create({
      familyId: family.id, actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    await handovers.accept({
      familyId: family.id, requestId: req.id, actorId: diner.user.id,
    });

    expect(emitted).toContainEqual(
      expect.objectContaining({
        room: `family:${family.id}`,
        event: WS_EVENTS.CHEF_HANDOVER_CHANGED,
        payload: expect.objectContaining({ status: 'ACCEPTED', currentChefUserId: diner.user.id }),
      }),
    );
  });
});

describe('RealtimeService — v1.2 order.wish.replied', () => {
  it('emits order.wish.replied to the family room with the reply payload', () => {
    const svc = new RealtimeService();
    const emitted: { room: string; event: string; payload: Record<string, unknown> }[] = [];
    svc.attachServer({
      to(room: string) {
        return {
          emit(event: string, payload: unknown) {
            emitted.push({ room, event, payload: payload as Record<string, unknown> });
          },
        };
      },
    });

    svc.orderWishReplied('fam-3', {
      orderId: 'o1',
      wishId: 'w1',
      dishName: '可乐鸡翅',
      status: 'ACCEPTED',
      byChefName: '大厨',
      replyNote: '明天做',
    });

    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      room: 'family:fam-3',
      event: WS_EVENTS.ORDER_WISH_REPLIED,
      payload: {
        familyId: 'fam-3',
        orderId: 'o1',
        wishId: 'w1',
        dishName: '可乐鸡翅',
        status: 'ACCEPTED',
        byChefName: '大厨',
        replyNote: '明天做',
      },
    });
  });

  it('broadcasts order.wish.replied when the chef replies through O16', async () => {
    const { h, chef, family } = await seed();
    const diner = await h.auth.register({
      email: 'wish-diner@example.com', password: 'correct horse battery', nickname: '食客',
    });
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id, userId: diner.user.id, role: 'DINER',
    });
    await h.attendance.setAttendance({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: { mealDate: '2026-11-24', mealType: 'DINNER', status: 'DINING' },
    });
    const dish = await h.dishes.create({
      familyId: family.id, userId: chef.user.id, userName: '大厨',
      body: {
        name: '红烧排骨', category: 'MEAT', status: 'CAN_COOK',
        externalLinks: [], ingredients: [],
      },
    });

    const realtime = new RealtimeService();
    const emitted: { room: string; event: string; payload: unknown }[] = [];
    realtime.attachServer({
      to(room: string) {
        return { emit(event: string, payload: unknown) { emitted.push({ room, event, payload }); } };
      },
    });
    const { OrdersService } = await import('../orders/orders.service');
    const { PushDispatcherService } = await import('./push-dispatcher.service');
    const orders = new OrdersService(
      h.repos, h.clock, h.merge, realtime,
      new PushDispatcherService({ dispatch() {} }),
    );

    const created = await orders.createOrAppend({
      familyId: family.id, userId: diner.user.id, userName: '食客',
      body: {
        mealDate: '2026-11-24', mealType: 'DINNER',
        items: [{ dishId: dish.id, quantity: 1 }],
        wishes: [{ dishName: '可乐鸡翅' }],
      },
    });
    const wishId = created.wishRequests![0]!.id;

    await orders.replyWish({
      familyId: family.id, chefId: chef.user.id, chefName: '大厨',
      orderId: created.orderId, wishId,
      body: { status: 'ACCEPTED', replyNote: '安排' },
    });

    expect(emitted).toContainEqual(
      expect.objectContaining({
        room: `family:${family.id}`,
        event: WS_EVENTS.ORDER_WISH_REPLIED,
        payload: expect.objectContaining({
          orderId: created.orderId,
          wishId,
          status: 'ACCEPTED',
          byChefName: '大厨',
        }),
      }),
    );
  });
});

describe('RealtimeService — v1.3 order.review.added / shopping.item.bought', () => {
  it('emits order.review.added to the family room', () => {
    const svc = new RealtimeService();
    const emitted: { room: string; event: string; payload: Record<string, unknown> }[] = [];
    svc.attachServer({
      to(room: string) {
        return {
          emit(event: string, payload: unknown) {
            emitted.push({ room, event, payload: payload as Record<string, unknown> });
          },
        };
      },
    });

    svc.orderReviewAdded('fam-7', {
      orderId: 'o1',
      dishId: 'd1',
      dishName: '红烧排骨',
      authorName: '食客',
      reaction: 'LIKE',
    });

    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      room: 'family:fam-7',
      event: WS_EVENTS.ORDER_REVIEW_ADDED,
      payload: {
        familyId: 'fam-7',
        orderId: 'o1',
        dishId: 'd1',
        dishName: '红烧排骨',
        authorName: '食客',
        reaction: 'LIKE',
      },
    });
  });

  it('carries the optional isPantryStaple flag on shopping.item.bought', () => {
    const svc = new RealtimeService();
    const emitted: { event: string; payload: Record<string, unknown> }[] = [];
    svc.attachServer({
      to() {
        return {
          emit(event: string, payload: unknown) {
            emitted.push({ event, payload: payload as Record<string, unknown> });
          },
        };
      },
    });
    svc.shoppingItemBought('fam-7', {
      orderId: 'o1',
      itemId: 'i1',
      isBought: true,
      isPantryStaple: true,
    });
    expect(emitted[0]).toMatchObject({
      event: WS_EVENTS.SHOPPING_ITEM_BOUGHT,
      payload: { isBought: true, isPantryStaple: true },
    });
  });
});
