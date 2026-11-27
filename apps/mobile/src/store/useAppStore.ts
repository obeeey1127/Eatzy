/**
 * Zustand 全局状态树。
 *
 * 一份 store 吃掉「登录态 → 家庭与视角 → 菜库/点单/买菜清单 → 购物车 → UI 提示」，
 * Wave 3 的 P4~P8 页面只读 store + 调 action，不再各自持有一份状态。
 *
 * 双模式（Wave 3 收尾的关键约定）：
 *  - `EXPO_PUBLIC_USE_MOCK=true`（默认）：所有写操作在本地完成，无后端也能把全流程点通；
 *  - `EXPO_PUBLIC_USE_MOCK=false`：每个写 action 内部先 `if (realMode())` 走 api-client/remote.ts，
 *    成功后再把服务端结果合并进同一份状态树。页面代码两种模式完全一致，不需要知道自己在哪种模式。
 *  - 实时通道：真实模式登录后由 `connectRealtime()` 建立 socket.io 连接，收到 WS 事件后
 *    `applyRealtimeEvent()` 做「toast + 增量刷新」，不整页重载。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
// 注意：仓库里自己也有一个 `AppState` 状态树接口，所以 RN 的必须换名引入
import { AppState as RNAppState } from 'react-native';
import { create } from 'zustand';
import {
  AUTO_REVIEW_DAYS,
  ERROR_MESSAGES,
  MEAL_SLOT_LIMITS,
  MEAL_TYPES,
  MEAL_TYPE_LABELS,
  WS_EVENTS,
  WsChefHandoverChangedPayloadSchema,
  WsDishChangedPayloadSchema,
  WsFamilyMemberChangedPayloadSchema,
  WsMealAttendanceUpdatedPayloadSchema,
  WsMealPhotoAddedPayloadSchema,
  WsMealPhotoDeletedPayloadSchema,
  WsMealSlotSettingsUpdatedPayloadSchema,
  WsNotificationCreatedPayloadSchema,
  WsOrderApprovedPayloadSchema,
  WsOrderAttendanceWithdrawnPayloadSchema,
  WsOrderCancelledPayloadSchema,
  WsOrderCompletedPayloadSchema,
  WsOrderItemDecidedPayloadSchema,
  WsOrderLockChangedPayloadSchema,
  WsOrderReviewAddedPayloadSchema,
  WsOrderSubmittedPayloadSchema,
  WsOrderWishRepliedPayloadSchema,
  WsShoppingItemBoughtPayloadSchema,
  aggregateDietaryAlerts,
  enqueueShoppingSync,
  isServeTimeWithinMealWindow,
  isTerminalShoppingSyncError,
  mealSlotKey,
  normalizeDishMealTypes,
  ERROR_CODES,
} from '@eatzy/shared';
import type {
  AppleLoginRequest,
  AttendanceDisplayStatus,
  AttendanceStatus,
  AuthFamilySummary,
  BulkDineOutResponse,
  ChefHandoverRequest,
  CookingReviewItem,
  DietaryAvoidTag,
  DishCategory,
  DishDetail,
  DishIngredient,
  DishIngredientInput,
  DishStatus,
  DishSummary,
  ExternalLink,
  Family,
  FamilyMember,
  HandoverDirection,
  IngredientCategory,
  InviteCodeResponse,
  LoginRequest,
  MealAttendanceEntry,
  MealOrder,
  MealPhoto,
  MealSlotAttendance,
  MealSlotSetting,
  MealType,
  MemberRole,
  Notification,
  NotificationType,
  OrderItem,
  OrderWish,
  OrderWishInput,
  RegisterRequest,
  ReviewRating,
  ReviewReaction,
  SetMealAttendanceImpact,
  ShoppingListItem,
  ShoppingListResponse,
  ShoppingSyncOp,
  TokenPair,
  UnitGroup,
  UserProfile,
  WishStatus,
  WsEventName,
} from '@eatzy/shared';

import { ApiError, configureApiClient, isMockMode } from '../services/api-client';
import { EXPO_PUBLIC_API_URL } from '../services/env';
import {
  buildServeTimePlan,
  countDiningMembers,
  DEFAULT_CHEF_SERVE_TIME,
  describeAttendanceImpact,
  householdDishCap,
  memberRegionFields,
  myExpectedServeTime,
  resolveDishLimit,
  serveTimePlanChanged,
  syncOrderWithPlan,
  withdrawMemberFromOrder,
} from '../services/meal-plan';
import {
  canManageMealPhoto,
  isMealPhotoWindowOpen,
  isSameMealSlot,
  sortMealPhotos,
} from '../services/meal-photo';
import { createMockTransport } from '../services/mock-transport';
import { loadNotificationsSafe } from '../services/notifications-safe';
import { RealtimeClient, type RealtimeStatus } from '../services/realtime';
import * as remote from '../services/remote';
import {
  pruneShoppingSyncQueue,
  readShoppingSyncQueue,
  sanitizeShoppingSyncQueue,
  shoppingSyncBackoffMs,
  writeShoppingSyncQueue,
  type ShoppingSyncOpLocal,
} from '../services/shopping-sync-queue';
import {
  MOCK_DEMO_ACCOUNT,
  MOCK_FAMILY_ID,
  MOCK_INVITE_CODE,
  addDaysToCalendarDate,
  autoDefaultOrderReview,
  createMockDishDetails,
  createMockDishes,
  createMockFamily,
  createMockMealPhotos,
  createMockMealSlotSettings,
  createMockMemberProfile,
  createMockMembers,
  createMockNotifications,
  createMockOrders,
  createMockShoppingList,
  createMockTokens,
  createMockUser,
  defaultMealSlot,
  isMealSlotEnded,
  mealSlotLabel,
  getOrderAnchorTimestamp,
  seedOrderedDinerIds,
  todayCalendarDate,
  toOrderDishReview,
  type BlindboxPlan,
} from '../services/mock-data';
import { buildShoppingList } from '../services/shopping-list';

/**
 * 空相册常量：同一个引用给所有「没照片」的场景，避免每次渲染都生成新数组。
 */
const EMPTY_MEAL_PHOTOS: readonly MealPhoto[] = [];

const STORAGE_KEY = 'eatzy.session.v1';

/**
 * 购物车 + 用餐草稿的「一起清空」形状。
 * 换家庭 / 换身份 / 换厨师时这几项必须同时归零：只清 cart 会把上一位大厨的心愿菜
 * 和人数带进新上下文，提交时就是一条对不上号的数据。
 */
const EMPTY_CART_DRAFT: Pick<
  AppState,
  | 'cart'
  | 'cartNote'
  | 'cartDinersCount'
  | 'cartExpectedServeTime'
  | 'cartServeTimeTouched'
  | 'cartTasteTags'
  | 'cartWishes'
> = {
  cart: [],
  cartNote: '',
  cartDinersCount: null,
  cartExpectedServeTime: null,
  cartServeTimeTouched: false,
  cartTasteTags: [],
  cartWishes: [],
};

const CHEF_ROLE: MemberRole = 'CHEF';
const DINER_ROLE: MemberRole = 'DINER';

/** 注销冷静期（对齐 04 合规文档与 Apple 5.1.1(v) 的 30 天约定） */
export const ACCOUNT_DELETION_COOLDOWN_DAYS = 30;

/** 真实模式判定：只有显式 `EXPO_PUBLIC_USE_MOCK=false` 才算 */
function realMode(): boolean {
  return !isMockMode();
}

// ---------------------------------------------------------------- 实时通道单例

/** 通知未读数重拉的节流窗口（多 Tab / 切前台去重用，P2-1） */
const NOTIFICATIONS_REFRESH_THROTTLE_MS = 3000;
let notificationsRefreshAt = 0;

let realtimeClient: RealtimeClient | null = null;
let realtimeRefreshTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * WS 事件只是「告诉我数据变了」，不手写增量合并：
 * 600ms 内多次事件合成一次 refreshWorkspace，避开「一次点单 5 个事件 5 次全量拉取」。
 */
function scheduleRealtimeRefresh(get: () => AppStore): void {
  if (!realMode()) {
    return;
  }
  if (realtimeRefreshTimer) {
    clearTimeout(realtimeRefreshTimer);
  }
  realtimeRefreshTimer = setTimeout(() => {
    realtimeRefreshTimer = null;
    void get().refreshWorkspace();
  }, 600);
}

let realtimeRecoveryInFlight = false;

let dishLibraryRefreshTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * 静默刷新菜库列表（P1-3，防抖 600ms）。
 *
 * 与 `scheduleRealtimeRefresh` 的区别：那个会拉整车工作区并把 `workspaceLoading`
 * 置 true（页面会闪一圈 loading）。“别人给菜换了封面 / 删了封面”只需要菜品列表本身，
 * 所以这里只拉菜库并静默替换 `dishesByFamily`，不碰任何加载态。
 */
function scheduleDishLibraryRefresh(familyId: string): void {
  if (!realMode()) {
    return;
  }
  if (dishLibraryRefreshTimer) {
    clearTimeout(dishLibraryRefreshTimer);
  }
  dishLibraryRefreshTimer = setTimeout(() => {
    dishLibraryRefreshTimer = null;
    void (async () => {
      try {
        const dishes = await remote.listDishesRemote(familyId, 'ALL');
        // 用模块级 store 句柄：这个 helper 在 store 外部，拿不到闭包里的 `set`
        useAppStore.setState((state) => ({
          dishesByFamily: { ...state.dishesByFamily, [familyId]: dishes },
        }));
      } catch {
        // 拉不到就等下一次 WS / 手动刷新，不打扰正在操作的家人
      }
    })();
  }, 600);
}

/**
 * 餐桌相册请求序号（P2-4）。
 * 记录页「切日期就拉一次」，快速连点会让多个请求同时在飞：
 * 先发的后回来会用旧结果覆盖刚上传的新照片。只采纳序号最大的那次返回。
 */
let loadMealPhotosSeq = 0;

/**
 * v2.4：App 回前台时串行重放离线勾选。
 * 只注册一次（模块级标记）：bootstrap 在热重载 / 重进首页时可能再跑，
 * 重复注册会让同一次回前台弹出多条重放。
 */
let shoppingSyncForegroundHookRegistered = false;

function registerShoppingSyncForegroundFlush(get: () => AppStore): void {
  if (shoppingSyncForegroundHookRegistered) {
    return;
  }
  shoppingSyncForegroundHookRegistered = true;
  RNAppState.addEventListener('change', (status) => {
    if (status !== 'active') {
      return;
    }
    if (get().shoppingSyncQueue.length === 0) {
      return;
    }
    void get().flushShoppingSyncQueue();
  });
}

function getRealtimeClient(get: () => AppStore): RealtimeClient {
  if (realtimeClient) {
    return realtimeClient;
  }
  realtimeClient = new RealtimeClient({
    baseUrl: EXPO_PUBLIC_API_URL,
    path: '/ws',
    getAccessToken: () => get().tokens?.accessToken ?? null,
    onEvent: (event, payload) => get().applyRealtimeEvent(event, payload),
    onStatusChange: (status) => {
      useAppStore.setState({ realtimeStatus: status });
      if (status === 'rejected' && realMode() && !realtimeRecoveryInFlight) {
        const refreshToken = get().tokens?.refreshToken;
        if (!refreshToken) return;
        realtimeRecoveryInFlight = true;
        void remote
          .refreshRemote(refreshToken)
          .then(async (nextTokens) => {
            useAppStore.setState({ tokens: nextTokens });
            await persistSession(get());
            get().connectRealtime();
          })
          .catch(() => {
            // 刷新失败保持 rejected，待用户重新登录，避免死循环重连
          })
          .finally(() => {
            realtimeRecoveryInFlight = false;
          });
      }
    },
  });
  return realtimeClient;
}

export type ToastTone = 'info' | 'success' | 'warn' | 'error';

export interface ToastMessage {
  id: number;
  message: string;
  tone: ToastTone;
}

export interface CartLine {
  dishId: string;
  dishName: string;
  quantity: number;
  remark: string;
  coverUrl: string | null;
  /**
   * v1.8：挑菜当下就选好的快捷口味标签（少辣 / 不要香菜 / 少盐 / 清淡）。
   * 与 `remark`（自由文本）分开存：标签要能一键点掉、也要能在向导里回显成胶囊，
   * 混进一段字符串里就没法可靠地增删了。提交时两者拼成 OrderItem.remark。
   */
  remarkTags: string[];
}

export interface AuthResult {
  ok: boolean;
  message: string;
  /** 新建成功时带回的 id（菜品 / 订单），供页面直接跳转 */
  id?: string;
  /** O2 createOrAppend 是否为追加到已有拼单（供页面准确区分支线 Toast，T-039B P3-3） */
  appendedToExisting?: boolean;
  /**
   * v2.3：失败时的业务错误码（如 E4016 点菜超上限）。
   * 只有需要页面做差异化处理时才带——光靠中文文案去 match 是迟早出事的做法。
   */
  code?: string;
}

/**
 * v2.0「改不回家」的返回。
 * 除了是否成功，必须把服务端算好的影响明细带回来：撤了几道菜、单是不是被自动取消、
 * 锁单/开火下菜是不是保留了——这三件事用户最在意，本地估算一定会和真实事务打架。
 */
export interface AttendanceResult extends AuthResult {
  impact?: SetMealAttendanceImpact;
}

/**
 * v2.4 O23 单餐次设置结果。
 * 必须把 `cancelledOrderId` 带回去：点了「外出」顺手把家人的拼单取消了，
 * 不明确告知就会出现「我的菜怎么不见了」的恐慌。
 */
export interface MealSlotSettingsResult extends AuthResult {
  setting?: MealSlotSetting;
  cancelledOrderId?: string | null;
}

/** v2.4 O24 批量外出结果：部分成功，逐餐次带回原因 */
export interface BulkDineOutResult extends AuthResult {
  results?: BulkDineOutResponse['results'];
}

/**
 * v2.4 Wave B O26 上传入参：`image-picker` 的产物 + 槽位信息。
 * `dishId` 只允许居家餐次关联（外出传 null），真正的门禁在服务端 E4027。
 */
export interface MealPhotoUploadInput {
  uri: string;
  mimeType?: string | null;
  fileName?: string | null;
  mealDate: string;
  mealType: MealType;
  dishId?: string | null;
  caption?: string | null;
}

/** O26 成功时把刚落库的照片带回去，页面可以接着做「设为封面」等后续 */
export interface MealPhotoUploadResult extends AuthResult {
  photo?: MealPhoto;
}

/** submitOrder 的可选参数（v1.7 / v2.0.1） */
export interface SubmitOrderOptions {
  /** 不自己弹成功 toast：调用方（如大厨加菜、三餐页）会弹一句更具体的，避开双 Toast */
  silent?: boolean;
  /** 加菜态跳过留言步时忽略残留的 cartNote，防止历史草稿被静默写进订单（T-039B P2-4） */
  omitNote?: boolean;
}

export type OrderReviewInput =
  | string
  | {
      /** v1.5 电商三档：优 / 良 / 中（带了 rating 就能一键提交，不必写文字） */
      rating?: ReviewRating;
      reaction?: ReviewReaction;
      quickTags?: string[];
      content?: string;
    };

export interface ItemDecisionInput {
  action: 'CONFIRM' | 'REJECT' | 'ADJUST';
  reason?: string;
  newQuantity?: number;
  newRemark?: string | null;
}

/** P31 新建/编辑菜品提交的形状（对齐 shared 的 CreateDishRequest） */
export interface DishDraftInput {
  name: string;
  coverUrl: string | null;
  category: DishCategory;
  /** v2.2 适用餐次：早餐菜 ['BREAKFAST']，正餐菜 ['LUNCH','DINNER']，通用菜三项全给 */
  mealTypes: MealType[];
  status: DishStatus;
  prepTimeMinutes: number | null;
  myNotes: string | null;
  externalLinks: ExternalLink[];
  ingredients: DishIngredientInput[];
}

export interface ProfilePatch {
  nickname?: string;
  avatarUrl?: string | null;
}

interface PersistedSession {
  hasSeenOnboarding: boolean;
  user: UserProfile | null;
  tokens: TokenPair | null;
  families: Family[];
  activeFamilyId: string | null;
  cart: CartLine[];
  cartMealDate: string;
  cartMealType: MealType;
  cartNote: string;
  cartDinersCount: number | null;
  /** v1.2 预计开饭时间（HH:mm）；重启后由「是否有值」反推是否被用户主动选过 */
  cartExpectedServeTime: string | null;
  cartTasteTags: string[];
  cartWishes: OrderWishInput[];
  /** v2.4 Mock 单机重启后仍能看到「外出 / 有客」设置 */
  mealSlotSettingsByFamily: Record<string, Record<string, MealSlotSetting>>;
  /** v2.4 弱网离线打勾待同步队列（真机同样必需：断网勾选不能丢） */
  shoppingSyncQueue: ShoppingSyncOpLocal[];
  /**
   * v2.4 Wave B 餐桌实拍：`familyId -> MealPhoto[]`（Mock 的本地 URI 也一起落盘）。
   * `undefined` 专门用来区分「旧缓存里没有这个字段」与「缓存里就是空的相册」：
   * 前者回退演示种子，后者绝不能回退，否则删掉的照片会重启复活（P1-2）。
   */
  mealPhotosByFamily?: Record<string, MealPhoto[]>;
}

/**
 * 旧缓存里的购物车可能是 v1.3 的「能加份」版本（quantity 2~20）。
 * v1.4 一顿只能选一次，恢复时统一压回 1 道并按 dishId 去重，
 * 否则提交时会被 OrderItemInputSchema 的 max(1) 直接打回。
 */
function normalizeCartLines(lines: CartLine[]): CartLine[] {
  const seen = new Set<string>();
  const next: CartLine[] = [];
  for (const line of lines) {
    if (!line || typeof line.dishId !== 'string' || seen.has(line.dishId)) {
      continue;
    }
    seen.add(line.dishId);
    next.push({
      ...line,
      quantity: 1,
      remarkTags: Array.isArray(line.remarkTags)
        ? line.remarkTags.filter((tag): tag is string => typeof tag === 'string')
        : [],
    });
  }
  return next;
}

/**
 * 旧缓存里的餐次计划可能是早期版本写的（缺 `guestCount` / `dineOut`）。
 * 不补默认值的话，`setting.dineOut === undefined` 会让页面把「已外出」当成「在家吃」。
 */
function sanitizeMealSlotSettings(
  parsed: unknown,
): Record<string, Record<string, MealSlotSetting>> {
  if (typeof parsed !== 'object' || parsed === null) {
    return {};
  }
  const out: Record<string, Record<string, MealSlotSetting>> = {};
  for (const [familyId, byKey] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof byKey !== 'object' || byKey === null) {
      continue;
    }
    const slots: Record<string, MealSlotSetting> = {};
    for (const [key, raw] of Object.entries(byKey as Record<string, unknown>)) {
      if (typeof raw !== 'object' || raw === null) {
        continue;
      }
      const setting = raw as Record<string, unknown>;
      const mealDate = setting.mealDate;
      const mealType = setting.mealType;
      if (typeof mealDate !== 'string' || typeof mealType !== 'string') {
        continue;
      }
      slots[key] = {
        ...(setting as unknown as MealSlotSetting),
        familyId: typeof setting.familyId === 'string' ? setting.familyId : familyId,
        mealDate,
        mealType: mealType as MealType,
        dineOut: setting.dineOut === true,
        venueName: typeof setting.venueName === 'string' ? setting.venueName : null,
        dineOutNote: typeof setting.dineOutNote === 'string' ? setting.dineOutNote : null,
        guestCount:
          typeof setting.guestCount === 'number' && Number.isFinite(setting.guestCount)
            ? Math.max(0, Math.floor(setting.guestCount))
            : 0,
        dineOutSetBy: typeof setting.dineOutSetBy === 'string' ? setting.dineOutSetBy : null,
        dineOutSetAt: typeof setting.dineOutSetAt === 'string' ? setting.dineOutSetAt : null,
        updatedAt: typeof setting.updatedAt === 'string' ? setting.updatedAt : nowIso(),
      };
    }
    out[familyId] = slots;
  }
  return out;
}

/**
 * 旧缓存里的餐桌实拍逐条清洗。
 * 为什么不能直接相信缓存：Mock 的图片是本地 URI（image-picker 的临时目录），
 * 缓存里可能残留半条记录（缺 url / 缺槽位）——直接渲染就是一块白底裂图框。
 * 清洗规则：缺 id / mealDate / mealType / 三档 url 的整条丢弃，caption 超长截断，
 * 其余字段补齐默认值，保证页面上只需考虑「契约内的数据」。
 *
 * v2.4 终审 P3-2 / P3-3：
 *  - `mealType` 必须是契约内的三餐之一，否则这条照片永远匹配不到任何槽位（幽灵数据）；
 *  - `familyId` 以「外层键」为准：内层与键不一致会把照片挂到错误的家庭相册里；
 *  - 同一槽位最多 6 张（与服务端上限一致），多于 6 张的部分丢弃。
 */
function sanitizeMealPhotos(parsed: unknown): Record<string, MealPhoto[]> {
  if (typeof parsed !== 'object' || parsed === null) {
    return {};
  }
  const out: Record<string, MealPhoto[]> = {};
  for (const [familyId, list] of Object.entries(parsed as Record<string, unknown>)) {
    if (!Array.isArray(list)) {
      continue;
    }
    const photos: MealPhoto[] = [];
    /** 每个餐次槽位单独计数：上限是 6 而不是全局 6 */
    const perSlot = new Map<string, number>();
    for (const raw of list) {
      if (typeof raw !== 'object' || raw === null) {
        continue;
      }
      const item = raw as Record<string, unknown>;
      if (
        typeof item.id !== 'string' ||
        typeof item.mealDate !== 'string' ||
        typeof item.mealType !== 'string' ||
        typeof item.coverUrl !== 'string' ||
        typeof item.thumbUrl !== 'string' ||
        typeof item.originalUrl !== 'string'
      ) {
        continue;
      }
      if (!MEAL_TYPES.includes(item.mealType as MealType)) {
        continue;
      }
      const slotKey = `${item.mealDate}|${item.mealType}`;
      const used = perSlot.get(slotKey) ?? 0;
      if (used >= MEAL_SLOT_LIMITS.mealPhotosPerSlot) {
        continue;
      }
      perSlot.set(slotKey, used + 1);
      const caption =
        typeof item.caption === 'string' && item.caption.trim().length > 0
          ? item.caption.trim().slice(0, MEAL_SLOT_LIMITS.mealPhotoCaptionMax)
          : null;
      photos.push({
        id: item.id,
        // 以缓存的外层键为准：内层 familyId 写错会让照片落进别人的相册
        familyId,
        mealDate: item.mealDate,
        mealType: item.mealType as MealType,
        dishId: typeof item.dishId === 'string' ? item.dishId : null,
        dishName: typeof item.dishName === 'string' ? item.dishName : null,
        uploaderId: typeof item.uploaderId === 'string' ? item.uploaderId : '',
        uploaderNickname: typeof item.uploaderNickname === 'string' ? item.uploaderNickname : '家人',
        caption,
        coverUrl: item.coverUrl,
        thumbUrl: item.thumbUrl,
        originalUrl: item.originalUrl,
        createdAt: typeof item.createdAt === 'string' ? item.createdAt : nowIso(),
      });
    }
    /**
     * P1-2：即使过滤后是空数组也要保留这个键。
     * 以前用 `if (photos.length > 0)` 才写入，于是「把演示相册删光」重启后
     * `mealPhotosByFamily` 变成 `{}`，bootstrap 判定「缓存里没存过相册」又把
     * `demoSeed()` 的演示照片塞回来——用户删掉的图会一夜复活。
     * 空数组 = 「这个家的相册我现在就是空的」，是一个有效状态，必须原样保留。
     */
    out[familyId] = photos;
  }
  return out;
}

/**
 * 旧版本（v1.0）的缓存里可能残留「本地视角开关」这类已经删掉的字段。
 * 恢复时只拷白名单字段：直接 `{...parsed}` 展开会把旧字段原样带进状态树，
 * 升级安装包后就会出现「类型上没有、运行时却存在」的幽灵字段。
 */
function sanitizePersisted(parsed: unknown): PersistedSession | null {
  if (typeof parsed !== 'object' || parsed === null) {
    return null;
  }
  const raw = parsed as Record<string, unknown>;
  const asArray = <T,>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);
  const asString = (value: unknown, fallback: string): string =>
    typeof value === 'string' ? value : fallback;

  return {
    hasSeenOnboarding: raw.hasSeenOnboarding === true,
    user: (raw.user ?? null) as UserProfile | null,
    tokens: (raw.tokens ?? null) as TokenPair | null,
    families: asArray<Family>(raw.families),
    activeFamilyId: typeof raw.activeFamilyId === 'string' ? raw.activeFamilyId : null,
    cart: normalizeCartLines(asArray<CartLine>(raw.cart)),
    cartMealDate: asString(raw.cartMealDate, todayCalendarDate()),
    cartMealType: (typeof raw.cartMealType === 'string' ? raw.cartMealType : 'DINNER') as MealType,
    cartNote: asString(raw.cartNote, ''),
    // v1.2 新增的用餐草稿：旧缓存里没有这几个字段，缺省就当「没填」
    cartDinersCount:
      typeof raw.cartDinersCount === 'number' && raw.cartDinersCount >= 1
        ? raw.cartDinersCount
        : null,
    cartExpectedServeTime:
      typeof raw.cartExpectedServeTime === 'string' ? raw.cartExpectedServeTime : null,
    cartTasteTags: asArray<string>(raw.cartTasteTags).filter(
      (tag): tag is string => typeof tag === 'string',
    ),
    cartWishes: asArray<OrderWishInput>(raw.cartWishes).filter(
      (wish): wish is OrderWishInput =>
        typeof wish === 'object' && wish !== null && typeof wish.dishName === 'string',
    ),
    // v2.4：旧缓存没有这两个字段，缺省即「空」，不需要迁移
    mealSlotSettingsByFamily: sanitizeMealSlotSettings(raw.mealSlotSettingsByFamily),
    shoppingSyncQueue: sanitizeShoppingSyncQueue(raw.shoppingSyncQueue),
    // v2.4 Wave B：餐桌实拍。
    // P1-2：`undefined` = 旧版本缓存里**根本没有这个字段**（只能这时才回退演示种子）；
    // 只要缓存里存过这个字段（哪怕某个家庭是空数组 `[]`），就一律以缓存为准，
    // 否则「删完演示照片 → 重启 → 照片复活」。
    mealPhotosByFamily:
      raw.mealPhotosByFamily === undefined
        ? undefined
        : sanitizeMealPhotos(raw.mealPhotosByFamily),
  };
}

export interface AppState {
  /** 首次 hydrate 完成前，路由不跳转，避免闪屏 */
  isHydrated: boolean;
  hasSeenOnboarding: boolean;
  /** P00 末页的通知权限说明是否已展示 */
  hasSeenNotificationPitch: boolean;

  user: UserProfile | null;
  tokens: TokenPair | null;
  isAuthenticated: boolean;
  authBusy: boolean;
  authError: string | null;

  families: Family[];
  activeFamilyId: string | null;
  membersByFamily: Record<string, FamilyMember[]>;
  inviteByFamily: Record<string, InviteCodeResponse>;
  /** 每个家庭的厨师交接申请（PENDING 至多 1 条 + 历史）；Mock 模式同样落在这份状态里 */
  chefHandoversByFamily: Record<string, ChefHandoverRequest[]>;
  /** Mock 单机体验：当前正在「扮演」的成员 userId；真实模式恒为 null */
  demoUserId: string | null;

  dishDetails: DishDetail[];
  dishesByFamily: Record<string, DishSummary[]>;
  ordersByFamily: Record<string, MealOrder[]>;
  shoppingListByOrder: Record<string, ShoppingListResponse>;
  reviewsByDish: Record<string, CookingReviewItem[]>;
  /**
   * v1.8 每餐次「是否回家吃饭」：`familyId -> `${mealDate}#${mealType}` -> slot`。
   * 用二维 Record 而不是数组，是为了让三餐看板按当前餐次 O(1) 取到，
   * 也让 WS 增量刷新只需替换一条。
   */
  attendanceByFamily: Record<string, Record<string, MealSlotAttendance>>;
  /**
   * v2.4 餐次计划（外出 / 访客）：`familyId -> `date:MEAL_TYPE` -> setting`。
   * 与 `attendanceByFamily` 分开存：出勤是「谁在家」，餐次计划是「大厨今天怎么安排」，
   * 撤销外出后 `guestCount` 还要留着，两者不是同一份真相。
   */
  mealSlotSettingsByFamily: Record<string, Record<string, MealSlotSetting>>;

  /**
   * v2.4 Wave B 餐桌实拍：`familyId -> MealPhoto[]`（已按 createdAt 倒序）。
   * 为什么按家庭一整个数组存而不是 `familyId -> slotKey -> photos`：
   * 记录页一次只看一天，要的是「这一天三餐的全部照片」；拆成两层反而要循环拼三次，
   * 而 6 张/餐次的上限与权限校验本来就只看槽位内条数，一个 filter 就够。
   */
  mealPhotosByFamily: Record<string, MealPhoto[]>;

  /**
   * v2.4 买菜清单离线待同步队列（按 `orderId:itemId` 合并，异步落 AsyncStorage）。
   * 它只映「还没同步成功的勾选」，是顶部「待同步 N」徽标的唯一真相。
   */
  shoppingSyncQueue: ShoppingSyncOpLocal[];
  /** 重放进行中：防止 AppState / 页面聚焦 / 手动重试 三路同时发起重放 */
  shoppingSyncReplaying: boolean;

  /**
   * v2.4「照这顿点」→ 三餐页自动打开菜单浮层的一次性信号。
   * 纯内存字段（不进 `pickPersisted`）：它抢的是「用户刚在记录页点了照这顿点」
   * 这个跨路由意图，落盘后重启 App 还会莫名其妙弹菜单。
   */
  pendingOpenOrderSheet: { mealDate: string; mealType: MealType } | null;

  cart: CartLine[];
  cartMealDate: string;
  cartMealType: MealType;
  cartNote: string;
  /** v1.2 用餐人数：切餐次时回填现有订单 / 家庭成员数，用户可调 1~12 */
  cartDinersCount: number | null;
  /** v2.0 我个人的期望开饭时间（HH:mm）。只是草稿，是否发送取决于 cartServeTimeTouched */
  cartExpectedServeTime: string | null;
  /**
   * v2.0 用户是否在向导里主动动过时间胶囊。
   * 为什么需要这个标记：预填值来自「我自己的出勤行」，用户没碰过它就不应该被
   * O2 重新写一遍（否则「大厨刚改完综合时间」会被一次无意的提交覆盖）；
   * 只有碰过才传：选值传值、主动取消传 null、没碰就整个字段省略（服务端保留原值）。
   */
  cartServeTimeTouched: boolean;
  /** v1.2 快捷口味 / 忌口标签，多选 */
  cartTasteTags: string[];
  /** v1.2 本轮待提交的临时心愿菜草稿 */
  cartWishes: OrderWishInput[];

  toast: ToastMessage | null;
  isOffline: boolean;
  /**
   * v2.0 站内通知中心。
   * 这三个字段是铃铛徽标的**唯一真相**（旧版的 `unreadNotifications` 只靠本地
   * `+1` 猜，必然出现「列表 3 条、徽标 7」），已经整块删掉。
   */
  notifications: Notification[];
  notificationsNextCursor: string | null;
  notificationsUnread: number;
  notificationsLoading: boolean;
  lastSubmittedOrderId: string | null;

  /** WebSocket 连接状态（Mock 模式下恒为 idle） */
  realtimeStatus: RealtimeStatus;
  /** 真实模式下是否正在整页拉取工作区（首次进入 / 下拉刷新） */
  workspaceLoading: boolean;
}

export interface AppActions {
  bootstrap: () => Promise<void>;
  completeOnboarding: () => Promise<void>;
  markNotificationPitchSeen: () => void;
  showToast: (message: string, tone?: ToastTone) => void;
  dismissToast: () => void;
  setOffline: (offline: boolean) => void;

  // ---------------------------------------------------------------- 账号
  login: (input: LoginRequest) => Promise<AuthResult>;
  register: (input: RegisterRequest) => Promise<AuthResult>;
  loginWithApple: (input: AppleLoginRequest) => Promise<AuthResult>;
  enterDemo: () => Promise<AuthResult>;
  requestPasswordReset: (email: string) => Promise<AuthResult>;
  logout: () => Promise<void>;
  updateProfile: (patch: ProfilePatch) => Promise<AuthResult>;
  /** P40-5：发起注销（进 30 天冷静期） */
  requestAccountDeletion: (password?: string) => Promise<AuthResult>;
  /** P40-5：冷静期内撤回注销 */
  cancelAccountDeletion: () => Promise<AuthResult>;

  // ---------------------------------------------------------------- 家庭
  createFamily: (name: string) => Promise<AuthResult>;
  joinFamily: (code: string) => Promise<AuthResult>;
  switchFamily: (familyId: string) => void;
  removeMember: (userId: string) => Promise<AuthResult>;
  /** P40-5：退出当前家庭（最后一位大厨拦阻） */
  leaveActiveFamily: () => Promise<AuthResult>;
  regenerateInviteCode: () => Promise<void>;

  // ---------------------------------------------------------------- 厨师交接（v1.1）
  /** 拉一次交接列表（真实模式打 F9；Mock 模式直接读本地状态） */
  refreshHandovers: () => Promise<void>;
  createHandover: (
    targetUserId: string,
    direction: HandoverDirection,
    message?: string,
  ) => Promise<AuthResult>;
  acceptHandover: (requestId: string) => Promise<AuthResult>;
  rejectHandover: (requestId: string, reason?: string) => Promise<AuthResult>;
  cancelHandover: (requestId: string) => Promise<AuthResult>;

  // ---------------------------------------------------------------- 演示模式（仅 Mock）
  /** 切换当前登录的演示成员，用于单机体验三人的私房菜库与双向交接 */
  switchDemoMember: (userId: string) => Promise<AuthResult>;

  // ---------------------------------------------------------------- 购物车
  setMealSlot: (mealDate: string, mealType: MealType) => void;
  /**
   * 加入本餐待选。v1.4 起每样菜在顾饭里只能选一次（后端 E4009），
   * 所以不再接受份数参数，恒定 quantity = 1。
   *
   * v1.9：`initial` 让「点＋就弹口味卡」的 DishAddSheet 一次性把口味写进去，
   * 不用先进购物车再逐颗点胶囊（参数可选，所有既有调用方保持兼容）。
   */
  addToCart: (
    dish: DishSummary,
    initial?: { remarkTags?: string[]; remark?: string },
  ) => void;
  /** 从待选里移出某道菜（卡片上的 ✓ 与购物车面板的「移除」都走它） */
  removeFromCart: (dishId: string) => void;
  /**
   * 把「本餐已被家人选中」的菜剔出购物车。
   * 切餐次、收 WS 订单更新后都要跑一遍，避开了「能加进购物车、提交才碰 E4009」。
   */
  pruneCartConflicts: () => void;
  setCartQuantity: (dishId: string, quantity: number) => void;
  setCartRemark: (dishId: string, remark: string) => void;
  /** v1.8：挑菜当下直接点选快捷口味标签（再点一次取消） */
  toggleCartRemarkTag: (dishId: string, tag: string) => void;
  /** v1.9：DishAddSheet 保存时一次性写入标签 + 自由备注（避免逐颗 toggle 的多余重渲染） */
  setCartLineRemark: (
    dishId: string,
    next: { remarkTags?: string[]; remark?: string },
  ) => void;
  setCartNote: (note: string) => void;
  clearCart: () => void;
  applyBlindbox: (plan: BlindboxPlan, maxAdded?: number) => void;
  /** v1.2 用餐人数（1~12，null = 还没填） */
  setCartDinersCount: (count: number | null) => void;
  /** v1.2 预计开饭时间；传 null 或同一个值表示取消选中 */
  setCartExpectedServeTime: (time: string | null) => void;
  /** v1.2 一键 toggle 口味 / 忌口标签 */
  toggleCartTasteTag: (tag: string) => void;
  /** v1.2 新增一条临时心愿菜草稿 */
  addCartWish: (wish: OrderWishInput) => void;
  /** v1.2 删除第 index 条心愿菜草稿 */
  removeCartWish: (index: number) => void;

