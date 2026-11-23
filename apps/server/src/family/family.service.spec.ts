import { describe, expect, it } from 'vitest';
import { ERROR_CODES, FamilyMemberSchema, FamilySchema } from '@eatzy/shared';
import { createHarness } from '../test-support/harness';
import { AppException } from '../common/app-exception';
import { generateInviteCode } from './family.service';

const PASSWORD = 'correct horse battery';
const UNKNOWN_CODE = 'ZZZZZZZZ';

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

async function seedFamily() {
  const h = createHarness();
  const chef = await h.auth.register({
    email: 'chef@example.com',
    password: PASSWORD,
    nickname: '大厨',
  });
  const diner = await h.auth.register({
    email: 'diner@example.com',
    password: PASSWORD,
    nickname: '食客',
  });
  const family = await h.family.createFamily({
    userId: chef.user.id,
    name: '我家',
  });
  return { h, chef, diner, family };
}

describe('FamilyService — F1/F2 创建与列表', () => {
  it('creates a family and makes the creator CHEF', async () => {
    const { h, chef, family } = await seedFamily();
    expect(() => FamilySchema.parse(family)).not.toThrow();
    expect(family.role).toBe('CHEF');
    expect(family.createdBy).toBe(chef.user.id);
    expect(family.memberCount).toBe(1);

    const membership = await h.repos.familyMembers.findMembership(
      family.id,
      chef.user.id,
    );
    expect(membership?.role).toBe('CHEF');
    expect(membership?.status).toBe('active');
  });

  it('lists only the caller’s active families', async () => {
    const { h, chef, diner, family } = await seedFamily();
    const otherFamily = await h.family.createFamily({
      userId: diner.user.id,
      name: '别人家',
    });

    const chefList = await h.family.listFamilies(chef.user.id);
    expect(chefList.families.map((f) => f.id)).toEqual([family.id]);

    const dinerList = await h.family.listFamilies(diner.user.id);
    expect(dinerList.families.map((f) => f.id)).toEqual([otherFamily.id]);
  });

  it('hides dormant families from the list', async () => {
    const { h, chef, family } = await seedFamily();
    await h.repos.families.setDormant(family.id, new Date());
    const list = await h.family.listFamilies(chef.user.id);
    expect(list.families).toHaveLength(0);
  });
});

