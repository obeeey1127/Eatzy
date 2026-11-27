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
  ERROR_MESSAGES,
  MEAL_TYPES,
  dishMatchesMealType,
  isServeTimeWithinMealWindow,
  type ApiErrorResponse,
  type AttendanceDisplayStatus,
  type AuthSessionResponse,
  type ChefHandoverRequest,
  type CookingReviewItem,
  type Family,
  type FamilyMember,
  type MealAttendanceEntry,
  type MealOrder,
  type MealSlotAttendance,
  type MealType,
  type Notification,
  type OrderWish,
  type ShoppingListGroup,
  type ShoppingListResponse,
  type UserProfile,
} from '@eatzy/shared';

import type { MockRequest, MockTransport } from './api-client';
import {
  buildServeTimePlan,
  countDiningMembers,
  DEFAULT_CHEF_SERVE_TIME,
  describeAttendanceImpact,
  householdDishCap,
  memberRegionFields,
  resolveDishLimit,
  serveTimePlanChanged,
  syncOrderWithPlan,
  withdrawMemberFromOrder,
} from './meal-plan';
import {
  DISH_OWNERS,
  MOCK_FAMILY_ID,
  MOCK_INVITE,
  createMockDishes,
  createMockDishDetails,
  createMockFamily,
  createMockMembers,
  createMockNotifications,
  createMockOrders,
  createMockSession,
  createMockShoppingList,
  createMockTokens,
  createMockUser,
  isMealSlotEnded,
  seedOrderedDinerIds,
  toOrderDishReview,
  todayCalendarDate,
} from './mock-data';
import { buildShoppingList } from './shopping-list';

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
  /** v1.3：按订单存清单——一键开火会同时存在多张已开火餐次的清单 */
  shoppingLists: Record<string, ShoppingListResponse>;
  handovers: ChefHandoverRequest[];
  /** v1.3：食客夸菜 / 口味反馈落库（D6 / O14 都从这里读） */
  reviews: CookingReviewItem[];
  /** v1.8：出勤表 `date#mealType` -> slot（Mock 下用真内存存，切页不丢） */
  attendance: Record<string, MealSlotAttendance>;
  /** v2.0：站内通知（Mock 下就是一个本地表，N1/N2/N3 都在它上面改） */
  notifications: Notification[];
}

let world: MockWorld | null = null;

