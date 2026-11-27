import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../common/config/app-config';
import { CLOCK, type Clock } from '../common/clock';
import {
  REPOSITORIES,
  type Repositories,
} from '../db/repositories/ports';
import { ChefContinuityService } from '../family/chef-continuity.service';
import { RealtimeService } from '../realtime/realtime.service';
import {
  STORAGE_SERVICE,
  type StorageService,
} from '../uploads/storage.service';
import {
  deleteMealPhotoFiles,
  mealPhotoUrls,
} from '../meal-photos/meal-photo-storage';
import type { MealPhotoRecord } from '../db/repositories/ports';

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
const DEFAULT_PURGE_INTERVAL_MS = 6 * 60 * 60 * 1000;

/**
 * 30 天冷静期到期后的账号匿名化批处理（docs/03 §7.1）。
 *
 * - 生产进程内通过 OnModuleInit/OnModuleDestroy 每 6 小时自动调度一次（unref 防阻塞退出），
 *   同时提供独立脚本 `src/scripts/purge-accounts.ts` 供系统级 cron 兜底；
 * - 幂等：对同一用户重复执行不会产生副作用；
 * - 顺序：逐家庭强制退出 + 广播成员离开 → 清理头像文件 → 清凭证/绑定/会话/推送 → 匿名化 users → 写审计。
 */
@Injectable()
export class AccountPurgeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AccountPurgeService.name);
  private schedulerTimer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(REPOSITORIES) private readonly repos: Repositories,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly continuity: ChefContinuityService,
    @Optional() private readonly realtime?: RealtimeService,
    @Optional() @Inject(STORAGE_SERVICE) private readonly storage?: StorageService,
  ) {}

  onModuleInit(): void {
    const enabled =
      process.env.PURGE_SCHEDULER_ENABLED !== 'false' &&
      process.env.NODE_ENV !== 'test' &&
      !process.env.VITEST;
    if (!enabled) return;

    const intervalMs = Number(
      process.env.PURGE_INTERVAL_MS ?? DEFAULT_PURGE_INTERVAL_MS,
    );
    const safeInterval =
      Number.isFinite(intervalMs) && intervalMs >= 60_000
        ? intervalMs
        : DEFAULT_PURGE_INTERVAL_MS;

    this.schedulerTimer = setInterval(() => {
      void this.runScheduledPurge();
    }, safeInterval);
    if (typeof this.schedulerTimer.unref === 'function') {
      this.schedulerTimer.unref();
    }
    this.logger.log(
      `账号注销冷静期定时批处理已注册（间隔 ${Math.round(safeInterval / 60_000)} 分钟）`,
    );
  }

  onModuleDestroy(): void {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  isSchedulerActive(): boolean {
    return this.schedulerTimer !== null;
  }

  private async runScheduledPurge(): Promise<void> {
    try {
      const results = await this.purgeDueAccounts();
      if (results.length > 0) {
        this.logger.log(`定时清理完成：共处理 ${results.length} 个冷静期届满账号`);
      }
    } catch (err) {
      this.logger.error(
        `定时清理冷静期账号失败: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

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

    // 1) 逐家庭强制退出（不阻塞注销），并通知剩余成员
    const memberships = await this.repos.families.listActiveForUser(userId);
    for (const membership of memberships) {
      try {
        const outcome = await this.continuity.forceLeave({
          familyId: membership.family.id,
          userId,
        });
        result.familiesLeft += 1;
        if (outcome.familyDormant) {
          result.familiesDormant += 1;
        } else {
          this.realtime?.familyMemberChanged(membership.family.id, {
            type: 'leave',
            userName: ANONYMIZED_NICKNAME,
          });
        }
      } catch (err) {
        this.logger.error(
          `注销时退出家庭 ${membership.family.id} 失败: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }

    // 2) 清理个人头像文件（容错，不阻断注销）
    if (user.avatarUrl && this.storage?.delete && this.storage?.extractRelativePath) {
      const rel = this.storage.extractRelativePath(user.avatarUrl);
      if (rel) {
        const variants = [
          rel,
          rel.replace(/_(thumb|cover|original)\.webp$/, '_thumb.webp'),
          rel.replace(/_(thumb|cover|original)\.webp$/, '_cover.webp'),
          rel.replace(/_(thumb|cover|original)\.webp$/, '_original.webp'),
        ];
        for (const p of new Set(variants)) {
          try {
            await this.storage.delete(p);
          } catch (err) {
            this.logger.warn(
              `清理注销用户头像文件失败 (${p}): ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
      }
    }

    // 3) v2.4 Wave B：删除该用户上传的餐桌照片；清空其照片作为封面的菜品封面；
    //    仅在 `storage_key` 已无其他照片行引用时才删三档物理文件（内容寻址共享）。
    let deletedPhotos: MealPhotoRecord[] = [];
    try {
      deletedPhotos = await this.repos.transaction(async (tx) => {
        const rows = await tx.mealPhotos.deleteAllByUploader(userId);
        if (this.storage) {
          for (const row of rows) {
            const { coverUrl } = mealPhotoUrls(this.storage, row.storageKey);
            await tx.dishes.clearCoverByUrl(row.familyId, coverUrl);
          }
        }
        return rows;
      });
    } catch (err) {
      this.logger.warn(
        `注销时清理餐桌照片失败（不影响匿名化）: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    if (this.storage) {
      for (const storageKey of new Set(
        deletedPhotos.map((photo) => photo.storageKey),
      )) {
        try {
          const refs = await this.repos.mealPhotos.countByStorageKey(
            storageKey,
          );
          if (refs === 0) {
            await deleteMealPhotoFiles(this.storage, storageKey);
          }
        } catch (err) {
          this.logger.warn(
            `清理注销用户餐桌照片文件失败 (${storageKey}): ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }
      }
    }

    // 4) 清理凭证与关联记录
    await this.repos.credentials.deleteByUserId(userId);
    await this.repos.externalIdentities.deleteAllForUser(userId);
    await this.repos.refreshTokens.deleteAllForUser(userId);
    await this.repos.devicePushTokens.deleteAllForUser(userId);

    // 5) 匿名化 users 行
    await this.repos.users.anonymize(userId, {
      email: `deleted+${userId}@invalid`,
      nickname: ANONYMIZED_NICKNAME,
    });
    result.anonymized = true;

    // 6) 审计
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
