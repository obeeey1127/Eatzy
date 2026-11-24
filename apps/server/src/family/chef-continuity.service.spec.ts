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

async function countActiveChefs(
  h: ReturnType<typeof createHarness>,
  familyId: string,
): Promise<number> {
  const members = await h.repos.familyMembers.listActive(familyId);
  return members.filter((m) => m.membership.role === 'CHEF').length;
}

describe('ChefContinuityService — F6 角色直改已废弃', () => {
  it('rejects any changeRole call with E2013 + handoverRequired', async () => {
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
          targetUserId: dinerId,
          nextRole: 'CHEF',
        }),
      ERROR_CODES.FAMILY_ROLE_DIRECT_CHANGE_FORBIDDEN,
    );
    expect(err.details).toMatchObject({ handoverRequired: true });

    // 降级路径同样禁止
    await expectAppError(
      () =>
        h.continuity.changeRole({
          familyId: family.id,
          targetUserId: chefId,
          nextRole: 'DINER',
        }),
      ERROR_CODES.FAMILY_ROLE_DIRECT_CHANGE_FORBIDDEN,
    );

    const membership = await h.repos.familyMembers.findMembership(
      family.id,
      chefId,
    );
    expect(membership?.role).toBe('CHEF');
  });
});

describe('ChefContinuityService — F8 退出家庭', () => {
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

  it('cancels the leaver’s PENDING handover before leaving', async () => {
    const h = createHarness();
    const chefId = await registerUser(h, 'chef@example.com');
    const dinerId = await registerUser(h, 'diner@example.com');
    const family = await h.family.createFamily({ userId: chefId, name: '我家' });
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id,
      userId: dinerId,
      role: 'DINER',
    });

    const pending = await h.handovers.create({
      familyId: family.id,
      actorId: chefId,
      body: { targetUserId: dinerId, direction: 'CHEF_INVITE' },
    });

    await h.continuity.leaveFamily({ familyId: family.id, userId: dinerId });

    const stored = await h.repos.chefHandovers.findByIdForUpdate(
      family.id,
      pending.id,
    );
    expect(stored?.status).toBe('CANCELLED');
  });
});

describe('ChefContinuityService — 所有权移交', () => {
  it('transfers ownership to the earliest active member when the owner leaves', async () => {
    const h = createHarness();
    const ownerId = await registerUser(h, 'owner@example.com');
    const dinerId = await registerUser(h, 'diner@example.com');
    const family = await h.family.createFamily({ userId: ownerId, name: '我家' });
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id,
      userId: dinerId,
      role: 'DINER',
    });

    // 先通过交接把厨师让给 diner，owner 才能离开
    const req = await h.handovers.create({
      familyId: family.id,
      actorId: ownerId,
      body: { targetUserId: dinerId, direction: 'CHEF_INVITE' },
    });
    await h.handovers.accept({
      familyId: family.id,
      requestId: req.id,
      actorId: dinerId,
    });

    const outcome = await h.continuity.leaveFamily({
      familyId: family.id,
      userId: ownerId,
    });
    expect(outcome.transferredOwnerTo).toBe(dinerId);
    const stored = await h.repos.families.findById(family.id);
    expect(stored?.createdBy).toBe(dinerId);
    expect(await countActiveChefs(h, family.id)).toBe(1);
  });
});

describe('ChefContinuityService — F7 移除成员', () => {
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
});

describe('ChefContinuityService — forceLeave（注销）', () => {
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

    // 单厨师不变式：活跃 CHEF 恒为 1
    expect(await countActiveChefs(h, family.id)).toBe(1);
  });

  it('forceLeave demotes before promoting so uq_family_single_chef is never violated', async () => {
    const h = createHarness();
    const chefId = await registerUser(h, 'chef@example.com');
    const d1 = await registerUser(h, 'd1@example.com');
    const d2 = await registerUser(h, 'd2@example.com');
    const family = await h.family.createFamily({ userId: chefId, name: '我家' });
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id, userId: d1, role: 'DINER',
    });
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id, userId: d2, role: 'DINER',
    });

    await h.continuity.forceLeave({ familyId: family.id, userId: chefId });
    expect(await countActiveChefs(h, family.id)).toBe(1);

    const promoted = await h.repos.familyMembers.findActiveChef(family.id);
    expect(promoted?.membership.userId).toBe(d1);
  });

  it('forceLeave cancels the departing user’s PENDING handover', async () => {
    const h = createHarness();
    const chefId = await registerUser(h, 'chef@example.com');
    const dinerId = await registerUser(h, 'diner@example.com');
    const family = await h.family.createFamily({ userId: chefId, name: '我家' });
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id,
      userId: dinerId,
      role: 'DINER',
    });
    const pending = await h.handovers.create({
      familyId: family.id,
      actorId: chefId,
      body: { targetUserId: dinerId, direction: 'CHEF_INVITE' },
    });

    await h.continuity.forceLeave({ familyId: family.id, userId: chefId });

    const stored = await h.repos.chefHandovers.findByIdForUpdate(
      family.id,
      pending.id,
    );
    expect(stored?.status).toBe('CANCELLED');
    expect(await countActiveChefs(h, family.id)).toBe(1);
  });
});
