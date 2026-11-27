/**
 * 真实后端调用层（`EXPO_PUBLIC_USE_MOCK=false` 时才被走到）。
 *
 * 为什么单独一个文件：
 *  useAppStore 里的每个 action 都要「真实 / Mock」二选一，如果真接口代码也塞进 store，
 *  一个 1600 行的文件会变成 2500 行且两种状态机缠在一起。这里只负责「按契约把请求发出去、
 *  把响应原样带回来」，状态合并仍然留在 store，职责清楚。
 *
 * 契约缺口说明（Wave 4 联调要盯的三处）：
 *  - A7 PATCH /auth/me、D5 DELETE dishes、O4/O5 改/撤明细、F7 移除成员：
 *    @eatzy/shared 的 API_ROUTES 里还没有这几个常量，但路径与已有常量完全一致
 *    （A7 同 auth.me、D5 同 dishes.detail、O4/O5 同 orders.item、F7 同 families.member），
 *    所以这里直接复用这些常量 + 换 HTTP 方法，不改 shared 包；
 *  - D7 上传的 multipart 字段名暂定 `file`，返回体按 UploadImageResponseSchema 校验；
 *  - O4/O5 的响应体契约未固化，用 z.unknown() 接住，再由 store 重新拉一次订单详情校正。
 */
import {
  API_ROUTES,
  ApproveOrderResponseSchema,
  AuthSessionResponseSchema,
  CreateOrAppendOrderResponseSchema,
  DeleteAccountResponseSchema,
  FamilyListResponseSchema,
  FamilyMemberSchema,
  FamilyMembersResponseSchema,
  JoinFamilyResponseSchema,
  LeaveFamilyResponseSchema,
  MealOrderSchema,
  MealAttendanceListResponseSchema,
  MarkAllNotificationsReadResponseSchema,
  MarkNotificationReadResponseSchema,
  NotificationListResponseSchema,
  OrderListResponseSchema,
  SetMealAttendanceResponseSchema,
  SetServeTimeResponseSchema,
  ShoppingListItemSchema,
  TokenPairSchema,
  UploadImageResponseSchema,
  normalizeDishMealTypes,
  type AuthSessionResponse,
  type BulkDineOutResponse,
  type ChefHandoverListResponse,
  type ChefHandoverRequest,
  type DietaryAvoidTag,
  type DishDetail,
  type DishScope,
  type DishSummary,
  type Family,
  type FamilyMember,
  type FastApproveOrderResponse,
  type HandoverDirection,
  type InviteCodeResponse,
  type MarkAllNotificationsReadResponse,
  type MarkNotificationReadResponse,
  type MealOrder,
  type MealPhoto,
  type MealSlotAttendance,
  type MealSlotSetting,
  type MealType,
  type NotificationListResponse,
  type OrderWish,
  type SetMealAttendanceImpact,
  type SetServeTimeResponse,
  type ReviewRating,
  type ReviewReaction,
  type ShoppingListResponse,
  type TokenPair,
} from '@eatzy/shared';
import { z } from 'zod';

import {
  ApiError,
  api,
  appendImageField,
  authApi,
  buildUrl,
  dishApi,
  familyApi,
  getApiClientConfig,
  handoverApi,
  mealPhotoApi,
  mealSlotApi,
  orderApi,
  request,
  type UploadableImageInput,
  type UploadMealPhotoInput,
} from './api-client';
import { todayCalendarDate, addDaysToCalendarDate } from './mock-data';

/**
 * 契约里没有「无返回体」这个类型，而 api-client 会把 204 当成异常。
 * DELETE 类接口（D5 / O5 / F7）在服务端很可能返回 204，所以这里把这一种错误吞掉。
 */
async function requestVoid(
  route: string,
  config: { method: 'PATCH' | 'DELETE' | 'POST'; body?: unknown },
): Promise<void> {
  try {
    await request(route, z.unknown(), config);
  } catch (error) {
    if (error instanceof ApiError && error.message === '服务端没有返回内容') {
      return;
    }
    throw error;
  }
}

// ------------------------------------------------------------------ 认证

