import { describe, expect, it } from 'vitest';
import { createInMemoryRepositories } from './in-memory-repositories';
import { UniqueConstraintError, UniqueSlotConflictError } from './ports';
import {
  isUniqueOrderDishConflict,
  isUniqueSlotConflict,
} from './drizzle-repositories';

/**
 * 内存仓库必须**忠实模拟** PG 侧的三条硬约束，否则单测抓不到真实顺序 bug：
 * 1. `uq_family_single_chef`（部分唯一索引）——先升级后降级会冲突；
 * 2. `uq_handover_pending`（每家庭至多 1 条 PENDING）；
 * 3. 事务回滚——回调抛错后不得留下部分写入。
 */
async function seedFamily() {
  const repos = createInMemoryRepositories();
  const chef = await repos.users.create({
    email: 'chef@example.com',
    nickname: '王建国',
  });
  const diner = await repos.users.create({
    email: 'diner@example.com',
    nickname: '李慧',
  });
  const family = await repos.families.createWithOwner({
    name: '我家',
    ownerId: chef.id,
  });
  await repos.familyMembers.addOrReactivate({
    familyId: family.id,
    userId: diner.id,
    role: 'DINER',
  });
  return { repos, chef, diner, family };
}

describe('InMemoryRepositories — uq_family_single_chef', () => {
  it('promoteToChef throws when another active chef already exists', async () => {
    const { repos, diner, family } = await seedFamily();
    await expect(
      repos.familyMembers.promoteToChef(family.id, diner.id),
    ).rejects.toBeInstanceOf(UniqueConstraintError);
    // 冲突后角色不得被改动
    const row = await repos.familyMembers.findMembership(family.id, diner.id);
    expect(row?.role).toBe('DINER');
  });

  it('demote-then-promote is the only legal order', async () => {
    const { repos, chef, diner, family } = await seedFamily();
    // 先升级 → 撞唯一索引（与 Drizzle 实现一致：抛 UniqueConstraintError）
    await expect(
      repos.familyMembers.promoteToChef(family.id, diner.id),
    ).rejects.toBeInstanceOf(UniqueConstraintError);
    const demoted = await repos.familyMembers.demoteChef(family.id, chef.id);
    expect(demoted).toBe(true);
    const promoted = await repos.familyMembers.promoteToChef(family.id, diner.id);
    expect(promoted).toBe(true);
    const active = await repos.familyMembers.listActive(family.id);
    expect(active.filter((m) => m.membership.role === 'CHEF')).toHaveLength(1);
  });

  it('addOrReactivate refuses to introduce a second active chef', async () => {
    const { repos, diner, family } = await seedFamily();
    await expect(
      repos.familyMembers.addOrReactivate({
        familyId: family.id,
        userId: diner.id,
        role: 'CHEF',
      }),
    ).rejects.toBeInstanceOf(UniqueConstraintError);
  });
});

