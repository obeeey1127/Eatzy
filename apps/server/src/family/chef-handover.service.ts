import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  ERROR_CODES,
  type AcceptHandoverResponse,
  type ChefHandoverListQuery,
  type ChefHandoverListResponse,
  type ChefHandoverRequest,
  type CreateChefHandoverRequest,
  type FamilyMember,
  type HandoverDirection,
  type HandoverStatus,
  type RejectHandoverRequest,
} from '@eatzy/shared';
import { AppException } from '../common/app-exception';
import { CLOCK, type Clock } from '../common/clock';
import {
  REPOSITORIES,
  type HandoverRecord,
  type MemberWithUser,
  type NewNotification,
  type NotificationRecord,
  type Repositories,
} from '../db/repositories/ports';
import { isUniqueViolationOf } from '../db/repositories/drizzle-repositories';
import { RealtimeService } from '../realtime/realtime.service';
import { PushDispatcherService } from '../realtime/push-dispatcher.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { RegionService } from '../common/region.service';

/** 交接申请默认有效期：24h（docs/05 决策 D-3）。 */
export const HANDOVER_TTL_MS = 24 * 60 * 60 * 1000;

const UNFINISHED_HINT =
  '家里还有没做完的订单，先完成或取消再交接';

/** 事务内信号：申请已过期，需回滚后在事务外写入 EXPIRED。 */
class HandoverExpiredError extends Error {
  constructor(
    readonly requestId: string,
    readonly actorId: string,
  ) {
    super('handover expired');
    this.name = 'HandoverExpiredError';
  }
}

/**
 * 厨师交接服务（F9-F13）。
 *
 * 核心不变式：
 * 1. 单厨师：`demoteChef` 必须先于 `promoteToChef`（部分唯一索引不可延迟）；
 * 2. 原子：accept 在一个事务内完成「降级 + 升级 + 关闭申请」；
 * 3. 权限先于存在性：非接收人用一个不存在的 id 也必须拿到 `E2009`；
 * 4. 事件在事务提交之后发出，绝不在事务内 emit。
 */
@Injectable()
export class ChefHandoverService {
  constructor(
    @Inject(REPOSITORIES) private readonly repos: Repositories,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly realtime: RealtimeService,
    private readonly push: PushDispatcherService,
    /** v2.0 可选站内通知（§7.2 CHEF_HANDOVER_CHANGED）。 */
    @Optional() private readonly notifications?: NotificationsService,
    /** v2.3 可选地区服务：交接成功后重算全家庭 away_since。 */
    @Optional() private readonly regions?: RegionService,
  ) {}

  // ============ F9 列表 ============
  async list(
    familyId: string,
    query: ChefHandoverListQuery,
  ): Promise<ChefHandoverListResponse> {
    const now = this.clock.now();
    await this.repos.chefHandovers.expireStalePending(familyId, now);

    const pending = await this.repos.chefHandovers.findPending(familyId);
    const rows = await this.repos.chefHandovers.list(familyId, {
      ...(query.status !== undefined ? { status: query.status } : {}),
      limit: query.limit,
    });

    const names = await this.buildNameMap(familyId);
    const pendingId = pending?.id ?? null;
    const history = rows
      .filter((row) => row.id !== pendingId)
      .map((row) => this.toDto(row, names));

    return {
      pending: pending ? this.toDto(pending, names) : null,
      history,
    };
  }

