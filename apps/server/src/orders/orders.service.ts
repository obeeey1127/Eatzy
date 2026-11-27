import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  AUTO_REVIEW_DAYS,
  ERROR_CODES,
  MEAL_CUTOFF_TIMES,
  MEAL_TYPE_LABELS,
  REVIEW_RATING_LABELS,
  isServeTimeWithinMealWindow,
  type AddManualShoppingItemRequest,
  type ApproveOrderResponse,
  type CreateCookingReviewRequest,
  type CreateOrAppendOrderRequest,
  type CreateOrAppendOrderResponse,
  type FastApproveOrderResponse,
  type MealOrder,
  type MealType,
  type OrderDishReview,
  type OrderItem,
  type OrderItemAdjustment,
  type OrderItemDecisionRequest,
  type OrderListResponse,
  type OrderQuery,
  type OrderWish,
  type OrderWishInput,
  type ReplyOrderWishRequest,
  type ReviewRating,
  type ServeTimePlan,
  type ShoppingListGroup,
  type ShoppingListItem,
  type ShoppingListResponse,
  type UpdateOrderItemRequest,
  type UpdateOrderNoteRequest,
} from '@eatzy/shared';
import { AppException } from '../common/app-exception';
import { CLOCK, type Clock } from '../common/clock';
import { parseHhMm, toShanghaiSnapshot } from '../common/shanghai-time';
import {
  REPOSITORIES,
  type CookingReviewRecord,
  type CookingReviewWithAuthor,
  type MealOrderDetail,
  type MealOrderListFilters,
  type MealOrderRecord,
  type MealSlotSettingRecord,
  type NewNotification,
  type NotificationRecord,
  type OrderItemRecord,
  type Repositories,
  type ShoppingListRecord,
} from '../db/repositories/ports';
import {
  isUniqueOrderDishConflict,
  isUniqueReviewRatingConflict,
  isUniqueSlotConflict,
} from '../db/repositories/drizzle-repositories';
import {
  IngredientMergeService,
  type MergeSourceRow,
} from '../ingredients/ingredient-merge.service';
import { normalizeIngredientName } from '../ingredients/ingredient-normalizer';
import { RealtimeService } from '../realtime/realtime.service';
import { PushDispatcherService } from '../realtime/push-dispatcher.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  buildServeTimePlanForSlot,
  countDiningMembers,
} from './meal-attendance.service';
import { computeDishCapForSlot } from './dish-cap';

const CATEGORY_ORDER = ['MAIN', 'AUXILIARY', 'SEASONING'] as const;

/** 单次提交的口味标签上限（与 shared `CreateOrAppendOrderRequestSchema` 一致）。 */
const TASTE_TAGS_LIMIT = 8;
/** 拼单合并后的口味标签总上限（避免单餐无限膨胀）。 */
const TASTE_TAGS_MERGED_LIMIT = 12;
/** 单餐心愿菜总量上限。 */
const WISH_LIMIT_PER_ORDER = 20;

/** 单条复盘的快捷标签上限（与 shared `CreateCookingReviewRequestSchema` 一致）。 */
const QUICK_TAGS_LIMIT = 6;
/** 食客只点「赞」时的兜底文案。 */
const DEFAULT_LIKE_CONTENT = '好吃，下次还想吃！';
/** v1.5：15 天未评价系统自动补写的默认好评文案。 */
const AUTO_DEFAULT_REVIEW_CONTENT = '15天未评价，系统默认好评';

/** 快捷标签：去空、去重（保序）、截断到上限。 */
function normalizeQuickTags(tags: string[] | undefined): string[] {
  if (!tags || tags.length === 0) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    const tag = raw.trim();
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= QUICK_TAGS_LIMIT) break;
  }
  return out;
}

/** 口味标签：去空、去重（保序）、截断到上限。 */
function normalizeTasteTags(
  tags: string[] | undefined,
  limit: number,
): string[] {
  if (!tags || tags.length === 0) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    const tag = raw.trim();
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= limit) break;
  }
  return out;
}

/** 拼单合并：原单在前、本次在后，去重保序，总上限 `limit`。 */
function mergeTasteTags(
  existing: string[],
  incoming: string[],
  limit: number,
): string[] {
  return normalizeTasteTags([...existing, ...incoming], limit);
}

/** 把 O2 的心愿菜输入构造为带 id / 请求人 / 状态的完整记录。 */
function buildWishes(input: {
  wishes: OrderWishInput[] | undefined;
  userId: string;
  userName: string;
  now: Date;
}): OrderWish[] {
  if (!input.wishes || input.wishes.length === 0) return [];
  const createdAt = input.now.toISOString();
  return input.wishes.map((wish) => ({
    id: randomUUID(),
    requesterId: input.userId,
    requesterName: input.userName,
    dishName: wish.dishName,
    remark: wish.remark ?? null,
    status: 'PENDING',
    replyNote: null,
    repliedBy: null,
    repliedAt: null,
    createdAt,
  }));
}

/**
 * 点单双状态机 + 并发拼单 + 采购清单 + 复盘（O1-O14）。
 *
 * 并发原则（docs/03 §5）：所有状态迁移都是「带前态条件的 UPDATE + 影响行数
 * 检查」；订单槽位靠部分唯一索引兜底，败者捕获 23505 后转为追加。
 */
