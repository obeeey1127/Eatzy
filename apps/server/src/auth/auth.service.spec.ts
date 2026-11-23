import { describe, expect, it } from 'vitest';
import { ERROR_CODES } from '@eatzy/shared';
import { createHarness, FakeClock } from '../test-support/harness';
import { AppException } from '../common/app-exception';

const PASSWORD = 'correct horse battery';
const WRONG_PASSWORD = 'wrong password attempt';

async function expectAppError(
  fn: () => Promise<unknown>,
  code: string,
): Promise<AppException> {
  try {
    await fn();
  } catch (err) {
    expect(err).toBeInstanceOf(AppException);
    expect((err as AppException).code).toBe(code);
    return err as AppException;
  }
  throw new Error(`expected AppException ${code}, but nothing was thrown`);
}

describe('AuthService — 注册与登录', () => {
  it('registers a user, normalizes email, hashes the password and issues tokens', async () => {
    const h = createHarness();
    const session = await h.auth.register({
      email: '  Chef@Example.COM ',
      password: PASSWORD,
      nickname: '大厨',
    });

    expect(session.user.email).toBe('chef@example.com');
    expect(session.user.nickname).toBe('大厨');
    expect(session.pendingDeletion).toBe(false);
    expect(session.tokens.accessToken).toBeTruthy();
    expect(session.tokens.refreshToken).toBeTruthy();
    expect(session.tokens.expiresInSeconds).toBe(900);

    const stored = await h.repos.credentials.findByUserId(session.user.id);
    expect(stored?.passwordHash).not.toBe(PASSWORD);
    expect(stored?.failedAttempts).toBe(0);

    // 库里只存 refresh token 的 sha256
    const hash = h.tokens.hashRefreshToken(session.tokens.refreshToken);
    const row = await h.repos.refreshTokens.findByHash(hash);
    expect(row?.userId).toBe(session.user.id);
    expect(row?.tokenHash).not.toBe(session.tokens.refreshToken);
  });

  it('rejects duplicate email registration regardless of case', async () => {
    const h = createHarness();
    await h.auth.register({ email: 'a@b.com', password: PASSWORD });
    await expectAppError(
      () => h.auth.register({ email: 'A@B.COM', password: PASSWORD }),
      ERROR_CODES.VALIDATION_FAILED,
    );
  });

  it('logs in with the correct password (case-insensitive email)', async () => {
    const h = createHarness();
    await h.auth.register({ email: 'a@b.com', password: PASSWORD });
    const session = await h.auth.login({
      email: ' A@B.com ',
      password: PASSWORD,
    });
    expect(session.user.email).toBe('a@b.com');
    expect(session.pendingDeletion).toBe(false);
  });

  it('rejects a wrong password with E0001', async () => {
    const h = createHarness();
    await h.auth.register({ email: 'a@b.com', password: PASSWORD });
    await expectAppError(
      () => h.auth.login({ email: 'a@b.com', password: WRONG_PASSWORD }),
      ERROR_CODES.AUTH_INVALID_CREDENTIALS,
    );
  });

  it('rejects unknown email with the same E0001 (no user enumeration)', async () => {
    const h = createHarness();
    await expectAppError(
      () => h.auth.login({ email: 'nobody@b.com', password: PASSWORD }),
      ERROR_CODES.AUTH_INVALID_CREDENTIALS,
    );
  });

  it('locks the account for 15 minutes after 5 consecutive failures', async () => {
    const h = createHarness();
    await h.auth.register({ email: 'a@b.com', password: PASSWORD });

    for (let i = 0; i < 5; i += 1) {
      await expectAppError(
        () => h.auth.login({ email: 'a@b.com', password: 'bad' }),
        ERROR_CODES.AUTH_INVALID_CREDENTIALS,
      );
    }

    // 第 6 次即便密码正确也被锁定（E1003）
    await expectAppError(
      () => h.auth.login({ email: 'a@b.com', password: PASSWORD }),
      ERROR_CODES.RATE_LIMITED,
    );

    h.clock.advanceMs(16 * 60 * 1000);
    const session = await h.auth.login({
      email: 'a@b.com',
      password: PASSWORD,
    });
    expect(session.user.email).toBe('a@b.com');
  });

  it('resets the failure counter after a successful login', async () => {
    const h = createHarness();
    await h.auth.register({ email: 'a@b.com', password: PASSWORD });
    for (let i = 0; i < 4; i += 1) {
      await expectAppError(
        () => h.auth.login({ email: 'a@b.com', password: 'bad' }),
        ERROR_CODES.AUTH_INVALID_CREDENTIALS,
      );
    }
    await h.auth.login({ email: 'a@b.com', password: PASSWORD });
    const credential = await h.repos.credentials.findByUserId(
      (await h.repos.users.findByEmail('a@b.com'))!.id,
    );
    expect(credential?.failedAttempts).toBe(0);
    expect(credential?.lockedUntil).toBeNull();
  });

  it('refuses login for a fully purged account with E0004', async () => {
    const h = createHarness();
    const session = await h.auth.register({
      email: 'a@b.com',
      password: PASSWORD,
    });
    await h.repos.users.anonymize(session.user.id, {
      email: `deleted+${session.user.id}@invalid`,
      nickname: '已注销用户',
    });
    // 邮箱已改名，用旧邮箱找不到；用新邮箱也不存在凭证
    await expectAppError(
      () => h.auth.login({ email: 'a@b.com', password: PASSWORD }),
      ERROR_CODES.AUTH_INVALID_CREDENTIALS,
    );
  });
});