// 注意：这里刻意不写 `: Promise<AuthSessionResponse>` 注解。api-client 的泛型同时匹配
// Zod 的输入/输出类型，手写注解会把 `pendingDeletion`（有 default 的字段）判成必填而报错，
// 让 TS 自己推出来的类型才是运行期真实形状。
export async function loginRemote(input: { email: string; password: string }) {
  return authApi.login(input);
}

export async function registerRemote(input: {
  email: string;
  password: string;
  nickname?: string;
}) {
  return authApi.register(input);
}

export async function appleLoginRemote(input: {
  identityToken: string;
  authorizationCode?: string;
  nickname?: string;
}) {
  return authApi.loginWithApple(input);
}

export async function meRemote(): Promise<{ user: AuthSessionResponse['user']; families: AuthSessionResponse['families'] }> {
  return authApi.me();
}

export async function refreshRemote(refreshToken: string): Promise<TokenPair> {
  return request(API_ROUTES.auth.refresh, TokenPairSchema, {
    method: 'POST',
    body: { refreshToken },
    anonymous: true,
    skipAuthRefresh: true,
  });
}

export async function updateProfileRemote(patch: {
  nickname?: string;
  avatarUrl?: string | null;
}): Promise<AuthSessionResponse['user']> {
  // A7：路径与 auth.me 相同，只是换成 PATCH；返回体契约未固化，按 /auth/me 的用户结构兜底
  const payload = await request(API_ROUTES.auth.me, z.unknown(), { method: 'PATCH', body: patch });
  const user = (payload as { user?: unknown }).user ?? payload;
  const parsed = AuthSessionResponseSchema.shape.user.safeParse(user);
  if (!parsed.success) {
    throw new ApiError('E1002', '资料保存成功，但返回的用户信息格式不对，请下拉刷新');
  }
  return parsed.data;
}

export async function requestAccountDeletionRemote(
  password?: string,
  reason?: string,
): Promise<{ deleteRequestedAt: string; scheduledPurgeAt: string; coolingOffDays: number }> {
  return api.post(API_ROUTES.auth.deleteRequest, DeleteAccountResponseSchema, {
    ...(password ? { password } : {}),
    ...(reason ? { reason } : {}),
  });
}

export async function cancelAccountDeletionRemote(): Promise<void> {
  await requestVoid(API_ROUTES.auth.cancelDelete, { method: 'POST' });
}

export async function logoutRemote(refreshToken: string | null): Promise<void> {
  await authApi.logout(refreshToken ?? undefined);
}

/** A10：忘记密码（发重置邮件） */
export async function passwordResetRemote(email: string): Promise<void> {
  await authApi.passwordReset(email);
}

/** A11：设置本人常驻忌口胶囊 + 自由备注（家庭内可见） */
export async function updateDietaryRemote(body: {
  dietaryAvoidTags: DietaryAvoidTag[];
  dietaryNote?: string | null;
}): Promise<AuthSessionResponse['user']> {
  const result = await authApi.dietary(body);
  return result.user;
}

// ------------------------------------------------------------------ 家庭

export async function listFamiliesRemote(): Promise<Family[]> {
  const result = await api.get(API_ROUTES.families.list, FamilyListResponseSchema);
  return result.families;
}

export async function createFamilyRemote(name: string): Promise<Family> {
  return familyApi.create(name);
}

export async function joinFamilyRemote(code: string): Promise<{
  family: Family;
  role: 'CHEF' | 'DINER';
}> {
  const result = await api.post(API_ROUTES.families.join, JoinFamilyResponseSchema, { code });
  return { family: result.family, role: result.role };
}

export async function listMembersRemote(familyId: string): Promise<FamilyMember[]> {
  const result = await api.get(API_ROUTES.families.members(familyId), FamilyMembersResponseSchema);
  return result.members;
}

export async function updateMemberRoleRemote(
  familyId: string,
  userId: string,
  role: 'CHEF' | 'DINER',
): Promise<FamilyMember> {
  const result = await api.patch(
    API_ROUTES.families.member(familyId, userId),
    FamilyMemberSchema,
    { role },
  );
  return result;
}

export async function removeMemberRemote(familyId: string, userId: string): Promise<void> {
  await requestVoid(API_ROUTES.families.member(familyId, userId), { method: 'DELETE' });
}

