import {
  CanActivate,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { ERROR_CODES } from '@eatzy/shared';
import { AppException } from '../app-exception';
import type { AuthenticatedRequest } from '../types/request-context';
import { FamilyGuard } from './family.guard';

/**
 * 依赖 `FamilyGuard`：先完成家庭成员校验，再要求 `role='CHEF'`。
 * 非大厨 → `E2002`。
 */
@Injectable()
export class ChefGuard implements CanActivate {
  constructor(private readonly familyGuard: FamilyGuard) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    await this.familyGuard.canActivate(context);
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const membership = req.familyMembership;
    if (!membership) throw new AppException(ERROR_CODES.FAMILY_NOT_MEMBER);
    if (membership.role !== 'CHEF') {
      throw new AppException(ERROR_CODES.FAMILY_CHEF_REQUIRED);
    }
    return true;
  }
}
