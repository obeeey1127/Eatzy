import { randomInt } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  ERROR_CODES,
  type CreateInviteCodeRequest,
  type DietaryAvoidTag,
  type Family,
  type FamilyListResponse,
  type FamilyMember,
  type FamilyMembersResponse,
  type InviteCodeResponse,
  type JoinFamilyResponse,
  type LeaveFamilyResponse,
  type MemberRole,
} from '@eatzy/shared';
import { AppException } from '../common/app-exception';
import { APP_CONFIG, type AppConfig } from '../common/config/app-config';
import { CLOCK, type Clock } from '../common/clock';
import {
  describeFamilyAway,
  type MemberAwayStatus,
  type RegionService,
} from '../common/region.service';
import {
  REPOSITORIES,
  type FamilyRecord,
  type MemberWithUser,
  type NewNotification,
  type Repositories,
} from '../db/repositories/ports';
import {
  ChefContinuityService,
  type ContinuityOutcome,
} from './chef-continuity.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { NotificationsService } from '../notifications/notifications.service';

/** 去混淆字符集：去掉 I/O/0/1，避免口头/手抄歧义。 */
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const INVITE_CODE_LENGTH = 8;
const INVITE_CODE_MAX_ATTEMPTS = 10;

/**
 * 家庭管理（F1-F8）+ 邀请码。
 *
 * 隔离约定：所有家庭内方法都必须接收来自 `FamilyGuard` 的 familyId，
 * 不接受调用方传入的其它来源。
 */
@Injectable()
export class FamilyService {
  constructor(
    @Inject(REPOSITORIES) private readonly repos: Repositories,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly continuity: ChefContinuityService,
    /** 可选实时广播：单测可不注入，成员变更事件因此变成 no-op。 */
    @Optional() private readonly realtime?: RealtimeService,
    /** v2.0 可选站内通知：成员变动写入接收人的通知中心。 */
    @Optional() private readonly notifications?: NotificationsService,
    /** v2.3 可选地区服务：成员变动后重算全家庭 away_since。 */
    @Optional() private readonly regions?: RegionService,
  ) {}

  // ============ F1 创建家庭 ============
  async createFamily(input: {
    userId: string;
    name: string;
  }): Promise<Family> {
    const name = input.name.trim();
    const family = await this.repos.families.createWithOwner({
      name,
      ownerId: input.userId,
    });
    const user = await this.repos.users.findById(input.userId);
    return this.toFamily(family, 'CHEF', 1, {
      userId: input.userId,
      nickname: user?.nickname ?? null,
    });
  }

  // ============ F2 我的家庭列表 ============
  async listFamilies(userId: string): Promise<FamilyListResponse> {
    const rows = await this.repos.families.listActiveForUser(userId);
    return {
      families: await Promise.all(
        rows.map(async (row) => {
          const chef = await this.repos.familyMembers.findActiveChef(
            row.family.id,
          );
          return this.toFamily(row.family, row.role, row.memberCount, {
            userId: chef?.membership.userId ?? null,
            nickname: chef?.user.nickname ?? null,
          });
        }),
      ),
    };
  }

  // ============ F3 凭邀请码加入 ============
  async joinFamily(input: {
    userId: string;
    code: string;
  }): Promise<JoinFamilyResponse> {
    const code = input.code.trim().toUpperCase();
    const invite = await this.repos.inviteCodes.findByCode(code);
    if (!invite) throw new AppException(ERROR_CODES.FAMILY_INVITE_INVALID);

    const now = this.clock.now();
    if (invite.revokedAt || invite.expiresAt <= now) {
      throw new AppException(ERROR_CODES.FAMILY_INVITE_INVALID);
    }

    const family = await this.repos.families.findById(invite.familyId);
    if (!family) throw new AppException(ERROR_CODES.FAMILY_INVITE_INVALID);
    if (family.deletedAt) throw new AppException(ERROR_CODES.FAMILY_DORMANT);

    const existing = await this.repos.familyMembers.findMembership(
      invite.familyId,
      input.userId,
    );
    if (existing && existing.status === 'active') {
      throw new AppException(ERROR_CODES.FAMILY_ALREADY_MEMBER);
    }

    // 占用名额 + 写入成员必须原子：名额被占用但成员写入失败会造成邀请码泄漏
    const joined = await this.repos.transaction(async (tx) => {
      const consumed = await tx.inviteCodes.consumeUse(invite.id);
      if (!consumed) throw new AppException(ERROR_CODES.FAMILY_INVITE_INVALID);

      const membership = await tx.familyMembers.addOrReactivate({
        familyId: invite.familyId,
        userId: input.userId,
        role: 'DINER',
      });

      const memberCount = await tx.familyMembers.countActive(invite.familyId);
      const user = await tx.users.findById(input.userId);
      const chef = await tx.familyMembers.findActiveChef(invite.familyId);
      this.realtime?.familyMemberChanged(invite.familyId, {
        type: 'join',
        userName: user?.nickname ?? '新成员',
      });
      return {
        family: this.toFamily(family, membership.role, memberCount, {
          userId: chef?.membership.userId ?? null,
          nickname: chef?.user.nickname ?? null,
        }),
        role: membership.role,
      };
    });

    const joiner = await this.repos.users.findById(input.userId);
    // v2.3：新成员加入后重算全家庭 away_since（相对当前大厨建立异地区间起点）。
    await this.regions?.syncFamilyAwaySince(invite.familyId);
    await this.notifyMemberChanged({
      familyId: invite.familyId,
      actorId: input.userId,
      changeType: 'join',
      userName: joiner?.nickname ?? '新成员',
    });
    return joined;
  }

