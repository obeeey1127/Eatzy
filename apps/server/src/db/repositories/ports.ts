import type {
  AttendanceStatus,
  DevicePlatform,
  DishCategory,
  DishStatus,
  HandoverDirection,
  HandoverStatus,
  IngredientCategory,
  ItemStatus,
  MealType,
  MemberRole,
  MemberStatus,
  NotificationType,
  OrderStatus,
  OrderWish,
  PushProvider,
  ReviewRating,
  ReviewReaction,
  ServeTimePlan,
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
  /**
   * v2.3 脱敏后的最近活跃城市名（如 '沈阳市'）。
   * 绝不存储裸 IP；null = 未采集（内网/回环/解析失败）。
   */
  lastRegion: string | null;
  lastRegionUpdatedAt: Date | null;
  /** v2.4 常驻忌口标签（家庭内可见；注销时清空）。 */
  dietaryAvoidTags: string[];
  /** v2.4 常驻忌口自由备注（≤80 字；家庭内可见；注销时清空）。 */
  dietaryNote: string | null;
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
  /**
   * v2.3 连续与本家庭大厨异地的起始时间；null = 同城或未采集城市。
   * 由 `RegionService` 在大厨交接 / 成员加入 / 地区变化时重算。
   */
  awaySince: Date | null;
}

/** 成员 + 用户公开资料（昵称/头像），用于成员列表与候选升级名单。 */
export interface MemberWithUser {
  membership: FamilyMemberRecord;
  user: Pick<
    UserRecord,
    'id' | 'nickname' | 'avatarUrl' | 'status'
  > & {
    /** v2.3 该成员最近活跃城市（来自 users.last_region），仅成员可见。 */
    lastRegion?: string | null;
    /** v2.4 常驻忌口标签（仅家庭内下发）。 */
    dietaryAvoidTags?: string[];
    /** v2.4 常驻忌口备注（仅家庭内下发）。 */
    dietaryNote?: string | null;
  };
}

export interface FamilyMembershipSummary {
  family: FamilyRecord;
  role: MemberRole;
  status: MemberStatus;
  joinedAt: Date;
  memberCount: number;
}

/** v1.8 餐次就餐确认记录（大厨不落库，恒视为 DINING）。 */
export interface MealAttendanceRecord {
  id: string;
  familyId: string;
  /** YYYY-MM-DD（家庭本地日历日）。 */
  mealDate: string;
  mealType: MealType;
  userId: string;
  status: AttendanceStatus;
  /** v2.0 个人期望开饭时间 HH:mm；NOT_DINING 时恒为 NULL。 */
  expectedServeTime: string | null;
  updatedAt: Date;
}

/**
 * v2.4 餐次计划（外出聚餐 + 今日有客），每个槽位至多一行。
 *
 * 不变量：`dineOut === false` 时 `venueName/dineOutNote/dineOutSetBy/dineOutSetAt`
 * 必须全部为 null；`guestCount` 独立保留，撤销外出后无需重填。
 */
