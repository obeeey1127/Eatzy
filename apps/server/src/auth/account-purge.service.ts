import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../common/config/app-config';
import { CLOCK, type Clock } from '../common/clock';
import {
  REPOSITORIES,
  type Repositories,
} from '../db/repositories/ports';
import { ChefContinuityService } from '../family/chef-continuity.service';

export interface PurgeCandidate {
  userId: string;
  deleteRequestedAt: Date;
}

export interface PurgeResult {
  userId: string;
  anonymized: boolean;
  familiesDormant: number;
  familiesLeft: number;
}

const ANONYMIZED_NICKNAME = '已注销用户';

/**
 * 30 天冷静期到期后的账号匿名化批处理（docs/03 §7.1）。
 *
 * 供定时任务与单测直接调用；幂等：对同一用户重复执行不会产生副作用
 * （已 deleted 且已匿名化的账号会被跳过）。
 *
 * 顺序很重要：
 * 1. 逐家庭执行强制退出（先提升继任大厨，家庭空了则休眠）；
 * 2. 清凭证/第三方绑定/会话/推送令牌；
 * 3. users 行匿名化（email → deleted+<uuid>@invalid，status='deleted'）；
 * 4. 写 delete_audit_logs（仅时间/原因码，无内容）。
 */
@Injectable()
export class AccountPurgeService {
  private readonly logger = new Logger(AccountPurgeService.name);

  constructor(
    @Inject(REPOSITORIES) private readonly repos: Repositories,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly continuity: ChefContinuityService,
  ) {}

  /** 冷静期到期（>= N 天）的候选账号。 */
  async findDueCandidates(): Promise<PurgeCandidate[]> {
    if (!this.repos.users.listDueForPurge) return [];
    const users = await this.repos.users.listDueForPurge(
      this.coolingOffCutoff(),
    );
    return users.map((u) => ({
      userId: u.id,
      deleteRequestedAt: u.deleteRequestedAt ?? this.clock.now(),
    }));
  }

  /** 批处理入口：返回每个账号的处理结果。 */
  async purgeDueAccounts(): Promise<PurgeResult[]> {
    const candidates = await this.findDueCandidates();
    const results: PurgeResult[] = [];
    for (const candidate of candidates) {
      results.push(await this.purgeAccount(candidate.userId));
    }
    return results;
  }

  /** 单账号匿名化。幂等。 */
  async purgeAccount(userId: string): Promise<PurgeResult> {
    const result: PurgeResult = {
      userId,
      anonymized: false,
      familiesDormant: 0,
      familiesLeft: 0,
    };

    const user = await this.repos.users.findById(userId);
    if (!user) return result;

    // 1) 逐家庭强制退出（不阻塞注销）
    const memberships = await this.repos.families.listActiveForUser(userId);
    for (const membership of memberships) {
      try {
        const outcome = await this.continuity.forceLeave({
          familyId: membership.family.id,
          userId,
        });
        result.familiesLeft += 1;
        if (outcome.familyDormant) result.familiesDormant += 1;
      } catch (err) {
        this.logger.error(
          `注销时退出家庭 ${membership.family.id} 失败: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }

    // 2) 清理凭证与关联记录
    await this.repos.credentials.deleteByUserId(userId);
    await this.repos.externalIdentities.deleteAllForUser(userId);
    await this.repos.refreshTokens.deleteAllForUser(userId);
    await this.repos.devicePushTokens.deleteAllForUser(userId);

    // 3) 匿名化 users 行
    await this.repos.users.anonymize(userId, {
      email: `deleted+${userId}@invalid`,
      nickname: ANONYMIZED_NICKNAME,
    });
    result.anonymized = true;

    // 4) 审计
    await this.repos.deleteAudit.append({
      userId,
      action: 'ACCOUNT_PURGED',
      reasonCode: 'COOLING_OFF_EXPIRED',
      metadata: {
        coolingOffDays: this.config.deletionCoolingOffDays,
        familiesLeft: result.familiesLeft,
        familiesDormant: result.familiesDormant,
      },
    });

    return result;
  }

  private coolingOffCutoff(): Date {
    return new Date(
      this.clock.now().getTime() -
        this.config.deletionCoolingOffDays * 24 * 60 * 60 * 1000,
    );
  }
}
