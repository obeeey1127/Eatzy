/**
 * Mock Transport —— api-client 的默认数据源。
 *
 * 为什么需要它：Wave 3/4 的页面会按 `dishApi.list()` / `orderApi.shoppingList()` 这类
 * 端点函数写代码。只要这里按 @eatzy/shared 的 API_ROUTES 把 Mock 数据回出去，
 * 页面代码在「无后端」和「有后端」两种状态下完全一样，切真接口只改一个环境变量。
 *
 * 约定：这里只负责「按路由返回符合契约的对象」，不做业务状态管理；
 * 真正的交互状态在 store 里，未来由真接口取代本文件。
 */
import {
  API_ROUTES,
  type ApiErrorResponse,
  type AuthSessionResponse,
  type Family,
  type FamilyMember,
  type MealOrder,
  type ShoppingListResponse,
  type UserProfile,
} from '@eatzy/shared';

import type { MockRequest, MockTransport } from './api-client';
import {
  MOCK_FAMILY_ID,
  MOCK_INVITE,
  createMockDishes,
  createMockDishDetails,
  createMockFamily,
  createMockMembers,
  createMockOrders,
  createMockShoppingList,
  createMockTokens,
  createMockUser,
  createMockSession,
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

export interface MockTransportOptions {
  session?: AuthSessionResponse | null;
}

/**
 * 生成一个 Mock Transport。
 * `session` 传入当前登录会话（store 持有），这样 /auth/me 之类的接口能返回真实用户。
 */
export function createMockTransport(options: MockTransportOptions = {}): MockTransport {
  const details = createMockDishDetails();
  const dishes = createMockDishes();
  const orders = createMockOrders();
  const members = createMockMembers();
  const shoppingList = createMockShoppingList();

  return async (request: MockRequest): Promise<unknown> => {
    const { method, route, body } = request;
    const payload = (body ?? {}) as Record<string, unknown>;
    const session = options.session ?? null;
    const user: UserProfile = session?.user ?? createMockUser();
    const families: Family[] = session?.families?.length
      ? session.families.map((summary) => ({
          id: summary.familyId,
          name: summary.name,
          createdBy: user.id,
          role: summary.role,
          memberCount: summary.memberCount,
          createdAt: summary.joinedAt,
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
        createdAt: new Date().toISOString(),
      });
    }
    if (matches(route, API_ROUTES.families.join)) {
      const code = typeof payload.code === 'string' ? payload.code.trim().toUpperCase() : '';
      if (code !== MOCK_INVITE.code) {
        fail('E2003', '邀请码无效、已过期或已达上限');
      }
      return ok({ family: createMockFamily(), role: 'DINER' as const });
    }
    if (matches(route, `${API_ROUTES.families.inviteCodes(':fid')}`)) {
      return ok({
        id: '00000000-0000-4000-8000-0000000000aa',
        familyId: MOCK_FAMILY_ID,
        code: MOCK_INVITE.code,
        expiresAt: MOCK_INVITE.expiresAt,
        maxUses: MOCK_INVITE.maxUses,
        usedCount: MOCK_INVITE.usedCount,
        createdAt: new Date().toISOString(),
      });
    }
    if (matches(route, API_ROUTES.families.members(':fid'))) {
      return ok({ members });
    }
    if (matches(route, API_ROUTES.families.member(':fid', ':userId'))) {
      const target = members.find((member) => member.userId === payload.userId) ?? members[0];
      if (!target) {
        fail('E2001', '找不到这位家人');
      }
      const role = payload.role === 'CHEF' || payload.role === 'DINER' ? payload.role : target.role;
      return ok<FamilyMember>({ ...target, role });
    }
    if (matches(route, API_ROUTES.families.leave(':fid'))) {
      return ok({ left: true as const, familyDormant: false, transferredOwnerTo: null });
    }

    // ------------------------------------------------------------ 菜品
    if (matches(route, API_ROUTES.dishes.list(':fid'))) {
      const category = typeof request.query.category === 'string' ? request.query.category : null;
      const status = typeof request.query.status === 'string' ? request.query.status : null;
      const keyword = typeof request.query.q === 'string' ? request.query.q.trim() : '';
      const filtered = dishes.filter((dish) => {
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
      return ok({ items: filtered, page: 1, pageSize: 20, total: filtered.length });
    }
    if (matches(route, API_ROUTES.dishes.detail(':fid', ':dishId'))) {
      const dishId = route.split('/').pop();
      const detail = details.find((item) => item.id === dishId);
      if (!detail) {
        fail('E3001', '菜品不存在或已被删除');
      }
      return ok(detail);
    }
    if (matches(route, API_ROUTES.dishes.create(':fid'))) {
      // Mock 下「新建」直接回一份最新菜品详情，页面不需要等待真实落库
      return ok({ ...details[0], name: typeof payload.name === 'string' ? payload.name : '新菜品' });
    }
    if (matches(route, API_ROUTES.dishes.reviews(':fid', ':dishId'))) {
      const dishId = route.split('/').slice(-2)[0];
      const detail = details.find((item) => item.id === dishId);
      return ok({ reviews: detail?.recentReviews ?? [] });
    }

    // ------------------------------------------------------------ 点单
    if (matches(route, API_ROUTES.orders.list(':fid'))) {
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
    if (matches(route, API_ROUTES.orders.create(':fid'))) {
      const order = orders[0];
      return ok({
        orderId: order?.id ?? '00000000-0000-4000-8000-000000000000',
        status: 'OPEN' as const,
        appendedToExisting: true,
        items: order?.items ?? [],
      });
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
        approvedAt: new Date().toISOString(),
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
        updatedAt: new Date().toISOString(),
      });
    }
    if (matches(route, API_ROUTES.orders.reviews(':fid', ':orderId'))) {
      return ok({ reviewId: '00000000-0000-4000-8000-0000000000cc' });
    }

    // ------------------------------------------------------------ 设备与系统
    if (matches(route, API_ROUTES.devices.pushToken)) {
      return ok({ registered: true, updatedAt: new Date().toISOString() });
    }
    if (matches(route, API_ROUTES.system.healthz)) {
      return ok({
        status: 'ok',
        service: 'eatzy-server',
        version: '0.1.0-mock',
        timestamp: new Date().toISOString(),
      });
    }

    return fail('E1002', `Mock 还没实现这个接口：${method} ${route}`);
  };
}