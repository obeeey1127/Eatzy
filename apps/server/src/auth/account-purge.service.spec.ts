import { describe, expect, it } from 'vitest';
import { createHarness } from '../test-support/harness';

const PASSWORD = 'correct horse battery';

async function registerUser(
  h: ReturnType<typeof createHarness>,
  email: string,
) {
  const session = await h.auth.register({ email, password: PASSWORD });
  return session.user;
}

describe('AccountPurgeService — 冷静期到期匿名化', () => {
  it('purges a lone user: anonymizes, clears credentials, dormants their family', async () => {
    const h = createHarness();
    const user = await registerUser(h, 'solo@example.com');
    const family = await h.family.createFamily({
      userId: user.id,
      name: '独居',
    });
    await h.auth.requestDeletion({ userId: user.id, password: PASSWORD });

    h.clock.advanceDays(31);
    const result = await h.purge.purgeAccount(user.id);

    expect(result.anonymized).toBe(true);
    expect(result.familiesDormant).toBe(1);

    const stored = await h.repos.users.findById(user.id);
    expect(stored?.status).toBe('deleted');
    expect(stored?.email).toBe(`deleted+${user.id}@invalid`);
    expect(stored?.nickname).toBe('已注销用户');
    expect(stored?.avatarUrl).toBeNull();
    expect(stored?.deleteRequestedAt).toBeNull();

    expect(await h.repos.credentials.findByUserId(user.id)).toBeNull();
    expect(
      await h.repos.refreshTokens.findByHash(
        h.tokens.hashRefreshToken('anything'),
      ),
    ).toBeNull();

    const familyRow = await h.repos.families.findById(family.id);
    expect(familyRow?.deletedAt).not.toBeNull();

    const audit = (
      h.repos as unknown as {
        _state: { deleteAudit: { userId: string; action: string }[] };
      }
    )._state.deleteAudit.filter((a) => a.userId === user.id);
    expect(audit.some((a) => a.action === 'ACCOUNT_PURGED')).toBe(true);
  });

  it('promotes a successor chef instead of blocking when the purged user was the last CHEF', async () => {
    const h = createHarness();
    const chef = await registerUser(h, 'chef@example.com');
    const diner = await registerUser(h, 'diner@example.com');
    const family = await h.family.createFamily({
      userId: chef.id,
      name: '我家',
    });
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id,
      userId: diner.id,
      role: 'DINER',
    });
    await h.auth.requestDeletion({ userId: chef.id, password: PASSWORD });
    h.clock.advanceDays(31);

    const result = await h.purge.purgeAccount(chef.id);
    expect(result.anonymized).toBe(true);
    expect(result.familiesDormant).toBe(0);

    const successor = await h.repos.familyMembers.findMembership(
      family.id,
      diner.id,
    );
    expect(successor?.role).toBe('CHEF');
    expect(successor?.status).toBe('active');

    const familyRow = await h.repos.families.findById(family.id);
    expect(familyRow?.deletedAt).toBeNull();
    expect(familyRow?.createdBy).toBe(diner.id);
  });

  it('removes external identities and push tokens', async () => {
    const h = createHarness();
    const user = await registerUser(h, 'apple@example.com');
    await h.repos.externalIdentities.create({
      userId: user.id,
      provider: 'apple',
      providerUserId: 'apple-sub-x',
    });
    (
      h.repos as unknown as { _state: { pushTokens: unknown[] } }
    )._state.pushTokens.push({ userId: user.id, deviceId: 'd1' });

    await h.purge.purgeAccount(user.id);

    expect(
      await h.repos.externalIdentities.findByProviderUserId(
        'apple',
        'apple-sub-x',
      ),
    ).toBeNull();
    expect(
      (
        h.repos as unknown as { _state: { pushTokens: unknown[] } }
      )._state.pushTokens,
    ).toHaveLength(0);
  });

  it('findDueCandidates only returns accounts past the 30-day window', async () => {
    const h = createHarness();
    const early = await registerUser(h, 'early@example.com');
    await h.auth.requestDeletion({ userId: early.id, password: PASSWORD });

    h.clock.advanceDays(10);
    const recent = await registerUser(h, 'recent@example.com');
    await h.auth.requestDeletion({ userId: recent.id, password: PASSWORD });

    h.clock.advanceDays(21); // early 已 31 天，recent 仅 21 天
    const due = await h.purge.findDueCandidates();
    expect(due.map((c) => c.userId)).toEqual([early.id]);
  });

  it('purgeDueAccounts processes every due account', async () => {
    const h = createHarness();
    const a = await registerUser(h, 'a@example.com');
    const b = await registerUser(h, 'b@example.com');
    await h.auth.requestDeletion({ userId: a.id, password: PASSWORD });
    await h.auth.requestDeletion({ userId: b.id, password: PASSWORD });
    h.clock.advanceDays(31);

    const results = await h.purge.purgeDueAccounts();
    expect(results.map((r) => r.userId).sort()).toEqual([a.id, b.id].sort());
    expect(results.every((r) => r.anonymized)).toBe(true);
  });

  it('is idempotent: a second purge of the same account is a no-op', async () => {
    const h = createHarness();
    const user = await registerUser(h, 'idem@example.com');
    await h.auth.requestDeletion({ userId: user.id, password: PASSWORD });
    h.clock.advanceDays(31);

    await h.purge.purgeAccount(user.id);
    const second = await h.purge.purgeAccount(user.id);
    expect(second.familiesLeft).toBe(0);
    expect(second.familiesDormant).toBe(0);

    const stored = await h.repos.users.findById(user.id);
    expect(stored?.email).toBe(`deleted+${user.id}@invalid`);
  });

  it('the purged user can no longer log in with the old credentials', async () => {
    const h = createHarness();
    const user = await registerUser(h, 'gone@example.com');
    await h.auth.requestDeletion({ userId: user.id, password: PASSWORD });
    h.clock.advanceDays(31);
    await h.purge.purgeAccount(user.id);

    await expect(
      h.auth.login({ email: 'gone@example.com', password: PASSWORD }),
    ).rejects.toMatchObject({ code: 'E0001' });
  });

  it('notifies remaining family members and deletes avatar variants on purge', async () => {
    const h = createHarness();
    const deletedPaths: string[] = [];
    const emitted: Array<{ familyId: string; type: string }> = [];

    const { AccountPurgeService } = await import('./account-purge.service');
    const purgeWithHooks = new AccountPurgeService(
      h.repos,
      h.config,
      h.clock,
      h.continuity,
      {
        familyMemberChanged: (familyId: string, payload: { type: string }) => {
          emitted.push({ familyId, type: payload.type });
        },
      } as never,
      {
        save: async () => {
          throw new Error('unused');
        },
        publicUrl: (p: string) => `https://api.example.com/uploads/${p}`,
        extractRelativePath: (url: string) => url.split('/uploads/')[1] ?? null,
        delete: async (p: string) => {
          deletedPaths.push(p);
        },
      },
    );

    const chef = await registerUser(h, 'notify-chef@example.com');
    const diner = await registerUser(h, 'notify-diner@example.com');
    const fam = await h.family.createFamily({
      userId: chef.id,
      name: '通知测试家',
    });
    await h.repos.familyMembers.addOrReactivate({
      familyId: fam.id,
      userId: diner.id,
      role: 'DINER',
    });
    await h.repos.users.updateProfile(chef.id, {
      avatarUrl: `https://api.example.com/uploads/avatars/${chef.id}/202611/abc123_thumb.webp`,
    });

    await h.auth.requestDeletion({ userId: chef.id, password: PASSWORD });
    h.clock.advanceDays(31);
    await purgeWithHooks.purgeAccount(chef.id);

    expect(emitted).toEqual([{ familyId: fam.id, type: 'leave' }]);
    expect(deletedPaths).toContain(`avatars/${chef.id}/202611/abc123_thumb.webp`);
    expect(deletedPaths).toContain(`avatars/${chef.id}/202611/abc123_cover.webp`);
    expect(deletedPaths).toContain(`avatars/${chef.id}/202611/abc123_original.webp`);
  });
});
