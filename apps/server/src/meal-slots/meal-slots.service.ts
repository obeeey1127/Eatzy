import { Inject, Injectable } from '@nestjs/common';
import {
  ERROR_CODES,
  MEAL_CUTOFF_TIMES,
  MEAL_TYPE_LABELS,
  MEAL_TYPES,
  type BulkDineOutRequest,
  type BulkDineOutResponse,
  type BulkDineOutResult,
  type MealSlotSetting,
  type MealSlotSettingsQuery,
  type MealSlotSettingsResponse,
  type MealType,
  type UpdateDineOutNoteRequest,
  type UpdateDineOutNoteResponse,
  type UpdateMealSlotSettingRequest,
  type UpdateMealSlotSettingResponse,
} from '@eatzy/shared';
import { AppException } from '../common/app-exception';
import { CLOCK, type Clock } from '../common/clock';
import { isMealSlotEnded } from '../common/shanghai-time';
import {
  REPOSITORIES,
  type MealOrderRecord,
  type MealSlotSettingRecord,
  type NewNotification,
  type NotificationRecord,
  type Repositories,
} from '../db/repositories/ports';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeService } from '../realtime/realtime.service';
import { OrdersService } from '../orders/orders.service';
import { countDiningMembers } from '../orders/meal-attendance.service';
import { computeDishCapForSlot } from '../orders/dish-cap';

interface SlotMetrics {
  diningCount: number;
  dishLimit: number;
}

/** O23 单餐次事务内结果（广播在提交后统一执行）。 */
interface SlotApplyResult {
  setting: MealSlotSettingRecord;
  cancelledOrderId: string | null;
  cancelledRecords: NotificationRecord[];
  transitioned: 'SET' | 'REVOKED' | null;
  metrics: SlotMetrics;
}

/** 把可空文本归一：trim 后空串 → null。 */
function normalizeText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * v2.4 餐次计划（O22–O25）：外出聚餐 + 今日有客。
 *
 * 单向依赖：本服务可注入 `OrdersService`（复用 `cancelWithinTx`）；
 * `OrdersService` 只通过 `tx.mealSlotSettings` 读设置，**绝不**反向注入本服务，
 * 因此模块依赖图无环。所有写操作均在 `slotLock` 事务内执行。
 */
@Injectable()
export class MealSlotsService {
  constructor(
    @Inject(REPOSITORIES) private readonly repos: Repositories,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly realtime: RealtimeService,
    private readonly notifications: NotificationsService,
    private readonly orders: OrdersService,
  ) {}

  // ============ O22 读取餐次计划 ============
  async list(input: {
    familyId: string;
    query: MealSlotSettingsQuery;
  }): Promise<MealSlotSettingsResponse> {
    const { familyId, query } = input;
    const rows =
      query.date !== undefined
        ? await this.repos.mealSlotSettings.listByDate(familyId, query.date)
        : await this.repos.mealSlotSettings.listByRange(
            familyId,
            query.fromDate as string,
            query.toDate as string,
          );
    return { settings: await this.toDtos(rows) };
  }

