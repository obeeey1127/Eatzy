import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
} from '@nestjs/common';
import { ERROR_CODES } from '@eatzy/shared';
import { AppException } from '../app-exception';
import { REPOSITORIES, type Repositories } from '../../db/repositories/ports';
import { TokenService } from '../../auth/token.service';
import type { AuthenticatedRequest } from '../types/request-context';

/**
 * 校验 `Authorization: Bearer <accessToken>`。
 *
 * - 无/非法/过期 token → `E0002`
 * - 账号已彻底注销（status='deleted'）→ `E0004`
 * - 冷静期内（deleteRequestedAt 非空）仍放行，业务层据 `pendingDeletion` 引导撤回
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly tokens: TokenService,
    @Inject(REPOSITORIES) private readonly repos: Repositories,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      throw new AppException(ERROR_CODES.AUTH_UNAUTHORIZED);
    }
    const raw = header.slice('Bearer '.length).trim();
    if (!raw) throw new AppException(ERROR_CODES.AUTH_UNAUTHORIZED);

    const claims = this.tokens.verifyAccessToken(raw);
    if (!claims) throw new AppException(ERROR_CODES.AUTH_UNAUTHORIZED);

    const user = await this.repos.users.findById(claims.sub);
    if (!user) throw new AppException(ERROR_CODES.AUTH_UNAUTHORIZED);
    if (user.status === 'deleted') {
      throw new AppException(ERROR_CODES.AUTH_ACCOUNT_DELETED);
    }

    req.user = {
      id: user.id,
      email: user.email,
      nickname: user.nickname,
      status: user.status,
      deleteRequestedAt: user.deleteRequestedAt,
    };
    return true;
  }
}