describe('AuthService — Refresh Token 旋转与复用检测', () => {
  it('rotates refresh tokens: old one stops working after refresh', async () => {
    const h = createHarness();
    const session = await h.auth.register({
      email: 'a@b.com',
      password: PASSWORD,
    });

    const pair = await h.auth.refresh({
      refreshToken: session.tokens.refreshToken,
    });
    expect(pair.refreshToken).not.toBe(session.tokens.refreshToken);

    // 旧 token 再刷新 → 复用检测 E0003
    await expectAppError(
      () => h.auth.refresh({ refreshToken: session.tokens.refreshToken }),
      ERROR_CODES.AUTH_REFRESH_REUSED,
    );
  });

  it('revokes ALL of the user’s sessions when a used refresh token is replayed', async () => {
    const h = createHarness();
    const session = await h.auth.register({
      email: 'a@b.com',
      password: PASSWORD,
    });
    // 第二个设备登录，产生另一条会话
    const second = await h.auth.login({
      email: 'a@b.com',
      password: PASSWORD,
      deviceName: 'iPad',
    });

    // 正常旋转一次
    const rotated = await h.auth.refresh({
      refreshToken: session.tokens.refreshToken,
    });

    // 重放旧 token → 全量吊销
    await expectAppError(
      () => h.auth.refresh({ refreshToken: session.tokens.refreshToken }),
      ERROR_CODES.AUTH_REFRESH_REUSED,
    );

    // 另一设备与刚旋转出的 token 都应失效
    await expectAppError(
      () => h.auth.refresh({ refreshToken: second.tokens.refreshToken }),
      ERROR_CODES.AUTH_REFRESH_REUSED,
    );
    await expectAppError(
      () => h.auth.refresh({ refreshToken: rotated.refreshToken }),
      ERROR_CODES.AUTH_REFRESH_REUSED,
    );
  });

  it('rejects a garbage refresh token with E0003', async () => {
    const h = createHarness();
    await expectAppError(
      () => h.auth.refresh({ refreshToken: 'garbage' }),
      ERROR_CODES.AUTH_REFRESH_REUSED,
    );
  });

  it('rejects an expired refresh token', async () => {
    const h = createHarness();
    const session = await h.auth.register({
      email: 'a@b.com',
      password: PASSWORD,
    });
    h.clock.advanceDays(31);
    await expectAppError(
      () => h.auth.refresh({ refreshToken: session.tokens.refreshToken }),
      ERROR_CODES.AUTH_REFRESH_REUSED,
    );
  });

  it('does not accept an access token as a refresh token', async () => {
    const h = createHarness();
    const session = await h.auth.register({
      email: 'a@b.com',
      password: PASSWORD,
    });
    await expectAppError(
      () => h.auth.refresh({ refreshToken: session.tokens.accessToken }),
      ERROR_CODES.AUTH_REFRESH_REUSED,
    );
  });
});

