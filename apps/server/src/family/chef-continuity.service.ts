import { Inject, Injectable, Optional } from '@nestjs/common';
import { ERROR_CODES, type MemberRole } from '@eatzy/shared';
import { AppException } from '../common/app-exception';
import { CLOCK, type Clock } from '../common/clock';
import type { RegionService } from '../common/region.service';
import {
  REPOSITORIES,
  type MemberWithUser,
  type Repositories,
} from '../db/repositories/ports';

export interface ChefCandidate {
  userId: string;
  nickname: string;
  role: MemberRole;
}

export interface ContinuityOutcome {
  /** 家庭已无活跃成员 → 已标记休眠（deleted_at）。 */
  familyDormant: boolean;
  /** 创建者移交目标（未发生移交为 null）。 */
  transferredOwnerTo: string | null;
}

export interface DepartureAssessment {
  /** 操作后家庭内剩余的活跃成员（不含离开者）。 */
  others: MemberWithUser[];
  /** 操作后剩余活跃大厨数。 */
  remainingChefs: number;
  /** 建议升级为大厨的候选（保持 join 顺序）。 */
  candidates: ChefCandidate[];
  /** 操作后家庭将无活跃成员。 */
  familyWillBeEmpty: boolean;
}

function toCandidates(members: MemberWithUser[]): ChefCandidate[] {
  return members.map((m) => ({
    userId: m.membership.userId,
    nickname: m.user.nickname,
    role: m.membership.role,
  }));
}

/**
 * 「最后一位大厨」兜底 + 角色变更收敛服务（docs/05 §3.2）。
 *
 * 四个入口统一走这里：降级角色（F6）、移除成员（F7）、退出家庭（F8），
 * 以及注销账号时的强制退出（AccountPurgeService）。
 *
 * v1.1 规则：
 * 1. 角色只能通过「厨师交接」变更 → F6 一律 `E2013`；
 * 2. 唯一厨师且仍有其他活跃成员时 F7/F8 → `E2004`（请先交接）；
 * 3. 家庭无其他活跃成员 → 允许离开，家庭休眠；
 * 4. 注销强制退出不可被阻塞：必须先 `demoteChef` 再 `promoteToChef`
 *    （顺序铁律，否则撞 `uq_family_single_chef`）；
 * 5. 任何离开路径都要清理该用户的 PENDING 交接申请。
 */
@Injectable()
export class ChefContinuityService {
  constructor(
    @Inject(REPOSITORIES) private readonly repos: Repositories,
    @Inject(CLOCK) private readonly clock: Clock,
    /** v2.3 可选地区服务：注销强制退出触发大厨继任后重算 away_since。 */
    @Optional() private readonly regions?: RegionService,
  ) {}

  /** 评估「某人离开家庭」的后果，不产生任何写入。 */
  async assessDeparture(
    familyId: string,
    userId: string,
    tx: Repositories = this.repos,
  ): Promise<DepartureAssessment> {
    const active = await tx.familyMembers.listActive(familyId);
    const others = active.filter((m) => m.membership.userId !== userId);
    const remainingChefs = others.filter(
      (m) => m.membership.role === 'CHEF',
    ).length;
    return {
      others,
      remainingChefs,
      candidates: toCandidates(others),
      familyWillBeEmpty: others.length === 0,
    };
  }

  /**
   * F6：变更成员角色 —— v1.1 已废弃。
   * 保留方法签名以缩小改动面；任何调用一律 `E2013`。
   */
  async changeRole(_input: {
    familyId: string;
    targetUserId: string;
    nextRole: MemberRole;
  }): Promise<void> {
    throw new AppException(
      ERROR_CODES.FAMILY_ROLE_DIRECT_CHANGE_FORBIDDEN,
      undefined,
      { handoverRequired: true },
    );
  }

  /**
   * F7：移除成员。目标若是唯一活跃厨师且仍有其他活跃成员 → `E2004`。
   * 目标即最后一位成员 → 允许，家庭休眠。
   */
  async removeMember(input: {
    familyId: string;
    targetUserId: string;
  }): Promise<ContinuityOutcome> {
    return this.repos.transaction(async (tx) => {
      const membership = await tx.familyMembers.findMembership(
        input.familyId,
        input.targetUserId,
      );
      if (!membership || membership.status !== 'active') {
        throw new AppException(
          ERROR_CODES.FAMILY_NOT_MEMBER,
          '该成员不在家庭中',
        );
      }
      const assessment = await this.assessDeparture(
        input.familyId,
        input.targetUserId,
        tx,
      );
      this.assertChefContinuity(assessment, membership.role);
      // 移除前清理该用户参与的 PENDING 交接，避免僵尸申请占住唯一槽位
      await tx.chefHandovers.cancelPendingForUser(
        input.familyId,
        input.targetUserId,
        this.clock.now(),
      );
      return this.finalizeDeparture(
        tx,
        input.familyId,
        input.targetUserId,
        assessment,
      );
    });
  }

