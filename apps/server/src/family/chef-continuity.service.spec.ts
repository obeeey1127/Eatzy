import { describe, expect, it } from 'vitest';
import { ERROR_CODES } from '@eatzy/shared';
import { createHarness } from '../test-support/harness';
import { AppException } from '../common/app-exception';

const PASSWORD = 'correct horse battery';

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

async function registerUser(h: ReturnType<typeof createHarness>, email: string) {
  const session = await h.auth.register({ email, password: PASSWORD });
  return session.user.id;
}

describe('ChefContinuityService — 最后一位大厨兜底', () => {
  it('refuses to demote the last CHEF while other active members remain (E2004 + candidates)', async () => {
    const h = createHarness();
    const chefId = await registerUser(h, 'chef@example.com');
    const dinerId = await registerUser(h, 'diner@example.com');
    const family = await h.family.createFamily({ userId: chefId, name: '我家' });
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id,
      userId: dinerId,
      role: 'DINER',
    });

    const err = await expectAppError(
      () =>
        h.continuity.changeRole({
          familyId: family.id,
          targetUserId: chefId,
          nextRole: 'DINER',
        }),
      ERROR_CODES.FAMILY_LAST_CHEF,
    );
    const candidates = (err.details as { candidates: { userId: string }[] })
      .candidates;
    expect(candidates.map((c) => c.userId)).toEqual([dinerId]);

    // 角色未被改动
    const membership = await h.repos.familyMembers.findMembership(
      family.id,
      chefId,
    );
    expect(membership?.role).toBe('CHEF');
  });

  it('allows demotion once another CHEF exists', async () => {
    const h = createHarness();
    const chefId = await registerUser(h, 'chef@example.com');
    const dinerId = await registerUser(h, 'diner@example.com');
    const family = await h.family.createFamily({ userId: chefId, name: '我家' });
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id,
      userId: dinerId,
      role: 'CHEF',
    });

    await h.continuity.changeRole({
      familyId: family.id,
      targetUserId: chefId,
      nextRole: 'DINER',
    });
    const membership = await h.repos.familyMembers.findMembership(
      family.id,
      chefId,
    );
    expect(membership?.role).toBe('DINER');
  });

  it('allows the last CHEF to leave only when they are also the last member, then dormants the family', async () => {
    const h = createHarness();
    const chefId = await registerUser(h, 'chef@example.com');
    const family = await h.family.createFamily({ userId: chefId, name: '独居' });

    const outcome = await h.continuity.leaveFamily({
      familyId: family.id,
      userId: chefId,
    });
    expect(outcome.familyDormant).toBe(true);

    const stored = await h.repos.families.findById(family.id);
    expect(stored?.deletedAt).not.toBeNull();
  });

  it('blocks the last CHEF from leaving while other members remain (E2004)', async () => {
    const h = createHarness();
    const chefId = await registerUser(h, 'chef@example.com');
    const dinerId = await registerUser(h, 'diner@example.com');
    const family = await h.family.createFamily({ userId: chefId, name: '我家' });
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id,
      userId: dinerId,
      role: 'DINER',
    });

    const err = await expectAppError(
      () => h.continuity.leaveFamily({ familyId: family.id, userId: chefId }),
      ERROR_CODES.FAMILY_LAST_CHEF,
    );
    expect(
      (err.details as { candidates: { userId: string }[] }).candidates[0]?.userId,
    ).toBe(dinerId);
  });

  it('lets a DINER leave freely and keeps the family active', async () => {
    const h = createHarness();
    const chefId = await registerUser(h, 'chef@example.com');
    const dinerId = await registerUser(h, 'diner@example.com');
    const family = await h.family.createFamily({ userId: chefId, name: '我家' });
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id,
      userId: dinerId,
      role: 'DINER',
    });

    const outcome = await h.continuity.leaveFamily({
      familyId: family.id,
      userId: dinerId,
    });
    expect(outcome.familyDormant).toBe(false);

    const membership = await h.repos.familyMembers.findMembership(
      family.id,
      dinerId,
    );
    expect(membership?.status).toBe('left');
    expect(membership?.leftAt).not.toBeNull();

    const stored = await h.repos.families.findById(family.id);
    expect(stored?.deletedAt).toBeNull();
  });

  it('transfers ownership to the earliest active CHEF when the owner leaves', async () => {
    const h = createHarness();
    const ownerId = await registerUser(h, 'owner@example.com');
    const chefId = await registerUser(h, 'chef@example.com');
    const dinerId = await registerUser(h, 'diner@example.com');
    const family = await h.family.createFamily({ userId: ownerId, name: '我家' });
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id,
      userId: dinerId,
      role: 'DINER',
    });
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id,
      userId: chefId,
      role: 'CHEF',
    });

    const outcome = await h.continuity.leaveFamily({
      familyId: family.id,
      userId: ownerId,
    });
    expect(outcome.transferredOwnerTo).toBe(chefId);
    const stored = await h.repos.families.findById(family.id);
    expect(stored?.createdBy).toBe(chefId);
  });

  it('transfers ownership to the earliest active member when no other CHEF exists', async () => {
    const h = createHarness();
    const ownerId = await registerUser(h, 'owner@example.com');
    const dinerId = await registerUser(h, 'diner@example.com');
    const family = await h.family.createFamily({ userId: ownerId, name: '我家' });
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id,
      userId: dinerId,
      role: 'DINER',
    });

    // 先提升 diner 为 CHEF 才能让 owner 离开
    await h.continuity.changeRole({
      familyId: family.id,
      targetUserId: dinerId,
      nextRole: 'CHEF',
    });
    const outcome = await h.continuity.leaveFamily({
      familyId: family.id,
      userId: ownerId,
    });
    expect(outcome.transferredOwnerTo).toBe(dinerId);
  });

  it('removeMember enforces the last-CHEF rule', async () => {
    const h = createHarness();
    const chefId = await registerUser(h, 'chef@example.com');
    const dinerId = await registerUser(h, 'diner@example.com');
    const family = await h.family.createFamily({ userId: chefId, name: '我家' });
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id,
      userId: dinerId,
      role: 'DINER',
    });

    await expectAppError(
      () =>
        h.continuity.removeMember({
          familyId: family.id,
          targetUserId: chefId,
        }),
      ERROR_CODES.FAMILY_LAST_CHEF,
    );

    // 移除食客是允许的
    const outcome = await h.continuity.removeMember({
      familyId: family.id,
      targetUserId: dinerId,
    });
    expect(outcome.familyDormant).toBe(false);
  });

  it('forceLeave (account deletion) never blocks: promotes a successor instead of E2004', async () => {
    const h = createHarness();
    const chefId = await registerUser(h, 'chef@example.com');
    const dinerId = await registerUser(h, 'diner@example.com');
    const family = await h.family.createFamily({ userId: chefId, name: '我家' });
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id,
      userId: dinerId,
      role: 'DINER',
    });

    const outcome = await h.continuity.forceLeave({
      familyId: family.id,
      userId: chefId,
    });
    expect(outcome.familyDormant).toBe(false);

    const successor = await h.repos.familyMembers.findMembership(
      family.id,
      dinerId,
    );
    expect(successor?.role).toBe('CHEF');
    expect(successor?.status).toBe('active');

    const departed = await h.repos.familyMembers.findMembership(
      family.id,
      chefId,
    );
    expect(departed?.status).toBe('left');
  });
});
