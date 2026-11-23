export const APP_CONFIG = Symbol('APP_CONFIG');

export interface AppConfig {
  nodeEnv: string;
  databaseUrl: string;
  jwtAccessSecret: string;
  jwtRefreshSecret: string;
  /** Access Token 有效期（秒），默认 15 分钟。 */
  accessTtlSeconds: number;
  /** Refresh Token 有效期（天），默认 30 天。 */
  refreshTtlDays: number;
  /** SiwA 校验用的 Apple Bundle ID（aud）。 */
  appleBundleId: string;
  /** 注销冷静期（天），合规要求 30 天。 */
  deletionCoolingOffDays: number;
  /** 密码重置令牌有效期（分钟）。 */
  passwordResetTtlMinutes: number;
  /** 连续登录失败多少次后锁定。 */
  loginMaxFailedAttempts: number;
  /** 锁定时长（分钟）。 */
  loginLockMinutes: number;
}

const DEV_ACCESS_SECRET = 'eatzy-dev-access-secret-change-me-32-bytes';
const DEV_REFRESH_SECRET = 'eatzy-dev-refresh-secret-change-me-32-bytes';

function readInt(raw: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadAppConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV ?? 'development';
  const accessSecret = env.JWT_ACCESS_SECRET?.trim();
  const refreshSecret = env.JWT_REFRESH_SECRET?.trim();

  if (nodeEnv === 'production' && (!accessSecret || !refreshSecret)) {
    throw new Error(
      'JWT_ACCESS_SECRET / JWT_REFRESH_SECRET 在生产环境必须显式配置',
    );
  }

  return {
    nodeEnv,
    databaseUrl:
      env.DATABASE_URL?.trim() ?? 'postgresql://localhost:5432/eatzy_dev',
    jwtAccessSecret: accessSecret || DEV_ACCESS_SECRET,
    jwtRefreshSecret: refreshSecret || DEV_REFRESH_SECRET,
    accessTtlSeconds: readInt(env.JWT_ACCESS_TTL_SECONDS, 900),
    refreshTtlDays: readInt(env.JWT_REFRESH_TTL_DAYS, 30),
    appleBundleId: env.APPLE_BUNDLE_ID?.trim() || 'com.example.eatzy',
    deletionCoolingOffDays: 30,
    passwordResetTtlMinutes: 60,
    loginMaxFailedAttempts: 5,
    loginLockMinutes: 15,
  };
}