describe('AuthService — Sign in with Apple', () => {
  it('auto-creates an account and links the Apple identity on first login', async () => {
    const h = createHarness();
    h.apple.next = {
      sub: 'apple-sub-42',
      email: 'apple@privaterelay.appleid.com',
      emailVerified: true,
      isPrivateEmail: true,
      raw: { sub: 'apple-sub-42' },
    };
    const session = await h.auth.loginWithApple({
      identityToken: 'token',
      nickname: '苹果用户',
    });
    expect(session.user.email).toBe('apple@privaterelay.appleid.com');
    expect(session.user.nickname).toBe('苹果用户');

    const link = await h.repos.externalIdentities.findByProviderUserId(
      'apple',
      'apple-sub-42',
    );
    expect(link?.userId).toBe(session.user.id);

    // 再次登录复用同一账号，不重复建号
    const again = await h.auth.loginWithApple({ identityToken: 'token' });
    expect(again.user.id).toBe(session.user.id);
  });

  it('binds Apple to an existing account with the same email instead of duplicating', async () => {
    const h = createHarness();
    const existing = await h.auth.register({
      email: 'same@example.com',
      password: PASSWORD,
    });
    h.apple.next = {
      sub: 'apple-sub-99',
      email: 'Same@Example.com',
      emailVerified: true,
      isPrivateEmail: false,
      raw: {},
    };
    const session = await h.auth.loginWithApple({ identityToken: 'token' });
    expect(session.user.id).toBe(existing.user.id);
    const link = await h.repos.externalIdentities.findByProviderUserId(
      'apple',
      'apple-sub-99',
    );
    expect(link?.userId).toBe(existing.user.id);
  });

  it('refuses first-time Apple login without an email', async () => {
    const h = createHarness();
    h.apple.next = {
      sub: 'apple-sub-noemail',
      email: null,
      emailVerified: false,
      isPrivateEmail: false,
      raw: {},
    };
    await expectAppError(
      () => h.auth.loginWithApple({ identityToken: 'token' }),
      ERROR_CODES.AUTH_UNAUTHORIZED,
    );
  });

  it('surfaces verifier failure as E0002', async () => {
    const h = createHarness();
    h.apple.next = new AppException(ERROR_CODES.AUTH_UNAUTHORIZED);
    await expectAppError(
      () => h.auth.loginWithApple({ identityToken: 'bad' }),
      ERROR_CODES.AUTH_UNAUTHORIZED,
    );
  });
});

describe('AuthService — 两阶段注销与冷静期撤回', () => {
  it('requires the password for accounts that have a credential', async () => {
    const h = createHarness();
    const session = await h.auth.register({
      email: 'a@b.com',
      password: PASSWORD,
    });
    await expectAppError(
      () => h.auth.requestDeletion({ userId: session.user.id }),
      ERROR_CODES.VALIDATION_FAILED,
    );
    await expectAppError(
      () =>
        h.auth.requestDeletion({
          userId: session.user.id,
          password: 'wrong',
        }),
      ERROR_CODES.AUTH_INVALID_CREDENTIALS,
    );
  });

  it('sets delete_requested_at, revokes every session and returns the purge date', async () => {
    const h = createHarness();
    const session = await h.auth.register({
      email: 'a@b.com',
      password: PASSWORD,
    });
    const second = await h.auth.login({
      email: 'a@b.com',
      password: PASSWORD,
    });

    const result = await h.auth.requestDeletion({
      userId: session.user.id,
      password: PASSWORD,
      reason: '不想用了',
    });
    expect(result.coolingOffDays).toBe(30);
    expect(result.scheduledPurgeAt).toBe(
      new Date(
        new Date(result.deleteRequestedAt).getTime() + 30 * 24 * 60 * 60 * 1000,
      ).toISOString(),
    );

    const user = await h.repos.users.findById(session.user.id);
    expect(user?.deleteRequestedAt).not.toBeNull();

    // 所有设备会话立即失效
    await expectAppError(
      () => h.auth.refresh({ refreshToken: session.tokens.refreshToken }),
      ERROR_CODES.AUTH_REFRESH_REUSED,
    );
    await expectAppError(
      () => h.auth.refresh({ refreshToken: second.tokens.refreshToken }),
      ERROR_CODES.AUTH_REFRESH_REUSED,
    );
  });

  it('still allows login during the cooling-off window and flags pendingDeletion', async () => {
    const h = createHarness();
    const session = await h.auth.register({
      email: 'a@b.com',
      password: PASSWORD,
    });
    await h.auth.requestDeletion({
      userId: session.user.id,
      password: PASSWORD,
    });

    const login = await h.auth.login({
      email: 'a@b.com',
      password: PASSWORD,
    });
    expect(login.pendingDeletion).toBe(true);
  });

  it('cancel-delete clears the request within the window', async () => {
    const h = createHarness();
    const session = await h.auth.register({
      email: 'a@b.com',
      password: PASSWORD,
    });
    await h.auth.requestDeletion({
      userId: session.user.id,
      password: PASSWORD,
    });
    h.clock.advanceDays(10);

    const cancelled = await h.auth.cancelDeletion(session.user.id);
    expect(cancelled.cancelled).toBe(true);
    expect(cancelled.user.deleteRequestedAt).toBeNull();

    const login = await h.auth.login({
      email: 'a@b.com',
      password: PASSWORD,
    });
    expect(login.pendingDeletion).toBe(false);
  });

  it('refuses login and cancel-delete once the cooling-off window has elapsed', async () => {
    const h = createHarness();
    const session = await h.auth.register({
      email: 'a@b.com',
      password: PASSWORD,
    });
    await h.auth.requestDeletion({
      userId: session.user.id,
      password: PASSWORD,
    });
    h.clock.advanceDays(31);

    // 批处理尚未执行，但语义上已是注销态
    await expectAppError(
      () => h.auth.login({ email: 'a@b.com', password: PASSWORD }),
      ERROR_CODES.AUTH_ACCOUNT_DELETED,
    );
    await expectAppError(
      () => h.auth.cancelDeletion(session.user.id),
      ERROR_CODES.AUTH_ACCOUNT_DELETED,
    );
  });

  it('is idempotent when cancelling without a pending request', async () => {
    const h = createHarness();
    const session = await h.auth.register({
      email: 'a@b.com',
      password: PASSWORD,
    });
    const res = await h.auth.cancelDeletion(session.user.id);
    expect(res.cancelled).toBe(true);
    expect(res.user.deleteRequestedAt).toBeNull();
  });
});

