/**
 * 类型安全 API Client。
 *
 * 三个设计目标：
 *  1) 全部走 @eatzy/shared 的 API_ROUTES + Zod 契约，路由/字段改名立刻编译报错；
 *  2) EXPO_PUBLIC_USE_MOCK !== 'false' 时默认 Mock：Wave 3 写页面时不需要后端起来；
 *  3) 401 静默刷新（并发去重）+ Bearer 注入，Wave 4 切真接口只改 EXPO_PUBLIC_API_URL。
 */
import { Platform } from 'react-native';
import {
  API_ROUTES,
  ApiErrorResponseSchema,
  CreateMealPhotoResponseSchema,
  DeleteMealPhotoResponseSchema,
  ERROR_CODES,
  ERROR_HTTP_STATUS,
  ERROR_MESSAGES,
  AuthMeResponseSchema,
  AuthSessionResponseSchema,
  AcceptHandoverResponseSchema,
  ChefHandoverListResponseSchema,
  ChefHandoverRequestSchema,
  DishDetailSchema,
  DishListResponseSchema,
  DishReviewsResponseSchema,
  FamilyListResponseSchema,
  FamilyMemberSchema,
  FamilyMembersResponseSchema,
  FamilySchema,
  InviteCodeResponseSchema,
  JoinFamilyResponseSchema,
  LeaveFamilyResponseSchema,
  MealOrderSchema,
  MealPhotoListResponseSchema,
  MealSlotSettingSchema,
  MealSlotSettingsResponseSchema,
  SetMealPhotoAsDishCoverResponseSchema,
  UpdateMealSlotSettingResponseSchema,
  BulkDineOutResponseSchema,
  UpdateDineOutNoteResponseSchema,
  DietaryProfileResponseSchema,
  SetDishFeaturedResponseSchema,
  OrderItemSchema,
  OrderListResponseSchema,
  CreateOrAppendOrderResponseSchema,
  ApproveOrderResponseSchema,
  FastApproveOrderResponseSchema,
  ShoppingListResponseSchema,
  ShoppingListItemSchema,
  TokenPairSchema,
  type ApiErrorResponse,
  type ChefHandoverRequest,
  type DietaryAvoidTag,
  type DishScope,
  type ErrorCode,
  type InviteCodeResponse,
  type MealType,
  type ReviewReaction,
  type TokenPair,
} from '@eatzy/shared';
import { z } from 'zod';

import { EXPO_PUBLIC_API_URL, USE_MOCK_BY_DEFAULT } from './env';
import { createMockTransport } from './mock-transport';

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

/**
 * 校验用 schema 的入参类型。
 *
 * 不能用 `z.ZodType<T>`：v1.2 起 shared 的 MealOrderSchema 里有 `z.array(...).default([])`，
 * 这类 ZodDefault 的 input 与 output 类型不同（tasteTags 输入可省、输出必填），
 * 而 `z.ZodType<T>` 只有一个泛型位，会把它强行当成 input=output，
 * 导致「z.infer 出来的 MealOrder」和「经过 schema 解析的 MealOrder」变成两个互不兼容的类型。
 * 用 unknown 接 schema，靠返回值 `z.infer<S>` 保留精度。
 */
export type AnySchema<T> = z.ZodType<T, z.ZodTypeDef, unknown>;

export type QueryValue = string | number | boolean | null | undefined;

export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

export interface ApiRequestConfig {
  method?: HttpMethod;
  body?: unknown;
  query?: Record<string, QueryValue>;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** 单次请求超时毫秒数，默认 15000ms；传 0 或负数可关闭超时 */
  timeoutMs?: number;
  /** 登录/注册类接口不携带 Bearer，也不触发 401 刷新 */
  anonymous?: boolean;
  /** refresh 接口自身使用，避免递归刷新 */
  skipAuthRefresh?: boolean;
}

/** Mock 模式下被请求的路由，业务层不感知 */
export interface MockRequest {
  method: HttpMethod;
  route: string;
  body: unknown;
  query: Record<string, QueryValue>;
}

export type MockTransport = (request: MockRequest) => Promise<unknown>;

