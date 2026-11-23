import { createPublicKey, type KeyObject } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import jwt from 'jsonwebtoken';
import { ERROR_CODES } from '@eatzy/shared';
import { APP_CONFIG, type AppConfig } from '../common/config/app-config';
import { AppException } from '../common/app-exception';

export const APPLE_TOKEN_VERIFIER = Symbol('APPLE_TOKEN_VERIFIER');

export interface AppleIdentity {
  /** Apple 稳定用户标识（`sub`），用于 external_identities.provider_user_id。 */
  sub: string;
  email: string | null;
  emailVerified: boolean;
  isPrivateEmail: boolean;
  raw: Record<string, unknown>;
}

export interface AppleTokenVerifier {
  verify(identityToken: string): Promise<AppleIdentity>;
}

interface AppleJwk {
  kid: string;
  kty: string;
  alg?: string;
  use?: string;
  n?: string;
  e?: string;
}

interface AppleJwksResponse {
  keys: AppleJwk[];
}

const APPLE_ISSUER = 'https://appleid.apple.com';
const APPLE_JWKS_URL = 'https://appleid.apple.com/auth/keys';
const JWKS_CACHE_TTL_MS = 60 * 60 * 1000;

/**
 * Sign in with Apple identityToken 校验。
 *
 * 零新增依赖：Node 内置 `crypto.createPublicKey({ key: jwk, format: 'jwk' })`
 * 把 Apple JWKS 的 RSA JWK 转成 KeyObject，再交给已安装的 `jsonwebtoken` 验签。
 *
 * 校验项：RS256 签名、`iss`、`aud`（APPLE_BUNDLE_ID）、`exp`/`nbf`。
 */
@Injectable()
export class AppleJwksTokenVerifier implements AppleTokenVerifier {
  private readonly logger = new Logger(AppleJwksTokenVerifier.name);
  private cache: { keys: Map<string, KeyObject>; fetchedAt: number } | null =
    null;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async verify(identityToken: string): Promise<AppleIdentity> {
    const decoded = jwt.decode(identityToken, { complete: true });
    if (
      !decoded ||
      typeof decoded === 'string' ||
      typeof decoded.header?.kid !== 'string'
    ) {
      throw new AppException(
        ERROR_CODES.AUTH_UNAUTHORIZED,
        'Apple 身份令牌格式不正确',
      );
    }
    const kid = decoded.header.kid;

    let key = await this.getKey(kid);
    if (!key) {
      // kid 未命中：可能是 Apple 轮换了密钥，强制刷新一次
      this.cache = null;
      key = await this.getKey(kid);
    }
    if (!key) {
      throw new AppException(
        ERROR_CODES.AUTH_UNAUTHORIZED,
        'Apple 公钥校验失败',
      );
    }

    let payload: jwt.JwtPayload;
    try {
      const verified = jwt.verify(identityToken, key, {
        algorithms: ['RS256'],
        issuer: APPLE_ISSUER,
        audience: this.config.appleBundleId,
      });
      if (typeof verified === 'string') {
        throw new Error('unexpected string payload');
      }
      payload = verified;
    } catch (err) {
      this.logger.warn(
        `Apple identityToken 校验失败: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      throw new AppException(
        ERROR_CODES.AUTH_UNAUTHORIZED,
        'Apple 登录校验失败，请重试',
      );
    }

    const sub = payload.sub;
    if (typeof sub !== 'string' || sub.length === 0) {
      throw new AppException(
        ERROR_CODES.AUTH_UNAUTHORIZED,
        'Apple 身份令牌缺少用户标识',
      );
    }

    const email =
      typeof payload.email === 'string' && payload.email.length > 0
        ? payload.email.trim().toLowerCase()
        : null;
    const emailVerified = payload.email_verified === true;
    const isPrivateEmail = payload.is_private_email === true;

    return {
      sub,
      email,
      emailVerified,
      isPrivateEmail,
      raw: payload as Record<string, unknown>,
    };
  }

  private async getKey(kid: string): Promise<KeyObject | null> {
    const now = Date.now();
    if (!this.cache || now - this.cache.fetchedAt > JWKS_CACHE_TTL_MS) {
      this.cache = { keys: await this.fetchJwks(), fetchedAt: now };
    }
    return this.cache.keys.get(kid) ?? null;
  }

  private async fetchJwks(): Promise<Map<string, KeyObject>> {
    let response: Response;
    try {
      response = await fetch(APPLE_JWKS_URL, {
        headers: { accept: 'application/json' },
      });
    } catch (err) {
      this.logger.error(
        `拉取 Apple JWKS 失败: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      throw new AppException(
        ERROR_CODES.AUTH_UNAUTHORIZED,
        'Apple 登录服务暂不可用，请稍后重试',
      );
    }
    if (!response.ok) {
      throw new AppException(
        ERROR_CODES.AUTH_UNAUTHORIZED,
        'Apple 登录服务暂不可用，请稍后重试',
      );
    }
    const body = (await response.json()) as AppleJwksResponse;
    const keys = new Map<string, KeyObject>();
    for (const jwk of body.keys ?? []) {
      if (!jwk.kid || jwk.kty !== 'RSA' || !jwk.n || !jwk.e) continue;
      try {
        keys.set(
          jwk.kid,
          createPublicKey({
            key: { kty: 'RSA', n: jwk.n, e: jwk.e },
            format: 'jwk',
          }),
        );
      } catch (err) {
        this.logger.warn(
          `Apple JWK ${jwk.kid} 解析失败: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
    return keys;
  }
}