  // ============ F4 生成邀请码（CHEF） ============
  async createInviteCode(input: {
    familyId: string;
    userId: string;
    options: CreateInviteCodeRequest;
  }): Promise<InviteCodeResponse> {
    const now = this.clock.now();
    if (input.options.revokePrevious) {
      await this.repos.inviteCodes.revokeActiveForFamily(input.familyId, now);
    }

    const expiresAt = new Date(
      now.getTime() + input.options.expiresInDays * 24 * 60 * 60 * 1000,
    );

    for (let attempt = 0; attempt < INVITE_CODE_MAX_ATTEMPTS; attempt += 1) {
      const code = generateInviteCode();
      const collision = await this.repos.inviteCodes.findByCode(code);
      if (collision) continue;
      const created = await this.repos.inviteCodes.create({
        familyId: input.familyId,
        code,
        createdBy: input.userId,
        expiresAt,
        maxUses: input.options.maxUses,
      });
      return {
        id: created.id,
        familyId: created.familyId,
        code: created.code,
        expiresAt: created.expiresAt.toISOString(),
        maxUses: created.maxUses,
        usedCount: created.usedCount,
        createdAt: created.createdAt.toISOString(),
      };
    }
    throw new AppException(
      ERROR_CODES.INTERNAL_ERROR,
      '邀请码生成失败，请重试',
    );
  }

  // ============ F5 成员列表 ============
  // ============ F5 成员列表 ============
  async listMembers(familyId: string): Promise<FamilyMembersResponse> {
    const family = await this.repos.families.findById(familyId);
    const ownerId = family?.createdBy ?? null;
    const members = await this.repos.familyMembers.listActive(familyId);
    // v2.3：为每位成员计算脱敏城市 + 异地/长期异地状态（大厨恒为不异地）。
    const away = describeFamilyAway(members, this.clock.now().getTime());
    return {
      members: members.map((m) =>
        toFamilyMember(m, ownerId, away.get(m.membership.userId)),
      ),
    };
  }

  // ============ F6 变更角色（CHEF） ============
  async updateMemberRole(input: {
    familyId: string;
    targetUserId: string;
    role: MemberRole;
  }): Promise<FamilyMember> {
    await this.continuity.changeRole({
      familyId: input.familyId,
      targetUserId: input.targetUserId,
      nextRole: input.role,
    });
    const family = await this.repos.families.findById(input.familyId);
    const members = await this.repos.familyMembers.listActive(input.familyId);
    const target = members.find(
      (m) => m.membership.userId === input.targetUserId,
    );
    if (!target) throw new AppException(ERROR_CODES.FAMILY_NOT_MEMBER);
    this.realtime?.familyMemberChanged(input.familyId, {
      type: 'role',
      userName: target.user.nickname,
    });
    const away = describeFamilyAway(members, this.clock.now().getTime());
    return toFamilyMember(target, family?.createdBy ?? null, away.get(input.targetUserId));
  }