  // ============ O23 单餐次设置（外出 / 地点 / 备注 / 访客数） ============
  async setSlot(input: {
    familyId: string;
    userId: string;
    userName: string;
    body: UpdateMealSlotSettingRequest;
  }): Promise<UpdateMealSlotSettingResponse> {
    const { familyId, userId, userName, body } = input;
    const now = this.clock.now();

    const txResult = await this.repos.transaction(async (tx) => {
      await tx.mealOrders.slotLock(familyId, body.mealDate, body.mealType);
      await this.requireChef(tx, familyId, userId);

      if (isMealSlotEnded(body.mealDate, MEAL_CUTOFF_TIMES[body.mealType], now)) {
        throw new AppException(ERROR_CODES.MEAL_SLOT_SETTINGS_CLOSED, undefined, {
          mealDate: body.mealDate,
          mealType: body.mealType,
        });
      }

      const current = await tx.mealSlotSettings.findBySlot(
        familyId,
        body.mealDate,
        body.mealType,
      );

      // ① 开启外出
      if (body.dineOut === true) {
        const applied = await this.applyDineOutTrue(tx, {
          familyId,
          userId,
          userName,
          mealDate: body.mealDate,
          mealType: body.mealType,
          venueName: body.venueName,
          dineOutNote: body.dineOutNote,
          guestCount: body.guestCount,
          confirmCancelExisting: body.confirmCancelExisting ?? false,
          now,
        });
        return {
          setting: applied.setting,
          cancelledOrderId: applied.cancelledOrderId,
          cancelledRecords: applied.cancelledRecords,
          transitioned: applied.transitioned ? 'SET' : null,
          metrics: applied.metrics,
        } satisfies SlotApplyResult;
      }

      // ② 撤销外出（幂等）
      if (body.dineOut === false) {
        const order = await tx.mealOrders.findActiveBySlot(
          familyId,
          body.mealDate,
          body.mealType,
        );
        if (body.guestCount !== undefined && order?.status === 'COMPLETED') {
          throw new AppException(
            ERROR_CODES.MEAL_SLOT_SETTINGS_CLOSED,
            undefined,
            { mealDate: body.mealDate, mealType: body.mealType },
          );
        }
        const guestCount = body.guestCount ?? current?.guestCount ?? 0;
        const setting = await tx.mealSlotSettings.upsert({
          familyId,
          mealDate: body.mealDate,
          mealType: body.mealType,
          dineOut: false,
          venueName: null,
          dineOutNote: null,
          guestCount,
          dineOutSetBy: null,
          dineOutSetAt: null,
          now,
        });
        const revoked = current?.dineOut === true;
        if (body.guestCount !== undefined) {
          await this.syncActiveOrderDiners(
            tx,
            familyId,
            body.mealDate,
            body.mealType,
            guestCount,
          );
        }
        const metrics = await this.slotMetrics(
          tx,
          familyId,
          body.mealDate,
          body.mealType,
          guestCount,
        );
        return {
          setting,
          cancelledOrderId: null,
          cancelledRecords: [],
          transitioned: revoked ? 'REVOKED' : null,
          metrics,
        } satisfies SlotApplyResult;
      }

      // ③ 只改场地/备注/访客数
      const order = await tx.mealOrders.findActiveBySlot(
        familyId,
        body.mealDate,
        body.mealType,
      );

      if (!current?.dineOut) {
        // 未外出：只允许改访客数；带地点/备注 → E4026。
        if (body.venueName !== undefined || body.dineOutNote !== undefined) {
          throw new AppException(ERROR_CODES.MEAL_SLOT_NOT_DINE_OUT, undefined, {
            mealDate: body.mealDate,
            mealType: body.mealType,
          });
        }
        if (body.guestCount !== undefined && order?.status === 'COMPLETED') {
          throw new AppException(
            ERROR_CODES.MEAL_SLOT_SETTINGS_CLOSED,
            undefined,
            { mealDate: body.mealDate, mealType: body.mealType },
          );
        }
        const guestCount = body.guestCount ?? current?.guestCount ?? 0;
        const setting = await tx.mealSlotSettings.upsert({
          familyId,
          mealDate: body.mealDate,
          mealType: body.mealType,
          dineOut: false,
          venueName: null,
          dineOutNote: null,
          guestCount,
          dineOutSetBy: null,
          dineOutSetAt: null,
          now,
        });
        if (body.guestCount !== undefined) {
          await this.syncActiveOrderDiners(
            tx,
            familyId,
            body.mealDate,
            body.mealType,
            guestCount,
          );
        }
        const metrics = await this.slotMetrics(
          tx,
          familyId,
          body.mealDate,
          body.mealType,
          guestCount,
        );
        return {
          setting,
          cancelledOrderId: null,
          cancelledRecords: [],
          transitioned: null,
          metrics,
        } satisfies SlotApplyResult;
      }

      // 已外出：允许单独更新地点/备注；访客数不可改（E4019）。
      if (body.guestCount !== undefined) {
        throw new AppException(ERROR_CODES.MEAL_SLOT_SETTINGS_CLOSED, undefined, {
          mealDate: body.mealDate,
          mealType: body.mealType,
        });
      }
      const setting = await tx.mealSlotSettings.upsert({
        familyId,
        mealDate: body.mealDate,
        mealType: body.mealType,
        dineOut: true,
        venueName:
          body.venueName !== undefined
            ? normalizeText(body.venueName)
            : current.venueName,
        dineOutNote:
          body.dineOutNote !== undefined
            ? normalizeText(body.dineOutNote)
            : current.dineOutNote,
        guestCount: current.guestCount,
        dineOutSetBy: current.dineOutSetBy,
        dineOutSetAt: current.dineOutSetAt,
        now,
      });
      const metrics = await this.slotMetrics(
        tx,
        familyId,
        body.mealDate,
        body.mealType,
        current.guestCount,
      );
      return {
        setting,
        cancelledOrderId: null,
        cancelledRecords: [],
        transitioned: null,
        metrics,
      } satisfies SlotApplyResult;
    });

    await this.broadcastSlotResult({
      familyId,
      actorId: userId,
      userName,
      result: txResult,
    });

    return {
      setting: await this.toDto(txResult.setting),
      cancelledOrderId: txResult.cancelledOrderId,
    };
  }

