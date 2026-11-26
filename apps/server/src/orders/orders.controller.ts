import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  AddManualShoppingItemRequestSchema,
  CancelOrderRequestSchema,
  CreateCookingReviewRequestSchema,
  CreateOrAppendOrderRequestSchema,
  FastApproveOrderRequestSchema,
  OrderItemDecisionRequestSchema,
  OrderQuerySchema,
  ReplyOrderWishRequestSchema,
  ToggleShoppingItemRequestSchema,
  UpdateOrderItemRequestSchema,
  UpdateOrderNoteRequestSchema,
  UuidSchema,
  type AddManualShoppingItemRequest,
  type ApproveOrderResponse,
  type CancelOrderRequest,
  type CreateCookingReviewRequest,
  type CreateOrAppendOrderRequest,
  type CreateOrAppendOrderResponse,
  type FastApproveOrderRequest,
  type FastApproveOrderResponse,
  type MealOrder,
  type OrderItem,
  type OrderItemDecisionRequest,
  type OrderListResponse,
  type OrderQuery,
  type ReplyOrderWishRequest,
  type ShoppingListItem,
  type ShoppingListResponse,
  type ToggleShoppingItemRequest,
  type UpdateOrderItemRequest,
  type UpdateOrderNoteRequest,
} from '@eatzy/shared';
import { OrdersService } from './orders.service';
import { FamilyGuard } from '../common/guards/family.guard';
import { ChefGuard } from '../common/guards/chef.guard';
import { CurrentFamily } from '../common/decorators/current-family.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type {
  AuthenticatedUser,
  FamilyMembershipContext,
} from '../common/types/request-context';