export interface ApiClientConfig {
  baseUrl: string;
  useMock: boolean;
  mockTransport: MockTransport | null;
  getAccessToken: () => string | null;
  getRefreshToken: () => string | null;
  onTokensRefreshed: (tokens: TokenPair) => void;
  onSessionExpired: () => void;
  onUnauthorized?: () => void;
}

const config: ApiClientConfig = {
  baseUrl: EXPO_PUBLIC_API_URL.replace(/\/+$/, ''),
  useMock: USE_MOCK_BY_DEFAULT,
  // 默认就接上 Mock：没有后端时端点层也能跑通，Wave 4 设 EXPO_PUBLIC_USE_MOCK=false 即切真接口
  mockTransport: USE_MOCK_BY_DEFAULT ? createMockTransport() : null,
  getAccessToken: () => null,
  getRefreshToken: () => null,
  onTokensRefreshed: () => undefined,
  onSessionExpired: () => undefined,
  onUnauthorized: () => undefined,
};

export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(code: ErrorCode, message?: string, status?: number, details?: Record<string, unknown>) {
    super(message && message.trim().length > 0 ? message : ERROR_MESSAGES[code]);
    this.name = 'ApiError';
    this.code = code;
    this.status = status ?? ERROR_HTTP_STATUS[code];
    this.details = details;
  }

  /** 直接给 UI 用的人话（服务端 message 优先，缺省用共享错误码文案） */
  get friendly(): string {
    return this.message.length > 0 ? this.message : ERROR_MESSAGES[this.code];
  }

  toJSON(): ApiErrorResponse {
    return { code: this.code, message: this.message, details: this.details };
  }
}

/** 启动时由 store 注入取 token / 刷 token / 掉登录的分支，避免 client 反向依赖 store */
export function configureApiClient(patch: Partial<ApiClientConfig>): void {
  if (patch.baseUrl !== undefined) {
    config.baseUrl = patch.baseUrl.replace(/\/+$/, '');
  }
  if (patch.useMock !== undefined) {
    config.useMock = patch.useMock;
  }
  if (patch.mockTransport !== undefined) {
    config.mockTransport = patch.mockTransport;
  }
  if (patch.getAccessToken) {
    config.getAccessToken = patch.getAccessToken;
  }
  if (patch.getRefreshToken) {
    config.getRefreshToken = patch.getRefreshToken;
  }
  if (patch.onTokensRefreshed) {
    config.onTokensRefreshed = patch.onTokensRefreshed;
  }
  if (patch.onSessionExpired) {
    config.onSessionExpired = patch.onSessionExpired;
  }
  if (patch.onUnauthorized) {
    config.onUnauthorized = patch.onUnauthorized;
  }
}

export function getApiClientConfig(): Readonly<ApiClientConfig> {
  return config;
}

export function isMockMode(): boolean {
  return config.useMock;
}

export function setMockTransport(transport: MockTransport | null): void {
  config.mockTransport = transport;
}

export function buildUrl(route: string, query?: Record<string, QueryValue>): string {
  const search = Object.entries(query ?? {})
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&');
  const path = `${config.baseUrl}${route}`;
  return search.length > 0 ? `${path}?${search}` : path;
}

function parseError(status: number, raw: string): ApiError {
  if (raw.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(raw);
      const result = ApiErrorResponseSchema.safeParse(parsed);
      if (result.success) {
        return new ApiError(
          result.data.code,
          result.data.message,
          status,
          result.data.details as Record<string, unknown> | undefined,
        );
      }
    } catch {
      // 非 JSON 的错误体（网关 HTML 等）走下方兜底
    }
  }
  const fallbackCode: ErrorCode =
    status === 401 ? ERROR_CODES.AUTH_UNAUTHORIZED : ERROR_CODES.INTERNAL_ERROR;
  return new ApiError(fallbackCode, ERROR_MESSAGES[fallbackCode], status);
}

let refreshInFlight: Promise<TokenPair | null> | null = null;