  // ============ O24 今日全天/选定餐次批量外出（部分成功） ============
  async bulkDineOut(input: {
    familyId: string;
    userId: string;
    userName: string;
    body: BulkDineOutRequest;
  }): Promise<BulkDineOutResponse> {
    const { familyId, userId, userName, body } = input;
    const now = this.clock.now();
    // 权限是「整体」条件：非大厨直接整体失败，不伪装成部分成功。
    const membership = await this.repos.familyMembers.findMembership(
      familyId,
      userId,
    );
    if (!membership || membership.status !== 'active') {
      throw new AppException(ERROR_CODES.FAMILY_NOT_MEMBER);
    }
    if (membership.role !== 'CHEF') {
      throw new AppException(ERROR_CODES.FAMILY_CHEF_REQUIRED);
    }
    const targets =
      body.mealTypes ??
      MEAL_TYPES.filter(
        (mealType) =>
          !isMealSlotEnded(
            body.mealDate,
            MEAL_CUTOFF_TIMES[mealType],
            now,
          ),
      );

    const results: BulkDineOutResult[] = [];
    const successTypes: MealType[] = [];
    let anyTransitioned = false;

    // 逐餐次独立事务 + 独立 slotLock：早餐已开火不应阻止午/晚餐标记外出。
    for (const mealType of targets) {
      try {
        const applied = await this.repos.transaction(async (tx) => {
          await tx.mealOrders.slotLock(familyId, body.mealDate, mealType);
          // 并发撤权兜底：权限若在预检后变化，该餐次不得写入。
          await this.requireChef(tx, familyId, userId);
          return this.applyDineOutTrue(tx, {
            familyId,
            userId,
            userName,
            mealDate: body.mealDate,
            mealType,
            venueName: body.venueName,
            dineOutNote: body.dineOutNote,
            guestCount: undefined,
            confirmCancelExisting: body.confirmCancelExisting ?? false,
            now,
          });
        });
        successTypes.push(mealType);
        if (applied.transitioned) anyTransitioned = true;
        results.push({
          ok: true,
          mealType,
          setting: await this.toDto(applied.setting),
          cancelledOrderId: applied.cancelledOrderId,
        });
        // 逐餐次广播（ORDER_CANCELLED 先于设置更新）。
        if (applied.cancelledOrderId) {
          this.realtime.orderCancelled(familyId, {
            orderId: applied.cancelledOrderId,
            byName: userName,
            reason: this.cancelReasonForDineOut(),
          });
        }
        await this.notifications.broadcast(applied.cancelledRecords);
        this.realtime.mealSlotSettingsUpdated(familyId, {
          mealDate: body.mealDate,
          mealType,
          dineOut: applied.setting.dineOut,
          venueName: applied.setting.venueName,
          dineOutNote: applied.setting.dineOutNote,
          guestCount: applied.setting.guestCount,
          diningCount: applied.metrics.diningCount,
          dishLimit: applied.metrics.dishLimit,
          byName: userName,
          cancelledOrderId: applied.cancelledOrderId,
        });
      } catch (err) {
        if (!(err instanceof AppException)) throw err;
        results.push({
          ok: false,
          mealType,
          code: err.code,
          message: err.message,
        });
      }
    }

    // 批量降噪：仅当确有「非外出 → 外出」的餐次时发一条合并通知。
    if (anyTransitioned && successTypes.length > 0) {
      const sortedTypes = [...successTypes].sort();
      const rows = await this.buildDineOutNotificationRows({
        familyId,
        actorId: userId,
        userName,
        mealDate: body.mealDate,
        mealTypes: sortedTypes,
        kind: 'SET',
        venueName: normalizeText(body.venueName),
      });
      await this.recordAndBroadcastOutsideTx(rows);
    }

    return { mealDate: body.mealDate, results };
  }

