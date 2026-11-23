import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
} from '@nestjs/common';
import { ERROR_CODES } from '@eatzy/shared';
import { AppException } from '../app-exception';
import { REPOSITORIES, type Repositories } from '../../db/repositories/ports';
import type {
  AuthenticatedRequest,
  FamilyMembershipContext,
} from '../types/request-context';
import { JwtAuthGuard } from './jwt-auth.guard';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * 多家庭硬隔离核心（docs/03 §3）。
 *
 * 安全红线：
 * 1. familyId **只**来自 URL 路径参数（`:familyId` 或 `:fid`），永不读取 body/query；
 * 2. familyId 必须是合法 UUID，否则 `E1001`；
 * 3. 非 `status='active'` 成员 / 家庭不存在 → `E2001`（不泄露存在性）；
 * 4. **先成员后家庭**：只有确认是本家庭活跃成员，才检查家庭是否休眠
 *    （`deleted_at` 非空 → `E2006`），避免外人探测休眠家庭的存在。
 *
 * 校验通过后注入 `req.familyMembership`，Service 层必须使用其中的 familyId
 * 作为唯一隔离条件。
 */
@Injectable()
export class FamilyGuard implements CanActivate {
  constructor(
    private readonly jwtGuard: JwtAuthGuard,
    @Inject(REPOSITORIES) private readonly repos: Repositories,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    await this.jwtGuard.canActivate(context);

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = req.user;
    if (!user) throw new AppException(ERROR_CODES.AUTH_UNAUTHORIZED);

    const rawFamilyId = extractFamilyIdFromPath(req);
    if (!rawFamilyId || !UUID_RE.test(rawFamilyId)) {
      throw new AppException(
        ERROR_CODES.VALIDATION_FAILED,
        'familyId 缺失或格式不正确',
        { field: 'familyId' },
      );
    }
    const familyId = rawFamilyId.toLowerCase();

    // 先校验成员身份：非活跃成员统一 E2001，避免外人借响应差异探测
    // 某个家庭是否存在 / 是否已休眠（E2006 只对真实成员暴露）。
    const membership = await this.repos.familyMembers.findMembership(
      familyId,
      user.id,
    );
    if (!membership || membership.status !== 'active') {
      throw new AppException(ERROR_CODES.FAMILY_NOT_MEMBER);
    }

    const family = await this.repos.families.findById(familyId);
    if (!family) throw new AppException(ERROR_CODES.FAMILY_NOT_MEMBER);
    if (family.deletedAt) throw new AppException(ERROR_CODES.FAMILY_DORMANT);

    const ctx: FamilyMembershipContext = {
      familyId,
      userId: user.id,
      role: membership.role,
      isOwner: family.createdBy === user.id,
      family,
    };
    req.familyMembership = ctx;
    return true;
  }
}

/**
 * 仅从路由参数提取 familyId。Express 路由参数在 `req.params`；
 * 显式兜底 `:familyId` / `:fid` 两种命名，绝不回退到 body/query。
 */
export function extractFamilyIdFromPath(req: {
  params?: Record<string, unknown>;
}): string | null {
  const params = req.params ?? {};
  const candidate = params.familyId ?? params.fid;
  if (typeof candidate !== 'string') return null;
  const trimmed = candidate.trim();
  return trimmed.length > 0 ? trimmed : null;
}