describe('FamilyService — F3 邀请码加入', () => {
  it('joins with a valid code as DINER and increments used_count', async () => {
    const { h, chef, diner, family } = await seedFamily();
    const invite = await h.family.createInviteCode({
      familyId: family.id,
      userId: chef.user.id,
      options: { maxUses: 20, expiresInDays: 30, revokePrevious: false },
    });

    const joined = await h.family.joinFamily({
      userId: diner.user.id,
      code: invite.code,
    });
    expect(joined.role).toBe('DINER');
    expect(joined.family.id).toBe(family.id);
    expect(joined.family.memberCount).toBe(2);

    const stored = await h.repos.inviteCodes.findByCode(invite.code);
    expect(stored?.usedCount).toBe(1);
  });

  it('rejects an unknown code with E2003', async () => {
    const { h, diner } = await seedFamily();
    await expectAppError(
      () => h.family.joinFamily({ userId: diner.user.id, code: UNKNOWN_CODE }),
      ERROR_CODES.FAMILY_INVITE_INVALID,
    );
  });

  it('rejects an expired code', async () => {
    const { h, chef, diner, family } = await seedFamily();
    const invite = await h.family.createInviteCode({
      familyId: family.id,
      userId: chef.user.id,
      options: { maxUses: 20, expiresInDays: 1, revokePrevious: false },
    });
    h.clock.advanceDays(2);
    await expectAppError(
      () => h.family.joinFamily({ userId: diner.user.id, code: invite.code }),
      ERROR_CODES.FAMILY_INVITE_INVALID,
    );
  });

  it('rejects a revoked code', async () => {
    const { h, chef, diner, family } = await seedFamily();
    const invite = await h.family.createInviteCode({
      familyId: family.id,
      userId: chef.user.id,
      options: { maxUses: 20, expiresInDays: 30, revokePrevious: false },
    });
    await h.repos.inviteCodes.revokeActiveForFamily(family.id, new Date());
    await expectAppError(
      () => h.family.joinFamily({ userId: diner.user.id, code: invite.code }),
      ERROR_CODES.FAMILY_INVITE_INVALID,
    );
  });

  it('enforces max_uses', async () => {
    const { h, chef, diner, family } = await seedFamily();
    const extra = await h.auth.register({
      email: 'extra@example.com',
      password: PASSWORD,
    });
    const invite = await h.family.createInviteCode({
      familyId: family.id,
      userId: chef.user.id,
      options: { maxUses: 1, expiresInDays: 30, revokePrevious: false },
    });

    await h.family.joinFamily({ userId: diner.user.id, code: invite.code });
    await expectAppError(
      () => h.family.joinFamily({ userId: extra.user.id, code: invite.code }),
      ERROR_CODES.FAMILY_INVITE_INVALID,
    );
  });

  it('rejects joining a dormant family with E2006', async () => {
    const { h, chef, diner, family } = await seedFamily();
    const invite = await h.family.createInviteCode({
      familyId: family.id,
      userId: chef.user.id,
      options: { maxUses: 20, expiresInDays: 30, revokePrevious: false },
    });
    await h.repos.families.setDormant(family.id, new Date());
    await expectAppError(
      () => h.family.joinFamily({ userId: diner.user.id, code: invite.code }),
      ERROR_CODES.FAMILY_DORMANT,
    );
  });

  it('rejects an existing active member with E2005', async () => {
    const { h, chef, family } = await seedFamily();
    const invite = await h.family.createInviteCode({
      familyId: family.id,
      userId: chef.user.id,
      options: { maxUses: 20, expiresInDays: 30, revokePrevious: false },
    });
    await expectAppError(
      () => h.family.joinFamily({ userId: chef.user.id, code: invite.code }),
      ERROR_CODES.FAMILY_ALREADY_MEMBER,
    );
  });

  it('reactivates a previously-left member instead of duplicating the row', async () => {
    const { h, chef, diner, family } = await seedFamily();
    const invite = await h.family.createInviteCode({
      familyId: family.id,
      userId: chef.user.id,
      options: { maxUses: 20, expiresInDays: 30, revokePrevious: false },
    });
    await h.family.joinFamily({ userId: diner.user.id, code: invite.code });
    await h.family.leaveFamily({
      familyId: family.id,
      userId: diner.user.id,
    });

    const rejoined = await h.family.joinFamily({
      userId: diner.user.id,
      code: invite.code,
    });
    expect(rejoined.role).toBe('DINER');

    const membership = await h.repos.familyMembers.findMembership(
      family.id,
      diner.user.id,
    );
    expect(membership?.status).toBe('active');
    expect(membership?.leftAt).toBeNull();
  });
});

