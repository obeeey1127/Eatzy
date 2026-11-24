import { describe, expect, it } from 'vitest';
import { ERROR_CODES } from '@eatzy/shared';
import { createHarness, httpContext } from '../../test-support/harness';
import { AppException } from '../../common/app-exception';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { FamilyGuard } from '../../common/guards/family.guard';
import { ChefGuard } from '../../common/guards/chef.guard';
import type {
  AuthenticatedRequest,
  FamilyMembershipContext,
} from '../../common/types/request-context';

const TEST_PASSWORD = 'correct horse battery';

const FAMILY_A = '11111111-1111-4111-8111-111111111111';
const FAMILY_B = '22222222-2222-4222-8222-222222222222';

async function seed() {
  const h = createHarness();
  const chef = await h.auth.register({
    email: 'chef@example.com',
    password: 'password123',
    nickname: '大厨',
  });
  const diner = await h.auth.register({
    email: 'diner@example.com',
    password: 'password123',
    nickname: '食客',
  });
  const outsider = await h.auth.register({
    email: 'outsider@example.com',
    password: 'password123',
    nickname: '路人',
  });
  const familyA = await h.family.createFamily({
    userId: chef.user.id,
    name: '我家',
  });
  await h.repos.familyMembers.addOrReactivate({
    familyId: familyA.id,
    userId: diner.user.id,
    role: 'DINER',
  });
  const familyB = await h.family.createFamily({
    userId: outsider.user.id,
    name: '别人家',
  });
  return {
    h,
    chef,
    diner,
    outsider,
    familyA,
    familyB,
    guards: {
      jwt: new JwtAuthGuard(h.tokens, h.repos),
      family: new FamilyGuard(new JwtAuthGuard(h.tokens, h.repos), h.repos),
      chef: new ChefGuard(
        new FamilyGuard(new JwtAuthGuard(h.tokens, h.repos), h.repos),
      ),
    },
  };
}

