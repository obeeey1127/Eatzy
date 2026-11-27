import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  ERROR_CODES,
  type AuthFamilySummary,
  type AuthMeResponse,
  type AuthSessionResponse,
  type CancelDeleteResponse,
  type DeleteAccountResponse,
  type DietaryAvoidTag,
  type DietaryProfileResponse,
  type Family,
  type TokenPair,
  type UpdateDietaryProfileRequest,
  type UserProfile,
} from '@eatzy/shared';
import { AppException } from '../common/app-exception';
import { APP_CONFIG, type AppConfig } from '../common/config/app-config';
import { CLOCK, type Clock } from '../common/clock';
import {
  REPOSITORIES,
  type Repositories,
  type UserRecord,
} from '../db/repositories/ports';
import {
  APPLE_TOKEN_VERIFIER,
  type AppleTokenVerifier,
} from './apple-token-verifier';
import {
  PASSWORD_HASHER,
  type PasswordHasher,
} from './password-hasher';
import { TokenService } from './token.service';

export interface MailerService {
  sendPasswordReset(input: {
    email: string;
    token: string;
    expiresAt: Date;
  }): Promise<void>;
}

export const MAILER = Symbol('MAILER');

/** MVP 邮件通道：只把重置链接写进服务端日志（不泄露邮箱是否存在）。 */
@Injectable()
export class LoggingMailerService implements MailerService {
  private readonly logger = new Logger(LoggingMailerService.name);

  async sendPasswordReset(input: {
    email: string;
    token: string;
    expiresAt: Date;
  }): Promise<void> {
    const tokenDisplay =
      process.env.NODE_ENV === 'production' ? '[REDACTED]' : input.token;
    this.logger.log(
      `[password-reset] email=${input.email} expiresAt=${input.expiresAt.toISOString()} token=${tokenDisplay}`,
    );
  }
}

interface SessionContext {
  deviceName: string | null;
}