describe('FamilyService — F4 生成邀请码', () => {
  it('generates an 8-char code from the unambiguous alphabet', async () => {
    const { h, chef, family } = await seedFamily();
    const invite = await h.family.createInviteCode({
      familyId: family.id,
      userId: chef.user.id,
      options: { maxUses: 20, expiresInDays: 30, revokePrevious: false },
    });
    expect(invite.code).toHaveLength(8);
    expect(invite.code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
    expect(invite.maxUses).toBe(20);
    expect(invite.usedCount).toBe(0);
  });

  it('never emits ambiguous characters across many generations', () => {
    for (let i = 0; i < 500; i += 1) {
      expect(generateInviteCode()).toMatch(
        /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/,
      );
    }
  });

  it('revokePrevious invalidates the older code', async () => {
    const { h, chef, diner, family } = await seedFamily();
    const first = await h.family.createInviteCode({
      familyId: family.id,
      userId: chef.user.id,
      options: { maxUses: 20, expiresInDays: 30, revokePrevious: false },
    });
    await h.family.createInviteCode({
      familyId: family.id,
      userId: chef.user.id,
      options: { maxUses: 20, expiresInDays: 30, revokePrevious: true },
    });

    await expectAppError(
      () => h.family.joinFamily({ userId: diner.user.id, code: first.code }),
      ERROR_CODES.FAMILY_INVITE_INVALID,
    );
  });

  it('respects expiresInDays', async () => {
    const { h, chef, family } = await seedFamily();
    const invite = await h.family.createInviteCode({
      familyId: family.id,
      userId: chef.user.id,
      options: { maxUses: 5, expiresInDays: 7, revokePrevious: false },
    });
    const created = new Date(invite.createdAt).getTime();
    const expires = new Date(invite.expiresAt).getTime();
    expect(expires - created).toBe(7 * 24 * 60 * 60 * 1000);
  });
});

describe('FamilyService — F5/F6/F7 成员管理', () => {
  it('lists members with isOwner flags and valid contracts', async () => {
    const { h, chef, diner, family } = await seedFamily();
    const invite = await h.family.createInviteCode({
      familyId: family.id,
      userId: chef.user.id,
      options: { maxUses: 20, expiresInDays: 30, revokePrevious: false },
    });
    await h.family.joinFamily({ userId: diner.user.id, code: invite.code });

    const { members } = await h.family.listMembers(family.id);
    expect(members).toHaveLength(2);
    for (const m of members) {
      expect(() => FamilyMemberSchema.parse(m)).not.toThrow();
    }
    expect(members.find((m) => m.userId === chef.user.id)?.isOwner).toBe(true);
    expect(members.find((m) => m.userId === diner.user.id)?.isOwner).toBe(false);
  });

  it('promotes a DINER to CHEF and returns the updated member', async () => {
    const { h, chef, diner, family } = await seedFamily();
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id,
      userId: diner.user.id,
      role: 'DINER',
    });
    const updated = await h.family.updateMemberRole({
      familyId: family.id,
      targetUserId: diner.user.id,
      role: 'CHEF',
    });
    expect(updated.role).toBe('CHEF');
    expect(updated.nickname).toBe('食客');
    void chef;
  });

  it('blocks demoting the last CHEF (E2004 with candidates)', async () => {
    const { h, chef, diner, family } = await seedFamily();
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id,
      userId: diner.user.id,
      role: 'DINER',
    });
    const err = await expectAppError(
      () =>
        h.family.updateMemberRole({
          familyId: family.id,
          targetUserId: chef.user.id,
          role: 'DINER',
        }),
      ERROR_CODES.FAMILY_LAST_CHEF,
    );
    expect(
      (err.details as { candidates: { userId: string }[] }).candidates[0]
        ?.userId,
    ).toBe(diner.user.id);
  });

  it('removes a member (status=left)', async () => {
    const { h, chef, diner, family } = await seedFamily();
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id,
      userId: diner.user.id,
      role: 'DINER',
    });
    const outcome = await h.family.removeMember({
      familyId: family.id,
      targetUserId: diner.user.id,
    });
    expect(outcome.familyDormant).toBe(false);
    const membership = await h.repos.familyMembers.findMembership(
      family.id,
      diner.user.id,
    );
    expect(membership?.status).toBe('left');
    void chef;
  });
});

describe('FamilyService — F8 退出家庭', () => {
  it('returns familyDormant when the last member leaves', async () => {
    const { h, chef, family } = await seedFamily();
    const res = await h.family.leaveFamily({
      familyId: family.id,
      userId: chef.user.id,
    });
    expect(res).toEqual({
      left: true,
      familyDormant: true,
      transferredOwnerTo: null,
    });
  });

  it('returns transferredOwnerTo when the owner leaves', async () => {
    const { h, chef, diner, family } = await seedFamily();
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id,
      userId: diner.user.id,
      role: 'CHEF',
    });
    const res = await h.family.leaveFamily({
      familyId: family.id,
      userId: chef.user.id,
    });
    expect(res.transferredOwnerTo).toBe(diner.user.id);
  });

  it('blocks the last CHEF from leaving while others remain (E2004)', async () => {
    const { h, chef, diner, family } = await seedFamily();
    await h.repos.familyMembers.addOrReactivate({
      familyId: family.id,
      userId: diner.user.id,
      role: 'DINER',
    });
    await expectAppError(
      () => h.family.leaveFamily({ familyId: family.id, userId: chef.user.id }),
      ERROR_CODES.FAMILY_LAST_CHEF,
    );
  });
});
