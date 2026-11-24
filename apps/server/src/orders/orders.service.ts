import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  ERROR_CODES,
  type AddManualShoppingItemRequest,
  type ApproveOrderResponse,
  type CreateCookingReviewRequest,
  type CreateOrAppendOrderRequest,
  type CreateOrAppendOrderResponse,
  type MealOrder,
  type OrderItem,
  type OrderItemAdjustment,
  type OrderItemDecisionRequest,
  type OrderListResponse,
  type OrderQuery,
  type ShoppingListGroup,
  type ShoppingListItem,
  type ShoppingListResponse,
  type UpdateOrderItemRequest,
} from '@eatzy/shared';
import { AppException } from '../common/app-exception';
import { CLOCK, type Clock } from '../common/clock';
import {
  REPOSITORIES,
  type MealOrderDetail,
  type MealOrderRecord,
  type OrderItemRecord,
  type Repositories,
  type ShoppingListRecord,
} from '../db/repositories/ports';
import { isUniqueSlotConflict } from '../db/repositories/drizzle-repositories';
import {
  IngredientMergeService,
  type MergeSourceRow,
} from '../ingredients/ingredient-merge.service';
import { normalizeIngredientName } from '../ingredients/ingredient-normalizer';
import { RealtimeService } from '../realtime/realtime.service';
import { PushDispatcherService } from '../realtime/push-dispatcher.service';

const CATEGORY_ORDER = ['MAIN', 'AUXILIARY', 'SEASONING'] as const;

/**
 * 点单双状态机 + 并发拼单 + 采购清单 + 复盘（O1-O14）。
 *
 * 并发原则（docs/03 §5）：所有状态迁移都是「带前态条件的 UPDATE + 影响行数
 * 检查」；订单槽位靠部分唯一索引兜底，败者捕获 23505 后转为追加。
 */