  // ---------------------------------------------------------------- 点单
  /**
   * 提交点单（食客 O2 createOrAppend 的唯一入口）。
   * v1.7：新增 `silent` —— 大厨加菜会自己弹一句带菜名的 toast，
   * store 不再重复弹（review P1-3 的「去双 Toast」）。
   */
  submitOrder: (options?: SubmitOrderOptions) => Promise<AuthResult>;
  /** P11-1：食客改自己 PENDING 明细的份数 / 备注 */
  updateOrderItem: (
    orderId: string,
    itemId: string,
    patch: { quantity?: number; remark?: string | null },
  ) => Promise<AuthResult>;
  /** P11-1：食客撤回自己 PENDING 明细 */
  withdrawOrderItem: (orderId: string, itemId: string) => Promise<AuthResult>;
  /**
   * v2.0.1 O21：改 / 清空订单留言。
   * 只有拼单中（OPEN）能改；锁单回 E4003、已开火回 E4014、已收尾回 E4001。
   */
  updateOrderNote: (orderId: string, note: string | null) => Promise<AuthResult>;
  decideItem: (
    orderId: string,
    itemId: string,
    input: ItemDecisionInput,
    options?: { silent?: boolean },
  ) => Promise<AuthResult>;
  lockOrder: (orderId: string) => Promise<AuthResult>;
  approveOrder: (orderId: string) => Promise<AuthResult>;
  /** O17：大厨一键同意待审批菜品与心愿菜并直接开火出清单 */
  fastApproveOrder: (orderId: string, acceptPendingWishes?: boolean) => Promise<AuthResult>;
  completeOrder: (orderId: string) => Promise<AuthResult>;
  /** O15：取消未完结订单（OPEN / LOCKED / APPROVED），方便大厨在交接前清空 */
  cancelOrder: (orderId: string, reason?: string) => Promise<AuthResult>;
  createOrderReview: (
    orderId: string,
    dishId: string,
    input: OrderReviewInput,
  ) => Promise<AuthResult>;
  /** O16：大厨回复临时心愿菜（ACCEPTED / DECLINED） */
  replyOrderWish: (
    orderId: string,
    wishId: string,
    status: Exclude<WishStatus, 'PENDING'>,
    replyNote?: string,
  ) => Promise<AuthResult>;

  // ---------------------------------------------------------------- 买菜清单
  toggleShoppingItem: (orderId: string, itemId: string) => void;
  /** v1.3：在「家里已有常备调料」和「今日必买」之间一键切换 */
  toggleShoppingItemPantry: (orderId: string, itemId: string) => void;
  markAllShoppingBought: (orderId: string) => void;
  addManualShoppingItem: (
    orderId: string,
    name: string,
    displayText: string,
    category?: IngredientCategory,
  ) => Promise<AuthResult>;

  // ---------------------------------------------------------------- 菜库
  createDish: (input: DishDraftInput) => Promise<AuthResult>;
  updateDish: (dishId: string, input: DishDraftInput) => Promise<AuthResult>;
  deleteDish: (dishId: string) => Promise<AuthResult>;
  loadDishDetail: (dishId: string) => Promise<void>;

  // ---------------------------------------------------------------- 数据与实时
  refreshWorkspace: () => Promise<void>;
  /** v1.5：按日期区间杬需拉订单（食客订单页 / 餐次记录页切日期时调） */
  loadOrdersByDateRange: (query: OrderDateRange) => Promise<void>;
  /** v1.8：拉某一天的餐次出勤（一天三顿一次拉回） */
  loadMealAttendance: (date: string) => Promise<void>;
  /**
   * v1.8 / v2.0：食客表态「这顿饭回家吃 / 不回」。
   * v2.0 起返回 `impact`（撤了几道菜 / 是否自动取消 / 菜是否保留），
   * 页面必须用服务端给的 impact 拼 Toast，不要用本地估算。
   */
  setMealAttendance: (
    mealDate: string,
    mealType: MealType,
    status: AttendanceStatus,
    expectedServeTime?: string | null,
  ) => Promise<AttendanceResult>;
  /** v2.0 O20：只改「我个人的期望开饭时间」，不动是否回家；null = 清除 */
  setMyServeTime: (
    mealDate: string,
    mealType: MealType,
    expectedServeTime: string | null,
  ) => Promise<AuthResult>;

  // ---------------------------------------------------------------- 餐次计划（v2.4）
  /** O22：拉某天 / 区间的餐次计划（外出 + 访客） */
  loadMealSlotSettings: (query: {
    date?: string;
    fromDate?: string;
    toDate?: string;
  }) => Promise<void>;
  /**
   * O23：单餐次 upsert。
   * 外出时若本餐已有进行中点单，先返回 E4020；页面拿 code 二次确认后再带
   * `confirmCancelExisting: true` 重试（两阶段交互在页面层完成，store 只如实转发）。
   */
  updateMealSlotSetting: (input: {
    mealDate: string;
    mealType: MealType;
    dineOut?: boolean;
    venueName?: string | null;
    dineOutNote?: string | null;
    guestCount?: number;
    confirmCancelExisting?: boolean;
  }) => Promise<MealSlotSettingsResult>;
  /** O24：今日全天外出（部分成功，非原子） */
  bulkDineOut: (input: {
    mealDate: string;
    mealTypes?: MealType[];
    venueName?: string | null;
    dineOutNote?: string | null;
    confirmCancelExisting?: boolean;
  }) => Promise<BulkDineOutResult>;
  /** O25：任意家庭成员补记外出备注（餐次结束后也允许） */
  updateDineOutNote: (
    mealDate: string,
    mealType: MealType,
    dineOutNote: string | null,
  ) => Promise<AuthResult>;

  // ---------------------------------------------------------------- 餐桌实拍（v2.4 Wave B）
  /** O27：按餐次或日期区间拉餐桌相册（记录页切日期 / 厨房看板进页时调） */
  loadMealPhotos: (query: {
    mealDate?: string;
    mealType?: MealType;
    fromDate?: string;
    toDate?: string;
  }) => Promise<void>;
  /**
   * O26：上传一张出锅实拍。
   * Mock 就地落本地记录（不经过 sharp / 存储），真机走 multipart，两条路径同一份返回值形状。
   */
  uploadMealPhoto: (input: MealPhotoUploadInput) => Promise<MealPhotoUploadResult>;
  /** O28：删除照片（仅上传者或大厨，E4024） */
  deleteMealPhoto: (photoId: string) => Promise<AuthResult>;
  /** O29：把照片设为关联菜品的新封面（仅上传者或大厨，E4024 / E4027） */
  setMealPhotoAsDishCover: (photoId: string) => Promise<AuthResult>;
  /** A11：设置本人常驻忌口胶囊 + 备注 */
  updateDietaryProfile: (input: {
    dietaryAvoidTags: DietaryAvoidTag[];
    dietaryNote?: string | null;
  }) => Promise<AuthResult>;
  /** D8：设置 / 取消自己名下菜品的「今日推荐」 */
  setDishFeatured: (
    dishId: string,
    input: { featured: boolean; featuredNote?: string | null },
  ) => Promise<AuthResult>;
  /** v2.4：串行重放离线打勾队列（页面聚焦 / 回前台 / 下拉刷新 / 手动重试都调它） */
  flushShoppingSyncQueue: () => Promise<void>;
  /**
   * v2.4「照这顿点」第 5 步（docs/07 §4.6）：标记一次「进三餐页就把菜单浮层打开」。
   * 只存纯内存信号，页面消费后立刻调用 `consumePendingOpenOrderSheet` 清掉。
   */
  requestOpenOrderSheet: (mealDate: string, mealType: MealType) => void;
  /** 消费掉一次性信号（无论是否真的打开了浮层都要清，避免下次进页面又弹） */
  consumePendingOpenOrderSheet: () => void;

  // ---------------------------------------------------------------- 站内通知（v2.0）
  /** N1：拉一页通知（reset = 重拉第一页，用于下拉刷新 / 进入页面） */
  loadNotifications: (opts?: { reset?: boolean; unreadOnly?: boolean }) => Promise<void>;
  /** 铃铛 / 页面聚焦时的轻量重拉（只取第一页 + 未读数） */
  refreshNotifications: () => Promise<void>;
  /** N2：乐观标已读，失败回滚 */
  markNotificationRead: (id: string) => Promise<void>;
  /** N3：全部已读，失败回滚 */
  markAllNotificationsRead: () => Promise<void>;
  loadOrderDetail: (orderId: string) => Promise<void>;
  loadShoppingList: (orderId: string) => Promise<void>;
  connectRealtime: () => void;
  disconnectRealtime: () => void;
  applyRealtimeEvent: (event: WsEventName, payload: unknown) => void;
}

export type AppStore = AppState & AppActions;

// ------------------------------------------------------------------ 工具

let toastSeq = 0;

function nextToastId(): number {
  toastSeq += 1;
  return toastSeq;
}

function randomHex(length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += Math.floor(Math.random() * 16).toString(16);
  }
  return out;
}

/** 生成 v4 形状的 UUID（本地 Mock 用，服务端回来的是真 ID） */
export function makeId(): string {
  return `${randomHex(8)}-${randomHex(4)}-4${randomHex(3)}-8${randomHex(3)}-${randomHex(12)}`;
}

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function makeInviteCode(length = 8): string {
  let code = '';
  for (let i = 0; i < length; i += 1) {
    const index = Math.floor(Math.random() * INVITE_ALPHABET.length);
    code += INVITE_ALPHABET[index] ?? 'X';
  }
  return code;
}

function nowIso(): string {
  return new Date().toISOString();
}

function emptySeed(): Pick<
  AppState,
  | 'dishDetails'
  | 'dishesByFamily'
  | 'ordersByFamily'
  | 'shoppingListByOrder'
  | 'membersByFamily'
  | 'inviteByFamily'
  | 'reviewsByDish'
  | 'chefHandoversByFamily'
  | 'attendanceByFamily'
  | 'mealSlotSettingsByFamily'
  | 'mealPhotosByFamily'
  | 'notifications'
  | 'notificationsUnread'
> {
  return {
    dishDetails: [],
    dishesByFamily: {},
    ordersByFamily: {},
    shoppingListByOrder: {},
    membersByFamily: {},
    inviteByFamily: {},
    reviewsByDish: {},
    chefHandoversByFamily: {},
    attendanceByFamily: {},
    mealSlotSettingsByFamily: {},
    mealPhotosByFamily: {},
    notifications: [],
    notificationsUnread: 0,
  };
}

/** 演示家庭「王家小馆」的种子数据：无后端也能立刻把全流程点通 */
function demoSeed(): Pick<
  AppState,
  | 'dishDetails'
  | 'dishesByFamily'
  | 'ordersByFamily'
  | 'shoppingListByOrder'
  | 'membersByFamily'
  | 'inviteByFamily'
  | 'reviewsByDish'
  | 'chefHandoversByFamily'
  | 'attendanceByFamily'
  | 'mealSlotSettingsByFamily'
  | 'mealPhotosByFamily'
  | 'notifications'
  | 'notificationsUnread'
> {
  const details = createMockDishDetails();
  const dishes = createMockDishes();
  // 种子数据先跑一遍「15 天自动默认好评」：超过 15 天还没人评的餐次直接落成好评，
  // 历史餐次不会永远停在「待评价」（真后端由定时任务做同一件事）。
  const orders = withAutoDefaultReviews(createMockOrders()).orders;
  const members = createMockMembers();
  const reviews: Record<string, CookingReviewItem[]> = {};
  for (const detail of details) {
    if (detail.recentReviews.length > 0) {
      reviews[detail.id] = detail.recentReviews;
    }
  }

  const approvedOrder = orders.find((order) => order.status === 'APPROVED');
  const shoppingList = createMockShoppingList();
  // v2.0：通知中心一进演示就有东西可看（未读 / 已读 / 跳家庭三种形态齐备）。
  // 只生成一次：未读数必须与同一份列表对得上，不能两次 createMock… 再碰运气
  const notifications = createMockNotifications();
  // v2.4 餐次计划种子（昨天晚餐已外出），同时喂给出勤表以带上 dineOut / guestCount
  const mealSlotSettings = Object.fromEntries(
    createMockMealSlotSettings().map((setting) => [
      mealSlotKey(setting.mealDate, setting.mealType),
      setting,
    ]),
  );

  return {
    dishDetails: details,
    dishesByFamily: { [MOCK_FAMILY_ID]: dishes },
    ordersByFamily: { [MOCK_FAMILY_ID]: orders },
    shoppingListByOrder: approvedOrder ? { [approvedOrder.id]: shoppingList } : {},
    membersByFamily: { [MOCK_FAMILY_ID]: members },
    inviteByFamily: {
      [MOCK_FAMILY_ID]: {
        id: makeId(),
        familyId: MOCK_FAMILY_ID,
        code: MOCK_INVITE_CODE,
        expiresAt: addDaysToCalendarDate(todayCalendarDate(), 30) + 'T09:00:00.000+08:00',
        maxUses: 20,
        usedCount: 2,
        createdAt: nowIso(),
      },
    },
    reviewsByDish: reviews,
    chefHandoversByFamily: { [MOCK_FAMILY_ID]: [] },
    // 演示家庭一进来就有今天的出勤表：大厨恒在家，食客保持「未确认」，
    // 这样用户切到食客身份能立刻体验「先确认回家吃饭才能点菜」的引导流程。
    attendanceByFamily: {
      [MOCK_FAMILY_ID]: buildMockAttendanceDay({
        members,
        userId: createMockUser().id,
        date: todayCalendarDate(),
        settings: mealSlotSettings,
      }),
    },
    // v2.4：昨天晚餐已外出（海底捞）—— 记录页往前翻一天就能看到真实的外出卡片
    mealSlotSettingsByFamily: { [MOCK_FAMILY_ID]: mealSlotSettings },
    // v2.4 Wave B：昨天晚餐预置一张餐桌实拍——记录页往前翻一天就有相册可看
    mealPhotosByFamily: { [MOCK_FAMILY_ID]: createMockMealPhotos() },
    // v2.0：通知中心一进演示就有东西可看（未读 / 已读 / 跨家庭三种形态齐备）
    notifications,
    notificationsUnread: notifications.filter((item) => item.readAt === null).length,
  };
}

async function readPersistedSession(): Promise<PersistedSession | null> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }
    return sanitizePersisted(JSON.parse(raw));
  } catch {
    return null;
  }
}

function pickPersisted(state: AppState): PersistedSession {
  return {
    hasSeenOnboarding: state.hasSeenOnboarding,
    user: state.user,
    tokens: state.tokens,
    families: state.families,
    activeFamilyId: state.activeFamilyId,
    cart: state.cart,
    cartMealDate: state.cartMealDate,
    cartMealType: state.cartMealType,
    cartNote: state.cartNote,
    cartDinersCount: state.cartDinersCount,
    cartExpectedServeTime: state.cartExpectedServeTime,
    cartTasteTags: state.cartTasteTags,
    cartWishes: state.cartWishes,
    mealSlotSettingsByFamily: state.mealSlotSettingsByFamily,
    shoppingSyncQueue: state.shoppingSyncQueue,
    mealPhotosByFamily: state.mealPhotosByFamily,
  };
}

async function persistSession(state: AppState): Promise<void> {
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(pickPersisted(state)));
  } catch {
    // 本地缓存失败不该阻断主流程，静默即可
  }
}

function chefCount(members: FamilyMember[]): number {
  return members.filter((member) => member.role === CHEF_ROLE && member.status === 'active').length;
}

/**
 * 购物车行 -> 订单明细备注。
 * v1.8 起口味备注由「快捷标签 + 自由文本」两部分组成，提交时才拼成一段字符串，
 * 后端 OrderItem.remark 仍然只是一个自由文本字段，不需要新增契约。
 */
function composeCartRemark(line: CartLine): string | null {
  const tags = (line.remarkTags ?? []).join('、');
  const note = line.remark.trim();
  const merged = [tags, note].filter((part) => part.length > 0).join(' · ');
  return merged.length > 0 ? merged : null;
}

function orderMealLabel(order: MealOrder): string {
  return mealSlotLabel(order.mealDate, order.mealType);
}

// ------------------------------------------------------------------ 出勤（v1.8）

/** 出勤表 key：一天三顿各一条，`${mealDate}#${mealType}` 唯一定位 */
export function attendanceKey(mealDate: string, mealType: MealType): string {
  return `${mealDate}#${mealType}`;
}

/**
 * 本人在这餐的期望开饭时间（来自 `meal_attendances` 投影，而不是订单聚合值）。
 *
 * v2.0 P1-1：向导第 2 步的预填只能用这个。
 * 订单上的 `expectedServeTime` 是「大厨综合大家期望算出的建议」，把它当我自己的期望
 * 回填 → 提交时会把别人的时间写到我头上，还会覆盖我原来在面板上定的时间。
 */
function myServeTimeForSlot(
  state: AppState,
  mealDate: string,
  mealType: MealType,
  userId: string | null = state.user?.id ?? null,
): string | null {
  const familyId = state.activeFamilyId;
  if (!familyId) {
    return null;
  }
  const slot = state.attendanceByFamily[familyId]?.[attendanceKey(mealDate, mealType)] ?? null;
  return myExpectedServeTime(slot?.members ?? [], userId);
}

/**
 * 出勤表刷新后，把「还没被用户动过」的时间草稿对齐到我自己的期望时间。
 *
 * P1-1 的配套：预填值必须跟着真相走，但**绝不能覆盖用户的选择**——
 * 所以只要 `cartServeTimeTouched` 为真就直接跳过。
 */
function draftServeTimePatch(
  state: AppState,
  slots: Record<string, MealSlotAttendance>,
): Pick<AppState, 'cartExpectedServeTime'> | Record<string, never> {
  if (state.cartServeTimeTouched) {
    return {};
  }
  const slot = slots[attendanceKey(state.cartMealDate, state.cartMealType)] ?? null;
  if (!slot) {
    return {};
  }
  const mine = myExpectedServeTime(slot.members, state.user?.id ?? null);
  if (mine === state.cartExpectedServeTime) {
    return {};
  }
  return { cartExpectedServeTime: mine };
}

/** 还在接受出勤变化 / 加菜的订单状态（已完结的单不该被出勤人数改动） */
const ATTENDANCE_SYNCED_STATUSES: MealOrder['status'][] = ['OPEN', 'LOCKED', 'APPROVED'];

interface BuildAttendanceDayInput {
  members: FamilyMember[];
  userId: string | null;
  date: string;
  /** 上一版出勤表：保留大家已经表过的态，只补新成员 */
  previous?: Record<string, MealSlotAttendance>;
  /**
   * v2.4 餐次计划：外出 / 访客数 / 忌口汇总都从这里进 slot。
   * 不传 = 当天三餐都没有外出、零访客（老调用方无需改）。
   */
  settings?: Record<string, MealSlotSetting>;
}

/**
 * Mock 模式下生成某一天三顿饭的出勤表。
 * 大厨恒为 DINING（他做的饭自己总要吃，也保证 diningCount >= 1）；
 * 食客初始为 UNCONFIRMED，让「先确认回家吃饭再点菜」的引导真的能跑通。
 * 例外：种子订单里已经点过菜的食客直接落 DINING（v2.3 需求 1 的状态一致性）。
 */
function buildMockAttendanceDay({
  members,
  userId,
  date,
  previous,
  settings,
}: BuildAttendanceDayInput): Record<string, MealSlotAttendance> {
  const activeMembers = members.filter((member) => member.status === 'active');
  const day: Record<string, MealSlotAttendance> = {};
  for (const mealType of MEAL_TYPES) {
    const key = attendanceKey(date, mealType);
    const prev = previous?.[key];
    const prevByUser = new Map((prev?.members ?? []).map((entry) => [entry.userId, entry]));
    const seededDiners = seedOrderedDinerIds(date, mealType);
    const entries: MealAttendanceEntry[] = activeMembers.map((member) => {
      const prevEntry = prevByUser.get(member.userId);
      const status: AttendanceDisplayStatus =
        member.role === CHEF_ROLE
          ? 'DINING'
          : prevEntry?.status ??
            (seededDiners.includes(member.userId) ? 'DINING' : 'UNCONFIRMED');
      return {
        userId: member.userId,
        nickname: member.nickname,
        avatarUrl: member.avatarUrl ?? null,
        role: member.role,
        status,
        // v2.0：大厨默认带一个期望时间（否则演示里「综合建议时间」永远是空的）；
        // 不回家的人恒为 null，与契约一致
        expectedServeTime:
          status === 'NOT_DINING'
            ? null
            : prevEntry?.expectedServeTime ??
              (member.role === CHEF_ROLE ? DEFAULT_CHEF_SERVE_TIME[mealType] : null),
        // v2.3：异地字段跟着成员走，前端不自己推算（与真接口下发的完全同形）
        ...memberRegionFields(member),
        updatedAt: prevEntry?.updatedAt ?? null,
      };
    });
    const plan = buildServeTimePlan(mealType, entries);
    // v2.3/v2.4：点菜上限只认「这一餐谁真的在家」——常住人数 + 临时回家的异地家人 + 今日访客
    const setting = settings?.[mealSlotKey(date, mealType)];
    const guestCount = setting?.guestCount ?? 0;
    const cap = householdDishCap(
      entries,
      (memberId) => entries.find((entry) => entry.userId === memberId)?.status ?? 'UNCONFIRMED',
      undefined,
      { guestCount },
    );
    const myEntry = entries.find((entry) => entry.userId === userId);
    day[key] = {
      mealDate: date,
      mealType,
      diningCount: Math.max(1, countDiningMembers(entries) + guestCount),
      myStatus: myEntry?.status ?? 'UNCONFIRMED',
      myIsAwayFromChef: myEntry?.isAwayFromChef === true,
      residentCount: cap.residentCount,
      dishLimit: cap.dishLimit,
      dineOut: setting?.dineOut ?? false,
      venueName: setting?.venueName ?? null,
      dineOutNote: setting?.dineOutNote ?? null,
      guestCount,
      dietaryAlerts: aggregateDietaryAlerts(
        entries.map((entry) => {
          const member = activeMembers.find((row) => row.userId === entry.userId);
          return {
            status: entry.status,
            dietaryAvoidTags: member?.dietaryAvoidTags ?? [],
            dietaryNote: member?.dietaryNote ?? null,
          };
        }),
      ),
      suggestedServeTime: plan.suggestedServeTime,
      serveTimePlan: plan,
      members: entries,
    };
  }
  return day;
}

/**
 * v2.4 P1-1：Mock 模式下重建一条出勤 slot 的**唯一入口**。
 *
 * 为什么不能在各 action 里手拼 `MealSlotAttendance`：`setMealAttendance` /
 * `setMyServeTime` / `submitOrder` 以前各自只算 members / diningCount / plan，
 * 一旦有人改出勤或改时间，外出标记、餐厅名、备注、访客数与忌口汇总全部被抹掉，
 * 表现为「点了确认回家，外出卡片消失」「恢复时间后点菜上限退回常住人数」。
 * 真机靠服务端事务保证同一份真相，Mock 必须用这一条重建把它们补上。
 *
 * 入参只收「已经算好的 members」：调用方负责改好自己那一行，这里只负责
 * 把外部字段（外出 / 访客 / 忌口）拼回来并重算派生量（人数 / 上限 / 建议时间）。
 */
function rebuildMockAttendanceSlot(params: {
  /** 旧 slot（可能是种子里由 `buildMockAttendanceDay` 造的）；用来兜底外部字段 */
  previous: MealSlotAttendance | null;
  members: readonly MealAttendanceEntry[];
  /** 家庭成员表：忌口标签 / 备注只存在这里，slot 上的成员行不一定带 */
  activeMembers: readonly FamilyMember[];
  /** O22 的餐次计划；缺失时全部回落到 `previous` */
  setting: MealSlotSetting | null;
  userId: string | null;
  mealDate: string;
  mealType: MealType;
}): MealSlotAttendance {
  const { previous, activeMembers, setting, userId, mealDate, mealType } = params;
  const members = params.members;
  // 外出四件套：O22 优先，其次旧 slot 同名字段（O18 服务端已随 slot 下发），最后才是默认值
  const dineOut = setting?.dineOut ?? previous?.dineOut ?? false;
  const venueName = setting?.venueName ?? previous?.venueName ?? null;
  const dineOutNote = setting?.dineOutNote ?? previous?.dineOutNote ?? null;
  // 访客数必须同时抬高「人数」与「点菜上限」，否则大厨看到的上限和真正拦截的对不上
  const guestCount = setting?.guestCount ?? previous?.guestCount ?? 0;
  const diningCount = Math.max(1, countDiningMembers(members) + guestCount);
  const cap = householdDishCap(
    members,
    (memberId) => members.find((entry) => entry.userId === memberId)?.status ?? 'UNCONFIRMED',
    undefined,
    { guestCount },
  );
  const plan = buildServeTimePlan(mealType, members);
  const myEntry = members.find((entry) => entry.userId === userId);
  return {
    mealDate,
    mealType,
    diningCount,
    myStatus: myEntry?.status ?? previous?.myStatus ?? 'UNCONFIRMED',
    myIsAwayFromChef: myEntry?.isAwayFromChef === true,
    residentCount: cap.residentCount,
    dishLimit: cap.dishLimit,
    dineOut,
    venueName,
    dineOutNote,
    guestCount,
    // 忌口汇总跟着「最新成员表」走：本餐状态变了就不再算他
    dietaryAlerts: aggregateDietaryAlerts(
      members.map((entry) => {
        const member = activeMembers.find((row) => row.userId === entry.userId);
        return {
          status: entry.status,
          dietaryAvoidTags: entry.dietaryAvoidTags ?? member?.dietaryAvoidTags ?? [],
          dietaryNote: entry.dietaryNote ?? member?.dietaryNote ?? null,
        };
      }),
    ),
    suggestedServeTime: plan.suggestedServeTime,
    serveTimePlan: plan,
    members: [...members],
  };
}

/**
 * 把一条出勤 slot 写进状态树，并同步同餐次活跃订单的人数与聚合开饭时间。
 * v2.0：订单上的 `expectedServeTime` 只是 slot 里 `serveTimePlan` 的物化投影，
 * `APPROVED` 冻结时间（锅已下），只同步人数。
 */
function withAttendanceSlot(
  state: AppState,
  familyId: string,
  slot: MealSlotAttendance,
): Pick<AppState, 'attendanceByFamily' | 'ordersByFamily'> {
  const key = attendanceKey(slot.mealDate, slot.mealType);
  const plan = slot.serveTimePlan ?? null;
  const orders = (state.ordersByFamily[familyId] ?? []).map((order) => {
    if (
      order.mealDate !== slot.mealDate ||
      order.mealType !== slot.mealType ||
      !ATTENDANCE_SYNCED_STATUSES.includes(order.status)
    ) {
      return order;
    }
    const next: MealOrder = { ...order, dinersCount: slot.diningCount };
    if (plan && order.status !== 'APPROVED') {
      next.expectedServeTime = plan.suggestedServeTime;
      next.serveTimePlan = plan;
    }
    /**
     * P2-19：本地同步了元数据就顺手刷新 `updatedAt`。
     * 否则卡片上的时间戳还停在旧值，紧接着的写操作会带着「看起来没变」的版本
     * 去撞服务端版本号（表现为莫名其妙的一次 E4004 让用户重试）。
     */
    if (
      next.dinersCount !== order.dinersCount ||
      next.expectedServeTime !== order.expectedServeTime
    ) {
      next.updatedAt = nowIso();
    }
    return next;
  });
  return {
    attendanceByFamily: {
      ...state.attendanceByFamily,
      [familyId]: { ...(state.attendanceByFamily[familyId] ?? {}), [key]: slot },
    },
    ordersByFamily: { ...state.ordersByFamily, [familyId]: orders },
  };
}

// ------------------------------------------------------------------ 站内通知（v2.0）

/** 未读数永远从列表算，避免「列表 3 条、徽标 7」这种两套真相 */
export function countUnreadNotifications(list: readonly Notification[]): number {
  return list.filter((item) => item.readAt === null).length;
}

/** 倒序：新的在前（与服务端 N1 的 `created_at DESC, id DESC` 同序） */
export function sortNotifications(list: readonly Notification[]): Notification[] {
  return [...list].sort((a, b) => {
    if (a.createdAt === b.createdAt) {
      return a.id < b.id ? 1 : -1;
    }
    return a.createdAt < b.createdAt ? 1 : -1;
  });
}

interface MockNotificationInput {
  familyId: string;
  familyName: string | null;
  type: NotificationType;
  title: string;
  body: string;
  orderId?: string | null;
  mealDate?: string | null;
  mealType?: MealType | null;
}

/**
 * 造一条 Mock 通知。
 * 真机模式下通知全部由服务端落库，客户端只负责收到 WS 就 prepend；
 * 单机模式没有服务端，所以这里就是「本地写库」那一步。
 */
function makeMockNotification(input: MockNotificationInput, stamp: string): Notification {
  return {
    id: makeId(),
    familyId: input.familyId,
    familyName: input.familyName,
    type: input.type,
    title: input.title,
    body: input.body,
    orderId: input.orderId ?? null,
    mealDate: input.mealDate ?? null,
    mealType: input.mealType ?? null,
    payload: {},
    readAt: null,
    createdAt: stamp,
  };
}

/**
 * 写一条本地通知并同步未读数（Mock 的「事务 + 广播」合成一步）。
 * 注意：这里不做「不推给自己」过滤，调用方自己判断（例如食客点单才通知大厨）。
 */
function withMockNotification(
  state: AppState,
  notification: Notification,
): Pick<AppState, 'notifications' | 'notificationsUnread'> {
  const notifications = sortNotifications([
    notification,
    ...state.notifications.filter((item) => item.id !== notification.id),
  ]);
  return { notifications, notificationsUnread: countUnreadNotifications(notifications) };
}

/**
 * 演示家庭的默认餐次：
 *  1) 优先「离此刻最近」且还能点菜（OPEN）的餐次——进演示就是能动手点的状态；
 *  2) 没 OPEN 单就退而取最近的未完结餐次；
 *  3) 都没有就跟 `defaultMealSlot()` 走。
 * v1.4 起不再写死晚餐：早上进演示就是早餐，中午就是午餐。
 */
function demoOrderSlot(): {
  cartMealDate: string;
  cartMealType: MealType;
  order: MealOrder | null;
} {
  const now = Date.now();
  const byDistance = createMockOrders()
    .filter(
      (order) =>
        order.status === 'OPEN' || order.status === 'LOCKED' || order.status === 'APPROVED',
    )
    .sort(
      (a, b) => Math.abs(getOrderAnchorTimestamp(a) - now) - Math.abs(getOrderAnchorTimestamp(b) - now),
    );
  const nearest = byDistance.find((order) => order.status === 'OPEN') ?? byDistance[0];
  if (nearest) {
    return {
      cartMealDate: nearest.mealDate,
      cartMealType: nearest.mealType,
      order: nearest,
    };
  }
  const fallback = defaultMealSlot();
  return { cartMealDate: fallback.mealDate, cartMealType: fallback.mealType, order: null };
}

/**
 * 某餐次「还在进行」的那张订单。
 * 餐次槽位唯一（`uq_order_slot_active`），所以最多只有一张；
 * 出勤 / 开饭时间的写入都要先把这张单找出来再改。
 */
function activeOrderInSlot(
  orders: readonly MealOrder[],
  mealDate: string,
  mealType: MealType,
): MealOrder | null {
  return (
    orders.find(
      (order) =>
        order.mealDate === mealDate &&
        order.mealType === mealType &&
        (order.status === 'OPEN' ||
          order.status === 'LOCKED' ||
          order.status === 'APPROVED'),
    ) ?? null
  );
}

/**
 * 本餐已被家人选中的菜：dishId → 点菜人。
 * 只算未完结餐次（OPEN / LOCKED / APPROVED）里 status !== 'REJECTED' 的明细：
 * 驳回的菜大厨明确不做，不该再拦着家人重点；已完结/已取消的单也不拦。
 * 与后端 O2 的 E4009 完全同源，前端提前拦截只是为了少一次失败往返。
 */
export function takenDishesInSlot(
  orders: MealOrder[],
  mealDate: string,
  mealType: MealType,
): Map<string, { requesterId: string; requesterName: string }> {
  const taken = new Map<string, { requesterId: string; requesterName: string }>();
  const order = orders.find(
    (candidate) =>
      candidate.mealDate === mealDate &&
      candidate.mealType === mealType &&
      (candidate.status === 'OPEN' ||
        candidate.status === 'LOCKED' ||
        candidate.status === 'APPROVED'),
  );
  if (!order) {
    return taken;
  }
  for (const item of order.items) {
    if (item.status === 'REJECTED' || taken.has(item.dishId)) {
      continue;
    }
    taken.set(item.dishId, {
      requesterId: item.requesterId,
      requesterName: item.requesterName,
    });
  }
  return taken;
}

/** store 内部用：从给定 state 算出撞菜的购物车行 */
function conflictedCartLines(
  state: AppState,
): { kept: CartLine[]; removed: CartLine[] } {
  const familyId = state.activeFamilyId;
  if (!familyId || state.cart.length === 0) {
    return { kept: state.cart, removed: [] };
  }
  const taken = takenDishesInSlot(
    state.ordersByFamily[familyId] ?? [],
    state.cartMealDate,
    state.cartMealType,
  );
  const kept: CartLine[] = [];
  const removed: CartLine[] = [];
  for (const line of state.cart) {
    if (taken.has(line.dishId)) {
      removed.push(line);
    } else {
      kept.push(line);
    }
  }
  return { kept, removed };
}

/** 列表页要「先看到最新」：按餐次日期倒序，同日按更新先后倒序 */
function sortOrders(orders: MealOrder[]): MealOrder[] {
  return [...orders].sort((a, b) => {
    if (a.mealDate === b.mealDate) {
      return a.updatedAt < b.updatedAt ? 1 : -1;
    }
    return a.mealDate < b.mealDate ? 1 : -1;
  });
}

/** 一天 = 24h 毫秒，给「15 天未评」判定用 */
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 开饭本地系统通知（v1.5）。
 *
 * 只做三件事：web / 缺原生模块直接跳过 → 静默查权限（不弹授权弹窗）→ 有权限才发一条即时通知。
 * v2.3.1：加载一律走 `loadNotificationsSafe()`（先探活再 import）。
 * 直接 `import('expo-notifications')` 在缺 `ExpoApplication` 等原生模块时会被 Metro 的
 * `guardedLoadModule` 上报为 fatal error 弹红屏，try/catch 拦不住——点「完成出餐」必崩。
 */