export async function leaveFamilyRemote(familyId: string): Promise<{
  familyDormant: boolean;
  transferredOwnerTo: string | null;
}> {
  const result = await api.post(API_ROUTES.families.leave(familyId), LeaveFamilyResponseSchema);
  return {
    familyDormant: result.familyDormant,
    transferredOwnerTo: result.transferredOwnerTo ?? null,
  };
}

export async function createInviteRemote(familyId: string): Promise<InviteCodeResponse> {
  return familyApi.createInviteCode(familyId);
}

// ------------------------------------------------------------------ 厨师交接 F9-F13

export async function listHandoversRemote(familyId: string): Promise<ChefHandoverListResponse> {
  return handoverApi.list(familyId);
}

export async function createHandoverRemote(
  familyId: string,
  body: { targetUserId: string; direction: HandoverDirection; message?: string },
): Promise<ChefHandoverRequest> {
  return handoverApi.create(familyId, body);
}

export async function acceptHandoverRemote(
  familyId: string,
  handoverId: string,
): Promise<{ request: ChefHandoverRequest; members: FamilyMember[]; currentChefUserId: string }> {
  return handoverApi.accept(familyId, handoverId);
}

export async function rejectHandoverRemote(
  familyId: string,
  handoverId: string,
  reason?: string,
): Promise<ChefHandoverRequest> {
  return handoverApi.reject(familyId, handoverId, reason ? { reason } : undefined);
}

export async function cancelHandoverRemote(
  familyId: string,
  handoverId: string,
): Promise<ChefHandoverRequest> {
  return handoverApi.cancel(familyId, handoverId);
}

/** O15 取消未完结订单 */
export async function cancelOrderRemote(
  familyId: string,
  orderId: string,
  reason?: string,
): Promise<MealOrder> {
  return orderApi.cancel(familyId, orderId, reason ? { reason } : undefined);
}

// ------------------------------------------------------------------ 菜库

export async function listDishesRemote(
  familyId: string,
  scope: DishScope = 'ALL',
): Promise<DishSummary[]> {
  // D1 默认 pageSize=20，菜库首页要一次看到全部，这里显式要 100（契约上限）。
  // scope 默认 ALL：一次把全家菜品拉到本地缓存，前端用 selectChefMenu / selectMyDishes
  // 精准切分——既省请求，也保证点餐页与我的菜库都能秒开（v1.1 单厨师制）。
  const result = await dishApi.list(familyId, { scope, pageSize: 100 });
  return result.items.map(withDishMealTypes);
}

/**
 * v2.2：老接口 / 老数据可能不带 `mealTypes`（或返回空数组）。
 * 在读入的唯一收口处统一补成默认午/晚餐，保证下游 `dishMatchesMealType` 永远拿到非空数组。
 */
function withDishMealTypes(dish: DishSummary): DishSummary {
  return { ...dish, mealTypes: normalizeDishMealTypes(dish.mealTypes) };
}

/** 详情与列表同口径：一份菜品只允许一套「适用餐次」，不靠页面各自兜底 */
function detailWithMealTypes(detail: DishDetail): DishDetail {
  return { ...detail, mealTypes: normalizeDishMealTypes(detail.mealTypes) };
}

export async function dishDetailRemote(familyId: string, dishId: string): Promise<DishDetail> {
  return detailWithMealTypes(await dishApi.detail(familyId, dishId));
}

export async function createDishRemote(
  familyId: string,
  body: unknown,
): Promise<DishDetail> {
  return detailWithMealTypes(await dishApi.create(familyId, body));
}

export async function updateDishRemote(
  familyId: string,
  dishId: string,
  body: unknown,
): Promise<DishDetail> {
  return detailWithMealTypes(await dishApi.update(familyId, dishId, body));
}

export async function deleteDishRemote(familyId: string, dishId: string): Promise<void> {
  // D5：软删除。路径与 dishes.detail 相同，换 DELETE
  await requestVoid(API_ROUTES.dishes.detail(familyId, dishId), { method: 'DELETE' });
}

/** D8：设置 / 取消「今日推荐」（仅大厨且仅自己名下菜品） */
export async function setDishFeaturedRemote(
  familyId: string,
  dishId: string,
  body: { featured: boolean; featuredNote?: string | null },
): Promise<DishSummary> {
  const result = await dishApi.featured(familyId, dishId, body);
  return withDishMealTypes(result.dish);
}

