import { afterAll, describe, expect, it } from 'vitest';
import { NestFactory } from '@nestjs/core';
import type { INestApplicationContext } from '@nestjs/common';
import { AppModule } from './app.module';
import { AuthService } from './auth/auth.service';
import { AccountPurgeService } from './auth/account-purge.service';
import { TokenService } from './auth/token.service';
import { FamilyService } from './family/family.service';
import { ChefContinuityService } from './family/chef-continuity.service';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { FamilyGuard } from './common/guards/family.guard';
import { ChefGuard } from './common/guards/chef.guard';
import { REPOSITORIES } from './db/repositories/ports';
import { APP_CONFIG } from './common/config/app-config';

/**
 * 依赖注入装配冒烟测试：确保生产模块图能真实实例化
 * （pg.Pool 惰性建连，本测试不触碰数据库）。
 */
describe('AppModule wiring', () => {
  let app: INestApplicationContext | null = null;

  afterAll(async () => {
    await app?.close();
  });

  it('boots the module graph and resolves every core provider', async () => {
    process.env.NODE_ENV = 'test';
    app = await NestFactory.createApplicationContext(AppModule, {
      logger: false,
    });

    expect(app.get(AuthService)).toBeInstanceOf(AuthService);
    expect(app.get(AccountPurgeService)).toBeInstanceOf(AccountPurgeService);
    expect(app.get(TokenService)).toBeInstanceOf(TokenService);
    expect(app.get(FamilyService)).toBeInstanceOf(FamilyService);
    expect(app.get(ChefContinuityService)).toBeInstanceOf(ChefContinuityService);
    expect(app.get(JwtAuthGuard)).toBeInstanceOf(JwtAuthGuard);
    expect(app.get(FamilyGuard)).toBeInstanceOf(FamilyGuard);
    expect(app.get(ChefGuard)).toBeInstanceOf(ChefGuard);
    expect(app.get(REPOSITORIES)).toBeDefined();
    expect(app.get(APP_CONFIG).nodeEnv).toBe('test');
  });
});
