/**
 * Mock Transport —— api-client 的默认数据源。
 *
 * 为什么需要它：Wave 3/4 的页面会按 `dishApi.list()` / `orderApi.shoppingList()` 这类
 * 端点函数写代码。只要这里按 @eatzy/shared 的 API_ROUTES 把 Mock 数据回出去，
 * 页面代码在「无后端」和「有后端」两种状态下完全一样，切真接口只改一个环境变量。
 *
 * v1.1 关键改动（单厨师制 + 双向交接）：
 *  `createMockTransport()` 每次调用都会重建，所以「谁在掌勺」「有没有待处理交接」这类
 *  会变化的状态必须提到**模块作用域**（`world`），否则 store 重建 transport 后交接就凭空消失，
 *  单机体验会表现为「申请点了、切个成员就没了」。
 */
import {
  API_ROUTES,
  type ApiErrorResponse,
  type AuthSessionResponse,
  type ChefHandoverRequest,
  type Family,
  type FamilyMember,
  type MealOrder,
  type OrderWish,
  type ShoppingListResponse,
  type UserProfile,
} from '@eatzy/shared';

import type { MockRequest, MockTransport } from './api-client';
import {
  DISH_OWNERS,
  MOCK_FAMILY_ID,
  MOCK_INVITE,
  createMockDishes,
  createMockDishDetails,
  createMockFamily,
  createMockMembers,
  createMockOrders,
  createMockSession,
  createMockShoppingList,
  createMockTokens,
  createMockUser,
} from './mock-data';

