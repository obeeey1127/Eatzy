import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import { loadAppConfig } from '../common/config/app-config';
import { AppleJwksTokenVerifier } from './apple-token-verifier';
import { AppException } from '../common/app-exception';

const BUNDLE_ID = 'com.example.eatzy';

/**
 * 用本地生成的 RSA 密钥模拟 Apple JWKS，验证：
 * 1. JWK → KeyObject 的转换与 RS256 验签链路可用；
 * 2. iss / aud / exp 校验生效。
 * 全程不访问网络（fetch 被 mock）。
 */
function setup() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const jwk = publicKey.export({ format: 'jwk' }) as {
    n: string;
    e: string;
  };
  const kid = 'test-kid';

  const config = {
    ...loadAppConfig({ NODE_ENV: 'test' } as NodeJS.ProcessEnv),
    appleBundleId: BUNDLE_ID,
  };

  const verifier = new AppleJwksTokenVerifier(config);

  const fetchMock = vi.fn(async () => ({
    ok: true,
    json: async () => ({
      keys: [{ kid, kty: 'RSA', alg: 'RS256', use: 'sig', n: jwk.n, e: jwk.e }],
    }),
  }));
  vi.stubGlobal('fetch', fetchMock);

  const sign = (
    payload: Record<string, unknown>,
    options: jwt.SignOptions = {},
  ) =>
    jwt.sign(payload, privateKey, {
      algorithm: 'RS256',
      keyid: kid,
      ...options,
    });

  return { verifier, sign, fetchMock, publicKey };
}

describe('AppleJwksTokenVerifier', () => {
  it('converts an Apple-style JWK and verifies a valid identity token', async () => {
    const { verifier, sign } = setup();
    const token = sign(
      {
        iss: 'https://appleid.apple.com',
        aud: BUNDLE_ID,
        sub: 'apple-user-123',
        email: 'user@privaterelay.appleid.com',
        email_verified: true,
        is_private_email: true,
      },
      { expiresIn: '10m' },
    );

    const identity = await verifier.verify(token);
    expect(identity.sub).toBe('apple-user-123');
    expect(identity.email).toBe('user@privaterelay.appleid.com');
    expect(identity.emailVerified).toBe(true);
    expect(identity.isPrivateEmail).toBe(true);
  });

  it('rejects a token signed for a different audience', async () => {
    const { verifier, sign } = setup();
    const token = sign(
      {
        iss: 'https://appleid.apple.com',
        aud: 'com.attacker.app',
        sub: 'x',
      },
      { expiresIn: '10m' },
    );
    await expect(verifier.verify(token)).rejects.toBeInstanceOf(AppException);
  });

  it('rejects a token from the wrong issuer', async () => {
    const { verifier, sign } = setup();
    const token = sign(
      { iss: 'https://evil.example.com', aud: BUNDLE_ID, sub: 'x' },
      { expiresIn: '10m' },
    );
    await expect(verifier.verify(token)).rejects.toBeInstanceOf(AppException);
  });

  it('rejects an expired token', async () => {
    const { verifier, sign } = setup();
    const token = sign(
      {
        iss: 'https://appleid.apple.com',
        aud: BUNDLE_ID,
        sub: 'x',
        exp: Math.floor(Date.now() / 1000) - 60,
      },
      {},
    );
    await expect(verifier.verify(token)).rejects.toBeInstanceOf(AppException);
  });

  it('rejects a token signed by a different key (forged kid)', async () => {
    const { verifier } = setup();
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const forged = jwt.sign(
      { iss: 'https://appleid.apple.com', aud: BUNDLE_ID, sub: 'x' },
      privateKey,
      { algorithm: 'RS256', keyid: 'test-kid', expiresIn: '10m' },
    );
    await expect(verifier.verify(forged)).rejects.toBeInstanceOf(AppException);
  });

  it('rejects a malformed token without a kid', async () => {
    const { verifier } = setup();
    await expect(verifier.verify('not-a-jwt')).rejects.toBeInstanceOf(
      AppException,
    );
  });

  it('caches the JWKS between calls', async () => {
    const { verifier, sign, fetchMock } = setup();
    const token = sign(
      { iss: 'https://appleid.apple.com', aud: BUNDLE_ID, sub: 'cached' },
      { expiresIn: '10m' },
    );
    await verifier.verify(token);
    await verifier.verify(token);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('JWK → KeyObject conversion sanity', () => {
  it('createPublicKey accepts a bare RSA JWK', () => {
    const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = publicKey.export({ format: 'jwk' }) as { n: string; e: string };
    const key = createPublicKey({
      key: { kty: 'RSA', n: jwk.n, e: jwk.e },
      format: 'jwk',
    });
    expect(key.asymmetricKeyType).toBe('rsa');
  });
});