@Controller('families/:familyId/orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  // O1
  @Get()
  @UseGuards(FamilyGuard)
  list(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @Query(new ZodValidationPipe(OrderQuerySchema)) query: OrderQuery,
  ): Promise<OrderListResponse> {
    return this.orders.list(ctx.familyId, query);
  }

  // O2
  @Post()
  @HttpCode(200)
  @UseGuards(FamilyGuard)
  createOrAppend(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateOrAppendOrderRequestSchema))
    body: CreateOrAppendOrderRequest,
  ): Promise<CreateOrAppendOrderResponse> {
    return this.orders.createOrAppend({
      familyId: ctx.familyId,
      userId: user.id,
      userName: user.nickname,
      body,
    });
  }

  // O3
  @Get(':orderId')
  @UseGuards(FamilyGuard)
  detail(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @Param('orderId', new ZodValidationPipe(UuidSchema)) orderId: string,
  ): Promise<MealOrder> {
    return this.orders.detail(ctx.familyId, orderId);
  }

  // O4
  @Patch(':orderId/items/:itemId')
  @UseGuards(FamilyGuard)
  updateItem(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', new ZodValidationPipe(UuidSchema)) orderId: string,
    @Param('itemId', new ZodValidationPipe(UuidSchema)) itemId: string,
    @Body(new ZodValidationPipe(UpdateOrderItemRequestSchema))
    body: UpdateOrderItemRequest,
  ): Promise<OrderItem> {
    return this.orders.updateItem({
      familyId: ctx.familyId,
      userId: user.id,
      orderId,
      itemId,
      body,
    });
  }

  // O5
  @Delete(':orderId/items/:itemId')
  @HttpCode(200)
  @UseGuards(FamilyGuard)
  removeItem(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', new ZodValidationPipe(UuidSchema)) orderId: string,
    @Param('itemId', new ZodValidationPipe(UuidSchema)) itemId: string,
  ): Promise<{ removed: true; orderCancelled: boolean }> {
    return this.orders.removeItem({
      familyId: ctx.familyId,
      userId: user.id,
      orderId,
      itemId,
    });
  }

  // O6
  @Post(':orderId/items/:itemId/decision')
  @HttpCode(200)
  @UseGuards(ChefGuard)
  decideItem(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', new ZodValidationPipe(UuidSchema)) orderId: string,
    @Param('itemId', new ZodValidationPipe(UuidSchema)) itemId: string,
    @Body(new ZodValidationPipe(OrderItemDecisionRequestSchema))
    body: OrderItemDecisionRequest,
  ): Promise<OrderItem> {
    return this.orders.decideItem({
      familyId: ctx.familyId,
      chefId: user.id,
      chefName: user.nickname,
      orderId,
      itemId,
      body,
    });
  }

  // O7
  @Post(':orderId/lock')
  @HttpCode(200)
  @UseGuards(ChefGuard)
  lock(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', new ZodValidationPipe(UuidSchema)) orderId: string,
  ): Promise<MealOrder> {
    return this.orders.lock({
      familyId: ctx.familyId,
      chefId: user.id,
      chefName: user.nickname,
      orderId,
    });
  }

  // O8
  @Post(':orderId/approve')
  @HttpCode(200)
  @UseGuards(ChefGuard)
  approve(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', new ZodValidationPipe(UuidSchema)) orderId: string,
  ): Promise<ApproveOrderResponse> {
    return this.orders.approve({
      familyId: ctx.familyId,
      chefId: user.id,
      orderId,
    });
  }

  // O9
  @Post(':orderId/unlock')
  @HttpCode(200)
  @UseGuards(ChefGuard)
  unlock(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', new ZodValidationPipe(UuidSchema)) orderId: string,
  ): Promise<MealOrder> {
    return this.orders.unlock({
      familyId: ctx.familyId,
      chefId: user.id,
      chefName: user.nickname,
      orderId,
    });
  }

  // O10
  @Post(':orderId/complete')
  @HttpCode(200)
  @UseGuards(ChefGuard)
  complete(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', new ZodValidationPipe(UuidSchema)) orderId: string,
  ): Promise<MealOrder> {
    return this.orders.complete({
      familyId: ctx.familyId,
      chefId: user.id,
      chefName: user.nickname,
      orderId,
    });
  }

  // O11
  @Get(':orderId/shopping-list')
  @UseGuards(FamilyGuard)
  shoppingList(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @Param('orderId', new ZodValidationPipe(UuidSchema)) orderId: string,
  ): Promise<ShoppingListResponse> {
    return this.orders.shoppingList(ctx.familyId, orderId);
  }

  // O12 —— 勾选已买 / 常备调料分组切换
  @Patch(':orderId/shopping-list/items/:itemId')
  @UseGuards(ChefGuard)
  toggleShoppingItem(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @Param('orderId', new ZodValidationPipe(UuidSchema)) orderId: string,
    @Param('itemId', new ZodValidationPipe(UuidSchema)) itemId: string,
    @Body(new ZodValidationPipe(ToggleShoppingItemRequestSchema))
    body: ToggleShoppingItemRequest,
  ): Promise<ShoppingListItem> {
    return this.orders.toggleShoppingItem({
      familyId: ctx.familyId,
      orderId,
      itemId,
      isBought: body.isBought,
      isPantryStaple: body.isPantryStaple,
    });
  }

  // O13
  @Post(':orderId/shopping-list/items')
  @HttpCode(201)
  @UseGuards(ChefGuard)
  addManualItem(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @Param('orderId', new ZodValidationPipe(UuidSchema)) orderId: string,
    @Body(new ZodValidationPipe(AddManualShoppingItemRequestSchema))
    body: AddManualShoppingItemRequest,
  ): Promise<ShoppingListItem> {
    return this.orders.addManualItem({ familyId: ctx.familyId, orderId, body });
  }

  // O14 —— 食客夸菜 / 大厨复盘（同一家庭任何活跃成员都可写）
  @Post(':orderId/reviews')
  @HttpCode(201)
  @UseGuards(FamilyGuard)
  createReview(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', new ZodValidationPipe(UuidSchema)) orderId: string,
    @Body(new ZodValidationPipe(CreateCookingReviewRequestSchema))
    body: CreateCookingReviewRequest,
  ): Promise<{ id: string; dishId: string; createdAt: string }> {
    return this.orders.createReview({
      familyId: ctx.familyId,
      userId: user.id,
      userName: user.nickname,
      orderId,
      body,
    });
  }

  // O16 —— 大厨回复心愿菜（ACCEPTED / DECLINED）
  @Post(':orderId/wishes/:wishId/reply')
  @HttpCode(200)
  @UseGuards(ChefGuard)
  replyWish(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', new ZodValidationPipe(UuidSchema)) orderId: string,
    @Param('wishId', new ZodValidationPipe(UuidSchema)) wishId: string,
    @Body(new ZodValidationPipe(ReplyOrderWishRequestSchema))
    body: ReplyOrderWishRequest,
  ): Promise<MealOrder> {
    return this.orders.replyWish({
      familyId: ctx.familyId,
      chefId: user.id,
      chefName: user.nickname,
      orderId,
      wishId,
      body,
    });
  }

  // O15 —— 取消未完结订单（OPEN / LOCKED / APPROVED）
  @Post(':orderId/cancel')
  @HttpCode(200)
  @UseGuards(ChefGuard)
  cancel(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', new ZodValidationPipe(UuidSchema)) orderId: string,
    @Body(new ZodValidationPipe(CancelOrderRequestSchema))
    body: CancelOrderRequest,
  ): Promise<MealOrder> {
    return this.orders.cancel({
      familyId: ctx.familyId,
      orderId,
      chefId: user.id,
      chefName: user.nickname,
      reason: body.reason,
    });
  }

  // O17 —— 一键同意并开火（可空 body；默认顺带答应待回复心愿菜）
  @Post(':orderId/fast-approve')
  @HttpCode(200)
  @UseGuards(ChefGuard)
  fastApprove(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', new ZodValidationPipe(UuidSchema)) orderId: string,
    @Body(new ZodValidationPipe(FastApproveOrderRequestSchema.default({})))
    body: FastApproveOrderRequest,
  ): Promise<FastApproveOrderResponse> {
    return this.orders.fastApprove({
      familyId: ctx.familyId,
      chefId: user.id,
      chefName: user.nickname,
      orderId,
      acceptPendingWishes: body.acceptPendingWishes,
    });
  }

  // O21 —— 卡片内修改订单留言（v2.0.1；仅 OPEN 且未过截单可改，传空清空）
  @Patch(':orderId/note')
  @UseGuards(FamilyGuard)
  updateNote(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', new ZodValidationPipe(UuidSchema)) orderId: string,
    @Body(new ZodValidationPipe(UpdateOrderNoteRequestSchema))
    body: UpdateOrderNoteRequest,
  ): Promise<MealOrder> {
    return this.orders.updateNote({
      familyId: ctx.familyId,
      userId: user.id,
      orderId,
      body,
    });
  }
}