export interface MealSlotSettingRecord {
  id: string;
  familyId: string;
  /** YYYY-MM-DD（家庭本地日历日）。 */
  mealDate: string;
  mealType: MealType;
  dineOut: boolean;
  venueName: string | null;
  dineOutNote: string | null;
  /** 本餐额外访客人数（0..12）。 */
  guestCount: number;
  dineOutSetBy: string | null;
  dineOutSetAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * v2.4 Wave B 餐桌实拍照片。
 *
 * 按 `(familyId, mealDate, mealType)` 归档，`dishId` 仅做可选关联。
 * `storageKey` 形如 `familyId/202611/<sha256前16位>`，三档文件名由服务端派生
 * （`_cover.webp` / `_thumb.webp` / `_original.webp`）。文件内容寻址，可被多个
 * 餐次照片行共享，因此删除文件前必须检查引用计数。
 */
export interface MealPhotoRecord {
  id: string;
  familyId: string;
  mealDate: string;
  mealType: MealType;
  dishId: string | null;
  uploaderId: string;
  storageKey: string;
  caption: string | null;
  createdAt: Date;
}

/** v2.0 站内通知记录（按接收人落库）。 */
export interface NotificationRecord {
  id: string;
  familyId: string;
  recipientUserId: string;
  type: NotificationType;
  title: string;
  body: string;
  orderId: string | null;
  mealDate: string | null;
  mealType: MealType | null;
  payload: Record<string, unknown>;
  dedupeKey: string | null;
  readAt: Date | null;
  createdAt: Date;
  /** 列表渲染用：家庭名（joined，非持久化字段）。 */
  familyName?: string | null;
}

/** v2.0 新建通知入参（id / createdAt 由实现生成或缺省）。 */
export interface NewNotification {
  familyId: string;
  recipientUserId: string;
  type: NotificationType;
  title: string;
  body: string;
  orderId?: string | null;
  mealDate?: string | null;
  mealType?: MealType | null;
  payload?: Record<string, unknown>;
  dedupeKey?: string | null;
  createdAt?: Date;
}

export interface NotificationListInput {
  recipientUserId: string;
  /** base64(`createdAtISO|id`) 游标，向后翻页。 */
  cursor?: string;
  limit: number;
  unreadOnly?: boolean;
  /** 可选：仅某个家庭；缺省跨家庭。 */
  familyId?: string;
}

export interface NotificationListResult {
  items: NotificationRecord[];
  nextCursor: string | null;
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
  /** v2.2 适用餐次（默认 ['LUNCH','DINNER']）。 */
  mealTypes: MealType[];
  /** v2.4 今日推荐 / 清冰箱的上海日历日（YYYY-MM-DD）；null = 未推荐。 */
  featuredDate: string | null;
  /** v2.4 今日推荐理由小字（≤30 字）；取消推荐时与 featuredDate 成对清空。 */
  featuredNote: string | null;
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
  /** v2.2：按适用餐次筛选（BREAKFAST 仅早餐/通用菜，LUNCH/DINNER 命中正餐菜）。 */
  mealType?: MealType;
  /** 模糊匹配菜名 / 配料展示名 / 归一化名。 */
  q?: string;
  /** 仅返回该用户创建的菜（scope=MINE / CHEF_MENU 用）。 */
  createdBy?: string;
  /**
   * v2.4 上海日历日 `YYYY-MM-DD`：传入时把 `featured_date === 该日` 的菜品置顶。
   * 排序在仓储内完成，分页边界与展示顺序一致。
   */
  featuredToday?: string;
  page: number;
  pageSize: number;
}

export interface CookingReviewRecord {
  id: string;
  familyId: string;
  dishId: string;
  orderId: string | null;
  authorId: string;
  /** v1.3：LIKE = 食客夸菜，NOTE = 口味复盘。 */
  reaction: ReviewReaction;
  /** v1.3：快捷反馈标签（去重保序）。 */
  quickTags: string[];
  content: string;
  /** v1.5：食客三档餐品评价；NULL = 大厨私房复盘笔记（未打分）。 */
  rating: ReviewRating | null;
  /** v1.5：15 天未评价由系统补写的默认好评。 */
  isAutoDefault: boolean;
  createdAt: Date;
}

export interface CookingReviewWithAuthor {
  review: CookingReviewRecord;
  authorName: string | null;
  /** 作者在家庭中的角色；作者已离开/注销时缺省。 */
  authorRole?: MemberRole;
}

export interface MealOrderRecord {
  id: string;
  familyId: string;
  mealDate: string;
  mealType: MealType;
  status: OrderStatus;
  note: string | null;
  /** 用餐元数据（v1.2）：就餐人数，NULL 表示未填写。 */
  dinersCount: number | null;
  /** 期望开饭时间 HH:mm。 */
  expectedServeTime: string | null;
  /** 口味/忌口标签（去重保序）。 */
  tasteTags: string[];
  /** 临时心愿菜列表。 */
  wishRequests: OrderWish[];
  /** 本单归属厨师快照（历史单可能为 NULL，视为未知，放行归属校验）。 */
  chefUserId: string | null;
  lockedBy: string | null;
  lockedAt: Date | null;
  approvedAt: Date | null;
  completedAt: Date | null;
  cancelledBy: string | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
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
  /** v1.8：菜品封面/缩略图 URL（响应层填充，非持久化字段）。 */
  dishCoverUrl?: string | null;
}

export interface MealOrderDetail {
  order: MealOrderRecord;
  lockedByName: string | null;
  chefNickname: string | null;
  items: OrderItemWithRequester[];
  /** v1.5：本单已提交的评价（含 15 天自动默认好评）。 */
  reviews?: CookingReviewWithAuthor[];
  /** v2.0：本单综合开饭时间计划（含每人期望明细与晚到名单）。 */
  serveTimePlan?: ServeTimePlan | null;
}

/** 厨师交接申请记录。 */
export interface HandoverRecord {
  id: string;
  familyId: string;
  initiatorId: string;
  targetId: string;
  direction: HandoverDirection;
  status: HandoverStatus;
  message: string | null;
  respondedBy: string | null;
  respondedAt: Date | null;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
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

/**
 * 通用唯一约束冲突（模拟 PG 23505）。
 * 目前用于 `uq_family_single_chef` / `uq_handover_pending` 的内存实现，
 * 让单测能真实抓到「未先降级就升级第二位厨师」这类顺序 bug。
 */
export class UniqueConstraintError extends Error {
  readonly code = '23505';
  constructor(
    readonly constraint: string,
    message = `duplicate key value violates unique constraint "${constraint}"`,
  ) {
    super(message);
    this.name = 'UniqueConstraintError';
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
  /**
   * v2.3：写入脱敏城市名与采集时间（由 `RegionService` 节流后调用）。
   * 只接受城市级字符串，绝不接受裸 IP。
   */
  updateLastRegion(
    id: string,
    input: { lastRegion: string | null; lastRegionUpdatedAt: Date | null },
  ): Promise<void>;
  /**
   * v2.4（A11）：更新本人常驻忌口档案。
   * 调用方必须已完成空串归一（`dietaryNote` 空串 → null）与标签去重。
   */
  updateDietaryProfile(
    id: string,
    input: { dietaryAvoidTags: string[]; dietaryNote: string | null },
  ): Promise<UserRecord>;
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
  /**
   * 事务内家庭级互斥锁：`SELECT id FROM families WHERE id=$1 FOR UPDATE`。
   * 用于把同一家庭的交接事务串行化。不存在时返回 null。
   */
  lockForUpdate(familyId: string): Promise<{ id: string } | null>;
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
  /**
   * CAS：仅当目标是活跃 CHEF 时降级为 DINER。
   * @returns true = 命中并降级；false = 目标不是活跃 CHEF。
   */
  demoteChef(familyId: string, userId: string): Promise<boolean>;
  /**
   * CAS：仅当目标是活跃 DINER 时升级为 CHEF。
   * 若家庭已有另一位活跃厨师，实现必须抛唯一冲突（模拟 uq_family_single_chef）。
   * @returns true = 命中并升级；false = 目标不是活跃 DINER。
   */
  promoteToChef(familyId: string, userId: string): Promise<boolean>;
  /** 家庭当前唯一活跃厨师（含用户昵称）；无则 null。 */
  findActiveChef(familyId: string): Promise<MemberWithUser | null>;
  /**
   * v2.3：写入成员的连续异地起始时间（null = 同城/未采集）。
   * 语义幂等：相同值重复写入不产生副作用。
   */
  setAwaySince(
    familyId: string,
    userId: string,
    awaySince: Date | null,
  ): Promise<void>;
  /**
   * 事务内对「当前活跃厨师」成员行加 `FOR SHARE`，与交接的 `UPDATE` 互斥。
   * 谓词必须带 `role='CHEF' AND status='active'`（见 docs/05 §3.1.4）。
   */
  lockActiveChefForShare(familyId: string): Promise<MemberWithUser | null>;
}

/**
 * v1.8 餐次就餐确认（O18/O19）。
 *
 * 仅保存食客的显式表态；大厨默认且恒为 DINING，读取时由服务层补齐。
 */
export interface MealAttendanceRepository {
  /** 某家庭某日全部餐次的记录（三餐看板一次取回，防 N+1）。 */
  listByDate(
    familyId: string,
    mealDate: string,
  ): Promise<MealAttendanceRecord[]>;
  /** 某家庭某日某餐次的全部记录。 */
  listBySlot(
    familyId: string,
    mealDate: string,
    mealType: MealType,
  ): Promise<MealAttendanceRecord[]>;
  findBySlotAndUser(
    familyId: string,
    mealDate: string,
    mealType: MealType,
    userId: string,
  ): Promise<MealAttendanceRecord | null>;
  /** 幂等写入（冲突键：family_id + meal_date + meal_type + user_id）。 */
  upsert(input: {
    familyId: string;
    mealDate: string;
    mealType: MealType;
    userId: string;
    status: AttendanceStatus;
    /**
     * v2.0 个人期望开饭时间：
     * - `undefined` = 保留原值（只在状态切换时不动期望）
     * - `null` = 清空
     * - `HH:mm` = 写入
     */
    expectedServeTime?: string | null;
    now: Date;
  }): Promise<MealAttendanceRecord>;
  /**
   * v2.0：仅更新某 (slot, user) 行的期望开饭时间；行不存在时返回 null。
   * `expectedServeTime = null` 表示清空。
   */
  updateExpectedServeTime(input: {
    familyId: string;
    mealDate: string;
    mealType: MealType;
    userId: string;
    expectedServeTime: string | null;
    now: Date;
  }): Promise<MealAttendanceRecord | null>;
}

/**
 * v2.4 餐次计划（外出聚餐 + 今日有客）。
 *
 * 所有写操作由服务层放在 `mealOrders.slotLock` 事务内，与 O2/O19/O20 串行；
 * 读操作无锁。唯一键：`(family_id, meal_date, meal_type)`。
 */
export interface MealSlotSettingsRepository {
  findBySlot(
    familyId: string,
    mealDate: string,
    mealType: MealType,
  ): Promise<MealSlotSettingRecord | null>;
  listByDate(
    familyId: string,
    mealDate: string,
  ): Promise<MealSlotSettingRecord[]>;
  listByRange(
    familyId: string,
    fromDate: string,
    toDate: string,
  ): Promise<MealSlotSettingRecord[]>;
  /**
   * 幂等写入整行设置。
   *
   * 实现必须强制「撤销外出即清空」不变量：`dineOut === false` 时忽略传入的
   * `venueName/dineOutNote/dineOutSetBy/dineOutSetAt`，一律落 null。
   */
  upsert(input: {
    familyId: string;
    mealDate: string;
    mealType: MealType;
    dineOut: boolean;
    venueName: string | null;
    dineOutNote: string | null;
    guestCount: number;
    dineOutSetBy: string | null;
    dineOutSetAt: Date | null;
    now: Date;
  }): Promise<MealSlotSettingRecord>;
}

/**
 * v2.4 Wave B 餐桌实拍照片仓库（O26–O29）。
 *
 * 并发：O26 的「计数 + 插入」由服务层放在 `mealOrders.slotLock` 事务内；
 * O28/O29 只做行级读写，不需要槽位锁。
 *
 * 唯一键：`(family_id, meal_date, meal_type, storage_key)`，用于同槽位同图幂等。
 */
export interface MealPhotosRepository {
  create(input: {
    familyId: string;
    mealDate: string;
    mealType: MealType;
    dishId: string | null;
    uploaderId: string;
    storageKey: string;
    caption: string | null;
  }): Promise<MealPhotoRecord>;
  findById(familyId: string, photoId: string): Promise<MealPhotoRecord | null>;
  findBySlotAndStorageKey(
    familyId: string,
    mealDate: string,
    mealType: MealType,
    storageKey: string,
  ): Promise<MealPhotoRecord | null>;
  countBySlot(
    familyId: string,
    mealDate: string,
    mealType: MealType,
  ): Promise<number>;
  /** `mealType` 缺省时返回该日全部餐次；`createdAt DESC`。 */
  listBySlot(
    familyId: string,
    mealDate: string,
    mealType?: MealType,
  ): Promise<MealPhotoRecord[]>;
  /** 日期区间（含端点）；同样支持可选 `mealType`。 */
  listByRange(
    familyId: string,
    fromDate: string,
    toDate: string,
    mealType?: MealType,
  ): Promise<MealPhotoRecord[]>;
  /** 删除并返回被删行（未命中返回 null）。 */
  deleteById(
    familyId: string,
    photoId: string,
  ): Promise<MealPhotoRecord | null>;
  /**
   * 全局引用计数（`storageKey` 已含 familyId，跨家庭天然不冲突）。
   * 仅当归零时才可 best-effort 删除三档物理文件。
   */
  countByStorageKey(storageKey: string): Promise<number>;
  /** 注销清理：删除该用户上传的全部照片并返回被删行。 */
  deleteAllByUploader(userId: string): Promise<MealPhotoRecord[]>;
}

export interface ChefHandoverRepository {
  /** 事务内读申请并加行锁（`FOR UPDATE`）。 */
  findByIdForUpdate(
    familyId: string,
    id: string,
  ): Promise<HandoverRecord | null>;
  /** 家庭当前 PENDING（若已过期，实现不得自动过滤；由服务层惰性判定）。 */
  findPending(familyId: string): Promise<HandoverRecord | null>;
  /** 惰性过期：把 `expires_at <= now` 的 PENDING 置为 EXPIRED。返回迁移条数。 */
  expireStalePending(familyId: string, at: Date): Promise<number>;
  list(
    familyId: string,
    opts: { status?: HandoverStatus; limit: number },
  ): Promise<HandoverRecord[]>;
  create(input: {
    familyId: string;
    initiatorId: string;
    targetId: string;
    direction: HandoverDirection;
    message: string | null;
    expiresAt: Date;
  }): Promise<HandoverRecord>;
  /**
   * CAS：仅当 `status = from` 时迁移到 `to`，写入 responded_by/at。
   * @returns 迁移后的行；影响行数 0 → null。
   */
  transition(
    id: string,
    from: HandoverStatus,
    to: HandoverStatus,
    actorId: string,
    at: Date,
  ): Promise<HandoverRecord | null>;
  /** 取消某用户参与（发起或接收）的、某家庭的所有 PENDING。返回条数。 */
  cancelPendingForUser(
    familyId: string,
    userId: string,
    at: Date,
  ): Promise<number>;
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
  /**
   * v1.8：批量读取家庭内菜品（订单明细批量补 `dishCoverUrl`，防 N+1）。
   * 包含已软删除的菜品，保证历史订单仍能展示当时的封面图。
   */
  findByIdsInFamily(
    familyId: string,
    dishIds: string[],
  ): Promise<DishRecord[]>;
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
    /** v2.2：缺省由应用层归一化为 ['LUNCH','DINNER']。 */
    mealTypes?: MealType[];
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
      /** v2.2：未传则保持原值。 */
      mealTypes?: MealType[];
      externalLinks?: unknown;
    },
  ): Promise<DishRecord | null>;
  softDelete(familyId: string, dishId: string, at: Date): Promise<boolean>;
  incrementCookCount(familyId: string, dishId: string): Promise<void>;
  appendNote(familyId: string, dishId: string, note: string): Promise<void>;
  /**
   * v2.4（D8）：设置/取消今日推荐。
   * 传入 `featuredDate: null` 时必须同时把 `featuredNote` 置 null（DB CHECK 兜底）。
   * 仅更新未软删除的菜品；未命中返回 null。
   */
  setFeatured(
    familyId: string,
    dishId: string,
    input: { featuredDate: string | null; featuredNote: string | null },
  ): Promise<DishRecord | null>;
  /**
   * v2.4 Wave B：清空家庭内所有以该 URL 作为封面的菜品（照片删除防裂图）。
   * 仅匹配 `cover_url = coverUrl` 的菜品，返回受影响行数。
   */
  clearCoverByUrl(familyId: string, coverUrl: string): Promise<number>;
  /** 家庭内菜品创建者的昵称映射（key = userId），批量填充 ownerNickname 防 N+1。 */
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
  /**
   * v1.5：批量查若干订单的全部评价（含 15 天自动默认好评）。
   * 用于 O1/O3 一次性给每个订单挂 `reviews`，避免 N+1。
   */
  listForOrders(
    familyId: string,
    orderIds: string[],
  ): Promise<CookingReviewWithAuthor[]>;
  /**
   * v1.5：该 (orderId, dishId, authorId) 是否已提交过三档评价（rating <> NULL）。
   * 重复评价判定与自动默认好评的幂等补写共用。
   */
  hasRating(input: {
    orderId: string;
    dishId: string;
    authorId: string;
  }): Promise<boolean>;
  create(input: {
    familyId: string;
    dishId: string;
    orderId: string | null;
    authorId: string;
    content: string;
    /** v1.3：缺省视为 NOTE。 */
    reaction?: ReviewReaction;
    quickTags?: string[];
    /** v1.5：食客三档评价；缺省 NULL（大厨复盘笔记）。 */
    rating?: ReviewRating | null;
    /** v1.5：系统自动默认好评标记。 */
    isAutoDefault?: boolean;
  }): Promise<CookingReviewRecord>;
  /** v1.3：批量统计若干菜品的 LIKE 条数（key = dishId）。 */
  countLikesByDishIds(
    familyId: string,
    dishIds: string[],
  ): Promise<Map<string, number>>;
  /**
   * v1.5：批量统计若干菜品的三档评价分布（key = dishId）。
   * 仅统计 `rating <> NULL` 的行，`ratingSummary.ratingCount` 为其总和。
   */
  countRatingsByDishIds(
    familyId: string,
    dishIds: string[],
  ): Promise<Map<string, Map<ReviewRating, number>>>;
}

/** O1 列表筛选：日期窗口 + 餐次 + 状态 + 未完结单一并带出。 */
export interface MealOrderListFilters {
  /** 精确日期（YYYY-MM-DD）。 */
  date?: string;
  /** 日期区间下界（含）。 */
  fromDate?: string;
  /** 日期区间上界（含）。 */
  toDate?: string;
  mealType?: MealType;
  status?: OrderStatus;
  /**
   * 为 true 时在日期窗口结果之外，额外并入该家庭的未完结单
   * （OPEN | LOCKED | APPROVED），按 orderId 去重。
   */
  includeActive?: boolean;
}

export interface MealOrderRepository {
  /**
   * v2.0 餐次级串行锁（在事务最开始获取，持有至事务结束）。
   *
   * PG 实现：`SELECT pg_advisory_xact_lock(hashtext($familyId), hashtext($date||':'||$type))`。
   * In-Memory 实现：按 `slotKey` 的 Promise 链串行队列（持有至事务提交，供单测量化并发）。
   */
  slotLock(
    familyId: string,
    mealDate: string,
    mealType: MealType,
  ): Promise<void>;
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
    filters: MealOrderListFilters,
  ): Promise<MealOrderRecord[]>;
  create(input: {
    familyId: string;
    mealDate: string;
    mealType: MealType;
    note: string | null;
    /** 用餐元数据（v1.2）；缺省视为未填写。 */
    dinersCount?: number | null;
    expectedServeTime?: string | null;
    tasteTags?: string[];
    wishRequests?: OrderWish[];
    /** 本单归属厨师快照（O2 写入当前活跃厨师）。 */
    chefUserId?: string | null;
  }): Promise<MealOrderRecord>;
  updateNote(
    familyId: string,
    orderId: string,
    note: string | null,
  ): Promise<void>;
  /**
   * 原子更新用餐元数据与心愿菜（v1.2）。
   *
   * 仅更新传入的字段；`updatedAt` 恒刷新。追加拼单时由服务层算好合并后的
   * 最终值再一次性写入，避免多次 UPDATE 之间的中间态被并发读看到。
   */
  updateMetadataAndWishes(
    familyId: string,
    orderId: string,
    patch: {
      note?: string | null;
      dinersCount?: number | null;
      expectedServeTime?: string | null;
      tasteTags?: string[];
      wishRequests?: OrderWish[];
    },
  ): Promise<MealOrderRecord | null>;
  /** status IN ('OPEN','LOCKED','APPROVED') 的订单数量（交接阻断判定）。 */
  countUnfinished(familyId: string): Promise<number>;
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
      cancelledBy?: string | null;
      cancelledAt?: Date | null;
      cancelReason?: string | null;
    },
  ): Promise<MealOrderRecord | null>;
}