async function notifyLocalMealReady(mealLabel: string): Promise<void> {
  const Notifications = await loadNotificationsSafe();
  if (!Notifications) {
    return;
  }
  try {
    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted) {
      return;
    }
    await Notifications.scheduleNotificationAsync({
      content: {
        title: '🎉 开饭啦',
        body: `${mealLabel}已做好，快来吃饭并给菜品打分吧`,
        sound: true,
      },
      // null = 立即推送，不排队（做成定时的话人可能已经吃完了）
      trigger: null,
    });
  } catch {
    // 权限、通道、模块任一环节出错都静默放弃
  }
}

/** 这单「可以吃」的菜：驳回的不算，一个都没点头的空单也不算 */
function reviewableItems(order: MealOrder): OrderItem[] {
  return order.items.filter(
    (item) => item.status === 'CONFIRMED' || item.status === 'ADJUSTED',
  );
}

/** 某位食客是否已经评过这单的这道菜（订单内嵌 reviews 就是唯一真相） */
function hasReviewed(
  order: MealOrder,
  dishId: string,
  authorId: string,
): boolean {
  return (order.reviews ?? []).some(
    (review) => review.dishId === dishId && review.authorId === authorId,
  );
}

/** 订单完结到现在的天数（用 completedAt，缺省用 mealDate 当天中午作作近似） */
function daysSinceCompleted(order: MealOrder, now: Date): number {
  const completedAt = order.completedAt
    ? new Date(order.completedAt)
    : new Date(`${order.mealDate}T12:00:00`);
  const diff = now.getTime() - completedAt.getTime();
  return diff / DAY_MS;
}

/**
 * 我还没评的菜（v1.5 必评引导的唯一数据源）。
 *
 * 只算「已完结、还在 15 天窗口内、我点过而且我还没评」的菜：
 * 超过 15 天系统已经默认好评，再去催人反而是打扰。
 */
export interface PendingReviewDish {
  order: MealOrder;
  dishId: string;
  dishName: string;
  /** 距离系统自动默认好评还有几天（至少 0） */
  daysLeft: number;
}

/** 订单日期区间查询（今天 / 昨天 / 近 7 天 / 指定日期都由它兜底） */
export interface OrderDateRange {
  /** 单日查询（优先级最高） */
  date?: string;
  fromDate?: string;
  toDate?: string;
}

/** 页面侧过滤：只靠本地已加载的订单就能切日期，不必每次都打网络 */
export function matchesOrderDateRange(
  mealDate: string,
  range: OrderDateRange,
): boolean {
  if (range.date) {
    return mealDate === range.date;
  }
  if (range.fromDate && range.toDate) {
    return mealDate >= range.fromDate && mealDate <= range.toDate;
  }
  if (range.fromDate) {
    return mealDate >= range.fromDate;
  }
  if (range.toDate) {
    return mealDate <= range.toDate;
  }
  return mealDate === todayCalendarDate();
}

/** 按 id 去重后合并（远端拉回来的区间订单不覆盖本地更新过的同一单） */
function mergeOrders(current: MealOrder[], incoming: MealOrder[]): MealOrder[] {
  const byId = new Map<string, MealOrder>();
  for (const order of current) {
    byId.set(order.id, order);
  }
  for (const order of incoming) {
    const existing = byId.get(order.id);
    // 同一单以 version 更大的（或本地的）为准，避免旧响应把刚收尾的单打回 APPROVED
    if (!existing || order.version >= existing.version) {
      byId.set(order.id, order);
    }
  }
  return sortOrders(Array.from(byId.values()));
}

export function selectPendingReviews(state: AppState): PendingReviewDish[] {
  const familyId = state.activeFamilyId;
  const userId = state.user?.id;
  if (!familyId || !userId) {
    return [];
  }
  const now = new Date();
  const result: PendingReviewDish[] = [];
  for (const order of state.ordersByFamily[familyId] ?? []) {
    if (order.status !== 'COMPLETED') {
      continue;
    }
    const age = daysSinceCompleted(order, now);
    if (age >= AUTO_REVIEW_DAYS) {
      continue;
    }
    for (const item of reviewableItems(order)) {
      if (item.requesterId !== userId || hasReviewed(order, item.dishId, userId)) {
        continue;
      }
      result.push({
        order,
        dishId: item.dishId,
        dishName: item.dishName,
        daysLeft: Math.max(0, Math.ceil(AUTO_REVIEW_DAYS - age)),
      });
    }
  }
  return result;
}

/** 评价成功后的 toast 文案：三档评价与纯文字反馈要说得不一样 */
function reviewToastText(rating: ReviewRating | undefined, reaction: ReviewReaction): string {
  switch (rating) {
    case 'EXCELLENT':
      return '🌟 给了「优」，大厨看到会最有劲';
    case 'GOOD':
      return '👍 给了「良」，谢谢你的评分';
    case 'AVERAGE':
      return '🤔 给了「中」，大厨会想办法改进';
    default:
      return reaction === 'LIKE'
        ? '👍 已夸给大厨听：好吃再做！'
        : '反馈记下了，下次做这道菜会提醒大厨';
  }
}

/**
 * 15 天自动默认好评（Mock 侧的“定时任务”）。
 *
 * bootstrap / enterDemo / 切身份时跑一遍，把已经超过 15 天还没人评的菜补上
 * `rating: 'EXCELLENT', isAutoDefault: true`，历史餐次就不会永远是「待评价」。
 * 幂等：已有任何人评过的菜不再补；补过一次的菜不会补第二次。
 */
function withAutoDefaultReviews(
  orders: MealOrder[],
  now: Date = new Date(),
): { orders: MealOrder[]; changed: boolean } {
  let changed = false;
  const next = orders.map((order) => {
    if (order.status !== 'COMPLETED') {
      return order;
    }
    if (daysSinceCompleted(order, now) < AUTO_REVIEW_DAYS) {
      return order;
    }
    const additions = reviewableItems(order)
      .filter((item) => !hasReviewed(order, item.dishId, item.requesterId))
      .map((item) =>
        autoDefaultOrderReview({
          id: makeId(),
          dishId: item.dishId,
          authorId: item.requesterId,
          authorName: item.requesterName,
          createdAt: now.toISOString(),
        }),
      );
    if (additions.length === 0) {
      return order;
    }
    changed = true;
    return { ...order, reviews: [...(order.reviews ?? []), ...additions] };
  });
  return { orders: next, changed };
}

const SHOPPING_GROUP_ORDER: IngredientCategory[] = ['MAIN', 'AUXILIARY', 'SEASONING'];