export interface UploadableImage {
  uri: string;
  mimeType?: string | null;
  fileName?: string | null;
}

/** 将服务端可能返回的相对路径（如 /uploads/...）规范为 React Native 可加载的绝对 URL。 */
export function resolveImageUrl(url: string | null | undefined): string | null {
  if (!url) {
    return null;
  }
  const trimmed = url.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (/^(https?:|file:|data:|content:)/i.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith('/')) {
    const base = getApiClientConfig().baseUrl.replace(/\/+$/, '');
    return `${base}${trimmed}`;
  }
  return trimmed;
}

async function uploadMultipartImage(
  route: string,
  image: UploadableImage,
  fallbackName: string,
): Promise<{ coverUrl: string; thumbUrl: string; hash: string }> {
  const { getAccessToken } = getApiClientConfig();
  const token = getAccessToken();
  const form = new FormData();
  // FormData 的组装（Web 上的 Blob 转换）统一在 api-client 里：
  // 之前这里直接 append `{ uri }` 对象，Web 端上传的封面全是裂图。
  await appendImageField(form, 'file', image as UploadableImageInput, fallbackName);

  const response = await fetch(buildUrl(route), {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: form,
  });

  const raw = await response.text();
  if (!response.ok) {
    throw new ApiError('E1002', '图片上传失败，请稍后再试');
  }
  const parsed = UploadImageResponseSchema.safeParse(JSON.parse(raw || '{}'));
  if (!parsed.success) {
    throw new ApiError('E1002', '图片上传成功，但返回地址格式不对');
  }
  return {
    coverUrl: resolveImageUrl(parsed.data.coverUrl) ?? parsed.data.coverUrl,
    thumbUrl: resolveImageUrl(parsed.data.thumbUrl) ?? parsed.data.thumbUrl,
    hash: parsed.data.hash,
  };
}

/** D7：菜品封面上传（大厨专属） */
export async function uploadDishImageRemote(
  familyId: string,
  image: UploadableImage,
): Promise<{ coverUrl: string; thumbUrl: string; hash: string }> {
  return uploadMultipartImage(
    API_ROUTES.dishes.uploads(familyId),
    image,
    `dish-${Date.now()}.jpg`,
  );
}

/** 个人头像上传（所有已登录成员含食客可用） */
export async function uploadAvatarRemote(
  image: UploadableImage,
): Promise<{ coverUrl: string; thumbUrl: string; hash: string }> {
  return uploadMultipartImage(
    API_ROUTES.auth.avatar,
    image,
    `avatar-${Date.now()}.jpg`,
  );
}

// ------------------------------------------------------------------ 点单与审批

/** O1 订单查询参数（与 shared 的 OrderQuerySchema 同形，页面只转传不改名） */
export interface OrderListQuery {
  date?: string;
  fromDate?: string;
  toDate?: string;
  mealType?: MealType;
  status?: MealOrder['status'];
  includeActive?: boolean;
}

export async function listOrdersRemote(
  familyId: string,
  query?: OrderListQuery,
): Promise<MealOrder[]> {
  // includeActive 在真接口是 query 参数：这里只把「确实要传」的字段发出去，避免发 undefined
  const remoteQuery: Parameters<typeof orderApi.list>[1] = {};
  if (query?.date) remoteQuery.date = query.date;
  if (query?.fromDate) remoteQuery.fromDate = query.fromDate;
  if (query?.toDate) remoteQuery.toDate = query.toDate;
  if (query?.mealType) remoteQuery.mealType = query.mealType;
  if (query?.status) remoteQuery.status = query.status;
  if (query?.includeActive) remoteQuery.includeActive = true;
  const result = await api.get(API_ROUTES.orders.list(familyId), OrderListResponseSchema, {
    query: remoteQuery,
  });
  return result.orders;
}

export async function orderDetailRemote(familyId: string, orderId: string): Promise<MealOrder> {
  return orderApi.detail(familyId, orderId);
}

// ------------------------------------------------------------------ 站内通知中心（v2.0 N1 / N2 / N3）

