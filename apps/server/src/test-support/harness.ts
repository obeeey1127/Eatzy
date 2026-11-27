import { createHash, randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import type { ExecutionContext } from '@nestjs/common';
import { loadAppConfig, type AppConfig } from '../common/config/app-config';
import type { Clock } from '../common/clock';
import {
  createInMemoryRepositories,
} from '../db/repositories/in-memory-repositories';
import type { Repositories } from '../db/repositories/ports';
import { TokenService } from '../auth/token.service';
import type { PasswordHasher } from '../auth/password-hasher';
import type {
  AppleIdentity,
  AppleTokenVerifier,
} from '../auth/apple-token-verifier';
import type { MailerService } from '../auth/auth.service';
import { AuthService } from '../auth/auth.service';
import { ChefContinuityService } from '../family/chef-continuity.service';
import { ChefHandoverService } from '../family/chef-handover.service';
import { FamilyService } from '../family/family.service';
import { AccountPurgeService } from '../auth/account-purge.service';
import { IngredientMergeService } from '../ingredients/ingredient-merge.service';
import { RealtimeService } from '../realtime/realtime.service';
import {
  NoopLoggingPushDispatcher,
  PushDispatcherService,
} from '../realtime/push-dispatcher.service';
import { DishesService } from '../dishes/dishes.service';
import { OrdersService } from '../orders/orders.service';
import { MealAttendanceService } from '../orders/meal-attendance.service';
import { NotificationsService } from '../notifications/notifications.service';
import { MealSlotsService } from '../meal-slots/meal-slots.service';
import { MealPhotosService } from '../meal-photos/meal-photos.service';
import {
  ImageProcessingService,
  LocalDiskStorageService,
  type UploadConfig,
} from '../uploads/storage.service';
import { RegionService } from '../common/region.service';
import type { RegionResolver } from '../common/region-resolver';

export class FakeClock implements Clock {
  constructor(private current = new Date('2026-01-01T00:00:00.000Z')) {}
  now(): Date {
    return new Date(this.current.getTime());
  }
  advanceMs(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
  advanceDays(days: number): void {
    this.advanceMs(days * 24 * 60 * 60 * 1000);
  }
  set(date: Date): void {
    this.current = date;
  }
}

/** 测试用哈希器：不跑真实 argon2（保持用例毫秒级），但保留前缀语义。 */
export class FastHasher implements PasswordHasher {
  async hash(plain: string): Promise<string> {
    return `fake$${createHash('sha256').update(plain).digest('hex')}`;
  }
  async verify(hash: string, plain: string): Promise<boolean> {
    return hash === `fake$${createHash('sha256').update(plain).digest('hex')}`;
  }
}

export class StubAppleVerifier implements AppleTokenVerifier {
  next: AppleIdentity | Error = {
    sub: 'apple-sub-1',
    email: 'apple@example.com',
    emailVerified: true,
    isPrivateEmail: false,
    raw: {},
  };
  verify(): Promise<AppleIdentity> {
    if (this.next instanceof Error) return Promise.reject(this.next);
    return Promise.resolve(this.next);
  }
}

export class CapturingMailer implements MailerService {
  readonly sent: { email: string; token: string; expiresAt: Date }[] = [];
  async sendPasswordReset(input: {
    email: string;
    token: string;
    expiresAt: Date;
  }): Promise<void> {
    this.sent.push(input);
  }
}

/**
 * 确定性的城市解析假实现：按 IP 前缀表命中，未命中返回 null。
 * 单测用它替代 11MB 离线库，既快又不受数据版本影响。
 */
export class FakeRegionResolver implements RegionResolver {
  private readonly table = new Map<string, string>();
  /** 记录被查询过的 IP，仅用于断言「私网 IP 根本没被送去解析」。 */
  readonly queried: string[] = [];

  /** 注册一条映射：`ip` 精确匹配。 */
  set(ip: string, city: string): this {
    this.table.set(ip, city);
    return this;
  }

  async lookupCity(ip: string): Promise<string | null> {
    this.queried.push(ip);
    return this.table.get(ip) ?? null;
  }
}

export interface TestHarness {
  repos: Repositories & { _state: unknown };
  config: AppConfig;
  clock: FakeClock;
  tokens: TokenService;
  hasher: FastHasher;
  apple: StubAppleVerifier;
  mailer: CapturingMailer;
  auth: AuthService;
  continuity: ChefContinuityService;
  handovers: ChefHandoverService;
  family: FamilyService;
  purge: AccountPurgeService;
  realtime: RealtimeService;
  merge: IngredientMergeService;
  dishes: DishesService;
  orders: OrdersService;
  attendance: MealAttendanceService;
  mealSlots: MealSlotsService;
  mealPhotos: MealPhotosService;
  /** v2.4 Wave B：真实 sharp + 本地磁盘存储（测试可断言物理文件清理）。 */
  uploads: {
    storage: LocalDiskStorageService;
    images: ImageProcessingService;
    config: UploadConfig;
  };
  notifications: NotificationsService;
  /** v2.3：真实 RegionService + 可编程假 resolver（单测确定性控制城市）。 */
  regions: RegionService;
  regionResolver: FakeRegionResolver;
}

export function createHarness(overrides?: {
  config?: Partial<AppConfig>;
  clock?: FakeClock;
}): TestHarness {
  const config: AppConfig = {
    ...loadAppConfig({ NODE_ENV: 'test' } as NodeJS.ProcessEnv),
    jwtAccessSecret: 'test-access-secret-test-access-secret',
    jwtRefreshSecret: 'test-refresh-secret-test-refresh-secret',
    appleBundleId: 'com.example.eatzy',
    accessTtlSeconds: 900,
    refreshTtlDays: 30,
    ...overrides?.config,
  };
  const clock = overrides?.clock ?? new FakeClock();
  const repos = createInMemoryRepositories(undefined, () => clock.now());
  const tokens = new TokenService(config, clock);
  const hasher = new FastHasher();
  const apple = new StubAppleVerifier();
  const mailer = new CapturingMailer();
  // v2.3：真实 RegionService + 可编程假 resolver，规避 11MB 离线库依赖。
  const regionResolver = new FakeRegionResolver();
  const regions = new RegionService(repos, regionResolver, clock, config);
  const continuity = new ChefContinuityService(repos, clock, regions);
  const auth = new AuthService(
    repos,
    config,
    hasher,
    apple,
    mailer,
    clock,
    tokens,
  );
  const realtime = new RealtimeService();
  const uploadsConfig: UploadConfig = {
    uploadDir: path.join(
      os.tmpdir(),
      `eatzy-harness-uploads-${randomUUID()}`,
    ),
    publicBaseUrl: '/uploads',
  };
  const uploadsStorage = new LocalDiskStorageService(uploadsConfig);
  const uploadsImages = new ImageProcessingService(uploadsStorage);
  const merge = new IngredientMergeService();
  const push = new PushDispatcherService(new NoopLoggingPushDispatcher());
  const notifications = new NotificationsService(repos, realtime, clock, push);
  const family = new FamilyService(
    repos,
    config,
    clock,
    continuity,
    realtime,
    notifications,
    regions,
  );
  const purge = new AccountPurgeService(
    repos,
    config,
    clock,
    continuity,
    realtime,
    uploadsStorage,
  );
  const handovers = new ChefHandoverService(
    repos,
    clock,
    realtime,
    push,
    notifications,
    regions,
  );
  const dishes = new DishesService(repos, clock, merge, realtime);
  const orders = new OrdersService(repos, clock, merge, realtime, push, notifications);
  const attendance = new MealAttendanceService(repos, clock, realtime, notifications);
  const mealSlots = new MealSlotsService(repos, clock, realtime, notifications, orders);
  const mealPhotos = new MealPhotosService(
    repos,
    clock,
    uploadsImages,
    uploadsStorage,
    realtime,
  );

  return {
    repos,
    config,
    clock,
    tokens,
    hasher,
    apple,
    mailer,
    auth,
    continuity,
    handovers,
    family,
    purge,
    realtime,
    merge,
    dishes,
    orders,
    attendance,
    mealSlots,
    mealPhotos,
    uploads: {
      storage: uploadsStorage,
      images: uploadsImages,
      config: uploadsConfig,
    },
    notifications,
    regions,
    regionResolver,
  };
}

/** 构造一个最小 ExecutionContext，模拟 HTTP 请求。 */
export function httpContext(req: {
  headers?: Record<string, string>;
  params?: Record<string, string>;
  body?: unknown;
  query?: unknown;
}): { ctx: ExecutionContext; req: Record<string, unknown> } {
  const request: Record<string, unknown> = {
    headers: req.headers ?? {},
    params: req.params ?? {},
    body: req.body ?? {},
    query: req.query ?? {},
  };
  const ctx = {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({}),
      getNext: () => undefined,
    }),
    getType: () => 'http',
    getClass: () => undefined,
    getHandler: () => undefined,
    getArgs: () => [request],
    getArgByIndex: (i: number) => [request][i],
    switchToRpc: () => ({}) as never,
    switchToWs: () => ({}) as never,
  } as unknown as ExecutionContext;
  return { ctx, req: request };
}
