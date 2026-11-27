import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  dishMatchesMealType,
  normalizeDishMealTypes,
  type ReviewRating,
} from '@eatzy/shared';
import {
  UniqueConstraintError,
  UniqueSlotConflictError,
  type ChefHandoverRepository,
  type CookingReviewRecord,
  CookingReviewRepository,
  DeleteAuditRepository,
  DevicePushTokenRecord,
  DevicePushTokenRepository,
  DishIngredientRecord,
  DishIngredientRepository,
  DishRecord,
  DishRepository,
  ExternalIdentityRepository,
  FamilyMemberRecord,
  FamilyMemberRepository,
  FamilyRecord,
  FamilyRepository,
  HandoverRecord,
  InviteCodeRecord,
  InviteCodeRepository,
  MealAttendanceRecord,
  MealAttendanceRepository,
  MealOrderRecord,
  MealOrderRepository,
  MealPhotoRecord,
  MealPhotosRepository,
  MealSlotSettingRecord,
  MealSlotSettingsRepository,
  MemberWithUser,
  NewNotification,
  NotificationListInput,
  NotificationListResult,
  NotificationRecord,
  NotificationRepository,
  OrderItemRecord,
  OrderItemRepository,
  RefreshTokenRecord,
  RefreshTokenRepository,
  Repositories,
  ShoppingListRecord,
  ShoppingListRepository,
  UserRecord,
  UserRepository,
} from './ports';

interface InMemoryState {
  users: UserRecord[];
  credentials: Map<
    string,
    {
      userId: string;
      passwordHash: string;
      failedAttempts: number;
      lockedUntil: Date | null;
      updatedAt: Date;
    }
  >;
  externalIdentities: {
    id: string;
    userId: string;
    provider: string;
    providerUserId: string;
    rawProfile: unknown;
    createdAt: Date;
  }[];
  refreshTokens: RefreshTokenRecord[];
  families: FamilyRecord[];
  familyMembers: FamilyMemberRecord[];
  mealAttendances: MealAttendanceRecord[];
  mealSlotSettings: MealSlotSettingRecord[];
  mealPhotos: MealPhotoRecord[];
  chefHandovers: HandoverRecord[];
  inviteCodes: InviteCodeRecord[];
  deleteAudit: {
    id: string;
    userId: string;
    action: string;
    reasonCode: string | null;
    metadata: unknown;
    createdAt: Date;
  }[];
  pushTokens: DevicePushTokenRecord[];
  dishes: DishRecord[];
  dishIngredients: DishIngredientRecord[];
  cookingReviews: CookingReviewRecord[];
  mealOrders: MealOrderRecord[];
  orderItems: OrderItemRecord[];
  shoppingListItems: ShoppingListRecord[];
  notifications: NotificationRecord[];
}

/** 深拷贝并保留 Date / Map 实例（JSON 序列化会把 Date 变成字符串）。 */
const clone = <T>(value: T): T => {
  if (value === undefined || value === null) return value;
  if (value instanceof Date) return new Date(value.getTime()) as unknown as T;
  if (value instanceof Map) {
    const out = new Map<unknown, unknown>();
    for (const [k, v] of value as Map<unknown, unknown>) {
      out.set(k, clone(v));
    }
    return out as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => clone(item)) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = clone(v);
    }
    return out as T;
  }
  return value;
};

/** 通知游标：base64(`createdAtISO|id`)。 */
function encodeNotificationCursor(row: { createdAt: Date; id: string }): string {
  return Buffer.from(`${row.createdAt.toISOString()}|${row.id}`).toString('base64');
}

function decodeNotificationCursor(
  cursor: string,
): { createdAtMs: number; id: string } | null {
  try {
    const raw = Buffer.from(cursor, 'base64').toString('utf8');
    const sep = raw.indexOf('|');
    if (sep < 0) return null;
    const iso = raw.slice(0, sep);
    const id = raw.slice(sep + 1);
    const createdAtMs = new Date(iso).getTime();
    if (!id || Number.isNaN(createdAtMs)) return null;
    return { createdAtMs, id };
  } catch {
    return null;
  }
}

/**
 * 纯内存仓库实现，语义与 Drizzle 实现对齐（含条件吊销、名额占用等 CAS 语义）。
 * 仅用于单元测试；不参与生产运行时。
 */