  // ============ F7 移除成员（CHEF） ============
  async removeMember(input: {
    familyId: string;
    targetUserId: string;
    /** 操作者（大厨）；用于把操作用户排除在通知接收人之外。 */
    actorId?: string;
  }): Promise<ContinuityOutcome> {
    const target = await this.repos.users.findById(input.targetUserId);
    const outcome = await this.continuity.removeMember(input);
    this.realtime?.familyMemberChanged(input.familyId, {
      type: 'leave',
      userName: target?.nickname ?? '已注销用户',
    });
    await this.notifyMemberChanged({
      familyId: input.familyId,
      actorId: input.actorId ?? null,
      changeType: 'leave',
      userName: target?.nickname ?? '已注销用户',
    });
    return outcome;
  }

  // ============ F8 退出家庭 ============
  async leaveFamily(input: {
    familyId: string;
    userId: string;
  }): Promise<LeaveFamilyResponse> {
    const leaver = await this.repos.users.findById(input.userId);
    const outcome = await this.continuity.leaveFamily(input);
    this.realtime?.familyMemberChanged(input.familyId, {
      type: 'leave',
      userName: leaver?.nickname ?? '已注销用户',
    });
    await this.notifyMemberChanged({
      familyId: input.familyId,
      actorId: input.userId,
      changeType: 'leave',
      userName: leaver?.nickname ?? '已注销用户',
    });
    return {
      left: true,
      familyDormant: outcome.familyDormant,
      transferredOwnerTo: outcome.transferredOwnerTo,
    };
  }

  /**
   * v2.0 §7.2：成员加入/离开写入全体活跃成员的通知中心（排除操作者）。
   * 业务已提交，这里用独立事务写通知并广播；通知失败不影响家庭操作。
   */
  private async notifyMemberChanged(input: {
    familyId: string;
    actorId: string | null;
    changeType: 'join' | 'leave' | 'role';
    userName: string;
  }): Promise<void> {
    if (!this.notifications) return;
    try {
      const members = await this.repos.familyMembers.listActive(input.familyId);
      const rows: NewNotification[] = members
        .filter((m) => m.membership.userId !== input.actorId)
        .map((m) => ({
          familyId: input.familyId,
          recipientUserId: m.membership.userId,
          type: 'FAMILY_MEMBER_CHANGED',
          title: '家人变动',
          body:
            input.changeType === 'join'
              ? `${input.userName} 加入了家庭`
              : `${input.userName} 退出了家庭`,
          payload: {
            changeType: input.changeType,
            subjectName: input.userName,
          },
        }));
      if (rows.length === 0) return;
      const records = await this.repos.transaction((tx) =>
        this.notifications!.record(tx, rows),
      );
      await this.notifications.broadcast(records);
    } catch {
      // 通知是业务结果的附属证据，失败不反向影响家庭操作。
    }
  }

  private toFamily(
    family: FamilyRecord,
    role: MemberRole,
    memberCount?: number,
    chef?: { userId: string | null; nickname: string | null },
  ): Family {
    return {
      id: family.id,
      name: family.name,
      createdBy: family.createdBy,
      role,
      ...(memberCount !== undefined ? { memberCount } : {}),
      ...(chef !== undefined
        ? {
            currentChefUserId: chef.userId,
            currentChefNickname: chef.nickname,
          }
        : {}),
      createdAt: family.createdAt.toISOString(),
    };
  }
}

export function generateInviteCode(): string {
  let out = '';
  for (let i = 0; i < INVITE_CODE_LENGTH; i += 1) {
    out += INVITE_ALPHABET[randomInt(INVITE_ALPHABET.length)];
  }
  return out;
}

function toFamilyMember(
  member: MemberWithUser,
  ownerId: string | null,
  away?: MemberAwayStatus,
): FamilyMember {
  return {
    id: member.membership.id,
    familyId: member.membership.familyId,
    userId: member.membership.userId,
    nickname: member.user.nickname,
    avatarUrl: member.user.avatarUrl,
    role: member.membership.role,
    status: member.membership.status,
    isOwner: ownerId === member.membership.userId,
    joinedAt: member.membership.joinedAt.toISOString(),
    // v2.3 异地展示（脱敏城市，绝不包含 IP）
    lastRegion: away?.lastRegion ?? null,
    isAwayFromChef: away?.isAwayFromChef ?? false,
    isLongTermAway: away?.isLongTermAway ?? false,
    awaySince: away?.awaySince ?? null,
    // v2.4 忌口档案（仅家庭内可见）
    dietaryAvoidTags: (member.user.dietaryAvoidTags ?? []) as DietaryAvoidTag[],
    dietaryNote: member.user.dietaryNote ?? null,
  };
}
