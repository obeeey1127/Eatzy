import type {
  DevicePlatform,
  DishCategory,
  DishStatus,
  IngredientCategory,
  ItemStatus,
  MealType,
  MemberRole,
  MemberStatus,
  OrderStatus,
  PushProvider,
  UnitGroup,
  UserStatus,
} from '@eatzy/shared';

/**
 * 数据访问端口（Ports）。
 *
 * 服务层只依赖这些接口，不直接依赖 Drizzle/PG，因此核心安全与状态逻辑
 * 可以在无数据库环境下用 mock 完整单测。
 * Drizzle 实现见 `drizzle-repositories.ts`。
 */

// ============ 记录类型 ============
export interface UserRecord {
  id: string;
  email: string;
  nickname: string;
  avatarUrl: string | null;
  status: UserStatus;
  deleteRequestedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CredentialRecord {
  userId: string;
  passwordHash: string;
  failedAttempts: number;
  lockedUntil: Date | null;
  updatedAt: Date;
}

export interface ExternalIdentityRecord {
  id: string;
  userId: string;
  provider: string;
  providerUserId: string;
  rawProfile: unknown;
  createdAt: Date;
}

export interface RefreshTokenRecord {
  id: string;
  userId: string;
  tokenHash: string;
  deviceName: string | null;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface FamilyRecord {
  id: string;
  name: string;
  createdBy: string;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface FamilyMemberRecord {
  id: string;
  familyId: string;
  userId: string;
  role: MemberRole;
  status: MemberStatus;
  joinedAt: Date;
  leftAt: Date | null;
}

/** 成员 + 用户公开资料（昵称/头像），用于成员列表与候选升级名单。 */
export interface MemberWithUser {
  membership: FamilyMemberRecord;
  user: Pick<UserRecord, 'id' | 'nickname' | 'avatarUrl' | 'status'>;
}

export interface FamilyMembershipSummary {
  family: FamilyRecord;
  role: MemberRole;
  status: MemberStatus;
  joinedAt: Date;
  memberCount: number;
}

export interface InviteCodeRecord {
  id: string;
  familyId: string;
  code: string;
  createdBy: string;
  expiresAt: Date;
  maxUses: number;
  usedCount: number;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface DeleteAuditRecord {
  id: string;
  userId: string;
  action: string;
  reasonCode: string | null;
  metadata: unknown;
  createdAt: Date;
}

export interface DishRecord {
  id: string;
  familyId: string;
  name: string;
  coverUrl: string | null;
  category: DishCategory;
  status: DishStatus;
  prepTimeMinutes: number | null;
  myNotes: string | null;
  externalLinks: unknown;
  sourceType: string;
  successCookCount: number;
  createdBy: string;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface DishIngredientRecord {
  id: string;
  dishId: string;
  nameNormalized: string;
  displayName: string;
  amount: string | null;
  unit: string | null;
  unitGroup: string | null;
  category: IngredientCategory;
  isPantryStaple: boolean;
  sortOrder: number;
  createdAt: Date;
}

/** 菜品 + 创建者昵称（响应层渲染「已注销用户」用）。 */
export interface DishWithAuthor {
  dish: DishRecord;
  authorName: string | null;
}

export interface DishListFilters {
  category?: DishCategory;
  status?: DishStatus;
  /** 模糊匹配菜名 / 配料展示名 / 归一化名。 */
  q?: string;
  page: number;
  pageSize: number;
}

export interface CookingReviewRecord {
  id: string;
  familyId: string;
  dishId: string;
  orderId: string | null;
  authorId: string;
  content: string;
  createdAt: Date;
}

export interface CookingReviewWithAuthor {
  review: CookingReviewRecord;
  authorName: string | null;
}

export interface MealOrderRecord {
  id: string;
  familyId: string;
  mealDate: string;
  mealType: MealType;
  status: OrderStatus;
  note: string | null;
  lockedBy: string | null;
  lockedAt: Date | null;
  approvedAt: Date | null;
  completedAt: Date | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderItemRecord {
  id: string;
  orderId: string;
  familyId: string;
  requesterId: string;
  dishId: string;
  dishName: string;
  quantity: number;
  remark: string | null;
  status: ItemStatus;
  rejectReason: string | null;
  adjustment: unknown;
  decidedBy: string | null;
  decidedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderItemWithRequester extends OrderItemRecord {
  requesterName: string;
}

export interface MealOrderDetail {
  order: MealOrderRecord;
  lockedByName: string | null;
  items: OrderItemWithRequester[];
}

export interface ShoppingListRecord {
  id: string;
  orderId: string;
  familyId: string;
  nameNormalized: string;
  displayText: string;
  displayParts: unknown;
  totalAmount: string | null;
  unit: string | null;
  unitGroup: UnitGroup;
  category: IngredientCategory;
  isPantryStaple: boolean;
  isManual: boolean;
  sources: unknown;
  isBought: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface DevicePushTokenRecord {
  id: string;
  userId: string;
  deviceId: string;
  provider: PushProvider;
  token: string;
  platform: DevicePlatform;
  updatedAt: Date;
}

/** 事务内需要二次校验/更新时使用的乐观锁冲突信号。 */
export class UniqueSlotConflictError extends Error {
  constructor(
    readonly code: string,
    message = 'active order slot already exists',
  ) {
    super(message);
    this.name = 'UniqueSlotConflictError';
  }
}

// ============ 仓库接口 ============
export interface UserRepository {
  findById(id: string): Promise<UserRecord | null>;
  findByEmail(email: string): Promise<UserRecord | null>;
  create(input: {
    email: string;
    nickname: string;
    avatarUrl?: string | null;
  }): Promise<UserRecord>;
  updateProfile(
    id: string,
    patch: { nickname?: string; avatarUrl?: string | null },
  ): Promise<UserRecord>;
  setDeleteRequestedAt(id: string, at: Date | null): Promise<void>;
  anonymize(
    id: string,
    input: { email: string; nickname: string },
  ): Promise<void>;
  /** 冷静期已到期（delete_requested_at <= cutoff）且尚未注销的账号。 */
  listDueForPurge?(cutoff: Date): Promise<UserRecord[]>;
}

export interface CredentialRepository {
  findByUserId(userId: string): Promise<CredentialRecord | null>;
  create(input: { userId: string; passwordHash: string }): Promise<void>;
  updateSecurityState(
    userId: string,
    patch: { failedAttempts: number; lockedUntil: Date | null },
  ): Promise<void>;
  updatePassword(userId: string, passwordHash: string): Promise<void>;
  deleteByUserId(userId: string): Promise<void>;
}

export interface ExternalIdentityRepository {
  findByProviderUserId(
    provider: string,
    providerUserId: string,
  ): Promise<ExternalIdentityRecord | null>;
  create(input: {
    userId: string;
    provider: string;
    providerUserId: string;
    rawProfile?: unknown;
  }): Promise<ExternalIdentityRecord>;
  deleteAllForUser(userId: string): Promise<void>;
}

export interface RefreshTokenRepository {
  create(input: {
    /** 预生成的会话 id（与 JWT jti 一致）；缺省由实现生成。 */
    id?: string;
    userId: string;
    tokenHash: string;
    deviceName: string | null;
    expiresAt: Date;
  }): Promise<RefreshTokenRecord>;
  findByHash(tokenHash: string): Promise<RefreshTokenRecord | null>;
  /**
   * 仅当该行仍处于未吊销状态时吊销。
   * @returns true = 本次调用成功吊销；false = 已被吊销（复用检测触发点）。
   */
  revokeIfActive(id: string, at: Date): Promise<boolean>;
  revokeAllForUser(userId: string, at: Date): Promise<number>;
  deleteAllForUser(userId: string): Promise<void>;
}

export interface DevicePushTokenRepository {
  deleteAllForUser(userId: string): Promise<void>;
  upsert(input: {
    userId: string;
    deviceId: string;
    provider: PushProvider;
    token: string;
    platform: DevicePlatform;
  }): Promise<DevicePushTokenRecord>;
}

export interface FamilyRepository {
  findById(id: string): Promise<FamilyRecord | null>;
  /** 事务：建家庭 + 创建者写入 `family_members(role='CHEF')`。 */
  createWithOwner(input: {
    name: string;
    ownerId: string;
  }): Promise<FamilyRecord>;
  listActiveForUser(userId: string): Promise<FamilyMembershipSummary[]>;
  setDormant(id: string, at: Date): Promise<void>;
  transferOwnership(id: string, newOwnerId: string): Promise<void>;
}

export interface FamilyMemberRepository {
  findMembership(
    familyId: string,
    userId: string,
  ): Promise<FamilyMemberRecord | null>;
  listActive(familyId: string): Promise<MemberWithUser[]>;
  countActive(familyId: string): Promise<number>;
  /** 新增成员；若存在 left 记录则重激活为 DINER。 */
  addOrReactivate(input: {
    familyId: string;
    userId: string;
    role: MemberRole;
  }): Promise<FamilyMemberRecord>;
  setRole(
    familyId: string,
    userId: string,
    role: MemberRole,
  ): Promise<void>;
  setLeft(familyId: string, userId: string, at: Date): Promise<void>;
}

export interface InviteCodeRepository {
  create(input: {
    familyId: string;
    code: string;
    createdBy: string;
    expiresAt: Date;
    maxUses: number;
  }): Promise<InviteCodeRecord>;
  findByCode(code: string): Promise<InviteCodeRecord | null>;
  revokeActiveForFamily(familyId: string, at: Date): Promise<number>;
  /**
   * 原子递增 used_count，仅当 `used_count < max_uses` 时成功。
   * @returns true = 占用一个名额成功；false = 已满员。
   */
  consumeUse(id: string): Promise<boolean>;
}

export interface DeleteAuditRepository {
  append(input: {
    userId: string;
    action: string;
    reasonCode?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<void>;
}

export interface DishRepository {
  findByIdInFamily(familyId: string, dishId: string): Promise<DishRecord | null>;
  list(
    familyId: string,
    filters: DishListFilters,
  ): Promise<{ rows: DishRecord[]; total: number }>;
  create(input: {
    familyId: string;
    name: string;
    coverUrl: string | null;
    category: DishCategory;
    status: DishStatus;
    prepTimeMinutes: number | null;
    myNotes: string | null;
    externalLinks: unknown;
    createdBy: string;
  }): Promise<DishRecord>;
  update(
    familyId: string,
    dishId: string,
    patch: {
      name?: string;
      coverUrl?: string | null;
      category?: DishCategory;
      status?: DishStatus;
      prepTimeMinutes?: number | null;
      myNotes?: string | null;
      externalLinks?: unknown;
    },
  ): Promise<DishRecord | null>;
  softDelete(familyId: string, dishId: string, at: Date): Promise<boolean>;
  incrementCookCount(familyId: string, dishId: string): Promise<void>;
  appendNote(familyId: string, dishId: string, note: string): Promise<void>;
  /** 所有（未删除）菜品的创建者昵称，批量渲染用。 */
  listAuthorNames(familyId: string): Promise<Map<string, string>>;
}

export interface DishIngredientRepository {
  listForDish(dishId: string): Promise<DishIngredientRecord[]>;
  /** 事务内整表替换某菜品的配料行。 */
  replaceForDish(
    dishId: string,
    rows: Omit<DishIngredientRecord, 'id' | 'dishId' | 'createdAt'>[],
  ): Promise<DishIngredientRecord[]>;
  /** 某家庭下所有菜品的配料行（采购清单合并用）。 */
  listForFamily(familyId: string): Promise<DishIngredientRecord[]>;
}

export interface CookingReviewRepository {
  listForDish(
    familyId: string,
    dishId: string,
    limit?: number,
  ): Promise<CookingReviewWithAuthor[]>;
  create(input: {
    familyId: string;
    dishId: string;
    orderId: string | null;
    authorId: string;
    content: string;
  }): Promise<CookingReviewRecord>;
}

export interface MealOrderRepository {
  /** 某餐次的「活跃」订单（status <> CANCELLED），最多一张。 */
  findActiveBySlot(
    familyId: string,
    mealDate: string,
    mealType: MealType,
  ): Promise<MealOrderRecord | null>;
  /** 某餐次是否已存在历史单（任意状态），用于 E4001 判定。 */
  findAnyBySlot(
    familyId: string,
    mealDate: string,
    mealType: MealType,
  ): Promise<MealOrderRecord[]>;
  findByIdInFamily(
    familyId: string,
    orderId: string,
  ): Promise<MealOrderRecord | null>;
  list(
    familyId: string,
    filters: { date?: string; mealType?: MealType },
  ): Promise<MealOrderRecord[]>;
  create(input: {
    familyId: string;
    mealDate: string;
    mealType: MealType;
    note: string | null;
  }): Promise<MealOrderRecord>;
  updateNote(
    familyId: string,
    orderId: string,
    note: string | null,
  ): Promise<void>;
  /**
   * CAS 状态迁移：仅当当前状态为 `from` 时迁移到 `to`，并 `version+1`。
   * @returns 迁移后的行；影响行数 0 → null（状态已被他人变更）。
   */
  transition(
    familyId: string,
    orderId: string,
    input: {
      from: OrderStatus;
      to: OrderStatus;
      version: number;
      lockedBy?: string | null;
      lockedAt?: Date | null;
      approvedAt?: Date | null;
      completedAt?: Date | null;
    },
  ): Promise<MealOrderRecord | null>;
}

export interface OrderItemRepository {
  listForOrder(orderId: string): Promise<OrderItemWithRequester[]>;
  findByIdInFamily(
    familyId: string,
    itemId: string,
  ): Promise<OrderItemRecord | null>;
  createMany(
    rows: {
      orderId: string;
      familyId: string;
      requesterId: string;
      dishId: string;
      dishName: string;
      quantity: number;
      remark: string | null;
    }[],
  ): Promise<OrderItemRecord[]>;
  updatePending(input: {
    familyId: string;
    orderId: string;
    itemId: string;
    requesterId: string;
    quantity?: number;
    remark?: string | null;
  }): Promise<OrderItemRecord | null>;
  /** CAS：仅当明细仍是 PENDING 时写入决策。 */
  decide(input: {
    familyId: string;
    orderId: string;
    itemId: string;
    status: ItemStatus;
    decidedBy: string;
    decidedAt: Date;
    rejectReason: string | null;
    adjustment: unknown;
    quantity?: number;
    remark?: string | null;
    dishId?: string;
    dishName?: string;
  }): Promise<OrderItemRecord | null>;
  deletePending(input: {
    familyId: string;
    orderId: string;
    itemId: string;
    requesterId: string;
  }): Promise<boolean>;
  countPending(orderId: string): Promise<number>;
  countActive(orderId: string): Promise<number>;
}

export interface ShoppingListRepository {
  listForOrder(orderId: string): Promise<ShoppingListRecord[]>;
  findByIdInFamily(
    familyId: string,
    itemId: string,
  ): Promise<ShoppingListRecord | null>;
  /** 重新生成时：删除非手动项，保留 is_manual 项与已购状态。 */
  deleteAutoForOrder(orderId: string): Promise<void>;
  createMany(
    rows: (Omit<
      ShoppingListRecord,
      'id' | 'createdAt' | 'updatedAt' | 'isBought'
    > & { isBought?: boolean })[],
  ): Promise<ShoppingListRecord[]>;
  setBought(
    familyId: string,
    orderId: string,
    itemId: string,
    isBought: boolean,
  ): Promise<ShoppingListRecord | null>;
  create(input: Omit<ShoppingListRecord, 'id' | 'createdAt' | 'updatedAt'>): Promise<ShoppingListRecord>;
}

/**
 * 聚合数据访问入口。`transaction` 内拿到的是一组绑定同一事务连接的仓库。
 */
export interface Repositories {
  users: UserRepository;
  credentials: CredentialRepository;
  externalIdentities: ExternalIdentityRepository;
  refreshTokens: RefreshTokenRepository;
  devicePushTokens: DevicePushTokenRepository;
  families: FamilyRepository;
  familyMembers: FamilyMemberRepository;
  inviteCodes: InviteCodeRepository;
  deleteAudit: DeleteAuditRepository;
  dishes: DishRepository;
  dishIngredients: DishIngredientRepository;
  cookingReviews: CookingReviewRepository;
  mealOrders: MealOrderRepository;
  orderItems: OrderItemRepository;
  shoppingList: ShoppingListRepository;
  transaction<T>(fn: (tx: Repositories) => Promise<T>): Promise<T>;
}

export const REPOSITORIES = Symbol('REPOSITORIES');
export type RepositoriesToken = typeof REPOSITORIES;