  // ============ F10 发起交接 ============
  async create(input: {
    familyId: string;
    actorId: string;
    body: CreateChefHandoverRequest;
  }): Promise<ChefHandoverRequest> {
    const { familyId, actorId, body } = input;
    const now = this.clock.now();

    // ② 不能和自己交接
    if (actorId === body.targetUserId) {
      throw new AppException(ERROR_CODES.FAMILY_HANDOVER_SELF);
    }

    const actor = await this.repos.familyMembers.findMembership(
      familyId,
      actorId,
    );
    const target = await this.repos.familyMembers.findMembership(
      familyId,
      body.targetUserId,
    );

    // ③ 查无此人 → 交接失效（E2014）
    if (!actor || !target) {
      throw new AppException(ERROR_CODES.FAMILY_HANDOVER_TARGET_UNAVAILABLE);
    }

    // ④ 方向必须与双方当前角色匹配（E2009）
    const chefMembership =
      body.direction === 'CHEF_INVITE' ? actor : target;
    const dinerMembership =
      body.direction === 'CHEF_INVITE' ? target : actor;
    if (chefMembership.role !== 'CHEF' || dinerMembership.role !== 'DINER') {
      throw new AppException(ERROR_CODES.FAMILY_HANDOVER_NOT_ALLOWED);
    }

    // ⑤ 双方都必须是本家庭活跃成员（E2014）
    if (actor.status !== 'active' || target.status !== 'active') {
      throw new AppException(ERROR_CODES.FAMILY_HANDOVER_TARGET_UNAVAILABLE);
    }

    // ⑥ 有未完结订单时禁止发起（D-2，E2010）
    const blocking = await this.repos.mealOrders.countUnfinished(familyId);
    if (blocking > 0) {
      throw new AppException(
        ERROR_CODES.FAMILY_HANDOVER_BLOCKED_BY_ORDER,
        UNFINISHED_HINT,
        { blockingOrders: blocking },
      );
    }

    let created: HandoverRecord;
    let createNotices: NotificationRecord[] = [];
    try {
      // 惰性过期必须在事务外落库：否则后续抛错回滚会把 EXPIRED 状态一并撤销，
      // 僵尸 PENDING 继续占住 uq_handover_pending 槽位。
      await this.repos.chefHandovers.expireStalePending(familyId, now);
      created = await this.repos.transaction(async (tx) => {
        const existing = await tx.chefHandovers.findPending(familyId);
        if (existing) {
          throw new AppException(ERROR_CODES.FAMILY_HANDOVER_PENDING);
        }
        const rec = await tx.chefHandovers.create({
          familyId,
          initiatorId: actorId,
          targetId: body.targetUserId,
          direction: body.direction,
          message: body.message ?? null,
          expiresAt: new Date(now.getTime() + HANDOVER_TTL_MS),
        });
        createNotices = await this.recordHandoverNotices(tx, {
          familyId,
          request: rec,
          status: 'PENDING',
          actorId,
        });
        return rec;
      });
    } catch (err) {
      // 并发双发起：uq_handover_pending 兜底
      if (isUniqueViolationOf(err, 'uq_handover_pending')) {
        throw new AppException(ERROR_CODES.FAMILY_HANDOVER_PENDING);
      }
      throw err;
    }

    await this.emitChanged(familyId, created, 'PENDING');
    await this.notifications?.broadcast(createNotices);
    return this.toDto(created, await this.buildNameMap(familyId));
  }

