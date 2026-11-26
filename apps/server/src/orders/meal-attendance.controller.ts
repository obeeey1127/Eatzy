import {
  Body,
  Controller,
  Get,
  HttpCode,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  MealAttendanceQuerySchema,
  SetMealAttendanceRequestSchema,
  SetServeTimeRequestSchema,
  type MealAttendanceListResponse,
  type MealAttendanceQuery,
  type SetMealAttendanceRequest,
  type SetMealAttendanceResponse,
  type SetServeTimeRequest,
  type SetServeTimeResponse,
} from '@eatzy/shared';
import { MealAttendanceService } from './meal-attendance.service';
import { FamilyGuard } from '../common/guards/family.guard';
import { CurrentFamily } from '../common/decorators/current-family.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type {
  AuthenticatedUser,
  FamilyMembershipContext,
} from '../common/types/request-context';

/**
 * O18 / O19：餐次「是否回家吃饭」就餐确认。
 *
 * 路径必须与 `API_ROUTES.orders.attendance(fid)` 完全一致：
 * `/v1/families/:fid/meal-attendance`（全局前缀 `v1` 由 main.ts 注入）。
 */
@Controller('families/:familyId/meal-attendance')
export class MealAttendanceController {
  constructor(private readonly attendance: MealAttendanceService) {}

  // O18
  @Get()
  @UseGuards(FamilyGuard)
  list(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(MealAttendanceQuerySchema))
    query: MealAttendanceQuery,
  ): Promise<MealAttendanceListResponse> {
    return this.attendance.list({
      familyId: ctx.familyId,
      userId: user.id,
      date: query.date,
    });
  }

  // O19
  @Put()
  @HttpCode(200)
  @UseGuards(FamilyGuard)
  setAttendance(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(SetMealAttendanceRequestSchema))
    body: SetMealAttendanceRequest,
  ): Promise<SetMealAttendanceResponse> {
    return this.attendance.setAttendance({
      familyId: ctx.familyId,
      userId: user.id,
      userName: user.nickname,
      body,
    });
  }

  // O20 —— 个人期望开饭时间
  @Put('serve-time')
  @HttpCode(200)
  @UseGuards(FamilyGuard)
  setServeTime(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(SetServeTimeRequestSchema))
    body: SetServeTimeRequest,
  ): Promise<SetServeTimeResponse> {
    return this.attendance.setServeTime({
      familyId: ctx.familyId,
      userId: user.id,
      userName: user.nickname,
      body,
    });
  }
}
