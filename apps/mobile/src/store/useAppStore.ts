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
import { create } from 'zustand';
import {
  WS_EVENTS,
  WsDishChangedPayloadSchema,
  WsFamilyMemberChangedPayloadSchema,
  WsOrderApprovedPayloadSchema,
  WsOrderCompletedPayloadSchema,
  WsOrderItemDecidedPayloadSchema,
  WsOrderLockChangedPayloadSchema,
  WsOrderSubmittedPayloadSchema,
  WsShoppingItemBoughtPayloadSchema,
} from '@eatzy/shared';
import type {
  AppleLoginRequest,
  AuthFamilySummary,
  CookingReviewItem,
  DishCategory,
  DishDetail,
  DishIngredient,
  DishIngredientInput,
  DishStatus,
  DishSummary,
  ExternalLink,
  Family,
  FamilyMember,
  IngredientCategory,
  InviteCodeResponse,
  LoginRequest,
  MealOrder,
  MealType,
  MemberRole,
  OrderItem,
  RegisterRequest,
  ShoppingListItem,
  ShoppingListResponse,
  TokenPair,
  UnitGroup,
  UserProfile,
  WsEventName,
} from '@eatzy/shared';

import { ApiError, configureApiClient, isMockMode } from '../services/api-client';
import { EXPO_PUBLIC_API_URL } from '../services/env';
import { createMockTransport } from '../services/mock-transport';
import { RealtimeClient, type RealtimeStatus } from '../services/realtime';
import * as remote from '../services/remote';
import {
  MOCK_DEMO_ACCOUNT,
  MOCK_FAMILY_ID,
  MOCK_INVITE_CODE,
  addDaysToCalendarDate,
  createMockDishDetails,
  createMockDishes,
  createMockFamily,
  createMockMembers,
  createMockOrders,
  createMockShoppingList,
  createMockTokens,
  createMockUser,
  defaultMealSlot,
  mealSlotLabel,
  todayCalendarDate,
  type BlindboxPlan,
} from '../services/mock-data';
import { buildShoppingList } from '../services/shopping-list';

const STORAGE_KEY = 'eatzy.session.v1';
const CHEF_ROLE: MemberRole = 'CHEF';
const DINER_ROLE: MemberRole = 'DINER';

/** 注销冷静期（对齐 04 合规文档与 Apple 5.1.1(v) 的 30 天约定） */
export const ACCOUNT_DELETION_COOLDOWN_DAYS = 30;

/** 真实模式判定：只有显式 `EXPO_PUBLIC_USE_MOCK=false` 才算 */
function realMode(): boolean {
  return !isMockMode();
}

// ---------------------------------------------------------------- 实时通道单例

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
}