/**
 * 买菜清单条目的「已买 / 常备」增量搬迁（store 与 WS 事件共用）。
 *
 * 归属以**容器**为准：分组里的条目算今日必买，`pantryItems` 里的算家里已有。
 * 不能只翻 isPantryStaple 字段——手动增补项不带该字段，翻一次就会在两个容器里都找不到它。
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
  const wasInPantry = !groupIds.has(itemId);
  const nextIsPantry = patch.isPantryStaple ?? wasInPantry;
  const moved: ShoppingListItem = {
    ...target,
    isBought: patch.isBought ?? target.isBought,
    isPantryStaple: nextIsPantry,
    inPantrySection: nextIsPantry,
    updatedAt: nowIso(),
  };

  const others = [...list.groups.flatMap((group) => group.items), ...list.pantryItems].filter(
    (item) => item.id !== itemId,
  );
  const stayInGroups = others.filter((item) => groupIds.has(item.id));
  const stayInPantry = others.filter((item) => !groupIds.has(item.id));

  const bucket = new Map<IngredientCategory, ShoppingListItem[]>(
    SHOPPING_GROUP_ORDER.map((category) => [category, []] as [IngredientCategory, ShoppingListItem[]]),
  );
  for (const item of stayInGroups) {
    bucket.get(item.category)?.push(item);
  }
  if (!nextIsPantry) {
    bucket.get(moved.category)?.push(moved);
  }

  const groups = SHOPPING_GROUP_ORDER.map((category) => ({
    category,
    items: bucket.get(category) ?? [],
  })).filter((group) => group.items.length > 0);

  return {
    ...list,
    groups,
    pantryItems: nextIsPantry ? [...stayInPantry, moved] : stayInPantry,
  };
}

// ------------------------------------------------------------------ store

export const useAppStore = create<AppStore>()((set, get) => ({
  isHydrated: false,
  hasSeenOnboarding: false,
  hasSeenNotificationPitch: false,

  user: null,
  tokens: null,
  isAuthenticated: false,
  authBusy: false,
  authError: null,

  families: [],
  activeFamilyId: null,
  demoUserId: null,
  ...emptySeed(),
  shoppingSyncQueue: [],
  shoppingSyncReplaying: false,
  pendingOpenOrderSheet: null,

  cart: [],
  cartMealDate: todayCalendarDate(),
  cartMealType: 'DINNER',
  cartNote: '',
  cartDinersCount: null,
  cartExpectedServeTime: null,
  cartServeTimeTouched: false,
  cartTasteTags: [],
  cartWishes: [],

  toast: null,
  isOffline: false,
  notifications: [],
  notificationsNextCursor: null,
  notificationsUnread: 0,
  notificationsLoading: false,
  lastSubmittedOrderId: null,
  realtimeStatus: 'idle',
  workspaceLoading: false,

  // ---------------------------------------------------------------- 启动

  async bootstrap() {
    if (get().isHydrated) {
      return;
    }

    // token 读写 / 刷新回调全部走 store，api-client 保持零依赖
    configureApiClient({
      getAccessToken: () => get().tokens?.accessToken ?? null,
      getRefreshToken: () => get().tokens?.refreshToken ?? null,
      onTokensRefreshed: (tokens) => {
        set({ tokens });
        void persistSession(get());
      },
      // Mock transport 需要当前会话才能返回正确的 /auth/me，随登录态一起更新
      mockTransport: createMockTransport(),
      onSessionExpired: () => {
        set({
          user: null,
          tokens: null,
          isAuthenticated: false,
          families: [],
          activeFamilyId: null,
          notifications: [],
          notificationsNextCursor: null,
          notificationsUnread: 0,
        });
        void persistSession(get());
        get().showToast('登录态过期了，请重新登录', 'warn');
      },
    });

    const slot = defaultMealSlot();
    const persisted = await readPersistedSession();
    // 真实模式不能把演示家庭的种子数据塞进来：否则菜库里会凭空多出「王家小馆」的菜，
    // 而 familyId 对不上，排查起来像幽灵数据。
    const seed = realMode() ? emptySeed() : demoSeed();

    // v2.4 离线打勾队列：独立存储键优先（它比会话缓存更频繁写入），
    // 缺失时回退到会话快照，最后才是空队列。
    const offlineQueue = await readShoppingSyncQueue();

    if (persisted) {
      set({
        ...seed,
        isHydrated: true,
        hasSeenOnboarding: persisted.hasSeenOnboarding,
        user: persisted.user,
        tokens: persisted.tokens,
        isAuthenticated: Boolean(persisted.user && persisted.tokens),
        families: persisted.families,
        activeFamilyId: persisted.activeFamilyId,
        cart: persisted.cart,
        cartMealDate: persisted.cartMealDate ?? slot.mealDate,
        cartMealType: persisted.cartMealType ?? slot.mealType,
        cartNote: persisted.cartNote ?? '',
        cartDinersCount: persisted.cartDinersCount,
        cartExpectedServeTime: persisted.cartExpectedServeTime,
        // 持久化草稿里如果已经带了时间，说明用户上次主动选过 → 视为「已触碰」，
        // 重启后提交仍按他的选择发送（而不是被当成预填值省略）
        cartServeTimeTouched: persisted.cartExpectedServeTime !== null,
        cartTasteTags: persisted.cartTasteTags,
        cartWishes: persisted.cartWishes,
        // v2.4：Mock 单机重启后仍能看到「外出 / 有客」设置
        mealSlotSettingsByFamily:
          Object.keys(persisted.mealSlotSettingsByFamily ?? {}).length > 0
            ? persisted.mealSlotSettingsByFamily
            : seed.mealSlotSettingsByFamily,
        // v2.4 Wave B：相册同样要重启可恢复。
        // P1-2：只有「旧缓存里根本没存过这个字段」（`=== undefined`）才用种子演示照片；
        // 只要存过（哪怕内容是 `{ [familyId]: [] }`），就以缓存为准——
        // 否则用户把演示相册删光后重启，6 张演示图会一张不少地活回来。
        mealPhotosByFamily:
          persisted.mealPhotosByFamily !== undefined
            ? persisted.mealPhotosByFamily
            : seed.mealPhotosByFamily,
        shoppingSyncQueue:
          offlineQueue.length > 0 ? offlineQueue : persisted.shoppingSyncQueue,
      });
    } else {
      set({
        ...seed,
        isHydrated: true,
        cartMealDate: slot.mealDate,
        cartMealType: slot.mealType,
        shoppingSyncQueue: offlineQueue,
      });
    }

    // v2.4：App 从后台切回前台时自动串行重放离线勾选（菜市场里信号恢复的典型时机）
    registerShoppingSyncForegroundFlush(get);
    if (get().shoppingSyncQueue.length > 0) {
      void get().flushShoppingSyncQueue();
    }

    // 真实模式：本地有 token 就用 /auth/me 验一次并拉全量工作区。
    // 失败不要直接静默登出——用户可能只是断网，保留购物车草稿，提示重登。
    if (realMode() && get().tokens) {
      try {
        const me = await remote.meRemote();
        const families = me.families.map((summary) =>
          familyFromSummary(summary, me.user.id),
        );
        const currentId = get().activeFamilyId;
        const activeFamily =
          families.find((family) => family.id === currentId) ?? families[0] ?? null;
        set({
          user: me.user,
          families,
          isAuthenticated: true,
          activeFamilyId: activeFamily?.id ?? null,
          // 视角跟着「我在这个家的角色」走，避免持久化的旧视角把食客卡在厨房页
        });
        await get().refreshWorkspace();
      } catch {
        set({
          user: null,
          tokens: null,
          isAuthenticated: false,
          families: [],
          activeFamilyId: null,
        });
        get().showToast('登录态过期了，请重新登录（购物车草稿还在）', 'warn');
      }
    }

    // 只有真实模式且已登录才会真的连（Mock 模式下 connect() 直接返回）
    get().connectRealtime();
    // v2.0：进 App 就拉一页通知，铃铛未读数不能等到用户点开才准
    if (realMode() && get().isAuthenticated) {
      void get().loadNotifications({ reset: true });
    }
    await persistSession(get());
  },

  async completeOnboarding() {
    set({ hasSeenOnboarding: true });
    await persistSession(get());
  },

  markNotificationPitchSeen() {
    set({ hasSeenNotificationPitch: true });
  },

  showToast(message, tone = 'info') {
    set({ toast: { id: nextToastId(), message, tone } });
  },

  dismissToast() {
    set({ toast: null });
  },

  setOffline(offline) {
    set({ isOffline: offline });
  },

  // ---------------------------------------------------------------- 账号

  async login(input) {
    set({ authBusy: true, authError: null });
    try {
      if (realMode()) {
        const session = await remote.loginRemote({
          email: input.email.trim().toLowerCase(),
          password: input.password,
        });
        const families = session.families.map((summary) =>
          familyFromSummary(summary, session.user.id),
        );
        const active = families[0] ?? null;
        set({
          user: session.user,
          tokens: session.tokens,
          isAuthenticated: true,
          authBusy: false,
          families,
          activeFamilyId: active?.id ?? null,
        });
        await persistSession(get());
        await get().refreshWorkspace();
        get().connectRealtime();
        return { ok: true, message: '欢迎回来' };
      }

      const user = createMockUser();
      const isDemo =
        input.email.trim().toLowerCase() === MOCK_DEMO_ACCOUNT.email &&
        input.password === MOCK_DEMO_ACCOUNT.password;

      if (!isDemo) {
        // Mock 模式：任意合法邮箱 + ≥8 位密码视为「新账号」，走创建/加入家庭引导
        const fresh: UserProfile = {
          ...user,
          id: makeId(),
          email: input.email.trim().toLowerCase(),
          nickname: input.email.split('@')[0] ?? '家人',
        };
        set({
          user: fresh,
          tokens: createMockTokens(),
          isAuthenticated: true,
          authBusy: false,
          families: [],
          activeFamilyId: null,
        });
        await persistSession(get());
        return { ok: true, message: '登录成功' };
      }

      const demoFamilies = [createMockFamily()];
      set({
        user,
        tokens: createMockTokens(),
        isAuthenticated: true,
        authBusy: false,
        families: demoFamilies,
        activeFamilyId: MOCK_FAMILY_ID,
        // 演示账号进来就落到那张「已填好用餐信息 + 有心愿菜」的订单所在餐次
        ...demoOrderSlot(),
      });
      await persistSession(get());
      return { ok: true, message: '欢迎回来' };
    } catch (error) {
      return { ok: false, message: errorMessage(error, '登录没成功，稍后再试') };
    } finally {
      if (get().authBusy) {
        set({ authBusy: false });
      }
    }
  },

  async register(input) {
    set({ authBusy: true, authError: null });
    try {
      if (realMode()) {
        const session = await remote.registerRemote({
          email: input.email.trim().toLowerCase(),
          password: input.password,
          nickname: input.nickname?.trim() || undefined,
        });
        const families = session.families.map((summary) =>
          familyFromSummary(summary, session.user.id),
        );
        set({
          user: session.user,
          tokens: session.tokens,
          isAuthenticated: true,
          authBusy: false,
          families,
          activeFamilyId: families[0]?.id ?? null,
        });
        await persistSession(get());
        await get().refreshWorkspace();
        get().connectRealtime();
        return { ok: true, message: '账号建好了' };
      }

      const fresh: UserProfile = {
        ...createMockUser(),
        id: makeId(),
        email: input.email.trim().toLowerCase(),
        nickname: input.nickname?.trim() || (input.email.split('@')[0] ?? '家人'),
      };
      set({
        user: fresh,
        tokens: createMockTokens(),
        isAuthenticated: true,
        authBusy: false,
        families: [],
        activeFamilyId: null,
      });
      await persistSession(get());
      return { ok: true, message: '账号建好了' };
    } catch (error) {
      return { ok: false, message: errorMessage(error, '注册没成功，稍后再试') };
    } finally {
      if (get().authBusy) {
        set({ authBusy: false });
      }
    }
  },

  async loginWithApple(input) {
    if (!realMode()) {
      // Apple 登录在 Mock 下等价于「以 Apple 中继账号进演示家庭」
      return get().enterDemo();
    }
    set({ authBusy: true, authError: null });
    try {
      const session = await remote.appleLoginRemote({
        identityToken: input.identityToken,
        authorizationCode: input.authorizationCode,
        nickname: input.nickname,
      });
      const families = session.families.map((summary) =>
        familyFromSummary(summary, session.user.id),
      );
      set({
        user: session.user,
        tokens: session.tokens,
        isAuthenticated: true,
        authBusy: false,
        families,
        activeFamilyId: families[0]?.id ?? null,
      });
      await persistSession(get());
      await get().refreshWorkspace();
      get().connectRealtime();
      return { ok: true, message: '欢迎回来' };
    } catch (error) {
      return { ok: false, message: errorMessage(error, 'Apple 登录没成功') };
    } finally {
      if (get().authBusy) {
        set({ authBusy: false });
      }
    }
  },

  async enterDemo() {
    if (realMode()) {
      // 真实模式没有「演示家庭」这个后门，如实告知而不是假装成功
      return {
        ok: false,
        message: '演示家庭只在 Mock 模式下提供，请用邮箱登录',
      };
    }
    const user = createMockUser();
    // 餐次不再写死晚餐：选离此刻最近的那一顿未完结餐次，用餐元数据也直接跟着那张单走，
    // 这样早上进演示看到的是早餐、中午是午餐，不会出现「进来先看一顿晚饭」的错位。
    const { order: demoOrder, cartMealDate, cartMealType } = demoOrderSlot();
    const activeMembers = createMockMembers().filter((member) => member.status === 'active');
    set({
      user,
      tokens: createMockTokens(),
      isAuthenticated: true,
      authBusy: false,
      authError: null,
      families: [createMockFamily()],
      activeFamilyId: MOCK_FAMILY_ID,
      cartMealDate,
      cartMealType,
      cartDinersCount: demoOrder?.dinersCount ?? (activeMembers.length || null),
      // 用演示大厨自己的期望时间预填（不是订单聚合值）。
      // 这里直接按 MOCK_FAMILY_ID 取出勤行：首次进演示时 activeFamilyId 还没写进 state，
      // 走 myServeTimeForSlot 会拿到 null，向导就会误显示「还没定过时间」。
      cartExpectedServeTime: myExpectedServeTime(
        get().attendanceByFamily[MOCK_FAMILY_ID]?.[
          attendanceKey(cartMealDate, cartMealType)
        ]?.members ?? [],
        user.id,
      ),
      cartServeTimeTouched: false,
      cartTasteTags: demoOrder?.tasteTags ?? [],
    });
    await persistSession(get());
    get().showToast('已进入演示家庭「王家小馆」', 'success');
    return { ok: true, message: '已进入演示家庭' };
  },

  async requestPasswordReset(email) {
    const trimmed = email.trim();
    if (trimmed.length === 0) {
      return { ok: false, message: '请先填邮箱' };
    }
    if (realMode()) {
      try {
        await remote.passwordResetRemote(trimmed);
      } catch (error) {
        return { ok: false, message: errorMessage(error, '邮件没发出去，稍后再试') };
      }
    }
    return { ok: true, message: `重置邮件已经发到 ${trimmed}，10 分钟内有效` };
  },

  async logout() {
    const refreshToken = get().tokens?.refreshToken ?? null;
    if (realMode() && refreshToken) {
      try {
        await remote.logoutRemote(refreshToken);
      } catch {
        // 登出接口失败也要把本地清干净，否则用户会被卡在「看起来已登录」的状态
      }
    }
    get().disconnectRealtime();
    set({
      user: null,
      tokens: null,
      isAuthenticated: false,
      families: [],
      activeFamilyId: null,
      demoUserId: null,
      chefHandoversByFamily: {},
      // v2.4：离职前把没同步的勾选清掉，不能让下一个人接手到别人的待同步项
      mealSlotSettingsByFamily: {},
      // 餐桌相册也是家庭隐私：退出登录后不能留给下一个人看
      mealPhotosByFamily: {},
      shoppingSyncQueue: [],
      shoppingSyncReplaying: false,
      // 一次性跨页信号不能留给下一个登录的人
      pendingOpenOrderSheet: null,
      cart: [],
      cartNote: '',
      cartDinersCount: null,
      cartExpectedServeTime: null,
      cartTasteTags: [],
      cartWishes: [],
      // 退出登录后通知也清空：下一个人登录不能看到上一个人的消息
      notifications: [],
      notificationsNextCursor: null,
      notificationsUnread: 0,
      notificationsLoading: false,
      lastSubmittedOrderId: null,
    });
    await persistSession(get());
    void writeShoppingSyncQueue([]);
  },

  async updateProfile(patch) {
    const user = get().user;
    if (!user) {
      return { ok: false, message: '请先登录' };
    }
    const nickname = patch.nickname?.trim();
    if (nickname !== undefined && nickname.length === 0) {
      return { ok: false, message: '昵称不能空着，家人要靠它认出你' };
    }
    if (realMode()) {
      try {
        const updated = await remote.updateProfileRemote({
          nickname,
          avatarUrl: patch.avatarUrl,
        });
        set((state) => ({
          user: updated,
          families: state.families,
        }));
      } catch (error) {
        return { ok: false, message: errorMessage(error, '资料没保存成功') };
      }
    } else {
      set({ user: { ...user, ...patch, nickname: nickname ?? user.nickname } });
    }

    // 成员列表里的昵称/头像要跟着变，否则同一个家里会看到两个名字
    set((state) => {
      const next: Record<string, FamilyMember[]> = {};
      for (const [familyId, members] of Object.entries(state.membersByFamily)) {
        next[familyId] = members.map((member) =>
          member.userId === user.id
            ? {
                ...member,
                nickname: nickname ?? member.nickname,
                avatarUrl: patch.avatarUrl !== undefined ? patch.avatarUrl : member.avatarUrl,
              }
            : member,
        );
      }
      return { membersByFamily: next };
    });
    await persistSession(get());
    get().showToast('资料更新好了', 'success');
    return { ok: true, message: '已保存' };
  },

  async requestAccountDeletion(password) {
    const user = get().user;
    if (!user) {
      return { ok: false, message: '请先登录' };
    }
    if (user.deleteRequestedAt) {
      return { ok: false, message: '已经在冷静期里了，可以在下方撤回申请' };
    }
    let requestedAt = nowIso();
    if (realMode()) {
      try {
        const res = await remote.requestAccountDeletionRemote(password);
        requestedAt = res.deleteRequestedAt;
      } catch (error) {
        return { ok: false, message: errorMessage(error, '注销申请没提交成功') };
      }
    }

    set({ user: { ...user, deleteRequestedAt: requestedAt } });
    await persistSession(get());
    get().showToast(`注销申请已提交，${ACCOUNT_DELETION_COOLDOWN_DAYS} 天内可随时撤回`, 'warn');
    return { ok: true, message: '已进入冷静期' };
  },

  async cancelAccountDeletion() {
    const user = get().user;
    if (!user) {
      return { ok: false, message: '请先登录' };
    }
    if (!user.deleteRequestedAt) {
      return { ok: false, message: '当前没有待执行的注销申请' };
    }
    if (realMode()) {
      try {
        await remote.cancelAccountDeletionRemote();
      } catch (error) {
        return { ok: false, message: errorMessage(error, '撤回没成功，稍后再试') };
      }
    }
    set({ user: { ...user, deleteRequestedAt: null } });
    await persistSession(get());
    get().showToast('注销申请已撤回，账号和菜库都还在', 'success');
    return { ok: true, message: '已撤回' };
  },

  // ---------------------------------------------------------------- 家庭

  async createFamily(name) {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      return { ok: false, message: '给家里起个名字吧，比如「王家小馆」' };
    }
    const user = get().user;
    if (!user) {
      return { ok: false, message: '请先登录' };
    }

    if (realMode()) {
      try {
        const created = await remote.createFamilyRemote(trimmed);
        set((state) => ({
          families: [...state.families.filter((item) => item.id !== created.id), created],
          activeFamilyId: created.id,
          ...EMPTY_CART_DRAFT,
        }));
        await persistSession(get());
        await get().refreshWorkspace();
        get().showToast(`「${trimmed}」建好了，先去菜库添几道拿手菜`, 'success');
        return { ok: true, message: '家庭创建成功', id: created.id };
      } catch (error) {
        return { ok: false, message: errorMessage(error, '家庭没建成，稍后再试') };
      }
    }

    const family: Family = {
      id: makeId(),
      name: trimmed,
      createdBy: user.id,
      role: CHEF_ROLE,
      memberCount: 1,
      createdAt: nowIso(),
    };
    const member: FamilyMember = {
      id: makeId(),
      familyId: family.id,
      userId: user.id,
      nickname: user.nickname,
      avatarUrl: user.avatarUrl,
      role: CHEF_ROLE,
      status: 'active',
      isOwner: true,
      joinedAt: nowIso(),
    };

    set((state) => ({
      families: [...state.families, family],
      activeFamilyId: family.id,
      membersByFamily: { ...state.membersByFamily, [family.id]: [member] },
      dishesByFamily: { ...state.dishesByFamily, [family.id]: [] },
      ordersByFamily: { ...state.ordersByFamily, [family.id]: [] },
      inviteByFamily: {
        ...state.inviteByFamily,
        [family.id]: {
          id: makeId(),
          familyId: family.id,
          code: makeInviteCode(),
          expiresAt: addDaysToCalendarDate(todayCalendarDate(), 30) + 'T09:00:00.000+08:00',
          maxUses: 20,
          usedCount: 0,
          createdAt: nowIso(),
        },
      },
      ...EMPTY_CART_DRAFT,
    }));
    await persistSession(get());
    get().showToast(`「${trimmed}」建好了，先去菜库添几道拿手菜`, 'success');
    return { ok: true, message: '家庭创建成功' };
  },

  async joinFamily(code) {
    const normalized = code.trim().toUpperCase();
    const user = get().user;
    if (!user) {
      return { ok: false, message: '请先登录' };
    }
    if (!/^[A-Z0-9]{8}$/.test(normalized)) {
      return { ok: false, message: '邀请码是 8 位字母或数字，再核对一下' };
    }

    const existing = get().families.find((family) => family.id === MOCK_FAMILY_ID);

    if (realMode()) {
      try {
        const joined = await remote.joinFamilyRemote(normalized);
        set((state) => ({
          families: [
            ...state.families.filter((item) => item.id !== joined.family.id),
            joined.family,
          ],
          activeFamilyId: joined.family.id,
          ...EMPTY_CART_DRAFT,
        }));
        await persistSession(get());
        await get().refreshWorkspace();
        get().showToast(`进了「${joined.family.name}」，今晚想吃什么？`, 'success');
        return { ok: true, message: '加入成功', id: joined.family.id };
      } catch (error) {
        return { ok: false, message: errorMessage(error, '邀请码无效、已过期或已达上限') };
      }
    }

    if (normalized !== MOCK_INVITE_CODE) {
      return { ok: false, message: '邀请码无效、已过期或已达上限，让大厨重新生成一个' };
    }
    if (existing && existing.role === CHEF_ROLE) {
      return { ok: false, message: '你已经是这个家庭的成员了' };
    }

    const family: Family = existing ? { ...existing, role: DINER_ROLE } : createMockFamily();

    set((state) => {
      const members = state.membersByFamily[MOCK_FAMILY_ID] ?? createMockMembers();
      const alreadyIn = members.some((member) => member.userId === user.id);
      const nextMembers = alreadyIn
        ? members
        : [
            ...members,
            {
              id: makeId(),
              familyId: MOCK_FAMILY_ID,
              userId: user.id,
              nickname: user.nickname,
              avatarUrl: user.avatarUrl,
              role: DINER_ROLE,
              status: 'active' as const,
              isOwner: false,
              joinedAt: nowIso(),
            },
          ];
      const families = existing
        ? state.families.map((item) =>
            item.id === MOCK_FAMILY_ID
              ? { ...item, role: DINER_ROLE, memberCount: nextMembers.length }
              : item,
          )
        : [...state.families, { ...family, memberCount: nextMembers.length }];

      return {
        families,
        activeFamilyId: MOCK_FAMILY_ID,
        membersByFamily: { ...state.membersByFamily, [MOCK_FAMILY_ID]: nextMembers },
        ...EMPTY_CART_DRAFT,
      };
    });
    await persistSession(get());
    get().showToast(`进了「${family.name}」，今晚想吃什么？`, 'success');
    return { ok: true, message: '加入成功' };
  },

  switchFamily(familyId) {
    const state = get();
    if (state.activeFamilyId === familyId) {
      return;
    }
    const family = state.families.find((item) => item.id === familyId);
    if (!family) {
      return;
    }
    const nextQueue = pruneShoppingSyncQueue(state.shoppingSyncQueue, familyId);
    set({
      activeFamilyId: familyId,
      ...EMPTY_CART_DRAFT,
      // v2.4：只保留新家的待同步项，别的家的不要跟着走
      shoppingSyncQueue: nextQueue,
    });
    void persistSession(get());
    void writeShoppingSyncQueue(nextQueue);
    // 真实模式下这个家的菜库/订单还没拉过，切过去就是空页；补一次全量同步
    void get().refreshWorkspace();
  },

  // ---------------------------------------------------------------- 厨师交接（v1.1）

  async refreshHandovers() {
    const familyId = get().activeFamilyId;
    if (!familyId || !realMode()) {
      return;
    }
    try {
      const list = await remote.listHandoversRemote(familyId);
      const merged = list.pending ? [list.pending, ...list.history] : list.history;
      set((current) => ({
        chefHandoversByFamily: { ...current.chefHandoversByFamily, [familyId]: merged },
      }));
    } catch {
      // 交接列表拉不到不该打断主流程（菜库与点单还能用），静默即可
    }
  },

  async createHandover(targetUserId, direction, message) {
    const state = get();
    const familyId = state.activeFamilyId;
    const user = state.user;
    if (!familyId || !user) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    if (targetUserId === user.id) {
      return { ok: false, message: '不能和自己做厨师交接' };
    }
    // E2010：未完结订单阻断。先在前端拦一次，给的是可操作的建议而不是冷冰冰的错误码
    const blocking = selectUnfinishedOrders(state);
    if (blocking.length > 0) {
      return {
        ok: false,
        message: '家里还有没做完的订单，先去厨房把这单做完或取消，再交接大厨',
      };
    }

    if (realMode()) {
      try {
        const created = await remote.createHandoverRemote(familyId, {
          targetUserId,
          direction,
          message: message?.trim() || undefined,
        });
        set((current) => ({
          chefHandoversByFamily: {
            ...current.chefHandoversByFamily,
            [familyId]: [
              created,
              ...(current.chefHandoversByFamily[familyId] ?? []).filter(
                (item) => item.id !== created.id,
              ),
            ],
          },
        }));
        const verb = direction === 'CHEF_INVITE' ? '已经请对方接班' : '已经发出当大厨的申请';
        get().showToast(`${verb}，等 TA 确认`, 'success');
        return { ok: true, message: '已发出', id: created.id };
      } catch (error) {
        return { ok: false, message: errorMessage(error, '申请没发出去，稍后再试') };
      }
    }

    // Mock：直接写本地状态，与真实接口同一份形状（Mock transport 里也有一份，保持一致）
    const members = state.membersByFamily[familyId] ?? [];
    const target = members.find((member) => member.userId === targetUserId);
    if (!target || target.status !== 'active') {
      return { ok: false, message: '对方已不是这个家的成员，交接失效了' };
    }
    if ((state.chefHandoversByFamily[familyId] ?? []).some((item) => item.status === 'PENDING')) {
      return { ok: false, message: '已经有待处理的厨师交接，先处理完再发起' };
    }
    // 方向与角色必须匹配（对齐 E2009）：CHEF_INVITE 只能由现任大厨发起，DINER_APPLY 只能由食客发起
    const me = members.find((member) => member.userId === user.id);
    if (direction === 'CHEF_INVITE' && me?.role !== 'CHEF') {
      return { ok: false, message: '只有当前大厨才能请别人接班' };
    }
    if (direction === 'DINER_APPLY' && (me?.role !== 'DINER' || target.role !== 'CHEF')) {
      return { ok: false, message: '只有食客才能向当前大厨申请接班' };
    }
    const created: ChefHandoverRequest = {
      id: makeId(),
      familyId,
      direction,
      status: 'PENDING',
      initiatorId: user.id,
      initiatorNickname: user.nickname,
      targetId: targetUserId,
      targetNickname: target.nickname,
      message: message?.trim() || null,
      respondedBy: null,
      respondedAt: null,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      createdAt: nowIso(),
    };
    set((current) => ({
      chefHandoversByFamily: {
        ...current.chefHandoversByFamily,
        [familyId]: [created, ...(current.chefHandoversByFamily[familyId] ?? [])],
      },
    }));
    get().showToast(
      direction === 'CHEF_INVITE'
        ? `已经请 ${target.nickname} 接班，等 TA 确认`
        : `已经向 ${target.nickname} 申请当大厨，等 TA 确认`,
      'success',
    );
    return { ok: true, message: '已发出', id: created.id };
  },

  async acceptHandover(requestId) {
    const state = get();
    const familyId = state.activeFamilyId;
    const user = state.user;
    if (!familyId || !user) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    const request = (state.chefHandoversByFamily[familyId] ?? []).find(
      (item) => item.id === requestId,
    );
    if (!request) {
      return { ok: false, message: '交接申请不存在或已被处理' };
    }
    if (request.targetId !== user.id) {
      return { ok: false, message: '这条交接不是发给你的' };
    }
    if (request.status !== 'PENDING') {
      return { ok: false, message: '这条交接已经处理过了' };
    }
    const blocking = selectUnfinishedOrders(state);
    if (blocking.length > 0) {
      return {
        ok: false,
        message: '家里还有没做完的订单，先去厨房把这单做完或取消，再接手大厨',
      };
    }

    const oldChefId =
      request.direction === 'CHEF_INVITE' ? request.initiatorId : request.targetId;
    const newChefId =
      request.direction === 'CHEF_INVITE' ? request.targetId : request.initiatorId;
    const newChefName =
      request.direction === 'CHEF_INVITE' ? request.targetNickname : request.initiatorNickname;

    // 角色仍与方向匹配（对齐 E2011）：期间若已被移除/重新加入改变了角色，就不能再换
    const membersNow = state.membersByFamily[familyId] ?? [];
    const oldChefMember = membersNow.find((member) => member.userId === oldChefId);
    const newChefMember = membersNow.find((member) => member.userId === newChefId);
    if (
      oldChefMember?.role !== 'CHEF' ||
      oldChefMember.status !== 'active' ||
      newChefMember?.role !== 'DINER' ||
      newChefMember.status !== 'active'
    ) {
      return { ok: false, message: '厨师状态刚刚变了，刷新看看最新情况' };
    }

    if (realMode()) {
      try {
        const result = await remote.acceptHandoverRemote(familyId, requestId);
        const merged = [
          result.request,
          ...(get().chefHandoversByFamily[familyId] ?? []).filter(
            (item) => item.id !== result.request.id,
          ),
        ];
        set((current) => ({
          membersByFamily: { ...current.membersByFamily, [familyId]: result.members },
          families: current.families.map((family) =>
            family.id === familyId
              ? {
                  ...family,
                  role:
                    result.currentChefUserId === current.user?.id
                      ? ('CHEF' as const)
                      : ('DINER' as const),
                  currentChefUserId: result.currentChefUserId,
                }
              : family,
          ),
          chefHandoversByFamily: { ...current.chefHandoversByFamily, [familyId]: merged },
        }));
        await get().refreshWorkspace();
      } catch (error) {
        return { ok: false, message: errorMessage(error, '交接没成功，刷新看看最新情况') };
      }
    } else {
      // Mock：严格对应后端 §3.1.3 的顺序 —— 先降级原厨师，再升级新厨师
      set((current) => {
        const members = current.membersByFamily[familyId] ?? [];
        const nextMembers = members
          .map((member) =>
            member.userId === oldChefId ? { ...member, role: 'DINER' as const } : member,
          )
          .map((member) =>
            member.userId === newChefId ? { ...member, role: 'CHEF' as const } : member,
          );
        return {
          membersByFamily: { ...current.membersByFamily, [familyId]: nextMembers },
          families: current.families.map((family) =>
            family.id === familyId
              ? {
                  ...family,
                  role: newChefId === current.user?.id ? ('CHEF' as const) : ('DINER' as const),
                  currentChefUserId: newChefId,
                  currentChefNickname: newChefName,
                }
              : family,
          ),
          chefHandoversByFamily: {
            ...current.chefHandoversByFamily,
            [familyId]: (current.chefHandoversByFamily[familyId] ?? []).map((item) =>
              item.id === requestId
                ? {
                    ...item,
                    status: 'ACCEPTED' as const,
                    respondedBy: user.id,
                    respondedAt: nowIso(),
                  }
                : item,
            ),
          },
        };
      });
      await persistSession(get());
    }

    // 购物车一致性：换厨师后上一位大厨的菜与新厨师菜单交集恒为空，直接清空更诚实
    const hadCart = get().cart.length > 0 || get().cartWishes.length > 0;
    set({ ...EMPTY_CART_DRAFT });
    get().showToast(
      hadCart
        ? `已切换为 ${newChefName} 掌勺，上一位大厨的购物车已清空`
        : `已切换为 ${newChefName} 掌勺`,
      'success',
    );
    return { ok: true, message: '已交接' };
  },

  async rejectHandover(requestId, reason) {
    const state = get();
    const familyId = state.activeFamilyId;
    const user = state.user;
    if (!familyId || !user) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    const request = (state.chefHandoversByFamily[familyId] ?? []).find(
      (item) => item.id === requestId,
    );
    if (!request || request.status !== 'PENDING') {
      return { ok: false, message: '这条交接已经处理过了' };
    }

    if (realMode()) {
      try {
        await remote.rejectHandoverRemote(familyId, requestId, reason?.trim() || undefined);
      } catch (error) {
        return { ok: false, message: errorMessage(error, '没处理成功，稍后再试') };
      }
    }

    set((current) => ({
      chefHandoversByFamily: {
        ...current.chefHandoversByFamily,
        [familyId]: (current.chefHandoversByFamily[familyId] ?? []).map((item) =>
          item.id === requestId
            ? {
                ...item,
                status: 'REJECTED' as const,
                respondedBy: user.id,
                respondedAt: nowIso(),
              }
            : item,
        ),
      },
    }));
    await persistSession(get());
    get().showToast('已经回复：暂时不换大厨', 'info');
    return { ok: true, message: '已拒绝' };
  },

  async cancelHandover(requestId) {
    const state = get();
    const familyId = state.activeFamilyId;
    const user = state.user;
    if (!familyId || !user) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    const request = (state.chefHandoversByFamily[familyId] ?? []).find(
      (item) => item.id === requestId,
    );
    if (!request || request.status !== 'PENDING') {
      return { ok: false, message: '这条交接已经处理过了' };
    }

    if (realMode()) {
      try {
        await remote.cancelHandoverRemote(familyId, requestId);
      } catch (error) {
        return { ok: false, message: errorMessage(error, '撤回没成功，稍后再试') };
      }
    }

    set((current) => ({
      chefHandoversByFamily: {
        ...current.chefHandoversByFamily,
        [familyId]: (current.chefHandoversByFamily[familyId] ?? []).map((item) =>
          item.id === requestId
            ? {
                ...item,
                status: 'CANCELLED' as const,
                respondedBy: user.id,
                respondedAt: nowIso(),
              }
            : item,
        ),
      },
    }));
    await persistSession(get());
    get().showToast('申请已撤回', 'info');
    return { ok: true, message: '已撤回' };
  },

  async switchDemoMember(userId) {
    if (realMode()) {
      return { ok: false, message: '仅演示模式可切换成员视角' };
    }
    const state = get();
    const familyId = state.activeFamilyId;
    if (!familyId) {
      return { ok: false, message: '请先进入演示家庭' };
    }
    const members = state.membersByFamily[familyId] ?? [];
    const member = members.find((item) => item.userId === userId);
    if (!member) {
      return { ok: false, message: '这位家人不在演示家庭里' };
    }
    const profile = createMockMemberProfile(userId);
    set({
      user: profile,
      demoUserId: userId,
      // 换人后购物车里的菜不一定还属于新身份能点的菜单，直接清掉避免脏数据
      ...EMPTY_CART_DRAFT,
    });
    await persistSession(get());
    get().showToast(`已切换到 ${member.nickname}`, 'info');
    // 切到食客身份且上一餐还没评：立刻推一句，否则「开饭提醒」会沉在未读角标里没人点
    if (member.role === DINER_ROLE) {
      const pending = selectPendingReviews(get());
      const latest = pending[0];
      if (latest) {
        get().showToast(
          `📝 ${mealSlotLabel(latest.order.mealDate, latest.order.mealType)}还有 ${pending.length} 道菜待评价，去评一下`,
          'info',
        );
      }
    }
    return { ok: true, message: '已切换' };
  },

  async removeMember(userId) {
    const state = get();
    const familyId = state.activeFamilyId;
    if (!familyId) {
      return { ok: false, message: '请先选择一个家庭' };
    }
    const members = state.membersByFamily[familyId] ?? [];
    const target = members.find((member) => member.userId === userId);
    if (!target) {
      return { ok: false, message: '找不到这位家人' };
    }
    if (target.role === CHEF_ROLE && chefCount(members) <= 1) {
      const others = members.filter(
        (member) => member.userId !== userId && member.status === 'active',
      );
      return {
        ok: false,
        // v1.1 单厨师制：不能直接改角色（F6 已废弃），唯一出路是先去交接
        message:
          others.length > 0
            ? '最后一位大厨不能直接移出。先去「成员与厨师交接」请一位家人接班，等 TA 同意后再移出。'
            : '最后一位大厨不能直接移出。家里没有别的成员了，可以直接注销整个家庭。',
      };
    }

    if (realMode()) {
      try {
        await remote.removeMemberRemote(familyId, userId);
        await get().refreshWorkspace();
      } catch (error) {
        return { ok: false, message: errorMessage(error, '没移出去，稍后再试') };
      }
      get().showToast(`${target.nickname} 已移出家庭`, 'info');
      return { ok: true, message: '已移出家庭' };
    }

    const nextMembers = members.map((member) =>
      member.userId === userId ? { ...member, status: 'left' as const } : member,
    );
    const activeCount = nextMembers.filter((member) => member.status === 'active').length;

    set((current) => ({
      membersByFamily: { ...current.membersByFamily, [familyId]: nextMembers },
      families: current.families.map((family) =>
        family.id === familyId ? { ...family, memberCount: activeCount } : family,
      ),
    }));
    void persistSession(get());
    get().showToast(`${target.nickname} 已移出家庭`, 'info');
    return { ok: true, message: '已移出家庭' };
  },

  async leaveActiveFamily() {
    const state = get();
    const familyId = state.activeFamilyId;
    const user = state.user;
    if (!familyId || !user) {
      return { ok: false, message: '请先选择一个家庭' };
    }
    const members = state.membersByFamily[familyId] ?? [];
    const me = members.find((member) => member.userId === user.id);
    if (!me) {
      return { ok: false, message: '你不在这个家庭里了' };
    }
    if (me.role === CHEF_ROLE && chefCount(members) <= 1) {
      const others = members.filter(
        (member) => member.userId !== user.id && member.status === 'active',
      );
      return {
        ok: false,
        // v1.1：最后一位大厨还有家人时，不能单方面卸任（否则没人能审批点单），
        // 也不能再走旧的 F6 直接改角色——只能先发起交接。
        message:
          others.length > 0
            ? '你是这个家最后一位大厨，现在退出就没人能审批点单了。先去「成员与厨师交接」把大厨交给一位家人，等 TA 同意后再退出。'
            : '你是这个家唯一的成员，退出后家庭会转为休眠。',
      };
    }

    if (realMode()) {
      try {
        const result = await remote.leaveFamilyRemote(familyId);
        if (result.familyDormant) {
          get().showToast('你是最后一位成员，这个家已经转为休眠', 'info');
        }
      } catch (error) {
        return { ok: false, message: errorMessage(error, '退出没成功，稍后再试') };
      }
    }

    // 本地先切到另一个家（或回到无家庭态），真实模式随后用 refreshWorkspace 校正
    set((current) => {
      const remaining = current.families.filter((family) => family.id !== familyId);
      const nextFamily = remaining[0] ?? null;
      const nextMembers = (current.membersByFamily[familyId] ?? []).map((member) =>
        member.userId === user.id ? { ...member, status: 'left' as const } : member,
      );
      return {
        families: remaining,
        membersByFamily: { ...current.membersByFamily, [familyId]: nextMembers },
        activeFamilyId: nextFamily?.id ?? null,
        ...EMPTY_CART_DRAFT,
      };
    });
    await persistSession(get());
    if (realMode()) {
      await get().refreshWorkspace();
    }
    get().showToast('已退出这个家庭，邀请码还能让你回来', 'info');
    return { ok: true, message: '已退出家庭' };
  },

  async regenerateInviteCode() {
    const state = get();
    const familyId = state.activeFamilyId;
    if (!familyId) {
      return;
    }

    if (realMode()) {
      try {
        const fresh = await remote.createInviteRemote(familyId);
        set((current) => ({
          inviteByFamily: { ...current.inviteByFamily, [familyId]: fresh },
        }));
        get().showToast('新邀请码已生成，旧的那串从此刻失效', 'success');
      } catch (error) {
        get().showToast(errorMessage(error, '邀请码没生成成功'), 'warn');
      }
      return;
    }

    const previous = state.inviteByFamily[familyId];
    const next: InviteCodeResponse = {
      id: makeId(),
      familyId,
      code: makeInviteCode(),
      expiresAt: addDaysToCalendarDate(todayCalendarDate(), 30) + 'T09:00:00.000+08:00',
      maxUses: previous?.maxUses ?? 20,
      usedCount: 0,
      createdAt: nowIso(),
    };
    set((current) => ({
      inviteByFamily: { ...current.inviteByFamily, [familyId]: next },
    }));
    get().showToast('新邀请码已生成，旧的那串从此刻失效', 'success');
  },

  // ---------------------------------------------------------------- 购物车

  setMealSlot(mealDate, mealType) {
    const state = get();
    // 同一个餐次重复调用是幂等的：否则连点胶囊、或从三餐看板点「继续加菜」回到同一餐时，
    // 会把用户刚填好的人数 / 开饭时间 / 口味草稿重新回填成订单里的旧值（v1.7 review P1-1）
    if (state.cartMealDate === mealDate && state.cartMealType === mealType) {
      return;
    }
    const familyId = state.activeFamilyId;
    const order = familyId
      ? (state.ordersByFamily[familyId] ?? []).find(
          (candidate) =>
            candidate.mealDate === mealDate &&
            candidate.mealType === mealType &&
            (candidate.status === 'OPEN' ||
              candidate.status === 'LOCKED' ||
              candidate.status === 'APPROVED'),
        )
      : undefined;

    // 切餐次就把用餐信息回填成「这一餐已经填过的」：
    // 已有订单以订单为准，没有订单则默认按家里活跃成员数，省掉每次重新数人头。
    set({
      cartMealDate: mealDate,
      cartMealType: mealType,
      // v1.8：人数优先取本餐「回家吃饭人数」；出勤还没拉到时才退回旧逻辑
      cartDinersCount:
        selectSlotAttendance(state, mealDate, mealType)?.diningCount ??
        order?.dinersCount ??
        (selectActiveMembers(state).length || null),
      // 开饭时间只按「我自己在这一餐的期望」回填：新餐次没定过就是空。
      // 不把旧餐次手动选的时间（早餐 08:00）带到晚饭里，胶囊本就按餐次分时段，
      // 串过去会出现「选中的值不在选项里」的尴尬。
      cartExpectedServeTime: myServeTimeForSlot(state, mealDate, mealType),
      // 预填不等于用户意图：没碰过就不在提交时发送（P1-1）
      cartServeTimeTouched: false,
      cartTasteTags: order?.tasteTags ?? [],
    });
    // 切过去的那一餐如果已经有人点过购物车里的菜，先剔掉，别等提交才碰 E4009
    get().pruneCartConflicts();
  },

  addToCart(dish, initial) {
    const state = get();
    const familyId = state.activeFamilyId;

    // v1.9 review P1-1：跨截单时刻的兜底守卫。
    // 口味卡弹层可能开着就跨过了截单时刻（或日期胶囊刚切到已结束的餐次），
    // 这一层是最后一道闸：只要这一餐已结束，就绝不允许再往购物车里写。
    // （大厨加菜路径已由 canChefAddToSlot = !slotEnded 拦过，不会误伤。）
    const slotOrders = familyId ? (state.ordersByFamily[familyId] ?? []) : [];
    const slotState = isMealSlotEnded(state.cartMealDate, state.cartMealType, slotOrders);
    if (slotState.ended) {
      const why =
        slotState.reason === 'COMPLETED'
          ? '已经收尾了'
          : slotState.reason === 'PAST_TIME'
            ? '已过截单时间'
            : '已结束';
      get().showToast(`这一餐${why}，换下一餐再点吧`, 'warn');
      return;
    }

    const taken = takenDishesInSlot(
      familyId ? (state.ordersByFamily[familyId] ?? []) : [],
      state.cartMealDate,
      state.cartMealType,
    );
    const taker = taken.get(dish.id);
    if (taker) {
      // v1.4：一份菜一顿只能选一次（后端 E4009），提交前就把人拦下来，不让它进购物车
      get().showToast(
        taker.requesterId === state.user?.id
          ? `「${dish.name}」这顿你已经点过了，换一道吧`
          : `「${dish.name}」这顿已经被${taker.requesterName}点过了，换一道吧`,
        'warn',
      );
      return;
    }
    if (state.cart.some((line) => line.dishId === dish.id)) {
      get().showToast(`「${dish.name}」已经在待选里了，点右下角 ✓ 可以移出`, 'info');
      return;
    }
    if (dish.status === 'WANT_TO_TRY') {
      // 心愿单也能点：大厨正好借这次试菜
      get().showToast(`「${dish.name}」还是心愿单，大厨可能要现学一次`, 'warn');
    }
    set((current) => ({
      cart: [
        ...current.cart,
        {
          dishId: dish.id,
          dishName: dish.name,
          // 每样菜固定 1 道：份数交给「用餐人数」体现，重复选同一道没有意义
          quantity: 1,
          // 口味在「点＋」的弹层里就选好了，这里直接落库，避免用户到提交时才第一次选
          remark: (initial?.remark ?? '').trim(),
          // 菜品缩略图优先：三餐看板与向导里的缩略图都要用同一张，不重复解析
          coverUrl: dish.thumbUrl ?? dish.coverUrl ?? null,
          remarkTags: (initial?.remarkTags ?? [])
            .map((tag) => tag.trim())
            .filter((tag) => tag.length > 0)
            .slice(0, 6),
        },
      ],
    }));
  },

  removeFromCart(dishId) {
    const line = get().cart.find((row) => row.dishId === dishId);
    if (!line) {
      return;
    }
    set((state) => ({ cart: state.cart.filter((row) => row.dishId !== dishId) }));
    get().showToast(`「${line.dishName}」已移出待选`, 'info');
  },

  pruneCartConflicts() {
    const { kept, removed } = conflictedCartLines(get());
    if (removed.length === 0) {
      return;
    }
    set({ cart: kept });
    const names = removed.map((line) => `「${line.dishName}」`).join('、');
    get().showToast(`${names}这一餐已经有家人点过了，已从待选里移出`, 'warn');
  },

  setCartQuantity(dishId, quantity) {
    if (quantity <= 0) {
      set((state) => ({ cart: state.cart.filter((line) => line.dishId !== dishId) }));
      return;
    }
    set((state) => ({
      cart: state.cart.map((line) => (line.dishId === dishId ? { ...line, quantity: 1 } : line)),
    }));
  },

  setCartRemark(dishId, remark) {
    set((state) => ({
      cart: state.cart.map((line) => (line.dishId === dishId ? { ...line, remark } : line)),
    }));
  },

  toggleCartRemarkTag(dishId, tag) {
    const trimmed = tag.trim();
    if (trimmed.length === 0) {
      return;
    }
    set((state) => ({
      cart: state.cart.map((line) => {
        if (line.dishId !== dishId) {
          return line;
        }
        const tags = line.remarkTags ?? [];
        return {
          ...line,
          remarkTags: tags.includes(trimmed)
            ? tags.filter((item) => item !== trimmed)
            : [...tags, trimmed].slice(0, 6),
        };
      }),
    }));
  },

  setCartLineRemark(dishId, next) {
    set((state) => ({
      cart: state.cart.map((line) => {
        if (line.dishId !== dishId) {
          return line;
        }
        return {
          ...line,
          remarkTags: next.remarkTags
            ? next.remarkTags
                .map((tag) => tag.trim())
                .filter((tag) => tag.length > 0)
                .slice(0, 6)
            : (line.remarkTags ?? []),
          remark: next.remark ?? line.remark,
        };
      }),
    }));
  },

  setCartNote(note) {
    set({ cartNote: note });
  },
  clearCart() {
    set({ ...EMPTY_CART_DRAFT });
  },

  setCartDinersCount(count) {
    if (count === null) {
      set({ cartDinersCount: null });
      return;
    }
    // 后端 MealOrder.dinersCount 是 1~20；用餐面板只暴露 1~12（一桌家常饭的上限）
    set({ cartDinersCount: Math.max(1, Math.min(12, Math.round(count))) });
  },

  setCartExpectedServeTime(time) {
    const current = get().cartExpectedServeTime;
    // 再点一次同一个胶囊 = 取消选中（用户想「不指定时间」时不该被卡住）
    set({
      cartExpectedServeTime: time === current ? null : time,
      // 只要动过就记为「用户意图」：选值传值、取消传 null（P1-1）
      cartServeTimeTouched: true,
    });
  },

  toggleCartTasteTag(tag) {
    const trimmed = tag.trim();
    if (trimmed.length === 0) {
      return;
    }
    set((state) => ({
      cartTasteTags: state.cartTasteTags.includes(trimmed)
        ? state.cartTasteTags.filter((item) => item !== trimmed)
        : [...state.cartTasteTags, trimmed].slice(0, 8),
    }));
  },

  addCartWish(wish) {
    const dishName = wish.dishName.trim();
    if (dishName.length === 0) {
      return;
    }
    const remark = wish.remark?.trim();
    set((state) => ({
      cartWishes: [
        ...state.cartWishes,
        { dishName: dishName.slice(0, 40), remark: remark && remark.length > 0 ? remark.slice(0, 120) : null },
      ].slice(0, 5),
    }));
  },

  removeCartWish(index) {
    set((state) => ({
      cartWishes: state.cartWishes.filter((_, i) => i !== index),
    }));
  },

  applyBlindbox(plan, maxAdded) {
    const state = get();
    // 只能加当前厨师菜单里的菜：盲盒 UI 已经从 selectChefMenu 摇，这里再兜一层
    const dishes = selectChefMenu(state);
    // v1.4：本餐已经有人点过的菜不能再摇进来（后端 E4009），先把它们排除掉
    const familyId = state.activeFamilyId;
    const familyOrders = familyId ? (state.ordersByFamily[familyId] ?? []) : [];
    const taken = takenDishesInSlot(
      familyOrders,
      state.cartMealDate,
      state.cartMealType,
    );
    // T-049 P1-1：盲盒入车前按本餐剩余名额兜底截断，杜绝任何路径突破点菜上限
    const remainingBudget = (() => {
      if (typeof maxAdded === 'number') {
        return Math.max(0, Math.floor(maxAdded));
      }
      if (!familyId) {
        return Number.POSITIVE_INFINITY;
      }
      const existing = activeOrderInSlot(familyOrders, state.cartMealDate, state.cartMealType);
      const existingActive = (existing?.items ?? []).filter(
        (item) => item.status !== 'REJECTED',
      ).length;
      const limit = mockDishLimitOf(
        state,
        familyId,
        state.cartMealDate,
        state.cartMealType,
        state.user?.id ?? null,
      );
      return Math.max(0, limit - existingActive - state.cart.length);
    })();

    let added = 0;
    let skipped = 0;
    let capped = 0;
    for (const dishId of plan.dishIds) {
      const dish = dishes.find((candidate) => candidate.id === dishId);
      if (!dish) {
        continue;
      }
      if (taken.has(dish.id) || get().cart.some((line) => line.dishId === dish.id)) {
        skipped += 1;
        continue;
      }
      if (added >= remainingBudget) {
        capped += 1;
        continue;
      }
      get().addToCart(dish);
      added += 1;
    }
    if (added === 0) {
      get().showToast(
        capped > 0
          ? '本餐菜品数已达上限，想加可以点「✨ 许愿」'
          : skipped > 0
            ? '摇出来的都被家人点过了，再摇一次 🎲'
            : '拿手菜太少了，盲盒不够摇 🎲',
        'warn',
      );
      return;
    }
    get().showToast(
      capped > 0
        ? `摇出 ${added} 道（已达本餐上限，想加可点「✨ 许愿」）`
        : skipped > 0
          ? `摇出 ${added} 道（${skipped} 道已被家人点过），可以再摇一次`
          : `摇出 ${added} 道，可以再摇一次`,
      'success',
    );
  },

  // ---------------------------------------------------------------- 点单

  async submitOrder(options) {
    const state = get();
    const familyId = state.activeFamilyId;
    const user = state.user;
    if (!familyId || !user) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    // v1.2：只许愿、不点菜也允许提交——「今天就想喝碗汤」本身就是一个有效的点单
    if (state.cart.length === 0 && state.cartWishes.length === 0) {
      return { ok: false, message: '购物车还是空的，先挑两道菜或留个心愿菜' };
    }

    // v1.8：食客必须先确认「这顿饭回家吃」才能点菜（与后端 E4011 同一句人话）。
    // 这里必须用 selectMyAttendanceStatus：它按当前 userId 从 members 反查，
    // 与三餐看板的 canOrder 完全同一口径（Mock 切家庭成员后 slot.myStatus 是旧的）。
    if (
      selectMyRole(state) === DINER_ROLE &&
      selectMyAttendanceStatus(state, state.cartMealDate, state.cartMealType) !== 'DINING'
    ) {
      return { ok: false, message: '请先确认本餐回家吃饭后再点菜' };
    }

    // v1.8：用餐人数不再由用户填，完全取本餐实时「回家吃饭人数」（大厨默认计入，恒 >= 1）
    const slotKey = attendanceKey(state.cartMealDate, state.cartMealType);
    const slotAttendance = state.attendanceByFamily[familyId]?.[slotKey] ?? null;
    const dinersCount = slotAttendance?.diningCount ?? state.cartDinersCount;
    /**
     * v2.0 P1-1：三态语义（与 O2 契约一致）。
     *  - `undefined`：用户没碰过时间胶囊 → **整个字段省略**，服务端保留我原有的时间；
     *  - `null`：用户在向导里主动取消 → 清空我的期望；
     *  - 字符串：用户主动选的期望。
     * 只有「预填值」而没有「触碰」时不能当作用户意图发送，否则会把别人的
     * 综合建议时间写成我的期望，反过来覆盖我自己在面板上定的时间。
     */
    const expectedServeTime: string | null | undefined = state.cartServeTimeTouched
      ? state.cartExpectedServeTime
      : undefined;
    const tasteTags = state.cartTasteTags;
    const wishes = state.cartWishes;
    const submittedCount = state.cart.reduce((total, line) => total + line.quantity, 0);
    // 大厨加菜等场景自己会弹一句更具体的 toast，这里保持安静，避开双 Toast
    const silent = options?.silent === true;
    const omitNote = options?.omitNote === true;
    const effectiveNote =
      !omitNote && state.cartNote.trim().length > 0 ? state.cartNote.trim() : null;

    /**
     * v2.0 Mock O2：`cartExpectedServeTime` 是「**我个人的**期望时间」。
     * 与后端同一套顺序：先 upsert 我的出勤行（保留 status）→ 再算聚合值写回订单。
     * 不这么做的话，单机里「建议开饭时间」永远是订单上的旧值，和多人明细对不上。
     */
    const baseAttendance =
      slotAttendance ??
      buildMockAttendanceDay({
        members:
          (state.membersByFamily[familyId] ?? []).length > 0
            ? state.membersByFamily[familyId] ?? []
            : createMockMembers(),
        userId: user.id,
        date: state.cartMealDate,
      })[slotKey] ??
      null;
    const mockAttendance = (() => {
      if (realMode()) {
        return slotAttendance;
      }
      if (!baseAttendance) {
        return null;
      }
      // undefined = 不碰我的出勤行（服务端同样只在显式传值时才 upsert）
      const members =
        expectedServeTime === undefined
          ? baseAttendance.members
          : baseAttendance.members.map((entry) =>
              entry.userId === user.id
                ? { ...entry, expectedServeTime, updatedAt: nowIso() }
                : entry,
            );
      // v2.4 P1-1：走同一条重建路径，visitor 数与外出标记不能因为点单而丢
      return rebuildMockAttendanceSlot({
        previous: baseAttendance,
        members,
        activeMembers: state.membersByFamily[familyId] ?? [],
        setting:
          state.mealSlotSettingsByFamily[familyId]?.[
            mealSlotKey(state.cartMealDate, state.cartMealType)
          ] ?? null,
        userId: user.id,
        mealDate: state.cartMealDate,
        mealType: state.cartMealType,
      });
    })();
    const mockPlan = mockAttendance?.serveTimePlan ?? null;
    const aggregatedServeTime =
      mockPlan?.suggestedServeTime ??
      (typeof expectedServeTime === 'string' ? expectedServeTime : null);

    // 食客点单 → 大厨收到一条站内通知（不推给自己：大厨加菜不产生通知）
    const chefNotice =
      selectMyRole(state) === DINER_ROLE
        ? makeMockNotification(
            {
              familyId,
              familyName: selectActiveFamily(state)?.name ?? null,
              type: 'ORDER_SUBMITTED',
              title: `${user.nickname} 点了这一餐`,
              body:
                submittedCount > 0
                  ? `${mealSlotLabel(state.cartMealDate, state.cartMealType)}新增 ${submittedCount} 道菜${
                      wishes.length > 0 ? `、${wishes.length} 道心愿菜` : ''
                    }，去厨房看看`
                  : `${mealSlotLabel(state.cartMealDate, state.cartMealType)}留了 ${wishes.length} 道心愿菜，等你回一句`,
              mealDate: state.cartMealDate,
              mealType: state.cartMealType,
            },
            nowIso(),
          )
        : null;

    if (realMode()) {
      try {
        const result = await remote.createOrderRemote(familyId, {
          mealDate: state.cartMealDate,
          mealType: state.cartMealType,
          note: effectiveNote,
          dinersCount,
          // 没碰过就不带这个字段（undefined 会被 JSON.stringify 丢掉）
          ...(expectedServeTime === undefined ? {} : { expectedServeTime }),
          tasteTags,
          items: state.cart.map((line) => ({
            dishId: line.dishId,
            // 契约已把 quantity 锁成 1（OrderItemInputSchema max(1)），本地不再传任何累加值
            quantity: 1,
            remark: composeCartRemark(line),
          })),
          wishes: wishes.length > 0 ? wishes : undefined,
        });
        set({ ...EMPTY_CART_DRAFT, lastSubmittedOrderId: result.orderId });
        await persistSession(get());
        await get().loadOrderDetail(result.orderId);
        await get().refreshWorkspace();
        if (!silent) {
          get().showToast(
            result.appendedToExisting
              ? wishes.length > 0
                ? `追加进这一单了，还留了 ${wishes.length} 道心愿菜`
                : '追加进这一单了，大厨已经收到'
              : wishes.length > 0 && submittedCount === 0
                ? `${wishes.length} 道心愿菜已经发给大厨了`
                : `${mealSlotLabel(state.cartMealDate, state.cartMealType)}点好了，等大厨点头`,
            'success',
          );
        }
        return {
          ok: true,
          message: '已提交',
          id: result.orderId,
          appendedToExisting: result.appendedToExisting,
        };
      } catch (error) {
        return failure(error, '提交没成功，稍后再试');
      }
    }

    const { cartMealDate, cartMealType, cartNote } = state;
    const orders = state.ordersByFamily[familyId] ?? [];

    // v1.5：餐次结束后不许再创建也不许加菜，Mock 也要和真后端 E4001 同一句人话
    const slotState = isMealSlotEnded(cartMealDate, cartMealType, orders);
    if (slotState.ended) {
      return {
        ok: false,
        message:
          slotState.reason === 'COMPLETED'
            ? '这一餐已经做完了，换下一顿吧'
            : '该餐次已结束，不可再创建或加菜',
      };
    }

    const existing = orders.find(
      (order) =>
        order.mealDate === cartMealDate &&
        order.mealType === cartMealType &&
        order.status !== 'COMPLETED' &&
        order.status !== 'CANCELLED',
    );

    if (existing && existing.status !== 'OPEN' && existing.status !== 'LOCKED') {
      // v2.0 A3：已开火单独一句（E4014），不能和锁单特别混为一谈
      return { ok: false, message: ERROR_MESSAGES.E4014 };
    }

    /**
     * v2.3 E4016：本餐正式菜品数上限 = 同城常住人数（+ 本餐回家团聚的异地家人）。
     * 心愿菜不占名额，所以只数购物车里的真菜；被驳回的菜也不再占位。
     */
    const dishLimit = mockDishLimitOf(state, familyId, cartMealDate, cartMealType, user.id);
    const existingActiveCount = existing
      ? existing.items.filter((item) => item.status !== 'REJECTED').length
      : 0;
    if (state.cart.length > 0 && existingActiveCount + state.cart.length > dishLimit) {
      return {
        ok: false,
        code: ERROR_CODES.ORDER_DISH_LIMIT_EXCEEDED,
        message: `本餐最多点 ${dishLimit} 道菜，想加可以点「✨ 许愿」`,
      };
    }

    const stamp = nowIso();

    if (existing) {
      if (existing.status === 'LOCKED') {
        return { ok: false, message: ERROR_MESSAGES.E4003 };
      }
      // v1.4 一菜一餐只能选一次：与后端 O2 严格对齐，撞菜直接回 E4009 文案，
      // 不再把两个人点的同一道菜默默合并成 quantity: 2。
      const alreadyTaken = state.cart.find((line) =>
        existing.items.some(
          (item) => item.dishId === line.dishId && item.status !== 'REJECTED',
        ),
      );
      if (alreadyTaken) {
        return {
          ok: false,
          message: `「${alreadyTaken.dishName}」这道菜本餐已经有人点过了，换一道试试吧`,
        };
      }
      const nextItems: OrderItem[] = [...existing.items];
      for (const line of state.cart) {
        nextItems.push(makeOrderItem(familyId, existing.id, user, line, stamp));
      }

      const newWishes = wishes.map((wish) => makeOrderWish(existing.id, user, wish, stamp));
      const updated: MealOrder = {
        ...existing,
        items: nextItems,
        // 与服务端 orders.service.ts:544 对齐：仅在未 omitNote 且原单无留言时补写，不覆盖已有留言
        note: effectiveNote && !existing.note ? effectiveNote : existing.note,
        // 人数 / 时间都是聚合量：以本次重算后的出勤表为准（与 server orders.service.ts 一致，可清空为 null）
        dinersCount: mockAttendance?.diningCount ?? dinersCount ?? existing.dinersCount ?? null,
        expectedServeTime: aggregatedServeTime,
        serveTimePlan: mockPlan ?? existing.serveTimePlan,
        // 口味标签取并集去重：家人补充的忌口不能被后来者覆盖
        tasteTags: Array.from(new Set([...(existing.tasteTags ?? []), ...tasteTags])),
        wishRequests: [...(existing.wishRequests ?? []), ...newWishes],
        version: existing.version + 1,
        updatedAt: stamp,
      };

      set((current) => ({
        ordersByFamily: {
          ...current.ordersByFamily,
          [familyId]: sortOrders(
            (current.ordersByFamily[familyId] ?? []).map((order) =>
              order.id === updated.id ? updated : order,
            ),
          ),
        },
        ...EMPTY_CART_DRAFT,
        lastSubmittedOrderId: updated.id,
        ...(mockAttendance
          ? {
              attendanceByFamily: {
                ...current.attendanceByFamily,
                [familyId]: {
                  ...(current.attendanceByFamily[familyId] ?? {}),
                  [slotKey]: mockAttendance,
                },
              },
            }
          : {}),
        ...(chefNotice ? withMockNotification(current, chefNotice) : {}),
      }));
      void persistSession(get());
      if (!silent) {
        get().showToast(`追加到${orderMealLabel(updated)}，大厨已经收到`, 'success');
      }
      return { ok: true, message: '已追加', id: updated.id, appendedToExisting: true };
    }

    const orderId = makeId();
    const items: OrderItem[] = state.cart.map((line) =>
      makeOrderItem(familyId, orderId, user, line, stamp),
    );
    const createdWishes = wishes.map((wish) => makeOrderWish(orderId, user, wish, stamp));
    const created: MealOrder = {
      id: orderId,
      familyId,
      mealDate: cartMealDate,
      mealType: cartMealType,
      status: 'OPEN',
      note: effectiveNote,
      dinersCount: mockAttendance?.diningCount ?? dinersCount,
      expectedServeTime: aggregatedServeTime,
      serveTimePlan: mockPlan,
      tasteTags,
      wishRequests: createdWishes,
      chefUserId: selectCurrentChef(state)?.userId ?? null,
      chefNickname: selectCurrentChef(state)?.nickname ?? null,
      lockedBy: null,
      lockedByName: null,
      lockedAt: null,
      approvedAt: null,
      completedAt: null,
      version: 1,
      items,
      reviews: [],
      createdAt: stamp,
      updatedAt: stamp,
    };

    set((current) => ({
      ordersByFamily: {
        ...current.ordersByFamily,
        [familyId]: sortOrders([...(current.ordersByFamily[familyId] ?? []), created]),
      },
      ...EMPTY_CART_DRAFT,
      lastSubmittedOrderId: orderId,
      ...(mockAttendance
        ? {
            attendanceByFamily: {
              ...current.attendanceByFamily,
              [familyId]: {
                ...(current.attendanceByFamily[familyId] ?? {}),
                [slotKey]: mockAttendance,
              },
            },
          }
        : {}),
      ...(chefNotice ? withMockNotification(current, chefNotice) : {}),
    }));
    void persistSession(get());
    if (!silent) {
      get().showToast(
        items.length === 0
          ? `${createdWishes.length} 道心愿菜已经发给大厨了`
          : `${orderMealLabel(created)}点好了，等大厨点头`,
        'success',
      );
    }
    return { ok: true, message: '已提交', id: orderId, appendedToExisting: false };
  },

  async replyOrderWish(orderId, wishId, status, replyNote) {
    const state = get();
    const familyId = state.activeFamilyId;
    if (!familyId) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    const order = (state.ordersByFamily[familyId] ?? []).find(
      (candidate) => candidate.id === orderId,
    );
    if (!order) {
      return { ok: false, message: '找不到这单了，下拉刷新看看' };
    }
    if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
      return { ok: false, message: '这单已经结束了，不用再回复' };
    }
    const wish = (order.wishRequests ?? []).find((item) => item.id === wishId);
    if (!wish) {
      return { ok: false, message: '这条心愿菜不见了，刷新看看' };
    }
    if (wish.status !== 'PENDING') {
      return { ok: false, message: '这条心愿菜已经回复过了' };
    }
    const note = replyNote?.trim();

    if (realMode()) {
      try {
        const updated = await remote.replyOrderWishRemote(familyId, orderId, wishId, {
          status,
          replyNote: note && note.length > 0 ? note : null,
        });
        set((current) => ({
          ordersByFamily: {
            ...current.ordersByFamily,
            [familyId]: sortOrders(
              (current.ordersByFamily[familyId] ?? []).map((candidate) =>
                candidate.id === orderId ? updated : candidate,
              ),
            ),
          },
        }));
      } catch (error) {
        return { ok: false, message: errorMessage(error, '回复没发出去，稍后再试') };
      }
    } else {
      const stamp = nowIso();
      set((current) => ({
        ordersByFamily: {
          ...current.ordersByFamily,
          [familyId]: (current.ordersByFamily[familyId] ?? []).map((candidate) =>
            candidate.id !== orderId
              ? candidate
              : {
                  ...candidate,
                  wishRequests: (candidate.wishRequests ?? []).map((item) =>
                    item.id === wishId
                      ? {
                          ...item,
                          status,
                          replyNote: note && note.length > 0 ? note : null,
                          repliedBy: state.user?.id ?? null,
                          repliedAt: stamp,
                        }
                      : item,
                  ),
                  version: candidate.version + 1,
                  updatedAt: stamp,
                },
          ),
        },
      }));
      void persistSession(get());
    }

    get().showToast(
      status === 'ACCEPTED'
        ? `记下了「${wish.dishName}」，${wish.requesterName}会看到`
        : `已经告诉${wish.requesterName}「${wish.dishName}」下次再做`,
      status === 'ACCEPTED' ? 'success' : 'info',
    );
    return { ok: true, message: '已回复' };
  },

  // ---------------------------------------------------------------- 厨房

  async updateOrderItem(orderId, itemId, patch) {
    const state = get();
    const familyId = state.activeFamilyId;
    const userId = state.user?.id;
    if (!familyId || !userId) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    const order = (state.ordersByFamily[familyId] ?? []).find(
      (candidate) => candidate.id === orderId,
    );
    if (!order) {
      return { ok: false, message: '找不到这单了，下拉刷新看看' };
    }
    if (order.status !== 'OPEN') {
      return { ok: false, message: '大厨已经锁单了，这一餐不能再改' };
    }
    const item = order.items.find((candidate) => candidate.id === itemId);
    if (!item) {
      return { ok: false, message: '这道菜不见了' };
    }
    if (item.requesterId !== userId) {
      return { ok: false, message: '只能改自己点的那几道' };
    }
    if (item.status !== 'PENDING') {
      return { ok: false, message: '大厨已经处理过这道菜了，改不了了' };
    }
    if (patch.quantity !== undefined && (patch.quantity < 1 || patch.quantity > 20)) {
      return { ok: false, message: '份数在 1~20 之间' };
    }

    if (realMode()) {
      try {
        await remote.updateOrderItemRemote(familyId, orderId, itemId, patch);
        await get().loadOrderDetail(orderId);
      } catch (error) {
        return { ok: false, message: errorMessage(error, '改不了，稍后再试') };
      }
      return { ok: true, message: '已修改' };
    }

    const stamp = nowIso();
    set((current) => ({
      ordersByFamily: {
        ...current.ordersByFamily,
        [familyId]: (current.ordersByFamily[familyId] ?? []).map((candidate) =>
          candidate.id !== orderId
            ? candidate
            : {
                ...candidate,
                version: candidate.version + 1,
                updatedAt: stamp,
                items: candidate.items.map((row) =>
                  row.id !== itemId
                    ? row
                    : {
                        ...row,
                        quantity: patch.quantity ?? row.quantity,
                        remark: patch.remark !== undefined ? patch.remark : row.remark,
                        updatedAt: stamp,
                      },
                ),
              },
        ),
      },
    }));
    return { ok: true, message: '已修改' };
  },

  async withdrawOrderItem(orderId, itemId) {
    const state = get();
    const familyId = state.activeFamilyId;
    const userId = state.user?.id;
    if (!familyId || !userId) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    const order = (state.ordersByFamily[familyId] ?? []).find(
      (candidate) => candidate.id === orderId,
    );
    if (!order) {
      return { ok: false, message: '找不到这单了' };
    }
    if (order.status !== 'OPEN') {
      return { ok: false, message: '大厨已经锁单了，这一餐不能撤回' };
    }
    const item = order.items.find((candidate) => candidate.id === itemId);
    if (!item) {
      return { ok: false, message: '这道菜不见了' };
    }
    if (item.requesterId !== userId) {
      return { ok: false, message: '只能撤回自己点的那几道' };
    }
    if (item.status !== 'PENDING') {
      return { ok: false, message: '大厨已经处理过这道菜了，想换菜直接跟大厨说一声' };
    }

    if (realMode()) {
      try {
        await remote.withdrawOrderItemRemote(familyId, orderId, itemId);
        await get().loadOrderDetail(orderId);
      } catch (error) {
        return { ok: false, message: errorMessage(error, '撤回没成功，稍后再试') };
      }
      get().showToast(`「${item.dishName}」已撤回`, 'info');
      return { ok: true, message: '已撤回' };
    }

    const stamp = nowIso();
    const remaining = order.items.filter((candidate) => candidate.id !== itemId);
    const hasActiveWishes = (order.wishRequests ?? []).some(
      (wish) => wish.status !== 'DECLINED',
    );
    set((current) => {
      const list = (current.ordersByFamily[familyId] ?? []).filter(
        // 整单撤空且没有有效心愿菜时，才清掉空壳订单释放餐次
        (candidate) =>
          candidate.id === orderId ? remaining.length > 0 || hasActiveWishes : true,
      );
      return {
        ordersByFamily: {
          ...current.ordersByFamily,
          [familyId]: list.map((candidate) =>
            candidate.id === orderId
              ? { ...candidate, items: remaining, version: candidate.version + 1, updatedAt: stamp }
              : candidate,
          ),
        },
      };
    });
    get().showToast(`「${item.dishName}」已撤回`, 'info');
    return { ok: true, message: '已撤回' };
  },

  async updateOrderNote(orderId, note) {
    const state = get();
    const familyId = state.activeFamilyId;
    if (!familyId) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    const order = (state.ordersByFamily[familyId] ?? []).find(
      (candidate) => candidate.id === orderId,
    );
    if (!order) {
      return { ok: false, message: '找不到这单了，下拉刷新看看' };
    }
    // 三态错误码与服务端 O21 一致：用户看到的是「为什么改不了」而不是一个 409
    if (order.status === 'LOCKED') {
      return { ok: false, message: ERROR_MESSAGES.E4003 };
    }
    if (order.status === 'APPROVED') {
      return { ok: false, message: ERROR_MESSAGES.E4014 };
    }
    if (order.status !== 'OPEN') {
      return { ok: false, message: ERROR_MESSAGES.E4001 };
    }
    if (note !== null && note.trim().length > 300) {
      return { ok: false, message: '留言最多 300 字' };
    }
    // 空白字符等于清空：和 O21 的 null 语义对齐，本地不存空串
    const trimmed = note?.trim() ?? '';
    const nextNote = trimmed.length > 0 ? trimmed : null;

    if (realMode()) {
      try {
        await remote.updateOrderNoteRemote(familyId, orderId, nextNote);
      } catch (error) {
        return { ok: false, message: errorMessage(error, '留言没改成功，稍后再试') };
      }
      // 先把服务端已接受的留言落到本地，再用详情校正（多设备并发时以服务端为准）
      set((current) => ({
        ordersByFamily: {
          ...current.ordersByFamily,
          [familyId]: (current.ordersByFamily[familyId] ?? []).map((candidate) =>
            candidate.id === orderId ? { ...candidate, note: nextNote } : candidate,
          ),
        },
      }));
      void get().loadOrderDetail(orderId);
      return { ok: true, message: nextNote ? '留言已更新' : '留言已清除' };
    }

    // Mock 模式补齐截单时间校验，与真后端 O21 的 assertSlotStillOpen 严格等价（T-039B P2-3）
    if (isMealSlotEnded(order.mealDate, order.mealType, state.ordersByFamily[familyId] ?? []).ended) {
      return { ok: false, message: ERROR_MESSAGES.E4001 };
    }

    const stamp = nowIso();
    set((current) => ({
      ordersByFamily: {
        ...current.ordersByFamily,
        [familyId]: (current.ordersByFamily[familyId] ?? []).map((candidate) =>
          candidate.id !== orderId
            ? candidate
            : {
                ...candidate,
                note: nextNote,
                version: candidate.version + 1,
                updatedAt: stamp,
              },
        ),
      },
    }));
    return { ok: true, message: nextNote ? '留言已更新' : '留言已清除' };
  },

  async decideItem(orderId, itemId, input, options) {
    const silent = options?.silent === true;
    const state = get();
    const familyId = state.activeFamilyId;
    if (!familyId) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    const orders = state.ordersByFamily[familyId] ?? [];
    const order = orders.find((candidate) => candidate.id === orderId);
    if (!order) {
      return { ok: false, message: '找不到这单了，下拉刷新看看' };
    }
    if (order.status === 'APPROVED' || order.status === 'COMPLETED') {
      return { ok: false, message: '这餐已经开火了，不能再改' };
    }
    const item = order.items.find((candidate) => candidate.id === itemId);
    if (!item) {
      return { ok: false, message: '这道菜不见了' };
    }
    if (item.status !== 'PENDING') {
      return { ok: false, message: '这道菜已经处理过了，可能是另一位大厨刚点的' };
    }
    if (input.action === 'REJECT' && (input.reason ?? '').trim().length === 0) {
      return { ok: false, message: '驳回要写一句理由，家人才知道换成什么' };
    }

    if (realMode()) {
      try {
        const updated = await remote.decideItemRemote(familyId, orderId, itemId, {
          action: input.action,
          reason: input.reason?.trim() || undefined,
          adjustment:
            input.action === 'ADJUST'
              ? {
                  newQuantity: input.newQuantity,
                  newRemark: input.newRemark,
                  reason: input.reason?.trim() || undefined,
                }
              : undefined,
        });
        set((current) => ({
          ordersByFamily: {
            ...current.ordersByFamily,
            [familyId]: (current.ordersByFamily[familyId] ?? []).map((candidate) =>
              candidate.id === orderId ? updated : candidate,
            ),
          },
        }));
        if (!silent) {
          const verb =
            input.action === 'CONFIRM' ? '同意了' : input.action === 'REJECT' ? '驳回了' : '微调了';
          get().showToast(
            updated.status === 'LOCKED'
              ? `「${item.dishName}」${verb}，这一餐都处理完了，可以锁单开火`
              : `「${item.dishName}」${verb}`,
            input.action === 'REJECT' ? 'warn' : input.action === 'ADJUST' ? 'info' : 'success',
          );
        }
        return { ok: true, message: '已处理' };
      } catch (error) {
        return { ok: false, message: errorMessage(error, '这道菜没处理成功，刷新看看') };
      }
    }

    const stamp = nowIso();
    const chefName = state.user?.nickname ?? '大厨';
    const nextStatus: OrderItem['status'] =
      input.action === 'CONFIRM' ? 'CONFIRMED' : input.action === 'REJECT' ? 'REJECTED' : 'ADJUSTED';

    const nextItems: OrderItem[] = order.items.map((candidate): OrderItem => {
      if (candidate.id !== itemId) {
        return candidate;
      }
      const quantity =
        input.action === 'ADJUST' && input.newQuantity
          ? Math.max(1, Math.min(20, input.newQuantity))
          : candidate.quantity;
      const remark =
        input.action === 'ADJUST' && input.newRemark !== undefined
          ? input.newRemark
          : candidate.remark;
      return {
        ...candidate,
        quantity,
        remark,
        status: nextStatus,
        rejectReason: input.action === 'REJECT' ? (input.reason ?? '').trim() : candidate.rejectReason,
        adjustment:
          input.action === 'ADJUST'
            ? {
                newQuantity: quantity,
                newRemark: remark,
                editedBy: state.user?.id ?? candidate.requesterId,
                reason: input.reason?.trim(),
              }
            : candidate.adjustment,
        decidedBy: state.user?.id ?? null,
        decidedAt: stamp,
        updatedAt: stamp,
      };
    });

    const allDecided = nextItems.every((candidate) => candidate.status !== 'PENDING');
    const locked = allDecided && order.status === 'OPEN';
    const updated: MealOrder = {
      ...order,
      items: nextItems,
      status: locked ? 'LOCKED' : order.status,
      lockedBy: locked ? (state.user?.id ?? null) : order.lockedBy,
      lockedByName: locked ? chefName : order.lockedByName,
      lockedAt: locked ? stamp : order.lockedAt,
      version: order.version + 1,
      updatedAt: stamp,
    };

    set((current) => ({
      ordersByFamily: {
        ...current.ordersByFamily,
        [familyId]: (current.ordersByFamily[familyId] ?? []).map((candidate) =>
          candidate.id === orderId ? updated : candidate,
        ),
      },
    }));

    if (!silent) {
      const tone: ToastTone =
        input.action === 'REJECT' ? 'warn' : input.action === 'ADJUST' ? 'info' : 'success';
      const verb =
        input.action === 'CONFIRM' ? '同意了' : input.action === 'REJECT' ? '驳回了' : '微调了';
      get().showToast(
        locked
          ? `「${item.dishName}」${verb}，这一餐都处理完了，可以锁单开火`
          : `「${item.dishName}」${verb}`,
        tone,
      );
    }
    return { ok: true, message: locked ? '已全部处理' : '已处理一道' };
  },

  async lockOrder(orderId) {
    const state = get();
    const familyId = state.activeFamilyId;
    if (!familyId) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    const order = (state.ordersByFamily[familyId] ?? []).find(
      (candidate) => candidate.id === orderId,
    );
    if (!order) {
      return { ok: false, message: '找不到这单了' };
    }
    if (order.status !== 'OPEN') {
      return { ok: false, message: '这单已经是锁单或开火状态' };
    }
    if (order.items.some((item) => item.status === 'PENDING')) {
      return { ok: false, message: '还有没处理的菜，先逐个点头或驳回' };
    }
    const hasAcceptedItem = order.items.some(
      (item) => item.status === 'CONFIRMED' || item.status === 'ADJUSTED',
    );
    const hasAcceptedWish = (order.wishRequests ?? []).some(
      (wish) => wish.status === 'ACCEPTED',
    );
    if (!hasAcceptedItem && !hasAcceptedWish) {
      return { ok: false, message: '请先同意至少一道菜品或记下一条心愿菜' };
    }
    if (realMode()) {
      try {
        const updated = await remote.lockOrderRemote(familyId, orderId);
        set((current) => ({
          ordersByFamily: {
            ...current.ordersByFamily,
            [familyId]: (current.ordersByFamily[familyId] ?? []).map((candidate) =>
              candidate.id === orderId ? updated : candidate,
            ),
          },
        }));
        get().showToast('已锁单，家人不能再改这一餐了', 'info');
        return { ok: true, message: '已锁单' };
      } catch (error) {
        return { ok: false, message: errorMessage(error, '锁单没成功，可能另一位大厨刚改过') };
      }
    }

    const stamp = nowIso();
    const updated: MealOrder = {
      ...order,
      status: 'LOCKED',
      lockedBy: state.user?.id ?? null,
      lockedByName: state.user?.nickname ?? '大厨',
      lockedAt: stamp,
      version: order.version + 1,
      updatedAt: stamp,
    };
    set((current) => ({
      ordersByFamily: {
        ...current.ordersByFamily,
        [familyId]: (current.ordersByFamily[familyId] ?? []).map((candidate) =>
          candidate.id === orderId ? updated : candidate,
        ),
      },
    }));
    get().showToast('已锁单，家人不能再改这一餐了', 'info');
    return { ok: true, message: '已锁单' };
  },

  async approveOrder(orderId) {
    const state = get();
    const familyId = state.activeFamilyId;
    if (!familyId) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    const order = (state.ordersByFamily[familyId] ?? []).find(
      (candidate) => candidate.id === orderId,
    );
    if (!order) {
      return { ok: false, message: '找不到这单了' };
    }
    if (order.status === 'APPROVED' || order.status === 'COMPLETED') {
      return { ok: false, message: '这餐已经开火了' };
    }
    if (order.items.some((item) => item.status === 'PENDING')) {
      return { ok: false, message: '还有没处理的菜，先逐个点头或驳回' };
    }
    const hasAcceptedItem = order.items.some(
      (item) => item.status === 'CONFIRMED' || item.status === 'ADJUSTED',
    );
    const hasAcceptedWish = (order.wishRequests ?? []).some(
      (wish) => wish.status === 'ACCEPTED',
    );
    if (!hasAcceptedItem && !hasAcceptedWish) {
      return { ok: false, message: '请先同意至少一道菜品或记下一条心愿菜' };
    }

    if (realMode()) {
      try {
        await remote.approveOrderRemote(familyId, orderId);
        await get().refreshWorkspace();
        await get().loadShoppingList(orderId);
        get().showToast('开火了！买菜清单已经按主料/辅料/佐料分好', 'success');
        return { ok: true, message: '已开火' };
      } catch (error) {
        return { ok: false, message: errorMessage(error, '开火没成功，稍后再试') };
      }
    }

    const stamp = nowIso();
    const updated: MealOrder = {
      ...order,
      status: 'APPROVED',
      approvedAt: stamp,
      version: order.version + 1,
      updatedAt: stamp,
    };
    const shoppingList = buildShoppingList({
      familyId,
      order: updated,
      dishDetails: state.dishDetails,
      updatedAt: stamp,
    });

    set((current) => ({
      ordersByFamily: {
        ...current.ordersByFamily,
        [familyId]: (current.ordersByFamily[familyId] ?? []).map((candidate) =>
          candidate.id === orderId ? updated : candidate,
        ),
      },
      shoppingListByOrder: {
        ...current.shoppingListByOrder,
        [orderId]: shoppingList,
      },
    }));
    get().showToast('开火了！买菜清单已经按主料/辅料/佐料分好', 'success');
    return { ok: true, message: '已开火' };
  },

  async fastApproveOrder(orderId, acceptPendingWishes = true) {
    const state = get();
    const familyId = state.activeFamilyId;
    if (!familyId) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    const order = (state.ordersByFamily[familyId] ?? []).find(
      (candidate) => candidate.id === orderId,
    );
    if (!order) {
      return { ok: false, message: '找不到这单了' };
    }
    if (order.status === 'APPROVED' || order.status === 'COMPLETED' || order.status === 'CANCELLED') {
      return { ok: false, message: '这单已经开火或结束了' };
    }

    const hasViableDish = order.items.some((item) => item.status !== 'REJECTED');
    const hasViableWish = (order.wishRequests ?? []).some(
      (wish) => wish.status === 'ACCEPTED' || (acceptPendingWishes && wish.status === 'PENDING'),
    );
    if (!hasViableDish && !hasViableWish) {
      return { ok: false, message: '没有可确认开火的菜品或心愿菜' };
    }

    if (realMode()) {
      try {
        const res = await remote.fastApproveOrderRemote(familyId, orderId, acceptPendingWishes);
        set((current) => ({
          ordersByFamily: {
            ...current.ordersByFamily,
            [familyId]: sortOrders(
              (current.ordersByFamily[familyId] ?? []).map((candidate) =>
                candidate.id === orderId ? res.order : candidate,
              ),
            ),
          },
        }));
        await get().loadShoppingList(orderId);
        get().showToast('🔥 已一键接单并生成买菜清单', 'success');
        return { ok: true, message: '已开火' };
      } catch (error) {
        return { ok: false, message: errorMessage(error, '一键开火没成功，稍后再试') };
      }
    }

    const stamp = nowIso();
    const chefId = state.user?.id ?? null;
    const items: OrderItem[] = order.items.map((item) =>
      item.status === 'PENDING'
        ? {
            ...item,
            status: 'CONFIRMED',
            decidedBy: chefId,
            decidedAt: stamp,
            updatedAt: stamp,
          }
        : item,
    );
    const wishRequests: OrderWish[] = (order.wishRequests ?? []).map((wish) =>
      acceptPendingWishes && wish.status === 'PENDING'
        ? {
            ...wish,
            status: 'ACCEPTED',
            repliedBy: chefId,
            repliedAt: stamp,
          }
        : wish,
    );
    const updated: MealOrder = {
      ...order,
      status: 'APPROVED',
      items,
      wishRequests,
      lockedBy: order.lockedBy ?? chefId,
      lockedByName: order.lockedByName ?? (state.user?.nickname ?? '大厨'),
      lockedAt: order.lockedAt ?? stamp,
      approvedAt: stamp,
      version: order.version + 1,
      updatedAt: stamp,
    };
    const shoppingList = buildShoppingList({
      familyId,
      order: updated,
      dishDetails: state.dishDetails,
      updatedAt: stamp,
    });

    set((current) => ({
      ordersByFamily: {
        ...current.ordersByFamily,
        [familyId]: sortOrders(
          (current.ordersByFamily[familyId] ?? []).map((candidate) =>
            candidate.id === orderId ? updated : candidate,
          ),
        ),
      },
      shoppingListByOrder: {
        ...current.shoppingListByOrder,
        [orderId]: shoppingList,
      },
    }));
    void persistSession(get());
    get().showToast('🔥 已一键接单并生成买菜清单', 'success');
    return { ok: true, message: '已开火' };
  },

  async completeOrder(orderId) {
    const state = get();
    const familyId = state.activeFamilyId;
    if (!familyId) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    const order = (state.ordersByFamily[familyId] ?? []).find(
      (candidate) => candidate.id === orderId,
    );
    if (!order) {
      return { ok: false, message: '找不到这单了' };
    }
    if (order.status !== 'APPROVED') {
      return { ok: false, message: '先开火做完这一餐，再收尾' };
    }
    if (realMode()) {
      try {
        const updated = await remote.completeOrderRemote(familyId, orderId);
        set((current) => ({
          ordersByFamily: {
            ...current.ordersByFamily,
            [familyId]: (current.ordersByFamily[familyId] ?? []).map((candidate) =>
              candidate.id === orderId ? updated : candidate,
            ),
          },
        }));
        // 真实模式主要靠别人端的 WS 提醒；自己手机上也给一条本地通知，收尾的人一抬头就能看到
        void notifyLocalMealReady(mealSlotLabel(updated.mealDate, updated.mealType));
        get().showToast('这一餐收尾了，复盘会留在菜库里', 'success');
        return { ok: true, message: '已完成' };
      } catch (error) {
        return { ok: false, message: errorMessage(error, '收尾没成功，稍后再试') };
      }
    }

    const stamp = nowIso();
    const updated: MealOrder = {
      ...order,
      status: 'COMPLETED',
      completedAt: stamp,
      version: order.version + 1,
      updatedAt: stamp,
    };
    set((current) => ({
      ordersByFamily: {
        ...current.ordersByFamily,
        [familyId]: (current.ordersByFamily[familyId] ?? []).map((candidate) =>
          candidate.id === orderId ? updated : candidate,
        ),
      },
      // Mock 下没有对方端：把「开饭提醒」写成一条真通知（切到食客身份就能看到），
      // 不再用「未读数 +1」这种无法与列表对应的假计数
      ...withMockNotification(
        current,
        makeMockNotification(
          {
            familyId,
            familyName: selectActiveFamily(current)?.name ?? null,
            type: 'ORDER_COMPLETED',
            title: '开饭啦',
            body: `${mealSlotLabel(updated.mealDate, updated.mealType)}已做好，快来吃饭并给菜品打分吧`,
            orderId,
            mealDate: updated.mealDate,
            mealType: updated.mealType,
          },
          stamp,
        ),
      ),
    }));
    void persistSession(get());
    const mealLabel = mealSlotLabel(updated.mealDate, updated.mealType);
    // 一句话说两件事：这单归档了 + 家人可以开饭打分了
    get().showToast(`🎉 ${mealLabel}已做好，一家人快来吃饭并给菜品打分吧`, 'success');
    void notifyLocalMealReady(mealLabel);
    return { ok: true, message: '已完成' };
  },

  async cancelOrder(orderId, reason) {
    const state = get();
    const familyId = state.activeFamilyId;
    if (!familyId) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    const order = (state.ordersByFamily[familyId] ?? []).find(
      (candidate) => candidate.id === orderId,
    );
    if (!order) {
      return { ok: false, message: '找不到这单了' };
    }
    if (
      order.status !== 'OPEN' &&
      order.status !== 'LOCKED' &&
      order.status !== 'APPROVED'
    ) {
      return { ok: false, message: '当前状态的订单不能取消' };
    }

    if (realMode()) {
      try {
        const updated = await remote.cancelOrderRemote(familyId, orderId, reason?.trim() || undefined);
        set((current) => ({
          ordersByFamily: {
            ...current.ordersByFamily,
            [familyId]: (current.ordersByFamily[familyId] ?? []).map((candidate) =>
              candidate.id === orderId ? updated : candidate,
            ),
          },
        }));
      } catch (error) {
        return { ok: false, message: errorMessage(error, '取消没成功，稍后再试') };
      }
    } else {
      const stamp = nowIso();
      const updated: MealOrder = {
        ...order,
        status: 'CANCELLED',
        cancelledBy: state.user?.id ?? null,
        cancelledAt: stamp,
        cancelReason: reason?.trim() || null,
        version: order.version + 1,
        updatedAt: stamp,
      };
      set((current) => ({
        ordersByFamily: {
          ...current.ordersByFamily,
          [familyId]: (current.ordersByFamily[familyId] ?? []).map((candidate) =>
            candidate.id === orderId ? updated : candidate,
          ),
        },
      }));
      await persistSession(get());
    }
    get().showToast('这一单已取消，同一餐次可以重新点', 'info');
    return { ok: true, message: '已取消' };
  },

  async createOrderReview(orderId, dishId, input) {
    const raw =
      typeof input === 'string' ? { reaction: 'NOTE' as const, content: input } : input;
    const rating: ReviewRating | undefined = raw.rating;
    const reaction: ReviewReaction =
      raw.reaction ??
      (rating === 'EXCELLENT' || rating === 'GOOD'
        ? 'LIKE'
        : rating === 'AVERAGE'
          ? 'NOTE'
          : 'NOTE');
    const quickTags = Array.from(
      new Set((raw.quickTags ?? []).map((tag) => tag.trim()).filter((tag) => tag.length > 0)),
    ).slice(0, 6);
    const trimmed = (raw.content ?? '').trim();

    // 带了三档评价（优/良/中）就能一键提交，文字与标签都只是加分项
    if (rating === undefined && reaction === 'NOTE' && trimmed.length === 0 && quickTags.length === 0) {
      return { ok: false, message: '写一句评价或选个标签吧' };
    }
    const fallbackContent =
      rating === 'AVERAGE'
        ? '一般般，下次换个做法试试'
        : rating === 'GOOD'
          ? '👍 还不错，下次可以再做'
          : rating === 'EXCELLENT'
            ? '🌟 太好吃了，下次还要'
            : '👍 好吃再做';
    const finalContent =
      trimmed.length > 0
        ? trimmed
        : quickTags.length > 0
          ? quickTags.join(' · ')
          : fallbackContent;

    const state = get();
    const familyId = state.activeFamilyId;
    const order = familyId
      ? (state.ordersByFamily[familyId] ?? []).find((candidate) => candidate.id === orderId) ?? null
      : null;
    const myUserId = state.user?.id ?? null;

    // 防重（E4010）：同一个人对同一单的同一道菜只能评一次，先在本地拦一次，
    // 不去打一圈网络再被后端拒绝——食客点第二遍时会看到「已经评过了」而不是转圈。
    if (order && myUserId && hasReviewed(order, dishId, myUserId)) {
      return { ok: false, message: '这道菜你已经评价过了' };
    }

    if (realMode()) {
      if (!familyId) {
        return { ok: false, message: '请先进入一个家庭' };
      }
      try {
        await remote.createReviewRemote(familyId, orderId, {
          dishId,
          rating,
          reaction,
          quickTags: quickTags.length > 0 ? quickTags : undefined,
          content: trimmed.length > 0 ? trimmed : undefined,
        });
        await get().loadDishDetail(dishId);
        await get().loadOrderDetail(orderId);
        get().showToast(reviewToastText(rating, reaction), 'success');
        return { ok: true, message: '已记录' };
      } catch (error) {
        return { ok: false, message: errorMessage(error, '评价没存上，稍后再试') };
      }
    }
    const user = state.user;
    const detail = state.dishDetails.find((candidate) => candidate.id === dishId);
    if (!detail) {
      return { ok: false, message: '这道菜不在菜库里' };
    }
    const authorRole = selectMyRole(state) ?? 'DINER';
    const isOwnerNote = Boolean(user?.id && detail.createdBy === user.id && reaction === 'NOTE');
    const review: CookingReviewItem = {
      id: makeId(),
      dishId,
      orderId,
      authorId: user?.id ?? detail.createdBy,
      authorName: user?.nickname ?? '家人',
      authorRole,
      reaction,
      rating: rating ?? null,
      quickTags,
      content: finalContent,
      createdAt: nowIso(),
    };

    set((current) => {
      const nextDetails = current.dishDetails.map((candidate) =>
        candidate.id === dishId
          ? {
              ...candidate,
              likeCount: (candidate.likeCount ?? 0) + (reaction === 'LIKE' ? 1 : 0),
              ratingSummary: rating
                ? {
                    ...(candidate.ratingSummary ?? { EXCELLENT: 0, GOOD: 0, AVERAGE: 0 }),
                    [rating]:
                      (candidate.ratingSummary?.[rating] ?? 0) + 1,
                  }
                : candidate.ratingSummary,
              myNotes:
                isOwnerNote && trimmed.length > 0
                  ? candidate.myNotes && candidate.myNotes.trim().length > 0
                    ? `【复盘】${trimmed}\n${candidate.myNotes}`
                    : `【复盘】${trimmed}`
                  : candidate.myNotes,
              recentReviews: [review, ...candidate.recentReviews],
              successCookCount: isOwnerNote
                ? candidate.successCookCount + 1
                : candidate.successCookCount,
              updatedAt: review.createdAt,
            }
          : candidate,
      );
      const families = Object.keys(current.dishesByFamily);
      const nextDishesByFamily = { ...current.dishesByFamily };
      for (const familyKey of families) {
        const list = current.dishesByFamily[familyKey] ?? [];
        nextDishesByFamily[familyKey] = list.map((dish) =>
          dish.id === dishId
            ? {
                ...dish,
                likeCount: (dish.likeCount ?? 0) + (reaction === 'LIKE' ? 1 : 0),
                ratingSummary: rating
                  ? {
                      ...(dish.ratingSummary ?? { EXCELLENT: 0, GOOD: 0, AVERAGE: 0 }),
                      [rating]: (dish.ratingSummary?.[rating] ?? 0) + 1,
                    }
                  : dish.ratingSummary,
                successCookCount: isOwnerNote ? dish.successCookCount + 1 : dish.successCookCount,
                updatedAt: review.createdAt,
              }
            : dish,
        );
      }
      // 订单内嵌 reviews 同步追加：评价完立刻回列表就能看到「已评 · 优」，不用整页重拉
      const nextOrdersByFamily = { ...current.ordersByFamily };
      for (const familyKey of Object.keys(current.ordersByFamily)) {
        const list = current.ordersByFamily[familyKey] ?? [];
        if (!list.some((item) => item.id === orderId)) {
          continue;
        }
        nextOrdersByFamily[familyKey] = list.map((item) =>
          item.id === orderId
            ? {
                ...item,
                reviews: [...(item.reviews ?? []), toOrderDishReview(review)],
                updatedAt: review.createdAt,
              }
            : item,
        );
      }
      return {
        dishDetails: nextDetails,
        dishesByFamily: nextDishesByFamily,
        ordersByFamily: nextOrdersByFamily,
        reviewsByDish: {
          ...current.reviewsByDish,
          [dishId]: [review, ...(current.reviewsByDish[dishId] ?? [])],
        },
      };
    });
    void persistSession(get());
    get().showToast(reviewToastText(rating, reaction), 'success');
    return { ok: true, message: '已记录' };
  },

  toggleShoppingItem(orderId, itemId) {
    const stamp = nowIso();
    const before = get().shoppingListByOrder[orderId];
    const allBefore = before
      ? [...before.groups.flatMap((group) => group.items), ...before.pantryItems]
      : [];
    const target = allBefore.find((item) => item.id === itemId);

    set((state) => {
      const list = state.shoppingListByOrder[orderId];
      if (!list) {
        return {};
      }
      const flip = (item: ShoppingListItem): ShoppingListItem =>
        item.id === itemId ? { ...item, isBought: !item.isBought, updatedAt: stamp } : item;
      return {
        shoppingListByOrder: {
          ...state.shoppingListByOrder,
          [orderId]: {
            ...list,
            groups: list.groups.map((group) => ({ ...group, items: group.items.map(flip) })),
            pantryItems: list.pantryItems.map(flip),
          },
        },
      };
    });

    // v2.4：勾选 = 「先乐观更新本地清单，再入队 + 立即尝试重放」。
    // 弱网/断网时队列会留在 AsyncStorage 里，回到前台或重进页面时自动串行补上，
    // 绝不因为一次网络抖动就把大厨勾好的勾回滚掉（菜市场里那是最恼火的事）。
    const familyId = get().activeFamilyId;
    if (target && familyId) {
      const nextIsBought = !target.isBought;
      const nextQueue = enqueueShoppingSync(get().shoppingSyncQueue, {
        familyId,
        orderId,
        itemId,
        isBought: nextIsBought,
        updatedAt: Date.now(),
        attempts: 0,
      });
      set({ shoppingSyncQueue: nextQueue });
      void writeShoppingSyncQueue(nextQueue);
      void get().flushShoppingSyncQueue();
    }
  },

  toggleShoppingItemPantry(orderId, itemId) {
    const stamp = nowIso();
    const before = get().shoppingListByOrder[orderId];
    const allBefore = before
      ? [...before.groups.flatMap((group) => group.items), ...before.pantryItems]
      : [];
    const target = allBefore.find((item) => item.id === itemId);
    if (!before || !target) {
      return;
    }

    // 归属靠**容器**判断而不是 isPantryStaple 字段：手动增补项、旧数据可能不带该字段，
    // 用字段取反会出现「在两个容器里都不对」的双真相。
    const inPantryNow = before.pantryItems.some((item) => item.id === itemId);
    const nextIsPantry = !inPantryNow;
    const moved: ShoppingListItem = {
      ...target,
      isPantryStaple: nextIsPantry,
      inPantrySection: nextIsPantry,
      updatedAt: stamp,
    };

    set((state) => {
      const list = state.shoppingListByOrder[orderId];
      if (!list) {
        return {};
      }
      return {
        shoppingListByOrder: {
          ...state.shoppingListByOrder,
          [orderId]: relocateShoppingItem(list, itemId, { isPantryStaple: nextIsPantry }),
        },
      };
    });

    const label = moved.displayName ?? moved.nameNormalized;
    get().showToast(
      nextIsPantry ? `「${label}」已放回常备调料` : `「${label}」已移入今日必买`,
      nextIsPantry ? 'info' : 'success',
    );

    if (realMode()) {
      const familyId = get().activeFamilyId;
      if (familyId) {
        void remote
          .toggleShoppingItemRemote(familyId, orderId, itemId, { isPantryStaple: nextIsPantry })
          .catch(() => get().showToast('常备状态没同步成功，返回重进会刷新', 'warn'));
      }
    }
  },

  markAllShoppingBought(orderId) {
    const stamp = nowIso();
    const before = get().shoppingListByOrder[orderId];
    // 「全部已买」只作用于**今日必买项**（groups）。常备调料本来就不计入待买，
    // 把它们一起标成已买会让「缺了必买」的搬回动作失去意义。
    const pending = before
      ? before.groups.flatMap((group) => group.items).filter((item) => !item.isBought)
      : [];

    set((state) => {
      const list = state.shoppingListByOrder[orderId];
      if (!list) {
        return {};
      }
      const buy = (item: ShoppingListItem): ShoppingListItem => ({
        ...item,
        isBought: true,
        updatedAt: stamp,
      });
      return {
        shoppingListByOrder: {
          ...state.shoppingListByOrder,
          [orderId]: {
            ...list,
            groups: list.groups.map((group) => ({ ...group, items: group.items.map(buy) })),
            // 常备区原样保留（不做任何改动）
            pantryItems: list.pantryItems,
          },
        },
      };
    });

    if (realMode()) {
      const familyId = get().activeFamilyId;
      if (familyId) {
        void Promise.all(
          pending.map((item) =>
            remote
              .toggleShoppingItemRemote(familyId, orderId, item.id, { isBought: true })
              .catch(() => undefined),
          ),
        ).then(() => get().showToast('都买齐了，可以开火', 'success'));
        return;
      }
    }
    get().showToast('都买齐了，可以开火', 'success');
  },

  async addManualShoppingItem(orderId, name, displayText, category = 'AUXILIARY') {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      return { ok: false, message: '写个名字吧，比如「一提抽纸」' };
    }
    const state = get();
    const list = state.shoppingListByOrder[orderId];
    const order = Object.values(state.ordersByFamily)
      .flat()
      .find((candidate) => candidate.id === orderId);
    if (!list || !order) {
      return { ok: false, message: '先开火生成清单，再往里加东西' };
    }
    const text = displayText.trim().length > 0 ? displayText.trim() : '适量';

    if (realMode()) {
      try {
        await remote.addManualShoppingItemRemote(order.familyId, orderId, {
          name: trimmed,
          displayText: text,
          category,
        });
        await get().loadShoppingList(orderId);
        get().showToast(`加上了「${trimmed}」`, 'success');
        return { ok: true, message: '已添加' };
      } catch (error) {
        return { ok: false, message: errorMessage(error, '没加上，稍后再试') };
      }
    }

    const item: ShoppingListItem = {
      id: makeId(),
      orderId,
      familyId: list.groups[0]?.items[0]?.familyId ?? order.familyId,
      nameNormalized: trimmed,
      displayName: trimmed,
      displayText: text,
      displayParts: [{ text, amount: null, unit: text }],
      totalAmount: null,
      unit: '适量',
      unitGroup: 'FUZZY',
      category,
      isPantryStaple: false,
      inPantrySection: false,
      isManual: true,
      sources: [],
      isBought: false,
      updatedAt: nowIso(),
    };

    set((current) => {
      const currentList = current.shoppingListByOrder[orderId] ?? list;
      const groups = [...currentList.groups];
      const index = groups.findIndex((group) => group.category === category);
      if (index >= 0) {
        const existing = groups[index];
        if (existing) {
          groups[index] = { ...existing, items: [...existing.items, item] };
        }
      } else {
        groups.push({ category, items: [item] });
      }
      return {
        shoppingListByOrder: {
          ...current.shoppingListByOrder,
          [orderId]: { ...currentList, groups },
        },
      };
    });
    get().showToast(`加上了「${trimmed}」`, 'success');
    return { ok: true, message: '已添加' };
  },

  // ---------------------------------------------------------------- 菜库

  async createDish(input) {
    const state = get();
    const familyId = state.activeFamilyId;
    const userId = state.user?.id;
    if (!familyId || !userId) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    const name = input.name.trim();
    if (name.length === 0) {
      return { ok: false, message: '菜名不能空着，家人就靠它点菜' };
    }

    if (realMode()) {
      try {
        const created = await remote.createDishRemote(
          familyId,
          dishRequestBody({ ...input, name }),
        );
        set((current) => mergeDishDetail(current, created));
        get().showToast(`「${created.name}」已经放进菜库`, 'success');
        return { ok: true, message: '已保存', id: created.id };
      } catch (error) {
        return { ok: false, message: errorMessage(error, '菜品没保存成功') };
      }
    }

    const stamp = nowIso();
    const dishId = makeId();
    const detail: DishDetail = {
      id: dishId,
      familyId,
      name,
      coverUrl: input.coverUrl,
      thumbUrl: null,
      category: input.category,
      mealTypes: normalizeDishMealTypes(input.mealTypes),
      status: input.status,
      prepTimeMinutes: input.prepTimeMinutes,
      myNotes: input.myNotes,
      externalLinks: input.externalLinks,
      sourceType: 'MANUAL',
      successCookCount: 0,
      createdBy: userId,
      createdAt: stamp,
      updatedAt: stamp,
      ingredients: buildIngredients(dishId, input.ingredients),
      recentReviews: [],
    };
    set((current) => mergeDishDetail(current, detail));
    get().showToast(`「${name}」已经放进菜库`, 'success');
    return { ok: true, message: '已保存', id: dishId };
  },

  async updateDish(dishId, input) {
    const state = get();
    const familyId = state.activeFamilyId;
    if (!familyId) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    const name = input.name.trim();
    if (name.length === 0) {
      return { ok: false, message: '菜名不能空着' };
    }

    if (realMode()) {
      try {
        const updated = await remote.updateDishRemote(
          familyId,
          dishId,
          dishRequestBody({ ...input, name }),
        );
        set((current) => mergeDishDetail(current, updated));
        get().showToast('菜品改好了', 'success');
        return { ok: true, message: '已保存', id: updated.id };
      } catch (error) {
        return { ok: false, message: errorMessage(error, '没保存成功') };
      }
    }

    const existing = state.dishDetails.find((detail) => detail.id === dishId);
    if (!existing) {
      return { ok: false, message: '这道菜不在菜库里，可能被删了' };
    }
    const stamp = nowIso();
    const updated: DishDetail = {
      ...existing,
      name,
      coverUrl: input.coverUrl,
      category: input.category,
      mealTypes: normalizeDishMealTypes(input.mealTypes),
      status: input.status,
      prepTimeMinutes: input.prepTimeMinutes,
      myNotes: input.myNotes,
      externalLinks: input.externalLinks,
      // 配料整表替换：编辑页交的就是「改完的完整一份」，逐行 diff 反而容易漏
      ingredients: buildIngredients(dishId, input.ingredients),
      updatedAt: stamp,
    };
    set((current) => mergeDishDetail(current, updated));
    get().showToast('菜品改好了', 'success');
    return { ok: true, message: '已保存', id: dishId };
  },

  async deleteDish(dishId) {
    const state = get();
    const familyId = state.activeFamilyId;
    if (!familyId) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    const target = state.dishDetails.find((detail) => detail.id === dishId);

    if (realMode()) {
      try {
        await remote.deleteDishRemote(familyId, dishId);
      } catch (error) {
        return { ok: false, message: errorMessage(error, '没删掉，稍后再试') };
      }
    }

    set((current) => ({
      dishDetails: current.dishDetails.filter((detail) => detail.id !== dishId),
      dishesByFamily: {
        ...current.dishesByFamily,
        [familyId]: (current.dishesByFamily[familyId] ?? []).filter((dish) => dish.id !== dishId),
      },
      cart: current.cart.filter((line) => line.dishId !== dishId),
    }));
    get().showToast(`「${target?.name ?? '这道菜'}」已从菜库移除，历史订单里的记录还在`, 'info');
    return { ok: true, message: '已删除' };
  },

  async loadDishDetail(dishId) {
    const familyId = get().activeFamilyId;
    if (!realMode() || !familyId) {
      return;
    }
    try {
      const detail = await remote.dishDetailRemote(familyId, dishId);
      set((current) => mergeDishDetail(current, detail));
    } catch (error) {
      get().showToast(errorMessage(error, '菜品详情没拉下来'), 'warn');
    }
  },

  // ---------------------------------------------------------------- 数据与实时

  async refreshWorkspace() {
    const familyId = get().activeFamilyId;
    if (!realMode() || !familyId) {
      return;
    }
    set({ workspaceLoading: true });
    try {
      const workspace = await remote.loadWorkspaceRemote(familyId);
      set((state) => {
        const shoppingListByOrder = { ...state.shoppingListByOrder };
        for (const list of workspace.shoppingLists) {
          shoppingListByOrder[list.orderId] = list;
        }
        const handovers = workspace.pendingHandover
          ? [workspace.pendingHandover, ...workspace.handoverHistory]
          : workspace.handoverHistory;
        return {
          families: workspace.families,
          membersByFamily: { ...state.membersByFamily, [familyId]: workspace.members },
          dishesByFamily: { ...state.dishesByFamily, [familyId]: workspace.dishes },
          ordersByFamily: {
            ...state.ordersByFamily,
            [familyId]: sortOrders(workspace.orders),
          },
          shoppingListByOrder,
          chefHandoversByFamily: {
            ...state.chefHandoversByFamily,
            [familyId]: handovers,
          },
          // v1.8：出勤表跟着工作区一起校正（今天 / 明天两天的三餐）
          attendanceByFamily: workspace.attendance.length
            ? {
                ...state.attendanceByFamily,
                [familyId]: {
                  ...(state.attendanceByFamily[familyId] ?? {}),
                  ...Object.fromEntries(
                    workspace.attendance.map((slot) => [
                      attendanceKey(slot.mealDate, slot.mealType),
                      slot,
                    ]),
                  ),
                },
              }
            : state.attendanceByFamily,
          /**
           * v2.4 P1-2：餐次计划（外出 / 有客）跟着工作区一起刷新。
           * 只做**合并**不覆盖：O22 只拉了今天到明天，把历史餐次的设置抹掉会让
           * 记录页往前翻时「外出卡片」整片消失。
           */
          mealSlotSettingsByFamily: workspace.mealSlotSettings.length
            ? {
                ...state.mealSlotSettingsByFamily,
                [familyId]: {
                  ...(state.mealSlotSettingsByFamily[familyId] ?? {}),
                  ...Object.fromEntries(
                    workspace.mealSlotSettings.map((setting) => [
                      mealSlotKey(setting.mealDate, setting.mealType),
                      setting,
                    ]),
                  ),
                },
              }
            : state.mealSlotSettingsByFamily,
          workspaceLoading: false,
        };
      });
      // 拉完最新订单后必须再校一次购物车：家人在这段时间里可能已经把我们待选的菜提交了。
      // 所有 WS 事件最终都走这里，所以这一行同时覆盖了 ORDER_SUBMITTED 的撞菜剔除。
      get().pruneCartConflicts();
      /**
       * v2.4 Wave B：顺带拉一次今天的餐桌相册。
       * 失败静默降级（`loadMealPhotos` 自己吞错）：拉不到相册不应该让整个工作区报错。
       */
      void get().loadMealPhotos({ mealDate: todayCalendarDate() });
    } catch (error) {
      set({ workspaceLoading: false });
      get().showToast(errorMessage(error, '数据没拉下来，下拉再试一次'), 'warn');
    }
  },

  async loadOrdersByDateRange(query) {
    const familyId = get().activeFamilyId;
    if (!familyId) {
      return;
    }
    if (!realMode()) {
      set((state) => {
        const current = state.ordersByFamily[familyId] ?? [];
        const swept = withAutoDefaultReviews(current);
        if (!swept.changed) {
          return {};
        }
        return {
          ordersByFamily: {
            ...state.ordersByFamily,
            [familyId]: sortOrders(swept.orders),
          },
        };
      });
      return;
    }
    set({ workspaceLoading: true });
    try {
      const incoming = await remote.listOrdersRemote(familyId, {
        ...(query.date ? { date: query.date } : {}),
        ...(query.fromDate ? { fromDate: query.fromDate } : {}),
        ...(query.toDate ? { toDate: query.toDate } : {}),
      });
      set((state) => ({
        ordersByFamily: {
          ...state.ordersByFamily,
          [familyId]: mergeOrders(state.ordersByFamily[familyId] ?? [], incoming),
        },
        workspaceLoading: false,
      }));
    } catch (error) {
      set({ workspaceLoading: false });
      get().showToast(errorMessage(error, '历史订单没拉下来，稍后再试'), 'warn');
    }
  },

  async loadMealAttendance(date) {
    const familyId = get().activeFamilyId;
    if (!familyId) {
      return;
    }
    if (!realMode()) {
      set((state) => {
        const current = state.attendanceByFamily[familyId] ?? {};
        const merged = buildMockAttendanceDay({
          members: (state.membersByFamily[familyId] ?? []).length
            ? state.membersByFamily[familyId] ?? []
            : createMockMembers(),
          userId: state.user?.id ?? null,
          date,
          previous: current,
          // v2.4：外出 / 访客数 / 忌口汇总都由餐次计划驱动，不传就会丢新能力
          settings: state.mealSlotSettingsByFamily[familyId] ?? {},
        });
        return {
          attendanceByFamily: {
            ...state.attendanceByFamily,
            [familyId]: { ...current, ...merged },
          },
          ...draftServeTimePatch(state, { ...current, ...merged }),
        };
      });
      return;
    }
    try {
      const result = await remote.listMealAttendanceRemote(familyId, date);
      set((state) => {
        const current = state.attendanceByFamily[familyId] ?? {};
        const merged = { ...current };
        for (const slot of result.slots) {
          merged[attendanceKey(slot.mealDate, slot.mealType)] = slot;
        }
        return {
          attendanceByFamily: { ...state.attendanceByFamily, [familyId]: merged },
          ...draftServeTimePatch(state, merged),
        };
      });
    } catch {
      // 出勤只是辅助信息：拉不到时页面仍然能看菜单与订单，不弹错打扰
    }
  },