  // ============ O25 补记外出备注（任意活跃成员，允许餐后补记） ============
  async updateDineOutNote(input: {
    familyId: string;
    userId: string;
    userName: string;
    body: UpdateDineOutNoteRequest;
  }): Promise<UpdateDineOutNoteResponse> {
    const { familyId, userId, userName, body } = input;
    const now = this.clock.now();
    const note = normalizeText(body.dineOutNote);

    const setting = await this.repos.transaction(async (tx) => {
      await tx.mealOrders.slotLock(familyId, body.mealDate, body.mealType);
      const membership = await tx.familyMembers.findMembership(familyId, userId);
      if (!membership || membership.status !== 'active') {
        throw new AppException(ERROR_CODES.FAMILY_NOT_MEMBER);
      }
      const current = await tx.mealSlotSettings.findBySlot(
        familyId,
        body.mealDate,
        body.mealType,
      );
      if (!current?.dineOut) {
        throw new AppException(ERROR_CODES.MEAL_SLOT_NOT_DINE_OUT, undefined, {
          mealDate: body.mealDate,
          mealType: body.mealType,
        });
      }
      return tx.mealSlotSettings.upsert({
        familyId,
        mealDate: body.mealDate,
        mealType: body.mealType,
        dineOut: true,
        venueName: current.venueName,
        dineOutNote: note,
        guestCount: current.guestCount,
        dineOutSetBy: current.dineOutSetBy,
        dineOutSetAt: current.dineOutSetAt,
        now,
      });
    });

    // 补记只广播设置更新，不发站内通知（避免「补个备注」打扰全家）。
    this.realtime.mealSlotSettingsUpdated(familyId, {
      mealDate: body.mealDate,
      mealType: body.mealType,
      dineOut: setting.dineOut,
      venueName: setting.venueName,
      dineOutNote: setting.dineOutNote,
      guestCount: setting.guestCount,
      byName: userName,
    });

    return { setting: await this.toDto(setting) };
  }

  // ============ 内部：事务内开启外出 ============
  private async applyDineOutTrue(
    tx: Repositories,
    input: {
      familyId: string;
      userId: string;
      userName: string;
      mealDate: string;
      mealType: MealType;
      venueName?: string | null;
      dineOutNote?: string | null;
      guestCount?: number;
      confirmCancelExisting: boolean;
      now: Date;
    },
  ): Promise<{
    setting: MealSlotSettingRecord;
    cancelledOrderId: string | null;
    cancelledRecords: NotificationRecord[];
    transitioned: boolean;
    metrics: SlotMetrics;
  }> {
    const { familyId, mealDate, mealType, now } = input;
    if (isMealSlotEnded(mealDate, MEAL_CUTOFF_TIMES[mealType], now)) {
      throw new AppException(ERROR_CODES.MEAL_SLOT_SETTINGS_CLOSED, undefined, {
        mealDate,
        mealType,
      });
    }

    const [current, order] = await Promise.all([
      tx.mealSlotSettings.findBySlot(familyId, mealDate, mealType),
      tx.mealOrders.findActiveBySlot(familyId, mealDate, mealType),
    ]);

    // 已开火 / 已完成严禁切换为外出。
    if (order && (order.status === 'APPROVED' || order.status === 'COMPLETED')) {
      throw new AppException(ERROR_CODES.MEAL_SLOT_DINE_OUT_BLOCKED, undefined, {
        mealDate,
        mealType,
        orderStatus: order.status,
      });
    }

    const alreadyDineOut = current?.dineOut ?? false;
    if (alreadyDineOut && input.guestCount !== undefined) {
      // 已外出的餐次不可再改访客数（E4019）。
      throw new AppException(ERROR_CODES.MEAL_SLOT_SETTINGS_CLOSED, undefined, {
        mealDate,
        mealType,
      });
    }

    let cancelledOrderId: string | null = null;
    let cancelledRecords: NotificationRecord[] = [];

    if (!alreadyDineOut && order && (order.status === 'OPEN' || order.status === 'LOCKED')) {
      if (!input.confirmCancelExisting) {
        throw new AppException(
          ERROR_CODES.MEAL_SLOT_DINE_OUT_CONFIRM_REQUIRED,
          undefined,
          { mealDate, mealType, orderId: order.id },
        );
      }
      const cancelled = await this.orders.cancelWithinTx(tx, {
        familyId,
        order,
        chefId: input.userId,
        chefName: input.userName,
        reason: this.cancelReasonForDineOut(),
      });
      cancelledOrderId = cancelled.order.id;
      cancelledRecords = cancelled.records;
    }

    const setting = await tx.mealSlotSettings.upsert({
      familyId,
      mealDate,
      mealType,
      dineOut: true,
      venueName:
        input.venueName !== undefined
          ? normalizeText(input.venueName)
          : (current?.venueName ?? null),
      dineOutNote:
        input.dineOutNote !== undefined
          ? normalizeText(input.dineOutNote)
          : (current?.dineOutNote ?? null),
      guestCount: input.guestCount ?? current?.guestCount ?? 0,
      dineOutSetBy: alreadyDineOut ? (current?.dineOutSetBy ?? input.userId) : input.userId,
      dineOutSetAt: alreadyDineOut ? (current?.dineOutSetAt ?? now) : now,
      now,
    });

    const metrics = await this.slotMetrics(
      tx,
      familyId,
      mealDate,
      mealType,
      setting.guestCount,
    );
    return {
      setting,
      cancelledOrderId,
      cancelledRecords,
      transitioned: !alreadyDineOut,
      metrics,
    };
  }