/**
 * N1：跨家庭按接收人倒序分页。
 * 不带 familyId 是刻意的——通知是「人的资产」，切家庭不该让消息消失。
 */
export async function listNotificationsRemote(query?: {
  cursor?: string;
  limit?: number;
  unreadOnly?: boolean;
  familyId?: string;
}): Promise<NotificationListResponse> {
  const normalized: Record<string, string | number | boolean> = {};
  if (query?.cursor) {
    normalized.cursor = query.cursor;
  }
  if (typeof query?.limit === 'number') {
    normalized.limit = query.limit;
  }
  if (query?.unreadOnly) {
    normalized.unreadOnly = true;
  }
  if (query?.familyId) {
    normalized.familyId = query.familyId;
  }
  return api.get(API_ROUTES.notifications.list, NotificationListResponseSchema, {
    query: normalized,
  });
}

/** N2：单条已读（幂等，响应带最新未读数） */
export async function markNotificationReadRemote(
  notificationId: string,
): Promise<MarkNotificationReadResponse> {
  return api.patch(
    API_ROUTES.notifications.read(notificationId),
    MarkNotificationReadResponseSchema,
    {},
  );
}

/** N3：全部已读（只作用于我自己，永远不碰别人的行） */
export async function markAllNotificationsReadRemote(): Promise<MarkAllNotificationsReadResponse> {
  return api.post(
    API_ROUTES.notifications.readAll,
    MarkAllNotificationsReadResponseSchema,
    {},
  );
}


// ------------------------------------------------------------------ 就餐确认（v1.8 O18 / O19）

/**
 * O18：拉某一天三餐的「是否回家吃饭」。
 * 不传 date 时后端默认今天；这里总是显式传，调用方看代码就知道拉的是哪天。
 */
export async function listMealAttendanceRemote(
  familyId: string,
  date?: string,
): Promise<{ date: string; slots: MealSlotAttendance[] }> {
  return api.get(API_ROUTES.orders.attendance(familyId), MealAttendanceListResponseSchema, {
    ...(date ? { query: { date } } : {}),
  });
}

/**
 * O19：食客表态本餐回家吃 / 不回。
 * v2.0 起响应额外带 `impact`（撤了几道菜 / 是否自动取消 / 是否保留菜），
 * 前端 Toast 必须用它而不是本地估算——估算和真实事务结果会打架。
 */
export async function setMealAttendanceRemote(
  familyId: string,
  body: {
    mealDate: string;
    mealType: MealType;
    status: 'DINING' | 'NOT_DINING';
    /** 切 DINING 时可一并定个人期望开饭时间；不传 = 保留原值 */
    expectedServeTime?: string | null;
  },
): Promise<{ slot: MealSlotAttendance; impact?: SetMealAttendanceImpact }> {
  // api 端点层没有 put 包装，这里直接用 request 指定方法（契约里就是 PUT）
  return request(API_ROUTES.orders.attendance(familyId), SetMealAttendanceResponseSchema, {
    method: 'PUT',
    body,
  });
}

/**
 * O20：只改「我个人的期望开饭时间」（不动是否回家）。
 * 传 null 表示清除期望——大厨开火后服务端会以 E4015 拒绝。
 */
export async function setServeTimeRemote(
  familyId: string,
  body: { mealDate: string; mealType: MealType; expectedServeTime: string | null },
): Promise<SetServeTimeResponse> {
  return request(API_ROUTES.orders.serveTime(familyId), SetServeTimeResponseSchema, {
    method: 'PUT',
    body,
  });
}

export async function createOrderRemote(
  familyId: string,
  body: {
    mealDate: string;
    mealType: MealType;
    note?: string | null;
    dinersCount?: number | null;
    expectedServeTime?: string | null;
    tasteTags?: string[];
    items: { dishId: string; quantity: number; remark?: string | null }[];
    wishes?: { dishName: string; remark?: string | null }[];
  },
): Promise<{
  orderId: string;
  status: MealOrder['status'];
  appendedToExisting: boolean;
  wishRequests: OrderWish[];
}> {
  const result = await api.post(
    API_ROUTES.orders.create(familyId),
    CreateOrAppendOrderResponseSchema,
    body,
  );
  return {
    orderId: result.orderId,
    status: result.status,
    appendedToExisting: result.appendedToExisting,
    // 契约里 wishRequests 是可选的（只回新增的那几条）；缺省当空数组，调用方不用判空
    wishRequests: result.wishRequests ?? [],
  };
}

