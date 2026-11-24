import { z } from 'zod';
import { HandoverDirectionSchema, HandoverStatusSchema } from '../enums';
import { IsoDateTimeSchema, UuidSchema } from './auth';
import { FamilyMemberSchema } from './family';

export const ChefHandoverRequestSchema = z.object({
  id: UuidSchema,
  familyId: UuidSchema,
  direction: HandoverDirectionSchema,
  status: HandoverStatusSchema,
  initiatorId: UuidSchema,
  initiatorNickname: z.string(),
  targetId: UuidSchema,
  targetNickname: z.string(),
  message: z.string().nullable(),
  respondedBy: UuidSchema.nullable(),
  respondedAt: IsoDateTimeSchema.nullable(),
  expiresAt: IsoDateTimeSchema,
  createdAt: IsoDateTimeSchema,
});
export type ChefHandoverRequest = z.infer<typeof ChefHandoverRequestSchema>;

// F9: GET /v1/families/:fid/chef-handovers
export const ChefHandoverListQuerySchema = z.object({
  status: HandoverStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ChefHandoverListQuery = z.infer<typeof ChefHandoverListQuerySchema>;

export const ChefHandoverListResponseSchema = z.object({
  pending: ChefHandoverRequestSchema.nullable(),
  history: z.array(ChefHandoverRequestSchema),
});
export type ChefHandoverListResponse = z.infer<
  typeof ChefHandoverListResponseSchema
>;

// F10: POST /v1/families/:fid/chef-handovers
export const CreateChefHandoverRequestSchema = z.object({
  targetUserId: UuidSchema,
  direction: HandoverDirectionSchema,
  message: z.string().trim().min(1).max(200).optional(),
});
export type CreateChefHandoverRequest = z.infer<
  typeof CreateChefHandoverRequestSchema
>;

// F11: POST /v1/families/:fid/chef-handovers/:hid/accept
export const AcceptHandoverResponseSchema = z.object({
  request: ChefHandoverRequestSchema,
  members: z.array(FamilyMemberSchema),
  /** 互换后的当前厨师 userId，便于客户端立刻刷新并切换 Tab */
  currentChefUserId: UuidSchema,
});
export type AcceptHandoverResponse = z.infer<
  typeof AcceptHandoverResponseSchema
>;

// F12: POST /v1/families/:fid/chef-handovers/:hid/reject
export const RejectHandoverRequestSchema = z.object({
  reason: z.string().trim().max(200).optional(),
});
export type RejectHandoverRequest = z.infer<typeof RejectHandoverRequestSchema>;