async setMealAttendance(mealDate, mealType, status, expectedServeTime) {
    const state = get();
    const familyId = state.activeFamilyId;
    const user = state.user;
    if (!familyId || !user) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    // 大厨恒为 DINING：与服务端 setAttendance 一致，传“不回家”时幂等忽略降级，
    // 返回 ok（“diningCount 跌破 1”这条约束由服务端保证，前端不靠报错去拦）。
    if (selectMyRole(state) === CHEF_ROLE && status !== 'DINING') {
      return { ok: true, message: '大厨默认在家吃饭，这一餐的状态没有改变' };
    }
    const label = mealSlotLabel(mealDate, mealType);
    // v2.0：显式传了时间就必须落在该餐次合理窗口内（E4012）；前端先拦一次，
    // 免得用户手动输入了怪时间才被服务端打回
    if (
      typeof expectedServeTime === 'string' &&
      !isServeTimeWithinMealWindow(mealType, expectedServeTime)
    ) {
      return { ok: false, message: ERROR_MESSAGES.E4012 };
    }

    if (realMode()) {
      try {
        const result = await remote.setMealAttendanceRemote(familyId, {
          mealDate,
          mealType,
          status,
          ...(expectedServeTime === undefined ? {} : { expectedServeTime }),
        });
        set((current) => withAttendanceSlot(current, familyId, result.slot));
        // 服务端在同一事务里可能已经删了菜 / 自动取消了单，必须整单重拉一次校正本地
        if (result.impact?.orderId) {
          void get().loadOrderDetail(result.impact.orderId);
        }
        if (status === 'DINING') {
          return {
            ok: true,
            message: `已确认${label}回家吃饭`,
            ...(result.impact ? { impact: result.impact } : {}),
          };
        }
        return {
          ok: true,
          // 有 impact 就用服务端的真实结果说话，绝不用本地估算糊弄
          message: result.impact
            ? describeAttendanceImpact(result.impact)
            : `已标记${label}不回家吃饭`,
          ...(result.impact ? { impact: result.impact } : {}),
        };
      } catch (error) {
        return failure(error, '出勤没更新成功，稍后再试');
      }
    }

    const orders = state.ordersByFamily[familyId] ?? [];
    // v2.0 E4013：餐次已收尾（已完成 / 已过截止时刻）就不能再改「回不回家」
    if (isMealSlotEnded(mealDate, mealType, orders).ended) {
      return { ok: false, message: ERROR_MESSAGES.E4013 };
    }

    const key = attendanceKey(mealDate, mealType);
    const previous = state.attendanceByFamily[familyId]?.[key] ?? null;
    /**
     * v2.3 E4017：与后端同一道门——异地家人只能「回家吃」。
     * 异地的人说“这顿不回”在业务上是无意义的（他本来就不在家），
     * 而一旦允许，点菜上限里的团聚 +1 会被反复抖动。
     */
    if (status === 'NOT_DINING' && state.membersByFamily[familyId]?.some(
      (member) =>
        member.userId === user.id && memberRegionFields(member).isAwayFromChef,
    )) {
      return { ok: false, message: ERROR_MESSAGES.E4017 };
    }
    const stamp = nowIso();
    const base =
      previous ??
      buildMockAttendanceDay({
        members: (state.membersByFamily[familyId] ?? []).length
          ? state.membersByFamily[familyId] ?? []
          : createMockMembers(),
        userId: user.id,
        date: mealDate,
      })[key];
    const members: MealAttendanceEntry[] = (base?.members ?? []).map((entry) =>
      entry.userId === user.id
        ? {
            ...entry,
            status,
            /**
             * NOT_DINING 恒为 null。
             * DINING 三态（P2-7，与服务端 upsert 语义一致）：
             *  - 不传（undefined）→ 保留我原有的期望时间；
             *  - 传 null → 清空；
             *  - 传值 → 覆盖。
             * 以前一律 `?? null`，导致「从没定过时间的人重新确认回家」把别人的时间清掉。
             */
            expectedServeTime:
              status !== 'DINING'
                ? null
                : expectedServeTime === undefined
                  ? entry.expectedServeTime ?? null
                  : expectedServeTime,
            updatedAt: stamp,
          }
        : entry,
    );
    /**
     * v2.4 P1-1：统一走重建 helper（外出 / 地点 / 备注 / 访客数 / 忌口汇总一项不丢）。
     * 这里取 `state.mealSlotSettingsByFamily` 而不是 `base` 自带的字段：
     * `base` 可能来自没有传 settings 的 `buildMockAttendanceDay`，访客数会退成 0。
     */
    const slot = rebuildMockAttendanceSlot({
      previous,
      members,
      activeMembers: state.membersByFamily[familyId] ?? [],
      setting: state.mealSlotSettingsByFamily[familyId]?.[mealSlotKey(mealDate, mealType)] ?? null,
      userId: user.id,
      mealDate,
      mealType,
    });
    const plan = slot.serveTimePlan ?? buildServeTimePlan(mealType, members);
    const diningCount = slot.diningCount;
    const order = activeOrderInSlot(orders, mealDate, mealType);

    if (!order) {
      set((current) => withAttendanceSlot(current, familyId, slot));
      void persistSession(get());
      return {
        ok: true,
        message:
          status === 'DINING' ? `已确认${label}回家吃饭` : `已标记${label}不回家吃饭`,
      };
    }

    if (status === 'DINING') {
      // 改回家吃：菜本来就被撤掉了，只能把人数 / 时间同步进单里（不再自动补菜）
      const synced = syncOrderWithPlan(order, plan, diningCount, stamp);
      set((current) => {
        const staged: AppState = {
          ...current,
          ordersByFamily: {
            ...current.ordersByFamily,
            [familyId]: (current.ordersByFamily[familyId] ?? []).map((candidate) =>
              candidate.id === synced.id ? synced : candidate,
            ),
          },
        };
        return withAttendanceSlot(staged, familyId, slot);
      });
      void persistSession(get());
      return { ok: true, message: `已确认${label}回家吃饭` };
    }

    // 改不回家：与后端逐条一致的决策矩阵（OPEN 退菜 / LOCKED 保留 / APPROVED 冻结）
    const outcome = withdrawMemberFromOrder({
      order,
      userId: user.id,
      plan,
      diningCount,
      stamp,
    });
    const withdrawalNotice =
      outcome.impact.withdrawnItemCount + outcome.impact.withdrawnWishCount > 0 ||
      outcome.impact.orderCancelled ||
      // P2-8：LOCKED / APPROVED 下不撤菜，但大厨更需要知道「有人不回来吃了」，
      // 否则他会按原人数备菜（这也是后端 §7.2 明确要落的一条通知）
      outcome.impact.dishesKept
        ? makeMockNotification(
            {
              familyId,
              familyName: selectActiveFamily(state)?.name ?? null,
              type: 'ORDER_ATTENDANCE_WITHDRAWN',
              title: `${user.nickname} 这顿不回家吃了`,
              body: describeAttendanceImpact(outcome.impact),
              orderId: outcome.impact.orderId,
              mealDate,
              mealType,
            },
            stamp,
          )
        : null;
    set((current) => {
      const nextOrders = (current.ordersByFamily[familyId] ?? []).map((candidate) =>
        candidate.id === outcome.order.id ? outcome.order : candidate,
      );
      const staged: AppState = {
        ...current,
        ordersByFamily: { ...current.ordersByFamily, [familyId]: nextOrders },
      };
      return {
        ...withAttendanceSlot(staged, familyId, slot),
        ...(withdrawalNotice ? withMockNotification(current, withdrawalNotice) : {}),
      };
    });
    void persistSession(get());
    return {
      ok: true,
      message: describeAttendanceImpact(outcome.impact),
      impact: outcome.impact,
    };
  },

  async setMyServeTime(mealDate, mealType, expectedServeTime) {
    const state = get();
    const familyId = state.activeFamilyId;
    const user = state.user;
    if (!familyId || !user) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    if (
      expectedServeTime !== null &&
      !isServeTimeWithinMealWindow(mealType, expectedServeTime)
    ) {
      return { ok: false, message: ERROR_MESSAGES.E4012 };
    }
    const label = mealSlotLabel(mealDate, mealType);

    if (realMode()) {
      try {
        const result = await remote.setServeTimeRemote(familyId, {
          mealDate,
          mealType,
          expectedServeTime,
        });
        set((current) => withAttendanceSlot(current, familyId, result.slot));
        if (result.orderId) {
          void get().loadOrderDetail(result.orderId);
        }
        return {
          ok: true,
          message:
            expectedServeTime === null
              ? `已清除你对${label}的期望时间`
              : result.suggestedServeTime && result.suggestedServeTime !== expectedServeTime
                ? `已记下你希望 ${expectedServeTime} 开饭；综合大家的期望建议 ${result.suggestedServeTime}`
                : `已记下你希望 ${expectedServeTime} 开饭`,
        };
      } catch (error) {
        return { ok: false, message: errorMessage(error, '开饭时间没改成功，稍后再试') };
      }
    }

    const orders = state.ordersByFamily[familyId] ?? [];
    if (isMealSlotEnded(mealDate, mealType, orders).ended) {
      return { ok: false, message: ERROR_MESSAGES.E4013 };
    }
    const order = activeOrderInSlot(orders, mealDate, mealType);
    // 已开火冻结时间（E4015）：锅都下了，改期望只会让牌面和锅里不一致
    if (order?.status === 'APPROVED') {
      return { ok: false, message: ERROR_MESSAGES.E4015 };
    }
    const key = attendanceKey(mealDate, mealType);
    const previous = state.attendanceByFamily[familyId]?.[key] ?? null;
    const base =
      previous ??
      buildMockAttendanceDay({
        members: (state.membersByFamily[familyId] ?? []).length
          ? state.membersByFamily[familyId] ?? []
          : createMockMembers(),
        userId: user.id,
        date: mealDate,
      })[key];
    const mine = base?.members.find((entry) => entry.userId === user.id) ?? null;
    if (!mine || mine.status !== 'DINING') {
      return { ok: false, message: '先确认这餐回家吃饭，再定几点开饭' };
    }
    const stamp = nowIso();
    const members: MealAttendanceEntry[] = (base?.members ?? []).map((entry) =>
      entry.userId === user.id
        ? { ...entry, expectedServeTime, updatedAt: stamp }
        : entry,
    );
    // v2.4 P1-1：只改我那一行，其余外部字段（外出 / 访客 / 忌口）由 helper 完整保留
    const slot = rebuildMockAttendanceSlot({
      previous: base ?? null,
      members,
      activeMembers: state.membersByFamily[familyId] ?? [],
      setting: state.mealSlotSettingsByFamily[familyId]?.[mealSlotKey(mealDate, mealType)] ?? null,
      userId: user.id,
      mealDate,
      mealType,
    });
    const plan = slot.serveTimePlan ?? buildServeTimePlan(mealType, members);
    const diningCount = slot.diningCount;
    const synced = order ? syncOrderWithPlan(order, plan, diningCount, stamp) : null;
    /**
     * P2-10：只有聚合结果真的变了才通知。
     * 判据是「建议时间或晚到名单变了」，与后端 §7.2 的噪声控制同一条规则。
     */
    const serveTimeNotice = serveTimePlanChanged(previous?.serveTimePlan ?? null, plan)
      ? makeMockNotification(
          {
            familyId,
            familyName: selectActiveFamily(state)?.name ?? null,
            type: 'ORDER_SERVE_TIME_UPDATED',
            title: `${user.nickname} 调了期望开饭时间`,
            body: plan.suggestedServeTime
              ? `${label}的综合建议时间变为 ${plan.suggestedServeTime}${
                  plan.lateArrivals.length > 0
                    ? `（晚到留一份：${plan.lateArrivals
                        .map((item) => `${item.nickname} ${item.expectedServeTime}`)
                        .join('、')}）`
                    : ''
                }`
              : `${label}目前没人定开饭时间了`,
            orderId: order?.id ?? null,
            mealDate,
            mealType,
          },
          stamp,
        )
      : null;
    set((current) => {
      const nextOrders = synced
        ? (current.ordersByFamily[familyId] ?? []).map((candidate) =>
            candidate.id === synced.id ? synced : candidate,
          )
        : current.ordersByFamily[familyId];
      const staged: AppState = {
        ...current,
        ordersByFamily: { ...current.ordersByFamily, [familyId]: nextOrders ?? [] },
      };
      return {
        ...withAttendanceSlot(staged, familyId, slot),
        ...(serveTimeNotice ? withMockNotification(current, serveTimeNotice) : {}),
      };
    });
    void persistSession(get());
    return {
      ok: true,
      message:
        expectedServeTime === null
          ? `已清除你对${label}的期望时间`
          : `已记下你希望 ${expectedServeTime} 开饭${
              plan.suggestedServeTime && plan.suggestedServeTime !== expectedServeTime
                ? `；综合建议 ${plan.suggestedServeTime}`
                : ''
            }`,
    };
  },

  // ---------------------------------------------------------------- 餐次计划（v2.4 O22–O25）

  async loadMealSlotSettings(query) {
    const familyId = get().activeFamilyId;
    if (!familyId) {
      return;
    }
    // Mock：设置就在 state 里（种子 + 动作里写的），不为一个纯读动作再跑一趟 transport
    if (!realMode()) {
      return;
    }
    try {
      const settings = await remote.listMealSlotSettingsRemote(familyId, query);
      set((state) => ({
        mealSlotSettingsByFamily: {
          ...state.mealSlotSettingsByFamily,
          [familyId]: {
            ...(state.mealSlotSettingsByFamily[familyId] ?? {}),
            ...Object.fromEntries(
              settings.map((setting) => [mealSlotKey(setting.mealDate, setting.mealType), setting]),
            ),
          },
        },
      }));
    } catch {
      // 餐次计划只是辅助信息：拉不到时页面仍能看订单与菜单，不弹错打扰
    }
  },

  async updateMealSlotSetting(input) {
    const state = get();
    const familyId = state.activeFamilyId;
    if (!familyId) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    if (selectMyRole(state) !== CHEF_ROLE) {
      return { ok: false, message: ERROR_MESSAGES.E2002 };
    }
    const label = mealSlotLabel(input.mealDate, input.mealType);
    try {
      // Mock 与真机走同一条 remote 路径（mock 模式下 api-client 会转给 mock transport），
      // 状态机只存在一份，前端不可能与后端判定出两个结果。
      const result = await remote.updateMealSlotSettingRemote(familyId, {
        mealDate: input.mealDate,
        mealType: input.mealType,
        ...(input.dineOut === undefined ? {} : { dineOut: input.dineOut }),
        ...(input.venueName === undefined ? {} : { venueName: input.venueName }),
        ...(input.dineOutNote === undefined ? {} : { dineOutNote: input.dineOutNote }),
        ...(input.guestCount === undefined ? {} : { guestCount: input.guestCount }),
        confirmCancelExisting: input.confirmCancelExisting === true,
      });
      set((current) => {
        const key = mealSlotKey(result.setting.mealDate, result.setting.mealType);
        const orders = current.ordersByFamily[familyId] ?? [];
        return {
          mealSlotSettingsByFamily: {
            ...current.mealSlotSettingsByFamily,
            [familyId]: {
              ...(current.mealSlotSettingsByFamily[familyId] ?? {}),
              [key]: result.setting,
            },
          },
          // 取消掉的订单立刻从看板消失（CANCELLED 不进看板），不用等下一次全量拉取
          ...(result.cancelledOrderId
            ? {
                ordersByFamily: {
                  ...current.ordersByFamily,
                  [familyId]: orders.map((order) =>
                    order.id === result.cancelledOrderId
                      ? { ...order, status: 'CANCELLED' as const, cancelReason: '本餐外出聚餐' }
                      : order,
                  ),
                },
              }
            : {}),
        };
      });
      // 出勤 slot 上的 dineOut / guestCount / dishLimit 必须跟着改：
      // 三餐页与厨房页读的是 slot，不重算就会出现「设置了外出但卡片还问你回不回家」。
      await get().loadMealAttendance(input.mealDate);
      void persistSession(get());
      const parts: string[] = [];
      if (result.cancelledOrderId) {
        parts.push('原订单已取消');
      }
      const message = result.setting.dineOut
        ? `${label}已标记外出聚餐${parts.length ? `（${parts.join('，')}）` : ''}`
        : `${label}已恢复可点菜`;
      return { ok: true, message, setting: result.setting, cancelledOrderId: result.cancelledOrderId };
    } catch (error) {
      const code = error instanceof ApiError ? error.code : undefined;
      return {
        ok: false,
        code,
        message: errorMessage(error, '餐次设置没保存成功，稍后再试'),
      };
    }
  },

  async bulkDineOut(input) {
    const state = get();
    const familyId = state.activeFamilyId;
    if (!familyId) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    if (selectMyRole(state) !== CHEF_ROLE) {
      return { ok: false, message: ERROR_MESSAGES.E2002 };
    }
    try {
      const result = await remote.bulkDineOutRemote(familyId, {
        mealDate: input.mealDate,
        ...(input.mealTypes ? { mealTypes: input.mealTypes } : {}),
        ...(input.venueName === undefined ? {} : { venueName: input.venueName }),
        ...(input.dineOutNote === undefined ? {} : { dineOutNote: input.dineOutNote }),
        confirmCancelExisting: input.confirmCancelExisting === true,
      });
      const succeeded = result.results.filter((item) => item.ok);
      const failed = result.results.filter((item) => !item.ok);
      if (succeeded.length > 0) {
        set((current) => {
          const nextSettings = { ...(current.mealSlotSettingsByFamily[familyId] ?? {}) };
          const cancelledIds = new Set<string>();
          for (const item of succeeded) {
            if (item.ok) {
              nextSettings[mealSlotKey(result.mealDate, item.mealType)] = item.setting;
              if (item.cancelledOrderId) {
                cancelledIds.add(item.cancelledOrderId);
              }
            }
          }
          const orders = current.ordersByFamily[familyId] ?? [];
          return {
            mealSlotSettingsByFamily: {
              ...current.mealSlotSettingsByFamily,
              [familyId]: nextSettings,
            },
            ...(cancelledIds.size > 0
              ? {
                  ordersByFamily: {
                    ...current.ordersByFamily,
                    [familyId]: orders.map((order) =>
                      cancelledIds.has(order.id)
                        ? { ...order, status: 'CANCELLED' as const, cancelReason: '本餐外出聚餐' }
                        : order,
                    ),
                  },
                }
              : {}),
          };
        });
        await get().loadMealAttendance(result.mealDate);
        void persistSession(get());
      }
      // 部分成功：把失败的那几餐如实报出来（E4020 需二次确认、E4021 已开火跳过）
      const message =
        failed.length === 0
          ? `${mealSlotLabel(result.mealDate, MEAL_TYPES[0])}起全天已标记外出聚餐`
          : succeeded.length === 0
            ? failed[0]?.ok === false
              ? failed[0].message
              : '没标记成功，稍后再试'
            : `${succeeded.length} 餐已标记外出；${failed
                .map((item) => (item.ok ? '' : `${MEAL_TYPE_LABELS[item.mealType]}：${item.message}`))
                .filter(Boolean)
                .join('；')}`;
      return {
        ok: failed.length === 0,
        message,
        results: result.results,
        code: failed[0] && !failed[0].ok ? failed[0].code : undefined,
      };
    } catch (error) {
      const code = error instanceof ApiError ? error.code : undefined;
      return {
        ok: false,
        code,
        message: errorMessage(error, '批量外出没设置成功，稍后再试'),
      };
    }
  },

  async updateDineOutNote(mealDate, mealType, dineOutNote) {
    const familyId = get().activeFamilyId;
    if (!familyId) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    try {
      const setting = await remote.updateDineOutNoteRemote(familyId, {
        mealDate,
        mealType,
        dineOutNote,
      });
      set((current) => ({
        mealSlotSettingsByFamily: {
          ...current.mealSlotSettingsByFamily,
          [familyId]: {
            ...(current.mealSlotSettingsByFamily[familyId] ?? {}),
            [mealSlotKey(mealDate, mealType)]: setting,
          },
        },
      }));
      // slot 上的 dineOutNote 也同步（记录页 / 三餐页读的是 slot）
      set((current) => {
        const slots = current.attendanceByFamily[familyId] ?? {};
        const key = attendanceKey(mealDate, mealType);
        const slot = slots[key];
        if (!slot) {
          return {};
        }
        return {
          attendanceByFamily: {
            ...current.attendanceByFamily,
            [familyId]: { ...slots, [key]: { ...slot, dineOutNote: setting.dineOutNote } },
          },
        };
      });
      void persistSession(get());
      return {
        ok: true,
        message: dineOutNote ? '外出备注已补上' : '外出备注已清空',
      };
    } catch (error) {
      const code = error instanceof ApiError ? error.code : undefined;
      return { ok: false, code, message: errorMessage(error, '补记没保存成功，稍后再试') };
    }
  },

  // ---------------------------------------------------------------- 餐桌实拍（v2.4 Wave B O26–O29）

  async loadMealPhotos(query) {
    const familyId = get().activeFamilyId;
    if (!familyId) {
      return;
    }
    // Mock：照片就在 state 里（种子 + 上传动作直接写），不为纯读动作再跑一趟 transport
    if (!realMode()) {
      return;
    }
    /**
     * P2-3：入口先校验参数。两者都没有时 `inScope` 里的区间比较会退化成
     * `mealDate >= '' && mealDate <= ''`，恒为 false，于是「本次查询范围」是空集，
     * 拉回来的照片变成「既不在范围里也不被替换」的幽灵数据。直接不请求。
     */
    const hasSlot = Boolean(query.mealDate);
    const hasRange = Boolean(query.fromDate && query.toDate);
    if (!hasSlot && !hasRange) {
      return;
    }
    /**
     * P2-4：并发保护。记录页会「切日期就拉一次」，快速连点会同时飞多个请求，
     * 先发的后回来就会用旧结果覆盖刚上传的新照片。只采纳最新一次请求的返回。
     */
    loadMealPhotosSeq += 1;
    const seq = loadMealPhotosSeq;
    try {
      const photos = await remote.listMealPhotosRemote(familyId, query);
      if (seq !== loadMealPhotosSeq) {
        return;
      }
      set((state) => {
        const existing = state.mealPhotosByFamily[familyId] ?? [];
        /**
         * 本次查询覆盖到的范围整段替换，而不是简单追加：
         * 家人删掉的照片服务端已经没了，靠「合并」会把它永远赖在本地不消失。
         */
        const inScope = (photo: MealPhoto) => {
          if (query.mealType && photo.mealType !== query.mealType) {
            return false;
          }
          if (query.mealDate) {
            return photo.mealDate === query.mealDate;
          }
          return photo.mealDate >= (query.fromDate ?? '') && photo.mealDate <= (query.toDate ?? '');
        };
        const kept = existing.filter((photo) => !inScope(photo));
        return {
          mealPhotosByFamily: {
            ...state.mealPhotosByFamily,
            [familyId]: sortMealPhotos([...kept, ...photos]),
          },
        };
      });
      // P2-4：拉回来的相册同样要落盘，否则冷启动会退回上一次的缓存快照
      void persistSession(get());
    } catch {
      // 相册拉不到不该打断记录页主流程（订单与评价还能看），静默降级
    }
  },

  async uploadMealPhoto(input) {
    const state = get();
    const familyId = state.activeFamilyId;
    const user = state.user;
    if (!familyId || !user) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    if (input.uri.trim().length === 0) {
      return { ok: false, message: '请选择要上传的照片' };
    }
    const caption =
      input.caption && input.caption.trim().length > 0
        ? input.caption.trim().slice(0, MEAL_SLOT_LIMITS.mealPhotoCaptionMax)
        : null;
    const dishId = input.dishId ?? null;

    /** 把照片合进 state（真机 / Mock 共用）：同一 id 不重复追加 */
    const mergePhoto = (photo: MealPhoto) => {
      set((current) => {
        const list = current.mealPhotosByFamily[familyId] ?? [];
        const withoutDuplicate = list.filter((item) => item.id !== photo.id);
        return {
          mealPhotosByFamily: {
            ...current.mealPhotosByFamily,
            [familyId]: sortMealPhotos([photo, ...withoutDuplicate]),
          },
        };
      });
    };

    if (realMode()) {
      try {
        const photo = await remote.uploadMealPhotoRemote(familyId, {
          uri: input.uri,
          mimeType: input.mimeType,
          fileName: input.fileName,
          mealDate: input.mealDate,
          mealType: input.mealType,
          dishId,
          caption,
        });
        mergePhoto(photo);
        void persistSession(get());
        get().showToast('照片已经收进餐桌日记', 'success');
        return { ok: true, message: '照片已经收进餐桌日记', photo };
      } catch (error) {
        const code = error instanceof ApiError ? error.code : undefined;
        return { ok: false, code, message: errorMessage(error, '照片没传上去，稍后再试') };
      }
    }

    // ---------------------------------------------------------- Mock 闭环
    const existing = state.mealPhotosByFamily[familyId] ?? [];
    const slotPhotos = existing.filter((photo) =>
      isSameMealSlot(photo, input.mealDate, input.mealType),
    );
    if (slotPhotos.length >= MEAL_SLOT_LIMITS.mealPhotosPerSlot) {
      return {
        ok: false,
        code: ERROR_CODES.MEAL_PHOTO_LIMIT_EXCEEDED,
        message: ERROR_MESSAGES[ERROR_CODES.MEAL_PHOTO_LIMIT_EXCEEDED],
      };
    }
    const setting =
      state.mealSlotSettingsByFamily[familyId]?.[
        mealSlotKey(input.mealDate, input.mealType)
      ] ?? null;
    const dineOut = setting?.dineOut === true;
    const order =
      (state.ordersByFamily[familyId] ?? []).find(
        (item) =>
          item.mealDate === input.mealDate &&
          item.mealType === input.mealType &&
          item.status !== 'CANCELLED',
      ) ?? null;
    if (
      !isMealPhotoWindowOpen({
        mealDate: input.mealDate,
        mealType: input.mealType,
        today: todayCalendarDate(),
        orderStatus: order?.status ?? null,
        dineOut,
      })
    ) {
      return {
        ok: false,
        code: ERROR_CODES.MEAL_PHOTO_SLOT_NOT_READY,
        message: ERROR_MESSAGES[ERROR_CODES.MEAL_PHOTO_SLOT_NOT_READY],
      };
    }
    let dishName: string | null = null;
    if (dishId) {
      // 外出餐次不允许关联菜品；居家餐次必须属于本单非驳回明细（两条都是 E4027）
      const item = order?.items.find(
        (row) => row.dishId === dishId && row.status !== 'REJECTED',
      );
      if (dineOut || !item) {
        return {
          ok: false,
          code: ERROR_CODES.MEAL_PHOTO_DISH_INVALID,
          message: ERROR_MESSAGES[ERROR_CODES.MEAL_PHOTO_DISH_INVALID],
        };
      }
      dishName = item.dishName;
    }
    const photo: MealPhoto = {
      id: makeId(),
      familyId,
      mealDate: input.mealDate,
      mealType: input.mealType,
      dishId,
      dishName,
      uploaderId: user.id,
      uploaderNickname: user.nickname,
      caption,
      // Mock 没有 sharp / 存储服务：本地 URI 直接当三档地址，三端都能加载
      coverUrl: input.uri,
      thumbUrl: input.uri,
      originalUrl: input.uri,
      createdAt: nowIso(),
    };
    mergePhoto(photo);
    void persistSession(get());
    get().showToast('照片已经收进餐桌日记', 'success');
    return { ok: true, message: '照片已经收进餐桌日记', photo };
  },

  async deleteMealPhoto(photoId) {
    const state = get();
    const familyId = state.activeFamilyId;
    const user = state.user;
    if (!familyId || !user) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    const list = state.mealPhotosByFamily[familyId] ?? [];
    const photo = list.find((item) => item.id === photoId);
    if (!photo) {
      return {
        ok: false,
        code: ERROR_CODES.MEAL_PHOTO_NOT_FOUND,
        message: ERROR_MESSAGES[ERROR_CODES.MEAL_PHOTO_NOT_FOUND],
      };
    }
    const isChef = selectMyRole(state) === CHEF_ROLE;
    if (!canManageMealPhoto(photo, user.id, isChef)) {
      return {
        ok: false,
        code: ERROR_CODES.MEAL_PHOTO_FORBIDDEN,
        message: ERROR_MESSAGES[ERROR_CODES.MEAL_PHOTO_FORBIDDEN],
      };
    }

    if (realMode()) {
      try {
        await remote.deleteMealPhotoRemote(familyId, photoId);
      } catch (error) {
        const code = error instanceof ApiError ? error.code : undefined;
        return { ok: false, code, message: errorMessage(error, '照片没删掉，稍后再试') };
      }
    }

    set((current) => {
      const others = (current.mealPhotosByFamily[familyId] ?? []).filter(
        (item) => item.id !== photoId,
      );
      /**
       * 防裂图（与服务端 `dishes.clearCoverByUrl` 一致）：
       * 这张图如果正被某道菜当封面，删除后必须立刻清空封面，
       * 否则菜库与订单里会永远挂着一个 404 的图片地址。
       *
       * P1-3：两侧必须**先归一化再比**——开发态服务端回的是相对路径，
       * 而从相册拉回来的照片已经补成绝对 URL，直接 `===` 永远不命中，
       * 表现就是「照片删了，菜封面还是那张裂图」。
       */
      const coverDishIds = new Set(
        (current.dishesByFamily[familyId] ?? [])
          .filter(
            (dish) =>
              isSameImageUrl(dish.coverUrl, photo.coverUrl) ||
              isSameImageUrl(dish.thumbUrl, photo.thumbUrl),
          )
          .map((dish) => dish.id),
      );
      const patched = coverDishIds.size > 0
        ? applyDishCover(current, familyId, coverDishIds, null, null)
        : null;
      return {
        ...(patched ?? {}),
        mealPhotosByFamily: { ...current.mealPhotosByFamily, [familyId]: others },
      };
    });
    void persistSession(get());
    get().showToast('照片已从餐桌日记删除', 'info');
    return { ok: true, message: '照片已删除' };
  },

  async setMealPhotoAsDishCover(photoId) {
    const state = get();
    const familyId = state.activeFamilyId;
    const user = state.user;
    if (!familyId || !user) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    const photo = (state.mealPhotosByFamily[familyId] ?? []).find((item) => item.id === photoId);
    if (!photo) {
      return {
        ok: false,
        code: ERROR_CODES.MEAL_PHOTO_NOT_FOUND,
        message: ERROR_MESSAGES[ERROR_CODES.MEAL_PHOTO_NOT_FOUND],
      };
    }
    const isChef = selectMyRole(state) === CHEF_ROLE;
    if (!canManageMealPhoto(photo, user.id, isChef)) {
      return {
        ok: false,
        code: ERROR_CODES.MEAL_PHOTO_FORBIDDEN,
        message: ERROR_MESSAGES[ERROR_CODES.MEAL_PHOTO_FORBIDDEN],
      };
    }
    if (!photo.dishId) {
      return {
        ok: false,
        code: ERROR_CODES.MEAL_PHOTO_DISH_INVALID,
        message: '这张照片没有关联菜品，先在拍的时候选一道菜',
      };
    }
    // 菜品被删除后（软删后菜库列表里就没有它了）不再允许挂封面，与服务端 O29 同一条门禁
    const dish = (state.dishesByFamily[familyId] ?? []).find((item) => item.id === photo.dishId);
    if (!dish) {
      return {
        ok: false,
        code: ERROR_CODES.MEAL_PHOTO_DISH_INVALID,
        message: ERROR_MESSAGES[ERROR_CODES.MEAL_PHOTO_DISH_INVALID],
      };
    }

    if (realMode()) {
      try {
        const result = await remote.setMealPhotoAsDishCoverRemote(familyId, photoId);
        set((current) =>
          applyDishCover(
            current,
            familyId,
            new Set([result.dishId]),
            result.coverUrl,
            photo.thumbUrl,
          ),
        );
        void persistSession(get());
        get().showToast('已设为菜品新封面', 'success');
        return { ok: true, message: '已设为菜品新封面' };
      } catch (error) {
        const code = error instanceof ApiError ? error.code : undefined;
        return { ok: false, code, message: errorMessage(error, '封面没设成，稍后再试') };
      }
    }

    set((current) =>
      applyDishCover(current, familyId, new Set([photo.dishId as string]), photo.coverUrl, photo.thumbUrl),
    );
    void persistSession(get());
    get().showToast('已设为菜品新封面', 'success');
    return { ok: true, message: '已设为菜品新封面' };
  },

  async updateDietaryProfile(input) {
    const state = get();
    const user = state.user;
    if (!user) {
      return { ok: false, message: '请先登录' };
    }
    const dietaryAvoidTags = input.dietaryAvoidTags;
    const dietaryNote =
      input.dietaryNote === undefined
        ? user.dietaryNote ?? null
        : input.dietaryNote === null || input.dietaryNote.trim().length === 0
          ? null
          : input.dietaryNote.trim();
    try {
      const updated = await remote.updateDietaryRemote({ dietaryAvoidTags, dietaryNote });
      const nextTags = updated.dietaryAvoidTags ?? dietaryAvoidTags;
      const nextNote = updated.dietaryNote ?? null;
      set((current) => {
        const nextMembers: Record<string, FamilyMember[]> = {};
        for (const [familyId, members] of Object.entries(current.membersByFamily)) {
          nextMembers[familyId] = members.map((member) =>
            member.userId === user.id
              ? { ...member, dietaryAvoidTags: nextTags, dietaryNote: nextNote }
              : member,
          );
        }
        return {
          user: { ...current.user!, dietaryAvoidTags: nextTags, dietaryNote: nextNote },
          membersByFamily: nextMembers,
        };
      });
      // 出勤 slot 里存的是成员快照，忌口变了厨房提醒条必须跟着变
      const dates = new Set(
        Object.keys(get().attendanceByFamily[get().activeFamilyId ?? ''] ?? {}).map(
          (key) => key.split('#')[0] ?? '',
        ),
      );
      for (const date of dates) {
        if (date) {
          await get().loadMealAttendance(date);
        }
      }
      void persistSession(get());
      return { ok: true, message: '常驻忌口已保存，大厨会按这个备菜' };
    } catch (error) {
      return { ok: false, message: errorMessage(error, '忌口没保存成功，稍后再试') };
    }
  },

  async setDishFeatured(dishId, input) {
    const familyId = get().activeFamilyId;
    if (!familyId) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    try {
      const dish = await remote.setDishFeaturedRemote(familyId, dishId, {
        featured: input.featured,
        ...(input.featuredNote === undefined ? {} : { featuredNote: input.featuredNote }),
      });
      set((current) => ({
        dishesByFamily: {
          ...current.dishesByFamily,
          [familyId]: (current.dishesByFamily[familyId] ?? []).map((item) =>
            item.id === dishId ? { ...item, ...dish } : item,
          ),
        },
        dishDetails: current.dishDetails.map((item) =>
          item.id === dishId
            ? { ...item, featuredDate: dish.featuredDate ?? null, featuredNote: dish.featuredNote ?? null }
            : item,
        ),
      }));
      void persistSession(get());
      return {
        ok: true,
        message: input.featured
          ? `已把「${dish.name}」设为今日推荐`
          : `已取消「${dish.name}」的今日推荐`,
      };
    } catch (error) {
      const code = error instanceof ApiError ? error.code : undefined;
      return { ok: false, code, message: errorMessage(error, '今日推荐没保存成功，稍后再试') };
    }
  },

  async flushShoppingSyncQueue() {
    if (get().shoppingSyncQueue.length === 0 || get().shoppingSyncReplaying) {
      return;
    }
    // 未登录 / token 过期时暂停队列：重放只会全部 401，白浪费一趟
    if (realMode() && !get().tokens?.accessToken) {
      return;
    }
    set({ shoppingSyncReplaying: true });
    /**
     * v2.4 P1-3：出队必须按「快照全字段」精确匹配。
     *
     * 只按 `orderId:itemId` 删会踩到一个真问题：请求在飞行中用户又点了一下，
     * 队列里那条已经被 `enqueueShoppingSync` 换成**新意图**（isBought / updatedAt 变了），
     * 而旧请求成功后我们把这一键直接删掉——用户刚点的第二下就静默丢了，
     * 本地与服务端从此分叉（界面显示已买、服务端还是未买）。
     * 所以只删「发出去的那一份」，变了就留给下一轮把最新意图重新发一遍。
     */
    const drop = (sent: ShoppingSyncOpLocal) => {
      set((current) => ({
        shoppingSyncQueue: current.shoppingSyncQueue.filter(
          (op) =>
            !(
              op.orderId === sent.orderId &&
              op.itemId === sent.itemId &&
              op.isBought === sent.isBought &&
              op.updatedAt === sent.updatedAt
            ),
        ),
      }));
    };

    try {
      /**
       * 用 while 而不是 for：勾选是高频动作，本轮进行中很可能又进来几条新意图。
       * 每轮都重读队列，保证「刚勾的那一条」也会被这一轮串行送出去。
       */
      let guard = 0;
      while (guard < 500) {
        guard += 1;
        const pending = [...get().shoppingSyncQueue].sort((a, b) => a.updatedAt - b.updatedAt);
        if (pending.length === 0) {
          break;
        }
        // 首次入队（未尝试过）立即发送；失败过才按 lastAttemptAt 进入指数退避（1s/2s/4s…，上限 60s，T-058 P1-3）
        const next = pending.find(
          (op) =>
            (op.attempts ?? 0) === 0 ||
            op.lastAttemptAt === undefined ||
            Date.now() - op.lastAttemptAt >= shoppingSyncBackoffMs(op.attempts ?? 0),
        );
        if (!next) {
          break;
        }
        // 同一条目可能在本轮里被新的勾选覆盖：只重放当前最新意图
        const current = get().shoppingSyncQueue.find(
          (item) => item.orderId === next.orderId && item.itemId === next.itemId,
        );
        if (!current) {
          continue;
        }
        try {
          await remote.toggleShoppingItemRemote(current.familyId, current.orderId, current.itemId, {
            isBought: current.isBought,
          });
          drop(current);
        } catch (error) {
          const code = error instanceof ApiError ? error.code : null;
          const status = error instanceof ApiError ? error.status : undefined;
          if (code === ERROR_CODES.FAMILY_CHEF_REQUIRED) {
            // 已不是大厨：整个队列都是无效操作，清空并如实告知
            set({ shoppingSyncQueue: [] });
            get().showToast('你已不是家里的大厨，未同步的勾选已丢弃', 'warn');
            break;
          }
          if (code === ERROR_CODES.VALIDATION_FAILED) {
            // 清单里已经没有这一项（被删 / 换了单）：再重试永远不会成功
            drop(current);
            if (realMode()) {
              void get().loadShoppingList(current.orderId);
            }
            continue;
          }
          if (isTerminalShoppingSyncError(code, status)) {
            // 终态错误（餐次结束 / 无权限）：丢掉该条再拉一次清单，防死循环
            drop(current);
            if (realMode()) {
              void get().loadShoppingList(current.orderId);
            }
            continue;
          }
          // 网络 / 5xx / 429 / 401：保留队列并停止本轮，等回前台或下次刷新再试。
          // 只给「发出去的那一份」记失败：飞行中用户又点了一下时，新意图的
          // attempts / lastAttemptAt 必须从零开始，否则它会被旧的退避窗口连坐。
          set((state) => ({
            shoppingSyncQueue: state.shoppingSyncQueue.map((item) =>
              item.orderId === current.orderId &&
              item.itemId === current.itemId &&
              item.isBought === current.isBought &&
              item.updatedAt === current.updatedAt
                ? { ...item, attempts: (item.attempts ?? 0) + 1, lastAttemptAt: Date.now() }
                : item,
            ),
          }));
          break;
        }
      }
    } finally {
      set({ shoppingSyncReplaying: false });
      await persistSession(get());
      void writeShoppingSyncQueue(get().shoppingSyncQueue);
    }
  },

  requestOpenOrderSheet(mealDate, mealType) {
    // 只留一份信号：连点两次「照这顿点」也只该弹一次菜单
    set({ pendingOpenOrderSheet: { mealDate, mealType } });
  },

  consumePendingOpenOrderSheet() {
    if (get().pendingOpenOrderSheet !== null) {
      set({ pendingOpenOrderSheet: null });
    }
  },

  async loadNotifications(opts) {
    const reset = opts?.reset === true;
    const unreadOnly = opts?.unreadOnly === true;

    if (!realMode()) {
      // Mock：通知就在 state 里（种子 + 动作里写的），这里只校正排序与未读数。
      // unreadOnly 不真过滤：单机列表就是唯一真相，过滤掉已读项会静默丢数据
      set((current) => ({
        notifications: sortNotifications(current.notifications),
        notificationsNextCursor: null,
        notificationsUnread: countUnreadNotifications(current.notifications),
        notificationsLoading: false,
      }));
      return;
    }

    const cursor = reset ? undefined : get().notificationsNextCursor ?? undefined;
    set({ notificationsLoading: true });
    try {
      const page = await remote.listNotificationsRemote({
        limit: 20,
        ...(cursor ? { cursor } : {}),
        ...(unreadOnly ? { unreadOnly: true } : {}),
      });
      set((current) => {
        const incoming = reset
          ? page.items
          : [
              ...current.notifications,
              ...page.items.filter(
                (item) => !current.notifications.some((known) => known.id === item.id),
              ),
            ];
        return {
          notifications: sortNotifications(incoming),
          notificationsNextCursor: page.nextCursor,
          // 未读数只信服务端：本地数可能因为跨设备已读而偏大
          notificationsUnread: page.unreadCount,
          notificationsLoading: false,
        };
      });
    } catch {
      set({ notificationsLoading: false });
    }
  },

  async refreshNotifications() {
    // P2-1：App 切前台 / 多 Tab 挂载都会调这里，3 秒内只打一次 N1。
    // 否则 4 个 Tab + 前台事件会并发发出 5 个一模一样的分页请求。
    const now = Date.now();
    if (now - notificationsRefreshAt < NOTIFICATIONS_REFRESH_THROTTLE_MS) {
      return;
    }
    notificationsRefreshAt = now;
    await get().loadNotifications({ reset: true });
  },

  async markNotificationRead(id) {
    const target = get().notifications.find((item) => item.id === id);
    if (!target || target.readAt !== null) {
      return;
    }
    const stamp = nowIso();
    // 先本地标已读：点进去马上看到「点没了」，不等网络往返
    set((current) => ({
      notifications: current.notifications.map((item) =>
        item.id === id ? { ...item, readAt: stamp } : item,
      ),
      notificationsUnread: Math.max(0, current.notificationsUnread - 1),
    }));
    if (!realMode()) {
      return;
    }
    try {
      const result = await remote.markNotificationReadRemote(id);
      set((current) => ({
        notifications: current.notifications.map((item) =>
          item.id === id ? { ...item, readAt: result.readAt } : item,
        ),
        // 未读数只信服务端（可能别的设备刚读过）
        notificationsUnread: result.unreadCount,
      }));
    } catch {
      // P2-3：只回滚这一条的 readAt 与「-1」，绝不整份快照覆盖列表。
      // 快照期间 WS 可能刚 prepend 了新通知，整份覆盖会把新消息吞掉。
      set((current) => {
        const notifications = current.notifications.map((item) =>
          item.id === id ? { ...item, readAt: null } : item,
        );
        return {
          notifications,
          // 用列表反算而不是「+1」：期间可能有 WS 新通知进来，
          // 单纯 +1 会和列表对不上；下一次 N1 还会用服务端值校正一次
          notificationsUnread: countUnreadNotifications(notifications),
        };
      });
      get().showToast('已读状态没同步上，稍后再试一次', 'warn');
    }
  },

  async markAllNotificationsRead() {
    // 记住「这次到底把哪几条从未读变成已读」，失败时只回滚这几条
    const affectedIds = get()
      .notifications.filter((item) => item.readAt === null)
      .map((item) => item.id);
    if (affectedIds.length === 0) {
      return;
    }
    const stamp = nowIso();
    set((current) => ({
      notifications: current.notifications.map((item) =>
        item.readAt === null ? { ...item, readAt: stamp } : item,
      ),
      notificationsUnread: 0,
    }));
    if (!realMode()) {
      return;
    }
    try {
      const result = await remote.markAllNotificationsReadRemote();
      // P2-4：以服务端返回为准（可能同时有别的设备在读，0 也可能变成非 0）
      set({ notificationsUnread: result.unreadCount });
    } catch {
      set((current) => {
        const notifications = current.notifications.map((item) =>
          affectedIds.includes(item.id) ? { ...item, readAt: null } : item,
        );
        return { notifications, notificationsUnread: countUnreadNotifications(notifications) };
      });
      get().showToast('全部已读没同步上，稍后再试一次', 'warn');
    }
  },

  async loadOrderDetail(orderId) {
    const familyId = get().activeFamilyId;
    if (!realMode() || !familyId) {
      return;
    }
    try {
      const order = await remote.orderDetailRemote(familyId, orderId);
      set((state) => ({
        ordersByFamily: {
          ...state.ordersByFamily,
          [familyId]: sortOrders(
            (state.ordersByFamily[familyId] ?? []).some((item) => item.id === order.id)
              ? (state.ordersByFamily[familyId] ?? []).map((item) =>
                  item.id === order.id ? order : item,
                )
              : [...(state.ordersByFamily[familyId] ?? []), order],
          ),
        },
      }));
    } catch {
      // 详情拉不到时页面继续用列表里的旧数据，不弹错（用户刚点进来看不到东西更慌）
    }
  },

  async loadShoppingList(orderId) {
    const familyId = get().activeFamilyId;
    if (!realMode() || !familyId) {
      return;
    }
    try {
      const list = await remote.shoppingListRemote(familyId, orderId);
      set((state) => ({
        shoppingListByOrder: { ...state.shoppingListByOrder, [orderId]: list },
      }));
    } catch (error) {
      get().showToast(errorMessage(error, '买菜清单没拉下来'), 'warn');
    }
  },

  connectRealtime() {
    if (!realMode()) {
      return;
    }
    if (!get().tokens?.accessToken) {
      return;
    }
    getRealtimeClient(get).connect();
  },

  disconnectRealtime() {
    realtimeClient?.disconnect();
    if (realtimeRefreshTimer) {
      clearTimeout(realtimeRefreshTimer);
      realtimeRefreshTimer = null;
    }
  },

  applyRealtimeEvent(event, payload) {
    const familyId = get().activeFamilyId;

    // 事件只是「告诉我变了」，具体数据一律重新拉：避免手写增量合并写出两套真相。
    // 文案负责让人知道发生了什么，数据由 scheduleRealtimeRefresh 统一校正。
    switch (event) {
      case WS_EVENTS.ORDER_SUBMITTED: {
        const parsed = WsOrderSubmittedPayloadSchema.safeParse(payload);
        if (parsed.success && parsed.data.familyId === familyId) {
          get().showToast(`${parsed.data.requesterName} 点了 ${parsed.data.count} 道菜`, 'info');
        }
        break;
      }
      case WS_EVENTS.ORDER_ITEM_DECIDED: {
        const parsed = WsOrderItemDecidedPayloadSchema.safeParse(payload);
        if (parsed.success && parsed.data.familyId === familyId) {
          const label =
            parsed.data.status === 'CONFIRMED'
              ? '同意了'
              : parsed.data.status === 'REJECTED'
                ? '驳回了'
                : '微调了';
          get().showToast(`${parsed.data.byChefName} ${label}一道菜`, 'info');
        }
        break;
      }
      case WS_EVENTS.ORDER_LOCKED:
      case WS_EVENTS.ORDER_UNLOCKED: {
        const parsed = WsOrderLockChangedPayloadSchema.safeParse(payload);
        if (parsed.success && parsed.data.familyId === familyId) {
          get().showToast(
            event === WS_EVENTS.ORDER_LOCKED
              ? `${parsed.data.byName} 锁单了，这一餐不再接受追加`
              : `${parsed.data.byName} 解锁了，可以继续改`,
            'info',
          );
        }
        break;
      }
      case WS_EVENTS.ORDER_APPROVED: {
        const parsed = WsOrderApprovedPayloadSchema.safeParse(payload);
        if (parsed.success && parsed.data.familyId === familyId) {
          get().showToast('大厨开火了，等着吃就好', 'success');
        }
        break;
      }
      case WS_EVENTS.ORDER_COMPLETED: {
        const parsed = WsOrderCompletedPayloadSchema.safeParse(payload);
        if (parsed.success && parsed.data.familyId === familyId) {
          const { orderId, mealType } = parsed.data;
          // 先把这单详情拉回来（状态变 COMPLETED 后页面直接能看到「去评价」），
          // 拉不到也不影响下面的提醒，用户在列表页刷新次就能看到。
          void get().loadOrderDetail(orderId);
          const mealLabel = mealType ? MEAL_TYPE_LABELS[mealType] : '这一餐';
          // 未读徽标只信服务端（NOTIFICATION_CREATED 带 unreadCount），
          // 这里只负责提醒文案；顺手重拉一次第一页，避开「有提醒但列表还没到」
          void get().refreshNotifications();
          get().showToast(`🎉 开饭啦！${mealLabel}已做好，快来吃饭并给菜品打分吧`, 'success');
          void notifyLocalMealReady(mealLabel);
        }
        break;
      }
      case WS_EVENTS.SHOPPING_ITEM_BOUGHT: {
        const parsed = WsShoppingItemBoughtPayloadSchema.safeParse(payload);
        if (parsed.success && parsed.data.familyId === familyId) {
          const { orderId, itemId, isBought, isPantryStaple } = parsed.data;
          /**
           * v2.4：本地队列还有同 itemId 的待同步项时，**以本地意图为准**。
           * 否则「我刚勾上、服务器还在处理上一次操作」的 WS 回声会把勾去掉，
           * 用户会以为 App 自己在乱改。
           */
          const localPending = get().shoppingSyncQueue.some(
            (op) => op.orderId === orderId && op.itemId === itemId,
          );
          if (!localPending) {
            // 先本地增量校正：双端同时打开买菜清单时，「家里有 / 缺了必买」的分组搬家
            // 必须立刻反映，否则另一台手机上同一条会卡在原来那一栏。
            set((current) => {
              const list = current.shoppingListByOrder[orderId];
              if (!list) {
                return {};
              }
              const moved = relocateShoppingItem(list, itemId, {
                isBought,
                ...(isPantryStaple === undefined ? {} : { isPantryStaple }),
              });
              return {
                shoppingListByOrder: { ...current.shoppingListByOrder, [orderId]: moved },
              };
            });
            // 真实模式再拉一次后端合并结果（金额汇总等字段只有服务端算得准）
            void get().loadShoppingList(orderId);
          }
        }
        break;
      }
      case WS_EVENTS.MEAL_SLOT_SETTINGS_UPDATED: {
        const parsed = WsMealSlotSettingsUpdatedPayloadSchema.safeParse(payload);
        if (parsed.success && parsed.data.familyId === familyId) {
          const p = parsed.data;
          const key = mealSlotKey(p.mealDate, p.mealType);
          const label = mealSlotLabel(p.mealDate, p.mealType);
          set((current) => {
            const settings = current.mealSlotSettingsByFamily[familyId ?? ''] ?? {};
            const previous = settings[key];
            const nextSetting: MealSlotSetting = {
              familyId: p.familyId,
              mealDate: p.mealDate,
              mealType: p.mealType,
              dineOut: p.dineOut,
              venueName: p.venueName,
              dineOutNote: p.dineOutNote,
              guestCount: p.guestCount,
              dineOutSetBy: previous?.dineOutSetBy ?? null,
              dineOutSetByName: previous?.dineOutSetByName ?? p.byName,
              dineOutSetAt: previous?.dineOutSetAt ?? null,
              updatedAt: new Date().toISOString(),
            };
            return {
              mealSlotSettingsByFamily: {
                ...current.mealSlotSettingsByFamily,
                [familyId ?? '']: { ...settings, [key]: nextSetting },
              },
            };
          });
          // 事件带的 diningCount/dishLimit 只是提示；slot 由 O18 重拉一次为准
          void get().loadMealAttendance(p.mealDate);
          if (p.cancelledOrderId) {
            void get().loadOrderDetail(p.cancelledOrderId);
          }
          // 自己刚操作的已本地生效，WS 回声不该再夸自己一遍
          if (p.byName !== get().user?.nickname) {
            get().showToast(
              p.dineOut
                ? `${p.byName} 把${label}标成了外出聚餐${
                    p.venueName ? ` · ${p.venueName}` : ''
                  }`
                : `${p.byName} 撤销了${label}的外出，恢复可点菜`,
              'info',
            );
          }
        }
        break;
      }
      case WS_EVENTS.MEAL_PHOTO_ADDED: {
        const parsed = WsMealPhotoAddedPayloadSchema.safeParse(payload);
        if (!parsed.success || parsed.data.familyId !== familyId) {
          break;
        }
        const fid = parsed.data.familyId;
        /**
         * P1-1：WS 推送**不经过**任何 `remote.*` 请求函数，地址不会自动归一。
         * 开发态服务端推的是 `/uploads/...` 相对路径，直接丢进 `<Image>` 就是裂图。
         */
        const incoming = remote.resolveMealPhotoUrls(parsed.data.photo);
        set((current) => {
          const list = current.mealPhotosByFamily[fid] ?? [];
          // 幂等：自己刚上传的那一张也会回声，不能变成两条
          if (list.some((item) => item.id === incoming.id)) {
            return {};
          }
          return {
            mealPhotosByFamily: {
              ...current.mealPhotosByFamily,
              [fid]: sortMealPhotos([incoming, ...list]),
            },
          };
        });
        // 自己刚拍的那张不夸自己
        if (incoming.uploaderId !== get().user?.id) {
          get().showToast(`${incoming.uploaderNickname} 往餐桌日记里加了一张照片`, 'info');
        }
        break;
      }
      case WS_EVENTS.MEAL_PHOTO_DELETED: {
        const parsed = WsMealPhotoDeletedPayloadSchema.safeParse(payload);
        if (!parsed.success || parsed.data.familyId !== familyId) {
          break;
        }
        const fid = parsed.data.familyId;
        const removedId = parsed.data.photoId;
        set((current) => {
          const list = current.mealPhotosByFamily[fid] ?? [];
          const removed = list.find((item) => item.id === removedId) ?? null;
          /**
           * P1-3：别人删掉的照片如果正被某道菜当封面，本地必须同步清空。
           * 服务端自己会 `dishes.clearCoverByUrl` 并发 `DISH_UPDATED`，
           * 但从事件到我方拉完菜库之间有一个窗口，期间菜库里挂着 404 裂图。
           * 这里先在本地兜住（两侧先过 `resolveImageUrl` 归一化再比）。
           */
          const coverDishIds = removed
            ? new Set(
                (current.dishesByFamily[fid] ?? [])
                  .filter(
                    (dish) =>
                      isSameImageUrl(dish.coverUrl, removed.coverUrl) ||
                      isSameImageUrl(dish.thumbUrl, removed.thumbUrl),
                  )
                  .map((dish) => dish.id),
              )
            : new Set<string>();
          const patched =
            coverDishIds.size > 0 ? applyDishCover(current, fid, coverDishIds, null, null) : null;
          return {
            ...(patched ?? {}),
            mealPhotosByFamily: {
              ...current.mealPhotosByFamily,
              [fid]: list.filter((item) => item.id !== removedId),
            },
          };
        });
        break;
      }
      case WS_EVENTS.DISH_CREATED:
      case WS_EVENTS.DISH_UPDATED: {
        const parsed = WsDishChangedPayloadSchema.safeParse(payload);
        if (parsed.success && parsed.data.familyId === familyId) {
          get().showToast(
            event === WS_EVENTS.DISH_CREATED
              ? `${parsed.data.byName} 上新了「${parsed.data.name}」`
              : `${parsed.data.byName} 改了「${parsed.data.name}」`,
            'info',
          );
          /**
           * P1-3（第三条）：别人「设封面 / 删封面」也是发 DISH_UPDATED。
           * 只弹 toast 不刷新数据的话，菜库里会一直显示旧封面（或旧图裂着），
           * 直到用户手动下拉。这里静默防抖重拉一次菜品列表。
           */
          if (realMode()) {
            scheduleDishLibraryRefresh(parsed.data.familyId);
          }
        }
        break;
      }
      case WS_EVENTS.FAMILY_MEMBER_CHANGED: {
        const parsed = WsFamilyMemberChangedPayloadSchema.safeParse(payload);
        if (parsed.success && parsed.data.familyId === familyId) {
          const text =
            parsed.data.type === 'join'
              ? `${parsed.data.userName} 进家了`
              : parsed.data.type === 'leave'
                ? `${parsed.data.userName} 退出了这个家`
                : `${parsed.data.userName} 的角色变了`;
          get().showToast(text, 'info');
        }
        break;
      }
      case WS_EVENTS.CHEF_HANDOVER_CHANGED: {
        const parsed = WsChefHandoverChangedPayloadSchema.safeParse(payload);
        if (parsed.success && parsed.data.familyId === familyId) {
          const p = parsed.data;
          if (p.status === 'ACCEPTED') {
            // 指挥官裁定的购物车一致性规则：每道菜只属于 1 位属主，换厨师后前厨师的菜
            // 与新厨师菜单交集恒为空，所以只要有东西就直接清空并告知，
            // 而不是按旧菜单「裁剪」——那会留下一些家人已经不想再点的新厨师菜。
            const hadCart = get().cart.length > 0 || get().cartWishes.length > 0;
            set({ ...EMPTY_CART_DRAFT });
            get().showToast(
              hadCart
                ? `已切换为 ${p.targetName} 掌勺，上一位大厨的购物车已清空`
                : `现在由 ${p.targetName} 掌勺`,
              'success',
            );
          } else if (p.status === 'REJECTED') {
            get().showToast(`${p.targetName} 暂时不换大厨`, 'info');
          } else if (p.status === 'CANCELLED') {
            get().showToast(`${p.initiatorName} 撤回了交接申请`, 'info');
          } else if (p.status === 'EXPIRED') {
            get().showToast('交接申请超过 24 小时已失效', 'warn');
          }
        }
        break;
      }
      case WS_EVENTS.ORDER_CANCELLED: {
        const parsed = WsOrderCancelledPayloadSchema.safeParse(payload);
        if (parsed.success && parsed.data.familyId === familyId) {
          get().showToast(
            parsed.data.reason
              ? `${parsed.data.byName} 取消了这一单：${parsed.data.reason}`
              : `${parsed.data.byName} 取消了这一单`,
            'warn',
          );
        }
        break;
      }
      case WS_EVENTS.ORDER_WISH_REPLIED: {
        const parsed = WsOrderWishRepliedPayloadSchema.safeParse(payload);
        if (parsed.success && parsed.data.familyId === familyId) {
          const p = parsed.data;
          // 食客最关心的就是「我许的那道菜大厨答应了吗」，文案里必须带菜名
          get().showToast(
            p.status === 'ACCEPTED'
              ? `大厨回复了心愿菜：「${p.dishName}」记下了${p.replyNote ? ` · ${p.replyNote}` : ''}`
              : `大厨回复了心愿菜：「${p.dishName}」下次再做${p.replyNote ? ` · ${p.replyNote}` : ''}`,
            p.status === 'ACCEPTED' ? 'success' : 'info',
          );
        }
        break;
      }
      case WS_EVENTS.ORDER_REVIEW_ADDED: {
        const parsed = WsOrderReviewAddedPayloadSchema.safeParse(payload);
        if (parsed.success && parsed.data.familyId === familyId) {
          const p = parsed.data;
          // 自己刚发的反馈不用再被系统夸一遍（乐观更新已经给过 toast 了）
          const mine = p.authorName === get().user?.nickname;
          if (!mine) {
            get().showToast(
              p.reaction === 'LIKE'
                ? `👍 ${p.authorName} 夸了「${p.dishName}」好吃再做！`
                : `💬 ${p.authorName} 给「${p.dishName}」留了口味反馈`,
              'success',
            );
          }
          // 订单与菜库各增量同步一次：口碑计数、时间线、菜品卡片上的 👍 N 都要跟着变
          void get().loadDishDetail(p.dishId);
          void get().loadOrderDetail(p.orderId);
        }
        break;
      }
      case WS_EVENTS.MEAL_ATTENDANCE_UPDATED: {
        const parsed = WsMealAttendanceUpdatedPayloadSchema.safeParse(payload);
        if (parsed.success && parsed.data.familyId === familyId) {
          const p = parsed.data;
          const label = mealSlotLabel(p.mealDate, p.mealType);
          // 自己刚点的已经在本地立刻生效，WS 回声不该再夸自己一遍
          if (p.userId !== get().user?.id) {
            get().showToast(
              p.status === 'DINING'
                ? `${p.userName}确认${label}回家吃饭 · 当前 ${p.diningCount} 人`
                : `${p.userName}说${label}不回家吃 · 当前 ${p.diningCount} 人`,
              'info',
            );
          }
          // 事件只带单人状态，人数与名单要准就整日重拉一次
          void get().loadMealAttendance(p.mealDate);
        }
        break;
      }
      case WS_EVENTS.ORDER_ATTENDANCE_WITHDRAWN: {
        const parsed = WsOrderAttendanceWithdrawnPayloadSchema.safeParse(payload);
        if (parsed.success && parsed.data.familyId === familyId) {
          const p = parsed.data;
          // 自己刚点的已经本地生效，WS 回声不该再吓自己一跳
          if (p.userId !== get().user?.id) {
            // P2-14：orderStatus 必须取本地订单的真实状态。
            // 事件 payload 不带它，传 null 会让 APPROVED 的退菜显示成
            // 「已通知大厨调整」，而正确说法是「已开火，菜会照做」。
            const localOrder = familyId
              ? (get().ordersByFamily[familyId] ?? []).find(
                  (order) => order.id === p.orderId,
                ) ?? null
              : null;
            const detail = describeAttendanceImpact({
              orderId: p.orderId,
              orderStatus: localOrder?.status ?? null,
              withdrawnItemCount: p.withdrawnItemNames.length,
              withdrawnItemNames: p.withdrawnItemNames,
              withdrawnWishCount: p.withdrawnWishCount,
              orderCancelled: p.orderCancelled,
              dishesKept: p.dishesKept,
              suggestedServeTime: p.suggestedServeTime,
            });
            get().showToast(`${p.userName}：${detail}`, 'info');
          }
          // 菜可能已被物理删除、单可能已自动取消：订单与出勤表都要重拉
          void get().loadOrderDetail(p.orderId);
          void get().loadMealAttendance(p.mealDate);
        }
        break;
      }
      case WS_EVENTS.NOTIFICATION_CREATED: {
        const parsed = WsNotificationCreatedPayloadSchema.safeParse(payload);
        if (parsed.success) {
          const { notification, unreadCount } = parsed.data;
          // 服务端已经把通知发到「用户房间」，这里只做两件事：
          // ① prepend（按 id 去重，重连补发不会重复）② 用服务端 unreadCount 覆盖本地
          set((current) => {
            const notifications = sortNotifications([
              notification,
              ...current.notifications.filter((item) => item.id !== notification.id),
            ]);
            return { notifications, notificationsUnread: unreadCount };
          });
        }
        // P2-2：通知事件只影响通知中心本身，没有任何工作区数据变化。
        // 这里直接 return，跳过下面的全量 refreshWorkspace（一次点单会连带 5~6 条通知，
        // 全量刷新等于把整页重拉 5~6 遍）。
        return;
      }
      default:
        break;
    }

    scheduleRealtimeRefresh(get);
  },
}));

