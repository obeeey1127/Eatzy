import { randomUUID } from 'node:crypto';
import type {
  DeleteAuditRepository,
  DevicePushTokenRepository,
  DishRepository,
  ExternalIdentityRepository,
  FamilyMemberRecord,
  FamilyMemberRepository,
  FamilyRecord,
  FamilyRepository,
  InviteCodeRecord,
  InviteCodeRepository,
  RefreshTokenRecord,
  RefreshTokenRepository,
  Repositories,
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
  inviteCodes: InviteCodeRecord[];
  deleteAudit: {
    id: string;
    userId: string;
    action: string;
    reasonCode: string | null;
    metadata: unknown;
    createdAt: Date;
  }[];
  pushTokens: { userId: string; deviceId: string }[];
}

/** 深拷贝并保留 Date 实例（JSON 序列化会把 Date 变成字符串）。 */
const clone = <T>(value: T): T => {
  if (value === undefined || value === null) return value;
  if (value instanceof Date) return new Date(value.getTime()) as unknown as T;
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
    inviteCodes: [],
    deleteAudit: [],
    pushTokens: [],
    ...seed,
  };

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
      row.updatedAt = now();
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
  };

  const families: FamilyRepository = {
    async findById(id) {
      const row = state.families.find((f) => f.id === id);
      return row ? clone(row) : null;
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
        .map((m) => {
          const user = state.users.find((u) => u.id === m.userId);
          return {
            membership: clone(m),
            user: {
              id: m.userId,
              nickname: user?.nickname ?? '未知用户',
              avatarUrl: user?.avatarUrl ?? null,
              status: user?.status ?? 'active',
            },
          };
        })
        .sort((a, b) => a.membership.joinedAt.getTime() - b.membership.joinedAt.getTime());
    },
    async countActive(familyId) {
      return state.familyMembers.filter(
        (m) => m.familyId === familyId && m.status === 'active',
      ).length;
    },
    async addOrReactivate(input) {
      const existing = state.familyMembers.find(
        (m) => m.familyId === input.familyId && m.userId === input.userId,
      );
      if (existing) {
        existing.role = input.role;
        existing.status = 'active';
        existing.leftAt = null;
        existing.joinedAt = now();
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
      };
      state.familyMembers.push(row);
      return clone(row);
    },
    async setRole(familyId, userId, role) {
      const row = state.familyMembers.find(
        (m) => m.familyId === familyId && m.userId === userId,
      );
      if (row) row.role = role;
    },
    async setLeft(familyId, userId, at) {
      const row = state.familyMembers.find(
        (m) => m.familyId === familyId && m.userId === userId,
      );
      if (!row) return;
      row.status = 'left';
      row.leftAt = at;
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
    async findByIdInFamily() {
      return null;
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
    inviteCodes,
    deleteAudit,
    dishes,
    async transaction<T>(fn: (tx: Repositories) => Promise<T>): Promise<T> {
      // 内存实现无需真实事务：直接复用同一份状态（测试中断言最终一致性）。
      return fn(repos);
    },
  };

  return Object.assign(repos, { _state: state });
}