async function refreshTokens(): Promise<TokenPair | null> {
  if (refreshInFlight) {
    return refreshInFlight;
  }
  const refreshToken = config.getRefreshToken();
  if (!refreshToken) {
    config.onSessionExpired();
    return null;
  }
  refreshInFlight = (async () => {
    try {
      const pair = await performRequest<TokenPair>(
        API_ROUTES.auth.refresh,
        { method: 'POST', body: { refreshToken }, anonymous: true, skipAuthRefresh: true },
        TokenPairSchema,
        false,
      );
      config.onTokensRefreshed(pair);
      return pair;
    } catch {
      config.onSessionExpired();
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

async function performRequest<T>(
  route: string,
  requestConfig: ApiRequestConfig,
  schema: AnySchema<T>,
  allowRefresh: boolean,
  isRetry = false,
): Promise<T> {
  const method = requestConfig.method ?? 'GET';
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...requestConfig.headers,
  };
  if (requestConfig.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const accessToken = requestConfig.anonymous ? null : config.getAccessToken();
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const timeoutMs = requestConfig.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const controller = new AbortController();
  const callerSignal = requestConfig.signal;
  let timedOut = false;

  const onCallerAbort = () => {
    controller.abort();
  };
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort();
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  if (timeoutMs > 0) {
    timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
  }
  const cleanup = () => {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
    if (callerSignal) {
      callerSignal.removeEventListener('abort', onCallerAbort);
    }
  };

  let response: Response;
  let raw: string;
  try {
    try {
      response = await fetch(buildUrl(route, requestConfig.query), {
        method,
        headers,
        body: requestConfig.body === undefined ? undefined : JSON.stringify(requestConfig.body),
        signal: controller.signal,
      });
    } catch {
      if (timedOut) {
        throw new ApiError(ERROR_CODES.INTERNAL_ERROR, '请求超时了，检查一下网络再试', 0);
      }
      if (callerSignal?.aborted) {
        throw new ApiError(ERROR_CODES.INTERNAL_ERROR, '请求已取消', 0);
      }
      throw new ApiError(ERROR_CODES.INTERNAL_ERROR, '网络不太好，稍后再试一次', 0);
    }

    // 401 静默刷新：只重试一次，且 refresh 请求自身不再触发刷新
    if (
      response.status === 401 &&
      allowRefresh &&
      !requestConfig.skipAuthRefresh &&
      !requestConfig.anonymous &&
      !isRetry
    ) {
      cleanup();
      config.onUnauthorized?.();
      const refreshed = await refreshTokens();
      if (refreshed) {
        return performRequest(route, requestConfig, schema, false, true);
      }
    }

    try {
      raw = await response.text();
    } catch {
      if (timedOut) {
        throw new ApiError(ERROR_CODES.INTERNAL_ERROR, '请求超时了，检查一下网络再试', 0);
      }
      if (callerSignal?.aborted) {
        throw new ApiError(ERROR_CODES.INTERNAL_ERROR, '请求已取消', 0);
      }
      throw new ApiError(ERROR_CODES.INTERNAL_ERROR, '读取响应失败，稍后再试一次', 0);
    }
  } finally {
    cleanup();
  }
  if (!response.ok) {
    throw parseError(response.status, raw);
  }
  if (raw.trim().length === 0) {
    throw new ApiError(ERROR_CODES.INTERNAL_ERROR, '服务端没有返回内容');
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new ApiError(ERROR_CODES.INTERNAL_ERROR, '服务端返回格式异常');
  }

  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    throw new ApiError(ERROR_CODES.INTERNAL_ERROR, '服务端返回数据与约定不一致', response.status, {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

/** 通用请求：Mock 模式直接交给注入的 transport，真机模式走 fetch */
export async function request<T>(
  route: string,
  schema: AnySchema<T>,
  requestConfig: ApiRequestConfig = {},
): Promise<T> {
  if (config.useMock) {
    if (!config.mockTransport) {
      throw new ApiError(ERROR_CODES.INTERNAL_ERROR, 'Mock 模式还没接上数据源，请稍后再试');
    }
    let payload: unknown;
    try {
      payload = await config.mockTransport({
        method: requestConfig.method ?? 'GET',
        route,
        body: requestConfig.body ?? null,
        query: requestConfig.query ?? {},
      });
    } catch (error) {
      // Mock 也要走与真接口一致的失败路径：transport 抛出的错误码原样转成 ApiError
      const carried = error as { code?: ErrorCode; message?: string };
      if (carried.code) {
        throw new ApiError(carried.code, carried.message);
      }
      throw error;
    }
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new ApiError(ERROR_CODES.INTERNAL_ERROR, 'Mock 数据与契约不一致', 200, {
        issues: parsed.error.issues,
        route,
      });
    }
    return parsed.data;
  }
  return performRequest(route, requestConfig, schema, true);
}

/** 上传图片的本地句柄（`image-picker.ts` 的产物，只需这三个字段） */
export interface UploadableImageInput {
  uri: string;
  mimeType?: string | null;
  fileName?: string | null;
}

/**
 * 把本地图片安全地塞进 FormData（菜品封面 / 头像 / 餐桌实拍共用）。
 *
 * 为什么要分支：Web 的 `FormData.append` 只认 `Blob` / `File`，把 `{ uri, name, type }`
 * 这个对象直接 append 会被 String 成 `"[object Object]"`，服务端收到一个坏文件却回 2xx——
 * 表现就是「提示上传成功、图片是裂的」。所以 Web 先用 fetch 把 `blob:` / `data:` 读成真 Blob；
 * 原生端（iOS/Android）仍然必须走 `{ uri, name, type }` 三元组，fetch 不认识 file:// 的局部路径。
 */
export async function appendImageField(
  form: FormData,
  field: string,
  image: UploadableImageInput,
  fallbackName: string,
): Promise<void> {
  const name = image.fileName ?? fallbackName;
  if (Platform.OS === 'web') {
    const response = await fetch(image.uri);
    /**
     * P3-8：`blob:` / `data:` 读取失败时（大图被浏览器回收、跨域被拦）必须显式报错。
     * 不判 `ok` 的话会拿到一个 0 字节的 Blob 照常 append，服务端回 2xx，
     * 用户看到「上传成功」但菜品封面永远是裂图。
     */
    if (!response.ok) {
      throw new ApiError(ERROR_CODES.INTERNAL_ERROR, '这张图读不出来，换一张试试');
    }
    const blob = await response.blob();
    // RN 的 FormData 类型只声了两个参数（没有 filename），但 Web 运行时支持第三个；
    // 不传 filename 服务端会拿到一个没有扩展名的文件。
    (
      form as unknown as {
        append: (field: string, value: Blob, fileName?: string) => void;
      }
    ).append(field, blob, name);
    return;
  }
  form.append(field, {
    uri: image.uri,
    name,
    type: image.mimeType ?? 'image/jpeg',
  } as unknown as Blob);
}

/**
 * multipart 上传（不能走 `request()`：它会把 body JSON.stringify，FormData 会被拍成 `{}`）。
 * 与 `performRequest` 保持同一套失败语义：非 2xx 用服务端 error body 还原 ApiError，
 * 这样 E4022 / E4025 这类业务错误码能原样冒到页面上。
 *
 * P2-1：401 也要能静默续期。上传走独立通道（不走 `performRequest`），
 * 早期实现漏了刷新，token 刚好过期的瞬间「拍照补传」直接回「登录已失效」，
 * 用户被迫重登才能传一张图。这里复用同一份 `refreshTokens()`（并发会合并成一次请求）。
 * P3-7：加 30s `AbortController` 超时——弱网下 fetch 会挂到系统默认超时（iOS 60s+），
 * 浮层一直转圈比报错更让人困惑。
 */
const MULTIPART_TIMEOUT_MS = 30_000;

export async function postMultipart<T>(
  route: string,
  form: FormData,
  schema: AnySchema<T>,
  isRetry = false,
): Promise<T> {
  const token = config.getAccessToken();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), MULTIPART_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(buildUrl(route), {
      method: 'POST',
      // 不要手写 Content-Type：boundary 必须由运行时自己生成
      headers: {
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: form,
      signal: controller.signal,
    });
  } catch {
    throw new ApiError(
      ERROR_CODES.INTERNAL_ERROR,
      controller.signal.aborted
        ? '图片上传超时了，换个网络再试一次'
        : '网络不太好，图片没传上去',
      0,
    );
  } finally {
    clearTimeout(timeout);
  }

  // 401 静默刷新：与 `performRequest` 同一口径，只重试一次
  if (response.status === 401 && !isRetry) {
    config.onUnauthorized?.();
    const refreshed = await refreshTokens();
    if (refreshed) {
      return postMultipart(route, form, schema, true);
    }
  }

  const raw = await response.text();
  if (!response.ok) {
    throw parseError(response.status, raw);
  }
  if (raw.trim().length === 0) {
    throw new ApiError(ERROR_CODES.INTERNAL_ERROR, '服务端没有返回内容');
  }
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new ApiError(ERROR_CODES.INTERNAL_ERROR, '服务端返回格式异常');
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    throw new ApiError(ERROR_CODES.INTERNAL_ERROR, '服务端返回数据与约定不一致', response.status, {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

export const api = {
  get: <T>(route: string, schema: AnySchema<T>, requestConfig?: Omit<ApiRequestConfig, 'method'>) =>
    request(route, schema, { ...requestConfig, method: 'GET' }),
  post: <T>(
    route: string,
    schema: AnySchema<T>,
    body?: unknown,
    requestConfig?: Omit<ApiRequestConfig, 'method' | 'body'>,
  ) => request(route, schema, { ...requestConfig, method: 'POST', body }),
  patch: <T>(
    route: string,
    schema: AnySchema<T>,
    body?: unknown,
    requestConfig?: Omit<ApiRequestConfig, 'method' | 'body'>,
  ) => request(route, schema, { ...requestConfig, method: 'PATCH', body }),
  // v2.4：A11 / D8 / O23 契约里是 PUT，没有 put 包装会让调用处各自写 request(...)
  put: <T>(
    route: string,
    schema: AnySchema<T>,
    body?: unknown,
    requestConfig?: Omit<ApiRequestConfig, 'method' | 'body'>,
  ) => request(route, schema, { ...requestConfig, method: 'PUT', body }),
  delete: <T>(
    route: string,
    schema: AnySchema<T>,
    requestConfig?: Omit<ApiRequestConfig, 'method'>,
  ) => request(route, schema, { ...requestConfig, method: 'DELETE' }),
};

/**
 * 端点层：只收录 @eatzy/shared 已固化响应契约的接口。
 * 契约里未定义响应的接口（如 O4 改单项数量）统一用 request<unknown> 调，避免我在这里编造字段。
 */
export const authApi = {
  register: (body: {
    email: string;
    password: string;
    nickname?: string;
    deviceName?: string;
  }) =>
    api.post(API_ROUTES.auth.register, AuthSessionResponseSchema, body, { anonymous: true }),
  login: (body: { email: string; password: string; deviceName?: string }) =>
    api.post(API_ROUTES.auth.login, AuthSessionResponseSchema, body, { anonymous: true }),
  loginWithApple: (body: {
    identityToken: string;
    authorizationCode?: string;
    nickname?: string;
    deviceName?: string;
  }) => api.post(API_ROUTES.auth.loginApple, AuthSessionResponseSchema, body, { anonymous: true }),
  me: () => api.get(API_ROUTES.auth.me, AuthMeResponseSchema),
  logout: (refreshToken?: string) =>
    request(API_ROUTES.auth.logout, z.unknown(), { method: 'POST', body: { refreshToken } }),
  passwordReset: (email: string) =>
    request(API_ROUTES.auth.passwordReset, z.unknown(), { method: 'POST', body: { email }, anonymous: true }),
  /** A11 设置本人常驻忌口胶囊 + 备注（家庭内可见） */
  dietary: (body: { dietaryAvoidTags: DietaryAvoidTag[]; dietaryNote?: string | null }) =>
    api.put(API_ROUTES.auth.dietary, DietaryProfileResponseSchema, body),
};

export const familyApi = {
  list: () => api.get(API_ROUTES.families.list, FamilyListResponseSchema),
  create: (name: string) => api.post(API_ROUTES.families.create, FamilySchema, { name }),
  join: (code: string) => api.post(API_ROUTES.families.join, JoinFamilyResponseSchema, { code }),
  createInviteCode: (familyId: string) =>
    api.post<InviteCodeResponse>(API_ROUTES.families.inviteCodes(familyId), InviteCodeResponseSchema, {
      maxUses: 20,
      expiresInDays: 30,
      revokePrevious: true,
    }),
  members: (familyId: string) =>
    api.get(API_ROUTES.families.members(familyId), FamilyMembersResponseSchema),
  /** F6 在 v1.1 已废弃（后端固定 E2013），保留函数只为旧调用点能编译 */
  updateMemberRole: (familyId: string, userId: string, role: 'CHEF' | 'DINER') =>
    api.patch(API_ROUTES.families.member(familyId, userId), FamilyMemberSchema, { role }),
  leave: (familyId: string) =>
    api.post(API_ROUTES.families.leave(familyId), LeaveFamilyResponseSchema),
};

/** F9~F13 厨师交接（v1.1 单厨师制唯一的换角色路径） */
export const handoverApi = {
  list: (familyId: string, query?: { status?: string; limit?: number }) =>
    api.get(API_ROUTES.handovers.list(familyId), ChefHandoverListResponseSchema, { query }),
  create: (
    familyId: string,
    body: { targetUserId: string; direction: 'CHEF_INVITE' | 'DINER_APPLY'; message?: string },
  ) => api.post<ChefHandoverRequest>(API_ROUTES.handovers.create(familyId), ChefHandoverRequestSchema, body),
  accept: (familyId: string, handoverId: string) =>
    api.post(API_ROUTES.handovers.accept(familyId, handoverId), AcceptHandoverResponseSchema),
  reject: (familyId: string, handoverId: string, body?: { reason?: string }) =>
    api.post<ChefHandoverRequest>(
      API_ROUTES.handovers.reject(familyId, handoverId),
      ChefHandoverRequestSchema,
      body ?? {},
    ),
  cancel: (familyId: string, handoverId: string) =>
    api.post<ChefHandoverRequest>(
      API_ROUTES.handovers.cancel(familyId, handoverId),
      ChefHandoverRequestSchema,
    ),
};

export const dishApi = {
  list: (
    familyId: string,
    query?: {
      scope?: DishScope;
      category?: string;
      /** v2.2：按餐次筛菜单（BREAKFAST / LUNCH / DINNER） */
      mealType?: MealType;
      status?: string;
      q?: string;
      pageSize?: number;
    },
  ) => api.get(API_ROUTES.dishes.list(familyId), DishListResponseSchema, { query }),
  create: (familyId: string, body: unknown) =>
    api.post(API_ROUTES.dishes.create(familyId), DishDetailSchema, body),
  detail: (familyId: string, dishId: string) =>
    api.get(API_ROUTES.dishes.detail(familyId, dishId), DishDetailSchema),
  update: (familyId: string, dishId: string, body: unknown) =>
    api.patch(API_ROUTES.dishes.detail(familyId, dishId), DishDetailSchema, body),
  reviews: (familyId: string, dishId: string) =>
    api.get(API_ROUTES.dishes.reviews(familyId, dishId), DishReviewsResponseSchema),
  /** D8 设置 / 取消「今日推荐」（仅大厨且仅自己名下菜品） */
  featured: (familyId: string, dishId: string, body: { featured: boolean; featuredNote?: string | null }) =>
    api.put(API_ROUTES.dishes.featured(familyId, dishId), SetDishFeaturedResponseSchema, body),
};

export const orderApi = {
  /**
   * O1 订单列表：支持单日 / 区间 / 餐次 / 状态过滤。
   * v1.5 起默认只拉当天，不再一上来把所有历史单全量拉回手机。
   */
  list: (
    familyId: string,
    query?: {
      date?: string;
      fromDate?: string;
      toDate?: string;
      mealType?: string;
      status?: string;
      includeActive?: boolean;
    },
  ) => api.get(API_ROUTES.orders.list(familyId), OrderListResponseSchema, { query }),
  createOrAppend: (familyId: string, body: unknown) =>
    api.post(API_ROUTES.orders.create(familyId), CreateOrAppendOrderResponseSchema, body),
  detail: (familyId: string, orderId: string) =>
    api.get(API_ROUTES.orders.detail(familyId, orderId), MealOrderSchema),
  decideItem: (familyId: string, orderId: string, itemId: string, body: unknown) =>
    api.post(API_ROUTES.orders.itemDecision(familyId, orderId, itemId), OrderItemSchema, body),
  lock: (familyId: string, orderId: string) =>
    api.post(API_ROUTES.orders.lock(familyId, orderId), MealOrderSchema),
  approve: (familyId: string, orderId: string) =>
    api.post(API_ROUTES.orders.approve(familyId, orderId), ApproveOrderResponseSchema),
  complete: (familyId: string, orderId: string) =>
    api.post(API_ROUTES.orders.complete(familyId, orderId), MealOrderSchema),
  shoppingList: (familyId: string, orderId: string) =>
    api.get(API_ROUTES.orders.shoppingList(familyId, orderId), ShoppingListResponseSchema),
  /**
   * O12：已买 / 常备调料分组二选一或同时更新。
   * v1.3 起参数从「裸 isBought」升级成对象，shared 的 ToggleShoppingItemRequestSchema
   * 要求两者至少给一个，所以这里不做默认值填充，由调用方决定传哪个。
   */
  toggleShoppingItem: (
    familyId: string,
    orderId: string,
    itemId: string,
    patch: { isBought?: boolean; isPantryStaple?: boolean },
  ) =>
    api.patch(
      API_ROUTES.orders.shoppingListItem(familyId, orderId, itemId),
      ShoppingListItemSchema,
      patch,
    ),
  addManualShoppingItem: (
    familyId: string,
    orderId: string,
    body: { name: string; displayText: string; category?: string },
  ) =>
    api.post(
      API_ROUTES.orders.shoppingListItems(familyId, orderId),
      ShoppingListItemSchema,
      body,
    ),
  /**
   * O14 复盘 / 夸菜：reaction=LIKE 时 content 可省（一键夸），NOTE 需要文字或标签。
   * 响应体契约未固化（shared 里只有请求 schema），继续用 z.unknown() 接住。
   */
  createReview: (
    familyId: string,
    orderId: string,
    body: {
      dishId: string;
      reaction?: ReviewReaction;
      quickTags?: string[];
      content?: string;
    },
  ) =>
    request(API_ROUTES.orders.reviews(familyId, orderId), z.unknown(), {
      method: 'POST',
      body,
    }),
  /** O17 一键接单开火：把所有待审批菜品置为已同意、待回复心愿菜置为已答应，并生成买菜清单 */
  fastApprove: (
    familyId: string,
    orderId: string,
    body?: { acceptPendingWishes?: boolean },
  ) =>
    api.post(
      API_ROUTES.orders.fastApprove(familyId, orderId),
      FastApproveOrderResponseSchema,
      body ?? {},
    ),
  /** O15 取消未完结订单（OPEN / LOCKED / APPROVED） */
  cancel: (familyId: string, orderId: string, body?: { reason?: string }) =>
    api.post(API_ROUTES.orders.cancel(familyId, orderId), MealOrderSchema, body ?? {}),
  /** O16 大厨回复临时心愿菜（记下了 / 下次吧）；响应体是整张订单，方便直接覆盖本地状态 */
  replyWish: (
    familyId: string,
    orderId: string,
    wishId: string,
    body: { status: 'ACCEPTED' | 'DECLINED'; replyNote?: string | null },
  ) =>
    api.post(API_ROUTES.orders.wishReply(familyId, orderId, wishId), MealOrderSchema, body),
};

/**
 * v2.4 餐次计划域（O22–O25）。
 * 单独一个对象而不是塞进 orderApi：这四支接口的鉴权/语义（大厨 vs 任意成员）
 * 与点单不同，单独分组才能一眼看出谁能调。
 */
export const mealSlotApi = {
  /** O22 读餐次计划（外出 / 访客）：传 date 或 fromDate + toDate */
  list: (familyId: string, query: { date?: string; fromDate?: string; toDate?: string }) =>
    api.get(API_ROUTES.mealSlots.settings(familyId), MealSlotSettingsResponseSchema, { query }),
  /** O23 单餐次 upsert（外出开关 / 地点 / 备注 / 访客数） */
  update: (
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
  ) => api.put(API_ROUTES.mealSlots.settings(familyId), UpdateMealSlotSettingResponseSchema, body),
  /** O24 批量外出（部分成功，非原子） */
  bulkDineOut: (
    familyId: string,
    body: {
      mealDate: string;
      mealTypes?: MealType[];
      venueName?: string | null;
      dineOutNote?: string | null;
      confirmCancelExisting?: boolean;
    },
  ) => api.post(API_ROUTES.mealSlots.bulkDineOut(familyId), BulkDineOutResponseSchema, body),
  /** O25 任意家庭成员补记外出备注（允许餐次结束后补记） */
  updateDineOutNote: (
    familyId: string,
    body: { mealDate: string; mealType: MealType; dineOutNote: string | null },
  ) =>
    api.patch(
      API_ROUTES.mealSlots.dineOutNote(familyId),
      UpdateDineOutNoteResponseSchema,
      body,
    ),
};

/** O26 上传实拍所需的本地图片 + 槽位信息 */
export interface UploadMealPhotoInput extends UploadableImageInput {
  mealDate: string;
  mealType: MealType;
  dishId?: string | null;
  caption?: string | null;
}

/**
 * v2.4 Wave B 餐桌实拍（O26–O29）。
 *
 * O26 的两套组装方式刻意放在这里而不是页面：
 *  - 真机：`FormData` 走 multipart（字段名与 docs/07 §3.3 一致：file + mealDate + mealType +
 *    可选 dishId / caption），Web 上的本地图先转 Blob（见 `appendImageField`）；
 *  - Mock：没有 sharp / 没有存储服务，把本地 URI 随 JSON 交给 mock-transport，
 *    由它按同一套规则（6 张上限 / 菜品归属 / 外出不关联菜品）返回契约形状的照片。
 */
export const mealPhotoApi = {
  upload: (familyId: string, input: UploadMealPhotoInput) => {
    const mealDate = input.mealDate;
    const mealType = input.mealType;
    const dishId = input.dishId ?? null;
    const caption = input.caption?.trim() ? input.caption.trim() : null;

    if (isMockMode()) {
      return api.post(API_ROUTES.mealSlots.photos(familyId), CreateMealPhotoResponseSchema, {
        mealDate,
        mealType,
        dishId,
        caption,
        fileUri: input.uri,
        fileMimeType: input.mimeType ?? 'image/jpeg',
        fileName: input.fileName ?? null,
      });
    }

    return (async () => {
      const form = new FormData();
      await appendImageField(form, 'file', input, `meal-photo-${Date.now()}.jpg`);
      // multipart 的每个文本字段都必须是 string：null 会被 append 成 "null" 存进库里
      form.append('mealDate', mealDate);
      form.append('mealType', mealType);
      if (dishId) {
        form.append('dishId', dishId);
      }
      if (caption) {
        form.append('caption', caption);
      }
      return postMultipart(
        API_ROUTES.mealSlots.photos(familyId),
        form,
        CreateMealPhotoResponseSchema,
      );
    })();
  },
  /** O27 按餐次（mealDate + 可选 mealType）或日期区间读取 */
  list: (
    familyId: string,
    query: { mealDate?: string; mealType?: MealType; fromDate?: string; toDate?: string },
  ) =>
    api.get(API_ROUTES.mealSlots.photos(familyId), MealPhotoListResponseSchema, { query }),
  /** O28 删除（仅上传者或大厨） */
  remove: (familyId: string, photoId: string) =>
    api.delete(API_ROUTES.mealSlots.photo(familyId, photoId), DeleteMealPhotoResponseSchema),
  /** O29 设为关联菜品封面（仅上传者或大厨） */
  setDishCover: (familyId: string, photoId: string) =>
    api.post(
      API_ROUTES.mealSlots.photoDishCover(familyId, photoId),
      SetMealPhotoAsDishCoverResponseSchema,
    ),
};

export const systemApi = {
  healthz: () => api.get(API_ROUTES.system.healthz, z.object({ status: z.literal('ok') })),
};