function makeOrderItem(
  familyId: string,
  orderId: string,
  user: UserProfile,
  line: CartLine,
  stamp: string,
): OrderItem {
  return {
    id: makeId(),
    orderId,
    familyId,
    requesterId: user.id,
    requesterName: user.nickname,
    dishId: line.dishId,
    dishName: line.dishName,
    // 一顿里每样菜只能选一次：不信任持久化/旧页面传进来的份数
    quantity: 1,
    remark: composeCartRemark(line),
    // v1.8：Mock 也把菜品封面带进明细，食客三餐看板直接就能渲染食物图片
    dishCoverUrl: line.coverUrl ?? null,
    status: 'PENDING',
    rejectReason: null,
    adjustment: null,
    decidedBy: null,
    decidedAt: null,
    createdAt: stamp,
    updatedAt: stamp,
  };
}

/** 本地生成一条临时心愿菜（Mock 模式用；真实模式的 id 由后端返回） */
function makeOrderWish(
  orderId: string,
  user: UserProfile,
  input: OrderWishInput,
  stamp: string,
): OrderWish {
  const remark = input.remark?.trim();
  return {
    id: makeId(),
    requesterId: user.id,
    requesterName: user.nickname,
    dishName: input.dishName.trim().slice(0, 40),
    remark: remark && remark.length > 0 ? remark.slice(0, 120) : null,
    status: 'PENDING',
    replyNote: null,
    repliedBy: null,
    repliedAt: null,
    createdAt: stamp,
  };
}

