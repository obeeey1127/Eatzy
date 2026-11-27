import {
  CallHandler,
  ExecutionContext,
  Inject,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable, from } from 'rxjs';
import { switchMap } from 'rxjs/operators';
import { CLOCK, type Clock } from './clock';
import { RegionService, type RegionRequestLike } from './region.service';
import type { AuthenticatedRequest } from './types/request-context';

/**
 * 全局地区追踪拦截器（v2.3）。
 *
 * 职责：对每一个**已登录**请求把客户端城市解析成脱敏城市名后记录到
 * `users.last_region`（节流：同城 1h 内不写库）。
 *
 * 设计要点：
 * 1. 只读 `req.user`（JwtAuthGuard 完成后才会有值），因此之于未登录请求是 no-op；
 * 2. **在业务处理之前 await 完成**地区同步：这样本次请求里 O18/O19/O2/F5
 *    读到的就是最新城市状态（否则会出现「刚换城市、本次仍按老城市算」的错判）；
 * 3. **绝不抛错**：任何解析/写库异常都在 `RegionService` 内部吞掉，
 *    地区追踪失败不得影响点菜、考勤等主链路。
 */
@Injectable()
export class RegionTrackingInterceptor implements NestInterceptor {
  constructor(
    private readonly regions: RegionService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const userId = req.user?.id;
    if (!userId) return next.handle();

    return from(this.track(req, userId)).pipe(switchMap(() => next.handle()));
  }

  private async track(
    req: AuthenticatedRequest & RegionRequestLike,
    userId: string,
  ): Promise<void> {
    try {
      const region = await this.regions.resolveRequestRegion(req as RegionRequestLike);
      if (!region) return;
      // 城市变化时会 await 完整同步（含 away_since 重算），保证本次请求可见。
      await this.regions.recordUserRegion(userId, region, this.clock.now());
    } catch {
      // 地区追踪是旁路：失败即静默降级，不阻塞主业务。
    }
  }
}
