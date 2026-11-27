import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
} from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  MEAL_TYPES,
  normalizeDishMealTypes,
  type MealType,
  type OrderWish,
  type ReviewRating,
} from '@eatzy/shared';
import * as schema from '../schema';
import {
  chefHandoverRequests,
  cookingReviews,
  credentials,
  deleteAuditLogs,
  devicePushTokens,
  dishIngredients,
  dishes,
  externalIdentities,
  families,
  familyMembers,
  inviteCodes,
  mealAttendances,
  mealOrders,
  mealPhotos,
  mealSlotSettings,
  notifications,
  orderItems,
  refreshTokens,
  shoppingListItems,
  users,
} from '../schema';
import type {
  ChefHandoverRepository,
  CookingReviewRecord,
  CookingReviewRepository,
  CookingReviewWithAuthor,
  CredentialRecord,
  DeleteAuditRepository,
  DevicePushTokenRecord,
  DevicePushTokenRepository,
  DishIngredientRecord,
  DishIngredientRepository,
  DishRecord,
  DishRepository,
  ExternalIdentityRepository,
  FamilyMemberRepository,
  FamilyMemberRecord,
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
  OrderItemWithRequester,
  RefreshTokenRecord,
  RefreshTokenRepository,
  Repositories,
  ShoppingListRecord,
  ShoppingListRepository,
  UserRecord,
  UserRepository,
} from './ports';

export type DrizzleDb = NodePgDatabase<typeof schema>;

const now = () => new Date();

