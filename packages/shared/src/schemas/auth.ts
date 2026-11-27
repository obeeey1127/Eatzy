import { z } from 'zod';
import {
  DietaryAvoidTagSchema,
  MEAL_SLOT_LIMITS,
  MemberRoleSchema,
  MemberStatusSchema,
  UserStatusSchema,
} from '../enums';

export const UuidSchema = z.string().uuid();
export const IsoDateTimeSchema = z.string().datetime({ offset: true });
export const CalendarDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式需为 YYYY-MM-DD');

export const AuthFamilySummarySchema = z.object({
  familyId: UuidSchema,
  name: z.string(),
  role: MemberRoleSchema,
  status: MemberStatusSchema,
  memberCount: z.number().int().nonnegative().optional(),
  currentChefUserId: UuidSchema.nullable().optional(),
  currentChefNickname: z.string().nullable().optional(),
  joinedAt: IsoDateTimeSchema,
});
export type AuthFamilySummary = z.infer<typeof AuthFamilySummarySchema>;

export const UserProfileSchema = z.object({
  id: UuidSchema,
  email: z.string().email(),
  nickname: z.string().min(1).max(30),
  avatarUrl: z.string().nullable(),
  status: UserStatusSchema,
  deleteRequestedAt: IsoDateTimeSchema.nullable(),
  /** v2.4 常驻忌口标签（家庭内可见，注销时清空） */
  dietaryAvoidTags: z.array(DietaryAvoidTagSchema).optional(),
  /** v2.4 常驻忌口自由备注 */
  dietaryNote: z.string().nullable().optional(),
  createdAt: IsoDateTimeSchema,
});
export type UserProfile = z.infer<typeof UserProfileSchema>;

export const TokenPairSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresInSeconds: z.number().int().positive(),
});
export type TokenPair = z.infer<typeof TokenPairSchema>;

// A1: POST /v1/auth/register
export const RegisterRequestSchema = z.object({
  email: z.string().trim().email('请输入有效邮箱').max(120),
  password: z.string().min(8, '密码至少 8 位').max(72),
  nickname: z.string().trim().min(1).max(30).optional(),
  deviceName: z.string().trim().max(80).optional(),
});
export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;

// A2: POST /v1/auth/login
export const LoginRequestSchema = z.object({
  email: z.string().trim().email('请输入有效邮箱'),
  password: z.string().min(1, '请输入密码').max(72),
  deviceName: z.string().trim().max(80).optional(),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

// A3: POST /v1/auth/login/apple
export const AppleLoginRequestSchema = z.object({
  identityToken: z.string().min(1),
  authorizationCode: z.string().optional(),
  nickname: z.string().trim().min(1).max(30).optional(),
  deviceName: z.string().trim().max(80).optional(),
});
export type AppleLoginRequest = z.infer<typeof AppleLoginRequestSchema>;

export const AuthSessionResponseSchema = z.object({
  user: UserProfileSchema,
  families: z.array(AuthFamilySummarySchema),
  tokens: TokenPairSchema,
  pendingDeletion: z.boolean().default(false),
});
export type AuthSessionResponse = z.infer<typeof AuthSessionResponseSchema>;

// A4: POST /v1/auth/refresh
export const RefreshTokenRequestSchema = z.object({
  refreshToken: z.string().min(1),
  deviceName: z.string().trim().max(80).optional(),
});
export type RefreshTokenRequest = z.infer<typeof RefreshTokenRequestSchema>;

// A5: POST /v1/auth/logout
export const LogoutRequestSchema = z.object({
  refreshToken: z.string().min(1).optional(),
});
export type LogoutRequest = z.infer<typeof LogoutRequestSchema>;

// A6: GET /v1/auth/me
export const AuthMeResponseSchema = z.object({
  user: UserProfileSchema,
  families: z.array(AuthFamilySummarySchema),
});
export type AuthMeResponse = z.infer<typeof AuthMeResponseSchema>;

// A7: PATCH /v1/auth/me
export const UpdateProfileRequestSchema = z.object({
  nickname: z.string().trim().min(1).max(30).optional(),
  avatarUrl: z.string().url().nullable().optional(),
});
export type UpdateProfileRequest = z.infer<typeof UpdateProfileRequestSchema>;

// A8: POST /v1/auth/me/delete-request
export const DeleteAccountRequestSchema = z.object({
  password: z.string().min(1).max(72).optional(),
  reason: z.string().trim().max(200).optional(),
});
export type DeleteAccountRequest = z.infer<typeof DeleteAccountRequestSchema>;

export const DeleteAccountResponseSchema = z.object({
  deleteRequestedAt: IsoDateTimeSchema,
  scheduledPurgeAt: IsoDateTimeSchema,
  coolingOffDays: z.number().int().positive(),
});
export type DeleteAccountResponse = z.infer<typeof DeleteAccountResponseSchema>;

// A9: POST /v1/auth/me/cancel-delete
export const CancelDeleteResponseSchema = z.object({
  cancelled: z.literal(true),
  user: UserProfileSchema,
});
export type CancelDeleteResponse = z.infer<typeof CancelDeleteResponseSchema>;

// A10: POST /v1/auth/password-reset
export const PasswordResetRequestSchema = z.object({
  email: z.string().trim().email('请输入有效邮箱'),
});
export type PasswordResetRequest = z.infer<typeof PasswordResetRequestSchema>;

// A11: PUT /v1/auth/me/dietary
export const UpdateDietaryProfileRequestSchema = z.object({
  dietaryAvoidTags: z
    .array(DietaryAvoidTagSchema)
    .max(MEAL_SLOT_LIMITS.dietaryTagsMax)
    .default([]),
  dietaryNote: z
    .string()
    .trim()
    .max(MEAL_SLOT_LIMITS.dietaryNoteMax)
    .nullable()
    .optional(),
});
export type UpdateDietaryProfileRequest = z.infer<
  typeof UpdateDietaryProfileRequestSchema
>;

export const DietaryProfileResponseSchema = z.object({
  user: UserProfileSchema,
});
export type DietaryProfileResponse = z.infer<typeof DietaryProfileResponseSchema>;