export interface AuthResult {
  ok: boolean;
  message: string;
  /** 新建成功时带回的 id（菜品 / 订单），供页面直接跳转 */
  id?: string;
}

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
  activeViewMode: MemberRole;
  cart: CartLine[];
  cartMealDate: string;
  cartMealType: MealType;
  cartNote: string;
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
  activeViewMode: MemberRole;
  membersByFamily: Record<string, FamilyMember[]>;
  inviteByFamily: Record<string, InviteCodeResponse>;

  dishDetails: DishDetail[];
  dishesByFamily: Record<string, DishSummary[]>;
  ordersByFamily: Record<string, MealOrder[]>;
  shoppingListByOrder: Record<string, ShoppingListResponse>;
  reviewsByDish: Record<string, CookingReviewItem[]>;

  cart: CartLine[];
  cartMealDate: string;
  cartMealType: MealType;
  cartNote: string;

  toast: ToastMessage | null;
  isOffline: boolean;
  unreadNotifications: number;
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
  setViewMode: (mode: MemberRole) => void;
  toggleViewMode: () => void;
  updateMemberRole: (userId: string, role: MemberRole) => Promise<AuthResult>;
  removeMember: (userId: string) => Promise<AuthResult>;
  /** P40-5：退出当前家庭（最后一位大厨拦阻） */
  leaveActiveFamily: () => Promise<AuthResult>;
  regenerateInviteCode: () => Promise<void>;

  // ---------------------------------------------------------------- 购物车
  setMealSlot: (mealDate: string, mealType: MealType) => void;
  addToCart: (dish: DishSummary, quantity?: number) => void;
  setCartQuantity: (dishId: string, quantity: number) => void;
  setCartRemark: (dishId: string, remark: string) => void;
  setCartNote: (note: string) => void;
  clearCart: () => void;
  applyBlindbox: (plan: BlindboxPlan) => void;

  // ---------------------------------------------------------------- 点单
  submitOrder: () => Promise<AuthResult>;
  /** P11-1：食客改自己 PENDING 明细的份数 / 备注 */
  updateOrderItem: (
    orderId: string,
    itemId: string,
    patch: { quantity?: number; remark?: string | null },
  ) => Promise<AuthResult>;
  /** P11-1：食客撤回自己 PENDING 明细 */
  withdrawOrderItem: (orderId: string, itemId: string) => Promise<AuthResult>;
  decideItem: (orderId: string, itemId: string, input: ItemDecisionInput) => Promise<AuthResult>;
  lockOrder: (orderId: string) => Promise<AuthResult>;
  approveOrder: (orderId: string) => Promise<AuthResult>;
  completeOrder: (orderId: string) => Promise<AuthResult>;
  createOrderReview: (orderId: string, dishId: string, content: string) => Promise<AuthResult>;

  // ---------------------------------------------------------------- 买菜清单
  toggleShoppingItem: (orderId: string, itemId: string) => void;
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
> {
  return {
    dishDetails: [],
    dishesByFamily: {},
    ordersByFamily: {},
    shoppingListByOrder: {},
    membersByFamily: {},
    inviteByFamily: {},
    reviewsByDish: {},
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
> {
  const details = createMockDishDetails();
  const dishes = createMockDishes();
  const orders = createMockOrders();
  const members = createMockMembers();
  const reviews: Record<string, CookingReviewItem[]> = {};
  for (const detail of details) {
    if (detail.recentReviews.length > 0) {
      reviews[detail.id] = detail.recentReviews;
    }
  }

  const approvedOrder = orders.find((order) => order.status === 'APPROVED');
  const shoppingList = createMockShoppingList();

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
  };
}

async function readPersistedSession(): Promise<PersistedSession | null> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return null;
    }
    return parsed as PersistedSession;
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
    activeViewMode: state.activeViewMode,
    cart: state.cart,
    cartMealDate: state.cartMealDate,
    cartMealType: state.cartMealType,
    cartNote: state.cartNote,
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

