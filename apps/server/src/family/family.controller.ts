import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  CreateFamilyRequestSchema,
  CreateInviteCodeRequestSchema,
  ERROR_CODES,
  JoinFamilyRequestSchema,
  UpdateMemberRoleRequestSchema,
  UuidSchema,
  type CreateFamilyRequest,
  type CreateInviteCodeRequest,
  type Family,
  type FamilyListResponse,
  type FamilyMember,
  type FamilyMembersResponse,
  type InviteCodeResponse,
  type JoinFamilyRequest,
  type JoinFamilyResponse,
  type LeaveFamilyResponse,
  type UpdateMemberRoleRequest,
} from '@eatzy/shared';
import { FamilyService } from './family.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { FamilyGuard } from '../common/guards/family.guard';
import { ChefGuard } from '../common/guards/chef.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { CurrentFamily } from '../common/decorators/current-family.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { AppException } from '../common/app-exception';
import type {
  AuthenticatedUser,
  FamilyMembershipContext,
} from '../common/types/request-context';
import type { ContinuityOutcome } from './chef-continuity.service';

@Controller('families')
export class FamilyController {
  constructor(private readonly families: FamilyService) {}

  // F1
  @Post()
  @HttpCode(201)
  @UseGuards(JwtAuthGuard)
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateFamilyRequestSchema))
    body: CreateFamilyRequest,
  ): Promise<Family> {
    return this.families.createFamily({ userId: user.id, name: body.name });
  }

  // F2
  @Get()
  @UseGuards(JwtAuthGuard)
  list(@CurrentUser() user: AuthenticatedUser): Promise<FamilyListResponse> {
    return this.families.listFamilies(user.id);
  }

  // F3
  @Post('join')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  join(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(JoinFamilyRequestSchema))
    body: JoinFamilyRequest,
  ): Promise<JoinFamilyResponse> {
    return this.families.joinFamily({ userId: user.id, code: body.code });
  }

  // F4
  @Post(':familyId/invite-codes')
  @HttpCode(201)
  @UseGuards(ChefGuard)
  createInviteCode(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateInviteCodeRequestSchema))
    body: CreateInviteCodeRequest,
  ): Promise<InviteCodeResponse> {
    return this.families.createInviteCode({
      familyId: ctx.familyId,
      userId: user.id,
      options: body,
    });
  }

  // F5
  @Get(':familyId/members')
  @UseGuards(FamilyGuard)
  listMembers(
    @CurrentFamily() ctx: FamilyMembershipContext,
  ): Promise<FamilyMembersResponse> {
    return this.families.listMembers(ctx.familyId);
  }

  // F6 —— v1.1 已废弃：任何成员调用一律 E2013（保留路由避免旧客户端 404）
  @Patch(':familyId/members/:userId')
  @UseGuards(FamilyGuard)
  updateMemberRole(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @Param('userId', new ZodValidationPipe(UuidSchema)) targetUserId: string,
    @Body(new ZodValidationPipe(UpdateMemberRoleRequestSchema))
    body: UpdateMemberRoleRequest,
  ): Promise<FamilyMember> {
    return this.families.updateMemberRole({
      familyId: ctx.familyId,
      targetUserId,
      role: body.role,
    });
  }

  // F7
  @Delete(':familyId/members/:userId')
  @HttpCode(200)
  @UseGuards(ChefGuard)
  removeMember(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @Param('userId', new ZodValidationPipe(UuidSchema)) targetUserId: string,
  ): Promise<ContinuityOutcome> {
    if (targetUserId === ctx.userId) {
      throw new AppException(
        ERROR_CODES.VALIDATION_FAILED,
        '移除自己请使用退出家庭接口',
        { field: 'userId' },
      );
    }
    return this.families.removeMember({
      familyId: ctx.familyId,
      targetUserId,
      actorId: ctx.userId,
    });
  }

  // F8
  @Post(':familyId/leave')
  @HttpCode(200)
  @UseGuards(FamilyGuard)
  leave(
    @CurrentFamily() ctx: FamilyMembershipContext,
  ): Promise<LeaveFamilyResponse> {
    return this.families.leaveFamily({
      familyId: ctx.familyId,
      userId: ctx.userId,
    });
  }
}
