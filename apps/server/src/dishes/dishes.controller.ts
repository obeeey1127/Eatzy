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
  CreateDishRequestSchema,
  DishListQuerySchema,
  UpdateDishRequestSchema,
  UuidSchema,
  type CreateDishRequest,
  type DishDetail,
  type DishListQuery,
  type DishListResponse,
  type DishReviewsResponse,
  type UpdateDishRequest,
} from '@eatzy/shared';
import { DishesService } from './dishes.service';
import { FamilyGuard } from '../common/guards/family.guard';
import { ChefGuard } from '../common/guards/chef.guard';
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
    return this.dishes.list(ctx.familyId, query);
  }

  // D2
  @Post()
  @HttpCode(201)
  @UseGuards(ChefGuard)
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

  // D3
  @Get(':dishId')
  @UseGuards(FamilyGuard)
  detail(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @Param('dishId', new ZodValidationPipe(UuidSchema)) dishId: string,
  ): Promise<DishDetail> {
    return this.dishes.detail(ctx.familyId, dishId);
  }

  // D4
  @Patch(':dishId')
  @UseGuards(ChefGuard)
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

  // D5
  @Delete(':dishId')
  @HttpCode(200)
  @UseGuards(ChefGuard)
  remove(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @Param('dishId', new ZodValidationPipe(UuidSchema)) dishId: string,
  ): Promise<{ deleted: true }> {
    return this.dishes.remove({ familyId: ctx.familyId, dishId });
  }

  // D6
  @Get(':dishId/reviews')
  @UseGuards(ChefGuard)
  reviews(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @Param('dishId', new ZodValidationPipe(UuidSchema)) dishId: string,
  ): Promise<DishReviewsResponse> {
    return this.dishes.reviews(ctx.familyId, dishId);
  }
}