  private cancelReasonForDineOut(): string {
    return '本餐改为外出聚餐';
  }

  private async requireChef(
    tx: Repositories,
    familyId: string,
    userId: string,
  ): Promise<void> {
    const membership = await tx.familyMembers.findMembership(familyId, userId);
    if (!membership || membership.status !== 'active') {
      throw new AppException(ERROR_CODES.FAMILY_NOT_MEMBER);
    }
    if (membership.role !== 'CHEF') {
      throw new AppException(ERROR_CODES.FAMILY_CHEF_REQUIRED);
    }
  }

  /** 事务内计算 diningCount / dishLimit（含访客数），供 WS 与响应复用。 */
  private async slotMetrics(
    tx: Repositories,
    familyId: string,
    mealDate: string,
    mealType: MealType,
    guestCount: number,
  ): Promise<SlotMetrics> {
    const [members, records] = await Promise.all([
      tx.familyMembers.listActive(familyId),
      tx.mealAttendances.listBySlot(familyId, mealDate, mealType),
    ]);
    const { cap } = computeDishCapForSlot({
      members,
      records,
      nowMs: this.clock.now().getTime(),
      guestCount,
    });
    return {
      diningCount: countDiningMembers(members, records, guestCount),
      dishLimit: cap.dishLimit,
    };
  }

  /** 访客数变化时同步活跃订单人数（COMPLETED / CANCELLED 保留历史快照）。 */
  private async syncActiveOrderDiners(
    tx: Repositories,
    familyId: string,
    mealDate: string,
    mealType: MealType,
    guestCount: number,
  ): Promise<void> {
    const order = await tx.mealOrders.findActiveBySlot(
      familyId,
      mealDate,
      mealType,
    );
    if (!order) return;
    if (
      order.status !== 'OPEN' &&
      order.status !== 'LOCKED' &&
      order.status !== 'APPROVED'
    ) {
      return;
    }
    const [members, records] = await Promise.all([
      tx.familyMembers.listActive(familyId),
      tx.mealAttendances.listBySlot(familyId, mealDate, mealType),
    ]);
    const dinersCount = countDiningMembers(members, records, guestCount);
    await tx.mealOrders.updateMetadataAndWishes(familyId, order.id, {
      dinersCount,
    });
  }

  private async buildDineOutNotificationRows(input: {
    familyId: string;
    actorId: string;
    userName: string;
    mealDate: string;
    mealTypes: MealType[];
    kind: 'SET' | 'REVOKED';
    venueName: string | null;
  }): Promise<NewNotification[]> {
    const members = await this.repos.familyMembers.listActive(input.familyId);
    const labels = input.mealTypes.map((t) => MEAL_TYPE_LABELS[t]).join('、');
    const type =
      input.kind === 'SET' ? 'ORDER_DINE_OUT_SET' : 'ORDER_DINE_OUT_REVOKED';
    const title = input.kind === 'SET' ? '本餐外出' : '外出已撤销';
    const body =
      input.kind === 'SET'
        ? `${input.userName} 把 ${input.mealDate} 的${labels}改为外出聚餐${
            input.venueName ? `：${input.venueName}` : ''
          }`
        : `${input.userName} 撤销了 ${input.mealDate} 的${labels}外出安排，本餐已恢复可点菜`;
    const typeKey = input.mealTypes.join(',');
    const dedupeKey =
      input.kind === 'SET'
        ? `dine_out_set:${input.familyId}:${input.mealDate}:${typeKey}`
        : `dine_out_revoked:${input.familyId}:${input.mealDate}:${typeKey}`;
    return members
      .filter((m) => m.membership.userId !== input.actorId)
      .map((m) => ({
        familyId: input.familyId,
        recipientUserId: m.membership.userId,
        type,
        title,
        body,
        mealDate: input.mealDate,
        // 多餐次合并通知不挂具体 mealType，避免误导。
        mealType: input.mealTypes.length === 1 ? input.mealTypes[0] : null,
        payload: { mealTypes: input.mealTypes },
        dedupeKey,
      }));
  }

