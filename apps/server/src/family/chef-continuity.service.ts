import { Inject, Injectable } from '@nestjs/common';
import { ERROR_CODES, type MemberRole } from '@eatzy/shared';
import { AppException } from '../common/app-exception';
import { CLOCK, type Clock } from '../common/clock';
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
 * 「最后一位大厨」兜底服务（docs/03 §7.2）。
 *
 * 三个入口统一走这里：降级角色（F6）、移除成员（F7）、退出家庭（F8），
 * 以及注销账号时的强制退出（AccountPurgeService）。
 *
 * 规则：
 * 1. 操作后活跃大厨数归零且有其他活跃成员 → `E2004`，`details.candidates` 给出
 *    可一键升级的成员名单；
 * 2. 家庭无其他活跃成员 → 允许操作，家庭标记 `deleted_at` 进入休眠态；
 * 3. 创建者退出/被移除 → 自动按「最早的活跃大厨 → 最早的活跃成员」移交；
 * 4. 注销强制退出不可被阻塞：先把最早的活跃成员提升为大厨，再执行退出。
 */
@Injectable()
export class ChefContinuityService {
  constructor(
    @Inject(REPOSITORIES) private readonly repos: Repositories,
    @Inject(CLOCK) private readonly clock: Clock,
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
   * F6：变更成员角色。
   * 降级大厨时若活跃大厨将归零 → `E2004` + candidates。
   */
  async changeRole(input: {
    familyId: string;
    targetUserId: string;
    nextRole: MemberRole;
  }): Promise<void> {
    const { familyId, targetUserId, nextRole } = input;
    const membership = await this.repos.familyMembers.findMembership(
      familyId,
      targetUserId,
    );
    if (!membership || membership.status !== 'active') {
      throw new AppException(ERROR_CODES.FAMILY_NOT_MEMBER, '该成员不在家庭中');
    }
    if (membership.role === nextRole) return;

    if (membership.role === 'CHEF' && nextRole === 'DINER') {
      const assessment = await this.assessDeparture(familyId, targetUserId);
      if (assessment.remainingChefs === 0) {
        throw new AppException(ERROR_CODES.FAMILY_LAST_CHEF, undefined, {
          candidates: assessment.candidates,
        });
      }
    }
    await this.repos.familyMembers.setRole(familyId, targetUserId, nextRole);
  }

  /**
   * F7：移除成员。最后一位大厨且仍有其他活跃成员 → `E2004`。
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
      return this.finalizeDeparture(tx, input.familyId, input.targetUserId, assessment);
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
      return this.finalizeDeparture(tx, input.familyId, input.userId, assessment);
    });
  }

  /**
   * 注销账号时的强制退出：不允许因「最后一位大厨」阻塞账号注销。
   * 若离开会使活跃大厨归零但家庭仍有其他成员 → 先把最早的成员提升为大厨。
   */
  async forceLeave(input: {
    familyId: string;
    userId: string;
  }): Promise<ContinuityOutcome> {
    return this.repos.transaction(async (tx) => {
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
          await tx.familyMembers.setRole(
            input.familyId,
            successor.membership.userId,
            'CHEF',
          );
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
      return this.finalizeDeparture(tx, input.familyId, input.userId, assessment);
    });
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