  // ============ F11 同意交接（接收人） ============
  async accept(input: {
    familyId: string;
    requestId: string;
    actorId: string;
  }): Promise<AcceptHandoverResponse> {
    const result = await this.runInHandoverTx(input.familyId, async (tx) => {
      // 1) 家庭级互斥锁
      const locked = await tx.families.lockForUpdate(input.familyId);
      if (!locked) throw new AppException(ERROR_CODES.FAMILY_NOT_MEMBER);

      // 2) 读申请并加行锁；查无此 id → E2008
      const req = await tx.chefHandovers.findByIdForUpdate(
        input.familyId,
        input.requestId,
      );
      if (!req) throw new AppException(ERROR_CODES.FAMILY_HANDOVER_NOT_FOUND);

      // 3) 权限先于状态（防枚举 hid）
      if (req.targetId !== input.actorId) {
        throw new AppException(ERROR_CODES.FAMILY_HANDOVER_NOT_ALLOWED);
      }

      // 4) 必须是 PENDING 且未过期
      if (req.status !== 'PENDING') {
        throw new AppException(ERROR_CODES.FAMILY_HANDOVER_NOT_FOUND);
      }
      if (req.expiresAt.getTime() <= this.clock.now().getTime()) {
        throw new HandoverExpiredError(req.id, input.actorId);
      }

      // 5) 双方仍是活跃成员
      const [initiator, target] = await Promise.all([
        tx.familyMembers.findMembership(input.familyId, req.initiatorId),
        tx.familyMembers.findMembership(input.familyId, req.targetId),
      ]);
      if (
        !initiator ||
        initiator.status !== 'active' ||
        !target ||
        target.status !== 'active'
      ) {
        throw new AppException(
          ERROR_CODES.FAMILY_HANDOVER_TARGET_UNAVAILABLE,
        );
      }

      // 6) 角色仍与方向匹配
      const oldChefId =
        req.direction === 'CHEF_INVITE' ? req.initiatorId : req.targetId;
      const newChefId =
        req.direction === 'CHEF_INVITE' ? req.targetId : req.initiatorId;
      const oldChef = await tx.familyMembers.findMembership(
        input.familyId,
        oldChefId,
      );
      const newChef = await tx.familyMembers.findMembership(
        input.familyId,
        newChefId,
      );
      if (oldChef?.role !== 'CHEF' || newChef?.role !== 'DINER') {
        throw new AppException(ERROR_CODES.FAMILY_CHEF_STATE_CONFLICT);
      }

      // 7) 锁内复查未完结订单
      const blocking = await tx.mealOrders.countUnfinished(input.familyId);
      if (blocking > 0) {
        throw new AppException(
          ERROR_CODES.FAMILY_HANDOVER_BLOCKED_BY_ORDER,
          UNFINISHED_HINT,
          { blockingOrders: blocking },
        );
      }

      // 8) 顺序铁律：先降级，再升级
      const demoted = await tx.familyMembers.demoteChef(
        input.familyId,
        oldChefId,
      );
      if (!demoted) {
        throw new AppException(ERROR_CODES.FAMILY_CHEF_STATE_CONFLICT);
      }
      let promoted: boolean;
      try {
        promoted = await tx.familyMembers.promoteToChef(
          input.familyId,
          newChefId,
        );
      } catch (err) {
        // 纵深防御：若仍撞上 uq_family_single_chef（说明存在第二个活跃厨师），
        // 事务已中止，这里统一转成 E2011 而不是把 23505 泄漏成 500。
        if (isUniqueViolationOf(err, 'uq_family_single_chef')) {
          throw new AppException(ERROR_CODES.FAMILY_CHEF_STATE_CONFLICT);
        }
        throw err;
      }
      if (!promoted) {
        throw new AppException(ERROR_CODES.FAMILY_CHEF_STATE_CONFLICT);
      }

      // 9) CAS 关闭申请（双端同时同意只有一方成功）
      const closed = await tx.chefHandovers.transition(
        req.id,
        'PENDING',
        'ACCEPTED',
        input.actorId,
        this.clock.now(),
      );
      if (!closed) {
        throw new AppException(ERROR_CODES.FAMILY_CHEF_STATE_CONFLICT);
      }

      const family = await tx.families.findById(input.familyId);
      const ownerId = family?.createdBy ?? null;
      const members = await tx.familyMembers.listActive(input.familyId);
      const notices = await this.recordHandoverNotices(tx, {
        familyId: input.familyId,
        request: closed,
        status: 'ACCEPTED',
        actorId: input.actorId,
      });
      return {
        request: closed,
        members: members.map((m) => toMemberDto(m, ownerId)),
        currentChefUserId: newChefId,
        notices,
      };
    });

    // v2.3：切大厨后必须相对**新**大厨重算所有成员的连续异地区间，
    // 放在事务提交之后执行（重算本身可在失败时降级，不影响交接结果）。
    await this.regions?.syncFamilyAwaySince(input.familyId);

    // ⚠️ 事务提交后才广播
    await this.emitChanged(
      input.familyId,
      result.request,
      'ACCEPTED',
      result.currentChefUserId,
    );
    await this.notifications?.broadcast(result.notices);
    const { notices: _notices, ...accepted } = result;
    void _notices;
    return {
      ...accepted,
      request: this.toDto(result.request, await this.buildNameMap(input.familyId)),
    };
  }

  // ============ F12 拒绝交接（接收人） ============
  async reject(input: {
    familyId: string;
    requestId: string;
    actorId: string;
    body: RejectHandoverRequest;
  }): Promise<ChefHandoverRequest> {
    const { closed, notices } = await this.closePending(input, 'REJECTED', 'target');
    void input.body;
    await this.emitChanged(input.familyId, closed, 'REJECTED');
    await this.notifications?.broadcast(notices);
    return this.toDto(closed, await this.buildNameMap(input.familyId));
  }

  // ============ F13 撤回交接（发起人） ============
  async cancel(input: {
    familyId: string;
    requestId: string;
    actorId: string;
  }): Promise<ChefHandoverRequest> {
    const { closed, notices } = await this.closePending(input, 'CANCELLED', 'initiator');
    await this.emitChanged(input.familyId, closed, 'CANCELLED');
    await this.notifications?.broadcast(notices);
    return this.toDto(closed, await this.buildNameMap(input.familyId));
  }

