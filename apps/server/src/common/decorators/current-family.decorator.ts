import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { ERROR_CODES } from '@eatzy/shared';
import { AppException } from '../app-exception';
import type {
  AuthenticatedRequest,
  FamilyMembershipContext,
} from '../types/request-context';

/** 取 FamilyGuard 注入的成员上下文（含 familyId/role/isOwner）。 */
export const CurrentFamily = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): FamilyMembershipContext => {
    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!req.familyMembership) {
      throw new AppException(ERROR_CODES.FAMILY_NOT_MEMBER);
    }
    return req.familyMembership;
  },
);
