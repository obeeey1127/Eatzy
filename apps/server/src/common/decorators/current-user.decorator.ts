import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { ERROR_CODES } from '@eatzy/shared';
import { AppException } from '../app-exception';
import type {
  AuthenticatedRequest,
  AuthenticatedUser,
} from '../types/request-context';

/** 取 JwtAuthGuard 注入的用户；缺失视为未登录。 */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedUser => {
    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!req.user) throw new AppException(ERROR_CODES.AUTH_UNAUTHORIZED);
    return req.user;
  },
);