function getWorld(): MockWorld {
  if (!world) {
    const details = createMockDishDetails();
    const shoppingList = createMockShoppingList();
    world = {
      members: createMockMembers(),
      dishes: createMockDishes(),
      details,
      orders: createMockOrders(),
      shoppingLists: shoppingList.orderId ? { [shoppingList.orderId]: shoppingList } : {},
      handovers: [],
      reviews: details.flatMap((detail) => detail.recentReviews),
      attendance: {},
      notifications: createMockNotifications(),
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

/**
 * Mock 的出勤表：大厨恒 DINING（并带一个默认期望时间，让「综合建议」一进 App 就有东西），
 * 食客初始 UNCONFIRMED。和 store 里的 buildMockAttendanceDay 规则一致——
 * Mock transport 是「服务端」，真实后端也是同一套规则，两边不能一个说已确认一个说未确认。
 */
function attendanceSlotOf(
  w: MockWorld,
  userId: string,
  mealDate: string,
  mealType: MealSlotAttendance['mealType'],
): MealSlotAttendance {
  const key = `${mealDate}#${mealType}`;
  const existing = w.attendance[key];
  const activeMembers = w.members.filter((member) => member.status === 'active');
  const previousByUser = new Map((existing?.members ?? []).map((entry) => [entry.userId, entry]));
  // v2.3 需求 1：种子订单里已经点过菜的食客直接落 DINING，避免「菜在单里、看板还问他回不回家」
  const seededDiners = seedOrderedDinerIds(mealDate, mealType);
  const members = activeMembers.map((member): MealAttendanceEntry => {
    const previous = previousByUser.get(member.userId);
    const status: AttendanceDisplayStatus =
      member.role === 'CHEF'
        ? 'DINING'
        : previous?.status ??
          (seededDiners.includes(member.userId) ? 'DINING' : 'UNCONFIRMED');
    return {
      userId: member.userId,
      nickname: member.nickname,
      avatarUrl: member.avatarUrl ?? null,
      role: member.role,
      status,
      // NOT_DINING 时恒为 null（契约要求）；大厨的默认时间只在「从没存过」时才补
      expectedServeTime:
        status === 'NOT_DINING'
          ? null
          : previous?.expectedServeTime ??
            (member.role === 'CHEF' ? DEFAULT_CHEF_SERVE_TIME[mealType] : null),
      // v2.3：异地字段由服务端下发，客户端不自己推算
      ...memberRegionFields(member),
      updatedAt: previous?.updatedAt ?? null,
    };
  });
  const plan = buildServeTimePlan(mealType, members);
  // v2.3：点菜上限 = 常住人数（+ 本餐回家团聚的异地家人）
  const cap = householdDishCap(members, (memberId) =>
    members.find((entry) => entry.userId === memberId)?.status ?? 'UNCONFIRMED',
  );
  const myEntry = members.find((entry) => entry.userId === userId);
  const slot: MealSlotAttendance = {
    mealDate,
    mealType,
    diningCount: countDiningMembers(members),
    myStatus: myEntry?.status ?? 'UNCONFIRMED',
    myIsAwayFromChef: myEntry?.isAwayFromChef === true,
    residentCount: cap.residentCount,
    dishLimit: cap.dishLimit,
    suggestedServeTime: plan.suggestedServeTime,
    serveTimePlan: plan,
    members,
  };
  w.attendance[key] = slot;
  return slot;
}

/** 同餐次未完结订单（餐次唯一槽位）。锁单 / 开火都算「还在进行」 */
function activeOrderOfSlot(
  w: MockWorld,
  mealDate: string,
  mealType: MealType,
): MealOrder | null {
  return (
    w.orders.find(
      (order) =>
        order.mealDate === mealDate &&
        order.mealType === mealType &&
        (order.status === 'OPEN' ||
          order.status === 'LOCKED' ||
          order.status === 'APPROVED'),
    ) ?? null
  );
}

function unreadCountOf(notifications: readonly Notification[]): number {
  return notifications.filter((item) => item.readAt === null).length;
}

/** 倒序（创建时间新的在前），与 N1 的 `created_at DESC, id DESC` 一致 */
function sortedNotifications(notifications: readonly Notification[]): Notification[] {
  return [...notifications].sort((a, b) => {
    if (a.createdAt === b.createdAt) {
      return a.id < b.id ? 1 : -1;
    }
    return a.createdAt < b.createdAt ? 1 : -1;
  });
}

/**
 * Mock 通知 id：时间戳 + 自增序列。
 * P2-13：只用 `Date.now()` 时，同一毫秒内连发两条（一次点单会落多条通知）
 * 会生成相同 id，客户端 prepend 去重就会把其中一条吃掉。
 */
let notificationSeq = 0;
function nextNotificationId(): string {
  notificationSeq += 1;
  const timePart = Date.now().toString(16).padStart(10, '0').slice(-10);
  const seqPart = String(notificationSeq).padStart(6, '0');
  return `ffffffff-ffff-4fff-8fff-${(timePart + seqPart).slice(-12)}`;
}

/**
 * Mock 写一条通知（等价于后端 `NotificationsService.record`）。
 * 单机只有一个登录身份，所以不做「不推给自己」过滤：正是为了让用户
 * 切到另一个家庭成员能立刻看到「我刚才那步给大厨发了什么消息」。
 *
 * P2-6：家庭名由调用方按真实家庭传入，不再硬编码。
 */
function pushNotification(
  w: MockWorld,
  input: {
    type: Notification['type'];
    title: string;
    body: string;
    orderId?: string | null;
    mealDate?: string | null;
    mealType?: MealType | null;
    familyId?: string;
    /** 真实家庭名（调用方从 families 里查；查不到传 null） */
    familyName?: string | null;
  },
): Notification {
  const row: Notification = {
    id: nextNotificationId(),
    familyId: input.familyId ?? MOCK_FAMILY_ID,
    familyName: input.familyName ?? null,
    type: input.type,
    title: input.title,
    body: input.body,
    orderId: input.orderId ?? null,
    mealDate: input.mealDate ?? null,
    mealType: input.mealType ?? null,
    payload: {},
    readAt: null,
    createdAt: stamp(),
  };
  w.notifications = sortedNotifications([row, ...w.notifications]);
  return row;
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

const GROUP_ORDER: ShoppingListGroup['category'][] = ['MAIN', 'AUXILIARY', 'SEASONING'];

/**
 * v1.3 常备调料切换：在「今日必买分组」与「家里已有」之间搬家。
 * 两边的归属靠**容器**判断而不是 isPantryStaple 字段（手动增补项、旧数据都可能不带该字段），
 * 否则同一条会出现「在分组里但标着常备」这种双真相。
 */
function relocateShoppingItem(
  list: ShoppingListResponse,
  itemId: string,
  patch: { isBought?: boolean; isPantryStaple?: boolean },
): ShoppingListResponse {
  const groupIds = new Set(list.groups.flatMap((group) => group.items.map((item) => item.id)));
  const target =
    list.groups.flatMap((group) => group.items).find((item) => item.id === itemId) ??
    list.pantryItems.find((item) => item.id === itemId);
  if (!target) {
    return list;
  }
  const nextIsPantry = patch.isPantryStaple ?? target.isPantryStaple;
  const updated = {
    ...target,
    isBought: patch.isBought ?? target.isBought,
    isPantryStaple: nextIsPantry,
    inPantrySection: nextIsPantry,
    updatedAt: stamp(),
  };
  const others = [
    ...list.groups.flatMap((group) => group.items),
    ...list.pantryItems,
  ].filter((item) => item.id !== itemId);
  const stayInGroups = others.filter((item) => groupIds.has(item.id));
  const stayInPantry = others.filter((item) => !groupIds.has(item.id));

  const groups: ShoppingListGroup[] = GROUP_ORDER.map((category) => ({
    category,
    items: stayInGroups.filter((item) => item.category === category),
  })).filter((group) => group.items.length > 0);

  if (!nextIsPantry) {
    const bucket = groups.find((group) => group.category === updated.category);
    if (bucket) {
      bucket.items = [...bucket.items, updated];
    } else {
      groups.push({ category: updated.category, items: [updated] });
      groups.sort((a, b) => GROUP_ORDER.indexOf(a.category) - GROUP_ORDER.indexOf(b.category));
    }
  }

  return {
    ...list,
    groups,
    pantryItems: nextIsPantry ? [...stayInPantry, updated] : stayInPantry,
  };
}

/** 取某单的清单；已开火 / 已完结但还没生成过就现算一份（与 O11 行为一致） */
function shoppingListOf(w: MockWorld, orderId: string): ShoppingListResponse {
  const cached = w.shoppingLists[orderId];
  if (cached) {
    return cached;
  }
  const order = w.orders.find((item) => item.id === orderId);
  if (!order) {
    return { orderId, groups: [], pantryItems: [] };
  }
  const built = buildShoppingList({
    familyId: order.familyId,
    order,
    dishDetails: w.details,
    updatedAt: stamp(),
  });
  w.shoppingLists = { ...w.shoppingLists, [orderId]: built };
  return built;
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
      // v2.2：按餐次筛选菜单（BREAKFAST 只回早餐菜，LUNCH/DINNER 回午晚餐正餐菜）
      const mealType =
        MEAL_TYPES.find((item) => item === request.query.mealType) ?? null;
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
        if (mealType && !dishMatchesMealType(dish.mealTypes, mealType)) {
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
      // v1.3：D6 从 world.reviews 读，夸菜提交后能立刻在菜品详情页看到
      const reviews = w.reviews.filter((review) => review.dishId === dishId);
      return ok({ reviews });
    }

    // ------------------------------------------------------------ 站内通知中心（v2.0 N1 / N2 / N3）
    if (matches(route, API_ROUTES.notifications.list)) {
      if (method !== 'GET') {
        fail('E1001', '方法不匹配');
      }
      // P2-12：limit 既可能是 number（store 直接传）也可能是 string（URL query）
      const rawLimit = request.query.limit;
      const limitRaw =
        typeof rawLimit === 'number'
          ? rawLimit
          : typeof rawLimit === 'string'
            ? Number(rawLimit)
            : 20;
      const limit = Number.isFinite(limitRaw)
        ? Math.min(50, Math.max(1, Math.round(limitRaw)))
        : 20;
      const unreadOnly =
        request.query.unreadOnly === true || request.query.unreadOnly === 'true';
      const familyFilter =
        typeof request.query.familyId === 'string' ? request.query.familyId : null;
      const cursor = typeof request.query.cursor === 'string' ? request.query.cursor : null;

      let items = sortedNotifications(w.notifications);
      // unreadCount 是全局未读，不受 unreadOnly / familyId 影响（N1 契约如此）
      const unreadCount = unreadCountOf(w.notifications);
      if (familyFilter) {
        items = items.filter((item) => item.familyId === familyFilter);
      }
      if (unreadOnly) {
        items = items.filter((item) => item.readAt === null);
      }
      if (cursor) {
        // 游标 = `${createdAt}|${id}`：避免 offset 在实时插入时跳条（N1 契约）
        const [cursorTime, cursorId] = cursor.split('|');
        items =
          cursorTime && cursorId
            ? items.filter(
                (item) =>
                  item.createdAt < cursorTime ||
                  (item.createdAt === cursorTime && item.id < cursorId),
              )
            : items;
      }
      const page = items.slice(0, limit);
      const last = page[page.length - 1];
      return ok({
        items: page,
        nextCursor: items.length > page.length && last ? `${last.createdAt}|${last.id}` : null,
        unreadCount,
      });
    }
    if (matches(route, API_ROUTES.notifications.readAll)) {
      if (method !== 'POST') {
        fail('E1001', '方法不匹配');
      }
      // 只清自己的：Mock 单机只有一个受益人，等价于「只清自己的那几行」
      const readAt = stamp();
      let updatedCount = 0;
      w.notifications = w.notifications.map((item) => {
        if (item.readAt !== null) {
          return item;
        }
        updatedCount += 1;
        return { ...item, readAt };
      });
      return ok({ updatedCount, unreadCount: 0 });
    }
    if (matches(route, API_ROUTES.notifications.read(':id'))) {
      if (method !== 'PATCH') {
        fail('E1001', '方法不匹配');
      }
      const segments = route.split('/');
      const notificationId = segments[segments.length - 2] ?? '';
      const target = w.notifications.find((item) => item.id === notificationId);
      if (!target) {
        fail('E6001', ERROR_MESSAGES.E6001);
      }
      // 幂等：已读再点一次仍返回同一个 readAt，不重复扣未读数
      const readAt = target.readAt ?? stamp();
      w.notifications = w.notifications.map((item) =>
        item.id === notificationId ? { ...item, readAt } : item,
      );
      return ok({ id: notificationId, readAt, unreadCount: unreadCountOf(w.notifications) });
    }

    // ------------------------------------------------------------ 就餐确认（v1.8 O18 / v2.0 O19 + O20）
    // serve-time 比 attendance 多一级路径，两条正则不会互串，但先判更好读
    if (matches(route, API_ROUTES.orders.serveTime(':fid'))) {
      if (method !== 'PUT') {
        fail('E1001', '方法不匹配');
      }
      const rawMealDate = typeof payload.mealDate === 'string' ? payload.mealDate : null;
      const rawMealType = payload.mealType;
      if (!rawMealDate) {
        fail('E1001', '需要指定哪一天');
      }
      if (
        typeof rawMealType !== 'string' ||
        !(MEAL_TYPES as readonly string[]).includes(rawMealType)
      ) {
        fail('E1001', '餐次不合法');
      }
      const mealType = rawMealType as MealType;
      const rawServeTime = payload.expectedServeTime;
      if (rawServeTime !== null && typeof rawServeTime !== 'string') {
        fail('E1001', '开饭时间格式不对');
      }
      const expectedServeTime = typeof rawServeTime === 'string' ? rawServeTime : null;
      if (expectedServeTime && !isServeTimeWithinMealWindow(mealType, expectedServeTime)) {
        fail('E4012', ERROR_MESSAGES.E4012);
      }
      if (isMealSlotEnded(rawMealDate, mealType, w.orders).ended) {
        fail('E4013', ERROR_MESSAGES.E4013);
      }
      const order = activeOrderOfSlot(w, rawMealDate, mealType);
      // 已开火冻结时间：大厨锅都下了，改期望只会让牌面和锅里不一致
      if (order?.status === 'APPROVED') {
        fail('E4015', ERROR_MESSAGES.E4015);
      }
      const previous = attendanceSlotOf(w, user.id, rawMealDate, mealType);
      if (previous.members.find((entry) => entry.userId === user.id)?.status !== 'DINING') {
        fail('E4011', '请先确认这餐回家吃饭再定时间');
      }
      const members = previous.members.map((entry) =>
        entry.userId === user.id
          ? { ...entry, expectedServeTime, updatedAt: stamp() }
          : entry,
      );
      const plan = buildServeTimePlan(mealType, members);
      const slot: MealSlotAttendance = {
        ...previous,
        members,
        diningCount: countDiningMembers(members),
        suggestedServeTime: plan.suggestedServeTime,
        serveTimePlan: plan,
      };
      w.attendance[`${rawMealDate}#${mealType}`] = slot;
      if (order) {
        const synced = syncOrderWithPlan(order, plan, slot.diningCount, stamp());
        w.orders = w.orders.map((candidate) =>
          candidate.id === synced.id ? synced : candidate,
        );
      }
      // P2-10：只在「建议时间 / 晚到名单」真的变了时才落通知，避免家人每改一次就刷屏
      if (serveTimePlanChanged(previous.serveTimePlan ?? null, plan)) {
        pushNotification(w, {
          type: 'ORDER_SERVE_TIME_UPDATED',
          title: `${user.nickname} 调了期望开饭时间`,
          body: plan.suggestedServeTime
            ? `综合建议时间变为 ${plan.suggestedServeTime}（${plan.participants.length} 人已定）`
            : '这一餐目前没人定开饭时间了',
          orderId: order?.id ?? null,
          mealDate: rawMealDate,
          mealType,
          familyName: families.find((item) => item.id === familyIdOf(route))?.name ?? null,
        });
      }
      return ok({
        slot,
        orderId: order?.id ?? null,
        suggestedServeTime: plan.suggestedServeTime,
      });
    }

    if (matches(route, API_ROUTES.orders.attendance(':fid'))) {
      const date =
        method === 'GET'
          ? typeof request.query.date === 'string'
            ? request.query.date
            : todayCalendarDate()
          : typeof payload.mealDate === 'string'
            ? payload.mealDate
            : todayCalendarDate();

      if (method === 'GET') {
        const slots = MEAL_TYPES.map((mealType) =>
          attendanceSlotOf(w, user.id, date, mealType),
        );
        return ok({ date, slots });
      }

      if (method !== 'PUT') {
        fail('E1001', '方法不匹配');
      }
      const mealType = payload.mealType;
      const rawStatus = payload.status;
      if (
        typeof mealType !== 'string' ||
        !(MEAL_TYPES as readonly string[]).includes(mealType)
      ) {
        fail('E1001', '餐次不合法');
      }
      if (rawStatus !== 'DINING' && rawStatus !== 'NOT_DINING') {
        fail('E1001', '出勤状态只能是回家吃 / 不回家');
      }
      const typedMealType = mealType as MealType;
      // 上面的守卫已经把范围锁死，这里显式收窄成契约枚举（payload 是 unknown）
      const status: 'DINING' | 'NOT_DINING' = rawStatus;
      const rawServeTime = payload.expectedServeTime;
      if (
        rawServeTime !== undefined &&
        rawServeTime !== null &&
        typeof rawServeTime !== 'string'
      ) {
        fail('E1001', '开饭时间格式不对');
      }
      if (
        typeof rawServeTime === 'string' &&
        !isServeTimeWithinMealWindow(typedMealType, rawServeTime)
      ) {
        fail('E4012', ERROR_MESSAGES.E4012);
      }
      // v2.0 E4013：餐次已收尾（已完成 / 已过截止）不允许再改「回不回家」
      if (isMealSlotEnded(date, typedMealType, w.orders).ended) {
        fail('E4013', ERROR_MESSAGES.E4013);
      }
      // 大厨永远是 DINING（他不在，diningCount 会跌破 1）。
      // 与后端 MealAttendanceService.setAttendance 完全一致：传 NOT_DINING 时**幂等忽略降级**，
      // 返回 200 及当前 DINING 的 slot，而不是报错——客户端本来就没给大厨这颗按钮，
      // 这里返回错误只会让「多端同时点」时莫名弹错。
      if (user.id === activeChefId(w) && status === 'NOT_DINING') {
        return ok({ slot: attendanceSlotOf(w, user.id, date, typedMealType) });
      }

      /**
       * v2.3 E4017：异地家人只能「回家吃」。
       * 「这顿不回」对一个本来就不在家的人是自相矛盾的，一旦放行，
       * 点菜上限里的团聚 +1 会跟着反复抖动。
       */
      const myMember = w.members.find((member) => member.userId === user.id);
      if (
        status === 'NOT_DINING' &&
        myMember &&
        memberRegionFields(myMember).isAwayFromChef
      ) {
        fail('E4017', ERROR_MESSAGES.E4017);
      }

      const previous = attendanceSlotOf(w, user.id, date, typedMealType);
      const members = previous.members.map((entry) =>
        entry.userId === user.id
          ? {
              ...entry,
              status,
              /**
               * NOT_DINING 恒为 null。
               * DINING 三态（P2-7，与后端 upsert 一致）：
               *  - 字段缺省（undefined）→ **保留**我原有的期望时间；
               *  - 显式 null → 清空；
               *  - 字符串 → 覆盖（点单向导第 2 步就是这样一步到位）。
               */
              expectedServeTime:
                status !== 'DINING'
                  ? null
                  : rawServeTime === undefined
                    ? entry.expectedServeTime ?? null
                    : typeof rawServeTime === 'string'
                      ? rawServeTime
                      : null,
              updatedAt: stamp(),
            }
          : entry,
      );
      const plan = buildServeTimePlan(typedMealType, members);
      // v2.3：态一变，点菜上限跟着重算（异地家人回家 → 团聚 +1）
      const cap = householdDishCap(members, (memberId) =>
        members.find((entry) => entry.userId === memberId)?.status ?? 'UNCONFIRMED',
      );
      const slot: MealSlotAttendance = {
        ...previous,
        members,
        diningCount: countDiningMembers(members),
        myStatus: status,
        myIsAwayFromChef: members.find((entry) => entry.userId === user.id)?.isAwayFromChef === true,
        residentCount: cap.residentCount,
        dishLimit: cap.dishLimit,
        suggestedServeTime: plan.suggestedServeTime,
        serveTimePlan: plan,
      };
      w.attendance[`${date}#${typedMealType}`] = slot;

      const order = activeOrderOfSlot(w, date, typedMealType);
      if (!order) {
        return ok({
          slot,
          impact: {
            orderId: null,
            orderStatus: null,
            withdrawnItemCount: 0,
            withdrawnItemNames: [],
            withdrawnWishCount: 0,
            orderCancelled: false,
            dishesKept: false,
            suggestedServeTime: plan.suggestedServeTime,
          },
        });
      }

      if (status === 'DINING') {
        // 改回家吃：不撤菜（本来也没菜了），只把新人数 / 时间同步进单里
        const synced = syncOrderWithPlan(order, plan, slot.diningCount, stamp());
        w.orders = w.orders.map((candidate) =>
          candidate.id === synced.id ? synced : candidate,
        );
        return ok({ slot });
      }

      // NOT_DINING：与后端同一套决策矩阵（OPEN 退菜 / LOCKED 保留 / APPROVED 冻结时间）
      const outcome = withdrawMemberFromOrder({
        order,
        userId: user.id,
        plan,
        diningCount: slot.diningCount,
        stamp: stamp(),
      });
      w.orders = w.orders.map((candidate) =>
        candidate.id === outcome.order.id ? outcome.order : candidate,
      );
      if (
        outcome.impact.withdrawnItemCount + outcome.impact.withdrawnWishCount > 0 ||
        outcome.impact.orderCancelled ||
        // P2-8：LOCKED / APPROVED 不撤菜，但「有人不回来吃了」大厨必须知道
        outcome.impact.dishesKept
      ) {
        pushNotification(w, {
          type: 'ORDER_ATTENDANCE_WITHDRAWN',
          title: `${user.nickname} 这顿不回家吃了`,
          body: describeAttendanceImpact(outcome.impact),
          orderId: outcome.impact.orderId,
          mealDate: date,
          mealType: typedMealType,
          // P2-6：用真实家庭名，别硬编码演示家庭
          familyName: families.find((item) => item.id === familyIdOf(route))?.name ?? null,
        });
      }
      return ok({ slot, impact: outcome.impact });
    }

    // ------------------------------------------------------------ 点单
    // 同菜品：list 与 create 同 URL，必须靠方法区分。
    if (method === 'GET' && matches(route, API_ROUTES.orders.list(':fid'))) {
      // O1：默认只回「当天 + 进行中」的餐次；带 date / fromDate / toDate 时按区间过滤。
      const dateParam = typeof request.query.date === 'string' ? request.query.date : null;
      const fromDate = typeof request.query.fromDate === 'string' ? request.query.fromDate : null;
      const toDate = typeof request.query.toDate === 'string' ? request.query.toDate : null;
      const mealTypeParam =
        typeof request.query.mealType === 'string' ? request.query.mealType : null;
      const statusParam = typeof request.query.status === 'string' ? request.query.status : null;
      const includeActive = request.query.includeActive === true || request.query.includeActive === 'true';
      const today = todayCalendarDate();
      const inRange = (mealDate: string): boolean => {
        if (dateParam) {
          return mealDate === dateParam;
        }
        if (fromDate && toDate) {
          return mealDate >= fromDate && mealDate <= toDate;
        }
        if (fromDate) {
          return mealDate >= fromDate;
        }
        if (toDate) {
          return mealDate <= toDate;
        }
        // 无任何日期参数：默认只当天
        return mealDate === today;
      };
      const filteredOrders = orders.filter((order) => {
        if (!inRange(order.mealDate)) {
          return false;
        }
        if (mealTypeParam && order.mealType !== mealTypeParam) {
          return false;
        }
        if (statusParam && order.status !== statusParam) {
          return false;
        }
        return true;
      });
      const activeOrders = includeActive
        ? orders.filter((order) =>
            order.status === 'OPEN' || order.status === 'LOCKED' || order.status === 'APPROVED'
              ? !filteredOrders.some((picked) => picked.id === order.id)
              : false,
          )
        : [];
      const sorted = [...filteredOrders, ...activeOrders].sort((a, b) =>
        a.mealDate === b.mealDate
          ? a.createdAt < b.createdAt
            ? 1
            : -1
          : a.mealDate < b.mealDate
            ? 1
            : -1,
      );
      return ok({ orders: sorted });
    }
    // ------------------------------------------------------------ v2.0.1 O21 订单留言
    // 只有拼单中（OPEN）能改：锁单 / 开火后大厨已经按旧留言备菜，改了只会两边不一致
    if (method === 'PATCH' && matches(route, API_ROUTES.orders.note(':fid', ':orderId'))) {
      const segments = route.split('/');
      const orderId = segments[segments.length - 2] ?? '';
      const order = w.orders.find((item) => item.id === orderId);
      if (!order) {
        fail('E4004', '订单状态已被他人变更，请刷新查看最新状态');
      }
      if (order.status === 'LOCKED') {
        fail('E4003', ERROR_MESSAGES.E4003);
      }
      if (order.status === 'APPROVED') {
        fail('E4014', ERROR_MESSAGES.E4014);
      }
      if (order.status !== 'OPEN') {
        fail('E4001', ERROR_MESSAGES.E4001);
      }
      if (isMealSlotEnded(order.mealDate, order.mealType, w.orders).ended) {
        fail('E4001', ERROR_MESSAGES.E4001);
      }
      const rawNote = payload.note;
      if (rawNote !== null && typeof rawNote !== 'string') {
        fail('E1001', '留言格式不对');
      }
      const trimmed = typeof rawNote === 'string' ? rawNote.trim() : '';
      if (trimmed.length > 300) {
        fail('E1001', '留言最多 300 字');
      }
      // 空字符串 = 清空留言：与 O21 契约的 null 语义对齐，本地不存空串
      const note = trimmed.length > 0 ? trimmed : null;
      const updatedAt = new Date().toISOString();
      w.orders = w.orders.map((item) =>
        item.id !== orderId ? item : { ...item, note, version: item.version + 1, updatedAt },
      );
      return ok<MealOrder>(w.orders.find((item) => item.id === orderId)!);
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

      // v1.8 O2：食客没确认「回家吃饭」就不允许点菜（E4011，与 store 守卫同一句人话）
      if (chefId !== user.id) {
        const attendance = attendanceSlotOf(
          w,
          user.id,
          typeof payload.mealDate === 'string' ? payload.mealDate : todayIso(),
          payload.mealType === 'BREAKFAST' || payload.mealType === 'LUNCH'
            ? payload.mealType
            : 'DINNER',
        );
        const myEntry = attendance.members.find((entry) => entry.userId === user.id);
        if ((myEntry?.status ?? 'UNCONFIRMED') !== 'DINING') {
          fail('E4011', '请先确认本餐回家吃饭后再点菜');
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
      // 三态与服务端 orders.service.ts 严格一致：
      // undefined = 保留既有时间；null = 显式清空；HH:mm = 覆盖本人期望时间。
      const hasServeTimeField = Object.prototype.hasOwnProperty.call(payload, 'expectedServeTime');
      const expectedServeTime: string | null | undefined = !hasServeTimeField
        ? undefined
        : payload.expectedServeTime === null
          ? null
          : typeof payload.expectedServeTime === 'string' &&
              /^([01]\d|2[0-3]):[0-5]\d$/.test(payload.expectedServeTime)
            ? payload.expectedServeTime
            : undefined;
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
      // v1.5 O2：餐次结束后谁都不能再下单/加菜（已完成 / 日期已过 / 今天已过截止时刻）。
      // 这一条必须在「找现有单」之前拦，否则会给已完结的餐次追加明细。
      const slotState = isMealSlotEnded(mealDate, mealType, w.orders);
      if (slotState.ended) {
        fail(
          'E4001',
          slotState.reason === 'COMPLETED'
            ? '这一餐已经做完了，换下一顿吧'
            : '该餐次已结束，不可再创建或加菜',
        );
      }

      // v2.0 O2：`expectedServeTime` 语义从「整单时间」改为「**我个人的**期望时间」。
      // 服务端是先 upsert 当前用户的出勤行（保留 status），再重算订单聚合值；
      // Mock 把同一件事重现一遍，否则单机看到的「建议开饭时间」和线上会不一样。
      const mySlot = attendanceSlotOf(w, user.id, mealDate, mealType);
      const slotMembers = mySlot.members.map((entry) =>
        entry.userId === user.id && expectedServeTime !== undefined
          ? { ...entry, expectedServeTime, updatedAt: new Date().toISOString() }
          : entry,
      );
      const servePlan = buildServeTimePlan(mealType, slotMembers);
      const aggregatedServeTime = servePlan.suggestedServeTime;
      if (expectedServeTime !== undefined) {
        w.attendance[`${mealDate}#${mealType}`] = {
          ...mySlot,
          members: slotMembers,
          diningCount: countDiningMembers(slotMembers),
          suggestedServeTime: aggregatedServeTime,
          serveTimePlan: servePlan,
        };
      }

      const existing = w.orders.find(
        (order) => order.mealDate === mealDate && order.mealType === mealType && order.status !== 'CANCELLED' && order.status !== 'COMPLETED',
      );
      // v2.0 把「已开火」从「已锁单」里拆出来（E4014）：
      // 两句文案完全不同，用错一句用户会以为还能等解锁再点
      if (existing && existing.status === 'APPROVED') {
        fail('E4014', ERROR_MESSAGES.E4014);
      }
      if (existing && existing.status !== 'OPEN') {
        fail('E4003', ERROR_MESSAGES.E4003);
      }

      /**
       * v2.3 E4016：本餐正式菜品数上限 = 同城常住人数（+ 本餐回家团聚的异地家人）。
       * 心愿菜不占名额；被驳回的明细也不再占位。
       * 下单者本身若长期异地且本餐还没表态，先按 DINING 计团聚 +1——
       * 否则他刚按下「我回家吃」的第一次点菜就会被自己的上限拦住。
       */
      const capSlot = attendanceSlotOf(w, user.id, mealDate, mealType);
      const dishLimit = resolveDishLimit({
        members: w.members,
        slot: capSlot,
        requesterId: user.id,
        vouchRequesterAsDining: true,
      });
      const existingActive = (existing?.items ?? []).filter(
        (item) => item.status !== 'REJECTED',
      ).length;
      if (items.length > 0 && existingActive + items.length > dishLimit) {
        fail('E4016', `本餐最多点 ${dishLimit} 道菜，想加可以点「✨ 许愿」`);
      }

      // v1.4 O2：一顿饭里每样菜只能选一次。
      // 两层校验：同一次请求内不能重复提交，也不能与本餐已有（非驳回）明细撞菜。
      const seenDishIds = new Set<string>();
      for (const raw of items) {
        const dishId = (raw as { dishId?: string }).dishId ?? '';
        if (seenDishIds.has(dishId)) {
          fail('E4009', '同一顿饭每样菜只能选一次');
        }
        seenDishIds.add(dishId);
        const taken = (existing?.items ?? []).find(
          (item) => item.dishId === dishId && item.status !== 'REJECTED',
        );
        if (taken) {
          fail('E4009', '这道菜本餐已经有人点过了，换一道试试吧');
        }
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
          // 契约锁死 1 道：前端不再传份数，这里也不再读 input.quantity
          quantity: 1,
          remark: typeof input.remark === 'string' ? input.remark : null,
          // v1.8：明细带上菜品封面，食客三餐看板可直接渲染食物图片
          dishCoverUrl: dish.thumbUrl ?? dish.coverUrl ?? null,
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
          // 用餐元数据是「整单一份」的：人数 / 时间都由聚合得出，口味取并集
          dinersCount: dinersCount ?? existing.dinersCount ?? null,
          expectedServeTime: aggregatedServeTime ?? existing.expectedServeTime ?? null,
          serveTimePlan: servePlan,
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
        dinersCount: dinersCount ?? mySlot.diningCount,
        expectedServeTime: aggregatedServeTime,
        serveTimePlan: servePlan,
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
        reviews: [],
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
      const orderId = route.split('/').slice(-2)[0] ?? '';
      const list = shoppingListOf(w, orderId);
      return ok({
        orderId: orders[0]?.id ?? '00000000-0000-4000-8000-000000000000',
        status: 'APPROVED' as const,
        approvedAt: stamp(),
        shoppingListSummary: {
          MAIN: list.groups.find((group) => group.category === 'MAIN')?.items.length ?? 0,
          AUXILIARY:
            list.groups.find((group) => group.category === 'AUXILIARY')?.items.length ?? 0,
          SEASONING: list.pantryItems.length,
        },
      });
    }
    if (matches(route, API_ROUTES.orders.shoppingList(':fid', ':orderId'))) {
      const orderId = route.split('/').slice(-2)[0] ?? '';
      return ok<ShoppingListResponse>(shoppingListOf(w, orderId));
    }
    if (matches(route, API_ROUTES.orders.shoppingListItem(':fid', ':orderId', ':itemId'))) {
      const segments = route.split('/');
      const itemId = segments[segments.length - 1] ?? '';
      // …/orders/<orderId>/shopping-list/items/<itemId>，orderId 在倒数第 4 段
      const orderId = segments[segments.length - 4] ?? '';
      const list = shoppingListOf(w, orderId);
      const target = [...list.groups.flatMap((group) => group.items), ...list.pantryItems].find(
        (item) => item.id === itemId,
      );
      if (!target) {
        fail('E1001', '清单里没有这一项');
      }
      const isBought = typeof payload.isBought === 'boolean' ? payload.isBought : target.isBought;
      const isPantryStaple =
        typeof payload.isPantryStaple === 'boolean'
          ? payload.isPantryStaple
          : target.isPantryStaple;
      const next = relocateShoppingItem(list, itemId, { isBought, isPantryStaple });
      w.shoppingLists = { ...w.shoppingLists, [orderId]: next };
      return ok({
        ...target,
        isBought,
        isPantryStaple,
        inPantrySection: isPantryStaple,
        updatedAt: stamp(),
      });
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
    // ------------------------------------------------------------ v1.3 O17 一键接单开火
    if (method === 'POST' && matches(route, API_ROUTES.orders.fastApprove(':fid', ':orderId'))) {
      const orderId = route.split('/').slice(-2)[0] ?? '';
      const order = w.orders.find((item) => item.id === orderId);
      if (!order) {
        fail('E4004', '订单状态已被他人变更，请刷新查看最新状态');
      }
      // 与后端 O17 一致：只放行 OPEN / LOCKED，已开火或已完结则返回状态冲突 E4004
      if (order.status !== 'OPEN' && order.status !== 'LOCKED') {
        fail('E4004', '订单状态已被他人变更，请刷新查看最新状态');
      }
      const acceptWishes = payload.acceptPendingWishes !== false;
      const now = stamp();
      let autoConfirmedItemCount = 0;
      const items = order.items.map((item) => {
        if (item.status !== 'PENDING') {
          return item;
        }
        autoConfirmedItemCount += 1;
        return {
          ...item,
          status: 'CONFIRMED' as const,
          decidedBy: user.id,
          decidedAt: now,
          updatedAt: now,
        };
      });
      let autoAcceptedWishCount = 0;
      const wishRequests = (order.wishRequests ?? []).map((wish) => {
        if (!acceptWishes || wish.status !== 'PENDING') {
          return wish;
        }
        autoAcceptedWishCount += 1;
        return {
          ...wish,
          status: 'ACCEPTED' as const,
          repliedBy: user.id,
          repliedAt: now,
        };
      });
      const activeItemCount = items.filter(
        (item) => item.status === 'CONFIRMED' || item.status === 'ADJUSTED',
      ).length;
      const acceptedWishCount = wishRequests.filter((wish) => wish.status === 'ACCEPTED').length;
      if (activeItemCount + acceptedWishCount === 0) {
        fail('E4006', '至少保留一道菜品或已答应的心愿菜再确认开火');
      }
      const updated: MealOrder = {
        ...order,
        status: 'APPROVED',
        items,
        wishRequests,
        lockedBy: order.lockedBy ?? user.id,
        lockedByName: order.lockedByName ?? user.nickname,
        lockedAt: order.lockedAt ?? now,
        approvedAt: now,
        version: order.version + 1,
        updatedAt: now,
      };
      w.orders = w.orders.map((item) => (item.id === updated.id ? updated : item));
      // 清单跟单一起生成：后续 O11 直接命中缓存，也便于购物清单页即时刷新
      const generated = buildShoppingList({
        familyId: updated.familyId,
        order: updated,
        dishDetails: w.details,
        updatedAt: now,
      });
      w.shoppingLists = { ...w.shoppingLists, [updated.id]: generated };
      return ok({
        orderId: updated.id,
        status: 'APPROVED' as const,
        approvedAt: now,
        autoConfirmedItemCount,
        autoAcceptedWishCount,
        shoppingListSummary: {
          MAIN: generated.groups.find((group) => group.category === 'MAIN')?.items.length ?? 0,
          AUXILIARY: generated.groups.find((group) => group.category === 'AUXILIARY')?.items.length ?? 0,
          SEASONING: generated.pantryItems.length,
        },
        order: updated,
      });
    }
    // O14 食客餐品三档评价 / 口味反馈：v1.5 起支持 rating，且同一人同单同菜只能评一次（E4010）
    if (method === 'POST' && matches(route, API_ROUTES.orders.reviews(':fid', ':orderId'))) {
      const orderId = route.split('/').slice(-2)[0] ?? '';
      const order = w.orders.find((item) => item.id === orderId);
      if (!order) {
        fail('E4004', '订单状态已被他人变更，请刷新查看最新状态');
      }
      if (order.status === 'CANCELLED') {
        fail('E4004', '这单已经取消了，不能再评价');
      }
      const dishId = typeof payload.dishId === 'string' ? payload.dishId : '';
      const detail = w.details.find((item) => item.id === dishId);
      if (!detail) {
        fail('E3001', '菜品不存在或已被删除');
      }
      const rating =
        payload.rating === 'EXCELLENT' || payload.rating === 'GOOD' || payload.rating === 'AVERAGE'
          ? payload.rating
          : null;
      // 防重：同一个人对同一单的同一道菜只能评一次（重复提交直接 E4010）
      const duplicate =
        w.reviews.some(
          (review) =>
            review.orderId === orderId &&
            review.dishId === dishId &&
            review.authorId === user.id,
        ) ||
        (order.reviews ?? []).some(
          (review) => review.dishId === dishId && review.authorId === user.id,
        );
      if (duplicate) {
        fail('E4010', '这道菜你已经评价过了');
      }
      const reaction =
        rating === 'EXCELLENT' || rating === 'GOOD'
          ? ('LIKE' as const)
          : rating === 'AVERAGE'
            ? ('NOTE' as const)
            : payload.reaction === 'LIKE'
              ? ('LIKE' as const)
              : ('NOTE' as const);
      const quickTags = Array.isArray(payload.quickTags)
        ? (payload.quickTags as unknown[])
            .filter((tag): tag is string => typeof tag === 'string' && tag.trim().length > 0)
            .map((tag) => tag.trim().slice(0, 16))
            .slice(0, 6)
        : [];
      const content =
        typeof payload.content === 'string' && payload.content.trim().length > 0
          ? payload.content.trim().slice(0, 2000)
          : '';
      // 带了三档评价就可以一键提交；只有纯反馈（NOTE）才要求文字或标签
      if (rating === null && reaction === 'NOTE' && content.length === 0 && quickTags.length === 0) {
        fail('E1001', '请输入评价或复盘内容');
      }
      const now = stamp();
      const review: CookingReviewItem = {
        id: `eeeeeeee-eeee-4eee-8eee-${String(Date.now()).padStart(12, '0').slice(-12)}`,
        dishId,
        orderId,
        authorId: user.id,
        authorName: user.nickname,
        authorRole: members.find((member) => member.userId === user.id)?.role ?? 'DINER',
        reaction,
        rating,
        quickTags,
        // LIKE 可以不带文字，NOTE 若只选了快捷标签则用标签串联，确保 CookingReviewItemSchema content 非空
        content:
          content.length > 0
            ? content
            : quickTags.length > 0
              ? quickTags.join(' · ')
              : rating === 'AVERAGE'
                ? '一般般，下次换个做法试试'
                : '👍 好吃再做',
        createdAt: now,
      };
      w.reviews = [review, ...w.reviews];
      // 订单内嵌 reviews 同步追加：前端「已评 / 待评」直接读订单，不必再拉一次
      w.orders = w.orders.map((item) =>
        item.id === orderId
          ? { ...item, reviews: [...(item.reviews ?? []), toOrderDishReview(review)], updatedAt: now }
          : item,
      );
      // 口碑计数与复盘时间线同步写回菜品详情（D3 再读时就是最新的）
      w.details = w.details.map((item) => {
        if (item.id !== dishId) {
          return item;
        }
        const nextLikeCount =
          reaction === 'LIKE' ? (item.likeCount ?? 0) + 1 : item.likeCount ?? 0;
        const summary = item.ratingSummary ?? { EXCELLENT: 0, GOOD: 0, AVERAGE: 0 };
        return {
          ...item,
          likeCount: nextLikeCount,
          ratingSummary: rating ? { ...summary, [rating]: summary[rating] + 1 } : summary,
          successCookCount:
            reaction === 'NOTE' && item.createdBy === user.id
              ? item.successCookCount + 1
              : item.successCookCount,
          recentReviews: [review, ...item.recentReviews].slice(0, 20),
          updatedAt: now,
        };
      });
      return ok({ id: review.id, dishId, createdAt: now });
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
