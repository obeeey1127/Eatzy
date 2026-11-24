import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ChefHandoverListQuerySchema,
  CreateChefHandoverRequestSchema,
  RejectHandoverRequestSchema,
  UuidSchema,
  type AcceptHandoverResponse,
  type ChefHandoverListQuery,
  type ChefHandoverListResponse,
  type ChefHandoverRequest,
  type CreateChefHandoverRequest,
  type RejectHandoverRequest,
} from '@eatzy/shared';
import { ChefHandoverService } from './chef-handover.service';
import { FamilyGuard } from '../common/guards/family.guard';
import { CurrentFamily } from '../common/decorators/current-family.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type {
  AuthenticatedUser,
  FamilyMembershipContext,
} from '../common/types/request-context';

/** 厨师交接（F9-F13）。全部要求是本家庭活跃成员。 */
@Controller('families/:familyId/chef-handovers')
export class ChefHandoverController {
  constructor(private readonly handovers: ChefHandoverService) {}

  // F9
  @Get()
  @UseGuards(FamilyGuard)
  list(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @Query(new ZodValidationPipe(ChefHandoverListQuerySchema))
    query: ChefHandoverListQuery,
  ): Promise<ChefHandoverListResponse> {
    return this.handovers.list(ctx.familyId, query);
  }

  // F10
  @Post()
  @HttpCode(201)
  @UseGuards(FamilyGuard)
  create(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateChefHandoverRequestSchema))
    body: CreateChefHandoverRequest,
  ): Promise<ChefHandoverRequest> {
    return this.handovers.create({
      familyId: ctx.familyId,
      actorId: user.id,
      body,
    });
  }

  // F11
  @Post(':hid/accept')
  @HttpCode(200)
  @UseGuards(FamilyGuard)
  accept(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('hid', new ZodValidationPipe(UuidSchema)) hid: string,
  ): Promise<AcceptHandoverResponse> {
    return this.handovers.accept({
      familyId: ctx.familyId,
      requestId: hid,
      actorId: user.id,
    });
  }

  // F12
  @Post(':hid/reject')
  @HttpCode(200)
  @UseGuards(FamilyGuard)
  reject(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('hid', new ZodValidationPipe(UuidSchema)) hid: string,
    @Body(new ZodValidationPipe(RejectHandoverRequestSchema))
    body: RejectHandoverRequest,
  ): Promise<ChefHandoverRequest> {
    return this.handovers.reject({
      familyId: ctx.familyId,
      requestId: hid,
      actorId: user.id,
      body,
    });
  }

  // F13
  @Post(':hid/cancel')
  @HttpCode(200)
  @UseGuards(FamilyGuard)
  cancel(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('hid', new ZodValidationPipe(UuidSchema)) hid: string,
  ): Promise<ChefHandoverRequest> {
    return this.handovers.cancel({
      familyId: ctx.familyId,
      requestId: hid,
      actorId: user.id,
    });
  }
}
