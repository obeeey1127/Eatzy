import { and, asc, count, eq, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../schema';
import {
  credentials,
  deleteAuditLogs,
  devicePushTokens,
  dishes,
  externalIdentities,
  families,
  familyMembers,
  inviteCodes,
  refreshTokens,
  users,
} from '../schema';
import type {
  CredentialRecord,
  DeleteAuditRepository,
  DevicePushTokenRepository,
  DishRepository,
  ExternalIdentityRepository,
  FamilyMemberRepository,
  FamilyMemberRecord,
  FamilyRecord,
  FamilyRepository,
  InviteCodeRecord,
  InviteCodeRepository,
  MemberWithUser,
  RefreshTokenRecord,
  RefreshTokenRepository,
  Repositories,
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
          updatedAt: now(),
        })
        .where(eq(users.id, id));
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
      if (!row) return null;
      return {
        id: row.id,
        familyId: row.familyId,
        name: row.name,
        coverUrl: row.coverUrl ?? null,
        category: row.category,
        status: row.status,
        prepTimeMinutes: row.prepTimeMinutes ?? null,
        myNotes: row.myNotes ?? null,
        externalLinks: row.externalLinks,
        sourceType: row.sourceType,
        successCookCount: row.successCookCount,
        createdBy: row.createdBy,
        deletedAt: row.deletedAt ?? null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      };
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
    inviteCodes: inviteCodesRepo,
    deleteAudit: deleteAuditRepo,
    dishes: dishesRepo,
    async transaction<T>(fn: (tx: Repositories) => Promise<T>): Promise<T> {
      return db.transaction(async (tx) =>
        fn(createDrizzleRepositories(tx as unknown as DrizzleDb)),
      );
    },
  };
}
