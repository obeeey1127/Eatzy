import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  BulkDineOutRequestSchema,
  MealSlotSettingsQuerySchema,
  UpdateDineOutNoteRequestSchema,
  UpdateMealSlotSettingRequestSchema,
  type BulkDineOutRequest,
  type BulkDineOutResponse,
  type MealSlotSettingsQuery,
  type MealSlotSettingsResponse,
  type UpdateDineOutNoteRequest,
  type UpdateDineOutNoteResponse,
  type UpdateMealSlotSettingRequest,
  type UpdateMealSlotSettingResponse,
} from '@eatzy/shared';
import { ChefGuard } from '../common/guards/chef.guard';
import { FamilyGuard } from '../common/guards/family.guard';
import { CurrentFamily } from '../common/decorators/current-family.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type {
  AuthenticatedUser,
  FamilyMembershipContext,
} from '../common/types/request-context';
import { MealSlotsService } from './meal-slots.service';

/**
 * v2.4 餐次计划（O22–O25）。
 *
 * 路由顺序：**静态子路径必须声明在参数路由之前**。本控制器没有 `:param` 子路由，
 * 但仍先把 `bulk-dine-out` / `dine-out-note` 放在最前，防止未来加入
 * `:mealDate` 之类参数路由时被吞掉。
 */
@Controller('families/:familyId/meal-slot-settings')
export class MealSlotsController {
  constructor(private readonly mealSlots: MealSlotsService) {}

  // O24
  @Post('bulk-dine-out')
  @HttpCode(200)
  @UseGuards(ChefGuard)
  bulkDineOut(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(BulkDineOutRequestSchema))
    body: BulkDineOutRequest,
  ): Promise<BulkDineOutResponse> {
    return this.mealSlots.bulkDineOut({
      familyId: ctx.familyId,
      userId: user.id,
      userName: user.nickname,
      body,
    });
  }

  // O25
  @Patch('dine-out-note')
  @HttpCode(200)
  @UseGuards(FamilyGuard)
  updateDineOutNote(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(UpdateDineOutNoteRequestSchema))
    body: UpdateDineOutNoteRequest,
  ): Promise<UpdateDineOutNoteResponse> {
    return this.mealSlots.updateDineOutNote({
      familyId: ctx.familyId,
      userId: user.id,
      userName: user.nickname,
      body,
    });
  }

  // O22
  @Get()
  @UseGuards(FamilyGuard)
  list(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @Query(new ZodValidationPipe(MealSlotSettingsQuerySchema))
    query: MealSlotSettingsQuery,
  ): Promise<MealSlotSettingsResponse> {
    return this.mealSlots.list({ familyId: ctx.familyId, query });
  }

  // O23
  @Put()
  @HttpCode(200)
  @UseGuards(ChefGuard)
  setSlot(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(UpdateMealSlotSettingRequestSchema))
    body: UpdateMealSlotSettingRequest,
  ): Promise<UpdateMealSlotSettingResponse> {
    return this.mealSlots.setSlot({
      familyId: ctx.familyId,
      userId: user.id,
      userName: user.nickname,
      body,
    });
  }
}