function orderMealLabel(order: MealOrder): string {
  return mealSlotLabel(order.mealDate, order.mealType);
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
  activeViewMode: DINER_ROLE,
  ...emptySeed(),

  cart: [],
  cartMealDate: todayCalendarDate(),
  cartMealType: 'DINNER',
  cartNote: '',

  toast: null,
  isOffline: false,
  unreadNotifications: 0,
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
        activeViewMode: persisted.activeViewMode,
        cart: persisted.cart,
        cartMealDate: persisted.cartMealDate ?? slot.mealDate,
        cartMealType: persisted.cartMealType ?? slot.mealType,
        cartNote: persisted.cartNote ?? '',
      });
    } else {
      set({
        ...seed,
        isHydrated: true,
        cartMealDate: slot.mealDate,
        cartMealType: slot.mealType,
      });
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
          activeViewMode: activeFamily?.role ?? DINER_ROLE,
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
          activeViewMode: active?.role ?? DINER_ROLE,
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
          activeViewMode: DINER_ROLE,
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
        activeViewMode: CHEF_ROLE,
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
          activeViewMode: families[0]?.role ?? DINER_ROLE,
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
        activeViewMode: DINER_ROLE,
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
        activeViewMode: families[0]?.role ?? DINER_ROLE,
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
    set({
      user,
      tokens: createMockTokens(),
      isAuthenticated: true,
      authBusy: false,
      authError: null,
      families: [createMockFamily()],
      activeFamilyId: MOCK_FAMILY_ID,
      activeViewMode: CHEF_ROLE,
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
      activeViewMode: DINER_ROLE,
      cart: [],
      cartNote: '',
      unreadNotifications: 0,
      lastSubmittedOrderId: null,
    });
    await persistSession(get());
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
          activeViewMode: CHEF_ROLE,
          cart: [],
          cartNote: '',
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
      activeViewMode: CHEF_ROLE,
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
      cart: [],
      cartNote: '',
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
          activeViewMode: joined.role,
          cart: [],
          cartNote: '',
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
        activeViewMode: DINER_ROLE,
        membersByFamily: { ...state.membersByFamily, [MOCK_FAMILY_ID]: nextMembers },
        cart: [],
        cartNote: '',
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
    const members = state.membersByFamily[familyId] ?? [];
    const me = members.find((member) => member.userId === state.user?.id);
    set({
      activeFamilyId: familyId,
      activeViewMode: me?.role === CHEF_ROLE ? CHEF_ROLE : DINER_ROLE,
      cart: [],
      cartNote: '',
    });
    void persistSession(get());
    // 真实模式下这个家的菜库/订单还没拉过，切过去就是空页；补一次全量同步
    void get().refreshWorkspace();
  },

  setViewMode(mode) {
    set({ activeViewMode: mode });
  },

  toggleViewMode() {
    const state = get();
    const myRole = selectMyRole(state);
    const next: MemberRole = state.activeViewMode === CHEF_ROLE ? DINER_ROLE : CHEF_ROLE;
    if (next === CHEF_ROLE && myRole !== CHEF_ROLE) {
      get().showToast('厨房只有大厨进得去，可以让大厨把你升一级', 'warn');
      return;
    }
    set({ activeViewMode: next });
    get().showToast(next === CHEF_ROLE ? '已切到大厨视角' : '已切到食客视角', 'info');
  },

  async updateMemberRole(userId, role) {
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
    if (target.role === role) {
      return { ok: true, message: '角色没有变化' };
    }
    if (target.role === CHEF_ROLE && chefCount(members) <= 1) {
      return {
        ok: false,
        message: '家里至少得留一位大厨。先把另一位家人升级成大厨，再改这一位。',
      };
    }

    if (realMode()) {
      try {
        await remote.updateMemberRoleRemote(familyId, userId, role);
        await get().refreshWorkspace();
      } catch (error) {
        return { ok: false, message: errorMessage(error, '角色没改成功') };
      }
    } else {
      const nextMembers = members.map((member) =>
        member.userId === userId ? { ...member, role } : member,
      );
      const isMe = state.user?.id === userId;

      set((current) => ({
        membersByFamily: { ...current.membersByFamily, [familyId]: nextMembers },
        families: current.families.map((family) =>
          family.id === familyId && isMe ? { ...family, role } : family,
        ),
        // 自己降级成食客时不能继续停在厨房视角
        activeViewMode: isMe && role === DINER_ROLE ? DINER_ROLE : current.activeViewMode,
      }));
      await persistSession(get());
    }
    get().showToast(
      role === CHEF_ROLE ? `${target.nickname} 现在也是大厨了` : `${target.nickname} 变成食客了`,
      'success',
    );
    return { ok: true, message: '角色已更新' };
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
      return {
        ok: false,
        message: '最后一位大厨不能退出家庭。先把其他人升级成大厨，或者注销整个家庭。',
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
      return {
        ok: false,
        message:
          '你是这个家最后一位大厨，现在退出就没人能审批点单了。先把家人升级成大厨，或者直接注销整个账号。',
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
        activeViewMode: nextFamily?.role ?? DINER_ROLE,
        cart: [],
        cartNote: '',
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
    set({ cartMealDate: mealDate, cartMealType: mealType });
  },

  addToCart(dish, quantity = 1) {
    if (dish.status === 'WANT_TO_TRY') {
      // 心愿单也能点：大厨正好借这次试菜
      get().showToast(`「${dish.name}」还是心愿单，大厨可能要现学一次`, 'warn');
    }
    set((state) => {
      const existing = state.cart.find((line) => line.dishId === dish.id);
      if (existing) {
        return {
          cart: state.cart.map((line) =>
            line.dishId === dish.id
              ? { ...line, quantity: Math.min(20, line.quantity + quantity) }
              : line,
          ),
        };
      }
      return {
        cart: [
          ...state.cart,
          {
            dishId: dish.id,
            dishName: dish.name,
            quantity: Math.min(20, quantity),
            remark: '',
            coverUrl: dish.coverUrl,
          },
        ],
      };
    });
  },

  setCartQuantity(dishId, quantity) {
    if (quantity <= 0) {
      set((state) => ({ cart: state.cart.filter((line) => line.dishId !== dishId) }));
      return;
    }
    set((state) => ({
      cart: state.cart.map((line) =>
        line.dishId === dishId ? { ...line, quantity: Math.min(20, quantity) } : line,
      ),
    }));
  },

  setCartRemark(dishId, remark) {
    set((state) => ({
      cart: state.cart.map((line) => (line.dishId === dishId ? { ...line, remark } : line)),
    }));
  },

  setCartNote(note) {
    set({ cartNote: note });
  },

  clearCart() {
    set({ cart: [], cartNote: '' });
  },

  applyBlindbox(plan) {
    const state = get();
    const dishes = selectActiveDishes(state);
    let added = 0;
    for (const dishId of plan.dishIds) {
      const dish = dishes.find((candidate) => candidate.id === dishId);
      if (!dish) {
        continue;
      }
      get().addToCart(dish, 1);
      added += 1;
    }
    if (added === 0) {
      get().showToast('拿手菜太少了，盲盒不够摇 🎲', 'warn');
      return;
    }
    get().showToast(`摇出 ${added} 道，可以再摇一次`, 'success');
  },

  // ---------------------------------------------------------------- 点单

  async submitOrder() {
    const state = get();
    const familyId = state.activeFamilyId;
    const user = state.user;
    if (!familyId || !user) {
      return { ok: false, message: '请先进入一个家庭' };
    }
    if (state.cart.length === 0) {
      return { ok: false, message: '购物车还是空的，先挑两道菜' };
    }

    if (realMode()) {
      try {
        const result = await remote.createOrderRemote(familyId, {
          mealDate: state.cartMealDate,
          mealType: state.cartMealType,
          note: state.cartNote.trim().length > 0 ? state.cartNote.trim() : null,
          items: state.cart.map((line) => ({
            dishId: line.dishId,
            quantity: line.quantity,
            remark: line.remark.trim().length > 0 ? line.remark.trim() : null,
          })),
        });
        set({ cart: [], cartNote: '', lastSubmittedOrderId: result.orderId });
        await persistSession(get());
        await get().loadOrderDetail(result.orderId);
        await get().refreshWorkspace();
        get().showToast(
          result.appendedToExisting
            ? '追加进这一单了，大厨已经收到'
            : `${mealSlotLabel(state.cartMealDate, state.cartMealType)}点好了，等大厨点头`,
          'success',
        );
        return { ok: true, message: '已提交', id: result.orderId };
      } catch (error) {
        return { ok: false, message: errorMessage(error, '提交没成功，稍后再试') };
      }
    }

    const { cartMealDate, cartMealType, cartNote } = state;
    const orders = state.ordersByFamily[familyId] ?? [];
    const existing = orders.find(
      (order) =>
        order.mealDate === cartMealDate &&
        order.mealType === cartMealType &&
        order.status !== 'COMPLETED' &&
        order.status !== 'CANCELLED',
    );

    if (existing && existing.status !== 'OPEN' && existing.status !== 'LOCKED') {
      return { ok: false, message: '这餐已经开火了，下一餐再点吧' };
    }

    const stamp = nowIso();

    if (existing) {
      if (existing.status === 'LOCKED') {
        return { ok: false, message: '这餐大厨已经锁单在备菜了，下一餐再点吧' };
      }
      const nextItems: OrderItem[] = [...existing.items];
      for (const line of state.cart) {
        const sameRequesterDish = nextItems.find(
          (item) => item.requesterId === user.id && item.dishId === line.dishId,
        );
        if (sameRequesterDish) {
          const index = nextItems.findIndex((item) => item.id === sameRequesterDish.id);
          if (index >= 0) {
            nextItems[index] = {
              ...sameRequesterDish,
              quantity: Math.min(20, sameRequesterDish.quantity + line.quantity),
              remark: line.remark.trim().length > 0 ? line.remark : sameRequesterDish.remark,
              updatedAt: stamp,
            };
          }
          continue;
        }
        nextItems.push(makeOrderItem(familyId, existing.id, user, line, stamp));
      }

      const updated: MealOrder = {
        ...existing,
        items: nextItems,
        note: cartNote.trim().length > 0 ? cartNote.trim() : existing.note,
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
        cart: [],
        cartNote: '',
        lastSubmittedOrderId: updated.id,
        unreadNotifications: current.unreadNotifications + nextItems.filter(
          (item) => item.status === 'PENDING',
        ).length,
      }));
      void persistSession(get());
      get().showToast(`追加到${orderMealLabel(updated)}，大厨已经收到`, 'success');
      return { ok: true, message: '已追加', id: updated.id };
    }

    const orderId = makeId();
    const items: OrderItem[] = state.cart.map((line) =>
      makeOrderItem(familyId, orderId, user, line, stamp),
    );
    const created: MealOrder = {
      id: orderId,
      familyId,
      mealDate: cartMealDate,
      mealType: cartMealType,
      status: 'OPEN',
      note: cartNote.trim().length > 0 ? cartNote.trim() : null,
      lockedBy: null,
      lockedByName: null,
      lockedAt: null,
      approvedAt: null,
      completedAt: null,
      version: 1,
      items,
      createdAt: stamp,
      updatedAt: stamp,
    };

    set((current) => ({
      ordersByFamily: {
        ...current.ordersByFamily,
        [familyId]: sortOrders([...(current.ordersByFamily[familyId] ?? []), created]),
      },
      cart: [],
      cartNote: '',
      lastSubmittedOrderId: orderId,
      unreadNotifications: current.unreadNotifications + items.length,
    }));
    void persistSession(get());
    get().showToast(`${orderMealLabel(created)}点好了，等大厨点头`, 'success');
    return { ok: true, message: '已提交', id: orderId };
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
    set((current) => {
      const list = (current.ordersByFamily[familyId] ?? []).filter(
        // 整单撤空就不留一个空壳订单占着餐次
        (candidate) => (candidate.id === orderId ? remaining.length > 0 : true),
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

  async decideItem(orderId, itemId, input) {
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
        const verb =
          input.action === 'CONFIRM' ? '同意了' : input.action === 'REJECT' ? '驳回了' : '微调了';
        get().showToast(
          updated.status === 'LOCKED'
            ? `「${item.dishName}」${verb}，这一餐都处理完了，可以锁单开火`
            : `「${item.dishName}」${verb}`,
          input.action === 'REJECT' ? 'warn' : input.action === 'ADJUST' ? 'info' : 'success',
        );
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
      unreadNotifications: Math.max(0, current.unreadNotifications - 1),
    }));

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
    if (!order.items.some((item) => item.status === 'CONFIRMED' || item.status === 'ADJUSTED')) {
      return { ok: false, message: '没有可确认开火的菜品明细' };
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
    if (!order.items.some((item) => item.status === 'CONFIRMED' || item.status === 'ADJUSTED')) {
      return { ok: false, message: '没有可确认开火的菜品明细' };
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
    }));
    get().showToast('这一餐收尾了，复盘会留在菜库里', 'success');
    return { ok: true, message: '已完成' };
  },

  async createOrderReview(orderId, dishId, content) {
    const trimmed = content.trim();
    if (trimmed.length === 0) {
      return { ok: false, message: '写一句也行，下次做这道菜时它会置顶提醒你' };
    }
    const state = get();

    if (realMode()) {
      const familyId = state.activeFamilyId;
      if (!familyId) {
        return { ok: false, message: '请先进入一个家庭' };
      }
      try {
        await remote.createReviewRemote(familyId, orderId, { dishId, content: trimmed });
        await get().loadDishDetail(dishId);
        get().showToast('复盘记下了，下次做这道菜会置顶', 'success');
        return { ok: true, message: '已记录' };
      } catch (error) {
        return { ok: false, message: errorMessage(error, '复盘没存上，稍后再试') };
      }
    }
    const user = state.user;
    const detail = state.dishDetails.find((candidate) => candidate.id === dishId);
    if (!detail) {
      return { ok: false, message: '这道菜不在菜库里' };
    }
    const review: CookingReviewItem = {
      id: makeId(),
      dishId,
      orderId,
      authorId: user?.id ?? detail.createdBy,
      authorName: user?.nickname ?? '大厨',
      content: trimmed,
      createdAt: nowIso(),
    };

    set((current) => {
      const nextDetails = current.dishDetails.map((candidate) =>
        candidate.id === dishId
          ? {
              ...candidate,
              recentReviews: [review, ...candidate.recentReviews],
              successCookCount: candidate.successCookCount + 1,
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
                successCookCount: dish.successCookCount + 1,
                updatedAt: review.createdAt,
              }
            : dish,
        );
      }
      return {
        dishDetails: nextDetails,
        dishesByFamily: nextDishesByFamily,
        reviewsByDish: {
          ...current.reviewsByDish,
          [dishId]: [review, ...(current.reviewsByDish[dishId] ?? [])],
        },
      };
    });
    get().showToast('复盘记下了，下次做这道菜会置顶', 'success');
    return { ok: true, message: '已记录' };
  },

  // ---------------------------------------------------------------- 买菜清单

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

    // 勾选是高频动作：真实模式也先乐观更新再补发请求，失败时提示重进页面校正，
    // 不要让大厨在菜市场里对着一个转圈的复选框等网络。
    if (realMode() && target) {
      const familyId = get().activeFamilyId;
      if (familyId) {
        void remote
          .toggleShoppingItemRemote(familyId, orderId, itemId, !target.isBought)
          .catch(() => get().showToast('这一项没同步上去，返回重进会重新拉一次', 'warn'));
      }
    }
  },

  markAllShoppingBought(orderId) {
    const stamp = nowIso();
    const before = get().shoppingListByOrder[orderId];
    const pending = before
      ? [...before.groups.flatMap((group) => group.items), ...before.pantryItems].filter(
          (item) => !item.isBought,
        )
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
            pantryItems: list.pantryItems.map(buy),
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
              .toggleShoppingItemRemote(familyId, orderId, item.id, true)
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
        return {
          families: workspace.families,
          membersByFamily: { ...state.membersByFamily, [familyId]: workspace.members },
          dishesByFamily: { ...state.dishesByFamily, [familyId]: workspace.dishes },
          ordersByFamily: {
            ...state.ordersByFamily,
            [familyId]: sortOrders(workspace.orders),
          },
          shoppingListByOrder,
          workspaceLoading: false,
        };
      });
    } catch (error) {
      set({ workspaceLoading: false });
      get().showToast(errorMessage(error, '数据没拉下来，下拉再试一次'), 'warn');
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
          get().showToast('开饭啦 🎉', 'success');
        }
        break;
      }
      case WS_EVENTS.SHOPPING_ITEM_BOUGHT: {
        const parsed = WsShoppingItemBoughtPayloadSchema.safeParse(payload);
        if (parsed.success && parsed.data.familyId === familyId) {
          void get().loadShoppingList(parsed.data.orderId);
        }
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
    quantity: line.quantity,
    remark: line.remark.trim().length > 0 ? line.remark.trim() : null,
    status: 'PENDING',
    rejectReason: null,
    adjustment: null,
    decidedBy: null,
    decidedAt: null,
    createdAt: stamp,
    updatedAt: stamp,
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

/** 大厨可在「大厨 / 食客」间来回切；纯食客只有食客视角 */
export function selectCanSwitchRole(state: AppState): boolean {
  return selectMyRole(state) === CHEF_ROLE;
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
  return selectActiveOrders(state).filter((order) =>
    order.items.some((item) => item.requesterId === userId),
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

/** 登录/me 回来的是 AuthFamilySummary（家庭摘要），store 统一存 Family */
function familyFromSummary(summary: AuthFamilySummary, userId: string): Family {
  return {
    id: summary.familyId,
    name: summary.name,
    createdBy: userId,
    role: summary.role,
    memberCount: summary.memberCount ?? 1,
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
  detail: DishDetail,
): Pick<AppState, 'dishDetails' | 'dishesByFamily'> {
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