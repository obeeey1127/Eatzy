import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import jwt from 'jsonwebtoken';
import { APP_CONFIG, type AppConfig } from '../common/config/app-config';
import { CLOCK, type Clock } from '../common/clock';

export interface AccessTokenClaims {
  sub: string;
  email: string;
  /** token 类型判别，防止 refresh 被当 access 使用。 */
  typ: 'access';
  iat?: number;
  exp?: number;
}

export interface RefreshTokenClaims {
  sub: string;
  /** refresh_tokens.id，用于精确定位会话行。 */
  jti: string;
  typ: 'refresh';
  iat?: number;
  exp?: number;
}

export interface IssuedRefreshToken {
  token: string;
  tokenHash: string;
  expiresAt: Date;
  /** refresh_tokens.id（JWT jti 与之对应）。 */
  sessionId: string;
}

/** 签发/校验 JWT 与哈希工具。 */
@Injectable()
export class TokenService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  signAccessToken(user: { id: string; email: string }): string {
    const payload: Omit<AccessTokenClaims, 'iat' | 'exp'> = {
      sub: user.id,
      email: user.email,
      typ: 'access',
    };
    return jwt.sign(payload, this.config.jwtAccessSecret, {
      algorithm: 'HS256',
      expiresIn: this.config.accessTtlSeconds,
    });
  }

  verifyAccessToken(token: string): AccessTokenClaims | null {
    try {
      const decoded = jwt.verify(token, this.config.jwtAccessSecret, {
        algorithms: ['HS256'],
      });
      if (
        typeof decoded !== 'object' ||
        decoded === null ||
        (decoded as { typ?: unknown }).typ !== 'access' ||
        typeof (decoded as { sub?: unknown }).sub !== 'string'
      ) {
        return null;
      }
      return decoded as AccessTokenClaims;
    } catch {
      return null;
    }
  }

  /**
   * 签发 Refresh Token：JWT 里携带 sessionId，库中只存 sha256(token)。
   * `sessionId` 由调用方先创建行（拿 id）再签名；若未提供则生成。
   */
  signRefreshToken(input: {
    userId: string;
    sessionId: string;
  }): { token: string; expiresAt: Date } {
    const now = this.clock.now();
    const expiresAt = new Date(
      now.getTime() + this.config.refreshTtlDays * 24 * 60 * 60 * 1000,
    );
    const payload: Omit<RefreshTokenClaims, 'iat' | 'exp'> = {
      sub: input.userId,
      jti: input.sessionId,
      typ: 'refresh',
    };
    const token = jwt.sign(payload, this.config.jwtRefreshSecret, {
      algorithm: 'HS256',
      expiresIn: this.config.refreshTtlDays * 24 * 60 * 60,
    });
    return { token, expiresAt };
  }

  verifyRefreshToken(token: string): RefreshTokenClaims | null {
    try {
      const decoded = jwt.verify(token, this.config.jwtRefreshSecret, {
        algorithms: ['HS256'],
      });
      if (
        typeof decoded !== 'object' ||
        decoded === null ||
        (decoded as { typ?: unknown }).typ !== 'refresh' ||
        typeof (decoded as { sub?: unknown }).sub !== 'string' ||
        typeof (decoded as { jti?: unknown }).jti !== 'string'
      ) {
        return null;
      }
      return decoded as RefreshTokenClaims;
    } catch {
      return null;
    }
  }

  hashRefreshToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /** 密码重置令牌（一次性随机串，服务端只记哈希/日志）。 */
  createOpaqueToken(): { token: string; tokenHash: string } {
    const token = randomBytes(32).toString('base64url');
    return { token, tokenHash: this.hashRefreshToken(token) };
  }
}
