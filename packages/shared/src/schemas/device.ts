import { z } from 'zod';
import { DevicePlatformSchema, PushProviderSchema } from '../enums';
import { IsoDateTimeSchema } from './auth';

// X1: POST /v1/devices/push-token
export const RegisterPushTokenRequestSchema = z.object({
  deviceId: z.string().trim().min(1).max(128),
  provider: PushProviderSchema,
  token: z.string().trim().min(1).max(512),
  platform: DevicePlatformSchema,
});
export type RegisterPushTokenRequest = z.infer<
  typeof RegisterPushTokenRequestSchema
>;

export const RegisterPushTokenResponseSchema = z.object({
  registered: z.literal(true),
  updatedAt: IsoDateTimeSchema,
});
export type RegisterPushTokenResponse = z.infer<
  typeof RegisterPushTokenResponseSchema
>;

// X2: GET /v1/healthz
export const HealthzResponseSchema = z.object({
  status: z.literal('ok'),
  service: z.literal('eatzy-server'),
  version: z.string(),
  timestamp: IsoDateTimeSchema,
});
export type HealthzResponse = z.infer<typeof HealthzResponseSchema>;

// X3: GET /v1/version (Android direct APK update check)
export const AppVersionResponseSchema = z.object({
  latestVersion: z.string(),
  minSupportedVersion: z.string(),
  androidApkUrl: z.string().url().nullable(),
  releaseNotes: z.string().nullable(),
});
export type AppVersionResponse = z.infer<typeof AppVersionResponseSchema>;