/** 路由里带 :fid / :orderId 这类动态段，用后缀匹配而不是全等 */
function matches(route: string, template: string): boolean {
  const escaped = template
    .split('/')
    .map((segment) => (segment.startsWith(':') ? '[^/]+' : segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('/');
  return new RegExp(`^${escaped}$`).test(route);
}

function ok<T>(payload: T): T {
  return payload;
}

function fail(code: ApiErrorResponse['code'], message: string): never {
  // 让 api-client 的 Zod 校验失败 → 抛出带错误码的 ApiError，保持与真接口一致的失败路径
  const error: ApiErrorResponse = { code, message };
  throw Object.assign(new Error(message), { code: error.code, payload: error });
}

/** 从 `/v1/families/<fid>/...` 里取家庭 id（第 4 段） */
function familyIdOf(route: string): string {
  return route.split('/')[3] ?? MOCK_FAMILY_ID;
}

/** 从 `/v1/families/<fid>/chef-handovers/<hid>/...` 里取交接 id（第 6 段） */
function handoverIdOf(route: string): string {
  return route.split('/')[5] ?? '';
}

/** 未完结订单：交接的硬阻断条件（对齐 shared 的 E2010） */
function blockingOrders(orders: MealOrder[]): MealOrder[] {
  return orders.filter(
    (order) => order.status === 'OPEN' || order.status === 'LOCKED' || order.status === 'APPROVED',
  );
}

function nicknameOf(members: FamilyMember[], userId: string): string {
  return members.find((member) => member.userId === userId)?.nickname ?? '家人';
}

// ------------------------------------------------------------ 模块级「演示世界」

interface MockWorld {
  members: FamilyMember[];
  dishes: ReturnType<typeof createMockDishes>;
  details: ReturnType<typeof createMockDishDetails>;
  orders: MealOrder[];
  shoppingList: ShoppingListResponse;
  handovers: ChefHandoverRequest[];
}

let world: MockWorld | null = null;

function getWorld(): MockWorld {
  if (!world) {
    world = {
      members: createMockMembers(),
      dishes: createMockDishes(),
      details: createMockDishDetails(),
      orders: createMockOrders(),
      shoppingList: createMockShoppingList(),
      handovers: [],
    };
  }
  return world;
}

/** 单测 / 演示重置用：清掉模块级状态，下次 getWorld() 重新播种 */
export function resetMockWorld(): void {
  world = null;
}

function activeChefId(w: MockWorld): string | null {
  return w.members.find((member) => member.role === 'CHEF' && member.status === 'active')?.userId ?? null;
}

function pendingHandover(w: MockWorld): ChefHandoverRequest | null {
  return w.handovers.find((item) => item.status === 'PENDING') ?? null;
}

function stamp(): string {
  return new Date().toISOString();
}

/** YYYY-MM-DD：Mock 的 O2 落库需要一个合法的日历日期 */
function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = (now.getMonth() + 1).toString().padStart(2, '0');
  const d = now.getDate().toString().padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function makeHandoverId(): string {
  return `aaaaaaaa-aaaa-4aaa-8aaa-${Date.now().toString(16).padStart(12, '0').slice(-12)}`;
}

/** 交接成功后：原子互换角色（先降后升，对齐后端 §3.1.3 的顺序铁律） */
function swapChefRole(w: MockWorld, oldChefId: string, newChefId: string): void {
  w.members = w.members
    .map((member) => (member.userId === oldChefId ? { ...member, role: 'DINER' as const } : member))
    .map((member) => (member.userId === newChefId ? { ...member, role: 'CHEF' as const } : member));
}

export interface MockTransportOptions {
  session?: AuthSessionResponse | null;
}

/**
 * 生成一个 Mock Transport。
 * `session` 传入当前登录会话（store 持有），这样 /auth/me 之类的接口能返回真实用户。
 */
export function createMockTransport(options: MockTransportOptions = {}): MockTransport {
  return async (request: MockRequest): Promise<unknown> => {
    const { method, route, body } = request;
    const payload = (body ?? {}) as Record<string, unknown>;
    const session = options.session ?? null;
    const user: UserProfile = session?.user ?? createMockUser();
    const w = getWorld();
    const members = w.members;
    const dishes = w.dishes;
    const orders = w.orders;
    const shoppingList = w.shoppingList;

    const families: Family[] = session?.families?.length
      ? session.families.map((summary) => ({
          id: summary.familyId,
          name: summary.name,
          createdBy: user.id,
          role: summary.role,
          memberCount: summary.memberCount,
          createdAt: summary.joinedAt,
          currentChefUserId: activeChefId(w),
          currentChefNickname: activeChefId(w) ? nicknameOf(members, activeChefId(w) ?? '') : null,
        }))
      : [createMockFamily()];

    // ------------------------------------------------------------ 认证
    if (matches(route, API_ROUTES.auth.login) || matches(route, API_ROUTES.auth.register)) {
      if (method !== 'POST') {
        fail('E1001', '方法不匹配');
      }
      return ok<AuthSessionResponse>(session ?? createMockSession());
    }
    if (matches(route, API_ROUTES.auth.loginApple)) {
      return ok<AuthSessionResponse>(session ?? createMockSession());
    }
    if (matches(route, API_ROUTES.auth.refresh)) {
      return ok(createMockTokens());
    }
    if (matches(route, API_ROUTES.auth.me)) {
      return ok({ user, families: session?.families ?? createMockSession().families });
    }
    if (matches(route, API_ROUTES.auth.logout)) {
      return ok({ loggedOut: true });
    }
    if (matches(route, API_ROUTES.auth.passwordReset)) {
      return ok({ sent: true, email: payload.email ?? null });
    }

    // ------------------------------------------------------------ 家庭
    if (matches(route, API_ROUTES.families.list)) {
      return ok({ families });
    }
    if (matches(route, API_ROUTES.families.create)) {
      const name = typeof payload.name === 'string' ? payload.name.trim() : '';
      if (name.length === 0) {
        fail('E1001', '请输入家庭名称');
      }
      return ok<Family>({
        id: MOCK_FAMILY_ID,
        name,
        createdBy: user.id,
        role: 'CHEF',
        memberCount: 1,
        currentChefUserId: user.id,
        currentChefNickname: user.nickname,
        createdAt: stamp(),
      });
    }
    if (matches(route, API_ROUTES.families.join)) {
      const code = typeof payload.code === 'string' ? payload.code.trim().toUpperCase() : '';
      if (code !== MOCK_INVITE.code) {
        fail('E2003', '邀请码无效、已过期或已达上限');
      }
      return ok({ family: createMockFamily(), role: 'DINER' as const });
    }
    if (matches(route, API_ROUTES.families.inviteCodes(':fid'))) {
      return ok({
        id: '00000000-0000-4000-8000-0000000000aa',
        familyId: MOCK_FAMILY_ID,
        code: MOCK_INVITE.code,
        expiresAt: MOCK_INVITE.expiresAt,
        maxUses: MOCK_INVITE.maxUses,
        usedCount: MOCK_INVITE.usedCount,
        createdAt: stamp(),
      });
    }
    if (matches(route, API_ROUTES.families.members(':fid'))) {
      return ok({ members });
    }
    if (matches(route, API_ROUTES.families.member(':fid', ':userId'))) {
      // F6 在 v1.1 已废弃：角色只能经交接互换，这里固定抛 E2013 而不是偷偷放行
      fail('E2013', '大厨身份只能通过「厨师交接」更换');
    }
    if (matches(route, API_ROUTES.families.leave(':fid'))) {
      return ok({ left: true as const, familyDormant: false, transferredOwnerTo: null });
    }

    // ------------------------------------------------------------ 厨师交接 F9-F13
    // 注意：list 与 create 是同一个 URL（只是方法不同），必须先判方法再判路径，
    // 否则 POST 创建会被 GET 列表分支截住（原生代码里也靠这个顺序）。
    if (method === 'GET' && matches(route, API_ROUTES.handovers.list(':fid'))) {
      const pending = pendingHandover(w);
      return ok({
        pending,
        history: w.handovers.filter((item) => item.status !== 'PENDING'),
      });
    }
    if (method === 'POST' && matches(route, API_ROUTES.handovers.create(':fid'))) {
      const targetUserId = typeof payload.targetUserId === 'string' ? payload.targetUserId : '';
      const direction = payload.direction === 'CHEF_INVITE' ? 'CHEF_INVITE' : 'DINER_APPLY';
      const message = typeof payload.message === 'string' && payload.message.trim().length > 0
        ? payload.message.trim()
        : null;

      if (targetUserId === user.id) {
        fail('E2012', '不能和自己做厨师交接');
      }
      if (pendingHandover(w)) {
        fail('E2007', '已经有待处理的厨师交接，先处理完再发起');
      }
      const chefId = activeChefId(w);
      const oldChefId = direction === 'CHEF_INVITE' ? user.id : chefId;
      const newChefId = direction === 'CHEF_INVITE' ? targetUserId : user.id;
      if (!oldChefId || !newChefId || oldChefId === newChefId) {
        fail('E2009', '你没有权限处理这条交接申请');
      }
      if (oldChefId !== chefId) {
        fail('E2009', '你没有权限处理这条交接申请');
      }
      const target = members.find((member) => member.userId === targetUserId);
      if (!target || target.status !== 'active') {
        fail('E2014', '对方已不是这个家的成员，交接失效了');
      }
      if (blockingOrders(orders).length > 0) {
        fail('E2010', '家里还有没做完的订单，先完成或取消再交接');
      }

      const created: ChefHandoverRequest = {
        id: makeHandoverId(),
        familyId: familyIdOf(route),
        direction,
        status: 'PENDING',
        initiatorId: user.id,
        initiatorNickname: user.nickname,
        targetId: targetUserId,
        targetNickname: target.nickname,
        message,
        respondedBy: null,
        respondedAt: null,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        createdAt: stamp(),
      };
      w.handovers = [created, ...w.handovers];
      return ok(created);
    }
    if (method === 'POST' && matches(route, API_ROUTES.handovers.accept(':fid', ':hid'))) {
      const request = w.handovers.find((item) => item.id === handoverIdOf(route));
      if (!request || request.status !== 'PENDING') {
        fail('E2008', '交接申请不存在或已被处理');
      }
      if (request.targetId !== user.id) {
        fail('E2009', '你没有权限处理这条交接申请');
      }
      const chefId = activeChefId(w);
      if (!chefId) {
        fail('E2011', '厨师状态刚刚变了，刷新看看最新情况');
      }
      if (blockingOrders(orders).length > 0) {
        fail('E2010', '家里还有没做完的订单，先完成或取消再交接');
      }
      const oldChefId = request.direction === 'CHEF_INVITE' ? request.initiatorId : request.targetId;
      const newChefId = request.direction === 'CHEF_INVITE' ? request.targetId : request.initiatorId;
      if (oldChefId !== chefId) {
        fail('E2011', '厨师状态刚刚变了，刷新看看最新情况');
      }

      swapChefRole(w, oldChefId, newChefId);
      const accepted: ChefHandoverRequest = {
        ...request,
        status: 'ACCEPTED',
        respondedBy: user.id,
        respondedAt: stamp(),
      };
      w.handovers = w.handovers.map((item) => (item.id === accepted.id ? accepted : item));
      // 新厨师名下没有的菜不可能还留在订单里，这里把「已取消的购物车」交给客户端处理；
      // 服务端只保证角色互换的原子性（对齐 §3.1.5 决策 D-6）。
      return ok({
        request: accepted,
        members: w.members,
        currentChefUserId: newChefId,
      });
    }
    if (method === 'POST' && matches(route, API_ROUTES.handovers.reject(':fid', ':hid'))) {
      const request = w.handovers.find((item) => item.id === handoverIdOf(route));
      if (!request || request.status !== 'PENDING') {
        fail('E2008', '交接申请不存在或已被处理');
      }
      if (request.targetId !== user.id) {
        fail('E2009', '你没有权限处理这条交接申请');
      }
      const rejected: ChefHandoverRequest = {
        ...request,
        status: 'REJECTED',
        respondedBy: user.id,
        respondedAt: stamp(),
      };
      w.handovers = w.handovers.map((item) => (item.id === rejected.id ? rejected : item));
      return ok(rejected);
    }
    if (method === 'POST' && matches(route, API_ROUTES.handovers.cancel(':fid', ':hid'))) {
      const request = w.handovers.find((item) => item.id === handoverIdOf(route));
      if (!request || request.status !== 'PENDING') {
        fail('E2008', '交接申请不存在或已被处理');
      }
      if (request.initiatorId !== user.id) {
        fail('E2009', '你没有权限处理这条交接申请');
      }
      const cancelled: ChefHandoverRequest = {
        ...request,
        status: 'CANCELLED',
        respondedBy: user.id,
        respondedAt: stamp(),
      };
      w.handovers = w.handovers.map((item) => (item.id === cancelled.id ? cancelled : item));
      return ok(cancelled);
    }

    // ------------------------------------------------------------ 菜品
    if (method === 'GET' && matches(route, API_ROUTES.dishes.list(':fid'))) {
      const category = typeof request.query.category === 'string' ? request.query.category : null;
      const status = typeof request.query.status === 'string' ? request.query.status : null;
      const keyword = typeof request.query.q === 'string' ? request.query.q.trim() : '';
      const scope = typeof request.query.scope === 'string' ? request.query.scope : 'CHEF_MENU';
      const chefId = activeChefId(w);
      const ownerFilter = scope === 'MINE' ? user.id : scope === 'CHEF_MENU' ? chefId : null;
      const filtered = dishes.filter((dish) => {
        if (scope === 'CHEF_MENU' && !ownerFilter) {
          // 家庭休眠（无活跃厨师）时 CHEF_MENU 返回空数组，不退化成全量
          return false;
        }
        if (ownerFilter && dish.createdBy !== ownerFilter) {
          return false;
        }
        if (category && dish.category !== category) {
          return false;
        }
        if (status && dish.status !== status) {
          return false;
        }
        if (keyword.length > 0 && !dish.name.includes(keyword)) {
          return false;
        }
        return true;
      });
      return ok({ items: filtered, page: 1, pageSize: 100, total: filtered.length });
    }
    if (matches(route, API_ROUTES.dishes.detail(':fid', ':dishId'))) {
      const dishId = route.split('/').pop();
      const detail = w.details.find((item) => item.id === dishId);
      if (!detail) {
        fail('E3001', '菜品不存在或已被删除');
      }
      return ok(detail);
    }
    if (method === 'POST' && matches(route, API_ROUTES.dishes.create(':fid'))) {
      // Mock 下「新建」直接回一份最新菜品详情，页面不需要等待真实落库
      return ok({ ...w.details[0], name: typeof payload.name === 'string' ? payload.name : '新菜品' });
    }
    if (matches(route, API_ROUTES.dishes.reviews(':fid', ':dishId'))) {
      const dishId = route.split('/').slice(-2)[0];
      const detail = w.details.find((item) => item.id === dishId);
      return ok({ reviews: detail?.recentReviews ?? [] });
    }

    // ------------------------------------------------------------ 点单
    // 同菜品：list 与 create 同 URL，必须靠方法区分。
    if (method === 'GET' && matches(route, API_ROUTES.orders.list(':fid'))) {
      return ok({ orders });
    }
    if (matches(route, API_ROUTES.orders.detail(':fid', ':orderId'))) {
      const orderId = route.split('/').pop();
      const order = orders.find((item) => item.id === orderId);
      if (!order) {
        fail('E4004', '订单状态已被他人变更，请刷新查看最新状态');
      }
      return ok<MealOrder>(order);
    }
    if (method === 'POST' && matches(route, API_ROUTES.orders.create(':fid'))) {
      // O2 的核心校验：所有菜品必须属于当前厨师，否则 E3004（大厨加菜复用同一接口）
      const chefId = activeChefId(w);
      const items = Array.isArray(payload.items) ? payload.items : [];
      for (const raw of items) {
        const dishId = (raw as { dishId?: string }).dishId;
        const dish = dishes.find((item) => item.id === dishId);
        if (!dish) {
          fail('E3001', '菜品不存在或已被删除');
        }
        if (!chefId || dish.createdBy !== chefId) {
          fail('E3004', '这道菜不在当前大厨的菜单里，刷新后重选');
        }
      }

      // v1.2 用餐元数据 + 临时心愿菜：与后端 O2 同形（items 可为空，只要有心愿菜）
      const wishInputs = Array.isArray(payload.wishes)
        ? (payload.wishes as { dishName?: unknown; remark?: unknown }[])
            .filter((row) => typeof row.dishName === 'string' && row.dishName.trim().length > 0)
            .map((row) => ({
              dishName: String(row.dishName).trim().slice(0, 40),
              remark:
                typeof row.remark === 'string' && row.remark.trim().length > 0
                  ? row.remark.trim().slice(0, 120)
                  : null,
            }))
        : [];
      if (items.length === 0 && wishInputs.length === 0) {
        fail('E1001', '请至少选择一道菜或填写一条心愿菜');
      }
      const dinersCount =
        typeof payload.dinersCount === 'number' && payload.dinersCount >= 1
          ? Math.min(20, Math.round(payload.dinersCount))
          : null;
      const expectedServeTime =
        typeof payload.expectedServeTime === 'string' &&
        /^([01]\d|2[0-3]):[0-5]\d$/.test(payload.expectedServeTime)
          ? payload.expectedServeTime
          : null;
      const tasteTags = Array.isArray(payload.tasteTags)
        ? (payload.tasteTags as unknown[])
            .filter((tag): tag is string => typeof tag === 'string' && tag.trim().length > 0)
            .map((tag) => tag.trim().slice(0, 16))
            .slice(0, 8)
        : [];

      // 真实地写入 w.orders：否则「有未完结订单就阻断交接」会在 Mock 里失效，
      // 单机演示会出现「刚点了菜却还能交接」的诡异行为。
      const mealDate = typeof payload.mealDate === 'string' ? payload.mealDate : todayIso();
      const mealType = payload.mealType === 'BREAKFAST' || payload.mealType === 'LUNCH' || payload.mealType === 'DINNER'
        ? payload.mealType
        : 'DINNER';
      const existing = w.orders.find(
        (order) => order.mealDate === mealDate && order.mealType === mealType && order.status !== 'CANCELLED' && order.status !== 'COMPLETED',
      );
      if (existing && existing.status !== 'OPEN') {
        fail('E4003', '这餐已经锁单或开火了，先解锁再追加');
      }

      const stamp = new Date().toISOString();
      const newItems = items.map((raw, index) => {
        const input = raw as { dishId: string; quantity?: number; remark?: string | null };
        const dish = dishes.find((item) => item.id === input.dishId)!;
        return {
          id: `bbbbbbbb-bbbb-4bbb-8bbb-${String(Date.now() + index).padStart(12, '0').slice(-12)}`,
          orderId: existing?.id ?? `cccccccc-cccc-4ccc-8ccc-${String(Date.now()).padStart(12, '0').slice(-12)}`,
          familyId: familyIdOf(route),
          requesterId: user.id,
          requesterName: user.nickname,
          dishId: dish.id,
          dishName: dish.name,
          quantity: input.quantity ?? 1,
          remark: typeof input.remark === 'string' ? input.remark : null,
          status: 'PENDING' as const,
          rejectReason: null,
          adjustment: null,
          decidedBy: null,
          decidedAt: null,
          createdAt: stamp,
          updatedAt: stamp,
        };
      });

      // 心愿菜也要有 id / 许愿人：与后端 O2 的 OrderWish 同形
      const buildWishes = (orderId: string, offset: number): OrderWish[] =>
        wishInputs.map((wish, index) => ({
          id: `dddddddd-dddd-4ddd-8ddd-${String(Date.now() + offset + index)
            .padStart(12, '0')
            .slice(-12)}`,
          requesterId: user.id,
          requesterName: user.nickname,
          dishName: wish.dishName,
          remark: wish.remark,
          status: 'PENDING' as const,
          replyNote: null,
          repliedBy: null,
          repliedAt: null,
          createdAt: stamp,
        }));

      if (existing) {
        const newWishes = buildWishes(existing.id, newItems.length);
        const updated: MealOrder = {
          ...existing,
          items: [...existing.items, ...newItems],
          // 用餐元数据是「整单一份」的：本次没传就保留原值，传了就覆盖
          dinersCount: dinersCount ?? existing.dinersCount ?? null,
          expectedServeTime: expectedServeTime ?? existing.expectedServeTime ?? null,
          // 口味标签取并集（去重）：不同家人补充的忌口不能互相覆盖
          tasteTags: Array.from(new Set([...(existing.tasteTags ?? []), ...tasteTags])),
          wishRequests: [...(existing.wishRequests ?? []), ...newWishes],
          version: existing.version + 1,
          updatedAt: stamp,
        };
        w.orders = w.orders.map((order) => (order.id === updated.id ? updated : order));
        return ok({
          orderId: updated.id,
          status: updated.status,
          appendedToExisting: true,
          items: updated.items,
          wishRequests: newWishes,
        });
      }

      const orderId = newItems[0]?.orderId ?? `cccccccc-cccc-4ccc-8ccc-${String(Date.now()).padStart(12, '0').slice(-12)}`;
      const created: MealOrder = {
        id: orderId,
        familyId: familyIdOf(route),
        mealDate,
        mealType,
        status: 'OPEN',
        note: typeof payload.note === 'string' ? payload.note : null,
        dinersCount,
        expectedServeTime,
        tasteTags,
        wishRequests: buildWishes(orderId, 0),
        chefUserId: chefId,
        chefNickname: chefId ? nicknameOf(members, chefId) : null,
        lockedBy: null,
        lockedByName: null,
        lockedAt: null,
        approvedAt: null,
        completedAt: null,
        cancelledBy: null,
        cancelledAt: null,
        cancelReason: null,
        version: 1,
        items: newItems,
        createdAt: stamp,
        updatedAt: stamp,
      };
      w.orders = [created, ...w.orders];
      return ok({
        orderId: created.id,
        status: created.status,
        appendedToExisting: false,
        items: created.items,
        wishRequests: created.wishRequests,
      });
    }
    // O16 大厨回复心愿菜：只在厨师视角下生效，与后端 ChefGuard 行为一致
    if (method === 'POST' && matches(route, API_ROUTES.orders.wishReply(':fid', ':orderId', ':wishId'))) {
      const segments = route.split('/');
      const wishId = segments[segments.length - 2] ?? '';
      const orderId = segments[segments.length - 4] ?? '';
      const order = w.orders.find((item) => item.id === orderId);
      if (!order) {
        fail('E4004', '订单状态已被他人变更，请刷新查看最新状态');
      }
      const chefId = activeChefId(w);
      if (!chefId || chefId !== user.id) {
        fail('E2009', '只有当前大厨能回复心愿菜');
      }
      if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
        fail('E4004', '这单已经结束了，不用再回复');
      }
      const target = (order.wishRequests ?? []).find((wish) => wish.id === wishId);
      if (!target) {
        fail('E4004', '这条心愿菜不见了，刷新看看');
      }
      const status = payload.status === 'ACCEPTED' ? 'ACCEPTED' : 'DECLINED';
      const replyNote =
        typeof payload.replyNote === 'string' && payload.replyNote.trim().length > 0
          ? payload.replyNote.trim().slice(0, 120)
          : null;
      const updated: MealOrder = {
        ...order,
        wishRequests: (order.wishRequests ?? []).map((wish) =>
          wish.id === wishId
            ? {
                ...wish,
                status,
                replyNote,
                repliedBy: user.id,
                repliedAt: stamp(),
              }
            : wish,
        ),
        version: order.version + 1,
        updatedAt: stamp(),
      };
      w.orders = w.orders.map((item) => (item.id === updated.id ? updated : item));
      return ok<MealOrder>(updated);
    }
    if (matches(route, API_ROUTES.orders.cancel(':fid', ':orderId'))) {
      const orderId = route.split('/').slice(-2)[0];
      const order = orders.find((item) => item.id === orderId);
      if (!order) {
        fail('E4004', '订单状态已被他人变更，请刷新查看最新状态');
      }
      if (order.status !== 'OPEN' && order.status !== 'LOCKED' && order.status !== 'APPROVED') {
        fail('E4007', '当前状态的订单不能取消');
      }
      const reason = typeof payload.reason === 'string' && payload.reason.trim().length > 0
        ? payload.reason.trim()
        : null;
      const cancelled: MealOrder = {
        ...order,
        status: 'CANCELLED',
        cancelledBy: user.id,
        cancelledAt: stamp(),
        cancelReason: reason,
        version: order.version + 1,
        updatedAt: stamp(),
      };
      w.orders = w.orders.map((item) => (item.id === cancelled.id ? cancelled : item));
      return ok(cancelled);
    }
    if (matches(route, API_ROUTES.orders.itemDecision(':fid', ':orderId', ':itemId'))) {
      const order = orders[0];
      if (!order) {
        fail('E4004', '订单状态已被他人变更');
      }
      return ok<MealOrder>(order);
    }
    if (
      matches(route, API_ROUTES.orders.lock(':fid', ':orderId')) ||
      matches(route, API_ROUTES.orders.unlock(':fid', ':orderId')) ||
      matches(route, API_ROUTES.orders.complete(':fid', ':orderId'))
    ) {
      return ok<MealOrder>(orders[0]!);
    }
    if (matches(route, API_ROUTES.orders.approve(':fid', ':orderId'))) {
      return ok({
        orderId: orders[0]?.id ?? '00000000-0000-4000-8000-000000000000',
        status: 'APPROVED' as const,
        approvedAt: stamp(),
        shoppingListSummary: {
          MAIN: shoppingList.groups.find((group) => group.category === 'MAIN')?.items.length ?? 0,
          AUXILIARY:
            shoppingList.groups.find((group) => group.category === 'AUXILIARY')?.items.length ?? 0,
          SEASONING: shoppingList.pantryItems.length,
        },
      });
    }
    if (matches(route, API_ROUTES.orders.shoppingList(':fid', ':orderId'))) {
      return ok<ShoppingListResponse>(shoppingList);
    }
    if (matches(route, API_ROUTES.orders.shoppingListItem(':fid', ':orderId', ':itemId'))) {
      const itemId = route.split('/').pop();
      const all = [...shoppingList.groups.flatMap((group) => group.items), ...shoppingList.pantryItems];
      const target = all.find((item) => item.id === itemId);
      if (!target) {
        fail('E1001', '清单里没有这一项');
      }
      return ok({ ...target, isBought: payload.isBought === true });
    }
    if (matches(route, API_ROUTES.orders.shoppingListItems(':fid', ':orderId'))) {
      const name = typeof payload.name === 'string' ? payload.name : '手动增补';
      return ok({
        id: '00000000-0000-4000-8000-0000000000bb',
        orderId: orders[0]?.id ?? '00000000-0000-4000-8000-000000000000',
        familyId: MOCK_FAMILY_ID,
        nameNormalized: name,
        displayName: name,
        displayText: typeof payload.displayText === 'string' ? payload.displayText : '适量',
        displayParts: [{ text: '适量', amount: null, unit: '适量' }],
        totalAmount: null,
        unit: '适量',
        unitGroup: 'FUZZY' as const,
        category: payload.category === 'MAIN' ? ('MAIN' as const) : ('AUXILIARY' as const),
        isPantryStaple: false,
        inPantrySection: false,
        isManual: true,
        sources: [],
        isBought: false,
        updatedAt: stamp(),
      });
    }
    if (matches(route, API_ROUTES.orders.reviews(':fid', ':orderId'))) {
      return ok({ reviewId: '00000000-0000-4000-8000-0000000000cc' });
    }

    // ------------------------------------------------------------ 设备与系统
    if (matches(route, API_ROUTES.devices.pushToken)) {
      return ok({ registered: true, updatedAt: stamp() });
    }
    if (matches(route, API_ROUTES.system.healthz)) {
      return ok({
        status: 'ok',
        service: 'eatzy-server',
        version: '0.1.0-mock',
        timestamp: stamp(),
      });
    }

    return fail('E1002', `Mock 还没实现这个接口：${method} ${route}`);
  };
}

/** 供 store 在 Mock 分支里复用「这道菜属于谁」的判断，避免两处各写一份属主表 */
export function mockDishOwner(dishId: string): string | null {
  return DISH_OWNERS[dishId]?.userId ?? null;
}