/** O16 大厨回复心愿菜；响应体是整张订单 */
export async function replyOrderWishRemote(
  familyId: string,
  orderId: string,
  wishId: string,
  body: { status: 'ACCEPTED' | 'DECLINED'; replyNote?: string | null },
): Promise<MealOrder> {
  return orderApi.replyWish(familyId, orderId, wishId, body);
}

export async function updateOrderItemRemote(
  familyId: string,
  orderId: string,
  itemId: string,
  body: { quantity?: number; remark?: string | null },
): Promise<void> {
  await requestVoid(API_ROUTES.orders.item(familyId, orderId, itemId), {
    method: 'PATCH',
    body,
  });
}

export async function withdrawOrderItemRemote(
  familyId: string,
  orderId: string,
  itemId: string,
): Promise<void> {
  await requestVoid(API_ROUTES.orders.item(familyId, orderId, itemId), { method: 'DELETE' });
}

/**
 * O21 改订单留言（v2.0.1）：`PATCH /v1/families/:fid/orders/:orderId/note`。
 *
 * 响应形状未在契约里固定（只钉了请求体 `UpdateOrderNoteRequestSchema`），
 * 所以这里用 requestVoid 只认 2xx：真正的新留言由 store 先本地落盘再拉详情校正，
 * 不会因为服务端多包一层或少返回字段，把一次成功的修改判成失败。
 */
export async function updateOrderNoteRemote(
  familyId: string,
  orderId: string,
  note: string | null,
): Promise<void> {
  await requestVoid(API_ROUTES.orders.note(familyId, orderId), {
    method: 'PATCH',
    body: { note },
  });
}

export async function decideItemRemote(
  familyId: string,
  orderId: string,
  itemId: string,
  body: unknown,
): Promise<MealOrder> {
  await orderApi.decideItem(familyId, orderId, itemId, body);
  return orderApi.detail(familyId, orderId);
}

export async function lockOrderRemote(familyId: string, orderId: string): Promise<MealOrder> {
  return orderApi.lock(familyId, orderId);
}

export async function unlockOrderRemote(familyId: string, orderId: string): Promise<MealOrder> {
  return request(API_ROUTES.orders.unlock(familyId, orderId), MealOrderSchema, {
    method: 'POST',
  });
}

export async function approveOrderRemote(
  familyId: string,
  orderId: string,
): Promise<{ orderId: string; approvedAt: string }> {
  const result = await api.post(
    API_ROUTES.orders.approve(familyId, orderId),
    ApproveOrderResponseSchema,
  );
  return { orderId: result.orderId, approvedAt: result.approvedAt };
}

export async function completeOrderRemote(familyId: string, orderId: string): Promise<MealOrder> {
  return orderApi.complete(familyId, orderId);
}

export async function shoppingListRemote(
  familyId: string,
  orderId: string,
): Promise<ShoppingListResponse> {
  return orderApi.shoppingList(familyId, orderId);
}

export async function toggleShoppingItemRemote(
  familyId: string,
  orderId: string,
  itemId: string,
  patch: { isBought?: boolean; isPantryStaple?: boolean },
): Promise<void> {
  await orderApi.toggleShoppingItem(familyId, orderId, itemId, patch);
}

export async function addManualShoppingItemRemote(
  familyId: string,
  orderId: string,
  body: { name: string; displayText: string; category: string },
): Promise<void> {
  await api.post(API_ROUTES.orders.shoppingListItems(familyId, orderId), ShoppingListItemSchema, body);
}

export async function createReviewRemote(
  familyId: string,
  orderId: string,
  body: {
    dishId: string;
    /** v1.5 三档评价：优 / 良 / 中 */
    rating?: ReviewRating;
    reaction?: ReviewReaction;
    quickTags?: string[];
    content?: string;
  },
): Promise<void> {
  await requestVoid(API_ROUTES.orders.reviews(familyId, orderId), { method: 'POST', body });
}

