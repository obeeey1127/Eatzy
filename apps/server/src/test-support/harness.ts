import { createHash } from 'node:crypto';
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
  notifications: NotificationsService;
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
  const continuity = new ChefContinuityService(repos, clock);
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
  );
  const purge = new AccountPurgeService(repos, config, clock, continuity);
  const handovers = new ChefHandoverService(
    repos,
    clock,
    realtime,
    push,
    notifications,
  );
  const dishes = new DishesService(repos, clock, merge, realtime);
  const orders = new OrdersService(repos, clock, merge, realtime, push, notifications);
  const attendance = new MealAttendanceService(repos, clock, realtime, notifications);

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
    notifications,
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