@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);
  private readonly notifications: NotificationsService;

  constructor(
    @Inject(REPOSITORIES) private readonly repos: Repositories,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly merge: IngredientMergeService,
    private readonly realtime: RealtimeService,
    private readonly push: PushDispatcherService,
    @Optional() notifications?: NotificationsService,
  ) {
    this.notifications =
      notifications ??
      new NotificationsService(this.repos, this.realtime, this.clock, this.push);
  }

  // ============ O1 查餐次订单 ============
  async list(familyId: string, query: OrderQuery): Promise<OrderListResponse> {
    // v1.5：date / fromDate / toDate 全缺省时默认只看当天，避免全表扫描。
    const hasWindow =
      query.date !== undefined ||
      query.fromDate !== undefined ||
      query.toDate !== undefined;
    const today = hasWindow ? undefined : toShanghaiSnapshot(this.clock.now()).today;
    const filters: MealOrderListFilters = {
      ...(query.date !== undefined
        ? { date: query.date }
        : today !== undefined
          ? { date: today }
          : {}),
      ...(query.fromDate !== undefined ? { fromDate: query.fromDate } : {}),
      ...(query.toDate !== undefined ? { toDate: query.toDate } : {}),
      ...(query.mealType !== undefined ? { mealType: query.mealType } : {}),
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.includeActive ? { includeActive: true } : {}),
    };
    const orders = await this.repos.mealOrders.list(familyId, filters);
    // v1.5：扫一遍待物化的 15 天自动默认好评，保证列表读到的就是最新状态。
    await this.ensureAutoDefaultReviews(familyId, orders);
    // v2.0：按日期批量查 attendance 计算 serveTimePlan（同日最多 1 次查询，无 N+1）。
    const planMap = await this.loadServeTimePlans(familyId, orders);
    const details = await Promise.all(
      orders.map((order) => this.buildDetail(familyId, order, planMap)),
    );
    return { orders: details.map((d) => this.toMealOrderDto(d)) };
  }

  // ============ O2 提交/追加点单 ============
  async createOrAppend(input: {
    familyId: string;
    userId: string;
    userName: string;
    body: CreateOrAppendOrderRequest;
  }): Promise<CreateOrAppendOrderResponse> {
    const { familyId, userId, body } = input;
    const now = this.clock.now();

    // v1.5：过去日期 / 当天已过餐次截止时刻 → E4001，不再允许新建或加菜。
    this.assertSlotStillOpen(body.mealDate, body.mealType, now);

    // v1.4：一顿饭一道菜只点一次。先做与 DB 无关的入参校验（quantity 恒为 1）。
    this.assertItemQuantityIsOne(body.items);

    // v2.0：携带的个人期望时间必须落在本餐合理窗口内（E4012）。
    if (
      body.expectedServeTime !== undefined &&
      body.expectedServeTime !== null &&
      !isServeTimeWithinMealWindow(body.mealType, body.expectedServeTime)
    ) {
      throw new AppException(
        ERROR_CODES.ORDER_SERVE_TIME_OUT_OF_WINDOW,
        undefined,
        { mealType: body.mealType, expectedServeTime: body.expectedServeTime },
      );
    }

    // v1.8：食客必须先确认本餐回家吃饭（大厨默认吃饭，免校验）；
    // 同时实时计算本餐就餐人数，订单人数不再信任前端传值。
    const liveDinersCount = await this.assertDinerAttendanceAndResolveCount(
      familyId,
      userId,
      body.mealDate,
      body.mealType,
    );

    // 事务外先取当前厨师做友好校验（不是安全边界，事务内会重做）。
    const chefSnapshot = await this.repos.familyMembers.findActiveChef(
      familyId,
    );
    if (!chefSnapshot) {
      throw new AppException(ERROR_CODES.FAMILY_CHEF_STATE_CONFLICT);
    }
    const snapshotChefId = chefSnapshot.membership.userId;

    // 校验每个菜品属于本家庭、未删除，且归属当前厨师；快照菜名。
    // 仅提交心愿菜（items: []）时跳过菜品校验，但仍会在事务内锁定厨师。
    const dishSnapshots = await Promise.all(
      body.items.map(async (item) => {
        const dish = await this.repos.dishes.findByIdInFamily(
          familyId,
          item.dishId,
        );
        if (!dish) throw new AppException(ERROR_CODES.DISH_NOT_FOUND);
        if (dish.createdBy !== snapshotChefId) {
          throw new AppException(
            ERROR_CODES.DISH_NOT_BY_CURRENT_CHEF,
            undefined,
            {
              dishId: dish.id,
              dishName: dish.name,
              currentChefUserId: snapshotChefId,
            },
          );
        }
        return {
          dishId: item.dishId,
          dishName: dish.name,
          // v1.4：食客侧数量恒为 1（缺省也归一成 1，份数只能由大厨 ADJUST）。
          quantity: 1,
          remark: item.remark ?? null,
        };
      }),
    );

    // v1.4：同一次请求内重复 dishId（无论谁点的，一道菜一顿饭只出现一次）。
    this.assertNoDuplicateDishIds(dishSnapshots);

    const tasteTags = normalizeTasteTags(body.tasteTags, TASTE_TAGS_LIMIT);
    const newWishes = buildWishes({
      wishes: body.wishes,
      userId,
      userName: input.userName,
      now,
    });

    // 先尝试「查到活跃单 → 追加」，再尝试「新建」。两者各自在独立事务内执行：
    // Postgres 中唯一键冲突会让当前事务进入 aborted 状态（25P02），因此在
    // 同一事务内 catch 23505 后再查询是无效的——必须回滚后开新事务重试。
    const existing = await this.repos.mealOrders.findActiveBySlot(
      familyId,
      body.mealDate,
      body.mealType,
    );

    if (existing) {
      return this.appendToOrder({
        familyId,
        userId,
        userName: input.userName,
        body,
        dishSnapshots,
        newWishes,
        tasteTags,
        dinersCount: liveDinersCount,
        order: existing,
      });
    }

    let result: {
      order: MealOrderRecord;
      items: OrderItemRecord[];
      newWishCount: number;
      appended: boolean;
      notifications: NotificationRecord[];
    };
    try {
      result = await this.repos.transaction(async (tx) => {
        // v2.0：餐次级串行锁（与 O19 / O20 串行，杜绝「不回家的人又被加菜」）。
        await tx.mealOrders.slotLock(familyId, body.mealDate, body.mealType);
        // v2.4：本餐已外出聚餐 → 拒绝点菜（E4018，先于道数上限校验）。
        const slotSetting = await this.requireNotDineOut(
          tx,
          familyId,
          body.mealDate,
          body.mealType,
        );
        // 事务内锁当前厨师并重做归属校验（安全边界，见 docs/05 §3.1.4）
        const chef = await this.requireLockedChef(tx, familyId);
        await this.assertDishesOwnedBy(tx, familyId, body.items, chef);
        // v2.0：先写当前用户的个人期望时间（不覆盖他人），再聚合计算订单物化值。
        await this.upsertRequesterServeTime(tx, {
          familyId,
          userId,
          mealDate: body.mealDate,
          mealType: body.mealType,
          expectedServeTime: body.expectedServeTime,
        });
        const plan = await this.computePlanFromTx(
          tx,
          familyId,
          body.mealDate,
          body.mealType,
        );
        const guestCount = slotSetting?.guestCount ?? 0;
        // v2.3：本餐整单正式菜品道数上限（E4016；心愿菜不占名额）。
        // 新建单没有既有明细，现有道数恒为 0。
        if (dishSnapshots.length > 0) {
          await this.assertDishCap(tx, {
            familyId,
            userId,
            mealDate: body.mealDate,
            mealType: body.mealType,
            existingActiveCount: 0,
            incomingCount: dishSnapshots.length,
            guestCount,
          });
        }
        // v1.8/v2.4：人数 = 确认回家成员数 + 本餐访客数（至少 1 人）。
        const dinersCount = await this.countDiningForSlot(
          tx,
          familyId,
          body.mealDate,
          body.mealType,
          guestCount,
        );
        const order = await tx.mealOrders.create({
          familyId,
          mealDate: body.mealDate,
          mealType: body.mealType,
          note: body.note ?? null,
          dinersCount,
          // v2.0：订单时间 = 综合建议（物化投影），客户端不再直写。
          expectedServeTime: plan.suggestedServeTime,
          tasteTags,
          wishRequests: newWishes,
          chefUserId: chef,
        });
        // 仅心愿菜时 body.items 为空，不写入明细行。
        const items =
          dishSnapshots.length === 0
            ? []
            : await this.createItemsGuarded(tx, familyId, {
                orderId: order.id,
                requesterId: userId,
                rows: dishSnapshots,
              });
        const notificationRows = await this.buildOrderSubmittedNotifications(tx, {
          familyId,
          orderId: order.id,
          mealDate: body.mealDate,
          mealType: body.mealType,
          requesterId: userId,
          requesterName: input.userName,
          chefId: chef,
          itemNames: dishSnapshots.map((d) => d.dishName),
          wishCount: newWishes.length,
        });
        const records = await this.notifications.record(tx, notificationRows);
        return {
          order,
          items,
          newWishCount: newWishes.length,
          appended: false,
          notifications: records,
        };
      });
    } catch (err) {
      if (!isUniqueSlotConflict(err)) throw err;
      // 并发首创：对方抢先建单，回退为新事务查出活跃单并追加。
      const raced = await this.repos.mealOrders.findActiveBySlot(
        familyId,
        body.mealDate,
        body.mealType,
      );
      if (!raced) throw err;
      return this.appendToOrder({
        familyId,
        userId,
        userName: input.userName,
        body,
        dishSnapshots,
        newWishes,
        tasteTags,
        dinersCount: liveDinersCount,
        order: raced,
      });
    }

    return this.finishSubmission(
      input.userName,
      familyId,
      result.order.id,
      result.order,
      result.items,
      result.newWishCount,
      result.appended,
      result.notifications,
    );
  }

  /** 追加到既有 OPEN 订单（LOCKED/APPROVED/COMPLETED 拒绝）。 */
  private async appendToOrder(input: {
    familyId: string;
    userId: string;
    userName: string;
    body: CreateOrAppendOrderRequest;
    dishSnapshots: {
      dishId: string;
      dishName: string;
      quantity: number;
      remark: string | null;
    }[];
    newWishes: OrderWish[];
    tasteTags: string[];
    /** v1.8：实时确认回家吃饭人数（订单人数以此为准）。 */
    dinersCount: number;
    order: MealOrderRecord;
  }): Promise<CreateOrAppendOrderResponse> {
    const { familyId, userId, body, dishSnapshots, newWishes } = input;
    // v1.5：加菜同样受「当天餐次截止」约束（与新建入口同源校验）。
    this.assertSlotStillOpen(
      input.order.mealDate,
      input.order.mealType,
      this.clock.now(),
    );
    if (input.order.status === 'COMPLETED') {
      throw new AppException(ERROR_CODES.ORDER_SLOT_CLOSED);
    }
    if (input.order.status === 'APPROVED') {
      // v2.0：已开火不能再加菜（与 LOCKED 的 E4003 区分开）。
      throw new AppException(ERROR_CODES.ORDER_ALREADY_COOKING, undefined, {
        status: input.order.status,
      });
    }
    if (input.order.status !== 'OPEN') {
      // LOCKED
      throw new AppException(ERROR_CODES.ORDER_LOCKED_FOR_EDIT, undefined, {
        status: input.order.status,
      });
    }

    // 心愿菜单餐上限校验（在事务外先给友好提示，事务内再兜底一次）。
    this.assertWishCapacity(input.order.wishRequests, newWishes);

    const result = await this.repos.transaction(async (tx) => {
      // v2.0：餐次级串行锁（与 O19 / O20 串行）。
      await tx.mealOrders.slotLock(familyId, input.order.mealDate, input.order.mealType);
      // v2.4：本餐已外出聚餐 → 拒绝加菜（E4018）。
      const slotSetting = await this.requireNotDineOut(
        tx,
        familyId,
        input.order.mealDate,
        input.order.mealType,
      );
      // 事务内锁当前厨师 + 重做归属校验
      const chef = await this.requireLockedChef(tx, familyId);
      await this.assertDishesOwnedBy(tx, familyId, body.items, chef);
      // 纵深防御：这单归属的是上一位厨师（正常情况下 E2010 已阻断交接）
      if (input.order.chefUserId && input.order.chefUserId !== chef) {
        throw new AppException(
          ERROR_CODES.DISH_NOT_BY_CURRENT_CHEF,
          '这单是上一位大厨的，先请他做完或取消',
          { orderId: input.order.id },
        );
      }

      // 重新读取订单最新快照：事务外拿到的 order 可能已被并发追加，
      // 忌口标签/心愿菜必须基于最新值做并集与追加。
      const fresh =
        (await tx.mealOrders.findByIdInFamily(familyId, input.order.id)) ??
        input.order;

      // v2.0 并发防线：事务外读到的状态可能在拿锁前已被 O19 改写。
      // CANCELLED（被自动取消）→ 落到新单；其余非 OPEN 状态按原错误码拒绝。
      if (fresh.status !== 'OPEN' && fresh.status !== 'CANCELLED') {
        if (fresh.status === 'APPROVED') {
          throw new AppException(ERROR_CODES.ORDER_ALREADY_COOKING, undefined, {
            status: fresh.status,
          });
        }
        if (fresh.status === 'COMPLETED') {
          throw new AppException(ERROR_CODES.ORDER_SLOT_CLOSED, undefined, {
            status: fresh.status,
          });
        }
        throw new AppException(ERROR_CODES.ORDER_LOCKED_FOR_EDIT, undefined, {
          status: fresh.status,
        });
      }
      if (fresh.status === 'OPEN') {
        this.assertWishCapacity(fresh.wishRequests, newWishes);
      }

      // v2.0：写当前用户的个人期望时间（不覆盖他人），再聚合计算。
      await this.upsertRequesterServeTime(tx, {
        familyId,
        userId,
        mealDate: fresh.mealDate,
        mealType: fresh.mealType,
        expectedServeTime: body.expectedServeTime,
      });
      const plan = await this.computePlanFromTx(
        tx,
        familyId,
        fresh.mealDate,
        fresh.mealType,
      );
      const guestCount = slotSetting?.guestCount ?? 0;
      // v1.8/v2.4：人数 = 确认回家成员数 + 本餐访客数（至少 1 人）。
      const dinersCount = await this.countDiningForSlot(
        tx,
        familyId,
        fresh.mealDate,
        fresh.mealType,
        guestCount,
      );

      // v2.3：本餐整单正式菜品道数上限（E4016）。
      // 统计「本单当前有效正式菜品数」时排除已 REJECTED 的明细（驳回即释放名额）；
      // 心愿菜（wishes）绝不占名额，因此只按 dishSnapshots.length 计新增。
      // CANCELLED 旧单的明细属于已作废的一单，落到新单时不计入（从 0 起算）。
      if (dishSnapshots.length > 0) {
        const existingActiveCount =
          fresh.status === 'OPEN'
            ? (await tx.orderItems.listForOrder(fresh.id)).filter(
                (i) => i.status !== 'REJECTED',
              ).length
            : 0;
        await this.assertDishCap(tx, {
          familyId,
          userId,
          mealDate: fresh.mealDate,
          mealType: fresh.mealType,
          existingActiveCount,
          incomingCount: dishSnapshots.length,
          guestCount,
        });
      }

      let targetOrder: MealOrderRecord;
      if (fresh.status === 'CANCELLED') {
        // 空单已被 O19 自动取消：本次点菜开一张新单（餐次锁已持有，无唯一键竞争）。
        targetOrder = await tx.mealOrders.create({
          familyId,
          mealDate: fresh.mealDate,
          mealType: fresh.mealType,
          note: body.note ?? null,
          dinersCount,
          expectedServeTime: plan.suggestedServeTime,
          tasteTags: input.tasteTags,
          wishRequests: newWishes,
          chefUserId: chef,
        });
      } else {
        const mergedTasteTags = mergeTasteTags(
          fresh.tasteTags,
          input.tasteTags,
          TASTE_TAGS_MERGED_LIMIT,
        );
        const mergedWishes = [...fresh.wishRequests, ...newWishes];

        // 原单无备注而本次带备注 → 更新；元数据按「本次是否显式提供」覆盖/并集。
        const note = body.note && !fresh.note ? body.note : undefined;
        const updated = await tx.mealOrders.updateMetadataAndWishes(
          familyId,
          fresh.id,
          {
            ...(note !== undefined ? { note } : {}),
            // v1.8/v2.4：追加时同样以「确认回家人数 + 访客数」覆盖旧值。
            dinersCount,
            // v2.0：订单时间恒为综合建议（物化投影）。
            expectedServeTime: plan.suggestedServeTime,
            ...(input.tasteTags.length > 0
              ? { tasteTags: mergedTasteTags }
              : {}),
            ...(newWishes.length > 0 ? { wishRequests: mergedWishes } : {}),
          },
        );
        targetOrder = updated ?? fresh;
      }

      const items =
        dishSnapshots.length === 0
          ? []
          : await this.createItemsGuarded(tx, familyId, {
              orderId: targetOrder.id,
              requesterId: userId,
              rows: dishSnapshots,
            });
      const notificationRows = await this.buildOrderSubmittedNotifications(tx, {
        familyId,
        orderId: targetOrder.id,
        mealDate: targetOrder.mealDate,
        mealType: targetOrder.mealType,
        requesterId: userId,
        requesterName: input.userName,
        chefId: chef,
        itemNames: dishSnapshots.map((d) => d.dishName),
        wishCount: newWishes.length,
      });
      const records = await this.notifications.record(tx, notificationRows);
      return {
        order: targetOrder,
        items,
        newWishCount: newWishes.length,
        appended: fresh.status === 'OPEN',
        notifications: records,
      };
    });
    return this.finishSubmission(
      input.userName,
      familyId,
      result.order.id,
      result.order,
      result.items,
      result.newWishCount,
      result.appended,
      result.notifications,
    );
  }

  /**
   * v1.4 防撞菜：事务内读取该单当前全部明细，若本次任一 dishId 已存在
   * （`status !== 'REJECTED'`，无论此前是谁点的）→ E4009。
   * 随后写入；极端并发下仍可能被 `uq_order_active_dish` 挡下，
   * 同样转成 E4009（绝不冒 500）。
   */
  private async createItemsGuarded(
    tx: Repositories,
    familyId: string,
    input: {
      orderId: string;
      requesterId: string;
      rows: {
        dishId: string;
        dishName: string;
        quantity: number;
        remark: string | null;
      }[];
    },
  ): Promise<OrderItemRecord[]> {
    const existing = await tx.orderItems.listForOrder(input.orderId);
    const taken = new Map(
      existing
        .filter((i) => i.status !== 'REJECTED')
        .map((i) => [i.dishId, i.dishName] as const),
    );
    for (const row of input.rows) {
      if (taken.has(row.dishId)) {
        throw this.dishAlreadySelected(row.dishId, taken.get(row.dishId));
      }
    }
    try {
      return await tx.orderItems.createMany(
        input.rows.map((d) => ({
          orderId: input.orderId,
          familyId,
          requesterId: input.requesterId,
          ...d,
        })),
      );
    } catch (err) {
      if (isUniqueOrderDishConflict(err)) {
        // PG 的 detail 含冲突的 dish_id；能解析出来就报具体那道菜。
        const detail = (err as { detail?: unknown }).detail;
        const clashed =
          typeof detail === 'string'
            ? input.rows.find((r) => detail.includes(r.dishId))
            : undefined;
        const fallback = clashed ?? input.rows[0]!;
        throw this.dishAlreadySelected(fallback.dishId, fallback.dishName);
      }
      throw err;
    }
  }

  private dishAlreadySelected(
    dishId: string,
    dishName: string | undefined,
  ): AppException {
    return new AppException(ERROR_CODES.ORDER_DISH_ALREADY_SELECTED, undefined, {
      dishId,
      ...(dishName !== undefined ? { dishName } : {}),
    });
  }

  /** v1.4：每道菜 quantity 恒为 1（按份数点菜已废弃，改由大厨 ADJUST 调整）。 */
  private assertItemQuantityIsOne(
    items: { dishId: string; quantity?: number }[],
  ): void {
    for (const item of items) {
      // 缺省视为 schema 默认值 1（HTTP 层 zod 已补齐）。
      if (item.quantity !== undefined && item.quantity !== 1) {
        throw new AppException(
          ERROR_CODES.VALIDATION_FAILED,
          '每样菜在一顿饭中只能选一次',
          { field: 'items.quantity', dishId: item.dishId, quantity: item.quantity },
        );
      }
    }
  }

  /** v1.4：同一次请求内 items 不得出现重复 dishId → E4009。 */
  private assertNoDuplicateDishIds(
    items: { dishId: string; dishName: string }[],
  ): void {
    const seen = new Set<string>();
    for (const item of items) {
      if (seen.has(item.dishId)) {
        throw this.dishAlreadySelected(item.dishId, item.dishName);
      }
      seen.add(item.dishId);
    }
  }

  /** 单餐心愿菜总量上限（含既有 + 本次新增）。 */
  private assertWishCapacity(existing: OrderWish[], incoming: OrderWish[]): void {
    if (incoming.length === 0) return;
    const total = existing.length + incoming.length;
    if (total > WISH_LIMIT_PER_ORDER) {
      throw new AppException(
        ERROR_CODES.VALIDATION_FAILED,
        `这一餐的心愿菜太多了（最多 ${WISH_LIMIT_PER_ORDER} 条），先等大厨回复几条吧`,
        { field: 'wishes', limit: WISH_LIMIT_PER_ORDER },
      );
    }
  }

  /**
   * v1.8：食客点单前置校验 —— 必须已确认本餐回家吃饭（E4011）。
   *
   * 大厨默认吃饭，直接放行。返回本餐实时就餐人数（大厨计入，至少 1 人），
   * 供订单 `dinersCount` 与 RSVP 保持 100% 一致。
   */
  private async assertDinerAttendanceAndResolveCount(
    familyId: string,
    userId: string,
    mealDate: string,
    mealType: MealType,
  ): Promise<number> {
    const membership = await this.repos.familyMembers.findMembership(
      familyId,
      userId,
    );
    if (!membership || membership.status !== 'active') {
      throw new AppException(ERROR_CODES.FAMILY_NOT_MEMBER);
    }
    if (membership.role === 'DINER') {
      const record = await this.repos.mealAttendances.findBySlotAndUser(
        familyId,
        mealDate,
        mealType,
        userId,
      );
      if (!record || record.status !== 'DINING') {
        throw new AppException(ERROR_CODES.ORDER_DINER_NOT_ATTENDING);
      }
    }
    const [members, records] = await Promise.all([
      this.repos.familyMembers.listActive(familyId),
      this.repos.mealAttendances.listBySlot(familyId, mealDate, mealType),
    ]);
    return countDiningMembers(members, records);
  }

  /**
   * v2.3 家庭常住道数上限校验（E4016）。
   *
   * 依据「家庭活跃成员 + 本餐考勤」算出 `dishLimit`：
   * - 同城长期常住成员（含大厨）计数；
   * - 长期异地（连续 ≥7 天异地）成员默认移出，本餐确认 `DINING` 才临时 +1；
   * - 下单者本人视为 `DINING`（见 `computeDishCapForSlot.vouchAsDining`），
   *   保证长期异地成员回家下单时不会因「自己还没落考勤」而被自锁。
   *
   * 仅当本次提交了正式菜品（`incomingCount > 0`）时才校验；纯心愿菜不受限。
   */
  private async assertDishCap(
    tx: Repositories,
    input: {
      familyId: string;
      userId: string;
      mealDate: string;
      mealType: MealType;
      existingActiveCount: number;
      incomingCount: number;
      /** v2.4 本餐访客数（计入 dishLimit）。 */
      guestCount?: number;
    },
  ): Promise<void> {
    const [members, records] = await Promise.all([
      tx.familyMembers.listActive(input.familyId),
      tx.mealAttendances.listBySlot(
        input.familyId,
        input.mealDate,
        input.mealType,
      ),
    ]);
    const guestCount = input.guestCount ?? 0;
    const { cap } = computeDishCapForSlot({
      members,
      records,
      nowMs: this.clock.now().getTime(),
      vouchAsDining: [input.userId],
      guestCount,
    });
    const total = input.existingActiveCount + input.incomingCount;
    if (total > cap.dishLimit) {
      throw new AppException(
        ERROR_CODES.ORDER_DISH_LIMIT_EXCEEDED,
        undefined,
        {
          dishLimit: cap.dishLimit,
          residentCount: cap.residentCount,
          returningAwayCount: cap.returningAwayCount,
          guestCount: cap.guestCount,
          currentCount: input.existingActiveCount,
          incomingCount: input.incomingCount,
        },
      );
    }
  }

  /** 事务内锁定当前活跃厨师；无厨师 → E2011。 */
  private async requireLockedChef(
    tx: Repositories,
    familyId: string,
  ): Promise<string> {
    const chef = await tx.familyMembers.lockActiveChefForShare(familyId);
    if (!chef) throw new AppException(ERROR_CODES.FAMILY_CHEF_STATE_CONFLICT);
    return chef.membership.userId;
  }

  /** 用锁到的厨师重做所有菜品的归属校验（安全边界）。 */
  private async assertDishesOwnedBy(
    tx: Repositories,
    familyId: string,
    items: { dishId: string }[],
    chefId: string,
  ): Promise<void> {
    for (const item of items) {
      const dish = await tx.dishes.findByIdInFamily(familyId, item.dishId);
      if (!dish) throw new AppException(ERROR_CODES.DISH_NOT_FOUND);
      if (dish.createdBy !== chefId) {
        throw new AppException(ERROR_CODES.DISH_NOT_BY_CURRENT_CHEF, undefined, {
          dishId: dish.id,
          dishName: dish.name,
          currentChefUserId: chefId,
        });
      }
    }
  }

  /** 提交后的统一收尾：DTO 映射 + WS 广播 + 推送 + 通知广播。 */
  private async finishSubmission(
    userName: string,
    familyId: string,
    orderId: string,
    order: MealOrderRecord,
    items: OrderItemRecord[],
    newWishCount: number,
    appended: boolean,
    notificationRecords: NotificationRecord[] = [],
  ): Promise<CreateOrAppendOrderResponse> {
    // v1.8：批量补菜品封面，供食客三餐看板直接展示食物图片。
    const coverMap = await this.loadDishCoverMap(
      familyId,
      items.map((item) => item.dishId),
    );
    const itemsWithName = items.map((item) =>
      this.toOrderItemDto({
        ...item,
        requesterName: userName,
        dishCoverUrl: coverMap.get(item.dishId) ?? null,
      }),
    );

    // count 覆盖「菜品 + 心愿菜」，恒 >= 1（schema 要求 positive）。
    const count = Math.max(1, items.length + newWishCount);
    this.realtime.orderSubmitted(familyId, {
      orderId,
      mealDate: order.mealDate,
      mealType: order.mealType,
      requesterName: userName,
      count,
    });
    this.push.fire({
      event: 'order.submitted',
      familyId,
      title: '有新的点单啦',
      body:
        items.length > 0
          ? `${userName} 点了 ${items.length} 道菜`
          : `${userName} 写下了 ${newWishCount} 道心愿菜`,
      data: { orderId },
    });

    await this.notifications.broadcast(notificationRecords);

    return {
      orderId,
      status: order.status,
      appendedToExisting: appended,
      items: itemsWithName,
      wishRequests: order.wishRequests,
    };
  }

  // ============ v2.0 多期望时间的内部工具 ============
  /**
   * v2.0：把「本次点单携带的个人期望时间」写入当前用户的 attendance 行（保留 status）。
   * `expectedServeTime === undefined` 时不触碰（沿用既有个人期望）。
   */
  private async upsertRequesterServeTime(
    tx: Repositories,
    input: {
      familyId: string;
      userId: string;
      mealDate: string;
      mealType: MealType;
      expectedServeTime: string | null | undefined;
    },
  ): Promise<void> {
    if (input.expectedServeTime === undefined) return;
    const existing = await tx.mealAttendances.findBySlotAndUser(
      input.familyId,
      input.mealDate,
      input.mealType,
      input.userId,
    );
    await tx.mealAttendances.upsert({
      familyId: input.familyId,
      mealDate: input.mealDate,
      mealType: input.mealType,
      userId: input.userId,
      status: existing?.status ?? 'DINING',
      expectedServeTime: input.expectedServeTime,
      now: this.clock.now(),
    });
  }

  /** v2.0：事务内按餐次聚合计算综合建议开饭时间。 */
  private async computePlanFromTx(
    tx: Repositories,
    familyId: string,
    mealDate: string,
    mealType: MealType,
  ): Promise<ServeTimePlan> {
    const [members, records] = await Promise.all([
      tx.familyMembers.listActive(familyId),
      tx.mealAttendances.listBySlot(familyId, mealDate, mealType),
    ]);
    return buildServeTimePlanForSlot(members, records, mealType);
  }

  /**
   * v2.4：事务内读取餐次计划；若本餐已标记外出聚餐 → E4018。
   *
   * 调用点必须在 `slotLock` 之后，与 O23/O24 的写入串行，避免读到过期状态。
   */
  private async requireNotDineOut(
    tx: Repositories,
    familyId: string,
    mealDate: string,
    mealType: MealType,
  ): Promise<MealSlotSettingRecord | null> {
    const setting = await tx.mealSlotSettings.findBySlot(
      familyId,
      mealDate,
      mealType,
    );
    if (setting?.dineOut) {
      throw new AppException(ERROR_CODES.ORDER_SLOT_DINE_OUT, undefined, {
        mealDate,
        mealType,
      });
    }
    return setting;
  }

  /** v1.8/v2.4：本餐就餐人数 = 确认回家成员数 + 访客数（至少 1）。 */
  private async countDiningForSlot(
    tx: Repositories,
    familyId: string,
    mealDate: string,
    mealType: MealType,
    guestCount: number,
  ): Promise<number> {
    const [members, records] = await Promise.all([
      tx.familyMembers.listActive(familyId),
      tx.mealAttendances.listBySlot(familyId, mealDate, mealType),
    ]);
    return countDiningMembers(members, records, guestCount);
  }

  /** v2.0：O2 提交后给当前大厨落「新点单」通知（不推给自己）。 */
  private async buildOrderSubmittedNotifications(
    tx: Repositories,
    input: {
      familyId: string;
      orderId: string;
      mealDate: string;
      mealType: MealType;
      requesterId: string;
      requesterName: string;
      chefId: string;
      itemNames: string[];
      wishCount: number;
    },
  ): Promise<NewNotification[]> {
    if (input.chefId === input.requesterId) return [];
    const parts: string[] = [];
    if (input.itemNames.length > 0) parts.push(`${input.itemNames.length} 道菜`);
    if (input.wishCount > 0) parts.push(`${input.wishCount} 条心愿`);
    return [
      {
        familyId: input.familyId,
        recipientUserId: input.chefId,
        type: 'ORDER_SUBMITTED',
        title: '有新的点单啦',
        body: `${input.requesterName} 提交了点单（${
          parts.join('、') || '新的点单'
        }）`,
        orderId: input.orderId,
        mealDate: input.mealDate,
        mealType: input.mealType,
      },
    ];
  }

  /** v2.0：除操作者外的全部活跃成员（锁单/开火/完成/取消的通知接收人）。 */
  private async activeOthers(
    tx: Repositories,
    familyId: string,
    excludeUserId: string,
  ): Promise<string[]> {
    const members = await tx.familyMembers.listActive(familyId);
    return members
      .filter((m) => m.membership.userId !== excludeUserId)
      .map((m) => m.membership.userId);
  }

  /** v2.0：给「除操作者外全部活跃成员」各落一条同文案通知。 */
  private async buildMembersNotificationRows(
    tx: Repositories,
    input: {
      familyId: string;
      type: NewNotification['type'];
      title: string;
      body: string;
      order: MealOrderRecord;
      excludeUserId: string;
    },
  ): Promise<NewNotification[]> {
    const recipients = await this.activeOthers(
      tx,
      input.familyId,
      input.excludeUserId,
    );
    return recipients.map((recipientUserId) => ({
      familyId: input.familyId,
      recipientUserId,
      type: input.type,
      title: input.title,
      body: input.body,
      orderId: input.order.id,
      mealDate: input.order.mealDate,
      mealType: input.order.mealType,
    }));
  }

  /** v2.0：事务外落通知（用于未包事务的单步写路径）。 */
  private async notifyAndBroadcast(rows: NewNotification[]): Promise<void> {
    if (rows.length === 0) return;
    try {
      const records = await this.repos.notifications.createMany(rows);
      await this.notifications.broadcast(records);
    } catch (err) {
      this.logger.warn(
        `notifyAndBroadcast failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  // ============ O3 订单详情 ============
  async detail(familyId: string, orderId: string): Promise<MealOrder> {
    const order = await this.requireOrder(familyId, orderId);
    // v1.5：按需物化 15 天自动默认好评（单测快进 15 天后详情立即可见）。
    await this.ensureAutoDefaultReviews(familyId, [order]);
    return this.toMealOrderDto(await this.buildDetail(familyId, order));
  }

  // ============ O4 修改本人 PENDING 明细 ============
  async updateItem(input: {
    familyId: string;
    userId: string;
    orderId: string;
    itemId: string;
    body: UpdateOrderItemRequest;
  }): Promise<OrderItem> {
    const order = await this.requireOrder(input.familyId, input.orderId);
    if (order.status !== 'OPEN') {
      throw new AppException(ERROR_CODES.ORDER_LOCKED_FOR_EDIT);
    }
    // v1.4：数量不再由食客调节（一顿饭一道菜只点一次），>1 直接拒。
    if (input.body.quantity !== undefined && input.body.quantity !== 1) {
      throw new AppException(
        ERROR_CODES.VALIDATION_FAILED,
        '每样菜在一顿饭中只能选一次',
        { field: 'quantity', quantity: input.body.quantity },
      );
    }
    const updated = await this.repos.orderItems.updatePending({
      familyId: input.familyId,
      orderId: input.orderId,
      itemId: input.itemId,
      requesterId: input.userId,
      quantity: input.body.quantity,
      remark: input.body.remark,
    });
    if (!updated) {
      // 非本人 / 已决策 → E4002；明细不存在也归此类避免探测。
      throw new AppException(ERROR_CODES.ORDER_ITEM_ALREADY_DECIDED);
    }
    return this.toOrderItemDto(
      await this.withDishCover(input.familyId, updated),
    );
  }

  // ============ O21 卡片内修改订单留言 ============
  /**
   * 仅 `OPEN` 且未过截单时刻可改；空串 / `null` 归一化为清空（NULL）。
   * 拿到餐次级串行锁后重读状态，避免与 O19 / O20 / 大厨决策并发踩踏。
   */
  async updateNote(input: {
    familyId: string;
    userId: string;
    orderId: string;
    body: UpdateOrderNoteRequest;
  }): Promise<MealOrder> {
    // 家庭成员身份已由 FamilyGuard 校验；userId 预留给后续留言审计事件。
    void input.userId;
    const order = await this.requireOrder(input.familyId, input.orderId);
    // Zod 已 trim 过；这里再归一化一次，空串一律落 NULL。
    const note = input.body.note?.trim() || null;

    await this.repos.transaction(async (tx) => {
      // v2.0：与 O2 / O19 / O20 共用同餐次串行锁，持有至事务提交。
      await tx.mealOrders.slotLock(
        input.familyId,
        order.mealDate,
        order.mealType,
      );
      // 锁内重读：事务外拿到的状态可能已被他人改写。
      const fresh =
        (await tx.mealOrders.findByIdInFamily(input.familyId, input.orderId)) ??
        order;

      if (fresh.status === 'LOCKED') {
        throw new AppException(ERROR_CODES.ORDER_LOCKED_FOR_EDIT, undefined, {
          status: fresh.status,
        });
      }
      if (fresh.status === 'APPROVED') {
        // v2.0：已开火后订单内容冻结，留言同样不再可改。
        throw new AppException(ERROR_CODES.ORDER_ALREADY_COOKING, undefined, {
          status: fresh.status,
        });
      }
      if (fresh.status !== 'OPEN') {
        // COMPLETED / CANCELLED
        throw new AppException(ERROR_CODES.ORDER_SLOT_CLOSED, undefined, {
          status: fresh.status,
        });
      }
      this.assertSlotStillOpen(fresh.mealDate, fresh.mealType, this.clock.now());

      const updated = await tx.mealOrders.updateMetadataAndWishes(
        input.familyId,
        input.orderId,
        { note },
      );
      if (!updated) {
        throw new AppException(ERROR_CODES.ORDER_STATE_CONFLICT);
      }
    });

    return this.detail(input.familyId, input.orderId);
  }

  // ============ O5 撤回本人 PENDING 明细 ============
  async removeItem(input: {
    familyId: string;
    userId: string;
    orderId: string;
    itemId: string;
  }): Promise<{ removed: true; orderCancelled: boolean }> {
    const order = await this.requireOrder(input.familyId, input.orderId);
    if (order.status !== 'OPEN') {
      throw new AppException(ERROR_CODES.ORDER_LOCKED_FOR_EDIT);
    }
    const removed = await this.repos.orderItems.deletePending({
      familyId: input.familyId,
      orderId: input.orderId,
      itemId: input.itemId,
      requesterId: input.userId,
    });
    if (!removed) {
      throw new AppException(ERROR_CODES.ORDER_ITEM_ALREADY_DECIDED);
    }

    // 剩余 0 条明细且无未婉拒的心愿菜 → 订单置 CANCELLED，释放餐次槽位。
    const remaining = await this.repos.orderItems.listForOrder(input.orderId);
    const hasActiveWishes = order.wishRequests.some(
      (w) => w.status !== 'DECLINED',
    );
    let orderCancelled = false;
    if (remaining.length === 0 && !hasActiveWishes) {
      const transitioned = await this.repos.mealOrders.transition(
        input.familyId,
        input.orderId,
        { from: 'OPEN', to: 'CANCELLED', version: order.version },
      );
      orderCancelled = transitioned !== null;
    }
    return { removed: true, orderCancelled };
  }

  // ============ O6 明细决策（CHEF） ============
  async decideItem(input: {
    familyId: string;
    chefId: string;
    chefName: string;
    orderId: string;
    itemId: string;
    body: OrderItemDecisionRequest;
  }): Promise<OrderItem> {
    const order = await this.requireOrder(input.familyId, input.orderId);
    this.assertOrderChef(order, input.chefId);
    if (order.status !== 'OPEN') {
      throw new AppException(ERROR_CODES.ORDER_STATE_CONFLICT, undefined, {
        status: order.status,
      });
    }

    const existing = await this.repos.orderItems.findByIdInFamily(
      input.familyId,
      input.itemId,
    );
    if (!existing || existing.orderId !== input.orderId) {
      throw new AppException(ERROR_CODES.ORDER_ITEM_ALREADY_DECIDED);
    }

    const now = this.clock.now();
    const decision = input.body;

    let status: OrderItemRecord['status'];
    let rejectReason: string | null = null;
    let adjustment: OrderItemAdjustment | null = null;
    let quantity: number | undefined;
    let remark: string | null | undefined;
    let dishId: string | undefined;
    let dishName: string | undefined;

    if (decision.action === 'CONFIRM') {
      status = 'CONFIRMED';
    } else if (decision.action === 'REJECT') {
      const reason = decision.reason?.trim();
      if (!reason) throw new AppException(ERROR_CODES.ORDER_REJECT_REASON_REQUIRED);
      status = 'REJECTED';
      rejectReason = reason;
    } else {
      const adj = decision.adjustment;
      if (!adj) throw new AppException(ERROR_CODES.VALIDATION_FAILED);
      status = 'ADJUSTED';
      adjustment = {
        ...(adj.newQuantity !== undefined ? { newQuantity: adj.newQuantity } : {}),
        ...(adj.newRemark !== undefined ? { newRemark: adj.newRemark } : {}),
        ...(adj.newDishId !== undefined ? { newDishId: adj.newDishId } : {}),
        ...(adj.reason !== undefined ? { reason: adj.reason } : {}),
        editedBy: input.chefId,
      };
      if (adj.newQuantity !== undefined) quantity = adj.newQuantity;
      if (adj.newRemark !== undefined) remark = adj.newRemark;
      if (adj.newDishId !== undefined) {
        const dish = await this.repos.dishes.findByIdInFamily(
          input.familyId,
          adj.newDishId,
        );
        if (!dish) throw new AppException(ERROR_CODES.DISH_NOT_FOUND);
        // v1.4 防撞菜：换成的菜不能与本单其他非 REJECTED 明细重复。
        // 索引只是兜底，这里先给友好错误，并避免把并发冲突变成 500。
        if (adj.newDishId !== existing.dishId) {
          const siblings = await this.repos.orderItems.listForOrder(
            input.orderId,
          );
          const clash = siblings.some(
            (i) =>
              i.id !== input.itemId &&
              i.dishId === adj.newDishId &&
              i.status !== 'REJECTED',
          );
          if (clash) {
            throw this.dishAlreadySelected(dish.id, dish.name);
          }
        }
        dishId = dish.id;
        dishName = dish.name;
        adjustment.newDishName = dish.name;
      }
    }

    let updated: OrderItemRecord | null;
    try {
      updated = await this.repos.orderItems.decide({
        familyId: input.familyId,
        orderId: input.orderId,
        itemId: input.itemId,
        status,
        decidedBy: input.chefId,
        decidedAt: now,
        rejectReason,
        adjustment,
        quantity,
        remark,
        dishId,
        dishName,
      });
    } catch (err) {
      // 极端并发：索引兜底撞 uq_order_active_dish → E4009，绝不冒 500。
      if (isUniqueOrderDishConflict(err)) {
        throw this.dishAlreadySelected(
          dishId ?? existing.dishId,
          dishName ?? existing.dishName,
        );
      }
      throw err;
    }
    if (!updated) {
      throw new AppException(ERROR_CODES.ORDER_ITEM_ALREADY_DECIDED, undefined, {
        currentStatus: existing.status,
      });
    }

    this.realtime.orderItemDecided(input.familyId, {
      orderId: input.orderId,
      itemId: input.itemId,
      status: updated.status,
      byChefName: input.chefName,
    });
    this.push.fire({
      event: 'order.item.decided',
      familyId: input.familyId,
      title: '你的菜品有结果啦',
      body: `${input.chefName} 处理了「${updated.dishName}」`,
      data: { orderId: input.orderId, itemId: input.itemId },
    });
    if (updated.requesterId !== input.chefId) {
      await this.notifyAndBroadcast([
        {
          familyId: input.familyId,
          recipientUserId: updated.requesterId,
          type: 'ORDER_ITEM_DECIDED',
          title: '你的菜品有结果啦',
          body: `${input.chefName} 处理了「${updated.dishName}」`,
          orderId: input.orderId,
          mealDate: order.mealDate,
          mealType: order.mealType,
        },
      ]);
    }

    return this.toOrderItemDto(
      await this.withDishCover(input.familyId, updated),
    );
  }

  // ============ O7 锁单 ============
  async lock(input: {
    familyId: string;
    chefId: string;
    chefName: string;
    orderId: string;
  }): Promise<MealOrder> {
    const order = await this.requireOrder(input.familyId, input.orderId);
    this.assertOrderChef(order, input.chefId);
    if (order.status !== 'OPEN') {
      throw new AppException(ERROR_CODES.ORDER_STATE_CONFLICT, undefined, {
        status: order.status,
      });
    }

    const lockedResult = await this.repos.transaction(async (tx) => {
      // v2.4 纵深防御：本餐理论不可能同时存在外出设置与活跃订单，命中即拒绝。
      await this.requireNotDineOut(
        tx,
        input.familyId,
        order.mealDate,
        order.mealType,
      );
      // 事务内二次校验「零 PENDING 明细」（防另一端刚插入新明细）。
      const pending = await tx.orderItems.countPending(input.orderId);
      if (pending > 0) {
        throw new AppException(ERROR_CODES.ORDER_STATE_CONFLICT, undefined, {
          pendingCount: pending,
          hint: '仍有待审批菜品，请先处理完再锁单',
        });
      }
      const transitioned = await tx.mealOrders.transition(input.familyId, input.orderId, {
        from: 'OPEN',
        to: 'LOCKED',
        version: order.version,
        lockedBy: input.chefId,
        lockedAt: this.clock.now(),
      });
      const records = transitioned
        ? await this.notifications.record(
            tx,
            await this.buildMembersNotificationRows(tx, {
              familyId: input.familyId,
              type: 'ORDER_LOCKED',
              title: '这餐已锁单',
              body: `${input.chefName} 已锁定 ${transitioned.mealDate} 的点单，准备开火啦`,
              order: transitioned,
              excludeUserId: input.chefId,
            }),
          )
        : [];
      return { order: transitioned, records };
    });
    const locked = lockedResult.order;
    if (!locked) {
      throw new AppException(ERROR_CODES.ORDER_STATE_CONFLICT);
    }

    this.realtime.orderLocked(input.familyId, {
      orderId: input.orderId,
      byName: input.chefName,
    });
    await this.notifications.broadcast(lockedResult.records);
    return this.toMealOrderDto(await this.buildDetail(input.familyId, locked));
  }

  // ============ O8 开火 + 生成采购清单 ============
  async approve(input: {
    familyId: string;
    chefId: string;
    orderId: string;
  }): Promise<ApproveOrderResponse> {
    const order = await this.requireOrder(input.familyId, input.orderId);
    this.assertOrderChef(order, input.chefId);
    if (order.status !== 'LOCKED') {
      throw new AppException(ERROR_CODES.ORDER_STATE_CONFLICT, undefined, {
        status: order.status,
      });
    }

    const approved = await this.repos.transaction(async (tx) => {
      const freshOrder =
        (await tx.mealOrders.findByIdInFamily(input.familyId, input.orderId)) ??
        order;
      // v2.4 纵深防御：本餐已外出聚餐时拒绝开火。
      await this.requireNotDineOut(
        tx,
        input.familyId,
        freshOrder.mealDate,
        freshOrder.mealType,
      );
      const activeCount = await tx.orderItems.countActive(input.orderId);
      const acceptedWishCount = freshOrder.wishRequests.filter(
        (w) => w.status === 'ACCEPTED',
      ).length;
      if (activeCount === 0 && acceptedWishCount === 0) {
        throw new AppException(ERROR_CODES.ORDER_NO_CONFIRMED_ITEMS);
      }

      const now = this.clock.now();
      const transitioned = await tx.mealOrders.transition(
        input.familyId,
        input.orderId,
        {
          from: 'LOCKED',
          to: 'APPROVED',
          version: freshOrder.version,
          approvedAt: now,
        },
      );
      if (!transitioned) {
        throw new AppException(ERROR_CODES.ORDER_STATE_CONFLICT);
      }

      const rows = await this.buildMergeRows(tx, input.familyId, input.orderId);
      const merged = this.merge.merge(rows);
      const existing = await tx.shoppingList.listForOrder(input.orderId);
      const inserts = this.merge.buildRegeneratedItems({
        orderId: input.orderId,
        familyId: input.familyId,
        merged,
        existing,
      });
      await tx.shoppingList.deleteAutoForOrder(input.orderId);
      // 手动项已在 deleteAutoForOrder 中保留，这里只需写入自动项。
      const autoOnly = inserts.filter((r) => !r.isManual);
      await tx.shoppingList.createMany(autoOnly);

      // 统计口径：按「菜品配料合并结果」计数，与手动采购项无关；
      // 大厨通过 O12 改过的 isPantryStaple 只影响分组展示（常备区/今日必买），
      // 不改变配料所属分类，因此这里始终按 merged 的 category 统计。
      const summary = { MAIN: 0, AUXILIARY: 0, SEASONING: 0 };
      for (const item of merged) summary[item.category] += 1;
      const records = await this.notifications.record(
        tx,
        await this.buildMembersNotificationRows(tx, {
          familyId: input.familyId,
          type: 'ORDER_APPROVED',
          title: '大厨已开火',
          body: `${transitioned.mealDate} 的饭菜已经开火，等开饭吧`,
          order: transitioned,
          excludeUserId: input.chefId,
        }),
      );
      return { transitioned, summary, records };
    });

    this.realtime.orderApproved(input.familyId, {
      orderId: input.orderId,
      mealDate: approved.transitioned.mealDate,
      mealType: approved.transitioned.mealType,
    });
    this.push.fire({
      event: 'order.approved',
      familyId: input.familyId,
      title: '大厨已开火',
      body: `${approved.transitioned.mealDate} ${
        MEAL_TYPE_LABELS[approved.transitioned.mealType]
      }已确认`,
      data: { orderId: input.orderId },
    });
    await this.notifications.broadcast(approved.records);

    return {
      orderId: input.orderId,
      status: 'APPROVED',
      approvedAt: approved.transitioned.approvedAt!.toISOString(),
      shoppingListSummary: approved.summary,
    };
  }
  // ============ O17 一键同意并开火 ============
  async fastApprove(input: {
    familyId: string;
    chefId: string;
    chefName: string;
    orderId: string;
    acceptPendingWishes?: boolean;
  }): Promise<FastApproveOrderResponse> {
    const order = await this.requireOrder(input.familyId, input.orderId);
    this.assertOrderChef(order, input.chefId);
    if (order.status !== 'OPEN' && order.status !== 'LOCKED') {
      throw new AppException(ERROR_CODES.ORDER_STATE_CONFLICT, undefined, {
        status: order.status,
      });
    }

    const acceptWishes = input.acceptPendingWishes !== false;
    const now = this.clock.now();

    const result = await this.repos.transaction(async (tx) => {
      const freshOrder =
        (await tx.mealOrders.findByIdInFamily(input.familyId, input.orderId)) ??
        order;
      // v2.4 纵深防御：本餐已外出聚餐时拒绝一键开火。
      await this.requireNotDineOut(
        tx,
        input.familyId,
        freshOrder.mealDate,
        freshOrder.mealType,
      );
      if (freshOrder.status !== 'OPEN' && freshOrder.status !== 'LOCKED') {
        throw new AppException(ERROR_CODES.ORDER_STATE_CONFLICT, undefined, {
          status: freshOrder.status,
        });
      }

      // ① 所有待审批菜品一次性转正
      const autoConfirmedItemCount = await tx.orderItems.confirmAllPending({
        familyId: input.familyId,
        orderId: input.orderId,
        decidedBy: input.chefId,
        decidedAt: now,
      });

      // ② 可选的「顺带答应全部待回复心愿菜」
      let wishRequests = freshOrder.wishRequests;
      let autoAcceptedWishCount = 0;
      if (acceptWishes) {
        const repliedAt = now.toISOString();
        wishRequests = freshOrder.wishRequests.map((wish) => {
          if (wish.status !== 'PENDING') return wish;
          autoAcceptedWishCount += 1;
          return {
            ...wish,
            status: 'ACCEPTED' as const,
            replyNote: null,
            repliedBy: input.chefId,
            repliedAt,
          };
        });
        if (autoAcceptedWishCount > 0) {
          await tx.mealOrders.updateMetadataAndWishes(
            input.familyId,
            input.orderId,
            { wishRequests },
          );
        }
      }

      // ③ 至少要有可做的内容（菜品或已答应的心愿菜）
      const activeItemCount = await tx.orderItems.countActive(input.orderId);
      const acceptedWishCount = wishRequests.filter(
        (w) => w.status === 'ACCEPTED',
      ).length;
      if (activeItemCount + acceptedWishCount === 0) {
        throw new AppException(ERROR_CODES.ORDER_NO_CONFIRMED_ITEMS);
      }

      // ④ CAS：OPEN / LOCKED → APPROVED
      const transitioned = await tx.mealOrders.transition(
        input.familyId,
        input.orderId,
        {
          from: freshOrder.status,
          to: 'APPROVED',
          version: freshOrder.version,
          lockedBy: freshOrder.lockedBy ?? input.chefId,
          lockedAt: freshOrder.lockedAt ?? now,
          approvedAt: now,
        },
      );
      if (!transitioned) {
        throw new AppException(ERROR_CODES.ORDER_STATE_CONFLICT);
      }

      // ⑤ 复用合并引擎刷新采购清单
      const rows = await this.buildMergeRows(tx, input.familyId, input.orderId);
      const merged = this.merge.merge(rows);
      const existing = await tx.shoppingList.listForOrder(input.orderId);
      const inserts = this.merge.buildRegeneratedItems({
        orderId: input.orderId,
        familyId: input.familyId,
        merged,
        existing,
      });
      await tx.shoppingList.deleteAutoForOrder(input.orderId);
      const autoOnly = inserts.filter((r) => !r.isManual);
      await tx.shoppingList.createMany(autoOnly);

      // 与 O8 一致：按菜品配料合并结果统计分类计数（手动项不计入）；
      // isPantryStaple 的覆盖值只影响展示分组，不影响分类归属。
      const summary = { MAIN: 0, AUXILIARY: 0, SEASONING: 0 };
      for (const item of merged) summary[item.category] += 1;
      const records = await this.notifications.record(
        tx,
        await this.buildMembersNotificationRows(tx, {
          familyId: input.familyId,
          type: 'ORDER_APPROVED',
          title: '大厨已开火',
          body: `${transitioned.mealDate} 的饭菜已经开火，等开饭吧`,
          order: transitioned,
          excludeUserId: input.chefId,
        }),
      );
      return {
        transitioned,
        summary,
        autoConfirmedItemCount,
        autoAcceptedWishCount,
        records,
      };
    });

    this.realtime.orderApproved(input.familyId, {
      orderId: input.orderId,
      mealDate: result.transitioned.mealDate,
      mealType: result.transitioned.mealType,
    });
    this.push.fire({
      event: 'order.approved',
      familyId: input.familyId,
      title: '大厨已一键开火',
      body: `${result.transitioned.mealDate} ${
        MEAL_TYPE_LABELS[result.transitioned.mealType]
      }已确认`,
      data: { orderId: input.orderId },
    });
    await this.notifications.broadcast(result.records);

    return {
      orderId: input.orderId,
      status: 'APPROVED',
      approvedAt: result.transitioned.approvedAt!.toISOString(),
      autoConfirmedItemCount: result.autoConfirmedItemCount,
      autoAcceptedWishCount: result.autoAcceptedWishCount,
      shoppingListSummary: result.summary,
      order: this.toMealOrderDto(
        await this.buildDetail(input.familyId, result.transitioned),
      ),
    };
  }

  // ============ O9 解锁 ============
  async unlock(input: {
    familyId: string;
    chefId: string;
    chefName: string;
    orderId: string;
  }): Promise<MealOrder> {
    const order = await this.requireOrder(input.familyId, input.orderId);
    this.assertOrderChef(order, input.chefId);
    if (order.status !== 'LOCKED') {
      throw new AppException(ERROR_CODES.ORDER_STATE_CONFLICT, undefined, {
        status: order.status,
      });
    }
    const unlocked = await this.repos.mealOrders.transition(
      input.familyId,
      input.orderId,
      {
        from: 'LOCKED',
        to: 'OPEN',
        version: order.version,
        lockedBy: null,
        lockedAt: null,
      },
    );
    if (!unlocked) throw new AppException(ERROR_CODES.ORDER_STATE_CONFLICT);

    this.realtime.orderUnlocked(input.familyId, {
      orderId: input.orderId,
      byName: input.chefName,
    });
    return this.toMealOrderDto(await this.buildDetail(input.familyId, unlocked));
  }

  // ============ O10 完成 ============
  async complete(input: {
    familyId: string;
    chefId: string;
    chefName: string;
    orderId: string;
  }): Promise<MealOrder> {
    const order = await this.requireOrder(input.familyId, input.orderId);
    this.assertOrderChef(order, input.chefId);
    if (order.status !== 'APPROVED') {
      throw new AppException(ERROR_CODES.ORDER_STATE_CONFLICT, undefined, {
        status: order.status,
      });
    }

    let dishCount = 0;
    const completeResult = await this.repos.transaction(async (tx) => {
      const transitioned = await tx.mealOrders.transition(
        input.familyId,
        input.orderId,
        {
          from: 'APPROVED',
          to: 'COMPLETED',
          version: order.version,
          completedAt: this.clock.now(),
        },
      );
      if (!transitioned) throw new AppException(ERROR_CODES.ORDER_STATE_CONFLICT);

      // 对 CONFIRMED/ADJUSTED 菜品累加成功次数（含 WANT_TO_TRY 心愿菜）。
      const items = await tx.orderItems.listForOrder(input.orderId);
      const cooked = items.filter(
        (i) => i.status === 'CONFIRMED' || i.status === 'ADJUSTED',
      );
      for (const item of cooked) {
        await tx.dishes.incrementCookCount(input.familyId, item.dishId);
      }
      dishCount = cooked.length;
      const records = await this.notifications.record(
        tx,
        await this.buildMembersNotificationRows(tx, {
          familyId: input.familyId,
          type: 'ORDER_COMPLETED',
          title: '开饭啦！',
          body: `${input.chefName} 已做好 ${transitioned.mealDate} 的饭菜，快来用餐并给菜品打分吧`,
          order: transitioned,
          excludeUserId: input.chefId,
        }),
      );
      return { transitioned, records };
    });
    const completed = completeResult.transitioned;

    // v1.5（Item #8）：大厨出锅 → 家庭房间广播 + 离线推送，提醒食客来吃饭并打分。
    this.realtime.orderCompleted(input.familyId, {
      orderId: input.orderId,
      mealDate: completed.mealDate,
      mealType: completed.mealType,
      chefName: input.chefName,
      dishCount,
    });
    this.push.fire({
      event: 'order.completed',
      familyId: input.familyId,
      title: '开饭啦！大厨已做好',
      body: `${completed.mealDate} ${MEAL_TYPE_LABELS[completed.mealType]}已全部出锅，快来用餐并给菜品打分吧`,
      data: {
        orderId: input.orderId,
        mealDate: completed.mealDate,
        mealType: completed.mealType,
      },
    });
    await this.notifications.broadcast(completeResult.records);

    return this.toMealOrderDto(await this.buildDetail(input.familyId, completed));
  }

  // ============ O11 采购清单 ============
  async shoppingList(
    familyId: string,
    orderId: string,
  ): Promise<ShoppingListResponse> {
    await this.requireOrder(familyId, orderId);
    const rows = await this.repos.shoppingList.listForOrder(orderId);
    return this.toShoppingResponse(orderId, rows);
  }

  // ============ O12 勾选已买 / 常备调料分组 ============
  async toggleShoppingItem(input: {
    familyId: string;
    orderId: string;
    itemId: string;
    isBought?: boolean;
    isPantryStaple?: boolean;
  }): Promise<ShoppingListItem> {
    await this.requireOrder(input.familyId, input.orderId);
    if (input.isBought === undefined && input.isPantryStaple === undefined) {
      throw new AppException(
        ERROR_CODES.VALIDATION_FAILED,
        '至少需要更新已买状态或常备调料分组',
      );
    }
    const updated = await this.repos.shoppingList.updateItem(
      input.familyId,
      input.orderId,
      input.itemId,
      {
        ...(input.isBought !== undefined ? { isBought: input.isBought } : {}),
        ...(input.isPantryStaple !== undefined
          ? { isPantryStaple: input.isPantryStaple }
          : {}),
      },
    );
    if (!updated) throw new AppException(ERROR_CODES.VALIDATION_FAILED, '采购项不存在');

    this.realtime.shoppingItemBought(input.familyId, {
      orderId: input.orderId,
      itemId: input.itemId,
      isBought: updated.isBought,
      isPantryStaple: updated.isPantryStaple,
    });
    return this.toShoppingDto(updated);
  }

  // ============ O13 手动增补 ============
  async addManualItem(input: {
    familyId: string;
    orderId: string;
    body: AddManualShoppingItemRequest;
  }): Promise<ShoppingListItem> {
    await this.requireOrder(input.familyId, input.orderId);
    const nameNormalized = normalizeIngredientName(input.body.name);
    const created = await this.repos.shoppingList.create({
      orderId: input.orderId,
      familyId: input.familyId,
      nameNormalized: nameNormalized || input.body.name.trim(),
      displayText: input.body.displayText,
      displayParts: [{ text: input.body.displayText }],
      totalAmount: null,
      unit: null,
      unitGroup: 'OTHER',
      category: input.body.category,
      isPantryStaple: input.body.isPantryStaple,
      isManual: true,
      sources: [],
      isBought: false,
    });
    return this.toShoppingDto(created);
  }

  // ============ O14 食客夸菜 / 大厨复盘 ============
  async createReview(input: {
    familyId: string;
    userId: string;
    userName: string;
    orderId: string;
    body: CreateCookingReviewRequest;
  }): Promise<{ id: string; dishId: string; createdAt: string }> {
    const order = await this.requireOrder(input.familyId, input.orderId);
    if (order.status === 'CANCELLED') {
      throw new AppException(ERROR_CODES.ORDER_STATE_CONFLICT, undefined, {
        status: order.status,
      });
    }
    const dish = await this.repos.dishes.findByIdInFamily(
      input.familyId,
      input.body.dishId,
    );
    if (!dish) throw new AppException(ERROR_CODES.DISH_NOT_FOUND);

    const rating: ReviewRating | null = input.body.rating ?? null;

    // v1.5：食客三档评价只允许在菜已出锅（APPROVED）或已完结（COMPLETED）后提交；
    // 大厨不传 rating 的私房复盘（NOTE）沿用旧规则，不在此受限。
    if (rating !== null && order.status !== 'APPROVED' && order.status !== 'COMPLETED') {
      throw new AppException(ERROR_CODES.ORDER_STATE_CONFLICT, undefined, {
        status: order.status,
      });
    }
    // v1.5：同一订单同一道菜同一食客只能评一次（E4010）。
    if (
      rating !== null &&
      (await this.repos.cookingReviews.hasRating({
        orderId: input.orderId,
        dishId: input.body.dishId,
        authorId: input.userId,
      }))
    ) {
      throw new AppException(ERROR_CODES.ORDER_ITEM_ALREADY_RATED, undefined, {
        orderId: input.orderId,
        dishId: input.body.dishId,
      });
    }

    // 三档评价默认映射：优 → LIKE（计入 likeCount），良/中 → NOTE。
    // 调用方显式传 reaction 时按传入值，但 EXCELLENT 始终计入点赞统计。
    const reaction =
      input.body.reaction ??
      (rating === 'EXCELLENT' ? 'LIKE' : 'NOTE');
    const quickTags = normalizeQuickTags(input.body.quickTags);
    const finalContent =
      input.body.content?.trim() ||
      (quickTags.length > 0
        ? quickTags.join(' · ')
        : rating !== null
          ? REVIEW_RATING_LABELS[rating]
          : DEFAULT_LIKE_CONTENT);

    // 只有菜谱作者本人（大厨）的复盘才回写菜品心得；食客夸菜/评价不污染大厨笔记。
    const isDishOwner = dish.createdBy === input.userId;
    const appendDishNote = isDishOwner && rating === null;

    let review: CookingReviewRecord;
    try {
      review = await this.repos.transaction(async (tx) => {
        const created = await tx.cookingReviews.create({
          familyId: input.familyId,
          dishId: input.body.dishId,
          orderId: input.orderId,
          authorId: input.userId,
          content: finalContent,
          reaction,
          quickTags,
          rating,
        });
        if (appendDishNote) {
          await tx.dishes.appendNote(
            input.familyId,
            input.body.dishId,
            `【复盘】${finalContent}`,
          );
        }
        return created;
      });
    } catch (err) {
      // 并发双击：部分唯一索引 uq_order_dish_author_rating 兜底 → E4010。
      if (rating !== null && isUniqueReviewRatingConflict(err)) {
        throw new AppException(ERROR_CODES.ORDER_ITEM_ALREADY_RATED, undefined, {
          orderId: input.orderId,
          dishId: input.body.dishId,
        });
      }
      throw err;
    }

    this.realtime.orderReviewAdded(input.familyId, {
      orderId: input.orderId,
      dishId: dish.id,
      dishName: dish.name,
      authorName: input.userName,
      reaction,
      ...(rating !== null ? { rating } : {}),
    });
    // 食客夸了大厨的菜 → 额外推送给大厨
    if (!isDishOwner) {
      this.push.fire({
        event: 'order.review.added',
        familyId: input.familyId,
        title: rating !== null ? '家人给菜品打了分' : '家人夸你的菜啦',
        body: `${input.userName} 点评了「${dish.name}」：${finalContent}`,
        data: { orderId: input.orderId, dishId: dish.id },
      });
      const chefRecipient = order.chefUserId ?? dish.createdBy;
      if (chefRecipient && chefRecipient !== input.userId) {
        await this.notifyAndBroadcast([
          {
            familyId: input.familyId,
            recipientUserId: chefRecipient,
            type: 'ORDER_REVIEW_ADDED',
            title: rating !== null ? '家人给菜品打了分' : '家人夸你的菜啦',
            body: `${input.userName} 点评了「${dish.name}」：${finalContent}`,
            orderId: input.orderId,
            mealDate: order.mealDate,
            mealType: order.mealType,
          },
        ]);
      }
    }

    return {
      id: review.id,
      dishId: review.dishId,
      createdAt: review.createdAt.toISOString(),
    };
  }

  // ============ O15 取消订单（CHEF） ============
  async cancel(input: {
    familyId: string;
    orderId: string;
    chefId: string;
    chefName: string;
    reason?: string;
  }): Promise<MealOrder> {
    const order = await this.requireOrder(input.familyId, input.orderId);
    this.assertOrderChef(order, input.chefId);
    if (
      order.status !== 'OPEN' &&
      order.status !== 'LOCKED' &&
      order.status !== 'APPROVED'
    ) {
      throw new AppException(ERROR_CODES.ORDER_CANCEL_NOT_ALLOWED, undefined, {
        status: order.status,
      });
    }

    const result = await this.repos.transaction((tx) =>
      this.cancelWithinTx(tx, {
        familyId: input.familyId,
        order,
        chefId: input.chefId,
        chefName: input.chefName,
        reason: input.reason,
      }),
    );
    const cancelled = result.order;
    // 采购清单保留（历史可查），不做物理删除；取消释放餐次槽位（uq 谓词为 status<>'CANCELLED'）
    this.realtime.orderCancelled(input.familyId, {
      orderId: input.orderId,
      byName: input.chefName,
      reason: cancelled.cancelReason,
    });
    this.push.fire({
      event: 'order.cancelled',
      familyId: input.familyId,
      title: '订单已取消',
      body: `${input.chefName} 取消了 ${cancelled.mealDate} 的订单`,
      data: { orderId: input.orderId },
    });
    await this.notifications.broadcast(result.records);
    return this.toMealOrderDto(await this.buildDetail(input.familyId, cancelled));
  }

  /**
   * v2.4：事务内取消订单（O15 与 O23 外出取消共用）。
   *
   * 只做状态 CAS + 通知落库，**不**广播；调用方在事务提交后统一广播，
   * 避免回滚时已发出的事件无法撤回。
   */
  async cancelWithinTx(
    tx: Repositories,
    input: {
      familyId: string;
      order: MealOrderRecord;
      chefId: string;
      chefName: string;
      reason?: string;
    },
  ): Promise<{ order: MealOrderRecord; records: NotificationRecord[] }> {
    const now = this.clock.now();
    const cancelled = await tx.mealOrders.transition(
      input.familyId,
      input.order.id,
      {
        from: input.order.status,
        to: 'CANCELLED',
        version: input.order.version,
        cancelledBy: input.chefId,
        cancelledAt: now,
        cancelReason: input.reason?.trim() || null,
      },
    );
    if (!cancelled) {
      throw new AppException(ERROR_CODES.ORDER_STATE_CONFLICT);
    }
    const members = await tx.familyMembers.listActive(input.familyId);
    const rows: NewNotification[] = members
      .filter((m) => m.membership.userId !== input.chefId)
      .map((m) => ({
        familyId: input.familyId,
        recipientUserId: m.membership.userId,
        type: 'ORDER_CANCELLED',
        title: '订单已取消',
        body: `${input.chefName} 取消了 ${cancelled.mealDate} 的订单${
          cancelled.cancelReason ? `：${cancelled.cancelReason}` : ''
        }`,
        orderId: cancelled.id,
        mealDate: cancelled.mealDate,
        mealType: cancelled.mealType,
      }));
    const records = await this.notifications.record(tx, rows);
    return { order: cancelled, records };
  }

  // ============ O16 大厨回复心愿菜（CHEF） ============
  async replyWish(input: {
    familyId: string;
    chefId: string;
    chefName: string;
    orderId: string;
    wishId: string;
    body: ReplyOrderWishRequest;
  }): Promise<MealOrder> {
    const order = await this.requireOrder(input.familyId, input.orderId);
    this.assertOrderChef(order, input.chefId);
    if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
      throw new AppException(ERROR_CODES.ORDER_STATE_CONFLICT, undefined, {
        status: order.status,
      });
    }

    const target = order.wishRequests.find((w) => w.id === input.wishId);
    if (!target) {
      throw new AppException(ERROR_CODES.ORDER_WISH_NOT_FOUND);
    }

    const now = this.clock.now();
    const replyNote = input.body.replyNote?.trim() || null;

    const updated = await this.repos.transaction(async (tx) => {
      // 事务内重读，避免覆盖并发追加的其他心愿菜。
      const fresh =
        (await tx.mealOrders.findByIdInFamily(input.familyId, input.orderId)) ??
        order;
      const idx = fresh.wishRequests.findIndex((w) => w.id === input.wishId);
      if (idx === -1) {
        throw new AppException(ERROR_CODES.ORDER_WISH_NOT_FOUND);
      }
      const wishRequests = fresh.wishRequests.map((w, i) =>
        i === idx
          ? {
              ...w,
              status: input.body.status,
              replyNote,
              repliedBy: input.chefId,
              repliedAt: now.toISOString(),
            }
          : w,
      );
      const row = await tx.mealOrders.updateMetadataAndWishes(
        input.familyId,
        input.orderId,
        { wishRequests },
      );
      if (!row) {
        throw new AppException(ERROR_CODES.ORDER_WISH_NOT_FOUND);
      }
      const repliedWish = wishRequests[idx]!;
      const records =
        repliedWish.requesterId !== input.chefId
          ? await this.notifications.record(tx, [
              {
                familyId: input.familyId,
                recipientUserId: repliedWish.requesterId,
                type: 'ORDER_WISH_REPLIED',
                title:
                  input.body.status === 'ACCEPTED'
                    ? '大厨记下你的心愿啦'
                    : '大厨回复了心愿菜',
                body: `${input.chefName} 回复了「${repliedWish.dishName}」${
                  replyNote ? `：${replyNote}` : ''
                }`,
                orderId: input.orderId,
                mealDate: row.mealDate,
                mealType: row.mealType,
              },
            ])
          : [];
      return { row, wish: repliedWish, records };
    });

    this.realtime.orderWishReplied(input.familyId, {
      orderId: input.orderId,
      wishId: updated.wish.id,
      dishName: updated.wish.dishName,
      status: input.body.status,
      byChefName: input.chefName,
      replyNote: updated.wish.replyNote,
    });
    this.push.fire({
      event: 'order.wish.replied',
      familyId: input.familyId,
      title:
        input.body.status === 'ACCEPTED' ? '大厨记下你的心愿啦' : '大厨回复了心愿菜',
      body: `${input.chefName} 回复了「${updated.wish.dishName}」`,
      data: { orderId: input.orderId, wishId: updated.wish.id },
    });
    await this.notifications.broadcast(updated.records);

    return this.toMealOrderDto(
      await this.buildDetail(input.familyId, updated.row),
    );
  }

  // ============ 内部 ============
  /**
   * v1.5（Item #7）：15 天未评价 → 系统补写默认好评（幂等）。
   *
   * 对给定的已加载订单，仅处理 `COMPLETED` 且 `completedAt` 距今已满
   * `AUTO_REVIEW_DAYS`（15 天）的订单；对 `CONFIRMED | ADJUSTED` 明细逐条补齐
   * 尚不存在三档评价的 `(orderId, dishId, requesterId)`。
   *
   * 单测里 `h.clock.advanceDays(15)` 后立即读列表/详情即可看到物化结果；
   * 并发双击由 `uq_order_dish_author_rating` 或 `hasRating` 前置检查兜底，不会重复。
   */
  private async ensureAutoDefaultReviews(
    familyId: string,
    orders: MealOrderRecord[],
  ): Promise<number> {
    const now = this.clock.now();
    const thresholdMs = AUTO_REVIEW_DAYS * 24 * 60 * 60 * 1000;
    const due = orders.filter(
      (order) =>
        order.status === 'COMPLETED' &&
        order.completedAt !== null &&
        now.getTime() - order.completedAt.getTime() >= thresholdMs,
    );
    if (due.length === 0) return 0;

    const items = await this.repos.orderItems.listForOrders(
      due.map((o) => o.id),
    );
    const itemsByOrder = new Map<string, OrderItemRecord[]>();
    for (const item of items) {
      if (item.status !== 'CONFIRMED' && item.status !== 'ADJUSTED') continue;
      const bucket = itemsByOrder.get(item.orderId) ?? [];
      bucket.push(item);
      itemsByOrder.set(item.orderId, bucket);
    }

    let createdCount = 0;
    for (const order of due) {
      const candidates = itemsByOrder.get(order.id) ?? [];
      for (const item of candidates) {
        // 幂等：已有三档评价（含自动默认）不再补写。
        if (
          await this.repos.cookingReviews.hasRating({
            orderId: order.id,
            dishId: item.dishId,
            authorId: item.requesterId,
          })
        ) {
          continue;
        }
        try {
          await this.repos.cookingReviews.create({
            familyId,
            dishId: item.dishId,
            orderId: order.id,
            authorId: item.requesterId,
            content: AUTO_DEFAULT_REVIEW_CONTENT,
            reaction: 'LIKE',
            quickTags: [],
            rating: 'EXCELLENT',
            isAutoDefault: true,
          });
          createdCount += 1;
        } catch (err) {
          // 并发扫描撞上部分唯一索引 → 已有他人写入，视为幂等成功。
          if (!isUniqueReviewRatingConflict(err)) throw err;
        }
      }
    }
    return createdCount;
  }

  /**
   * v1.5：对外暴露的按需扫描入口（定时任务/管理端点可调用）。
   *
   * 与 O1 默认只看当天不同，这里扫描本家庭全部已完结单（截至本地当天）。
   * @returns 本次补写的默认好评条数。
   */
  async sweepAutoDefaultReviews(familyId: string): Promise<number> {
    const today = toShanghaiSnapshot(this.clock.now()).today;
    const completed = await this.repos.mealOrders.list(familyId, {
      toDate: today,
      status: 'COMPLETED',
    });
    const thresholdMs = AUTO_REVIEW_DAYS * 24 * 60 * 60 * 1000;
    const now = this.clock.now().getTime();
    const due = completed.filter(
      (order) =>
        order.status === 'COMPLETED' &&
        order.completedAt !== null &&
        now - order.completedAt.getTime() >= thresholdMs,
    );
    if (due.length === 0) return 0;
    return this.ensureAutoDefaultReviews(familyId, due);
  }

  /**
   * v1.5：当天餐次截止 / 过去日期拦截（Item #10）。
   *
   * - `mealDate` 早于本地当天 → E4001
   * - `mealDate` 等于当天且当前分钟数已过 `MEAL_CUTOFF_TIMES[mealType]` → E4001
   *   早 10:30 / 午 14:30 / 晚 21:30（Asia/Shanghai）
   *
   * 未来日期一律放行；`mealDate` 与时刻均为客户端行为，服务端不信任入参顺序，
   * 这里只做单向比较（避免闰秒/时区差异引入的抖动）。
   */
  private assertSlotStillOpen(
    mealDate: string,
    mealType: MealOrderRecord['mealType'],
    now: Date,
  ): void {
    const { today, minutes } = toShanghaiSnapshot(now);
    if (mealDate < today) {
      throw new AppException(ERROR_CODES.ORDER_SLOT_CLOSED, undefined, {
        mealDate,
        mealType,
        reason: 'PAST_DATE',
      });
    }
    if (mealDate === today) {
      const cutoff = parseHhMm(MEAL_CUTOFF_TIMES[mealType]);
      if (!Number.isNaN(cutoff) && minutes >= cutoff) {
        throw new AppException(ERROR_CODES.ORDER_SLOT_CLOSED, undefined, {
          mealDate,
          mealType,
          reason: 'CUTOFF_PASSED',
          cutoff: MEAL_CUTOFF_TIMES[mealType],
        });
      }
    }
  }

  private async requireOrder(
    familyId: string,
    orderId: string,
  ): Promise<MealOrderRecord> {
    const order = await this.repos.mealOrders.findByIdInFamily(familyId, orderId);
    if (!order) {
      throw new AppException(ERROR_CODES.VALIDATION_FAILED, '订单不存在', {
        field: 'orderId',
      });
    }
    return order;
  }

  /**
   * 纵深防御：订单归属的厨师快照若不是当前操作人 → E2011。
   * 历史单 `chefUserId` 为 NULL 视为「未知，放行」。
   */
  private assertOrderChef(order: MealOrderRecord, chefId: string): void {
    if (order.chefUserId && order.chefUserId !== chefId) {
      throw new AppException(ERROR_CODES.FAMILY_CHEF_STATE_CONFLICT);
    }
  }

  private async buildDetail(
    familyId: string,
    order: MealOrderRecord,
    planMap?: Map<string, ServeTimePlan | null>,
  ): Promise<MealOrderDetail> {
    const [items, reviewRows] = await Promise.all([
      this.repos.orderItems.listForOrder(order.id),
      this.repos.cookingReviews.listForOrders(familyId, [order.id]),
    ]);
    // v1.8：批量补菜品封面/缩略图（防 N+1）。
    const coverMap = await this.loadDishCoverMap(
      familyId,
      items.map((item) => item.dishId),
    );
    const itemsWithCover = items.map((item) => ({
      ...item,
      dishCoverUrl: coverMap.get(item.dishId) ?? null,
    }));
    let lockedByName: string | null = null;
    if (order.lockedBy) {
      const user = await this.repos.users.findById(order.lockedBy);
      lockedByName =
        user && user.status === 'active' ? user.nickname : '已注销用户';
    }
    let chefNickname: string | null = null;
    if (order.chefUserId) {
      const chef = await this.repos.users.findById(order.chefUserId);
      chefNickname =
        chef && chef.status === 'active' ? chef.nickname : '已注销用户';
    }
    const serveTimePlan = planMap
      ? (planMap.get(order.id) ?? null)
      : ((await this.loadServeTimePlans(familyId, [order])).get(order.id) ??
        null);
    return {
      order,
      lockedByName,
      chefNickname,
      items: itemsWithCover,
      reviews: reviewRows,
      serveTimePlan,
    };
  }

  /**
   * v2.0：按日期批量读取 attendance → 计算每个订单的 serveTimePlan。
   * 同日三餐最多 1 次 `listByDate`，无 N+1。无参与者时返回 null（老数据兼容）。
   */
  private async loadServeTimePlans(
    familyId: string,
    orders: MealOrderRecord[],
  ): Promise<Map<string, ServeTimePlan | null>> {
    const result = new Map<string, ServeTimePlan | null>();
    if (orders.length === 0) return result;
    const members = await this.repos.familyMembers.listActive(familyId);
    const dates = [...new Set(orders.map((o) => o.mealDate))];
    const recordsByDate = new Map<
      string,
      Awaited<ReturnType<Repositories['mealAttendances']['listByDate']>>
    >();
    await Promise.all(
      dates.map(async (d) => {
        recordsByDate.set(
          d,
          await this.repos.mealAttendances.listByDate(familyId, d),
        );
      }),
    );
    for (const order of orders) {
      const records = recordsByDate.get(order.mealDate) ?? [];
      const plan = buildServeTimePlanForSlot(members, records, order.mealType);
      result.set(order.id, plan.participants.length > 0 ? plan : null);
    }
    return result;
  }

  /** v1.8：批量读取菜品封面并生成 dishId → coverUrl 映射。 */
  private async loadDishCoverMap(
    familyId: string,
    dishIds: string[],
  ): Promise<Map<string, string | null>> {
    const unique = [...new Set(dishIds)];
    if (unique.length === 0) return new Map();
    const dishes = await this.repos.dishes.findByIdsInFamily(familyId, unique);
    // v1.8：`DishRecord` 目前只持久化 coverUrl（上传产物同时含 thumb 文件），
    // 因此明细统一回填封面图；前端可再按需降级到缩略图。
    return new Map(dishes.map((dish) => [dish.id, dish.coverUrl ?? null]));
  }

  /** 单条明细补封面（O4/O6 返回体）。 */
  private async withDishCover<T extends OrderItemRecord>(
    familyId: string,
    item: T,
  ): Promise<T & { dishCoverUrl: string | null }> {
    const coverMap = await this.loadDishCoverMap(familyId, [item.dishId]);
    return { ...item, dishCoverUrl: coverMap.get(item.dishId) ?? null };
  }

  /** 组装采购清单合并输入：仅 CONFIRMED/ADJUSTED 明细，按份数倍增。 */
  private async buildMergeRows(
    tx: Repositories,
    familyId: string,
    orderId: string,
  ): Promise<MergeSourceRow[]> {
    const items = await tx.orderItems.listForOrder(orderId);
    const activeItems = items.filter(
      (i) => i.status === 'CONFIRMED' || i.status === 'ADJUSTED',
    );
    const rows: MergeSourceRow[] = [];
    for (const item of activeItems) {
      const ingredients = await tx.dishIngredients.listForDish(item.dishId);
      for (const ingredient of ingredients) {
        rows.push({
          dishId: item.dishId,
          dishName: item.dishName,
          quantity: item.quantity,
          displayName: ingredient.displayName,
          amount:
            ingredient.amount === null
              ? null
              : Number.parseFloat(ingredient.amount),
          unit: ingredient.unit,
          category: ingredient.category,
          isPantryStaple: ingredient.isPantryStaple,
        });
      }
    }
    void familyId;
    return rows;
  }

  private toMealOrderDto(detail: MealOrderDetail): MealOrder {
    return {
      id: detail.order.id,
      familyId: detail.order.familyId,
      mealDate: detail.order.mealDate,
      mealType: detail.order.mealType,
      status: detail.order.status,
      note: detail.order.note,
      dinersCount: detail.order.dinersCount,
      expectedServeTime: detail.order.expectedServeTime,
      serveTimePlan: detail.serveTimePlan ?? null,
      tasteTags: detail.order.tasteTags,
      wishRequests: detail.order.wishRequests,
      chefUserId: detail.order.chefUserId,
      chefNickname: detail.chefNickname,
      lockedBy: detail.order.lockedBy,
      lockedByName: detail.lockedByName,
      lockedAt: detail.order.lockedAt?.toISOString() ?? null,
      approvedAt: detail.order.approvedAt?.toISOString() ?? null,
      completedAt: detail.order.completedAt?.toISOString() ?? null,
      cancelledBy: detail.order.cancelledBy,
      cancelledAt: detail.order.cancelledAt?.toISOString() ?? null,
      cancelReason: detail.order.cancelReason,
      version: detail.order.version,
      items: detail.items.map((i) => this.toOrderItemDto(i)),
      reviews: (detail.reviews ?? []).map((r) => this.toOrderDishReviewDto(r)),
      createdAt: detail.order.createdAt.toISOString(),
      updatedAt: detail.order.updatedAt.toISOString(),
    };
  }

  /** v1.5：订单内评价 DTO（含三档 rating 与自动默认好评标记）。 */
  private toOrderDishReviewDto(row: CookingReviewWithAuthor): OrderDishReview {
    return {
      id: row.review.id,
      dishId: row.review.dishId,
      authorId: row.review.authorId,
      authorName: row.authorName ?? '已注销用户',
      reaction: row.review.reaction,
      ...(row.review.rating !== null ? { rating: row.review.rating } : {}),
      quickTags: row.review.quickTags,
      content: row.review.content,
      isAutoDefault: row.review.isAutoDefault,
      createdAt: row.review.createdAt.toISOString(),
    };
  }

  private toOrderItemDto(
    item: OrderItemRecord & {
      requesterName?: string;
      dishCoverUrl?: string | null;
    },
  ): OrderItem {
    return {
      id: item.id,
      orderId: item.orderId,
      familyId: item.familyId,
      requesterId: item.requesterId,
      requesterName: item.requesterName ?? '已注销用户',
      dishId: item.dishId,
      dishName: item.dishName,
      dishCoverUrl: item.dishCoverUrl ?? null,
      quantity: item.quantity,
      remark: item.remark,
      status: item.status,
      rejectReason: item.rejectReason,
      adjustment: (item.adjustment as OrderItemAdjustment | null) ?? null,
      decidedBy: item.decidedBy,
      decidedAt: item.decidedAt?.toISOString() ?? null,
      createdAt: item.createdAt.toISOString(),
      updatedAt: item.updatedAt.toISOString(),
    };
  }

  private toShoppingResponse(
    orderId: string,
    rows: ShoppingListRecord[],
  ): ShoppingListResponse {
    const pantryItems: ShoppingListItem[] = [];
    const grouped = new Map<string, ShoppingListItem[]>();
    for (const category of CATEGORY_ORDER) grouped.set(category, []);

    for (const row of rows) {
      const dto = this.toShoppingDto(row);
      if (row.isPantryStaple) {
        pantryItems.push(dto);
      } else {
        grouped.get(row.category)?.push(dto);
      }
    }

    const groups: ShoppingListGroup[] = CATEGORY_ORDER.map((category) => ({
      category,
      items: grouped.get(category) ?? [],
    })).filter((g) => g.items.length > 0);

    return { orderId, groups, pantryItems };
  }

  private toShoppingDto(row: ShoppingListRecord): ShoppingListItem {
    return {
      id: row.id,
      orderId: row.orderId,
      familyId: row.familyId,
      nameNormalized: row.nameNormalized,
      displayName: row.nameNormalized,
      displayText: row.displayText,
      displayParts: (row.displayParts as ShoppingListItem['displayParts']) ?? [],
      totalAmount:
        row.totalAmount === null ? null : Number.parseFloat(row.totalAmount),
      unit: row.unit,
      unitGroup: row.unitGroup,
      category: row.category,
      isPantryStaple: row.isPantryStaple,
      inPantrySection: row.isPantryStaple,
      isManual: row.isManual,
      sources: (row.sources as ShoppingListItem['sources']) ?? [],
      isBought: row.isBought,
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