/**
 * O17 一键接单开火。
 * 响应体自带整张订单（`order`）+ 三个分类的清单条数，store 只靠它就能把看板刷新，
 * 不需要再打一次 O3；买菜清单本身仍需 GET O11（响应里只有 summary 没有明细）。
 */
export async function fastApproveOrderRemote(
  familyId: string,
  orderId: string,
  acceptPendingWishes?: boolean,
): Promise<FastApproveOrderResponse> {
  return orderApi.fastApprove(
    familyId,
    orderId,
    acceptPendingWishes === undefined ? undefined : { acceptPendingWishes },
  );
}

// ------------------------------------------------------------------ 餐次计划（v2.4 O22–O25）

/** O22：按单日或区间读餐次计划（外出 / 访客）。 */
export async function listMealSlotSettingsRemote(
  familyId: string,
  query: { date?: string; fromDate?: string; toDate?: string },
): Promise<MealSlotSetting[]> {
  const result = await mealSlotApi.list(familyId, query);
  return result.settings;
}

/** O23：单餐次 upsert。响应带回被取消的订单 id（无则 null），供 Toast 说清楚。 */
export async function updateMealSlotSettingRemote(
  familyId: string,
  body: {
    mealDate: string;
    mealType: MealType;
    dineOut?: boolean;
    venueName?: string | null;
    dineOutNote?: string | null;
    guestCount?: number;
    confirmCancelExisting?: boolean;
  },
): Promise<{ setting: MealSlotSetting; cancelledOrderId: string | null }> {
  return mealSlotApi.update(familyId, body);
}

/** O24：批量外出（部分成功，非原子），逐餐次返回结果。 */
export async function bulkDineOutRemote(
  familyId: string,
  body: {
    mealDate: string;
    mealTypes?: MealType[];
    venueName?: string | null;
    dineOutNote?: string | null;
    confirmCancelExisting?: boolean;
  },
): Promise<BulkDineOutResponse> {
  return mealSlotApi.bulkDineOut(familyId, body);
}

/** O25：任意家庭成员补记外出备注（允许餐次结束后补记）。 */
export async function updateDineOutNoteRemote(
  familyId: string,
  body: { mealDate: string; mealType: MealType; dineOutNote: string | null },
): Promise<MealSlotSetting> {
  const result = await mealSlotApi.updateDineOutNote(familyId, body);
  return result.setting;
}

// ------------------------------------------------------------------ 餐桌实拍（v2.4 Wave B O26–O29）

/**
 * 把三档图片地址归一成可直接加载的绝对地址。
 * 开发环境服务端会回 `/uploads/...` 相对路径，直接丢给 `<Image>` 会全屏空白。
 */
/**
 * 照片地址归一（导出：WS 下发与本地缓存同样会拿到相对路径）。
 *
 * WS 的 `MEAL_PHOTO_ADDED` 走的是推送通道，**不经过** `remote.*` 的任何请求函数，
 * 所以只在这里归一是不够的：store 收到推送后必须自己再调一次 `resolveMealPhotoUrls`，
 * 否则开发态缩略图是 `/uploads/...` 相对路径，`<Image>` 直接裂图。
 */
export function resolveMealPhotoUrls(photo: MealPhoto): MealPhoto {
  return {
    ...photo,
    coverUrl: resolveImageUrl(photo.coverUrl) ?? photo.coverUrl,
    thumbUrl: resolveImageUrl(photo.thumbUrl) ?? photo.thumbUrl,
    originalUrl: resolveImageUrl(photo.originalUrl) ?? photo.originalUrl,
  };
}

/** O26：上传一张出锅实拍（multipart；Mock 下由 transport 按同一套规则落本地记录） */
export async function uploadMealPhotoRemote(
  familyId: string,
  input: UploadMealPhotoInput,
): Promise<MealPhoto> {
  const result = await mealPhotoApi.upload(familyId, input);
  return resolveMealPhotoUrls(result.photo);
}

/** O27：按餐次或日期区间读餐桌相册 */
export async function listMealPhotosRemote(
  familyId: string,
  query: { mealDate?: string; mealType?: MealType; fromDate?: string; toDate?: string },
): Promise<MealPhoto[]> {
  const result = await mealPhotoApi.list(familyId, query);
  return result.photos.map(resolveMealPhotoUrls);
}