function toUserRecord(row: typeof users.$inferSelect): UserRecord {
  return {
    id: row.id,
    email: row.email,
    nickname: row.nickname,
    avatarUrl: row.avatarUrl ?? null,
    status: row.status,
    deleteRequestedAt: row.deleteRequestedAt ?? null,
    lastRegion: row.lastRegion ?? null,
    lastRegionUpdatedAt: row.lastRegionUpdatedAt ?? null,
    dietaryAvoidTags: toStringArray(row.dietaryAvoidTags),
    dietaryNote: row.dietaryNote ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toCredentialRecord(
  row: typeof credentials.$inferSelect,
): CredentialRecord {
  return {
    userId: row.userId,
    passwordHash: row.passwordHash,
    failedAttempts: row.failedAttempts,
    lockedUntil: row.lockedUntil ?? null,
    updatedAt: row.updatedAt,
  };
}

function toRefreshRecord(
  row: typeof refreshTokens.$inferSelect,
): RefreshTokenRecord {
  return {
    id: row.id,
    userId: row.userId,
    tokenHash: row.tokenHash,
    deviceName: row.deviceName ?? null,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt ?? null,
    createdAt: row.createdAt,
  };
}

function toFamilyRecord(row: typeof families.$inferSelect): FamilyRecord {
  return {
    id: row.id,
    name: row.name,
    createdBy: row.createdBy,
    deletedAt: row.deletedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toMemberRecord(
  row: typeof familyMembers.$inferSelect,
): FamilyMemberRecord {
  return {
    id: row.id,
    familyId: row.familyId,
    userId: row.userId,
    role: row.role,
    status: row.status,
    joinedAt: row.joinedAt,
    leftAt: row.leftAt ?? null,
    awaySince: row.awaySince ?? null,
  };
}

function toInviteRecord(
  row: typeof inviteCodes.$inferSelect,
): InviteCodeRecord {
  return {
    id: row.id,
    familyId: row.familyId,
    code: row.code,
    createdBy: row.createdBy,
    expiresAt: row.expiresAt,
    maxUses: row.maxUses,
    usedCount: row.usedCount,
    revokedAt: row.revokedAt ?? null,
    createdAt: row.createdAt,
  };
}

/** 统一的 email 规范化（citext 之外的双保险）。 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** v1.8 就餐确认行（status 列容错，非法值按 NOT_DINING 之外的脏数据收敛）。 */
function toMealAttendanceRecord(
  row: typeof mealAttendances.$inferSelect,
): MealAttendanceRecord {
  return {
    id: row.id,
    familyId: row.familyId,
    mealDate: row.mealDate,
    mealType: row.mealType as MealAttendanceRecord['mealType'],
    userId: row.userId,
    status: row.status === 'DINING' ? 'DINING' : 'NOT_DINING',
    expectedServeTime: row.expectedServeTime ?? null,
    updatedAt: row.updatedAt,
  };
}

/** v2.4 餐次计划行（meal_type 由 DB CHECK 约束，这里只做类型收敛）。 */
function toMealSlotSettingRecord(
  row: typeof mealSlotSettings.$inferSelect,
): MealSlotSettingRecord {
  return {
    id: row.id,
    familyId: row.familyId,
    mealDate: row.mealDate,
    mealType: row.mealType as MealSlotSettingRecord['mealType'],
    dineOut: row.dineOut,
    venueName: row.venueName ?? null,
    dineOutNote: row.dineOutNote ?? null,
    guestCount: row.guestCount,
    dineOutSetBy: row.dineOutSetBy ?? null,
    dineOutSetAt: row.dineOutSetAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** v2.4 Wave B 餐桌照片行（meal_type 由 DB CHECK 约束，这里只做类型收敛）。 */
function toMealPhotoRecord(
  row: typeof mealPhotos.$inferSelect,
): MealPhotoRecord {
  return {
    id: row.id,
    familyId: row.familyId,
    mealDate: row.mealDate,
    mealType: row.mealType as MealPhotoRecord['mealType'],
    dishId: row.dishId ?? null,
    uploaderId: row.uploaderId,
    storageKey: row.storageKey,
    caption: row.caption ?? null,
    createdAt: row.createdAt,
  };
}

function toNotificationRecord(
  row: typeof notifications.$inferSelect,
  familyName?: string | null,
): NotificationRecord {
  return {
    id: row.id,
    familyId: row.familyId,
    recipientUserId: row.recipientUserId,
    type: row.type as NotificationRecord['type'],
    title: row.title,
    body: row.body,
    orderId: row.orderId ?? null,
    mealDate: row.mealDate ?? null,
    mealType: (row.mealType as MealAttendanceRecord['mealType'] | null) ?? null,
    payload:
      typeof row.payload === 'object' && row.payload !== null
        ? (row.payload as Record<string, unknown>)
        : {},
    dedupeKey: row.dedupeKey ?? null,
    readAt: row.readAt ?? null,
    createdAt: row.createdAt,
    ...(familyName !== undefined ? { familyName } : {}),
  };
}

/** 通知游标：base64(`createdAtISO|id`)。 */
function encodeNotificationCursor(row: {
  createdAt: Date;
  id: string;
}): string {
  return Buffer.from(`${row.createdAt.toISOString()}|${row.id}`).toString(
    'base64',
  );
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

function toDishRecord(row: typeof dishes.$inferSelect): DishRecord {
  return {
    id: row.id,
    familyId: row.familyId,
    name: row.name,
    coverUrl: row.coverUrl ?? null,
    category: row.category,
    status: row.status,
    prepTimeMinutes: row.prepTimeMinutes ?? null,
    myNotes: row.myNotes ?? null,
    // v2.2：jsonb 历史脏数据统一收敛为合法餐次数组（空值回落午/晚餐）。
    mealTypes: normalizeDishMealTypes(toMealTypesArray(row.mealTypes)),
    externalLinks: row.externalLinks,
    sourceType: row.sourceType,
    successCookCount: row.successCookCount,
    featuredDate: row.featuredDate ?? null,
    featuredNote: row.featuredNote ?? null,
    createdBy: row.createdBy,
    deletedAt: row.deletedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toDishIngredientRecord(
  row: typeof dishIngredients.$inferSelect,
): DishIngredientRecord {
  return {
    id: row.id,
    dishId: row.dishId,
    nameNormalized: row.nameNormalized,
    displayName: row.displayName,
    amount: row.amount ?? null,
    unit: row.unit ?? null,
    unitGroup: row.unitGroup ?? null,
    category: row.category,
    isPantryStaple: row.isPantryStaple,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
  };
}

function toReviewRecord(
  row: typeof cookingReviews.$inferSelect,
): CookingReviewRecord {
  return {
    id: row.id,
    familyId: row.familyId,
    dishId: row.dishId,
    orderId: row.orderId ?? null,
    authorId: row.authorId,
    reaction: row.reaction === 'LIKE' ? 'LIKE' : 'NOTE',
    quickTags: toStringArray(row.quickTags),
    content: row.content,
    rating:
      row.rating === 'EXCELLENT' ||
      row.rating === 'GOOD' ||
      row.rating === 'AVERAGE'
        ? row.rating
        : null,
    isAutoDefault: row.isAutoDefault,
    createdAt: row.createdAt,
  };
}

/** 评价行 + 作者名/角色（列表与详情共用，防 N+1）。 */
function toReviewWithAuthor(r: {
  review: typeof cookingReviews.$inferSelect;
  nickname: string | null;
  userStatus: string | null;
  memberRole: 'CHEF' | 'DINER' | null;
  memberStatus: string | null;
}): CookingReviewWithAuthor {
  return {
    review: toReviewRecord(r.review),
    authorName:
      r.userStatus === 'active' ? (r.nickname ?? '已注销用户') : '已注销用户',
    ...(r.memberStatus === 'active' && r.memberRole
      ? { authorRole: r.memberRole }
      : {}),
  };
}

/** jsonb 列容错：历史脏数据可能不是数组，统一收敛为 string[]。 */
function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string');
}

/** jsonb 列容错：心愿菜历史脏数据统一收敛为 OrderWish[]。 */
function toWishArray(value: unknown): OrderWish[] {
  if (!Array.isArray(value)) return [];
  return value as OrderWish[];
}

/** jsonb 列容错：适用餐次历史脏数据统一收敛为合法 MealType[]（未知值丢弃）。 */
function toMealTypesArray(value: unknown): MealType[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is MealType =>
    MEAL_TYPES.includes(v as MealType),
  );
}

function toMealOrderRecord(
  row: typeof mealOrders.$inferSelect,
): MealOrderRecord {
  return {
    id: row.id,
    familyId: row.familyId,
    mealDate: row.mealDate,
    mealType: row.mealType,
    status: row.status,
    note: row.note ?? null,
    dinersCount: row.dinersCount ?? null,
    expectedServeTime: row.expectedServeTime ?? null,
    tasteTags: toStringArray(row.tasteTags),
    wishRequests: toWishArray(row.wishRequests),
    chefUserId: row.chefUserId ?? null,
    lockedBy: row.lockedBy ?? null,
    lockedAt: row.lockedAt ?? null,
    approvedAt: row.approvedAt ?? null,
    completedAt: row.completedAt ?? null,
    cancelledBy: row.cancelledBy ?? null,
    cancelledAt: row.cancelledAt ?? null,
    cancelReason: row.cancelReason ?? null,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toHandoverRecord(
  row: typeof chefHandoverRequests.$inferSelect,
): HandoverRecord {
  return {
    id: row.id,
    familyId: row.familyId,
    initiatorId: row.initiatorId,
    targetId: row.targetId,
    direction: row.direction,
    status: row.status,
    message: row.message ?? null,
    respondedBy: row.respondedBy ?? null,
    respondedAt: row.respondedAt ?? null,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toOrderItemRecord(
  row: typeof orderItems.$inferSelect,
): OrderItemRecord {
  return {
    id: row.id,
    orderId: row.orderId,
    familyId: row.familyId,
    requesterId: row.requesterId,
    dishId: row.dishId,
    dishName: row.dishName,
    quantity: row.quantity,
    remark: row.remark ?? null,
    status: row.status,
    rejectReason: row.rejectReason ?? null,
    adjustment: row.adjustment,
    decidedBy: row.decidedBy ?? null,
    decidedAt: row.decidedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toShoppingRecord(
  row: typeof shoppingListItems.$inferSelect,
): ShoppingListRecord {
  return {
    id: row.id,
    orderId: row.orderId,
    familyId: row.familyId,
    nameNormalized: row.nameNormalized,
    displayText: row.displayText,
    displayParts: row.displayParts,
    totalAmount: row.totalAmount ?? null,
    unit: row.unit ?? null,
    unitGroup: row.unitGroup as ShoppingListRecord['unitGroup'],
    category: row.category,
    isPantryStaple: row.isPantryStaple,
    isManual: row.isManual,
    sources: row.sources,
    isBought: row.isBought,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function createDrizzleRepositories(db: DrizzleDb): Repositories {
  const usersRepo: UserRepository = {
    async findById(id) {
      const [row] = await db
        .select()
        .from(users)
        .where(eq(users.id, id))
        .limit(1);
      return row ? toUserRecord(row) : null;
    },
    async findByEmail(email) {
      const [row] = await db
        .select()
        .from(users)
        .where(eq(users.email, normalizeEmail(email)))
        .limit(1);
      return row ? toUserRecord(row) : null;
    },
    async create(input) {
      const [row] = await db
        .insert(users)
        .values({
          email: normalizeEmail(input.email),
          nickname: input.nickname,
          avatarUrl: input.avatarUrl ?? null,
        })
        .returning();
      if (!row) throw new Error('users.create 未返回行');
      return toUserRecord(row);
    },
    async updateProfile(id, patch) {
      const [row] = await db
        .update(users)
        .set({
          ...(patch.nickname !== undefined ? { nickname: patch.nickname } : {}),
          ...(patch.avatarUrl !== undefined
            ? { avatarUrl: patch.avatarUrl }
            : {}),
          updatedAt: now(),
        })
        .where(eq(users.id, id))
        .returning();
      if (!row) throw new Error('users.updateProfile 目标不存在');
      return toUserRecord(row);
    },
    async setDeleteRequestedAt(id, at) {
      await db
        .update(users)
        .set({ deleteRequestedAt: at, updatedAt: now() })
        .where(eq(users.id, id));
    },
    async anonymize(id, input) {
      await db
        .update(users)
        .set({
          email: normalizeEmail(input.email),
          nickname: input.nickname,
          avatarUrl: null,
          status: 'deleted',
          deleteRequestedAt: null,
          // v2.3 合规：注销即清除城市轨迹，不留任何位置残留。
          lastRegion: null,
          lastRegionUpdatedAt: null,
          // v2.4 合规：忌口属于健康相关偏好，注销即清空。
          dietaryAvoidTags: [],
          dietaryNote: null,
          updatedAt: now(),
        })
        .where(eq(users.id, id));
    },
    async updateLastRegion(id, input) {
      await db
        .update(users)
        .set({
          lastRegion: input.lastRegion,
          lastRegionUpdatedAt: input.lastRegionUpdatedAt,
          updatedAt: now(),
        })
        .where(eq(users.id, id));
    },
    async updateDietaryProfile(id, input) {
      const [row] = await db
        .update(users)
        .set({
          dietaryAvoidTags: input.dietaryAvoidTags,
          dietaryNote: input.dietaryNote,
          updatedAt: now(),
        })
        .where(eq(users.id, id))
        .returning();
      if (!row) throw new Error('users.updateDietaryProfile 目标不存在');
      return toUserRecord(row);
    },
    async listDueForPurge(cutoff) {
      const rows = await db
        .select()
        .from(users)
        .where(
          and(
            eq(users.status, 'active'),
            isNotNull(users.deleteRequestedAt),
            lte(users.deleteRequestedAt, cutoff),
          ),
        );
      return rows.map(toUserRecord);
    },
  };

  const credentialsRepo = {
    async findByUserId(userId: string) {
      const [row] = await db
        .select()
        .from(credentials)
        .where(eq(credentials.userId, userId))
        .limit(1);
      return row ? toCredentialRecord(row) : null;
    },
    async create(input: { userId: string; passwordHash: string }) {
      await db
        .insert(credentials)
        .values({
          userId: input.userId,
          passwordHash: input.passwordHash,
        })
        .onConflictDoUpdate({
          target: credentials.userId,
          set: {
            passwordHash: input.passwordHash,
            failedAttempts: 0,
            lockedUntil: null,
            updatedAt: now(),
          },
        });
    },
    async updateSecurityState(
      userId: string,
      patch: { failedAttempts: number; lockedUntil: Date | null },
    ) {
      await db
        .update(credentials)
        .set({
          failedAttempts: patch.failedAttempts,
          lockedUntil: patch.lockedUntil,
          updatedAt: now(),
        })
        .where(eq(credentials.userId, userId));
    },
    async updatePassword(userId: string, passwordHash: string) {
      await db
        .update(credentials)
        .set({
          passwordHash,
          failedAttempts: 0,
          lockedUntil: null,
          updatedAt: now(),
        })
        .where(eq(credentials.userId, userId));
    },
    async deleteByUserId(userId: string) {
      await db.delete(credentials).where(eq(credentials.userId, userId));
    },
  };

  const externalIdentitiesRepo: ExternalIdentityRepository = {
    async findByProviderUserId(provider, providerUserId) {
      const [row] = await db
        .select()
        .from(externalIdentities)
        .where(
          and(
            eq(externalIdentities.provider, provider),
            eq(externalIdentities.providerUserId, providerUserId),
          ),
        )
        .limit(1);
      return row
        ? {
            id: row.id,
            userId: row.userId,
            provider: row.provider,
            providerUserId: row.providerUserId,
            rawProfile: row.rawProfile,
            createdAt: row.createdAt,
          }
        : null;
    },
    async create(input) {
      const [row] = await db
        .insert(externalIdentities)
        .values({
          userId: input.userId,
          provider: input.provider,
          providerUserId: input.providerUserId,
          rawProfile: input.rawProfile ?? null,
        })
        .returning();
      if (!row) throw new Error('external_identities.create 未返回行');
      return {
        id: row.id,
        userId: row.userId,
        provider: row.provider,
        providerUserId: row.providerUserId,
        rawProfile: row.rawProfile,
        createdAt: row.createdAt,
      };
    },
    async deleteAllForUser(userId) {
      await db
        .delete(externalIdentities)
        .where(eq(externalIdentities.userId, userId));
    },
  };

  const refreshTokensRepo: RefreshTokenRepository = {
    async create(input) {
      const [row] = await db
        .insert(refreshTokens)
        .values({
          ...(input.id ? { id: input.id } : {}),
          userId: input.userId,
          tokenHash: input.tokenHash,
          deviceName: input.deviceName,
          expiresAt: input.expiresAt,
        })
        .returning();
      if (!row) throw new Error('refresh_tokens.create 未返回行');
      return toRefreshRecord(row);
    },
    async findByHash(tokenHash) {
      const [row] = await db
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.tokenHash, tokenHash))
        .limit(1);
      return row ? toRefreshRecord(row) : null;
    },
    async revokeIfActive(id, at) {
      const rows = await db
        .update(refreshTokens)
        .set({ revokedAt: at })
        .where(and(eq(refreshTokens.id, id), isNull(refreshTokens.revokedAt)))
        .returning({ id: refreshTokens.id });
      return rows.length > 0;
    },
    async revokeAllForUser(userId, at) {
      const rows = await db
        .update(refreshTokens)
        .set({ revokedAt: at })
        .where(
          and(
            eq(refreshTokens.userId, userId),
            isNull(refreshTokens.revokedAt),
          ),
        )
        .returning({ id: refreshTokens.id });
      return rows.length;
    },
    async deleteAllForUser(userId) {
      await db.delete(refreshTokens).where(eq(refreshTokens.userId, userId));
    },
  };

  const devicePushTokensRepo: DevicePushTokenRepository = {
    async deleteAllForUser(userId) {
      await db
        .delete(devicePushTokens)
        .where(eq(devicePushTokens.userId, userId));
    },
    async upsert(input) {
      const [row] = await db
        .insert(devicePushTokens)
        .values({
          userId: input.userId,
          deviceId: input.deviceId,
          provider: input.provider,
          token: input.token,
          platform: input.platform,
        })
        .onConflictDoUpdate({
          target: [devicePushTokens.userId, devicePushTokens.deviceId],
          set: {
            provider: input.provider,
            token: input.token,
            platform: input.platform,
            updatedAt: now(),
          },
        })
        .returning();
      if (!row) throw new Error('device_push_tokens.upsert 未返回行');
      return {
        id: row.id,
        userId: row.userId,
        deviceId: row.deviceId,
        provider: row.provider,
        token: row.token,
        platform: row.platform as DevicePushTokenRecord['platform'],
        updatedAt: row.updatedAt,
      };
    },
  };

  const familiesRepo: FamilyRepository = {
    async findById(id) {
      const [row] = await db
        .select()
        .from(families)
        .where(eq(families.id, id))
        .limit(1);
      return row ? toFamilyRecord(row) : null;
    },
    async lockForUpdate(familyId) {
      const rows = await db.execute<{ id: string }>(
        sql`SELECT id FROM ${families} WHERE id = ${familyId} FOR UPDATE`,
      );
      const first = rows.rows[0];
      return first ? { id: first.id } : null;
    },
    async createWithOwner(input) {
      return db.transaction(async (tx) => {
        const t = tx as unknown as DrizzleDb;
        const [family] = await t
          .insert(families)
          .values({ name: input.name, createdBy: input.ownerId })
          .returning();
        if (!family) throw new Error('families.createWithOwner 未返回行');
        await t.insert(familyMembers).values({
          familyId: family.id,
          userId: input.ownerId,
          role: 'CHEF',
          status: 'active',
        });
        return toFamilyRecord(family);
      });
    },
    async listActiveForUser(userId) {
      const rows = await db
        .select({
          family: families,
          role: familyMembers.role,
          status: familyMembers.status,
          joinedAt: familyMembers.joinedAt,
          memberCount: sql<number>`(
            SELECT count(*)::int FROM ${familyMembers} fm2
            WHERE fm2.family_id = ${families.id} AND fm2.status = 'active'
          )`,
        })
        .from(familyMembers)
        .innerJoin(families, eq(familyMembers.familyId, families.id))
        .where(
          and(
            eq(familyMembers.userId, userId),
            eq(familyMembers.status, 'active'),
            isNull(families.deletedAt),
          ),
        )
        .orderBy(asc(familyMembers.joinedAt));
      return rows.map((r) => ({
        family: toFamilyRecord(r.family),
        role: r.role,
        status: r.status,
        joinedAt: r.joinedAt,
        memberCount: Number(r.memberCount),
      }));
    },
    async setDormant(id, at) {
      await db
        .update(families)
        .set({ deletedAt: at, updatedAt: now() })
        .where(eq(families.id, id));
    },
    async transferOwnership(id, newOwnerId) {
      await db
        .update(families)
        .set({ createdBy: newOwnerId, updatedAt: now() })
        .where(eq(families.id, id));
    },
  };

  const familyMembersRepo: FamilyMemberRepository = {
    async findMembership(familyId, userId) {
      const [row] = await db
        .select()
        .from(familyMembers)
        .where(
          and(
            eq(familyMembers.familyId, familyId),
            eq(familyMembers.userId, userId),
          ),
        )
        .limit(1);
      return row ? toMemberRecord(row) : null;
    },
    async listActive(familyId) {
      const rows = await db
        .select({
          member: familyMembers,
          user: {
            id: users.id,
            nickname: users.nickname,
            avatarUrl: users.avatarUrl,
            status: users.status,
            lastRegion: users.lastRegion,
            dietaryAvoidTags: users.dietaryAvoidTags,
            dietaryNote: users.dietaryNote,
          },
        })
        .from(familyMembers)
        .innerJoin(users, eq(familyMembers.userId, users.id))
        .where(
          and(
            eq(familyMembers.familyId, familyId),
            eq(familyMembers.status, 'active'),
          ),
        )
        .orderBy(asc(familyMembers.joinedAt));
      return rows.map<MemberWithUser>((r) => ({
        membership: toMemberRecord(r.member),
        user: {
          id: r.user.id,
          nickname: r.user.nickname,
          avatarUrl: r.user.avatarUrl ?? null,
          status: r.user.status,
          lastRegion: r.user.lastRegion ?? null,
          dietaryAvoidTags: toStringArray(r.user.dietaryAvoidTags),
          dietaryNote: r.user.dietaryNote ?? null,
        },
      }));
    },
    async countActive(familyId) {
      const [row] = await db
        .select({ value: count() })
        .from(familyMembers)
        .where(
          and(
            eq(familyMembers.familyId, familyId),
            eq(familyMembers.status, 'active'),
          ),
        );
      return Number(row?.value ?? 0);
    },
    async addOrReactivate(input) {
      const [row] = await db
        .insert(familyMembers)
        .values({
          familyId: input.familyId,
          userId: input.userId,
          role: input.role,
          status: 'active',
        })
        .onConflictDoUpdate({
          target: [familyMembers.familyId, familyMembers.userId],
          set: {
            role: input.role,
            status: 'active',
            leftAt: null,
            joinedAt: now(),
            // 重新加入 = 新的异地区间起点，交由 RegionService 重算。
            awaySince: null,
          },
        })
        .returning();
      if (!row) throw new Error('family_members.addOrReactivate 未返回行');
      return toMemberRecord(row);
    },
    async setRole(familyId, userId, role) {
      await db
        .update(familyMembers)
        .set({ role })
        .where(
          and(
            eq(familyMembers.familyId, familyId),
            eq(familyMembers.userId, userId),
          ),
        );
    },
    async setLeft(familyId, userId, at) {
      await db
        .update(familyMembers)
        .set({ status: 'left', leftAt: at })
        .where(
          and(
            eq(familyMembers.familyId, familyId),
            eq(familyMembers.userId, userId),
          ),
        );
    },
    async demoteChef(familyId, userId) {
      const rows = await db
        .update(familyMembers)
        .set({ role: 'DINER' })
        .where(
          and(
            eq(familyMembers.familyId, familyId),
            eq(familyMembers.userId, userId),
            eq(familyMembers.role, 'CHEF'),
            eq(familyMembers.status, 'active'),
          ),
        )
        .returning({ id: familyMembers.id });
      return rows.length > 0;
    },
    async promoteToChef(familyId, userId) {
      try {
        const rows = await db
          .update(familyMembers)
          .set({ role: 'CHEF' })
          .where(
            and(
              eq(familyMembers.familyId, familyId),
              eq(familyMembers.userId, userId),
              eq(familyMembers.role, 'DINER'),
              eq(familyMembers.status, 'active'),
            ),
          )
          .returning({ id: familyMembers.id });
        return rows.length > 0;
      } catch (err) {
        // 撞 uq_family_single_chef（未先降级原厨师）→ 交给服务层转 E2011。
        throw mapUniqueViolation(err);
      }
    },
    async findActiveChef(familyId) {
      const [row] = await db
        .select({
          member: familyMembers,
          user: {
            id: users.id,
            nickname: users.nickname,
            avatarUrl: users.avatarUrl,
            status: users.status,
            lastRegion: users.lastRegion,
            dietaryAvoidTags: users.dietaryAvoidTags,
            dietaryNote: users.dietaryNote,
          },
        })
        .from(familyMembers)
        .innerJoin(users, eq(familyMembers.userId, users.id))
        .where(
          and(
            eq(familyMembers.familyId, familyId),
            eq(familyMembers.role, 'CHEF'),
            eq(familyMembers.status, 'active'),
          ),
        )
        .limit(1);
      if (!row) return null;
      return {
        membership: toMemberRecord(row.member),
        user: {
          id: row.user.id,
          nickname: row.user.nickname,
          avatarUrl: row.user.avatarUrl ?? null,
          status: row.user.status,
          lastRegion: row.user.lastRegion ?? null,
          dietaryAvoidTags: toStringArray(row.user.dietaryAvoidTags),
          dietaryNote: row.user.dietaryNote ?? null,
        },
      };
    },
    async setAwaySince(familyId, userId, awaySince) {
      await db
        .update(familyMembers)
        .set({ awaySince })
        .where(
          and(
            eq(familyMembers.familyId, familyId),
            eq(familyMembers.userId, userId),
          ),
        );
    },
    async lockActiveChefForShare(familyId) {
      const rows = await db.execute<{
        member_id: string;
        family_id: string;
        user_id: string;
        role: 'CHEF' | 'DINER';
        status: 'active' | 'left';
        joined_at: Date;
        left_at: Date | null;
        away_since: Date | null;
        nickname: string;
        avatar_url: string | null;
        user_status: 'active' | 'deleted';
        last_region: string | null;
        dietary_avoid_tags: unknown;
        dietary_note: string | null;
      }>(sql`
        SELECT m.id AS member_id, m.family_id, m.user_id, m.role, m.status,
               m.joined_at, m.left_at, m.away_since,
               u.nickname, u.avatar_url, u.last_region,
               u.dietary_avoid_tags, u.dietary_note,
               u.status AS user_status
          FROM ${familyMembers} m
          JOIN ${users} u ON u.id = m.user_id
         WHERE m.family_id = ${familyId}
           AND m.role = 'CHEF' AND m.status = 'active'
         FOR SHARE OF m
      `);
      const row = rows.rows[0];
      if (!row) return null;
      return {
        membership: {
          id: row.member_id,
          familyId: row.family_id,
          userId: row.user_id,
          role: row.role,
          status: row.status,
          joinedAt: new Date(row.joined_at),
          leftAt: row.left_at ? new Date(row.left_at) : null,
          awaySince: row.away_since ? new Date(row.away_since) : null,
        },
        user: {
          id: row.user_id,
          nickname: row.nickname,
          avatarUrl: row.avatar_url,
          status: row.user_status,
          lastRegion: row.last_region ?? null,
          dietaryAvoidTags: toStringArray(row.dietary_avoid_tags),
          dietaryNote: row.dietary_note ?? null,
        },
      };
    },
  };

  const chefHandoversRepo: ChefHandoverRepository = {
    async findByIdForUpdate(familyId, id) {
      const [row] = await db
        .select()
        .from(chefHandoverRequests)
        .where(
          and(
            eq(chefHandoverRequests.familyId, familyId),
            eq(chefHandoverRequests.id, id),
          ),
        )
        .limit(1)
        .for('update');
      return row ? toHandoverRecord(row) : null;
    },
    async findPending(familyId) {
      const [row] = await db
        .select()
        .from(chefHandoverRequests)
        .where(
          and(
            eq(chefHandoverRequests.familyId, familyId),
            eq(chefHandoverRequests.status, 'PENDING'),
          ),
        )
        .limit(1);
      return row ? toHandoverRecord(row) : null;
    },
    async expireStalePending(familyId, at) {
      const rows = await db
        .update(chefHandoverRequests)
        .set({
          status: 'EXPIRED',
          respondedAt: at,
          respondedBy: sql`${chefHandoverRequests.initiatorId}`,
          updatedAt: at,
        })
        .where(
          and(
            eq(chefHandoverRequests.familyId, familyId),
            eq(chefHandoverRequests.status, 'PENDING'),
            lte(chefHandoverRequests.expiresAt, at),
          ),
        )
        .returning({ id: chefHandoverRequests.id });
      return rows.length;
    },
    async list(familyId, opts) {
      const conditions = [eq(chefHandoverRequests.familyId, familyId)];
      if (opts.status) {
        conditions.push(eq(chefHandoverRequests.status, opts.status));
      }
      const rows = await db
        .select()
        .from(chefHandoverRequests)
        .where(and(...conditions))
        .orderBy(desc(chefHandoverRequests.createdAt))
        .limit(opts.limit);
      return rows.map(toHandoverRecord);
    },
    async create(input) {
      try {
        const [row] = await db
          .insert(chefHandoverRequests)
          .values({
            familyId: input.familyId,
            initiatorId: input.initiatorId,
            targetId: input.targetId,
            direction: input.direction,
            message: input.message,
            expiresAt: input.expiresAt,
          })
          .returning();
        if (!row) throw new Error('chef_handover_requests.create 未返回行');
        return toHandoverRecord(row);
      } catch (err) {
        throw mapUniqueViolation(err);
      }
    },
    async transition(id, from, to, actorId, at) {
      const [row] = await db
        .update(chefHandoverRequests)
        .set({
          status: to,
          respondedBy: actorId,
          respondedAt: at,
          updatedAt: at,
        })
        .where(
          and(
            eq(chefHandoverRequests.id, id),
            eq(chefHandoverRequests.status, from),
          ),
        )
        .returning();
      return row ? toHandoverRecord(row) : null;
    },
    async cancelPendingForUser(familyId, userId, at) {
      const rows = await db
        .update(chefHandoverRequests)
        .set({
          status: 'CANCELLED',
          respondedBy: userId,
          respondedAt: at,
          updatedAt: at,
        })
        .where(
          and(
            eq(chefHandoverRequests.familyId, familyId),
            eq(chefHandoverRequests.status, 'PENDING'),
            or(
              eq(chefHandoverRequests.initiatorId, userId),
              eq(chefHandoverRequests.targetId, userId),
            ),
          ),
        )
        .returning({ id: chefHandoverRequests.id });
      return rows.length;
    },
  };

  const inviteCodesRepo: InviteCodeRepository = {
    async create(input) {
      const [row] = await db
        .insert(inviteCodes)
        .values({
          familyId: input.familyId,
          code: input.code,
          createdBy: input.createdBy,
          expiresAt: input.expiresAt,
          maxUses: input.maxUses,
        })
        .returning();
      if (!row) throw new Error('invite_codes.create 未返回行');
      return toInviteRecord(row);
    },
    async findByCode(code) {
      const [row] = await db
        .select()
        .from(inviteCodes)
        .where(eq(inviteCodes.code, code))
        .limit(1);
      return row ? toInviteRecord(row) : null;
    },
    async revokeActiveForFamily(familyId, at) {
      const rows = await db
        .update(inviteCodes)
        .set({ revokedAt: at })
        .where(
          and(
            eq(inviteCodes.familyId, familyId),
            isNull(inviteCodes.revokedAt),
          ),
        )
        .returning({ id: inviteCodes.id });
      return rows.length;
    },
    async consumeUse(id) {
      const rows = await db
        .update(inviteCodes)
        .set({ usedCount: sql`${inviteCodes.usedCount} + 1` })
        .where(
          and(
            eq(inviteCodes.id, id),
            isNull(inviteCodes.revokedAt),
            sql`${inviteCodes.usedCount} < ${inviteCodes.maxUses}`,
            sql`${inviteCodes.expiresAt} > now()`,
          ),
        )
        .returning({ id: inviteCodes.id });
      return rows.length > 0;
    },
  };

  const deleteAuditRepo: DeleteAuditRepository = {
    async append(input) {
      await db.insert(deleteAuditLogs).values({
        userId: input.userId,
        action: input.action,
        reasonCode: input.reasonCode ?? null,
        metadata: input.metadata ?? {},
      });
    },
  };

  const dishesRepo: DishRepository = {
    async findByIdInFamily(familyId, dishId) {
      const [row] = await db
        .select()
        .from(dishes)
        .where(
          and(
            eq(dishes.familyId, familyId),
            eq(dishes.id, dishId),
            isNull(dishes.deletedAt),
          ),
        )
        .limit(1);
      return row ? toDishRecord(row) : null;
    },
    async findByIdsInFamily(familyId, dishIds) {
      if (dishIds.length === 0) return [];
      // 历史订单仍需展示封面：这里不排除已软删除的菜品。
      const rows = await db
        .select()
        .from(dishes)
        .where(
          and(eq(dishes.familyId, familyId), inArray(dishes.id, dishIds)),
        );
      return rows.map(toDishRecord);
    },
    async list(familyId, filters) {
      const conditions = [
        eq(dishes.familyId, familyId),
        isNull(dishes.deletedAt),
      ];
      if (filters.createdBy !== undefined) {
        conditions.push(eq(dishes.createdBy, filters.createdBy));
      }
      if (filters.category) conditions.push(eq(dishes.category, filters.category));
      if (filters.status) conditions.push(eq(dishes.status, filters.status));
      if (filters.mealType) {
        // jsonb 数组包含：命中该餐次的菜品（早/午/晚各自独立筛选）。
        conditions.push(
          sql`${dishes.mealTypes} @> ${JSON.stringify([filters.mealType])}::jsonb`,
        );
      }
      const q = filters.q?.trim();
      if (q) {
        const like = `%${q.toLowerCase()}%`;
        const matching = db
          .select({ dishId: dishIngredients.dishId })
          .from(dishIngredients)
          .where(
            or(
              sql`${dishIngredients.nameNormalized} LIKE ${like}`,
              sql`lower(${dishIngredients.displayName}) LIKE ${like}`,
            ),
          );
        conditions.push(
          or(
            sql`lower(${dishes.name}) LIKE ${like}`,
            inArray(dishes.id, matching),
          )!,
        );
      }
      const where = and(...conditions);
      const [totalRow] = await db
        .select({ value: count() })
        .from(dishes)
        .where(where);
      const rows = await db
        .select()
        .from(dishes)
        .where(where)
        .orderBy(
          ...(filters.featuredToday !== undefined
            ? [
                sql`CASE WHEN ${dishes.featuredDate} = ${filters.featuredToday} THEN 0 ELSE 1 END`,
              ]
            : []),
          desc(dishes.updatedAt),
        )
        .limit(filters.pageSize)
        .offset((filters.page - 1) * filters.pageSize);
      return { rows: rows.map(toDishRecord), total: Number(totalRow?.value ?? 0) };
    },
    async create(input) {
      const [row] = await db
        .insert(dishes)
        .values({
          familyId: input.familyId,
          name: input.name,
          coverUrl: input.coverUrl,
          category: input.category,
          status: input.status,
          prepTimeMinutes: input.prepTimeMinutes,
          myNotes: input.myNotes,
          mealTypes: normalizeDishMealTypes(input.mealTypes),
          externalLinks: input.externalLinks ?? [],
          createdBy: input.createdBy,
        })
        .returning();
      if (!row) throw new Error('dishes.create 未返回行');
      return toDishRecord(row);
    },
    async update(familyId, dishId, patch) {
      const [row] = await db
        .update(dishes)
        .set({
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.coverUrl !== undefined ? { coverUrl: patch.coverUrl } : {}),
          ...(patch.category !== undefined ? { category: patch.category } : {}),
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          ...(patch.prepTimeMinutes !== undefined
            ? { prepTimeMinutes: patch.prepTimeMinutes }
            : {}),
          ...(patch.myNotes !== undefined ? { myNotes: patch.myNotes } : {}),
          ...(patch.mealTypes !== undefined
            ? { mealTypes: normalizeDishMealTypes(patch.mealTypes) }
            : {}),
          ...(patch.externalLinks !== undefined
            ? { externalLinks: patch.externalLinks }
            : {}),
          updatedAt: now(),
        })
        .where(
          and(
            eq(dishes.familyId, familyId),
            eq(dishes.id, dishId),
            isNull(dishes.deletedAt),
          ),
        )
        .returning();
      return row ? toDishRecord(row) : null;
    },
    async softDelete(familyId, dishId, at) {
      const rows = await db
        .update(dishes)
        .set({ deletedAt: at, updatedAt: at })
        .where(
          and(
            eq(dishes.familyId, familyId),
            eq(dishes.id, dishId),
            isNull(dishes.deletedAt),
          ),
        )
        .returning({ id: dishes.id });
      return rows.length > 0;
    },
    async incrementCookCount(familyId, dishId) {
      await db
        .update(dishes)
        .set({
          successCookCount: sql`${dishes.successCookCount} + 1`,
          updatedAt: now(),
        })
        .where(and(eq(dishes.familyId, familyId), eq(dishes.id, dishId)));
    },
    async appendNote(familyId, dishId, note) {
      await db
        .update(dishes)
        .set({
          myNotes: sql`CASE WHEN ${dishes.myNotes} IS NULL OR ${dishes.myNotes} = '' THEN ${note} ELSE ${note} || E'\n' || ${dishes.myNotes} END`,
          updatedAt: now(),
        })
        .where(and(eq(dishes.familyId, familyId), eq(dishes.id, dishId)));
    },
    async setFeatured(familyId, dishId, input) {
      const [row] = await db
        .update(dishes)
        .set({
          featuredDate: input.featuredDate,
          // 取消推荐必须与日期成对清空（DB CHECK 兜底）。
          featuredNote:
            input.featuredDate === null ? null : input.featuredNote,
          updatedAt: now(),
        })
        .where(
          and(
            eq(dishes.familyId, familyId),
            eq(dishes.id, dishId),
            isNull(dishes.deletedAt),
          ),
        )
        .returning();
      return row ? toDishRecord(row) : null;
    },
    async clearCoverByUrl(familyId, coverUrl) {
      const rows = await db
        .update(dishes)
        .set({ coverUrl: null, updatedAt: now() })
        .where(
          and(eq(dishes.familyId, familyId), eq(dishes.coverUrl, coverUrl)),
        )
        .returning({ id: dishes.id });
      return rows.length;
    },
    async listAuthorNames(familyId) {
      const rows = await db
        .select({
          creatorId: dishes.createdBy,
          nickname: users.nickname,
          status: users.status,
        })
        .from(dishes)
        .innerJoin(users, eq(dishes.createdBy, users.id))
        .where(eq(dishes.familyId, familyId));
      const map = new Map<string, string>();
      for (const r of rows) {
        map.set(
          r.creatorId,
          r.status === 'active' ? r.nickname : '已注销用户',
        );
      }
      return map;
    },
  };

  const dishIngredientsRepo: DishIngredientRepository = {
    async listForDish(dishId) {
      const rows = await db
        .select()
        .from(dishIngredients)
        .where(eq(dishIngredients.dishId, dishId))
        .orderBy(asc(dishIngredients.sortOrder));
      return rows.map(toDishIngredientRecord);
    },
    async replaceForDish(dishId, rows) {
      await db.delete(dishIngredients).where(eq(dishIngredients.dishId, dishId));
      if (rows.length === 0) return [];
      const inserted = await db
        .insert(dishIngredients)
        .values(
          rows.map((r) => ({
            dishId,
            nameNormalized: r.nameNormalized,
            displayName: r.displayName,
            amount: r.amount,
            unit: r.unit,
            unitGroup: r.unitGroup,
            category: r.category,
            isPantryStaple: r.isPantryStaple,
            sortOrder: r.sortOrder,
          })),
        )
        .returning();
      return inserted.map(toDishIngredientRecord);
    },
    async listForFamily(familyId) {
      const rows = await db
        .select({ ingredient: dishIngredients })
        .from(dishIngredients)
        .innerJoin(dishes, eq(dishIngredients.dishId, dishes.id))
        .where(and(eq(dishes.familyId, familyId), isNull(dishes.deletedAt)));
      return rows.map((r) => toDishIngredientRecord(r.ingredient));
    },
  };

  const cookingReviewsRepo: CookingReviewRepository = {
    async listForDish(familyId, dishId, limit) {
      const query = db
        .select({
          review: cookingReviews,
          nickname: users.nickname,
          userStatus: users.status,
          memberRole: familyMembers.role,
          memberStatus: familyMembers.status,
        })
        .from(cookingReviews)
        .leftJoin(users, eq(cookingReviews.authorId, users.id))
        .leftJoin(
          familyMembers,
          and(
            eq(familyMembers.familyId, cookingReviews.familyId),
            eq(familyMembers.userId, cookingReviews.authorId),
          ),
        )
        .where(
          and(
            eq(cookingReviews.familyId, familyId),
            eq(cookingReviews.dishId, dishId),
          ),
        )
        .orderBy(desc(cookingReviews.createdAt));
      const rows = limit ? await query.limit(limit) : await query;
      return rows.map<CookingReviewWithAuthor>(toReviewWithAuthor);
    },
    async listForOrders(familyId, orderIds) {
      if (orderIds.length === 0) return [];
      const rows = await db
        .select({
          review: cookingReviews,
          nickname: users.nickname,
          userStatus: users.status,
          memberRole: familyMembers.role,
          memberStatus: familyMembers.status,
        })
        .from(cookingReviews)
        .leftJoin(users, eq(cookingReviews.authorId, users.id))
        .leftJoin(
          familyMembers,
          and(
            eq(familyMembers.familyId, cookingReviews.familyId),
            eq(familyMembers.userId, cookingReviews.authorId),
          ),
        )
        .where(
          and(
            eq(cookingReviews.familyId, familyId),
            inArray(cookingReviews.orderId, orderIds),
          ),
        )
        .orderBy(asc(cookingReviews.createdAt));
      return rows.map<CookingReviewWithAuthor>(toReviewWithAuthor);
    },
    async hasRating(input) {
      const [row] = await db
        .select({ id: cookingReviews.id })
        .from(cookingReviews)
        .where(
          and(
            eq(cookingReviews.orderId, input.orderId),
            eq(cookingReviews.dishId, input.dishId),
            eq(cookingReviews.authorId, input.authorId),
            isNotNull(cookingReviews.rating),
          ),
        )
        .limit(1);
      return Boolean(row);
    },
    async create(input) {
      try {
        const [row] = await db
          .insert(cookingReviews)
          .values({
            familyId: input.familyId,
            dishId: input.dishId,
            orderId: input.orderId,
            authorId: input.authorId,
            reaction: input.reaction ?? 'NOTE',
            quickTags: input.quickTags ?? [],
            content: input.content,
            rating: input.rating ?? null,
            isAutoDefault: input.isAutoDefault ?? false,
          })
          .returning();
        if (!row) throw new Error('cooking_reviews.create 未返回行');
        return toReviewRecord(row);
      } catch (err) {
        throw mapUniqueViolation(err);
      }
    },
    async countLikesByDishIds(familyId, dishIds) {
      const result = new Map<string, number>();
      if (dishIds.length === 0) return result;
      // v1.5：三档评价以 EXCELLENT 计赞；rating IS NULL 的历史笔记仍按 LIKE 计。
      const rows = await db
        .select({
          dishId: cookingReviews.dishId,
          value: count(),
        })
        .from(cookingReviews)
        .where(
          and(
            eq(cookingReviews.familyId, familyId),
            inArray(cookingReviews.dishId, dishIds),
            or(
              eq(cookingReviews.rating, 'EXCELLENT'),
              and(
                isNull(cookingReviews.rating),
                eq(cookingReviews.reaction, 'LIKE'),
              ),
            ),
          ),
        )
        .groupBy(cookingReviews.dishId);
      for (const row of rows) {
        result.set(row.dishId, Number(row.value));
      }
      return result;
    },
    async countRatingsByDishIds(familyId, dishIds) {
      const result = new Map<string, Map<ReviewRating, number>>();
      if (dishIds.length === 0) return result;
      const rows = await db
        .select({
          dishId: cookingReviews.dishId,
          rating: cookingReviews.rating,
          value: count(),
        })
        .from(cookingReviews)
        .where(
          and(
            eq(cookingReviews.familyId, familyId),
            inArray(cookingReviews.dishId, dishIds),
            isNotNull(cookingReviews.rating),
          ),
        )
        .groupBy(cookingReviews.dishId, cookingReviews.rating);
      for (const row of rows) {
        const rating = row.rating as ReviewRating | null;
        if (!rating) continue;
        const bucket = result.get(row.dishId) ?? new Map<ReviewRating, number>();
        bucket.set(rating, Number(row.value));
        result.set(row.dishId, bucket);
      }
      return result;
    },
  };

  const mealAttendancesRepo: MealAttendanceRepository = {
    async listByDate(familyId, mealDate) {
      const rows = await db
        .select()
        .from(mealAttendances)
        .where(
          and(
            eq(mealAttendances.familyId, familyId),
            eq(mealAttendances.mealDate, mealDate),
          ),
        );
      return rows.map(toMealAttendanceRecord);
    },
    async listBySlot(familyId, mealDate, mealType) {
      const rows = await db
        .select()
        .from(mealAttendances)
        .where(
          and(
            eq(mealAttendances.familyId, familyId),
            eq(mealAttendances.mealDate, mealDate),
            eq(mealAttendances.mealType, mealType),
          ),
        );
      return rows.map(toMealAttendanceRecord);
    },
    async findBySlotAndUser(familyId, mealDate, mealType, userId) {
      const [row] = await db
        .select()
        .from(mealAttendances)
        .where(
          and(
            eq(mealAttendances.familyId, familyId),
            eq(mealAttendances.mealDate, mealDate),
            eq(mealAttendances.mealType, mealType),
            eq(mealAttendances.userId, userId),
          ),
        )
        .limit(1);
      return row ? toMealAttendanceRecord(row) : null;
    },
    async upsert(input) {
      const [row] = await db
        .insert(mealAttendances)
        .values({
          familyId: input.familyId,
          mealDate: input.mealDate,
          mealType: input.mealType,
          userId: input.userId,
          status: input.status,
          expectedServeTime: input.expectedServeTime ?? null,
          updatedAt: input.now,
        })
        .onConflictDoUpdate({
          target: [
            mealAttendances.familyId,
            mealAttendances.mealDate,
            mealAttendances.mealType,
            mealAttendances.userId,
          ],
          set: {
            status: input.status,
            // undefined → 保留原列（只在状态切换时不动期望）；null/值 → 覆盖。
            ...(input.expectedServeTime !== undefined
              ? { expectedServeTime: input.expectedServeTime }
              : {}),
            updatedAt: input.now,
          },
        })
        .returning();
      if (!row) throw new Error('meal_attendances.upsert 未返回行');
      return toMealAttendanceRecord(row);
    },
    async updateExpectedServeTime(input) {
      const [row] = await db
        .update(mealAttendances)
        .set({
          expectedServeTime: input.expectedServeTime,
          updatedAt: input.now,
        })
        .where(
          and(
            eq(mealAttendances.familyId, input.familyId),
            eq(mealAttendances.mealDate, input.mealDate),
            eq(mealAttendances.mealType, input.mealType),
            eq(mealAttendances.userId, input.userId),
          ),
        )
        .returning();
      return row ? toMealAttendanceRecord(row) : null;
    },
  };

  const mealSlotSettingsRepo: MealSlotSettingsRepository = {
    async findBySlot(familyId, mealDate, mealType) {
      const [row] = await db
        .select()
        .from(mealSlotSettings)
        .where(
          and(
            eq(mealSlotSettings.familyId, familyId),
            eq(mealSlotSettings.mealDate, mealDate),
            eq(mealSlotSettings.mealType, mealType),
          ),
        )
        .limit(1);
      return row ? toMealSlotSettingRecord(row) : null;
    },
    async listByDate(familyId, mealDate) {
      const rows = await db
        .select()
        .from(mealSlotSettings)
        .where(
          and(
            eq(mealSlotSettings.familyId, familyId),
            eq(mealSlotSettings.mealDate, mealDate),
          ),
        );
      return rows.map(toMealSlotSettingRecord);
    },
    async listByRange(familyId, fromDate, toDate) {
      const rows = await db
        .select()
        .from(mealSlotSettings)
        .where(
          and(
            eq(mealSlotSettings.familyId, familyId),
            gte(mealSlotSettings.mealDate, fromDate),
            lte(mealSlotSettings.mealDate, toDate),
          ),
        )
        .orderBy(
          asc(mealSlotSettings.mealDate),
          asc(mealSlotSettings.mealType),
        );
      return rows.map(toMealSlotSettingRecord);
    },
    async upsert(input) {
      // 撤销外出必须清空全部外出字段（与 DB CHECK 语义一致）。
      const venueName = input.dineOut ? input.venueName : null;
      const dineOutNote = input.dineOut ? input.dineOutNote : null;
      const dineOutSetBy = input.dineOut ? input.dineOutSetBy : null;
      const dineOutSetAt = input.dineOut ? input.dineOutSetAt : null;
      const [row] = await db
        .insert(mealSlotSettings)
        .values({
          familyId: input.familyId,
          mealDate: input.mealDate,
          mealType: input.mealType,
          dineOut: input.dineOut,
          venueName,
          dineOutNote,
          guestCount: input.guestCount,
          dineOutSetBy,
          dineOutSetAt,
          updatedAt: input.now,
        })
        .onConflictDoUpdate({
          target: [
            mealSlotSettings.familyId,
            mealSlotSettings.mealDate,
            mealSlotSettings.mealType,
          ],
          set: {
            dineOut: input.dineOut,
            venueName,
            dineOutNote,
            guestCount: input.guestCount,
            dineOutSetBy,
            dineOutSetAt,
            updatedAt: input.now,
          },
        })
        .returning();
      if (!row) throw new Error('meal_slot_settings.upsert 未返回行');
      return toMealSlotSettingRecord(row);
    },
  };

  const mealPhotosRepo: MealPhotosRepository = {
    async create(input) {
      const [row] = await db
        .insert(mealPhotos)
        .values({
          familyId: input.familyId,
          mealDate: input.mealDate,
          mealType: input.mealType,
          dishId: input.dishId,
          uploaderId: input.uploaderId,
          storageKey: input.storageKey,
          caption: input.caption,
        })
        .returning();
      if (!row) throw new Error('meal_photos.create 未返回行');
      return toMealPhotoRecord(row);
    },
    async findById(familyId, photoId) {
      const [row] = await db
        .select()
        .from(mealPhotos)
        .where(
          and(
            eq(mealPhotos.familyId, familyId),
            eq(mealPhotos.id, photoId),
          ),
        )
        .limit(1);
      return row ? toMealPhotoRecord(row) : null;
    },
    async findBySlotAndStorageKey(familyId, mealDate, mealType, storageKey) {
      const [row] = await db
        .select()
        .from(mealPhotos)
        .where(
          and(
            eq(mealPhotos.familyId, familyId),
            eq(mealPhotos.mealDate, mealDate),
            eq(mealPhotos.mealType, mealType),
            eq(mealPhotos.storageKey, storageKey),
          ),
        )
        .limit(1);
      return row ? toMealPhotoRecord(row) : null;
    },
    async countBySlot(familyId, mealDate, mealType) {
      const [row] = await db
        .select({ value: count() })
        .from(mealPhotos)
        .where(
          and(
            eq(mealPhotos.familyId, familyId),
            eq(mealPhotos.mealDate, mealDate),
            eq(mealPhotos.mealType, mealType),
          ),
        );
      return Number(row?.value ?? 0);
    },
    async listBySlot(familyId, mealDate, mealType) {
      const rows = await db
        .select()
        .from(mealPhotos)
        .where(
          and(
            eq(mealPhotos.familyId, familyId),
            eq(mealPhotos.mealDate, mealDate),
            ...(mealType !== undefined
              ? [eq(mealPhotos.mealType, mealType)]
              : []),
          ),
        )
        .orderBy(desc(mealPhotos.createdAt), desc(mealPhotos.id));
      return rows.map(toMealPhotoRecord);
    },
    async listByRange(familyId, fromDate, toDate, mealType) {
      const rows = await db
        .select()
        .from(mealPhotos)
        .where(
          and(
            eq(mealPhotos.familyId, familyId),
            gte(mealPhotos.mealDate, fromDate),
            lte(mealPhotos.mealDate, toDate),
            ...(mealType !== undefined
              ? [eq(mealPhotos.mealType, mealType)]
              : []),
          ),
        )
        .orderBy(
          desc(mealPhotos.mealDate),
          desc(mealPhotos.createdAt),
          desc(mealPhotos.id),
        );
      return rows.map(toMealPhotoRecord);
    },
    async deleteById(familyId, photoId) {
      const [row] = await db
        .delete(mealPhotos)
        .where(
          and(
            eq(mealPhotos.familyId, familyId),
            eq(mealPhotos.id, photoId),
          ),
        )
        .returning();
      return row ? toMealPhotoRecord(row) : null;
    },
    async countByStorageKey(storageKey) {
      const [row] = await db
        .select({ value: count() })
        .from(mealPhotos)
        .where(eq(mealPhotos.storageKey, storageKey));
      return Number(row?.value ?? 0);
    },
    async deleteAllByUploader(uploaderId) {
      const rows = await db
        .delete(mealPhotos)
        .where(eq(mealPhotos.uploaderId, uploaderId))
        .returning();
      return rows.map(toMealPhotoRecord);
    },
  };

  const mealOrdersRepo: MealOrderRepository = {
    async slotLock(familyId, mealDate, mealType) {
      await db.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${familyId}), hashtext(${`${mealDate}:${mealType}`}))`,
      );
    },
    async findActiveBySlot(familyId, mealDate, mealType) {
      const [row] = await db
        .select()
        .from(mealOrders)
        .where(
          and(
            eq(mealOrders.familyId, familyId),
            eq(mealOrders.mealDate, mealDate),
            eq(mealOrders.mealType, mealType),
            sql`${mealOrders.status} <> 'CANCELLED'`,
          ),
        )
        .limit(1);
      return row ? toMealOrderRecord(row) : null;
    },
    async findAnyBySlot(familyId, mealDate, mealType) {
      const rows = await db
        .select()
        .from(mealOrders)
        .where(
          and(
            eq(mealOrders.familyId, familyId),
            eq(mealOrders.mealDate, mealDate),
            eq(mealOrders.mealType, mealType),
          ),
        )
        .orderBy(desc(mealOrders.createdAt));
      return rows.map(toMealOrderRecord);
    },
    async findByIdInFamily(familyId, orderId) {
      const [row] = await db
        .select()
        .from(mealOrders)
        .where(
          and(eq(mealOrders.familyId, familyId), eq(mealOrders.id, orderId)),
        )
        .limit(1);
      return row ? toMealOrderRecord(row) : null;
    },
    async list(familyId, filters) {
      const conditions = [eq(mealOrders.familyId, familyId)];
      // 日期窗口：精确 date 优先，否则 fromDate/toDate 闭区间。
      if (filters.date !== undefined) {
        conditions.push(eq(mealOrders.mealDate, filters.date));
      } else {
        if (filters.fromDate !== undefined) {
          conditions.push(gte(mealOrders.mealDate, filters.fromDate));
        }
        if (filters.toDate !== undefined) {
          conditions.push(lte(mealOrders.mealDate, filters.toDate));
        }
      }
      if (filters.mealType) {
        conditions.push(eq(mealOrders.mealType, filters.mealType));
      }
      if (filters.status) {
        conditions.push(eq(mealOrders.status, filters.status));
      }
      const rows = await db
        .select()
        .from(mealOrders)
        .where(and(...conditions))
        .orderBy(desc(mealOrders.mealDate), desc(mealOrders.updatedAt));
      const picked = new Map<string, MealOrderRecord>(
        rows.map((row) => {
          const record = toMealOrderRecord(row);
          return [record.id, record];
        }),
      );
      // includeActive：日期窗口之外再并入本家庭未完结单（按 orderId 去重）。
      if (filters.includeActive) {
        const active = await db
          .select()
          .from(mealOrders)
          .where(
            and(
              eq(mealOrders.familyId, familyId),
              inArray(mealOrders.status, ['OPEN', 'LOCKED', 'APPROVED']),
            ),
          );
        for (const row of active) {
          const record = toMealOrderRecord(row);
          if (!picked.has(record.id)) picked.set(record.id, record);
        }
      }
      return [...picked.values()].sort((a, b) =>
        a.mealDate === b.mealDate
          ? b.updatedAt.getTime() - a.updatedAt.getTime() ||
            b.createdAt.getTime() - a.createdAt.getTime()
          : b.mealDate.localeCompare(a.mealDate),
      );
    },
    async create(input) {
      try {
        const [row] = await db
          .insert(mealOrders)
          .values({
            familyId: input.familyId,
            mealDate: input.mealDate,
            mealType: input.mealType,
            note: input.note,
            dinersCount: input.dinersCount ?? null,
            expectedServeTime: input.expectedServeTime ?? null,
            tasteTags: input.tasteTags ?? [],
            wishRequests: input.wishRequests ?? [],
            chefUserId: input.chefUserId ?? null,
          })
          .returning();
        if (!row) throw new Error('meal_orders.create 未返回行');
        return toMealOrderRecord(row);
      } catch (err) {
        throw mapUniqueViolation(err);
      }
    },
    async updateNote(familyId, orderId, note) {
      await db
        .update(mealOrders)
        .set({ note, updatedAt: now() })
        .where(
          and(eq(mealOrders.familyId, familyId), eq(mealOrders.id, orderId)),
        );
    },
    async updateMetadataAndWishes(familyId, orderId, patch) {
      const [row] = await db
        .update(mealOrders)
        .set({
          ...(patch.note !== undefined ? { note: patch.note } : {}),
          ...(patch.dinersCount !== undefined
            ? { dinersCount: patch.dinersCount }
            : {}),
          ...(patch.expectedServeTime !== undefined
            ? { expectedServeTime: patch.expectedServeTime }
            : {}),
          ...(patch.tasteTags !== undefined
            ? { tasteTags: patch.tasteTags }
            : {}),
          ...(patch.wishRequests !== undefined
            ? { wishRequests: patch.wishRequests }
            : {}),
          updatedAt: now(),
        })
        .where(
          and(eq(mealOrders.familyId, familyId), eq(mealOrders.id, orderId)),
        )
        .returning();
      return row ? toMealOrderRecord(row) : null;
    },
    async countUnfinished(familyId) {
      const [row] = await db
        .select({ value: count() })
        .from(mealOrders)
        .where(
          and(
            eq(mealOrders.familyId, familyId),
            inArray(mealOrders.status, ['OPEN', 'LOCKED', 'APPROVED']),
          ),
        );
      return Number(row?.value ?? 0);
    },
    async transition(familyId, orderId, input) {
      const [row] = await db
        .update(mealOrders)
        .set({
          status: input.to,
          version: sql`${mealOrders.version} + 1`,
          ...(input.lockedBy !== undefined ? { lockedBy: input.lockedBy } : {}),
          ...(input.lockedAt !== undefined ? { lockedAt: input.lockedAt } : {}),
          ...(input.approvedAt !== undefined
            ? { approvedAt: input.approvedAt }
            : {}),
          ...(input.completedAt !== undefined
            ? { completedAt: input.completedAt }
            : {}),
          ...(input.cancelledBy !== undefined
            ? { cancelledBy: input.cancelledBy }
            : {}),
          ...(input.cancelledAt !== undefined
            ? { cancelledAt: input.cancelledAt }
            : {}),
          ...(input.cancelReason !== undefined
            ? { cancelReason: input.cancelReason }
            : {}),
          updatedAt: now(),
        })
        .where(
          and(
            eq(mealOrders.familyId, familyId),
            eq(mealOrders.id, orderId),
            eq(mealOrders.status, input.from),
            eq(mealOrders.version, input.version),
          ),
        )
        .returning();
      return row ? toMealOrderRecord(row) : null;
    },
  };

  const orderItemsRepo: OrderItemRepository = {
    async listForOrder(orderId) {
      const rows = await db
        .select({ item: orderItems, nickname: users.nickname, status: users.status })
        .from(orderItems)
        .leftJoin(users, eq(orderItems.requesterId, users.id))
        .where(eq(orderItems.orderId, orderId))
        .orderBy(asc(orderItems.createdAt));
      return rows.map<OrderItemWithRequester>((r) => ({
        ...toOrderItemRecord(r.item),
        requesterName:
          r.status === 'active' ? (r.nickname ?? '已注销用户') : '已注销用户',
      }));
    },
    async listForOrders(orderIds) {
      if (orderIds.length === 0) return [];
      const rows = await db
        .select({ item: orderItems, nickname: users.nickname, status: users.status })
        .from(orderItems)
        .leftJoin(users, eq(orderItems.requesterId, users.id))
        .where(inArray(orderItems.orderId, orderIds))
        .orderBy(asc(orderItems.createdAt));
      return rows.map<OrderItemWithRequester>((r) => ({
        ...toOrderItemRecord(r.item),
        requesterName:
          r.status === 'active' ? (r.nickname ?? '已注销用户') : '已注销用户',
      }));
    },
    async findByIdInFamily(familyId, itemId) {
      const [row] = await db
        .select()
        .from(orderItems)
        .where(
          and(eq(orderItems.familyId, familyId), eq(orderItems.id, itemId)),
        )
        .limit(1);
      return row ? toOrderItemRecord(row) : null;
    },
    async createMany(rows) {
      if (rows.length === 0) return [];
      try {
        const inserted = await db
          .insert(orderItems)
          .values(rows.map((r) => ({ ...r })))
          .returning();
        return inserted.map(toOrderItemRecord);
      } catch (err) {
        // 撞 uq_order_active_dish（并发撞菜）→ 带约束名交给服务层转 E4009。
        throw mapUniqueViolation(err);
      }
    },
    async updatePending(input) {
      const [row] = await db
        .update(orderItems)
        .set({
          ...(input.quantity !== undefined ? { quantity: input.quantity } : {}),
          ...(input.remark !== undefined ? { remark: input.remark } : {}),
          updatedAt: now(),
        })
        .where(
          and(
            eq(orderItems.familyId, input.familyId),
            eq(orderItems.orderId, input.orderId),
            eq(orderItems.id, input.itemId),
            eq(orderItems.requesterId, input.requesterId),
            eq(orderItems.status, 'PENDING'),
          ),
        )
        .returning();
      return row ? toOrderItemRecord(row) : null;
    },
    async decide(input) {
      try {
        const [row] = await db
          .update(orderItems)
          .set({
            status: input.status,
            decidedBy: input.decidedBy,
            decidedAt: input.decidedAt,
            rejectReason: input.rejectReason,
            adjustment: input.adjustment,
            ...(input.quantity !== undefined ? { quantity: input.quantity } : {}),
            ...(input.remark !== undefined ? { remark: input.remark } : {}),
            ...(input.dishId !== undefined ? { dishId: input.dishId } : {}),
            ...(input.dishName !== undefined ? { dishName: input.dishName } : {}),
            updatedAt: now(),
          })
          .where(
            and(
              eq(orderItems.familyId, input.familyId),
              eq(orderItems.orderId, input.orderId),
              eq(orderItems.id, input.itemId),
              eq(orderItems.status, 'PENDING'),
            ),
          )
          .returning();
        return row ? toOrderItemRecord(row) : null;
      } catch (err) {
        // ADJUST 换菜撞上本单其他明细 → uq_order_active_dish，交给服务层转 E4009。
        throw mapUniqueViolation(err);
      }
    },
    async deletePending(input) {
      const rows = await db
        .delete(orderItems)
        .where(
          and(
            eq(orderItems.familyId, input.familyId),
            eq(orderItems.orderId, input.orderId),
            eq(orderItems.id, input.itemId),
            eq(orderItems.requesterId, input.requesterId),
            eq(orderItems.status, 'PENDING'),
          ),
        )
        .returning({ id: orderItems.id });
      return rows.length > 0;
    },
    async deleteActiveByRequester(orderId, requesterId) {
      return db
        .delete(orderItems)
        .where(
          and(
            eq(orderItems.orderId, orderId),
            eq(orderItems.requesterId, requesterId),
            sql`${orderItems.status} <> 'REJECTED'`,
          ),
        )
        .returning({ id: orderItems.id, dishName: orderItems.dishName });
    },
    async countPending(orderId) {
      const [row] = await db
        .select({ value: count() })
        .from(orderItems)
        .where(
          and(
            eq(orderItems.orderId, orderId),
            eq(orderItems.status, 'PENDING'),
          ),
        );
      return Number(row?.value ?? 0);
    },
    async countActive(orderId) {
      const [row] = await db
        .select({ value: count() })
        .from(orderItems)
        .where(
          and(
            eq(orderItems.orderId, orderId),
            inArray(orderItems.status, ['CONFIRMED', 'ADJUSTED']),
          ),
        );
      return Number(row?.value ?? 0);
    },
    async confirmAllPending(input) {
      const rows = await db
        .update(orderItems)
        .set({
          status: 'CONFIRMED',
          decidedBy: input.decidedBy,
          decidedAt: input.decidedAt,
          updatedAt: now(),
        })
        .where(
          and(
            eq(orderItems.familyId, input.familyId),
            eq(orderItems.orderId, input.orderId),
            eq(orderItems.status, 'PENDING'),
          ),
        )
        .returning({ id: orderItems.id });
      return rows.length;
    },
  };

  const shoppingListRepo: ShoppingListRepository = {
    async listForOrder(orderId) {
      const rows = await db
        .select()
        .from(shoppingListItems)
        .where(eq(shoppingListItems.orderId, orderId))
        .orderBy(asc(shoppingListItems.createdAt));
      return rows.map(toShoppingRecord);
    },
    async findByIdInFamily(familyId, itemId) {
      const [row] = await db
        .select()
        .from(shoppingListItems)
        .where(
          and(
            eq(shoppingListItems.familyId, familyId),
            eq(shoppingListItems.id, itemId),
          ),
        )
        .limit(1);
      return row ? toShoppingRecord(row) : null;
    },
    async deleteAutoForOrder(orderId) {
      await db
        .delete(shoppingListItems)
        .where(
          and(
            eq(shoppingListItems.orderId, orderId),
            eq(shoppingListItems.isManual, false),
          ),
        );
    },
    async createMany(rows) {
      if (rows.length === 0) return [];
      const inserted = await db
        .insert(shoppingListItems)
        .values(
          rows.map((r) => ({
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
          })),
        )
        .returning();
      return inserted.map(toShoppingRecord);
    },
    async setBought(familyId, orderId, itemId, isBought) {
      return shoppingListRepo.updateItem(familyId, orderId, itemId, {
        isBought,
      });
    },
    async updateItem(familyId, orderId, itemId, patch) {
      const [row] = await db
        .update(shoppingListItems)
        .set({
          ...(patch.isBought !== undefined ? { isBought: patch.isBought } : {}),
          ...(patch.isPantryStaple !== undefined
            ? { isPantryStaple: patch.isPantryStaple }
            : {}),
          updatedAt: now(),
        })
        .where(
          and(
            eq(shoppingListItems.familyId, familyId),
            eq(shoppingListItems.orderId, orderId),
            eq(shoppingListItems.id, itemId),
          ),
        )
        .returning();
      return row ? toShoppingRecord(row) : null;
    },
    async create(input) {
      const [row] = await db
        .insert(shoppingListItems)
        .values({
          orderId: input.orderId,
          familyId: input.familyId,
          nameNormalized: input.nameNormalized,
          displayText: input.displayText,
          displayParts: input.displayParts,
          totalAmount: input.totalAmount,
          unit: input.unit,
          unitGroup: input.unitGroup,
          category: input.category,
          isPantryStaple: input.isPantryStaple,
          isManual: input.isManual,
          sources: input.sources,
          isBought: input.isBought,
        })
        .returning();
      if (!row) throw new Error('shopping_list_items.create 未返回行');
      return toShoppingRecord(row);
    },
  };

  const notificationsRepo: NotificationRepository = {
    async createMany(rows: NewNotification[]) {
      if (rows.length === 0) return [];
      try {
        const inserted = await db
          .insert(notifications)
          .values(
            rows.map((r) => ({
              familyId: r.familyId,
              recipientUserId: r.recipientUserId,
              type: r.type,
              title: r.title,
              body: r.body,
              orderId: r.orderId ?? null,
              mealDate: r.mealDate ?? null,
              mealType: r.mealType ?? null,
              payload: r.payload ?? {},
              dedupeKey: r.dedupeKey ?? null,
              ...(r.createdAt ? { createdAt: r.createdAt } : {}),
            })),
          )
          .returning();
        return inserted.map((row) => toNotificationRecord(row));
      } catch (err) {
        throw mapUniqueViolation(err);
      }
    },
    async listByRecipient(
      input: NotificationListInput,
    ): Promise<NotificationListResult> {
      const conditions = [eq(notifications.recipientUserId, input.recipientUserId)];
      if (input.familyId !== undefined) {
        conditions.push(eq(notifications.familyId, input.familyId));
      }
      if (input.unreadOnly) {
        conditions.push(isNull(notifications.readAt));
      }
      if (input.cursor) {
        const key = decodeNotificationCursor(input.cursor);
        if (key) {
          const at = new Date(key.createdAtMs);
          conditions.push(
            or(
              lt(notifications.createdAt, at),
              and(
                eq(notifications.createdAt, at),
                lt(notifications.id, key.id),
              ),
            )!,
          );
        }
      }
      const rows = await db
        .select({ n: notifications, familyName: families.name })
        .from(notifications)
        .leftJoin(families, eq(notifications.familyId, families.id))
        .where(and(...conditions))
        .orderBy(desc(notifications.createdAt), desc(notifications.id))
        .limit(input.limit + 1);
      const hasMore = rows.length > input.limit;
      const page = hasMore ? rows.slice(0, input.limit) : rows;
      const items = page.map((r) =>
        toNotificationRecord(r.n, r.familyName ?? null),
      );
      const last = page[page.length - 1];
      const nextCursor =
        hasMore && last ? encodeNotificationCursor(last.n) : null;
      return { items, nextCursor };
    },
    async countUnread(recipientUserId: string) {
      const [row] = await db
        .select({ value: count() })
        .from(notifications)
        .where(
          and(
            eq(notifications.recipientUserId, recipientUserId),
            isNull(notifications.readAt),
          ),
        );
      return Number(row?.value ?? 0);
    },
    async markRead(id: string, recipientUserId: string, at: Date) {
      const [existing] = await db
        .select()
        .from(notifications)
        .where(
          and(
            eq(notifications.id, id),
            eq(notifications.recipientUserId, recipientUserId),
          ),
        )
        .limit(1);
      if (!existing) return null;
      if (existing.readAt !== null) return toNotificationRecord(existing);
      const [updated] = await db
        .update(notifications)
        .set({ readAt: at })
        .where(
          and(
            eq(notifications.id, id),
            eq(notifications.recipientUserId, recipientUserId),
            isNull(notifications.readAt),
          ),
        )
        .returning();
      return updated ? toNotificationRecord(updated) : toNotificationRecord(existing);
    },
    async markAllRead(recipientUserId: string, at: Date) {
      const rows = await db
        .update(notifications)
        .set({ readAt: at })
        .where(
          and(
            eq(notifications.recipientUserId, recipientUserId),
            isNull(notifications.readAt),
          ),
        )
        .returning({ id: notifications.id });
      return rows.length;
    },
  };

  return {
    users: usersRepo,
    credentials: credentialsRepo,
    externalIdentities: externalIdentitiesRepo,
    refreshTokens: refreshTokensRepo,
    devicePushTokens: devicePushTokensRepo,
    families: familiesRepo,
    familyMembers: familyMembersRepo,
    mealAttendances: mealAttendancesRepo,
    mealSlotSettings: mealSlotSettingsRepo,
    mealPhotos: mealPhotosRepo,
    chefHandovers: chefHandoversRepo,
    inviteCodes: inviteCodesRepo,
    deleteAudit: deleteAuditRepo,
    dishes: dishesRepo,
    dishIngredients: dishIngredientsRepo,
    cookingReviews: cookingReviewsRepo,
    mealOrders: mealOrdersRepo,
    orderItems: orderItemsRepo,
    shoppingList: shoppingListRepo,
    notifications: notificationsRepo,
    async transaction<T>(fn: (tx: Repositories) => Promise<T>): Promise<T> {
      return db.transaction(async (tx) =>
        fn(createDrizzleRepositories(tx as unknown as DrizzleDb)),
      );
    },
  };
}

/** 把 PG 唯一键冲突（23505）映射为领域错误，供服务层回退处理。 */
function mapUniqueViolation(err: unknown): unknown {
  // 少数 Drizzle 版本会把驱动错误包一层（`DrizzleQueryError`），这里穿透 cause。
  const source =
    typeof err === 'object' &&
    err !== null &&
    !('code' in err) &&
    'cause' in err &&
    typeof (err as { cause?: unknown }).cause === 'object'
      ? ((err as { cause: unknown }).cause as object)
      : err;
  if (
    typeof source === 'object' &&
    source !== null &&
    'code' in source &&
    (source as { code?: unknown }).code === '23505'
  ) {
    const constraint = (source as { constraint?: unknown }).constraint;
    const detail = (source as { detail?: unknown }).detail;
    const conflict = new Error(
      typeof constraint === 'string'
        ? `unique conflict: ${constraint}`
        : 'unique slot conflict',
    ) as Error & { code: string; constraint?: string; detail?: string };
    conflict.name = 'UniqueSlotConflictError';
    conflict.code = '23505';
    if (typeof constraint === 'string') conflict.constraint = constraint;
    // PG 23505 的 detail 形如 `Key (order_id, dish_id)=(…, <uuid>) already exists.`
    // 供 `uq_order_active_dish` 撞菜时定位到具体是哪道菜。
    if (typeof detail === 'string') conflict.detail = detail;
    return conflict;
  }
  return err;
}

/** `meal_orders` 餐次槽位活跃订单唯一索引（同一家庭同一餐次最多一张活跃单）。 */
export const ORDER_SLOT_CONSTRAINT = 'uq_order_slot_active';
/** v1.4 `order_items` 单菜唯一索引（同一顿饭同一道菜非 REJECTED 最多 1 条）。 */
export const ORDER_ACTIVE_DISH_CONSTRAINT = 'uq_order_active_dish';
/** v1.5 `cooking_reviews` 三档评价唯一索引（同单同菜同作者最多 1 条）。 */
export const REVIEW_RATING_CONSTRAINT = 'uq_order_dish_author_rating';

/** 任意 PG 23505 唯一键冲突（含内存实现的同名错误）。 */
export function isPgUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    ((err as { name?: unknown }).name === 'UniqueSlotConflictError' ||
      (err as { name?: unknown }).name === 'UniqueConstraintError' ||
      (err as { code?: unknown }).code === '23505')
  );
}

/**
 * 是否 `meal_orders` 的餐次槽位冲突。
 *
 * 必须只匹配 `uq_order_slot_active`：`order_items.uq_order_active_dish`（撞菜）
 * 也同为 23505，若在这里放行会让「撞菜」被误判成「并发首创」而走追加回退。
 * 未携带约束名的内存 `UniqueSlotConflictError` 仍按槽位冲突处理。
 */
export function isUniqueSlotConflict(err: unknown): boolean {
  if (!isPgUniqueViolation(err)) return false;
  const constraint = (err as { constraint?: unknown }).constraint;
  if (typeof constraint === 'string') return constraint === ORDER_SLOT_CONSTRAINT;
  return true;
}

/** 是否 `order_items.uq_order_active_dish` 撞菜冲突（v1.4 E4009）。 */
export function isUniqueOrderDishConflict(err: unknown): boolean {
  return isUniqueViolationOf(err, ORDER_ACTIVE_DISH_CONSTRAINT);
}

/** 是否 `cooking_reviews.uq_order_dish_author_rating` 重复评价冲突（v1.5 E4010）。 */
export function isUniqueReviewRatingConflict(err: unknown): boolean {
  return isUniqueViolationOf(err, REVIEW_RATING_CONSTRAINT);
}

/** 判断某个唯一冲突是否来自指定约束名（Drizzle 实现带 constraint 字段）。 */
export function isUniqueViolationOf(err: unknown, constraint: string): boolean {
  if (!isPgUniqueViolation(err)) return false;
  const named = (err as { constraint?: unknown }).constraint;
  if (typeof named === 'string') return named === constraint;
  const message = (err as { message?: unknown }).message;
  return typeof message === 'string' && message.includes(constraint);
}