export function createInMemoryRepositories(
  seed?: Partial<InMemoryState>,
  clock: () => Date = () => new Date(),
): Repositories & { _state: InMemoryState } {
  const now = clock;
  const state: InMemoryState = {
    users: [],
    credentials: new Map(),
    externalIdentities: [],
    refreshTokens: [],
    families: [],
    familyMembers: [],
    mealAttendances: [],
    mealSlotSettings: [],
    mealPhotos: [],
    chefHandovers: [],
    inviteCodes: [],
    deleteAudit: [],
    pushTokens: [],
    dishes: [],
    dishIngredients: [],
    cookingReviews: [],
    mealOrders: [],
    orderItems: [],
    shoppingListItems: [],
    notifications: [],
    ...seed,
  };

  /**
   * v2.0 餐次级串行锁：按 slotKey 的 Promise 链。锁持有至当前事务结束
   * （由 `transaction` 在 finally 里释放），从而让并发 O2 / O19 在同餐次串行执行。
   */
  const slotLocks = new Map<string, Promise<void>>();
  const txContext = new AsyncLocalStorage<{ releases: (() => void)[] }>();

  const users: UserRepository = {
    async findById(id) {
      const row = state.users.find((u) => u.id === id);
      return row ? clone(row) : null;
    },
    async findByEmail(email) {
      const normalized = email.trim().toLowerCase();
      const row = state.users.find(
        (u) => u.email.trim().toLowerCase() === normalized,
      );
      return row ? clone(row) : null;
    },
    async create(input) {
      const at = now();
      const row: UserRecord = {
        id: randomUUID(),
        email: input.email.trim().toLowerCase(),
        nickname: input.nickname,
        avatarUrl: input.avatarUrl ?? null,
        status: 'active',
        deleteRequestedAt: null,
        lastRegion: null,
        lastRegionUpdatedAt: null,
        dietaryAvoidTags: [],
        dietaryNote: null,
        createdAt: at,
        updatedAt: at,
      };
      state.users.push(row);
      return clone(row);
    },
    async updateProfile(id, patch) {
      const row = state.users.find((u) => u.id === id);
      if (!row) throw new Error('user not found');
      if (patch.nickname !== undefined) row.nickname = patch.nickname;
      if (patch.avatarUrl !== undefined) row.avatarUrl = patch.avatarUrl;
      row.updatedAt = now();
      return clone(row);
    },
    async setDeleteRequestedAt(id, at) {
      const row = state.users.find((u) => u.id === id);
      if (!row) return;
      row.deleteRequestedAt = at;
      row.updatedAt = now();
    },
    async anonymize(id, input) {
      const row = state.users.find((u) => u.id === id);
      if (!row) return;
      row.email = input.email.trim().toLowerCase();
      row.nickname = input.nickname;
      row.avatarUrl = null;
      row.status = 'deleted';
      row.deleteRequestedAt = null;
      // v2.3 合规：注销即清除城市轨迹。
      row.lastRegion = null;
      row.lastRegionUpdatedAt = null;
      // v2.4 合规：忌口属于健康相关偏好，注销即清空。
      row.dietaryAvoidTags = [];
      row.dietaryNote = null;
      row.updatedAt = now();
    },
    async updateLastRegion(id, input) {
      const row = state.users.find((u) => u.id === id);
      if (!row) return;
      row.lastRegion = input.lastRegion;
      row.lastRegionUpdatedAt = input.lastRegionUpdatedAt;
      row.updatedAt = now();
    },
    async updateDietaryProfile(id, input) {
      const row = state.users.find((u) => u.id === id);
      if (!row) throw new Error('user not found');
      row.dietaryAvoidTags = [...input.dietaryAvoidTags];
      row.dietaryNote = input.dietaryNote;
      row.updatedAt = now();
      return clone(row);
    },
    async listDueForPurge(cutoff) {
      return state.users
        .filter(
          (u) =>
            u.status === 'active' &&
            u.deleteRequestedAt !== null &&
            u.deleteRequestedAt.getTime() <= cutoff.getTime(),
        )
        .map(clone);
    },
  };

  const credentialsRepo = {
    async findByUserId(userId: string) {
      const row = state.credentials.get(userId);
      return row ? clone(row) : null;
    },
    async create(input: { userId: string; passwordHash: string }) {
      state.credentials.set(input.userId, {
        userId: input.userId,
        passwordHash: input.passwordHash,
        failedAttempts: 0,
        lockedUntil: null,
        updatedAt: now(),
      });
    },
    async updateSecurityState(
      userId: string,
      patch: { failedAttempts: number; lockedUntil: Date | null },
    ) {
      const row = state.credentials.get(userId);
      if (!row) return;
      row.failedAttempts = patch.failedAttempts;
      row.lockedUntil = patch.lockedUntil;
      row.updatedAt = now();
    },
    async updatePassword(userId: string, passwordHash: string) {
      const row = state.credentials.get(userId);
      if (!row) return;
      row.passwordHash = passwordHash;
      row.failedAttempts = 0;
      row.lockedUntil = null;
      row.updatedAt = now();
    },
    async deleteByUserId(userId: string) {
      state.credentials.delete(userId);
    },
  };

  const externalIdentities: ExternalIdentityRepository = {
    async findByProviderUserId(provider, providerUserId) {
      const row = state.externalIdentities.find(
        (e) =>
          e.provider === provider && e.providerUserId === providerUserId,
      );
      return row ? clone(row) : null;
    },
    async create(input) {
      const row = {
        id: randomUUID(),
        userId: input.userId,
        provider: input.provider,
        providerUserId: input.providerUserId,
        rawProfile: input.rawProfile ?? null,
        createdAt: now(),
      };
      state.externalIdentities.push(row);
      return clone(row);
    },
    async deleteAllForUser(userId) {
      state.externalIdentities = state.externalIdentities.filter(
        (e) => e.userId !== userId,
      );
    },
  };

  const refreshTokens: RefreshTokenRepository = {
    async create(input) {
      const row: RefreshTokenRecord = {
        id: input.id ?? randomUUID(),
        userId: input.userId,
        tokenHash: input.tokenHash,
        deviceName: input.deviceName,
        expiresAt: input.expiresAt,
        revokedAt: null,
        createdAt: now(),
      };
      state.refreshTokens.push(row);
      return clone(row);
    },
    async findByHash(tokenHash) {
      const row = state.refreshTokens.find((t) => t.tokenHash === tokenHash);
      return row ? clone(row) : null;
    },
    async revokeIfActive(id, at) {
      const row = state.refreshTokens.find((t) => t.id === id);
      if (!row || row.revokedAt) return false;
      row.revokedAt = at;
      return true;
    },
    async revokeAllForUser(userId, at) {
      let n = 0;
      for (const row of state.refreshTokens) {
        if (row.userId === userId && !row.revokedAt) {
          row.revokedAt = at;
          n += 1;
        }
      }
      return n;
    },
    async deleteAllForUser(userId) {
      state.refreshTokens = state.refreshTokens.filter(
        (t) => t.userId !== userId,
      );
    },
  };

  const devicePushTokens: DevicePushTokenRepository = {
    async deleteAllForUser(userId) {
      state.pushTokens = state.pushTokens.filter((t) => t.userId !== userId);
    },
    async upsert(input) {
      const existing = state.pushTokens.find(
        (t) => t.userId === input.userId && t.deviceId === input.deviceId,
      );
      if (existing) {
        existing.provider = input.provider;
        existing.token = input.token;
        existing.platform = input.platform;
        existing.updatedAt = now();
        return clone(existing);
      }
      const row: DevicePushTokenRecord = {
        id: randomUUID(),
        userId: input.userId,
        deviceId: input.deviceId,
        provider: input.provider,
        token: input.token,
        platform: input.platform,
        updatedAt: now(),
      };
      state.pushTokens.push(row);
      return clone(row);
    },
  };

  const families: FamilyRepository = {
    async findById(id) {
      const row = state.families.find((f) => f.id === id);
      return row ? clone(row) : null;
    },
    async lockForUpdate(familyId) {
      // 内存实现无需真实行锁：存在即视为加锁成功（事务串行由测试用例显式控制）。
      const row = state.families.find((f) => f.id === familyId);
      return row ? { id: row.id } : null;
    },
    async createWithOwner(input) {
      const at = now();
      const family: FamilyRecord = {
        id: randomUUID(),
        name: input.name,
        createdBy: input.ownerId,
        deletedAt: null,
        createdAt: at,
        updatedAt: at,
      };
      state.families.push(family);
      state.familyMembers.push({
        id: randomUUID(),
        familyId: family.id,
        userId: input.ownerId,
        role: 'CHEF',
        status: 'active',
        joinedAt: at,
        leftAt: null,
        awaySince: null,
      });
      return clone(family);
    },
    async listActiveForUser(userId) {
      return state.familyMembers
        .filter((m) => m.userId === userId && m.status === 'active')
        .map((m) => {
          const family = state.families.find((f) => f.id === m.familyId);
          if (!family || family.deletedAt) return null;
          const memberCount = state.familyMembers.filter(
            (x) => x.familyId === family.id && x.status === 'active',
          ).length;
          return {
            family: clone(family),
            role: m.role,
            status: m.status,
            joinedAt: m.joinedAt,
            memberCount,
          };
        })
        .filter((v): v is NonNullable<typeof v> => v !== null);
    },
    async setDormant(id, at) {
      const row = state.families.find((f) => f.id === id);
      if (!row) return;
      row.deletedAt = at;
      row.updatedAt = now();
    },
    async transferOwnership(id, newOwnerId) {
      const row = state.families.find((f) => f.id === id);
      if (!row) return;
      row.createdBy = newOwnerId;
      row.updatedAt = now();
    },
  };

  /**
   * 强制模拟 `uq_family_single_chef`：同一家庭至多一位活跃 CHEF。
   * 任何写入路径（addOrReactivate / setRole / promoteToChef）落库前都要过这里，
   * 这样「未先降级就直接升级第二位厨师」会在单测里真实抛 23505。
   */
  const assertSingleChef = (
    familyId: string,
    userId: string,
    role: 'CHEF' | 'DINER',
    status: 'active' | 'left',
  ): void => {
    if (role !== 'CHEF' || status !== 'active') return;
    const other = state.familyMembers.find(
      (m) =>
        m.familyId === familyId &&
        m.userId !== userId &&
        m.role === 'CHEF' &&
        m.status === 'active',
    );
    if (other) throw new UniqueConstraintError('uq_family_single_chef');
  };

  const findActiveChefRecord = (
    familyId: string,
  ): FamilyMemberRecord | undefined =>
    state.familyMembers.find(
      (m) =>
        m.familyId === familyId &&
        m.role === 'CHEF' &&
        m.status === 'active',
    );

  const toMemberWithUser = (m: FamilyMemberRecord): MemberWithUser => {
    const user = state.users.find((u) => u.id === m.userId);
    return {
      membership: clone(m),
      user: {
        id: m.userId,
        nickname: user?.nickname ?? '未知用户',
        avatarUrl: user?.avatarUrl ?? null,
        status: user?.status ?? 'active',
        lastRegion: user?.lastRegion ?? null,
        dietaryAvoidTags: [...(user?.dietaryAvoidTags ?? [])],
        dietaryNote: user?.dietaryNote ?? null,
      },
    };
  };

  const familyMembers: FamilyMemberRepository = {
    async findMembership(familyId, userId) {
      const row = state.familyMembers.find(
        (m) => m.familyId === familyId && m.userId === userId,
      );
      return row ? clone(row) : null;
    },
    async listActive(familyId) {
      return state.familyMembers
        .filter((m) => m.familyId === familyId && m.status === 'active')
        .map(toMemberWithUser)
        .sort((a, b) => a.membership.joinedAt.getTime() - b.membership.joinedAt.getTime());
    },
    async countActive(familyId) {
      return state.familyMembers.filter(
        (m) => m.familyId === familyId && m.status === 'active',
      ).length;
    },
    async addOrReactivate(input) {
      assertSingleChef(input.familyId, input.userId, input.role, 'active');
      const existing = state.familyMembers.find(
        (m) => m.familyId === input.familyId && m.userId === input.userId,
      );
      if (existing) {
        existing.role = input.role;
        existing.status = 'active';
        existing.leftAt = null;
        existing.joinedAt = now();
        // 重新加入 = 新的异地区间起点，交由 RegionService 重算。
        existing.awaySince = null;
        return clone(existing);
      }
      const row: FamilyMemberRecord = {
        id: randomUUID(),
        familyId: input.familyId,
        userId: input.userId,
        role: input.role,
        status: 'active',
        joinedAt: now(),
        leftAt: null,
        awaySince: null,
      };
      state.familyMembers.push(row);
      return clone(row);
    },
    async setRole(familyId, userId, role) {
      const row = state.familyMembers.find(
        (m) => m.familyId === familyId && m.userId === userId,
      );
      if (!row) return;
      assertSingleChef(familyId, userId, role, row.status);
      row.role = role;
    },
    async setLeft(familyId, userId, at) {
      const row = state.familyMembers.find(
        (m) => m.familyId === familyId && m.userId === userId,
      );
      if (!row) return;
      row.status = 'left';
      row.leftAt = at;
    },
    async demoteChef(familyId, userId) {
      const row = state.familyMembers.find(
        (m) => m.familyId === familyId && m.userId === userId,
      );
      if (!row || row.role !== 'CHEF' || row.status !== 'active') return false;
      row.role = 'DINER';
      return true;
    },
    async promoteToChef(familyId, userId) {
      const row = state.familyMembers.find(
        (m) => m.familyId === familyId && m.userId === userId,
      );
      if (!row || row.role !== 'DINER' || row.status !== 'active') return false;
      assertSingleChef(familyId, userId, 'CHEF', 'active');
      row.role = 'CHEF';
      return true;
    },
    async findActiveChef(familyId) {
      const row = findActiveChefRecord(familyId);
      return row ? toMemberWithUser(row) : null;
    },
    async setAwaySince(familyId, userId, awaySince) {
      const row = state.familyMembers.find(
        (m) => m.familyId === familyId && m.userId === userId,
      );
      if (!row) return;
      row.awaySince = awaySince ? new Date(awaySince.getTime()) : null;
    },
    async lockActiveChefForShare(familyId) {
      // 内存实现：无真实行锁，语义等价于「读当前活跃厨师」。
      const row = findActiveChefRecord(familyId);
      return row ? toMemberWithUser(row) : null;
    },
  };

  const mealAttendances: MealAttendanceRepository = {
    async listByDate(familyId, mealDate) {
      return state.mealAttendances
        .filter(
          (a) => a.familyId === familyId && a.mealDate === mealDate,
        )
        .map(clone);
    },
    async listBySlot(familyId, mealDate, mealType) {
      return state.mealAttendances
        .filter(
          (a) =>
            a.familyId === familyId &&
            a.mealDate === mealDate &&
            a.mealType === mealType,
        )
        .map(clone);
    },
    async findBySlotAndUser(familyId, mealDate, mealType, userId) {
      const row = state.mealAttendances.find(
        (a) =>
          a.familyId === familyId &&
          a.mealDate === mealDate &&
          a.mealType === mealType &&
          a.userId === userId,
      );
      return row ? clone(row) : null;
    },
    async upsert(input) {
      const existing = state.mealAttendances.find(
        (a) =>
          a.familyId === input.familyId &&
          a.mealDate === input.mealDate &&
          a.mealType === input.mealType &&
          a.userId === input.userId,
      );
      if (existing) {
        existing.status = input.status;
        // expectedServeTime === undefined → 保留原值；null → 清空；值 → 写入。
        if (input.expectedServeTime !== undefined) {
          existing.expectedServeTime = input.expectedServeTime;
        }
        existing.updatedAt = input.now;
        return clone(existing);
      }
      const row: MealAttendanceRecord = {
        id: randomUUID(),
        familyId: input.familyId,
        mealDate: input.mealDate,
        mealType: input.mealType,
        userId: input.userId,
        status: input.status,
        expectedServeTime: input.expectedServeTime ?? null,
        updatedAt: input.now,
      };
      state.mealAttendances.push(row);
      return clone(row);
    },
    async updateExpectedServeTime(input) {
      const row = state.mealAttendances.find(
        (a) =>
          a.familyId === input.familyId &&
          a.mealDate === input.mealDate &&
          a.mealType === input.mealType &&
          a.userId === input.userId,
      );
      if (!row) return null;
      row.expectedServeTime = input.expectedServeTime;
      row.updatedAt = input.now;
      return clone(row);
    },
  };

  const mealSlotSettings: MealSlotSettingsRepository = {
    async findBySlot(familyId, mealDate, mealType) {
      const row = state.mealSlotSettings.find(
        (s) =>
          s.familyId === familyId &&
          s.mealDate === mealDate &&
          s.mealType === mealType,
      );
      return row ? clone(row) : null;
    },
    async listByDate(familyId, mealDate) {
      return state.mealSlotSettings
        .filter((s) => s.familyId === familyId && s.mealDate === mealDate)
        .map(clone);
    },
    async listByRange(familyId, fromDate, toDate) {
      return state.mealSlotSettings
        .filter(
          (s) =>
            s.familyId === familyId &&
            s.mealDate >= fromDate &&
            s.mealDate <= toDate,
        )
        .sort(
          (a, b) =>
            a.mealDate.localeCompare(b.mealDate) ||
            a.mealType.localeCompare(b.mealType),
        )
        .map(clone);
    },
    async upsert(input) {
      // 撤销外出必须清空全部外出字段（与 DB CHECK 语义一致）。
      const venueName = input.dineOut ? input.venueName : null;
      const dineOutNote = input.dineOut ? input.dineOutNote : null;
      const dineOutSetBy = input.dineOut ? input.dineOutSetBy : null;
      const dineOutSetAt = input.dineOut ? input.dineOutSetAt : null;

      const existing = state.mealSlotSettings.find(
        (s) =>
          s.familyId === input.familyId &&
          s.mealDate === input.mealDate &&
          s.mealType === input.mealType,
      );
      if (existing) {
        existing.dineOut = input.dineOut;
        existing.venueName = venueName;
        existing.dineOutNote = dineOutNote;
        existing.guestCount = input.guestCount;
        existing.dineOutSetBy = dineOutSetBy;
        existing.dineOutSetAt = dineOutSetAt;
        existing.updatedAt = input.now;
        return clone(existing);
      }
      const row: MealSlotSettingRecord = {
        id: randomUUID(),
        familyId: input.familyId,
        mealDate: input.mealDate,
        mealType: input.mealType,
        dineOut: input.dineOut,
        venueName,
        dineOutNote,
        guestCount: input.guestCount,
        dineOutSetBy,
        dineOutSetAt,
        createdAt: input.now,
        updatedAt: input.now,
      };
      state.mealSlotSettings.push(row);
      return clone(row);
    },
  };

  const mealPhotos: MealPhotosRepository = {
    async create(input) {
      // 模拟 `uq_meal_photo_slot_image`：同槽位同图重复上传由服务层先幂等返回；
      // 若绕过服务层直接 create 撞键，则抛唯一冲突，保持与 PG 一致。
      const conflict = state.mealPhotos.find(
        (p) =>
          p.familyId === input.familyId &&
          p.mealDate === input.mealDate &&
          p.mealType === input.mealType &&
          p.storageKey === input.storageKey,
      );
      if (conflict) {
        throw new UniqueConstraintError('uq_meal_photo_slot_image');
      }
      const row: MealPhotoRecord = {
        id: randomUUID(),
        familyId: input.familyId,
        mealDate: input.mealDate,
        mealType: input.mealType,
        dishId: input.dishId,
        uploaderId: input.uploaderId,
        storageKey: input.storageKey,
        caption: input.caption,
        createdAt: now(),
      };
      state.mealPhotos.push(row);
      return clone(row);
    },
    async findById(familyId, photoId) {
      const row = state.mealPhotos.find(
        (p) => p.familyId === familyId && p.id === photoId,
      );
      return row ? clone(row) : null;
    },
    async findBySlotAndStorageKey(familyId, mealDate, mealType, storageKey) {
      const row = state.mealPhotos.find(
        (p) =>
          p.familyId === familyId &&
          p.mealDate === mealDate &&
          p.mealType === mealType &&
          p.storageKey === storageKey,
      );
      return row ? clone(row) : null;
    },
    async countBySlot(familyId, mealDate, mealType) {
      return state.mealPhotos.filter(
        (p) =>
          p.familyId === familyId &&
          p.mealDate === mealDate &&
          p.mealType === mealType,
      ).length;
    },
    async listBySlot(familyId, mealDate, mealType) {
      return state.mealPhotos
        .filter(
          (p) =>
            p.familyId === familyId &&
            p.mealDate === mealDate &&
            (mealType === undefined || p.mealType === mealType),
        )
        .sort(
          (a, b) =>
            b.createdAt.getTime() - a.createdAt.getTime() ||
            b.id.localeCompare(a.id),
        )
        .map(clone);
    },
    async listByRange(familyId, fromDate, toDate, mealType) {
      return state.mealPhotos
        .filter(
          (p) =>
            p.familyId === familyId &&
            p.mealDate >= fromDate &&
            p.mealDate <= toDate &&
            (mealType === undefined || p.mealType === mealType),
        )
        .sort(
          (a, b) =>
            b.mealDate.localeCompare(a.mealDate) ||
            b.createdAt.getTime() - a.createdAt.getTime() ||
            b.id.localeCompare(a.id),
        )
        .map(clone);
    },
    async deleteById(familyId, photoId) {
      const index = state.mealPhotos.findIndex(
        (p) => p.familyId === familyId && p.id === photoId,
      );
      if (index < 0) return null;
      const [removed] = state.mealPhotos.splice(index, 1);
      return removed ? clone(removed) : null;
    },
    async countByStorageKey(storageKey) {
      return state.mealPhotos.filter((p) => p.storageKey === storageKey).length;
    },
    async deleteAllByUploader(uploaderId) {
      const removed = state.mealPhotos.filter(
        (p) => p.uploaderId === uploaderId,
      );
      state.mealPhotos = state.mealPhotos.filter(
        (p) => p.uploaderId !== uploaderId,
      );
      return removed.map(clone);
    },
  };

  const chefHandovers: ChefHandoverRepository = {
    async findByIdForUpdate(familyId, id) {
      const row = state.chefHandovers.find(
        (h) => h.familyId === familyId && h.id === id,
      );
      return row ? clone(row) : null;
    },
    async findPending(familyId) {
      const row = state.chefHandovers.find(
        (h) => h.familyId === familyId && h.status === 'PENDING',
      );
      return row ? clone(row) : null;
    },
    async expireStalePending(familyId, at) {
      let n = 0;
      for (const row of state.chefHandovers) {
        if (
          row.familyId === familyId &&
          row.status === 'PENDING' &&
          row.expiresAt.getTime() <= at.getTime()
        ) {
          row.status = 'EXPIRED';
          row.respondedAt = at;
          row.respondedBy = row.initiatorId;
          row.updatedAt = at;
          n += 1;
        }
      }
      return n;
    },
    async list(familyId, opts) {
      return state.chefHandovers
        .filter(
          (h) =>
            h.familyId === familyId &&
            (opts.status === undefined || h.status === opts.status),
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, opts.limit)
        .map(clone);
    },
    async create(input) {
      const at = now();
      const row: HandoverRecord = {
        id: randomUUID(),
        familyId: input.familyId,
        initiatorId: input.initiatorId,
        targetId: input.targetId,
        direction: input.direction,
        status: 'PENDING',
        message: input.message,
        respondedBy: null,
        respondedAt: null,
        expiresAt: input.expiresAt,
        createdAt: at,
        updatedAt: at,
      };
      // 模拟 uq_handover_pending：每家庭至多 1 条 PENDING。
      const conflict = state.chefHandovers.find(
        (h) => h.familyId === row.familyId && h.status === 'PENDING',
      );
      if (conflict) throw new UniqueConstraintError('uq_handover_pending');
      state.chefHandovers.push(row);
      return clone(row);
    },
    async transition(id, from, to, actorId, at) {
      const row = state.chefHandovers.find((h) => h.id === id);
      if (!row || row.status !== from) return null;
      row.status = to;
      row.respondedBy = actorId;
      row.respondedAt = at;
      row.updatedAt = at;
      return clone(row);
    },
    async cancelPendingForUser(familyId, userId, at) {
      let n = 0;
      for (const row of state.chefHandovers) {
        if (
          row.familyId === familyId &&
          row.status === 'PENDING' &&
          (row.initiatorId === userId || row.targetId === userId)
        ) {
          row.status = 'CANCELLED';
          row.respondedBy = userId;
          row.respondedAt = at;
          row.updatedAt = at;
          n += 1;
        }
      }
      return n;
    },
  };

  const inviteCodes: InviteCodeRepository = {
    async create(input) {
      const row: InviteCodeRecord = {
        id: randomUUID(),
        familyId: input.familyId,
        code: input.code,
        createdBy: input.createdBy,
        expiresAt: input.expiresAt,
        maxUses: input.maxUses,
        usedCount: 0,
        revokedAt: null,
        createdAt: now(),
      };
      state.inviteCodes.push(row);
      return clone(row);
    },
    async findByCode(code) {
      const row = state.inviteCodes.find((c) => c.code === code);
      return row ? clone(row) : null;
    },
    async revokeActiveForFamily(familyId, at) {
      let n = 0;
      for (const row of state.inviteCodes) {
        if (row.familyId === familyId && !row.revokedAt) {
          row.revokedAt = at;
          n += 1;
        }
      }
      return n;
    },
    async consumeUse(id) {
      const row = state.inviteCodes.find((c) => c.id === id);
      if (!row) return false;
      if (row.revokedAt) return false;
      if (row.usedCount >= row.maxUses) return false;
      if (row.expiresAt.getTime() <= now().getTime()) return false;
      row.usedCount += 1;
      return true;
    },
  };

  const deleteAudit: DeleteAuditRepository = {
    async append(input) {
      state.deleteAudit.push({
        id: randomUUID(),
        userId: input.userId,
        action: input.action,
        reasonCode: input.reasonCode ?? null,
        metadata: input.metadata ?? {},
        createdAt: now(),
      });
    },
  };

  const dishes: DishRepository = {
    async findByIdInFamily(familyId, dishId) {
      const row = state.dishes.find(
        (d) =>
          d.familyId === familyId && d.id === dishId && d.deletedAt === null,
      );
      return row ? clone(row) : null;
    },
    async findByIdsInFamily(familyId, dishIds) {
      if (dishIds.length === 0) return [];
      const wanted = new Set(dishIds);
      // 历史订单仍需展示封面：这里包含已软删除的菜品。
      return state.dishes
        .filter((d) => d.familyId === familyId && wanted.has(d.id))
        .map(clone);
    },
    async list(familyId, filters) {
      let rows = state.dishes.filter(
        (d) => d.familyId === familyId && d.deletedAt === null,
      );
      if (filters.createdBy !== undefined) {
        rows = rows.filter((d) => d.createdBy === filters.createdBy);
      }
      if (filters.category) {
        rows = rows.filter((d) => d.category === filters.category);
      }
      if (filters.status) rows = rows.filter((d) => d.status === filters.status);
      const mealType = filters.mealType;
      if (mealType) {
        rows = rows.filter((d) => dishMatchesMealType(d.mealTypes, mealType));
      }
      const q = filters.q?.trim().toLowerCase();
      if (q) {
        const matchingDishIds = new Set(
          state.dishIngredients
            .filter(
              (i) =>
                i.nameNormalized.includes(q) ||
                i.displayName.toLowerCase().includes(q),
            )
            .map((i) => i.dishId),
        );
        rows = rows.filter(
          (d) =>
            d.name.toLowerCase().includes(q) || matchingDishIds.has(d.id),
        );
      }
      const total = rows.length;
      const featuredToday = filters.featuredToday;
      rows = [...rows].sort((a, b) => {
        if (featuredToday !== undefined) {
          const aFeatured = a.featuredDate === featuredToday ? 0 : 1;
          const bFeatured = b.featuredDate === featuredToday ? 0 : 1;
          if (aFeatured !== bFeatured) return aFeatured - bFeatured;
        }
        return b.updatedAt.getTime() - a.updatedAt.getTime();
      });
      const start = (filters.page - 1) * filters.pageSize;
      return {
        rows: rows.slice(start, start + filters.pageSize).map(clone),
        total,
      };
    },
    async create(input) {
      const at = now();
      const row: DishRecord = {
        id: randomUUID(),
        familyId: input.familyId,
        name: input.name,
        coverUrl: input.coverUrl,
        category: input.category,
        status: input.status,
        prepTimeMinutes: input.prepTimeMinutes,
        myNotes: input.myNotes,
        mealTypes: normalizeDishMealTypes(input.mealTypes),
        externalLinks: input.externalLinks ?? [],
        sourceType: 'MANUAL',
        successCookCount: 0,
        featuredDate: null,
        featuredNote: null,
        createdBy: input.createdBy,
        deletedAt: null,
        createdAt: at,
        updatedAt: at,
      };
      state.dishes.push(row);
      return clone(row);
    },
    async update(familyId, dishId, patch) {
      const row = state.dishes.find(
        (d) =>
          d.familyId === familyId && d.id === dishId && d.deletedAt === null,
      );
      if (!row) return null;
      if (patch.name !== undefined) row.name = patch.name;
      if (patch.coverUrl !== undefined) row.coverUrl = patch.coverUrl;
      if (patch.category !== undefined) row.category = patch.category;
      if (patch.status !== undefined) row.status = patch.status;
      if (patch.prepTimeMinutes !== undefined) {
        row.prepTimeMinutes = patch.prepTimeMinutes;
      }
      if (patch.myNotes !== undefined) row.myNotes = patch.myNotes;
      if (patch.mealTypes !== undefined) {
        row.mealTypes = normalizeDishMealTypes(patch.mealTypes);
      }
      if (patch.externalLinks !== undefined) {
        row.externalLinks = patch.externalLinks;
      }
      row.updatedAt = now();
      return clone(row);
    },
    async softDelete(familyId, dishId, at) {
      const row = state.dishes.find(
        (d) =>
          d.familyId === familyId && d.id === dishId && d.deletedAt === null,
      );
      if (!row) return false;
      row.deletedAt = at;
      row.updatedAt = at;
      return true;
    },
    async incrementCookCount(familyId, dishId) {
      const row = state.dishes.find(
        (d) => d.familyId === familyId && d.id === dishId,
      );
      if (row) row.successCookCount += 1;
    },
    async appendNote(familyId, dishId, note) {
      const row = state.dishes.find(
        (d) => d.familyId === familyId && d.id === dishId,
      );
      if (!row) return;
      row.myNotes = row.myNotes ? `${note}\n${row.myNotes}` : note;
      row.updatedAt = now();
    },
    async setFeatured(familyId, dishId, input) {
      const row = state.dishes.find(
        (d) =>
          d.familyId === familyId && d.id === dishId && d.deletedAt === null,
      );
      if (!row) return null;
      row.featuredDate = input.featuredDate;
      row.featuredNote =
        input.featuredDate === null ? null : input.featuredNote;
      row.updatedAt = now();
      return clone(row);
    },
    async clearCoverByUrl(familyId, coverUrl) {
      let affected = 0;
      for (const dish of state.dishes) {
        if (dish.familyId !== familyId || dish.coverUrl !== coverUrl) continue;
        dish.coverUrl = null;
        dish.updatedAt = now();
        affected += 1;
      }
      return affected;
    },
    async listAuthorNames(familyId) {
      const map = new Map<string, string>();
      for (const dish of state.dishes) {
        if (dish.familyId !== familyId) continue;
        const user = state.users.find((u) => u.id === dish.createdBy);
        map.set(
          dish.createdBy,
          user && user.status === 'active' ? user.nickname : '已注销用户',
        );
      }
      return map;
    },
  };

  const dishIngredients: DishIngredientRepository = {
    async listForDish(dishId) {
      return state.dishIngredients
        .filter((i) => i.dishId === dishId)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map(clone);
    },
    async replaceForDish(dishId, rows) {
      state.dishIngredients = state.dishIngredients.filter(
        (i) => i.dishId !== dishId,
      );
      const created = rows.map((r) => {
        const rec: DishIngredientRecord = {
          ...r,
          id: randomUUID(),
          dishId,
          createdAt: now(),
        };
        state.dishIngredients.push(rec);
        return rec;
      });
      return created.map(clone);
    },
    async listForFamily(familyId) {
      const dishIds = new Set(
        state.dishes
          .filter((d) => d.familyId === familyId && d.deletedAt === null)
          .map((d) => d.id),
      );
      return state.dishIngredients
        .filter((i) => dishIds.has(i.dishId))
        .map(clone);
    },
  };

  const cookingReviews: CookingReviewRepository = {
    async listForDish(familyId, dishId, limit) {
      let rows = state.cookingReviews
        .filter((r) => r.familyId === familyId && r.dishId === dishId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      if (limit !== undefined) rows = rows.slice(0, limit);
      return rows.map((review) => {
        const user = state.users.find((u) => u.id === review.authorId);
        const member = state.familyMembers.find(
          (m) =>
            m.familyId === familyId &&
            m.userId === review.authorId &&
            m.status === 'active',
        );
        return {
          review: clone(review),
          authorName:
            user && user.status === 'active' ? user.nickname : '已注销用户',
          ...(member ? { authorRole: member.role } : {}),
        };
      });
    },
    async listForOrders(familyId, orderIds) {
      if (orderIds.length === 0) return [];
      const wanted = new Set(orderIds);
      return state.cookingReviews
        .filter((r) => r.familyId === familyId && r.orderId && wanted.has(r.orderId))
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((review) => {
          const user = state.users.find((u) => u.id === review.authorId);
          const member = state.familyMembers.find(
            (m) =>
              m.familyId === familyId &&
              m.userId === review.authorId &&
              m.status === 'active',
          );
          return {
            review: clone(review),
            authorName:
              user && user.status === 'active' ? user.nickname : '已注销用户',
            ...(member ? { authorRole: member.role } : {}),
          };
        });
    },
    async hasRating(input) {
      return state.cookingReviews.some(
        (r) =>
          r.orderId === input.orderId &&
          r.dishId === input.dishId &&
          r.authorId === input.authorId &&
          r.rating !== null,
      );
    },
    async create(input) {
      const rating = input.rating ?? null;
      // 模拟部分唯一索引 uq_order_dish_author_rating。
      if (
        rating !== null &&
        state.cookingReviews.some(
          (r) =>
            r.orderId === input.orderId &&
            r.dishId === input.dishId &&
            r.authorId === input.authorId &&
            r.rating !== null,
        )
      ) {
        throw new UniqueConstraintError('uq_order_dish_author_rating');
      }
      const row: CookingReviewRecord = {
        id: randomUUID(),
        familyId: input.familyId,
        dishId: input.dishId,
        orderId: input.orderId,
        authorId: input.authorId,
        reaction: input.reaction ?? 'NOTE',
        quickTags: [...(input.quickTags ?? [])],
        content: input.content,
        rating,
        isAutoDefault: input.isAutoDefault ?? false,
        createdAt: now(),
      };
      state.cookingReviews.push(row);
      return clone(row);
    },
    async countLikesByDishIds(familyId, dishIds) {
      const result = new Map<string, number>();
      if (dishIds.length === 0) return result;

      const wanted = new Set(dishIds);
      for (const review of state.cookingReviews) {
        if (review.familyId !== familyId || !wanted.has(review.dishId)) {
          continue;
        }
        // v1.5：三档评价以 EXCELLENT 计赞（rating 优先于 reaction）。
        const liked =
          review.rating !== null
            ? review.rating === 'EXCELLENT'
            : review.reaction === 'LIKE';
        if (!liked) continue;
        result.set(review.dishId, (result.get(review.dishId) ?? 0) + 1);
      }
      return result;
    },
    async countRatingsByDishIds(familyId, dishIds) {
      const result = new Map<string, Map<ReviewRating, number>>();
      if (dishIds.length === 0) return result;
      const wanted = new Set(dishIds);
      for (const review of state.cookingReviews) {
        if (
          review.familyId !== familyId ||
          review.rating === null ||
          !wanted.has(review.dishId)
        ) {
          continue;
        }
        const bucket = result.get(review.dishId) ?? new Map();
        bucket.set(review.rating, (bucket.get(review.rating) ?? 0) + 1);
        result.set(review.dishId, bucket);
      }
      return result;
    },
  };

  const mealOrders: MealOrderRepository = {
    async slotLock(familyId, mealDate, mealType) {
      const key = `${familyId}:${mealDate}:${mealType}`;
      let releaseHeld!: () => void;
      const held = new Promise<void>((resolve) => {
        releaseHeld = resolve;
      });
      const prev = slotLocks.get(key) ?? Promise.resolve();
      const chained = prev.then(() => held);
      slotLocks.set(key, chained);
      await prev;
      const release = () => {
        releaseHeld();
        if (slotLocks.get(key) === chained) slotLocks.delete(key);
      };
      const ctx = txContext.getStore();
      if (ctx) {
        ctx.releases.push(release);
      } else {
        // 不在事务内（正常不会被调用）：立即释放，避免死锁。
        release();
      }
    },
    async findActiveBySlot(familyId, mealDate, mealType) {
      const row = state.mealOrders.find(
        (o) =>
          o.familyId === familyId &&
          o.mealDate === mealDate &&
          o.mealType === mealType &&
          o.status !== 'CANCELLED',
      );
      return row ? clone(row) : null;
    },
    async findAnyBySlot(familyId, mealDate, mealType) {
      return state.mealOrders
        .filter(
          (o) =>
            o.familyId === familyId &&
            o.mealDate === mealDate &&
            o.mealType === mealType,
        )
        .map(clone);
    },
    async findByIdInFamily(familyId, orderId) {
      const row = state.mealOrders.find(
        (o) => o.familyId === familyId && o.id === orderId,
      );
      return row ? clone(row) : null;
    },
    async list(familyId, filters) {
      const inWindow = (o: MealOrderRecord): boolean => {
        // 日期窗口：精确 date 优先，否则 fromDate/toDate 闭区间。
        if (filters.date !== undefined && o.mealDate !== filters.date) {
          return false;
        }
        if (filters.date === undefined) {
          if (filters.fromDate !== undefined && o.mealDate < filters.fromDate) {
            return false;
          }
          if (filters.toDate !== undefined && o.mealDate > filters.toDate) {
            return false;
          }
        }
        if (filters.mealType !== undefined && o.mealType !== filters.mealType) {
          return false;
        }
        if (filters.status !== undefined && o.status !== filters.status) {
          return false;
        }
        return true;
      };
      const matched = state.mealOrders.filter(
        (o) => o.familyId === familyId && inWindow(o),
      );
      const picked = new Map<string, MealOrderRecord>(
        matched.map((o) => [o.id, o]),
      );
      // includeActive：日期窗口之外再并入本家庭未完结单（按 orderId 去重）。
      if (filters.includeActive) {
        for (const o of state.mealOrders) {
          if (
            o.familyId === familyId &&
            (o.status === 'OPEN' ||
              o.status === 'LOCKED' ||
              o.status === 'APPROVED')
          ) {
            picked.set(o.id, o);
          }
        }
      }
      return [...picked.values()]
        .sort((a, b) =>
          a.mealDate === b.mealDate
            ? b.updatedAt.getTime() - a.updatedAt.getTime() ||
              b.createdAt.getTime() - a.createdAt.getTime()
            : b.mealDate.localeCompare(a.mealDate),
        )
        .map(clone);
    },
    async create(input) {
      const at = now();
      const row: MealOrderRecord = {
        id: randomUUID(),
        familyId: input.familyId,
        mealDate: input.mealDate,
        mealType: input.mealType,
        status: 'OPEN',
        note: input.note,
        dinersCount: input.dinersCount ?? null,
        expectedServeTime: input.expectedServeTime ?? null,
        tasteTags: clone(input.tasteTags ?? []),
        wishRequests: clone(input.wishRequests ?? []),
        chefUserId: input.chefUserId ?? null,
        lockedBy: null,
        lockedAt: null,
        approvedAt: null,
        completedAt: null,
        cancelledBy: null,
        cancelledAt: null,
        cancelReason: null,
        version: 0,
        createdAt: at,
        updatedAt: at,
      };
      // 模拟部分唯一索引：同一 (family,date,type) 非 CANCELLED 唯一。
      const conflict = state.mealOrders.find(
        (o) =>
          o.familyId === row.familyId &&
          o.mealDate === row.mealDate &&
          o.mealType === row.mealType &&
          o.status !== 'CANCELLED',
      );
      if (conflict) {
        throw new UniqueSlotConflictError('23505');
      }
      state.mealOrders.push(row);
      return clone(row);
    },
    async updateNote(familyId, orderId, note) {
      const row = state.mealOrders.find(
        (o) => o.familyId === familyId && o.id === orderId,
      );
      if (!row) return;
      row.note = note;
      row.updatedAt = now();
    },
    async updateMetadataAndWishes(familyId, orderId, patch) {
      const row = state.mealOrders.find(
        (o) => o.familyId === familyId && o.id === orderId,
      );
      if (!row) return null;
      if (patch.note !== undefined) row.note = patch.note;
      if (patch.dinersCount !== undefined) {
        row.dinersCount = patch.dinersCount;
      }
      if (patch.expectedServeTime !== undefined) {
        row.expectedServeTime = patch.expectedServeTime;
      }
      if (patch.tasteTags !== undefined) {
        row.tasteTags = clone(patch.tasteTags);
      }
      if (patch.wishRequests !== undefined) {
        row.wishRequests = clone(patch.wishRequests);
      }
      row.updatedAt = now();
      return clone(row);
    },
    async countUnfinished(familyId) {
      return state.mealOrders.filter(
        (o) =>
          o.familyId === familyId &&
          (o.status === 'OPEN' ||
            o.status === 'LOCKED' ||
            o.status === 'APPROVED'),
      ).length;
    },
    async transition(familyId, orderId, input) {
      const row = state.mealOrders.find(
        (o) => o.familyId === familyId && o.id === orderId,
      );
      if (!row) return null;
      if (row.status !== input.from || row.version !== input.version) {
        return null;
      }
      row.status = input.to;
      row.version += 1;
      if (input.lockedBy !== undefined) row.lockedBy = input.lockedBy;
      if (input.lockedAt !== undefined) row.lockedAt = input.lockedAt;
      if (input.approvedAt !== undefined) row.approvedAt = input.approvedAt;
      if (input.completedAt !== undefined) row.completedAt = input.completedAt;
      if (input.cancelledBy !== undefined) row.cancelledBy = input.cancelledBy;
      if (input.cancelledAt !== undefined) row.cancelledAt = input.cancelledAt;
      if (input.cancelReason !== undefined) {
        row.cancelReason = input.cancelReason;
      }
      row.updatedAt = now();
      return clone(row);
    },
  };

  const orderItems: OrderItemRepository = {
    async listForOrder(orderId) {
      return state.orderItems
        .filter((i) => i.orderId === orderId)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((i) => {
          const user = state.users.find((u) => u.id === i.requesterId);
          return {
            ...clone(i),
            requesterName:
              user && user.status === 'active' ? user.nickname : '已注销用户',
          };
        });
    },
    async listForOrders(orderIds) {
      if (orderIds.length === 0) return [];
      const wanted = new Set(orderIds);
      return state.orderItems
        .filter((i) => wanted.has(i.orderId))
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((i) => {
          const user = state.users.find((u) => u.id === i.requesterId);
          return {
            ...clone(i),
            requesterName:
              user && user.status === 'active' ? user.nickname : '已注销用户',
          };
        });
    },
    async findByIdInFamily(familyId, itemId) {
      const row = state.orderItems.find(
        (i) => i.familyId === familyId && i.id === itemId,
      );
      return row ? clone(row) : null;
    },
    async createMany(rows) {
      // 模拟部分唯一索引 uq_order_active_dish：同单同菜非 REJECTED 至多 1 条。
      // 同批次内重复也要挡下（PG 在单条 INSERT ... VALUES 内同样会冲突）。
      const seen = new Set<string>();
      for (const r of rows) {
        const key = `${r.orderId}:${r.dishId}`;
        const conflict =
          seen.has(key) ||
          state.orderItems.some(
            (i) =>
              i.orderId === r.orderId &&
              i.dishId === r.dishId &&
              i.status !== 'REJECTED',
          );
        if (conflict) throw new UniqueConstraintError('uq_order_active_dish');
        seen.add(key);
      }
      const at = now();
      const created = rows.map((r) => {
        const rec: OrderItemRecord = {
          id: randomUUID(),
          orderId: r.orderId,
          familyId: r.familyId,
          requesterId: r.requesterId,
          dishId: r.dishId,
          dishName: r.dishName,
          quantity: r.quantity,
          remark: r.remark,
          status: 'PENDING',
          rejectReason: null,
          adjustment: null,
          decidedBy: null,
          decidedAt: null,
          createdAt: at,
          updatedAt: at,
        };
        state.orderItems.push(rec);
        return rec;
      });
      return created.map(clone);
    },
    async updatePending(input) {
      const row = state.orderItems.find(
        (i) =>
          i.familyId === input.familyId &&
          i.orderId === input.orderId &&
          i.id === input.itemId &&
          i.requesterId === input.requesterId &&
          i.status === 'PENDING',
      );
      if (!row) return null;
      if (input.quantity !== undefined) row.quantity = input.quantity;
      if (input.remark !== undefined) row.remark = input.remark;
      row.updatedAt = now();
      return clone(row);
    },
    async decide(input) {
      const row = state.orderItems.find(
        (i) =>
          i.familyId === input.familyId &&
          i.orderId === input.orderId &&
          i.id === input.itemId &&
          i.status === 'PENDING',
      );
      if (!row) return null;
      // 模拟 uq_order_active_dish：ADJUST 换菜后若与本单其他非 REJECTED 明细撞菜。
      if (input.dishId !== undefined) {
        const conflict = state.orderItems.some(
          (i) =>
            i.orderId === input.orderId &&
            i.id !== input.itemId &&
            i.dishId === input.dishId &&
            i.status !== 'REJECTED',
        );
        if (conflict) throw new UniqueConstraintError('uq_order_active_dish');
      }
      row.status = input.status;
      row.decidedBy = input.decidedBy;
      row.decidedAt = input.decidedAt;
      row.rejectReason = input.rejectReason;
      row.adjustment = input.adjustment;
      if (input.quantity !== undefined) row.quantity = input.quantity;
      if (input.remark !== undefined) row.remark = input.remark;
      if (input.dishId !== undefined) row.dishId = input.dishId;
      if (input.dishName !== undefined) row.dishName = input.dishName;
      row.updatedAt = now();
      return clone(row);
    },
    async deletePending(input) {
      const idx = state.orderItems.findIndex(
        (i) =>
          i.familyId === input.familyId &&
          i.orderId === input.orderId &&
          i.id === input.itemId &&
          i.requesterId === input.requesterId &&
          i.status === 'PENDING',
      );
      if (idx < 0) return false;
      state.orderItems.splice(idx, 1);
      return true;
    },
    async deleteActiveByRequester(orderId, requesterId) {
      const removed: { id: string; dishName: string }[] = [];
      state.orderItems = state.orderItems.filter((i) => {
        if (
          i.orderId === orderId &&
          i.requesterId === requesterId &&
          i.status !== 'REJECTED'
        ) {
          removed.push({ id: i.id, dishName: i.dishName });
          return false;
        }
        return true;
      });
      return removed;
    },
    async countPending(orderId) {
      return state.orderItems.filter(
        (i) => i.orderId === orderId && i.status === 'PENDING',
      ).length;
    },
    async countActive(orderId) {
      return state.orderItems.filter(
        (i) =>
          i.orderId === orderId &&
          (i.status === 'CONFIRMED' || i.status === 'ADJUSTED'),
      ).length;
    },
    async confirmAllPending(input) {
      let n = 0;
      for (const row of state.orderItems) {
        if (
          row.familyId === input.familyId &&
          row.orderId === input.orderId &&
          row.status === 'PENDING'
        ) {
          row.status = 'CONFIRMED';
          row.decidedBy = input.decidedBy;
          row.decidedAt = input.decidedAt;
          row.updatedAt = now();
          n += 1;
        }
      }
      return n;
    },
  };

  const shoppingList: ShoppingListRepository = {
    async listForOrder(orderId) {
      return state.shoppingListItems
        .filter((i) => i.orderId === orderId)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map(clone);
    },
    async findByIdInFamily(familyId, itemId) {
      const row = state.shoppingListItems.find(
        (i) => i.familyId === familyId && i.id === itemId,
      );
      return row ? clone(row) : null;
    },
    async deleteAutoForOrder(orderId) {
      state.shoppingListItems = state.shoppingListItems.filter(
        (i) => i.orderId !== orderId || i.isManual,
      );
    },
    async createMany(rows) {
      const at = now();
      const created = rows.map((r) => {
        const rec: ShoppingListRecord = {
          id: randomUUID(),
          orderId: r.orderId,
          familyId: r.familyId,
          nameNormalized: r.nameNormalized,
          displayText: r.displayText,
          displayParts: r.displayParts,
          totalAmount: r.totalAmount,
          unit: r.unit,
          unitGroup: r.unitGroup,
          category: r.category,
          isPantryStaple: r.isPantryStaple,
          isManual: r.isManual,
          sources: r.sources,
          isBought: r.isBought ?? false,
          createdAt: at,
          updatedAt: at,
        };
        state.shoppingListItems.push(rec);
        return rec;
      });
      return created.map(clone);
    },
    async setBought(familyId, orderId, itemId, isBought) {
      return shoppingList.updateItem(familyId, orderId, itemId, { isBought });
    },
    async updateItem(familyId, orderId, itemId, patch) {
      const row = state.shoppingListItems.find(
        (i) =>
          i.familyId === familyId && i.orderId === orderId && i.id === itemId,
      );
      if (!row) return null;
      if (patch.isBought !== undefined) row.isBought = patch.isBought;
      if (patch.isPantryStaple !== undefined) {
        row.isPantryStaple = patch.isPantryStaple;
      }
      row.updatedAt = now();
      return clone(row);
    },
    async create(input) {
      const at = now();
      const rec: ShoppingListRecord = {
        ...input,
        id: randomUUID(),
        createdAt: at,
        updatedAt: at,
      };
      state.shoppingListItems.push(rec);
      return clone(rec);
    },
  };

  const notificationsRepo: NotificationRepository = {
    async createMany(rows) {
      const at = now();
      // 先校验 dedupe 唯一（模拟 uq_notifications_dedupe）。
      const seen = new Set<string>();
      for (const r of rows) {
        if (!r.dedupeKey) continue;
        const key = `${r.recipientUserId}:${r.dedupeKey}`;
        const dup =
          seen.has(key) ||
          state.notifications.some(
            (n) =>
              n.recipientUserId === r.recipientUserId &&
              n.dedupeKey === r.dedupeKey,
          );
        if (dup) throw new UniqueConstraintError('uq_notifications_dedupe');
        seen.add(key);
      }
      const created = rows.map((r) => {
        const rec: NotificationRecord = {
          id: randomUUID(),
          familyId: r.familyId,
          recipientUserId: r.recipientUserId,
          type: r.type,
          title: r.title,
          body: r.body,
          orderId: r.orderId ?? null,
          mealDate: r.mealDate ?? null,
          mealType: r.mealType ?? null,
          payload: clone(r.payload ?? {}),
          dedupeKey: r.dedupeKey ?? null,
          readAt: null,
          createdAt: r.createdAt ?? at,
        };
        state.notifications.push(rec);
        return rec;
      });
      return created.map(clone);
    },
    async listByRecipient(input: NotificationListInput): Promise<NotificationListResult> {
      const familyNameById = new Map(
        state.families.map((f) => [f.id, f.name] as const),
      );
      let rows = state.notifications.filter(
        (n) =>
          n.recipientUserId === input.recipientUserId &&
          (input.familyId === undefined || n.familyId === input.familyId) &&
          (!input.unreadOnly || n.readAt === null),
      );
      rows = [...rows].sort(
        (a, b) =>
          b.createdAt.getTime() - a.createdAt.getTime() ||
          b.id.localeCompare(a.id),
      );
      if (input.cursor) {
        const key = decodeNotificationCursor(input.cursor);
        if (key) {
          rows = rows.filter((n) => {
            const t = n.createdAt.getTime();
            return (
              t < key.createdAtMs ||
              (t === key.createdAtMs && n.id < key.id)
            );
          });
        }
      }
      const page = rows.slice(0, input.limit);
      const hasMore = rows.length > input.limit;
      const last = page[page.length - 1];
      const nextCursor =
        hasMore && last ? encodeNotificationCursor(last) : null;
      return {
        items: page.map((n) => ({
          ...clone(n),
          familyName: familyNameById.get(n.familyId) ?? null,
        })),
        nextCursor,
      };
    },
    async countUnread(recipientUserId) {
      return state.notifications.filter(
        (n) => n.recipientUserId === recipientUserId && n.readAt === null,
      ).length;
    },
    async markRead(id, recipientUserId, at) {
      const row = state.notifications.find(
        (n) => n.id === id && n.recipientUserId === recipientUserId,
      );
      if (!row) return null;
      if (row.readAt === null) row.readAt = at;
      const familyName =
        state.families.find((f) => f.id === row.familyId)?.name ?? null;
      return { ...clone(row), familyName };
    },
    async markAllRead(recipientUserId, at) {
      let n = 0;
      for (const row of state.notifications) {
        if (row.recipientUserId === recipientUserId && row.readAt === null) {
          row.readAt = at;
          n += 1;
        }
      }
      return n;
    },
  };

  const repos: Repositories = {
    users,
    credentials: credentialsRepo,
    externalIdentities,
    refreshTokens,
    devicePushTokens,
    families,
    familyMembers,
    mealAttendances,
    mealSlotSettings,
    mealPhotos,
    chefHandovers,
    inviteCodes,
    deleteAudit,
    dishes,
    dishIngredients,
    cookingReviews,
    mealOrders,
    orderItems,
    shoppingList,
    notifications: notificationsRepo,
    async transaction<T>(fn: (tx: Repositories) => Promise<T>): Promise<T> {
      // 模拟 PG 事务语义：回调抛错时回滚到事务开始前的快照。
      // 这让「先降级后升级」这类顺序 bug、以及部分写入 bug 能被单测真实抓到。
      const snapshot = clone(state);
      const ctx: { releases: (() => void)[] } = { releases: [] };
      try {
        return await txContext.run(ctx, () => fn(repos));
      } catch (err) {
        Object.assign(state, snapshot);
        throw err;
      } finally {
        for (const release of ctx.releases) release();
      }
    },
  };

  return Object.assign(repos, { _state: state });
}
