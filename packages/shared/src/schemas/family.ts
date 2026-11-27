import { z } from 'zod';
import {
  DietaryAvoidTagSchema,
  MemberRoleSchema,
  MemberStatusSchema,
} from '../enums';
import { IsoDateTimeSchema, UuidSchema } from './auth';

export const FamilySchema = z.object({
  id: UuidSchema,
  name: z.string().min(1).max(30),
  createdBy: UuidSchema,
  role: MemberRoleSchema,
  memberCount: z.number().int().positive().optional(),
  /** 当前唯一活跃厨师；家庭休眠或异常时为 null */
  currentChefUserId: UuidSchema.nullable().optional(),
  currentChefNickname: z.string().nullable().optional(),
  createdAt: IsoDateTimeSchema,
});
export type Family = z.infer<typeof FamilySchema>;

// F1: POST /v1/families
export const CreateFamilyRequestSchema = z.object({
  name: z.string().trim().min(1, '请输入家庭名称').max(30, '家庭名称最多 30 字'),
});
export type CreateFamilyRequest = z.infer<typeof CreateFamilyRequestSchema>;

// F2: GET /v1/families
export const FamilyListResponseSchema = z.object({
  families: z.array(FamilySchema),
});
export type FamilyListResponse = z.infer<typeof FamilyListResponseSchema>;

// F3: POST /v1/families/join
export const JoinFamilyRequestSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{8}$/, '邀请码需为 8 位字母或数字'),
});
export type JoinFamilyRequest = z.infer<typeof JoinFamilyRequestSchema>;

export const JoinFamilyResponseSchema = z.object({
  family: FamilySchema,
  role: MemberRoleSchema,
});
export type JoinFamilyResponse = z.infer<typeof JoinFamilyResponseSchema>;

// F4: POST /v1/families/:fid/invite-codes
export const CreateInviteCodeRequestSchema = z.object({
  maxUses: z.number().int().min(1).max(50).optional().default(20),
  expiresInDays: z.number().int().min(1).max(90).optional().default(30),
  revokePrevious: z.boolean().optional().default(false),
});
export type CreateInviteCodeRequest = z.infer<typeof CreateInviteCodeRequestSchema>;

export const InviteCodeResponseSchema = z.object({
  id: UuidSchema,
  familyId: UuidSchema,
  code: z.string().length(8),
  expiresAt: IsoDateTimeSchema,
  maxUses: z.number().int().positive(),
  usedCount: z.number().int().nonnegative(),
  createdAt: IsoDateTimeSchema,
});
export type InviteCodeResponse = z.infer<typeof InviteCodeResponseSchema>;

// F5: GET /v1/families/:fid/members
export const FamilyMemberSchema = z.object({
  id: UuidSchema,
  familyId: UuidSchema,
  userId: UuidSchema,
  nickname: z.string(),
  avatarUrl: z.string().nullable(),
  role: MemberRoleSchema,
  status: MemberStatusSchema,
  isOwner: z.boolean(),
  joinedAt: IsoDateTimeSchema,
  /** v2.3 脱敏后的最近活跃城市/地区名（不下发裸 IP） */
  lastRegion: z.string().nullable().optional(),
  /** v2.3 当前是否与本家庭大厨处于不同地区 */
  isAwayFromChef: z.boolean().optional(),
  /** v2.3 是否连续 ≥7 天与大厨不同地区（移出长期常住人数） */
  isLongTermAway: z.boolean().optional(),
  /** v2.3 连续异地起始时间 */
  awaySince: IsoDateTimeSchema.nullable().optional(),
  /** v2.4 常驻忌口标签（家庭内可见） */
  dietaryAvoidTags: z.array(DietaryAvoidTagSchema).optional(),
  /** v2.4 常驻忌口备注（家庭内可见） */
  dietaryNote: z.string().nullable().optional(),
});
export type FamilyMember = z.infer<typeof FamilyMemberSchema>;

export const FamilyMembersResponseSchema = z.object({
  members: z.array(FamilyMemberSchema),
});
export type FamilyMembersResponse = z.infer<typeof FamilyMembersResponseSchema>;

// F6: PATCH /v1/families/:fid/members/:userId
export const UpdateMemberRoleRequestSchema = z.object({
  role: MemberRoleSchema,
});
export type UpdateMemberRoleRequest = z.infer<typeof UpdateMemberRoleRequestSchema>;

// F8: POST /v1/families/:fid/leave
export const LeaveFamilyResponseSchema = z.object({
  left: z.literal(true),
  familyDormant: z.boolean(),
  transferredOwnerTo: UuidSchema.nullable().optional(),
});
export type LeaveFamilyResponse = z.infer<typeof LeaveFamilyResponseSchema>;