describe('InMemoryRepositories — uq_handover_pending', () => {
  const base = {
    direction: 'CHEF_INVITE' as const,
    message: null,
  };

  it('rejects a second PENDING for the same family', async () => {
    const { repos, chef, diner, family } = await seedFamily();
    await repos.chefHandovers.create({
      ...base,
      familyId: family.id,
      initiatorId: chef.id,
      targetId: diner.id,
      expiresAt: new Date(Date.now() + 60_000),
    });
    await expect(
      repos.chefHandovers.create({
        ...base,
        familyId: family.id,
        initiatorId: diner.id,
        targetId: chef.id,
        direction: 'DINER_APPLY',
        expiresAt: new Date(Date.now() + 60_000),
      }),
    ).rejects.toBeInstanceOf(UniqueConstraintError);
  });

  it('allows a new PENDING once the previous one reaches a terminal state', async () => {
    const { repos, chef, diner, family } = await seedFamily();
    const first = await repos.chefHandovers.create({
      ...base,
      familyId: family.id,
      initiatorId: chef.id,
      targetId: diner.id,
      expiresAt: new Date(Date.now() + 60_000),
    });
    await repos.chefHandovers.transition(
      first.id,
      'PENDING',
      'CANCELLED',
      chef.id,
      new Date(),
    );
    await expect(
      repos.chefHandovers.create({
        ...base,
        familyId: family.id,
        initiatorId: chef.id,
        targetId: diner.id,
        expiresAt: new Date(Date.now() + 60_000),
      }),
    ).resolves.toMatchObject({ status: 'PENDING' });
  });

  it('transition is a CAS: a second accept on the same row returns null', async () => {
    const { repos, chef, diner, family } = await seedFamily();
    const req = await repos.chefHandovers.create({
      ...base,
      familyId: family.id,
      initiatorId: chef.id,
      targetId: diner.id,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const first = await repos.chefHandovers.transition(
      req.id,
      'PENDING',
      'ACCEPTED',
      diner.id,
      new Date(),
    );
    expect(first?.status).toBe('ACCEPTED');
    const second = await repos.chefHandovers.transition(
      req.id,
      'PENDING',
      'ACCEPTED',
      diner.id,
      new Date(),
    );
    expect(second).toBeNull();
  });
});

describe('InMemoryRepositories — 事务回滚', () => {
  it('rolls back every write made before the throw', async () => {
    const { repos, chef, diner, family } = await seedFamily();

    await expect(
      repos.transaction(async (tx) => {
        await tx.familyMembers.demoteChef(family.id, chef.id);
        await tx.chefHandovers.create({
          direction: 'CHEF_INVITE',
          message: null,
          familyId: family.id,
          initiatorId: chef.id,
          targetId: diner.id,
          expiresAt: new Date(Date.now() + 60_000),
        });
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    // 角色恢复：降级被撤销
    expect(
      (await repos.familyMembers.findMembership(family.id, chef.id))?.role,
    ).toBe('CHEF');
    // 写入被撤销：不留僵尸 PENDING 占住唯一索引槽位
    expect(await repos.chefHandovers.findPending(family.id)).toBeNull();
    // 槽位真的空了：可以再次发起
    await expect(
      repos.chefHandovers.create({
        direction: 'CHEF_INVITE',
        message: null,
        familyId: family.id,
        initiatorId: chef.id,
        targetId: diner.id,
        expiresAt: new Date(Date.now() + 60_000),
      }),
    ).resolves.toMatchObject({ status: 'PENDING' });
  });

  it('keeps writes when the callback resolves', async () => {
    const { repos, chef, diner, family } = await seedFamily();
    await repos.transaction(async (tx) => {
      await tx.familyMembers.demoteChef(family.id, chef.id);
      await tx.familyMembers.promoteToChef(family.id, diner.id);
    });
    const chefRow = await repos.familyMembers.findActiveChef(family.id);
    expect(chefRow?.membership.userId).toBe(diner.id);
  });

  it('rollback preserves Date instances and Map state', async () => {
    const { repos, chef, family } = await seedFamily();
    await expect(
      repos.transaction(async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    const row = await repos.familyMembers.findMembership(family.id, chef.id);
    expect(row?.joinedAt).toBeInstanceOf(Date);
  });
});

describe('isUniqueSlotConflict / isUniqueOrderDishConflict', () => {
  it('does not mistake uq_order_active_dish for a meal_orders slot conflict', () => {
    const dishClash = new UniqueConstraintError('uq_order_active_dish');
    expect(isUniqueSlotConflict(dishClash)).toBe(false);
    expect(isUniqueOrderDishConflict(dishClash)).toBe(true);
  });

  it('still recognises the slot constraint and unnamed slot conflicts', () => {
    expect(isUniqueSlotConflict(new UniqueConstraintError('uq_order_slot_active'))).toBe(true);
    expect(isUniqueSlotConflict(new UniqueSlotConflictError('23505'))).toBe(true);
    expect(isUniqueOrderDishConflict(new UniqueSlotConflictError('23505'))).toBe(false);
  });

  it('ignores unrelated unique violations', () => {
    const other = new UniqueConstraintError('uq_family_single_chef');
    expect(isUniqueSlotConflict(other)).toBe(false);
    expect(isUniqueOrderDishConflict(other)).toBe(false);
  });
});
