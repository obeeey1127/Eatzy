import { afterAll, describe, expect, it } from 'vitest';
import { NestFactory } from '@nestjs/core';
import type { INestApplicationContext } from '@nestjs/common';
import { AppModule } from './app.module';
import { AuthService } from './auth/auth.service';
import { AccountPurgeService } from './auth/account-purge.service';
import { TokenService } from './auth/token.service';
import { FamilyService } from './family/family.service';
import { ChefContinuityService } from './family/chef-continuity.service';
import { ChefHandoverService } from './family/chef-handover.service';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { FamilyGuard } from './common/guards/family.guard';
import { ChefGuard } from './common/guards/chef.guard';
import { REPOSITORIES } from './db/repositories/ports';
import { APP_CONFIG } from './common/config/app-config';
import { DishesService } from './dishes/dishes.service';
import { OrdersService } from './orders/orders.service';
import { DevicesService } from './devices/devices.service';
import { IngredientMergeService } from './ingredients/ingredient-merge.service';
import { RealtimeGateway } from './realtime/realtime.gateway';
import { RealtimeService } from './realtime/realtime.service';
import { PushDispatcherService } from './realtime/push-dispatcher.service';
import { ImageProcessingService } from './uploads/storage.service';
import { RegionService } from './common/region.service';
import {
  REGION_RESOLVER,
  Ip2RegionResolver,
} from './common/region-resolver';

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
    expect(app.get(ChefHandoverService)).toBeInstanceOf(ChefHandoverService);
    expect(app.get(JwtAuthGuard)).toBeInstanceOf(JwtAuthGuard);
    expect(app.get(FamilyGuard)).toBeInstanceOf(FamilyGuard);
    expect(app.get(ChefGuard)).toBeInstanceOf(ChefGuard);
    expect(app.get(REPOSITORIES)).toBeDefined();
    expect(app.get(APP_CONFIG).nodeEnv).toBe('test');

    // Wave 3 新增模块全部可解析（WP-C4 / C5 / C6 / C7）。
    expect(app.get(IngredientMergeService)).toBeInstanceOf(IngredientMergeService);
    expect(app.get(DishesService)).toBeInstanceOf(DishesService);
    expect(app.get(OrdersService)).toBeInstanceOf(OrdersService);
    expect(app.get(ImageProcessingService)).toBeInstanceOf(ImageProcessingService);
    expect(app.get(DevicesService)).toBeInstanceOf(DevicesService);
    expect(app.get(RealtimeService)).toBeInstanceOf(RealtimeService);
    expect(app.get(RealtimeGateway)).toBeInstanceOf(RealtimeGateway);
    expect(app.get(PushDispatcherService)).toBeInstanceOf(PushDispatcherService);
    // v2.3：地区解析服务与离线纯 JS 解析器可被 DI 图解析。
    expect(app.get(RegionService)).toBeInstanceOf(RegionService);
    expect(app.get(REGION_RESOLVER)).toBeInstanceOf(Ip2RegionResolver);
  });
});