  /** F8：主动退出家庭。 */
  async leaveFamily(input: {
    familyId: string;
    userId: string;
  }): Promise<ContinuityOutcome> {
    return this.repos.transaction(async (tx) => {
      const membership = await tx.familyMembers.findMembership(
        input.familyId,
        input.userId,
      );
      if (!membership || membership.status !== 'active') {
        throw new AppException(
          ERROR_CODES.FAMILY_NOT_MEMBER,
          '你不是该家庭的活跃成员',
        );
      }
      const assessment = await this.assessDeparture(
        input.familyId,
        input.userId,
        tx,
      );
      this.assertChefContinuity(assessment, membership.role);
      await tx.chefHandovers.cancelPendingForUser(
        input.familyId,
        input.userId,
        this.clock.now(),
      );
      return this.finalizeDeparture(
        tx,
        input.familyId,
        input.userId,
        assessment,
      );
    });
  }

  /**
   * 注销账号时的强制退出：不允许因「最后一位大厨」阻塞账号注销。
   *
   * ⚠️ 顺序铁律：若离开者是当前唯一厨师且家庭仍有其他成员，
   * 必须先 `demoteChef` 再 `promoteToChef`，否则直接升级继任者会撞
   * `uq_family_single_chef`（部分唯一索引不可延迟）。
   */
  async forceLeave(input: {
    familyId: string;
    userId: string;
  }): Promise<ContinuityOutcome> {
    const outcome = await this.repos.transaction(async (tx) => {
      const membership = await tx.familyMembers.findMembership(
        input.familyId,
        input.userId,
      );
      if (!membership || membership.status !== 'active') {
        return { familyDormant: false, transferredOwnerTo: null };
      }
      const assessment = await this.assessDeparture(
        input.familyId,
        input.userId,
        tx,
      );
      if (
        membership.role === 'CHEF' &&
        assessment.remainingChefs === 0 &&
        assessment.others.length > 0
      ) {
        const successor = assessment.others[0];
        if (successor) {
          // 先降级自己，再升级继任者（顺序不可调换）
          const demoted = await tx.familyMembers.demoteChef(
            input.familyId,
            input.userId,
          );
          if (demoted) {
            await tx.familyMembers.promoteToChef(
              input.familyId,
              successor.membership.userId,
            );
          }
          const refreshed = await tx.familyMembers.listActive(input.familyId);
          const nextOthers = refreshed.filter(
            (m) => m.membership.userId !== input.userId,
          );
          assessment.others = nextOthers;
          assessment.remainingChefs = nextOthers.filter(
            (m) => m.membership.role === 'CHEF',
          ).length;
          assessment.candidates = toCandidates(nextOthers);
          assessment.familyWillBeEmpty = nextOthers.length === 0;
        }
      }
      await tx.chefHandovers.cancelPendingForUser(
        input.familyId,
        input.userId,
        this.clock.now(),
      );
      return this.finalizeDeparture(
        tx,
        input.familyId,
        input.userId,
        assessment,
      );
    });
    // v2.3：注销强制退出可能触发大厨继任 → 重算剩余成员的 away_since。
    await this.regions?.syncFamilyAwaySince(input.familyId);
    return outcome;
  }

  private assertChefContinuity(
    assessment: DepartureAssessment,
    departingRole: MemberRole,
  ): void {
    if (departingRole !== 'CHEF') return;
    if (assessment.remainingChefs > 0) return;
    if (assessment.familyWillBeEmpty) return; // 最后一位成员：允许，家庭休眠
    throw new AppException(ERROR_CODES.FAMILY_LAST_CHEF, undefined, {
      candidates: assessment.candidates,
    });
  }

  private async finalizeDeparture(
    tx: Repositories,
    familyId: string,
    departingUserId: string,
    assessment: DepartureAssessment,
  ): Promise<ContinuityOutcome> {
    const at = this.clock.now();
    await tx.familyMembers.setLeft(familyId, departingUserId, at);

    const family = await tx.families.findById(familyId);
    let transferredOwnerTo: string | null = null;

    if (family && family.createdBy === departingUserId && !assessment.familyWillBeEmpty) {
      const successor =
        assessment.others.find((m) => m.membership.role === 'CHEF') ??
        assessment.others[0];
      if (successor) {
        await tx.families.transferOwnership(
          familyId,
          successor.membership.userId,
        );
        transferredOwnerTo = successor.membership.userId;
      }
    }

    let familyDormant = false;
    if (assessment.familyWillBeEmpty) {
      await tx.families.setDormant(familyId, at);
      familyDormant = true;
    }

    return { familyDormant, transferredOwnerTo };
  }
}