// ------------------------------------------------------------------ 选择器

/**
 * 注意：这几个空数组是模块级常量，保证 selectActiveDishes / selectActiveOrders
 * 在没有数据时也返回**同一个引用**。否则在组件里当 hook selector 用会因每次返回新数组
 * 触发 useSyncExternalStore 的无限重渲染。
 * 而 selectActiveMembers / selectMyOrders 每次都会 filter，只适合在 action 内用 get() 调用。
 */
const EMPTY_DISHES: DishSummary[] = [];
const EMPTY_ORDERS: MealOrder[] = [];
const EMPTY_MEMBERS: FamilyMember[] = [];

export function selectActiveFamily(state: AppState): Family | null {
  return state.families.find((family) => family.id === state.activeFamilyId) ?? null;
}

export function selectActiveMembers(state: AppState): FamilyMember[] {
  const familyId = state.activeFamilyId;
  if (!familyId) {
    return EMPTY_MEMBERS;
  }
  return (state.membersByFamily[familyId] ?? EMPTY_MEMBERS).filter(
    (member) => member.status === 'active',
  );
}

export function selectMyMember(state: AppState): FamilyMember | null {
  const userId = state.user?.id;
  if (!userId) {
    return null;
  }
  return selectActiveMembers(state).find((member) => member.userId === userId) ?? null;
}

