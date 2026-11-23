import type {
  DishCategory,
  DishStatus,
  IngredientCategory,
  MemberRole,
  MemberStatus,
  PushProvider,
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
  transaction<T>(fn: (tx: Repositories) => Promise<T>): Promise<T>;
}

export const REPOSITORIES = Symbol('REPOSITORIES');
export type RepositoriesToken = typeof REPOSITORIES;