  /** reject / cancel 共用的「权限 → 状态 → CAS」骨架。 */
  private async closePending(
    input: { familyId: string; requestId: string; actorId: string },
    to: Extract<HandoverStatus, 'REJECTED' | 'CANCELLED'>,
    requiredParty: 'target' | 'initiator',
  ): Promise<{ closed: HandoverRecord; notices: NotificationRecord[] }> {
    return this.runInHandoverTx(input.familyId, async (tx) => {
      const locked = await tx.families.lockForUpdate(input.familyId);
      if (!locked) throw new AppException(ERROR_CODES.FAMILY_NOT_MEMBER);

      const req = await tx.chefHandovers.findByIdForUpdate(
        input.familyId,
        input.requestId,
      );
      if (!req) throw new AppException(ERROR_CODES.FAMILY_HANDOVER_NOT_FOUND);

      const allowedId =
        requiredParty === 'target' ? req.targetId : req.initiatorId;
      if (allowedId !== input.actorId) {
        throw new AppException(ERROR_CODES.FAMILY_HANDOVER_NOT_ALLOWED);
      }

      if (req.status !== 'PENDING') {
        throw new AppException(ERROR_CODES.FAMILY_HANDOVER_NOT_FOUND);
      }
      if (req.expiresAt.getTime() <= this.clock.now().getTime()) {
        throw new HandoverExpiredError(req.id, input.actorId);
      }

      const closed = await tx.chefHandovers.transition(
        req.id,
        'PENDING',
        to,
        input.actorId,
        this.clock.now(),
      );
      if (!closed) {
        throw new AppException(ERROR_CODES.FAMILY_CHEF_STATE_CONFLICT);
      }
      const notices = await this.recordHandoverNotices(tx, {
        familyId: input.familyId,
        request: closed,
        status: to,
        actorId: input.actorId,
      });
      return { closed, notices };
    });
  }

  /**
   * v2.0 §7.2：交接状态变化 → 发起人与接收人（排除操作者）的站内通知。
   * 必须在业务事务内调用（与交接状态同生共死）。
   */
  private async recordHandoverNotices(
    tx: Repositories,
    input: {
      familyId: string;
      request: HandoverRecord;
      status: HandoverStatus;
      actorId: string;
    },
  ): Promise<NotificationRecord[]> {
    if (!this.notifications) return [];
    const members = await tx.familyMembers.listActive(input.familyId);
    const nameById = new Map(
      members.map((m) => [m.membership.userId, m.user.nickname] as const),
    );
    const recipients = [input.request.initiatorId, input.request.targetId].filter(
      (id) => id !== input.actorId && nameById.has(id),
    );
    if (recipients.length === 0) return [];
    const initiatorName = nameById.get(input.request.initiatorId) ?? '家人';
    const targetName = nameById.get(input.request.targetId) ?? '家人';
    const rows: NewNotification[] = recipients.map((recipientUserId) => ({
      familyId: input.familyId,
      recipientUserId,
      type: 'CHEF_HANDOVER_CHANGED',
      title: '厨师交接有更新',
      body: handoverNoticeBody(input.status, initiatorName, targetName),
      payload: {
        requestId: input.request.id,
        status: input.status,
        direction: input.request.direction,
      },
    }));
    return this.notifications.record(tx, rows);
  }