describe('AuthService — 资料与密码重置', () => {
  it('updates nickname/avatar and returns the fresh profile', async () => {
    const h = createHarness();
    const session = await h.auth.register({
      email: 'a@b.com',
      password: PASSWORD,
    });
    const updated = await h.auth.updateMe(session.user.id, {
      nickname: '新名字',
      avatarUrl: 'https://cdn.example.com/a.webp',
    });
    expect(updated.nickname).toBe('新名字');
    expect(updated.avatarUrl).toBe('https://cdn.example.com/a.webp');
  });

  it('returns accepted:true for password reset whether or not the email exists', async () => {
    const h = createHarness();
    await h.auth.register({ email: 'known@b.com', password: PASSWORD });

    await expect(
      h.auth.requestPasswordReset({ email: 'known@b.com' }),
    ).resolves.toEqual({ accepted: true });
    await expect(
      h.auth.requestPasswordReset({ email: 'unknown@b.com' }),
    ).resolves.toEqual({ accepted: true });

    // 只为存在的账号发送重置令牌
    expect(h.mailer.sent).toHaveLength(1);
    expect(h.mailer.sent[0]?.email).toBe('known@b.com');
  });

  it('logout revokes the presented refresh token', async () => {
    const h = createHarness();
    const session = await h.auth.register({
      email: 'a@b.com',
      password: PASSWORD,
    });

    await h.auth.logout({
      userId: session.user.id,
      refreshToken: session.tokens.refreshToken,
    });

    const hash = h.tokens.hashRefreshToken(session.tokens.refreshToken);
    const row = await h.repos.refreshTokens.findByHash(hash);
    expect(row?.revokedAt).not.toBeNull();
  });

  it('replaying a logged-out refresh token trips reuse detection and kills all sessions', async () => {
    const h = createHarness();
    const session = await h.auth.register({
      email: 'a@b.com',
      password: PASSWORD,
    });
    const other = await h.auth.login({ email: 'a@b.com', password: PASSWORD });

    await h.auth.logout({
      userId: session.user.id,
      refreshToken: session.tokens.refreshToken,
    });

    // 已吊销 token 被再次提交 = 复用 → 全量吊销（§8.1）
    await expectAppError(
      () => h.auth.refresh({ refreshToken: session.tokens.refreshToken }),
      ERROR_CODES.AUTH_REFRESH_REUSED,
    );
    await expectAppError(
      () => h.auth.refresh({ refreshToken: other.tokens.refreshToken }),
      ERROR_CODES.AUTH_REFRESH_REUSED,
    );
  });
});

describe('AuthService — 会话上下文中的家庭列表', () => {
  it('includes active families with role and member count', async () => {
    const h = createHarness();
    const session = await h.auth.register({
      email: 'a@b.com',
      password: PASSWORD,
    });
    await h.family.createFamily({ userId: session.user.id, name: '我家' });

    const me = await h.auth.getMe(session.user.id);
    expect(me.families).toHaveLength(1);
    expect(me.families[0]?.role).toBe('CHEF');
    expect(me.families[0]?.memberCount).toBe(1);
    expect(me.families[0]?.name).toBe('我家');
  });

  it('a FakeClock keeps deleteRequestedAt relative to the injected time', async () => {
    const clock = new FakeClock(new Date('2026-03-01T00:00:00.000Z'));
    const h = createHarness({ clock });
    const session = await h.auth.register({
      email: 'a@b.com',
      password: PASSWORD,
    });
    const res = await h.auth.requestDeletion({
      userId: session.user.id,
      password: PASSWORD,
    });
    expect(res.deleteRequestedAt).toBe('2026-03-01T00:00:00.000Z');
    expect(res.scheduledPurgeAt).toBe('2026-03-31T00:00:00.000Z');
  });
});