/** O28：删除照片（仅上传者或大厨） */
export async function deleteMealPhotoRemote(
  familyId: string,
  photoId: string,
): Promise<void> {
  await mealPhotoApi.remove(familyId, photoId);
}

/** O29：把照片设为关联菜品的新封面 */
export async function setMealPhotoAsDishCoverRemote(
  familyId: string,
  photoId: string,
): Promise<{ dishId: string; coverUrl: string }> {
  const result = await mealPhotoApi.setDishCover(familyId, photoId);
  return { dishId: result.dishId, coverUrl: resolveImageUrl(result.coverUrl) ?? result.coverUrl };
}

/** 一次性把「家庭 → 菜库 → 订单 → 清单 → 交接」全量拉回来（登录成功 / 冷启动 / WS 断线重连后校正） */
export interface RemoteWorkspace {
  families: Family[];
  members: FamilyMember[];
  dishes: DishSummary[];
  orders: MealOrder[];
  shoppingLists: ShoppingListResponse[];
  /** 当前 PENDING 交接（无则为 null） */
  pendingHandover: ChefHandoverRequest | null;
  handoverHistory: ChefHandoverRequest[];
  /** v1.8：今天 + 明天的三餐出勤表（拉不到时为空数组，不阻断整页） */
  attendance: MealSlotAttendance[];
  /**
   * v2.4 O22：今天 + 明天的餐次计划（外出 / 访客）。
   * 拉不到时为空数组——此时页面会用 O18 slot 上的同名字段兜底，不是死路。
   */
  mealSlotSettings: MealSlotSetting[];
}

export async function loadWorkspaceRemote(familyId: string): Promise<RemoteWorkspace> {
  // v1.5：默认只拉「当天 + 进行中」的餐次。历史订单去「餐次记录」按日期区间杬需查，
  // 不然一个用了半年的家庭每次冷启动都要拖几百单回来，首屏还特别慢。
  const [families, members, dishes, orders, handovers, mealSlotSettings] = await Promise.all([
    listFamiliesRemote(),
    listMembersRemote(familyId),
    listDishesRemote(familyId, 'ALL'),
    listOrdersRemote(familyId, {
      date: todayCalendarDate(),
      includeActive: true,
    }),
    // 交接列表拉不到不该阻断整页（老版本后端没有 F9 时也能正常用菜库与点单）
    handoverApi.list(familyId).catch(() => null),
    /**
     * v2.4 P1-2：冷启动 / 跨设备时「外出 / 有客」必须一进来就正确。
     * 只看出勤 slot 不够稳（老版本后端 / 竞态下可能没有这几个字段），
     * 所以与工作区并行拉一次 O22；失败静默降级，绝不能拖慢或卡死首屏。
     */
    listMealSlotSettingsRemote(familyId, {
      fromDate: todayCalendarDate(),
      toDate: addDaysToCalendarDate(todayCalendarDate(), 1),
    }).catch(() => [] as MealSlotSetting[]),
  ]);

  // v1.8：今天与明天的出勤一起拉。三餐看板要能滑到明天，出勤不能等用户滑过去才现拉；
  // 后端没有这个接口时（老版本）返回空数组，页面用「未确认」兑底。
  const attendance = (
    await Promise.all(
      [todayCalendarDate(), addDaysToCalendarDate(todayCalendarDate(), 1)].map((date) =>
        listMealAttendanceRemote(familyId, date).catch(() => null),
      ),
    )
  )
    .filter((result): result is { date: string; slots: MealSlotAttendance[] } => result !== null)
    .flatMap((result) => result.slots);

  // 只有已开火的餐次才有采购清单，按需并发拉，失败不阻断整页（清单可稍后重进）
  const approved = orders.filter((order) => order.status === 'APPROVED');
  const shoppingLists = (
    await Promise.all(
      approved.map((order) =>
        shoppingListRemote(familyId, order.id).catch(() => null),
      ),
    )
  ).filter((list): list is ShoppingListResponse => list !== null);

  return {
    families,
    members,
    dishes,
    orders,
    shoppingLists,
    pendingHandover: handovers?.pending ?? null,
    handoverHistory: handovers?.history ?? [],
    attendance,
    mealSlotSettings,
  };
}