@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    @Inject(REPOSITORIES) private readonly repos: Repositories,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly merge: IngredientMergeService,
    private readonly realtime: RealtimeService,
    private readonly push: PushDispatcherService,
  ) {}

  // ============ O1 查餐次订单 ============
  async list(familyId: string, query: OrderQuery): Promise<OrderListResponse> {
    const orders = await this.repos.mealOrders.list(familyId, {
      date: query.date,
      mealType: query.mealType,
    });
    const details = await Promise.all(
      orders.map((order) => this.buildDetail(familyId, order)),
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

    // 事务外先取当前厨师做友好校验（不是安全边界，事务内会重做）。
    const chefSnapshot = await this.repos.familyMembers.findActiveChef(
      familyId,
    );
    if (!chefSnapshot) {
      throw new AppException(ERROR_CODES.FAMILY_CHEF_STATE_CONFLICT);
    }
    const snapshotChefId = chefSnapshot.membership.userId;

    // 校验每个菜品属于本家庭、未删除，且归属当前厨师；快照菜名。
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
          quantity: item.quantity,
          remark: item.remark ?? null,
        };
      }),
    );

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
        order: existing,
      });
    }

    let result: {
      order: MealOrderRecord;
      items: OrderItemRecord[];
      appended: boolean;
    };
    try {
      result = await this.repos.transaction(async (tx) => {
        // 事务内锁当前厨师并重做归属校验（安全边界，见 docs/05 §3.1.4）
        const chef = await this.requireLockedChef(tx, familyId);
        await this.assertDishesOwnedBy(tx, familyId, body.items, chef);
        const order = await tx.mealOrders.create({
          familyId,
          mealDate: body.mealDate,
          mealType: body.mealType,
          note: body.note ?? null,
          chefUserId: chef,
        });
        const items = await tx.orderItems.createMany(
          dishSnapshots.map((d) => ({
            orderId: order.id,
            familyId,
            requesterId: userId,
            ...d,
          })),
        );
        return { order, items, appended: false };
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
        order: raced,
      });
    }

    return this.finishSubmission(input.userName, familyId, result);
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
    order: MealOrderRecord;
  }): Promise<CreateOrAppendOrderResponse> {
    const { familyId, userId, body, dishSnapshots } = input;
    if (input.order.status === 'COMPLETED') {
      throw new AppException(ERROR_CODES.ORDER_SLOT_CLOSED);
    }
    if (input.order.status !== 'OPEN') {
      // LOCKED / APPROVED
      throw new AppException(ERROR_CODES.ORDER_LOCKED_FOR_EDIT, undefined, {
        status: input.order.status,
      });
    }

    const result = await this.repos.transaction(async (tx) => {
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
      // 原单无备注而本次带备注 → 更新
      if (body.note && !input.order.note) {
        await tx.mealOrders.updateNote(familyId, input.order.id, body.note);
      }
      const items = await tx.orderItems.createMany(
        dishSnapshots.map((d) => ({
          orderId: input.order.id,
          familyId,
          requesterId: userId,
          ...d,
        })),
      );
      return { order: input.order, items, appended: true };
    });
    return this.finishSubmission(input.userName, familyId, result);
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

  /** 提交后的统一收尾：DTO 映射 + WS 广播 + 推送。 */
  private finishSubmission(
    userName: string,
    familyId: string,
    result: {
      order: MealOrderRecord;
      items: OrderItemRecord[];
      appended: boolean;
    },
  ): CreateOrAppendOrderResponse {
    const itemsWithName = result.items.map((item) => ({
      ...this.toOrderItemDto(item),
      requesterName: userName,
    }));

    this.realtime.orderSubmitted(familyId, {
      orderId: result.order.id,
      mealDate: result.order.mealDate,
      mealType: result.order.mealType,
      requesterName: userName,
      count: result.items.length,
    });
    this.push.fire({
      event: 'order.submitted',
      familyId,
      title: '有新的点单啦',
      body: `${userName} 点了 ${result.items.length} 道菜`,
      data: { orderId: result.order.id },
    });

    return {
      orderId: result.order.id,
      status: result.order.status,
      appendedToExisting: result.appended,
      items: itemsWithName,
    };
  }

  // ============ O3 订单详情 ============
  async detail(familyId: string, orderId: string): Promise<MealOrder> {
    const order = await this.requireOrder(familyId, orderId);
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
    return this.toOrderItemDto(updated);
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

    // 剩余 0 条明细 → 订单置 CANCELLED，释放餐次槽位。
    const remaining = await this.repos.orderItems.listForOrder(input.orderId);
    let orderCancelled = false;
    if (remaining.length === 0) {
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
        dishId = dish.id;
        dishName = dish.name;
        adjustment.newDishName = dish.name;
      }
    }

    const updated = await this.repos.orderItems.decide({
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

    return this.toOrderItemDto(updated);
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

    const locked = await this.repos.transaction(async (tx) => {
      // 事务内二次校验「零 PENDING 明细」（防另一端刚插入新明细）。
      const pending = await tx.orderItems.countPending(input.orderId);
      if (pending > 0) {
        throw new AppException(ERROR_CODES.ORDER_STATE_CONFLICT, undefined, {
          pendingCount: pending,
          hint: '仍有待审批菜品，请先处理完再锁单',
        });
      }
      return tx.mealOrders.transition(input.familyId, input.orderId, {
        from: 'OPEN',
        to: 'LOCKED',
        version: order.version,
        lockedBy: input.chefId,
        lockedAt: this.clock.now(),
      });
    });
    if (!locked) {
      throw new AppException(ERROR_CODES.ORDER_STATE_CONFLICT);
    }

    this.realtime.orderLocked(input.familyId, {
      orderId: input.orderId,
      byName: input.chefName,
    });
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
      const activeCount = await tx.orderItems.countActive(input.orderId);
      if (activeCount === 0) {
        throw new AppException(ERROR_CODES.ORDER_NO_CONFIRMED_ITEMS);
      }

      const now = this.clock.now();
      const transitioned = await tx.mealOrders.transition(
        input.familyId,
        input.orderId,
        {
          from: 'LOCKED',
          to: 'APPROVED',
          version: order.version,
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

      const summary = { MAIN: 0, AUXILIARY: 0, SEASONING: 0 };
      for (const item of merged) summary[item.category] += 1;
      return { transitioned, summary };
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
        approved.transitioned.mealType === 'DINNER' ? '晚餐' : ''
      }已确认`,
      data: { orderId: input.orderId },
    });

    return {
      orderId: input.orderId,
      status: 'APPROVED',
      approvedAt: approved.transitioned.approvedAt!.toISOString(),
      shoppingListSummary: approved.summary,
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
    orderId: string;
  }): Promise<MealOrder> {
    const order = await this.requireOrder(input.familyId, input.orderId);
    this.assertOrderChef(order, input.chefId);
    if (order.status !== 'APPROVED') {
      throw new AppException(ERROR_CODES.ORDER_STATE_CONFLICT, undefined, {
        status: order.status,
      });
    }

    const completed = await this.repos.transaction(async (tx) => {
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
      return transitioned;
    });

    this.realtime.orderCompleted(input.familyId, { orderId: input.orderId });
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

  // ============ O12 勾选已买 ============
  async toggleShoppingItem(input: {
    familyId: string;
    orderId: string;
    itemId: string;
    isBought: boolean;
  }): Promise<ShoppingListItem> {
    await this.requireOrder(input.familyId, input.orderId);
    const updated = await this.repos.shoppingList.setBought(
      input.familyId,
      input.orderId,
      input.itemId,
      input.isBought,
    );
    if (!updated) throw new AppException(ERROR_CODES.VALIDATION_FAILED, '采购项不存在');

    this.realtime.shoppingItemBought(input.familyId, {
      orderId: input.orderId,
      itemId: input.itemId,
      isBought: input.isBought,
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

  // ============ O14 写复盘 ============
  async createReview(input: {
    familyId: string;
    userId: string;
    orderId: string;
    body: CreateCookingReviewRequest;
  }): Promise<{ id: string; dishId: string; createdAt: string }> {
    await this.requireOrder(input.familyId, input.orderId);
    const dish = await this.repos.dishes.findByIdInFamily(
      input.familyId,
      input.body.dishId,
    );
    if (!dish) throw new AppException(ERROR_CODES.DISH_NOT_FOUND);

    const review = await this.repos.transaction(async (tx) => {
      const created = await tx.cookingReviews.create({
        familyId: input.familyId,
        dishId: input.body.dishId,
        orderId: input.orderId,
        authorId: input.userId,
        content: input.body.content,
      });
      // 最新复盘置顶更新到菜品心得，便于厨房模式一眼看到踩坑记录。
      await tx.dishes.appendNote(
        input.familyId,
        input.body.dishId,
        `【复盘】${input.body.content}`,
      );
      return created;
    });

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

    const now = this.clock.now();
    const cancelled = await this.repos.mealOrders.transition(
      input.familyId,
      input.orderId,
      {
        from: order.status,
        to: 'CANCELLED',
        version: order.version,
        cancelledBy: input.chefId,
        cancelledAt: now,
        cancelReason: input.reason?.trim() || null,
      },
    );
    if (!cancelled) {
      throw new AppException(ERROR_CODES.ORDER_STATE_CONFLICT);
    }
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
    return this.toMealOrderDto(await this.buildDetail(input.familyId, cancelled));
  }

  // ============ 内部 ============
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
  ): Promise<MealOrderDetail> {
    const items = await this.repos.orderItems.listForOrder(order.id);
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
    void familyId;
    return { order, lockedByName, chefNickname, items };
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
      createdAt: detail.order.createdAt.toISOString(),
      updatedAt: detail.order.updatedAt.toISOString(),
    };
  }

  private toOrderItemDto(
    item: OrderItemRecord & { requesterName?: string },
  ): OrderItem {
    return {
      id: item.id,
      orderId: item.orderId,
      familyId: item.familyId,
      requesterId: item.requesterId,
      requesterName: item.requesterName ?? '已注销用户',
      dishId: item.dishId,
      dishName: item.dishName,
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