/**
 * 认证与账号服务（A1-A10）。
 *
 * 安全要点：
 * - 邮箱一律 `trim().toLowerCase()`（DB 侧另有 citext 兜底）；
 * - Refresh Token 只存 sha256，旋转 + 复用检测（旧 token 被复用 → 全量吊销 E0003）；
 * - 登录失败 5 次锁定 15 分钟；
 * - 注销两阶段：申请即吊销全部会话，30 天后由 AccountPurgeService 匿名化。
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @Inject(REPOSITORIES) private readonly repos: Repositories,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(PASSWORD_HASHER) private readonly passwords: PasswordHasher,
    @Inject(APPLE_TOKEN_VERIFIER)
    private readonly apple: AppleTokenVerifier,
    @Inject(MAILER) private readonly mailer: MailerService,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly tokens: TokenService,
  ) {}

  // ============ A1 注册 ============
  async register(input: {
    email: string;
    password: string;
    nickname?: string;
    deviceName?: string;
  }): Promise<AuthSessionResponse> {
    const email = normalizeEmail(input.email);
    const existing = await this.repos.users.findByEmail(email);
    if (existing) {
      throw new AppException(
        ERROR_CODES.VALIDATION_FAILED,
        '该邮箱已被注册',
        { field: 'email' },
      );
    }

    const passwordHash = await this.passwords.hash(input.password);
    // 建号 + 写凭证必须原子：否则会残留一个占着邮箱却无法登录的半成品账号
    const user = await this.repos.transaction(async (tx) => {
      const created = await tx.users.create({
        email,
        nickname: input.nickname?.trim() || '新朋友',
      });
      await tx.credentials.create({
        userId: created.id,
        passwordHash,
      });
      return created;
    });

    const tokens = await this.issueSession(user.id, {
      deviceName: input.deviceName ?? null,
    });
    return this.buildSession(user, tokens, false);
  }

  // ============ A2 登录 ============
  async login(input: {
    email: string;
    password: string;
    deviceName?: string;
  }): Promise<AuthSessionResponse> {
    const email = normalizeEmail(input.email);
    const user = await this.repos.users.findByEmail(email);

    // 统一错误文案，避免邮箱枚举
    const invalid = new AppException(ERROR_CODES.AUTH_INVALID_CREDENTIALS);
    if (!user) {
      // 仍执行一次哈希校验，抹平时间差
      await this.passwords.verify(DUMMY_HASH, input.password);
      throw invalid;
    }
    if (user.status === 'deleted') {
      throw new AppException(ERROR_CODES.AUTH_ACCOUNT_DELETED);
    }
    this.assertNotPastCoolingOff(user);

    const credential = await this.repos.credentials.findByUserId(user.id);
    if (!credential) throw invalid;

    const now = this.clock.now();
    if (credential.lockedUntil && credential.lockedUntil > now) {
      const retryAfterSeconds = Math.ceil(
        (credential.lockedUntil.getTime() - now.getTime()) / 1000,
      );
      throw new AppException(
        ERROR_CODES.RATE_LIMITED,
        '登录失败次数过多，账号已临时锁定',
        { retryAfterSeconds },
      );
    }

    const ok = await this.passwords.verify(
      credential.passwordHash,
      input.password,
    );
    if (!ok) {
      await this.registerFailedAttempt(user.id, credential.failedAttempts);
      throw invalid;
    }

    if (credential.failedAttempts !== 0 || credential.lockedUntil) {
      await this.repos.credentials.updateSecurityState(user.id, {
        failedAttempts: 0,
        lockedUntil: null,
      });
    }

    const tokens = await this.issueSession(user.id, {
      deviceName: input.deviceName ?? null,
    });
    return this.buildSession(user, tokens, user.deleteRequestedAt !== null);
  }

  private async registerFailedAttempt(
    userId: string,
    currentAttempts: number,
  ): Promise<void> {
    const attempts = currentAttempts + 1;
    const max = this.config.loginMaxFailedAttempts;
    const lockedUntil =
      attempts >= max
        ? new Date(
            this.clock.now().getTime() +
              this.config.loginLockMinutes * 60 * 1000,
          )
        : null;
    await this.repos.credentials.updateSecurityState(userId, {
      failedAttempts: lockedUntil ? 0 : attempts,
      lockedUntil,
    });
  }

  // ============ A3 Sign in with Apple ============
  async loginWithApple(input: {
    identityToken: string;
    nickname?: string;
    deviceName?: string;
  }): Promise<AuthSessionResponse> {
    const identity = await this.apple.verify(input.identityToken);

    const linked = await this.repos.externalIdentities.findByProviderUserId(
      'apple',
      identity.sub,
    );

    let user: UserRecord | null = null;
    if (linked) {
      user = await this.repos.users.findById(linked.userId);
      if (!user) {
        // 绑定悬空（理论上 CASCADE 已删除），清理后重新建号
        await this.repos.externalIdentities.deleteAllForUser(linked.userId);
        user = null;
      }
    }

    if (!user) {
      if (!identity.email) {
        throw new AppException(
          ERROR_CODES.AUTH_UNAUTHORIZED,
          'Apple 未返回邮箱，无法完成首次登录',
        );
      }
      const email = normalizeEmail(identity.email);
      // 建号 + 绑定必须原子：否则 Apple 重试会因邮箱占用而永久失败
      user = await this.repos.transaction(async (tx) => {
        const byEmail = await tx.users.findByEmail(email);
        let target: UserRecord;
        if (byEmail) {
          // 同邮箱账号已存在：直接绑定 Apple，避免重复建号
          if (byEmail.status === 'deleted') {
            throw new AppException(ERROR_CODES.AUTH_ACCOUNT_DELETED);
          }
          target = byEmail;
        } else {
          target = await tx.users.create({
            email,
            nickname: input.nickname?.trim() || '新朋友',
          });
        }
        await tx.externalIdentities.create({
          userId: target.id,
          provider: 'apple',
          providerUserId: identity.sub,
          rawProfile: identity.raw,
        });
        return target;
      });
    }

    if (user.status === 'deleted') {
      throw new AppException(ERROR_CODES.AUTH_ACCOUNT_DELETED);
    }
    this.assertNotPastCoolingOff(user);

    const tokens = await this.issueSession(user.id, {
      deviceName: input.deviceName ?? null,
    });
    return this.buildSession(user, tokens, user.deleteRequestedAt !== null);
  }

  // ============ A4 刷新（旋转 + 复用检测） ============
  async refresh(input: {
    refreshToken: string;
    deviceName?: string;
  }): Promise<TokenPair> {
    const claims = this.tokens.verifyRefreshToken(input.refreshToken);
    if (!claims) {
      throw new AppException(ERROR_CODES.AUTH_REFRESH_REUSED);
    }

    const tokenHash = this.tokens.hashRefreshToken(input.refreshToken);
    const stored = await this.repos.refreshTokens.findByHash(tokenHash);
    if (!stored) {
      // JWT 合法但库里没有：可能是伪造/已清理，按凭证异常处理
      throw new AppException(ERROR_CODES.AUTH_REFRESH_REUSED);
    }

    const now = this.clock.now();
    if (stored.revokedAt) {
      // 复用检测：旧 token 被再次使用 → 吊销该用户全部会话
      await this.repos.refreshTokens.revokeAllForUser(stored.userId, now);
      this.logger.warn(
        `refresh token reuse detected for user ${stored.userId}; all sessions revoked`,
      );
      throw new AppException(ERROR_CODES.AUTH_REFRESH_REUSED);
    }
    if (stored.expiresAt <= now) {
      await this.repos.refreshTokens.revokeIfActive(stored.id, now);
      throw new AppException(ERROR_CODES.AUTH_REFRESH_REUSED);
    }

    const user = await this.repos.users.findById(stored.userId);
    if (!user || user.status === 'deleted') {
      throw new AppException(ERROR_CODES.AUTH_ACCOUNT_DELETED);
    }
    this.assertNotPastCoolingOff(user);

    const revoked = await this.repos.refreshTokens.revokeIfActive(
      stored.id,
      now,
    );
    if (!revoked) {
      // 并发复用：另一请求刚吊销了它
      await this.repos.refreshTokens.revokeAllForUser(stored.userId, now);
      throw new AppException(ERROR_CODES.AUTH_REFRESH_REUSED);
    }

    return this.issueSession(user.id, {
      deviceName: input.deviceName ?? stored.deviceName,
    });
  }

  // ============ A5 登出 ============
  async logout(input: {
    userId: string;
    refreshToken?: string;
  }): Promise<{ loggedOut: true }> {
    if (input.refreshToken) {
      const claims = this.tokens.verifyRefreshToken(input.refreshToken);
      if (claims && claims.sub === input.userId) {
        const hash = this.tokens.hashRefreshToken(input.refreshToken);
        const stored = await this.repos.refreshTokens.findByHash(hash);
        if (stored && stored.userId === input.userId) {
          await this.repos.refreshTokens.revokeIfActive(
            stored.id,
            this.clock.now(),
          );
        }
      }
    }
    return { loggedOut: true };
  }

  // ============ A6 读取本人信息 ============
  async getMe(userId: string): Promise<AuthMeResponse> {
    const user = await this.requireActiveUser(userId);
    const families = await this.listFamilySummaries(userId);
    return { user: toUserProfile(user), families };
  }

  // ============ A7 更新本人资料 ============
  async updateMe(
    userId: string,
    patch: { nickname?: string; avatarUrl?: string | null },
  ): Promise<UserProfile> {
    await this.requireActiveUser(userId);
    if (patch.nickname === undefined && patch.avatarUrl === undefined) {
      const user = await this.requireActiveUser(userId);
      return toUserProfile(user);
    }
    const updated = await this.repos.users.updateProfile(userId, patch);
    return toUserProfile(updated);
  }

  // ============ A11 更新本人忌口档案（健康相关，绝不打日志） ============
  async updateDietary(
    userId: string,
    body: UpdateDietaryProfileRequest,
  ): Promise<DietaryProfileResponse> {
    await this.requireActiveUser(userId);

    // 去重但保留用户选择顺序；备注 trim 后空串归一 null。
    const dietaryAvoidTags = [...new Set(body.dietaryAvoidTags)];
    const trimmedNote = body.dietaryNote?.trim() ?? '';
    const dietaryNote = trimmedNote.length > 0 ? trimmedNote : null;

    const updated = await this.repos.users.updateDietaryProfile(userId, {
      dietaryAvoidTags,
      dietaryNote,
    });
    return { user: toUserProfile(updated) };
  }

  // ============ A8 发起注销 ============
  async requestDeletion(input: {
    userId: string;
    password?: string;
    reason?: string;
  }): Promise<DeleteAccountResponse> {
    const user = await this.requireActiveUser(input.userId);
    if (user.status === 'deleted') {
      throw new AppException(ERROR_CODES.AUTH_ACCOUNT_DELETED);
    }

    const credential = await this.repos.credentials.findByUserId(user.id);
    if (credential) {
      if (!input.password) {
        throw new AppException(
          ERROR_CODES.VALIDATION_FAILED,
          '请输入密码以确认注销',
          { field: 'password' },
        );
      }
      const ok = await this.passwords.verify(
        credential.passwordHash,
        input.password,
      );
      if (!ok) {
        throw new AppException(ERROR_CODES.AUTH_INVALID_CREDENTIALS);
      }
    }

    const now = this.clock.now();
    await this.repos.users.setDeleteRequestedAt(user.id, now);
    // 立即吊销所有设备会话
    await this.repos.refreshTokens.revokeAllForUser(user.id, now);
    await this.repos.deleteAudit.append({
      userId: user.id,
      action: 'DELETE_REQUESTED',
      reasonCode: input.reason ?? null,
      metadata: { coolingOffDays: this.config.deletionCoolingOffDays },
    });

    const scheduledPurgeAt = new Date(
      now.getTime() + this.config.deletionCoolingOffDays * 24 * 60 * 60 * 1000,
    );
    return {
      deleteRequestedAt: now.toISOString(),
      scheduledPurgeAt: scheduledPurgeAt.toISOString(),
      coolingOffDays: this.config.deletionCoolingOffDays,
    };
  }

  // ============ A9 撤回注销 ============
  async cancelDeletion(userId: string): Promise<CancelDeleteResponse> {
    const user = await this.requireActiveUser(userId);
    if (user.deleteRequestedAt === null) {
      return { cancelled: true, user: toUserProfile(user) };
    }
    // 冷静期已过：账号在语义上已注销，撤回窗口关闭
    this.assertNotPastCoolingOff(user);
    await this.repos.users.setDeleteRequestedAt(user.id, null);
    await this.repos.deleteAudit.append({
      userId: user.id,
      action: 'DELETE_CANCELLED',
    });
    const refreshed = await this.requireActiveUser(userId);
    return { cancelled: true, user: toUserProfile(refreshed) };
  }

  // ============ A10 忘记密码 ============
  async requestPasswordReset(input: {
    email: string;
  }): Promise<{ accepted: true }> {
    const email = normalizeEmail(input.email);
    const user = await this.repos.users.findByEmail(email);
    if (user && user.status !== 'deleted') {
      const { token } = this.tokens.createOpaqueToken();
      const expiresAt = new Date(
        this.clock.now().getTime() +
          this.config.passwordResetTtlMinutes * 60 * 1000,
      );
      try {
        await this.mailer.sendPasswordReset({ email, token, expiresAt });
      } catch (err) {
        this.logger.warn(
          `password reset mail failed: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
    // 不泄露邮箱是否存在
    return { accepted: true };
  }

  // ============ 内部工具 ============
  async listFamilySummaries(userId: string): Promise<AuthFamilySummary[]> {
    const rows = await this.repos.families.listActiveForUser(userId);
    return Promise.all(
      rows.map(async (row) => {
        const chef = await this.repos.familyMembers.findActiveChef(
          row.family.id,
        );
        return {
          familyId: row.family.id,
          name: row.family.name,
          role: row.role,
          status: row.status,
          memberCount: row.memberCount,
          currentChefUserId: chef?.membership.userId ?? null,
          currentChefNickname: chef?.user.nickname ?? null,
          joinedAt: row.joinedAt.toISOString(),
        };
      }),
    );
  }

  /** 供 FamilyService 复用：把家庭行转成对外契约。 */
  toFamilyContract(input: {
    family: { id: string; name: string; createdBy: string; createdAt: Date };
    role: 'CHEF' | 'DINER';
    memberCount?: number;
  }): Family {
    return {
      id: input.family.id,
      name: input.family.name,
      createdBy: input.family.createdBy,
      role: input.role,
      ...(input.memberCount !== undefined
        ? { memberCount: input.memberCount }
        : {}),
      createdAt: input.family.createdAt.toISOString(),
    };
  }

  private async requireActiveUser(userId: string): Promise<UserRecord> {
    const user = await this.repos.users.findById(userId);
    if (!user) throw new AppException(ERROR_CODES.AUTH_UNAUTHORIZED);
    if (user.status === 'deleted') {
      throw new AppException(ERROR_CODES.AUTH_ACCOUNT_DELETED);
    }
    return user;
  }

  /**
   * 冷静期已过但定时批处理尚未执行时，账号在语义上已是注销态：
   * 一律按 E0004 拒绝登录/刷新，避免窗口期内账号被继续使用。
   */
  private assertNotPastCoolingOff(user: UserRecord): void {
    if (user.deleteRequestedAt === null) return;
    const purgeAt =
      user.deleteRequestedAt.getTime() +
      this.config.deletionCoolingOffDays * 24 * 60 * 60 * 1000;
    if (this.clock.now().getTime() >= purgeAt) {
      throw new AppException(ERROR_CODES.AUTH_ACCOUNT_DELETED);
    }
  }

  private async issueSession(
    userId: string,
    ctx: SessionContext,
  ): Promise<TokenPair> {
    const sessionId = randomUUID();
    const { token: refreshToken, expiresAt } = this.tokens.signRefreshToken({
      userId,
      sessionId,
    });
    await this.repos.refreshTokens.create({
      id: sessionId,
      userId,
      tokenHash: this.tokens.hashRefreshToken(refreshToken),
      deviceName: ctx.deviceName,
      expiresAt,
    });
    return this.buildTokenPair(userId, refreshToken);
  }

  private async buildTokenPair(
    userId: string,
    refreshToken: string,
  ): Promise<TokenPair> {
    const user = await this.repos.users.findById(userId);
    if (!user) throw new AppException(ERROR_CODES.AUTH_UNAUTHORIZED);
    return {
      accessToken: this.tokens.signAccessToken({
        id: user.id,
        email: user.email,
      }),
      refreshToken,
      expiresInSeconds: this.config.accessTtlSeconds,
    };
  }

  private async buildSession(
    user: UserRecord,
    tokens: TokenPair,
    pendingDeletion: boolean,
  ): Promise<AuthSessionResponse> {
    const families = await this.listFamilySummaries(user.id);
    return {
      user: toUserProfile(user),
      families,
      tokens,
      pendingDeletion,
    };
  }
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function toUserProfile(user: UserRecord): UserProfile {
  return {
    id: user.id,
    email: user.email,
    nickname: user.nickname,
    avatarUrl: user.avatarUrl,
    dietaryAvoidTags: user.dietaryAvoidTags as DietaryAvoidTag[],
    dietaryNote: user.dietaryNote,
    status: user.status,
    deleteRequestedAt: user.deleteRequestedAt
      ? user.deleteRequestedAt.toISOString()
      : null,
    createdAt: user.createdAt.toISOString(),
  };
}

/**
 * 用于「用户不存在」时消耗等量哈希时间，降低邮箱枚举风险。
 * 固定 argon2id 格式的假哈希。
 */
const DUMMY_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHRzb21lc2FsdA$RdescudvJCsgt3ub+b+dWRWJTmaaJObG';