export function selectMyRole(state: AppState): MemberRole | null {
  return selectMyMember(state)?.role ?? null;
}

/**
 * 当前家庭唯一活跃厨师（成员对象）。
 * 单厨师制下这个选择器就是「今日掌勺」的唯一真相，页面不再自己 filter 角色。
 */
/**
 * 本餐出勤 slot（v1.8）。没拉到时返回 null，页面用「未确认」兑底。
 */
export function selectSlotAttendance(
  state: AppState,
  mealDate: string,
  mealType: MealType,
): MealSlotAttendance | null {
  const familyId = state.activeFamilyId;
  if (!familyId) {
    return null;
  }
  return state.attendanceByFamily[familyId]?.[attendanceKey(mealDate, mealType)] ?? null;
}

/**
 * 「未设置」空餐次计划的缓存。
 *
 * 为什么必须缓存：selector 会被 `useAppStore(selector)` 在每次渲染时调用，
 * 如果每次都 new 一个对象，`useSyncExternalStore` 会认为快照一直在变，
 * 直接踩进 React 的「Maximum update depth exceeded」。
 * 缓存的 `updatedAt` 用固定常量——它只是占位，不参与任何先后判断。
 */
const EMPTY_SETTING_STAMP = '1970-01-01T00:00:00.000+00:00';
/** `缓存键 -> { 签名, 设置 }`：签名变了才重建，保证同一份数据永远同一个引用 */
const emptySettingCache = new Map<string, { signature: string; setting: MealSlotSetting }>();

/**
 * v2.4：本餐的餐次计划（外出 / 访客）。
 *
 * 两级真相（P1-2）：
 *  1) O22 拉回来的 `mealSlotSettingsByFamily` 是权威；
 *  2) 它缺失时（真机冷启动 / 换设备登录，O22 还没回包）用 **O18 slot 上的同名字段**
 *     兜底——服务端已随出勤下发 `dineOut` / `venueName` / `dineOutNote` / `guestCount`，
 *     不兜底的话三餐页会把「这顿已外出」误判成「在家吃」，把点菜按钮放出来。
 * 两者都没有时返回**稳定引用**的「未外出、零访客」空设置，页面不用到处判空。
 */
export function selectMealSlotSetting(
  state: AppState,
  mealDate: string,
  mealType: MealType,
): MealSlotSetting {
  return mergeMealSlotSetting(
    state.activeFamilyId,
    state.mealSlotSettingsByFamily,
    state.attendanceByFamily,
    mealDate,
    mealType,
  );
}

export function selectFamilyMealPhotos(state: AppState, familyId: string | null): readonly MealPhoto[] {
  if (!familyId) {
    return EMPTY_MEAL_PHOTOS;
  }
  return state.mealPhotosByFamily[familyId] ?? EMPTY_MEAL_PHOTOS;
}

/**
 * `selectMealSlotSetting` 的纯函数内核。
 *
 * 单独导出是给「拿不到整个 AppState」的地方用的（比如厨房看板里的 `settingFor`
 * 只订阅了这两张表），保证页面与 selector 走的是**同一份**两级真相与同一份缓存。
 */
export function mergeMealSlotSetting(
  familyId: string | null,
  settingsByFamily: Record<string, Record<string, MealSlotSetting>>,
  attendanceByFamily: Record<string, Record<string, MealSlotAttendance>>,
  mealDate: string,
  mealType: MealType,
): MealSlotSetting {
  const found = familyId
    ? settingsByFamily[familyId]?.[mealSlotKey(mealDate, mealType)]
    : undefined;
  if (found) {
    return found;
  }
  const slot = familyId
    ? attendanceByFamily[familyId]?.[attendanceKey(mealDate, mealType)] ?? null
    : null;
  const dineOut = slot?.dineOut === true;
  const venueName = slot?.venueName ?? null;
  const dineOutNote = slot?.dineOutNote ?? null;
  const guestCount = slot?.guestCount ?? 0;
  // 签名只含真正影响 UI 的四个字段：成员行变动不该让餐次计划对象换引用
  const signature = `${dineOut ? 1 : 0}|${venueName ?? ''}|${dineOutNote ?? ''}|${guestCount}`;
  const cacheKey = `${familyId ?? ''}|${mealDate}|${mealType}`;
  const cached = emptySettingCache.get(cacheKey);
  if (cached && cached.signature === signature) {
    return cached.setting;
  }
  const fallback: MealSlotSetting = {
    familyId: familyId ?? '',
    mealDate,
    mealType,
    dineOut,
    venueName,
    dineOutNote,
    guestCount,
    dineOutSetBy: null,
    dineOutSetByName: null,
    dineOutSetAt: null,
    updatedAt: EMPTY_SETTING_STAMP,
  };
  // 上限兜底：家庭 + 日期组合再多也不会无界增长
  if (emptySettingCache.size > 240) {
    emptySettingCache.clear();
  }
  emptySettingCache.set(cacheKey, { signature, setting: fallback });
  return fallback;
}

/** v2.4：本餐待同步的离线勾选条数（为 0 时 UI 不渲染徽标） */
export function selectShoppingSyncPending(state: AppState, orderId?: string): number {
  const queue = state.shoppingSyncQueue;
  const scoped = orderId ? queue.filter((op) => op.orderId === orderId) : queue;
  return scoped.length;
}

/** 本餐回家吃饭人数（大厨默认计入，永远 >= 1） */
export function selectDiningCount(
  state: AppState,
  mealDate: string,
  mealType: MealType,
): number {
  return selectSlotAttendance(state, mealDate, mealType)?.diningCount ?? 1;
}

/**
 * 我本人对本餐的态。
 * 不直接读 `slot.myStatus`：Mock 演示模式会切成员身份，而 slot 是切之前生成的，
 * 以 members 里的当前 userId 为准才不会「切成李慧后仍显示大厨的已确认」。
 */
export function selectMyAttendanceStatus(
  state: AppState,
  mealDate: string,
  mealType: MealType,
): AttendanceDisplayStatus {
  const slot = selectSlotAttendance(state, mealDate, mealType);
  if (!slot) {
    return 'UNCONFIRMED';
  }
  const myUserId = state.user?.id ?? null;
  const mine = slot.members.find((entry) => entry.userId === myUserId);
  return mine?.status ?? slot.myStatus;
}

export function selectCurrentChef(state: AppState): FamilyMember | null {
  return selectActiveMembersStable(state).find((member) => member.role === CHEF_ROLE) ?? null;
}

/**
 * 按属主过滤菜品，并按「菜品数组引用 + 属主」缓存结果。
 * 必须缓存：这两个选择器会当 hook selector 用，每次 filter 返回新数组会让
 * useSyncExternalStore 无限重渲染（与 selectActiveMembersStable 同一个坑）。
 */
const dishesByOwnerCache = new WeakMap<DishSummary[], Map<string, DishSummary[]>>();

function filterDishesByOwner(dishes: DishSummary[], ownerId: string | null): DishSummary[] {
  if (!ownerId) {
    return EMPTY_DISHES;
  }
  let byOwner = dishesByOwnerCache.get(dishes);
  if (!byOwner) {
    byOwner = new Map<string, DishSummary[]>();
    dishesByOwnerCache.set(dishes, byOwner);
  }
  const cached = byOwner.get(ownerId);
  if (cached) {
    return cached;
  }
  const filtered = dishes.filter((dish) => dish.createdBy === ownerId);
  byOwner.set(ownerId, filtered);
  return filtered;
}

/** 当前厨师名下的菜品：食客点餐页的唯一数据源 */
export function selectChefMenu(state: AppState): DishSummary[] {
  const chef = selectCurrentChef(state);
  return filterDishesByOwner(selectActiveDishes(state), chef?.userId ?? null);
}

/** 我的私房菜库：每人只看并维护自己的菜（大厨/食客一致） */
export function selectMyDishes(state: AppState): DishSummary[] {
  return filterDishesByOwner(selectActiveDishes(state), state.user?.id ?? null);
}

const otherDishesCache = new WeakMap<DishSummary[], Map<string, DishSummary[]>>();

/** 家人的菜库（除我之外的其他成员的菜，严格与我的菜库互斥，v1.5 需求 #11） */
export function selectOtherFamilyDishes(state: AppState): DishSummary[] {
  const dishes = selectActiveDishes(state);
  const myId = state.user?.id ?? '';
  let byExclude = otherDishesCache.get(dishes);
  if (!byExclude) {
    byExclude = new Map<string, DishSummary[]>();
    otherDishesCache.set(dishes, byExclude);
  }
  const cached = byExclude.get(myId);
  if (cached) {
    return cached;
  }
  const filtered = dishes.filter((dish) => dish.createdBy !== myId);
  byExclude.set(myId, filtered);
  return filtered;
}

/** 家庭当前 PENDING 交接（无论我是哪一方） */
export function selectFamilyPendingHandover(state: AppState): ChefHandoverRequest | null {
  const familyId = state.activeFamilyId;
  if (!familyId) {
    return null;
  }
  return (
    (state.chefHandoversByFamily[familyId] ?? []).find((item) => item.status === 'PENDING') ??
    null
  );
}

/** 我需要处理的交接（我是接收人），全局横幅只认这一个 */
export function selectMyPendingHandover(state: AppState): ChefHandoverRequest | null {
  const userId = state.user?.id;
  if (!userId) {
    return null;
  }
  const pending = selectFamilyPendingHandover(state);
  return pending && pending.targetId === userId ? pending : null;
}

/** 未完结订单（OPEN / LOCKED / APPROVED）：交接的硬阻断条件（action 内部用） */
export function selectUnfinishedOrders(state: AppState): MealOrder[] {
  return selectActiveOrders(state).filter(
    (order) => order.status === 'OPEN' || order.status === 'LOCKED' || order.status === 'APPROVED',
  );
}

/**
 * 未完结订单条数。返回 number（天然稳定），可直接当 hook selector；
 * 上面的数组版每次 filter 都返回新引用，在组件里用会无限重渲染。
 */
export function selectUnfinishedOrderCount(state: AppState): number {
  return selectActiveOrders(state).reduce(
    (total, order) =>
      order.status === 'OPEN' || order.status === 'LOCKED' || order.status === 'APPROVED'
        ? total + 1
        : total,
    0,
  );
}

export function selectActiveDishes(state: AppState): DishSummary[] {
  const familyId = state.activeFamilyId;
  if (!familyId) {
    return EMPTY_DISHES;
  }
  return state.dishesByFamily[familyId] ?? EMPTY_DISHES;
}

export function selectActiveOrders(state: AppState): MealOrder[] {
  const familyId = state.activeFamilyId;
  if (!familyId) {
    return EMPTY_ORDERS;
  }
  return state.ordersByFamily[familyId] ?? EMPTY_ORDERS;
}

export function selectOpenOrders(state: AppState): MealOrder[] {
  return selectActiveOrders(state).filter(
    (order) => order.status === 'OPEN' || order.status === 'LOCKED',
  );
}

/** 厨房看板红点：待审批菜品条数（返回 number，天然稳定，可安全用作 hook selector） */
export function selectPendingApprovalCount(state: AppState): number {
  return selectOpenOrders(state).reduce(
    (total, order) => total + order.items.filter((item) => item.status === 'PENDING').length,
    0,
  );
}

/**
 * 家庭切换胶囊需要的成员列表：`membersByFamily[fid]` 本身是稳定引用，
 * 过滤掉已退出的成员会新建数组，所以这里缓存在 WeakMap 里按数组引用复用，
 * 避免「每次渲染返回新数组 → useSyncExternalStore 无限重渲染」。
 */
const activeMembersCache = new WeakMap<FamilyMember[], FamilyMember[]>();

export function selectActiveMembersStable(state: AppState): FamilyMember[] {
  const familyId = state.activeFamilyId;
  if (!familyId) {
    return EMPTY_MEMBERS;
  }
  const raw = state.membersByFamily[familyId];
  if (!raw || raw.length === 0) {
    return EMPTY_MEMBERS;
  }
  const cached = activeMembersCache.get(raw);
  if (cached) {
    return cached;
  }
  const filtered = raw.filter((member) => member.status === 'active');
  activeMembersCache.set(raw, filtered);
  return filtered;
}

export function selectMyOrders(state: AppState): MealOrder[] {
  const userId = state.user?.id;
  if (!userId) {
    return [];
  }
  // v1.3：只提过心愿菜（没有具体菜品）的食客也算「我的订单」，
  // 否则「今天想吃红烧排骨」这种纯心愿单在食客列表里凭空消失。
  return selectActiveOrders(state).filter(
    (order) =>
      order.items.some((item) => item.requesterId === userId) ||
      (order.wishRequests ?? []).some((wish) => wish.requesterId === userId),
  );
}

export function selectActiveInvite(state: AppState): InviteCodeResponse | null {
  const familyId = state.activeFamilyId;
  if (!familyId) {
    return null;
  }
  return state.inviteByFamily[familyId] ?? null;
}

/** 当前家庭里最新一份已开火的买菜清单 */
export function selectActiveShoppingList(state: AppState): ShoppingListResponse | null {
  const approved = selectActiveOrders(state)
    .filter((order) => order.status === 'APPROVED')
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  for (const order of approved) {
    const list = state.shoppingListByOrder[order.id];
    if (list) {
      return list;
    }
  }
  return null;
}

export function selectShoppingListForOrder(
  state: AppState,
  orderId: string,
): ShoppingListResponse | null {
  return state.shoppingListByOrder[orderId] ?? null;
}

export function selectCartCount(state: AppState): number {
  return state.cart.reduce((total, line) => total + line.quantity, 0);
}

/**
 * 底部浮条的「总件数」：菜品份数 + 心愿菜条数。
 * 只许愿没点菜时也必须 > 0，否则浮条不出现，用户就没法提交这条心愿。
 */
export function selectCartTotalCount(state: AppState): number {
  return selectCartCount(state) + state.cartWishes.length;
}

export function selectDishById(state: AppState, dishId: string): DishSummary | null {
  return selectActiveDishes(state).find((dish) => dish.id === dishId) ?? null;
}

export function selectDishDetail(state: AppState, dishId: string): DishDetail | null {
  return state.dishDetails.find((detail) => detail.id === dishId) ?? null;
}

export function selectCartMealLabel(state: AppState): string {
  return mealSlotLabel(state.cartMealDate, state.cartMealType);
}

export function selectOrderById(state: AppState, orderId: string): MealOrder | null {
  const familyId = state.activeFamilyId;
  if (!familyId) {
    return null;
  }
  return (state.ordersByFamily[familyId] ?? []).find((order) => order.id === orderId) ?? null;
}

/** 厨房/买菜入口只需要「已开火」的餐次 */
export function selectApprovedOrders(state: AppState): MealOrder[] {
  return selectActiveOrders(state).filter((order) => order.status === 'APPROVED');
}

// ------------------------------------------------------------------ 内部工具

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    return error.friendly;
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return fallback;
}

/** 失败结果的统一出口：文案 + 业务码一次性带走，页面不必再去解析中文 */
function failure(error: unknown, fallback: string): AuthResult {
  return {
    ok: false,
    message: errorMessage(error, fallback),
    ...(error instanceof ApiError ? { code: error.code } : {}),
  };
}

/**
 * 本餐点菜道数上限（Mock 侧）。
 * 已落库的 slot 就是唯一真相；没有 slot 时才现算，且「长期异地 + 尚未表态」按
 * DINING 计（团聚 +1）——否则刚按下「我回家吃」的家人第一次点菜就会被自己的上限拦住。
 */
function mockDishLimitOf(
  state: AppState,
  familyId: string,
  mealDate: string,
  mealType: MealType,
  requesterId: string | null,
): number {
  const slot = state.attendanceByFamily[familyId]?.[attendanceKey(mealDate, mealType)] ?? null;
  const members = state.membersByFamily[familyId] ?? [];
  return resolveDishLimit({
    members,
    slot,
    requesterId,
    vouchRequesterAsDining: true,
  });
}

/** 登录/me 回来的是 AuthFamilySummary（家庭摘要），store 统一存 Family */
function familyFromSummary(summary: AuthFamilySummary, userId: string): Family {
  return {
    id: summary.familyId,
    name: summary.name,
    createdBy: userId,
    role: summary.role,
    memberCount: summary.memberCount ?? 1,
    // 冷启动就能拿到厨师信息，避免多打一次 F5（shared §2.4）
    currentChefUserId: summary.currentChefUserId ?? null,
    currentChefNickname: summary.currentChefNickname ?? null,
    createdAt: summary.joinedAt,
  };
}

/** 把详情拍平成列表卡片用的摘要（去掉 ingredients / recentReviews） */
function toDishSummary(detail: DishDetail): DishSummary {
  const { ingredients, recentReviews, ...summary } = detail;
  void ingredients;
  void recentReviews;
  return summary;
}

/** 新建/编辑后把详情写回两份状态（详情缓存 + 列表卡片），避免页面看到两份不一致的菜名 */
function mergeDishDetail(
  state: AppState,
  incoming: DishDetail,
): Pick<AppState, 'dishDetails' | 'dishesByFamily'> {
  // v2.2：老数据 / 局部回包可能不带 mealTypes，写回前统一补默认午/晚餐，
  // 否则这条菜会在两个点菜浮层里同时消失（两个餐次都匹配不上）
  const detail: DishDetail =
    Array.isArray(incoming.mealTypes) && incoming.mealTypes.length > 0
      ? incoming
      : { ...incoming, mealTypes: normalizeDishMealTypes(incoming.mealTypes) };
  const summary = toDishSummary(detail);
  const list = state.dishesByFamily[detail.familyId] ?? [];
  const exists = list.some((dish) => dish.id === detail.id);
  return {
    dishDetails: [...state.dishDetails.filter((item) => item.id !== detail.id), detail],
    dishesByFamily: {
      ...state.dishesByFamily,
      [detail.familyId]: exists
        ? list.map((dish) => (dish.id === detail.id ? summary : dish))
        : [summary, ...list],
    },
  };
}

/**
 * 图片地址比对（P1-3）。
 *
 * 开发态里「菜品的 coverUrl」和「照片的 coverUrl」很可能一个是 `/uploads/a.jpg`
 * （服务端原样下发）另一个是 `http://host/api/uploads/a.jpg`（`resolveImageUrl` 补全后），
 * 直接 `===` 会永远不相等，于是删照片后菜品封面留着一个 404 的裂图。
 * 两侧都先归一化再比，才能真正命中。
 */
function isSameImageUrl(
  left: string | null | undefined,
  right: string | null | undefined,
): boolean {
  if (!left || !right) {
    return false;
  }
  const a = remote.resolveImageUrl(left) ?? left;
  const b = remote.resolveImageUrl(right) ?? right;
  return a === b;
}

/**
 * 把若干道菜换成同一张封面（或清空）。
 *
 * 三处必须一起改，否则一定会看到「菜库是新的、订单里还是旧的」：
 *  1) `dishesByFamily`：菜库列表卡片；
 *  2) `dishDetails`：菜品详情页；
 *  3) `ordersByFamily` 每张单的 `dishCoverUrl`：三餐看板 / 记录页 / 厨房直接拿它渲染。
 */
function applyDishCover(
  state: AppState,
  familyId: string,
  dishIds: ReadonlySet<string>,
  coverUrl: string | null,
  thumbUrl: string | null,
): Pick<AppState, 'dishesByFamily' | 'dishDetails' | 'ordersByFamily'> {
  // 只约束 id：DishSummary / DishDetail 都有可选的 coverUrl / thumbUrl，
  // 但两者可选性不同，写死成「必有且非 undefined」会把详情与摘要一起判成不兼容。
  const patch = <T extends { id: string }>(dish: T): T =>
    dishIds.has(dish.id) ? ({ ...dish, coverUrl, thumbUrl } as T) : dish;
  return {
    dishesByFamily: {
      ...state.dishesByFamily,
      [familyId]: (state.dishesByFamily[familyId] ?? []).map(patch),
    },
    dishDetails: state.dishDetails.map(patch),
    ordersByFamily: {
      ...state.ordersByFamily,
      [familyId]: (state.ordersByFamily[familyId] ?? []).map((order) =>
        order.items.some((item) => dishIds.has(item.dishId))
          ? {
              ...order,
              items: order.items.map((item) =>
                dishIds.has(item.dishId) ? { ...item, dishCoverUrl: coverUrl } : item,
              ),
            }
          : order,
      ),
    },
  };
}

/** 单位 → 单位组：买菜清单合并算法靠它决定「能不能相加」 */
function deriveUnitGroup(
  unit: string | null | undefined,
  amount: number | null | undefined,
): UnitGroup {
  const trimmed = unit?.trim() ?? '';
  if (trimmed.length === 0 || amount === null || amount === undefined) {
    return 'FUZZY';
  }
  if (trimmed === 'g' || trimmed === 'kg' || trimmed === '斤' || trimmed === '两') {
    return 'WEIGHT';
  }
  if (trimmed === 'ml' || trimmed === 'L' || trimmed === 'l') {
    return 'VOLUME';
  }
  if (trimmed === '勺' || trimmed === '茶匙') {
    return 'SPOON';
  }
  if (trimmed === '适量' || trimmed === '少许') {
    return 'FUZZY';
  }
  return 'COUNT';
}

function buildIngredients(dishId: string, rows: DishIngredientInput[]): DishIngredient[] {
  return rows
    .filter((row) => row.displayName.trim().length > 0)
    .map((row, index) => {
      const unit = row.unit?.trim() ?? null;
      const amount = row.amount ?? null;
      return {
        id: makeId(),
        dishId,
        nameNormalized: row.displayName.trim(),
        displayName: row.displayName.trim(),
        amount,
        unit,
        unitGroup: deriveUnitGroup(unit, amount),
        category: row.category ?? 'MAIN',
        isPantryStaple: row.isPantryStaple ?? false,
        sortOrder: row.sortOrder ?? index,
      };
    });
}

/** 提交给 D2/D4 的请求体（字段名严格对齐 shared 的 CreateDishRequest） */
function dishRequestBody(input: DishDraftInput) {
  return {
    name: input.name.trim(),
    coverUrl: input.coverUrl,
    category: input.category,
    // v2.2：适用餐次全链路透传；归一化保证至少一项且顺序稳定（早/午/晚）
    mealTypes: normalizeDishMealTypes(input.mealTypes),
    status: input.status,
    prepTimeMinutes: input.prepTimeMinutes,
    myNotes: input.myNotes,
    externalLinks: input.externalLinks,
    ingredients: input.ingredients
      .filter((row) => row.displayName.trim().length > 0)
      .map((row, index) => ({
        displayName: row.displayName.trim(),
        amount: row.amount ?? null,
        unit: row.unit ?? null,
        category: row.category ?? 'MAIN',
        isPantryStaple: row.isPantryStaple ?? false,
        sortOrder: index,
      })),
  };
}