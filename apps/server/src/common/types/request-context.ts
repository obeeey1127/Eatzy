import type { MemberRole, UserStatus } from '@eatzy/shared';
import type { Request } from 'express';
import type { FamilyRecord } from '../../db/repositories/ports';

/** JwtAuthGuard 注入的最小用户上下文（不含凭证/隐私字段）。 */
export interface AuthenticatedUser {
  id: string;
  email: string;
  nickname: string;
  status: UserStatus;
  deleteRequestedAt: Date | null;
}

/**
 * FamilyGuard 注入的成员上下文。
 * familyId 只能来自 URL 路径参数，绝不来自请求体（docs/03 §3）。
 */
export interface FamilyMembershipContext {
  familyId: string;
  userId: string;
  role: MemberRole;
  isOwner: boolean;
  family: FamilyRecord;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
  familyMembership?: FamilyMembershipContext;
}