export interface OrderItemRepository {
  listForOrder(orderId: string): Promise<OrderItemWithRequester[]>;
  /** v1.5：批量取若干订单的明细（自动默认好评扫描、列表装配防 N+1）。 */
  listForOrders(orderIds: string[]): Promise<OrderItemWithRequester[]>;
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
  /**
   * v2.0（O19 自动退菜）：物理删除某人在本单的全部非 REJECTED 明细，
   * 返回被删明细的 `{ id, dishName }`（供通知/Toast 展示菜名）。
   */
  deleteActiveByRequester(
    orderId: string,
    requesterId: string,
  ): Promise<{ id: string; dishName: string }[]>;
  countPending(orderId: string): Promise<number>;
  countActive(orderId: string): Promise<number>;
  /**
   * v1.3（O17 一键接单）：把订单下所有 PENDING 明细原子置为 CONFIRMED。
   * @returns 实际更新的明细条数。
   */
  confirmAllPending(input: {
    familyId: string;
    orderId: string;
    decidedBy: string;
    decidedAt: Date;
  }): Promise<number>;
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
  /**
   * v1.3（O12）：更新采购条目的已买状态 / 常备调料分组。
   * 两个字段均可选，未提供的字段保持原值。
   */
  updateItem(
    familyId: string,
    orderId: string,
    itemId: string,
    patch: { isBought?: boolean; isPantryStaple?: boolean },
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
  mealAttendances: MealAttendanceRepository;
  mealSlotSettings: MealSlotSettingsRepository;
  mealPhotos: MealPhotosRepository;
  chefHandovers: ChefHandoverRepository;
  inviteCodes: InviteCodeRepository;
  deleteAudit: DeleteAuditRepository;
  dishes: DishRepository;
  dishIngredients: DishIngredientRepository;
  cookingReviews: CookingReviewRepository;
  mealOrders: MealOrderRepository;
  orderItems: OrderItemRepository;
  shoppingList: ShoppingListRepository;
  notifications: NotificationRepository;
  transaction<T>(fn: (tx: Repositories) => Promise<T>): Promise<T>;
}

/** v2.0 站内通知仓库（按接收人隔离；幂等已读、只清本人未读）。 */
export interface NotificationRepository {
  createMany(rows: NewNotification[]): Promise<NotificationRecord[]>;
  /** 按接收人倒序游标分页（created_at DESC, id DESC），附带家庭名。 */
  listByRecipient(input: NotificationListInput): Promise<NotificationListResult>;
  countUnread(recipientUserId: string): Promise<number>;
  /**
   * 单条已读（幂等）：仅当 id 且属接收人时命中；已读再次调用保持原 readAt。
   * 未命中（不存在 / 非本人）返回 null → 服务层转 E6001（不泄露他人通知存在性）。
   */
  markRead(
    id: string,
    recipientUserId: string,
    at: Date,
  ): Promise<NotificationRecord | null>;
  /** 全部已读：仅清本人未读，返回本次更新条数。 */
  markAllRead(recipientUserId: string, at: Date): Promise<number>;
}

export const REPOSITORIES = Symbol('REPOSITORIES');
export type RepositoriesToken = typeof REPOSITORIES;
