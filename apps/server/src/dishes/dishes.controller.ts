import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  CreateDishRequestSchema,
  DishListQuerySchema,
  SetDishFeaturedRequestSchema,
  UpdateDishRequestSchema,
  UuidSchema,
  type CreateDishRequest,
  type DishDetail,
  type DishListQuery,
  type DishListResponse,
  type DishReviewsResponse,
  type SetDishFeaturedRequest,
  type SetDishFeaturedResponse,
  type UpdateDishRequest,
} from '@eatzy/shared';
import { DishesService } from './dishes.service';
import { ChefGuard } from '../common/guards/chef.guard';
import { FamilyGuard } from '../common/guards/family.guard';
import { CurrentFamily } from '../common/decorators/current-family.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type {
  AuthenticatedUser,
  FamilyMembershipContext,
} from '../common/types/request-context';

@Controller('families/:familyId/dishes')
export class DishesController {
  constructor(private readonly dishes: DishesService) {}

  // D1
  @Get()
  @UseGuards(FamilyGuard)
  list(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @Query(new ZodValidationPipe(DishListQuerySchema)) query: DishListQuery,
  ): Promise<DishListResponse> {
    return this.dishes.list({
      familyId: ctx.familyId,
      viewerId: ctx.userId,
      query,
    });
  }

  // D2 —— 全员可建自己的菜
  @Post()
  @HttpCode(201)
  @UseGuards(FamilyGuard)
  create(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateDishRequestSchema))
    body: CreateDishRequest,
  ): Promise<DishDetail> {
    return this.dishes.create({
      familyId: ctx.familyId,
      userId: user.id,
      userName: user.nickname,
      body,
    });
  }

  // D8 —— 仅大厨本人名下菜品（ChefGuard + 属主校验）
  @Put(':dishId/featured')
  @HttpCode(200)
  @UseGuards(ChefGuard)
  setFeatured(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('dishId', new ZodValidationPipe(UuidSchema)) dishId: string,
    @Body(new ZodValidationPipe(SetDishFeaturedRequestSchema))
    body: SetDishFeaturedRequest,
  ): Promise<SetDishFeaturedResponse> {
    return this.dishes.setFeatured({
      familyId: ctx.familyId,
      userId: user.id,
      userName: user.nickname,
      dishId,
      body,
    });
  }

  // D3
  @Get(':dishId')
  @UseGuards(FamilyGuard)
  detail(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @Param('dishId', new ZodValidationPipe(UuidSchema)) dishId: string,
  ): Promise<DishDetail> {
    return this.dishes.detail(ctx.familyId, dishId);
  }

  // D4 —— 全员可改自己的菜（非属主 → E3003）
  @Patch(':dishId')
  @UseGuards(FamilyGuard)
  update(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('dishId', new ZodValidationPipe(UuidSchema)) dishId: string,
    @Body(new ZodValidationPipe(UpdateDishRequestSchema))
    body: UpdateDishRequest,
  ): Promise<DishDetail> {
    return this.dishes.update({
      familyId: ctx.familyId,
      userId: user.id,
      userName: user.nickname,
      dishId,
      body,
    });
  }

  // D5 —— 全员可删自己的菜（非属主 → E3003）
  @Delete(':dishId')
  @HttpCode(200)
  @UseGuards(FamilyGuard)
  remove(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('dishId', new ZodValidationPipe(UuidSchema)) dishId: string,
  ): Promise<{ deleted: true }> {
    return this.dishes.remove({
      familyId: ctx.familyId,
      userId: user.id,
      dishId,
    });
  }

  // D6 —— 家人也能看复盘
  @Get(':dishId/reviews')
  @UseGuards(FamilyGuard)
  reviews(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @Param('dishId', new ZodValidationPipe(UuidSchema)) dishId: string,
  ): Promise<DishReviewsResponse> {
    return this.dishes.reviews(ctx.familyId, dishId);
  }
}
