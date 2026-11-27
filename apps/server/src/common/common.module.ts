import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { CLOCK, SystemClock } from './clock';
import { REGION_RESOLVER, Ip2RegionResolver } from './region-resolver';
import { RegionService } from './region.service';
import { RegionTrackingInterceptor } from './region-tracking.interceptor';

/**
 * 跨域公共能力模块（v2.3 引入）。
 *
 * - `REGION_RESOLVER`：公网 IP → 城市名的纯 JS 离线解析端口；
 * - `RegionService`：隐私合规的城市记录 + 家庭 away_since 重算；
 * - `RegionTrackingInterceptor`：全局旁路拦截器，把已登录请求的城市写库（节流）。
 *
 * 设为 `@Global()`，让 Family / Orders 等模块无需重复 import 即可注入 `RegionService`。
 */
@Global()
@Module({
  providers: [
    { provide: CLOCK, useClass: SystemClock },
    { provide: REGION_RESOLVER, useClass: Ip2RegionResolver },
    RegionService,
    { provide: APP_INTERCEPTOR, useClass: RegionTrackingInterceptor },
  ],
  exports: [CLOCK, REGION_RESOLVER, RegionService],
})
export class CommonModule {}