  /** 事务外写通知并广播（批量合并通知用）；重复 dedupeKey 视为幂等成功。 */
  private async recordAndBroadcastOutsideTx(
    rows: NewNotification[],
  ): Promise<void> {
    if (rows.length === 0) return;
    try {
      const records = await this.repos.transaction((tx) =>
        tx.notifications.createMany(rows),
      );
      await this.notifications.broadcast(records);
    } catch {
      // 去重键命中（上一次调用已通知过）→ 静默幂等。
    }
  }

  private async broadcastSlotResult(input: {
    familyId: string;
    actorId: string;
    userName: string;
    result: SlotApplyResult;
  }): Promise<void> {
    const { familyId, actorId, userName, result } = input;
    if (result.cancelledOrderId) {
      this.realtime.orderCancelled(familyId, {
        orderId: result.cancelledOrderId,
        byName: userName,
        reason: this.cancelReasonForDineOut(),
      });
    }
    await this.notifications.broadcast(result.cancelledRecords);
    this.realtime.mealSlotSettingsUpdated(familyId, {
      mealDate: result.setting.mealDate,
      mealType: result.setting.mealType,
      dineOut: result.setting.dineOut,
      venueName: result.setting.venueName,
      dineOutNote: result.setting.dineOutNote,
      guestCount: result.setting.guestCount,
      diningCount: result.metrics.diningCount,
      dishLimit: result.metrics.dishLimit,
      byName: userName,
      cancelledOrderId: result.cancelledOrderId,
    });

    // 通知在事务提交后落库：重复的 dedupeKey（当天反复外出/撤销）不应
    // 回滚已生效的餐次设置，故这里吞掉唯一键冲突。
    if (result.transitioned !== null) {
      const rows = await this.buildDineOutNotificationRows({
        familyId,
        actorId,
        userName,
        mealDate: result.setting.mealDate,
        mealTypes: [result.setting.mealType],
        kind: result.transitioned,
        venueName: result.transitioned === 'SET' ? result.setting.venueName : null,
      });
      await this.recordAndBroadcastOutsideTx(rows);
    }
  }

  // ============ 内部：DTO 映射 ============
  private async toDtos(
    rows: MealSlotSettingRecord[],
  ): Promise<MealSlotSetting[]> {
    const setByIds = [
      ...new Set(
        rows
          .map((r) => r.dineOutSetBy)
          .filter((v): v is string => v !== null),
      ),
    ];
    const nameById = new Map<string, string>();
    await Promise.all(
      setByIds.map(async (id) => {
        const user = await this.repos.users.findById(id);
        if (user) {
          nameById.set(id, user.status === 'active' ? user.nickname : '已注销用户');
        }
      }),
    );
    return rows.map((row) => this.toDtoWithNames(row, nameById));
  }

  private async toDto(row: MealSlotSettingRecord): Promise<MealSlotSetting> {
    const nameById = new Map<string, string>();
    if (row.dineOutSetBy) {
      const user = await this.repos.users.findById(row.dineOutSetBy);
      if (user) {
        nameById.set(
          row.dineOutSetBy,
          user.status === 'active' ? user.nickname : '已注销用户',
        );
      }
    }
    return this.toDtoWithNames(row, nameById);
  }

  private toDtoWithNames(
    row: MealSlotSettingRecord,
    nameById: Map<string, string>,
  ): MealSlotSetting {
    return {
      familyId: row.familyId,
      mealDate: row.mealDate,
      mealType: row.mealType,
      dineOut: row.dineOut,
      venueName: row.venueName,
      dineOutNote: row.dineOutNote,
      guestCount: row.guestCount,
      dineOutSetBy: row.dineOutSetBy,
      dineOutSetByName: row.dineOutSetBy
        ? (nameById.get(row.dineOutSetBy) ?? null)
        : null,
      dineOutSetAt: row.dineOutSetAt?.toISOString() ?? null,
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