function bearer(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

async function expectAppError(
  promise: Promise<unknown> | (() => Promise<unknown>),
  code: string,
): Promise<AppException> {
  try {
    if (typeof promise === 'function') await promise();
    else await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(AppException);
    expect((err as AppException).code).toBe(code);
    return err as AppException;
  }
  throw new Error(`expected AppException ${code}, but nothing was thrown`);
}

describe('JwtAuthGuard', () => {
  it('rejects a request without an Authorization header (E0002)', async () => {
    const { guards } = await seed();
    const { ctx } = httpContext({ headers: {} });
    await expectAppError(guards.jwt.canActivate(ctx), ERROR_CODES.AUTH_UNAUTHORIZED);
  });

  it('rejects a malformed / tampered token (E0002)', async () => {
    const { guards } = await seed();
    const { ctx } = httpContext({ headers: bearer('not-a-jwt') });
    await expectAppError(guards.jwt.canActivate(ctx), ERROR_CODES.AUTH_UNAUTHORIZED);
  });

  it('injects the authenticated user for a valid access token', async () => {
    const { h, chef, guards } = await seed();
    const { ctx, req } = httpContext({
      headers: bearer(chef.tokens.accessToken),
    });
    await expect(guards.jwt.canActivate(ctx)).resolves.toBe(true);
    const user = (req as unknown as AuthenticatedRequest).user;
    expect(user?.id).toBe(chef.user.id);
    expect(user?.email).toBe('chef@example.com');
    expect(h.repos).toBeDefined();
  });

  it('rejects a fully purged account even with a structurally valid token (E0004)', async () => {
    const { h, chef, guards } = await seed();
    await h.repos.users.anonymize(chef.user.id, {
      email: `deleted+${chef.user.id}@invalid`,
      nickname: '已注销用户',
    });
    const { ctx } = httpContext({ headers: bearer(chef.tokens.accessToken) });
    await expectAppError(
      guards.jwt.canActivate(ctx),
      ERROR_CODES.AUTH_ACCOUNT_DELETED,
    );
  });

  it('does not accept a refresh token in place of an access token (E0002)', async () => {
    const { chef, guards } = await seed();
    const { ctx } = httpContext({ headers: bearer(chef.tokens.refreshToken) });
    await expectAppError(guards.jwt.canActivate(ctx), ERROR_CODES.AUTH_UNAUTHORIZED);
  });
});

describe('FamilyGuard — 多家庭硬隔离', () => {
  it('blocks cross-family access: member of A cannot read B (E2001)', async () => {
    const { diner, familyB, guards } = await seed();
    const { ctx } = httpContext({
      headers: bearer(diner.tokens.accessToken),
      params: { familyId: familyB.id },
    });
    await expectAppError(guards.family.canActivate(ctx), ERROR_CODES.FAMILY_NOT_MEMBER);
  });

  it('rejects when familyId only exists in the body (never trusted) (E1001)', async () => {
    const { diner, familyA, guards } = await seed();
    const { ctx } = httpContext({
      headers: bearer(diner.tokens.accessToken),
      params: {},
      body: { familyId: familyA.id },
    });
    await expectAppError(
      guards.family.canActivate(ctx),
      ERROR_CODES.VALIDATION_FAILED,
    );
  });

  it('rejects a non-UUID familyId (E1001)', async () => {
    const { diner, guards } = await seed();
    const { ctx } = httpContext({
      headers: bearer(diner.tokens.accessToken),
      params: { familyId: 'not-a-uuid' },
    });
    await expectAppError(
      guards.family.canActivate(ctx),
      ERROR_CODES.VALIDATION_FAILED,
    );
  });

  it('blocks a dormant family (deleted_at set) with E2006 for a real member', async () => {
    const { h, diner, familyA, guards } = await seed();
    await h.repos.families.setDormant(familyA.id, new Date());
    const { ctx } = httpContext({
      headers: bearer(diner.tokens.accessToken),
      params: { familyId: familyA.id },
    });
    await expectAppError(guards.family.canActivate(ctx), ERROR_CODES.FAMILY_DORMANT);
  });

  it('returns E2001 (not E2006) to a non-member probing a dormant family', async () => {
    const { h, outsider, familyA, guards } = await seed();
    await h.repos.families.setDormant(familyA.id, new Date());
    const { ctx } = httpContext({
      headers: bearer(outsider.tokens.accessToken),
      params: { familyId: familyA.id },
    });
    // 非成员不应通过错误码差异得知「该家庭存在且已休眠」。
    await expectAppError(guards.family.canActivate(ctx), ERROR_CODES.FAMILY_NOT_MEMBER);
  });

  it('blocks a member who has left (status=left) with E2001', async () => {
    const { h, diner, familyA, guards } = await seed();
    await h.repos.familyMembers.setLeft(familyA.id, diner.user.id, new Date());
    const { ctx } = httpContext({
      headers: bearer(diner.tokens.accessToken),
      params: { familyId: familyA.id },
    });
    await expectAppError(guards.family.canActivate(ctx), ERROR_CODES.FAMILY_NOT_MEMBER);
  });

  it('accepts the :fid param alias and injects membership context', async () => {
    const { chef, familyA, guards } = await seed();
    const { ctx, req } = httpContext({
      headers: bearer(chef.tokens.accessToken),
      params: { fid: familyA.id },
    });
    await expect(guards.family.canActivate(ctx)).resolves.toBe(true);
    const membership = (req as unknown as AuthenticatedRequest).familyMembership;
    expect(membership).toBeDefined();
    expect(membership?.familyId).toBe(familyA.id);
    expect(membership?.role).toBe('CHEF');
    expect(membership?.isOwner).toBe(true);
  });

  it('marks a non-owner member with isOwner=false', async () => {
    const { diner, familyA, guards } = await seed();
    const { ctx, req } = httpContext({
      headers: bearer(diner.tokens.accessToken),
      params: { familyId: familyA.id },
    });
    await guards.family.canActivate(ctx);
    const membership = (req as unknown as AuthenticatedRequest)
      .familyMembership as FamilyMembershipContext;
    expect(membership.role).toBe('DINER');
    expect(membership.isOwner).toBe(false);
  });
});

describe('ChefGuard', () => {
  it('rejects a DINER with E2002', async () => {
    const { diner, familyA, guards } = await seed();
    const { ctx } = httpContext({
      headers: bearer(diner.tokens.accessToken),
      params: { familyId: familyA.id },
    });
    await expectAppError(guards.chef.canActivate(ctx), ERROR_CODES.FAMILY_CHEF_REQUIRED);
  });

  it('allows a CHEF', async () => {
    const { chef, familyA, guards } = await seed();
    const { ctx } = httpContext({
      headers: bearer(chef.tokens.accessToken),
      params: { familyId: familyA.id },
    });
    await expect(guards.chef.canActivate(ctx)).resolves.toBe(true);
  });

  it('checks membership before role: outsider gets E2001, not E2002', async () => {
    const { outsider, familyA, guards } = await seed();
    const { ctx } = httpContext({
      headers: bearer(outsider.tokens.accessToken),
      params: { familyId: familyA.id },
    });
    await expectAppError(guards.chef.canActivate(ctx), ERROR_CODES.FAMILY_NOT_MEMBER);
  });
});

describe('ChefGuard — 交接后角色实时生效', () => {
  it('lets the new chef through and blocks the old chef right after a handover', async () => {
    const { h, chef, diner, familyA, guards } = await seed();
    const req = await h.handovers.create({
      familyId: familyA.id,
      actorId: chef.user.id,
      body: { targetUserId: diner.user.id, direction: 'CHEF_INVITE' },
    });
    await h.handovers.accept({
      familyId: familyA.id,
      requestId: req.id,
      actorId: diner.user.id,
    });

    // 新厨师通过
    const newChefCtx = httpContext({
      headers: bearer(diner.tokens.accessToken),
      params: { familyId: familyA.id },
    });
    await expect(guards.chef.canActivate(newChefCtx.ctx)).resolves.toBe(true);

    // 旧厨师下一次请求即 E2002（Guard 每次都从 DB 读 role）
    const oldChefCtx = httpContext({
      headers: bearer(chef.tokens.accessToken),
      params: { familyId: familyA.id },
    });
    await expectAppError(
      guards.chef.canActivate(oldChefCtx.ctx),
      ERROR_CODES.FAMILY_CHEF_REQUIRED,
    );
  });
});