  // ============ 内部 ============
  /**
   * 交接写事务的统一入口。
   *
   * 惰性过期必须在事务**外**落库：事务内「先写 EXPIRED 再抛错」在真实 PG 中
   * 会随回滚一起撤销，僵尸 PENDING 继续占住 `uq_handover_pending` 槽位。
   * 因此这里捕获 `HandoverExpiredError`，回滚后再用独立语句写入 EXPIRED，
   * 最后抛出对外的 E2008。
   */
  private async runInHandoverTx<T>(
    familyId: string,
    fn: (tx: Repositories) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.repos.transaction(fn);
    } catch (err) {
      if (err instanceof HandoverExpiredError) {
        await this.repos.chefHandovers.transition(
          err.requestId,
          'PENDING',
          'EXPIRED',
          err.actorId,
          this.clock.now(),
        );
        throw new AppException(
          ERROR_CODES.FAMILY_HANDOVER_NOT_FOUND,
          '这条交接已经过期了',
        );
      }
      throw err;
    }
  }

  private async buildNameMap(familyId: string): Promise<Map<string, string>> {
    const members = await this.repos.familyMembers.listActive(familyId);
    const map = new Map<string, string>();
    for (const m of members) {
      map.set(m.membership.userId, m.user.nickname);
    }
    return map;
  }

  private async currentChefUserId(familyId: string): Promise<string | null> {
    const chef = await this.repos.familyMembers.findActiveChef(familyId);
    return chef?.membership.userId ?? null;
  }

  private async emitChanged(
    familyId: string,
    req: HandoverRecord,
    status: HandoverStatus,
    chefUserId?: string,
  ): Promise<void> {
    const names = await this.buildNameMap(familyId);
    const currentChef =
      chefUserId !== undefined
        ? chefUserId
        : await this.currentChefUserId(familyId);
    const payload = {
      familyId,
      requestId: req.id,
      direction: req.direction,
      status,
      initiatorId: req.initiatorId,
      initiatorName: names.get(req.initiatorId) ?? '已注销用户',
      targetId: req.targetId,
      targetName: names.get(req.targetId) ?? '已注销用户',
      currentChefUserId: currentChef,
    };
    const newChefName =
      req.direction === 'CHEF_INVITE' ? payload.targetName : payload.initiatorName;
    this.realtime.chefHandoverChanged(familyId, payload);
    this.push.fire({
      event: 'chef.handover.changed',
      familyId,
      title: handoverPushTitle(status),
      body: handoverPushBody(status, {
        initiatorName: payload.initiatorName,
        targetName: payload.targetName,
        newChefName,
        direction: req.direction,
      }),
      data: { requestId: req.id, status },
    });
  }

  private toDto(
    row: HandoverRecord,
    names: Map<string, string>,
  ): ChefHandoverRequest {
    return {
      id: row.id,
      familyId: row.familyId,
      direction: row.direction,
      status: row.status,
      initiatorId: row.initiatorId,
      initiatorNickname: names.get(row.initiatorId) ?? '已注销用户',
      targetId: row.targetId,
      targetNickname: names.get(row.targetId) ?? '已注销用户',
      message: row.message,
      respondedBy: row.respondedBy,
      respondedAt: row.respondedAt?.toISOString() ?? null,
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
    };
  }
}

function handoverPushTitle(status: HandoverStatus): string {
  switch (status) {
    case 'PENDING':
      return '有新的厨师交接';
    case 'ACCEPTED':
      return '厨师交接完成';
    case 'REJECTED':
      return '厨师交接被拒绝';
    case 'CANCELLED':
      return '厨师交接已撤回';
    case 'EXPIRED':
      return '厨师交接已过期';
  }
}

function handoverPushBody(
  status: HandoverStatus,
  ctx: {
    initiatorName: string;
    targetName: string;
    newChefName: string;
    direction: HandoverDirection;
  },
): string {
  switch (status) {
    case 'PENDING':
      return ctx.direction === 'CHEF_INVITE'
        ? `${ctx.initiatorName} 请 ${ctx.targetName} 接班当大厨`
        : `${ctx.initiatorName} 申请接班当大厨`;
    case 'ACCEPTED':
      return `${ctx.newChefName} 现在是本家大厨`;
    case 'REJECTED':
      return `${ctx.targetName} 暂不更换当前大厨`;
    case 'CANCELLED':
      return `${ctx.initiatorName} 撤回了厨师交接申请`;
    case 'EXPIRED':
      return '厨师交接申请已超时失效';
  }
}

function handoverNoticeBody(
  status: HandoverStatus,
  initiatorName: string,
  targetName: string,
): string {
  switch (status) {
    case 'PENDING':
      return `${initiatorName} 发起了厨师交接，请到家人页处理`;
    case 'ACCEPTED':
      return `${targetName} 已接手大厨，交接完成`;
    case 'REJECTED':
      return '这次厨师交接已被拒绝';
    case 'CANCELLED':
      return `${initiatorName} 撤回了厨师交接`;
    case 'EXPIRED':
      return '厨师交接申请已超时失效';
    default:
      return '厨师交接状态有更新';
  }
}

function toMemberDto(
  member: MemberWithUser,
  ownerId: string | null,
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
  };
}

export type { HandoverDirection };
