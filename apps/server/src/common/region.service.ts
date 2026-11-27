import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  isDifferentRegion,
  isLongTermAwayFromChef,
  normalizeRegionLabel,
  type MemberRole,
} from '@eatzy/shared';
import { CLOCK, type Clock } from './clock';
import { REGION_RESOLVER, type RegionResolver } from './region-resolver';
import { APP_CONFIG, type AppConfig } from './config/app-config';
import {
  REPOSITORIES,
  type MemberWithUser,
  type Repositories,
} from '../db/repositories/ports';

/** 同城 1 小时节流：避免每个请求都写库。 */
export const REGION_REFRESH_INTERVAL_MS = 60 * 60 * 1000;

/** 反代 / CDN 注入的城市头（按可信度排序）。 */
const CITY_HEADERS = ['cf-ipcity', 'x-geo-city', 'x-real-city'] as const;
/** 仅在非生产环境接受的城市头（联调/自动化测试用）。 */
const TEST_CITY_HEADER = 'x-test-region';

/** express 请求的最小形状（不依赖 @types/express 的具体版本）。 */
export interface RegionRequestLike {
  headers?: Record<string, string | string[] | undefined>;
  ip?: string;
  socket?: { remoteAddress?: string | null };
}

/**
 * 城市级地区服务（v2.3）。
 *
 * 隐私底线（不可协商）：
 * 1. **裸 IP 只在内存里停留一瞬**：解析成城市名后立即丢弃，绝不落库、绝不出现在
 *    响应或日志里；
 * 2. 落库的只有 `users.last_region`（城市名）与 `family_members.away_since`；
 * 3. 拿不到可信城市（内网/回环/解析失败）时一律视为「未采集」，
 *    下游按同城处理 —— 宁可漏拦，绝不误判异地。
 *
 * 解析优先级：
 *   1. 反代/CDN 注入的城市头（`cf-ipcity` → `x-geo-city` → `x-real-city`）；
 *      `NODE_ENV !== 'production'` 时额外接受 `x-test-region`；
 *   2. 否则取客户端公网 IP 走离线纯 JS 城市库（`REGION_RESOLVER`）。
 */
@Injectable()
export class RegionService {
  private readonly logger = new Logger(RegionService.name);

  constructor(
    @Inject(REPOSITORIES) private readonly repos: Repositories,
    @Inject(REGION_RESOLVER) private readonly resolver: RegionResolver,
    @Inject(CLOCK) private readonly clock: Clock,
    /** 非生产环境才接受 `x-test-region` 联调头。 */
    @Optional()
    @Inject(APP_CONFIG)
    private readonly config?: AppConfig,
  ) {}

  private get isProduction(): boolean {
    return this.config?.nodeEnv === 'production';
  }

  // ============ 请求级：解析地区 ============

  /**
   * 从请求头/连接里解析出城市名（脱敏，不返回任何 IP 信息）。
   *
   * 全部失败或命中私网地址时返回 `null`。
   */
  async resolveRequestRegion(
    req: RegionRequestLike,
  ): Promise<string | null> {
    // ① 反代/CDN 城市头优先（最精确，且无需本地库）
    const headerCity = this.readCityHeader(req.headers);
    if (headerCity) return headerCity;

    // ② 离线库解析公网 IP
    const ip = extractClientIp(req);
    if (!ip) return null;
    return this.resolver.lookupCity(ip);
  }

  private readCityHeader(
    headers: Record<string, string | string[] | undefined> | undefined,
  ): string | null {
    if (!headers) return null;
    for (const name of CITY_HEADERS) {
      const city = normalizeRegionLabel(decodeHeaderValue(firstHeader(headers[name])));
      if (city) return city;
    }
    if (!this.isProduction) {
      const testCity = normalizeRegionLabel(
        decodeHeaderValue(firstHeader(headers[TEST_CITY_HEADER])),
      );
      if (testCity) return testCity;
    }
    return null;
  }

  // ============ 写库：记录用户地区（节流） ============

  /**
   * 记录某用户当前所在城市，并在必要时同步该用户所在全部活跃家庭的 `away_since`。
   *
   * 节流：城市未变化且距上次写入 < 1h 时**不写库**（返回 `false`）。
   * 城市变化时立即写库并 `await` 完成同步，保证本次请求（O18/O19/O2/F5）
   * 读到的异地状态就是最新的。
   *
   * 该方法设计为「绝不抛错」：地区追踪是旁路能力，异常必须静默降级，
   * 不能把主业务（点菜/考勤/成员列表）拖下水。
   */
  async recordUserRegion(
    userId: string,
    region: string | null,
    now: Date = this.clock.now(),
  ): Promise<boolean> {
    const city = normalizeRegionLabel(region);
    // 未采集城市：不写库、不同步（保留旧的 lastRegion，避免一次解析失败就抹掉历史）。
    if (!city) return false;

    try {
      const user = await this.repos.users.findById(userId);
      if (!user || user.status !== 'active') return false;

      const sameCity = user.lastRegion === city;
      const fresh =
        user.lastRegionUpdatedAt !== null &&
        now.getTime() - user.lastRegionUpdatedAt.getTime() <
          REGION_REFRESH_INTERVAL_MS;
      // 同城且在节流窗口内 → 什么都不做。
      if (sameCity && fresh) return false;

      await this.repos.users.updateLastRegion(userId, {
        lastRegion: city,
        lastRegionUpdatedAt: now,
      });

      // 城市变化才需要重算异地区间；仅刷新时间戳时无需触碰家庭成员。
      if (!sameCity) {
        await this.syncUserFamilies(userId, now);
      }
      return true;
    } catch (err) {
      this.logger.warn(
        `recordUserRegion failed for user ${userId}: ${(err as Error).message}`,
      );
      return false;
    }
  }

  /** 该用户所在的全部活跃家庭，逐个重算 away_since。 */
  private async syncUserFamilies(userId: string, now: Date): Promise<void> {
    const memberships = await this.repos.families.listActiveForUser(userId);
    for (const membership of memberships) {
      await this.syncFamilyAwaySince(membership.family.id, now);
    }
  }

  // ============ 家庭级：重算 away_since ============

  /**
   * 重算某家庭全部成员的 `away_since`（大厨恒为 null）。
   *
   * 幂等语义（这是「连续异地」的关键，避免时间漂移）：
   * - 与大厨不同城市：保留原有 `away_since`；原本为 null 则置为 `now`；
   * - 与大厨同城 / 任一城市未采集：置为 `null`（重新开始计时）。
   *
   * 调用点：
   * - 用户地区变化（本服务内部）；
   * - 大厨交接完成（切大厨后所有成员相对新大厨重算）；
   * - 新成员加入家庭；
   * - 成员被移除/退出（剩余成员不受影响，但保持一致重算）。
   */
  async syncFamilyAwaySince(
    familyId: string,
    now: Date = this.clock.now(),
  ): Promise<void> {
    try {
      const members = await this.repos.familyMembers.listActive(familyId);
      if (members.length === 0) return;
      const chef = members.find((m) => m.membership.role === 'CHEF');
      const chefRegion = chef?.user.lastRegion ?? null;

      for (const member of members) {
        const next = computeAwaySince({
          member,
          chefRegion,
          now,
        });
        const current = member.membership.awaySince;
        if (sameInstant(current, next)) continue;
        await this.repos.familyMembers.setAwaySince(
          familyId,
          member.membership.userId,
          next,
        );
      }
    } catch (err) {
      this.logger.warn(
        `syncFamilyAwaySince failed for family ${familyId}: ${(err as Error).message}`,
      );
    }
  }

  /** 计算单个成员的 `isAwayFromChef`（供业务层复用，不落库）。 */
  static isAwayFromChef(
    memberRegion: string | null | undefined,
    chefRegion: string | null | undefined,
  ): boolean {
    return isDifferentRegion(memberRegion, chefRegion);
  }
}

/**
 * 纯函数：给定成员 + 大厨城市 + now，算出该成员应有的 `away_since`。
 *
 * - 大厨自己：恒 null；
 * - 与大厨同城/城市未采集：null；
 * - 异地：沿用旧值（无旧值则从 now 开始计时）。
 */
export function computeAwaySince(input: {
  member: Pick<MemberWithUser, 'membership' | 'user'>;
  chefRegion: string | null;
  now: Date;
}): Date | null {
  const { member, chefRegion, now } = input;
  if ((member.membership.role as MemberRole) === 'CHEF') return null;
  const away = isDifferentRegion(member.user.lastRegion ?? null, chefRegion);
  if (!away) return null;
  return member.membership.awaySince ?? now;
}

function sameInstant(a: Date | null, b: Date | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return a.getTime() === b.getTime();
}

// ============ 成员异地状态（F5 / O18-O20 / O2 共用） ============

/** 单个成员的异地展示态（脱敏城市 + 是否异地 + 是否长期异地）。 */
export interface MemberAwayStatus {
  lastRegion: string | null;
  isAwayFromChef: boolean;
  isLongTermAway: boolean;
  /** ISO 时间串；大厨或同城时为 null。 */
  awaySince: string | null;
}

/**
 * 纯函数：给定成员、大厨城市与 now，算出该成员的异地展示态。
 *
 * - 大厨：恒 `isAwayFromChef=false, isLongTermAway=false, awaySince=null`；
 * - 城市未采集（任一方为 null）：不判异地，避免误杀；
 * - 异地但不足 `LONG_TERM_AWAY_DAYS` 天：`isAwayFromChef=true, isLongTermAway=false`；
 * - 连续 ≥ 7 天：`isLongTermAway=true`（移出家庭常住人数）。
 */
export function describeMemberAway(input: {
  role: MemberRole;
  lastRegion: string | null;
  awaySince: Date | null;
  chefRegion: string | null;
  nowMs: number;
}): MemberAwayStatus {
  const lastRegion = normalizeRegionLabel(input.lastRegion);
  if (input.role === 'CHEF') {
    return {
      lastRegion,
      isAwayFromChef: false,
      isLongTermAway: false,
      awaySince: null,
    };
  }
  const isAway = isDifferentRegion(lastRegion, input.chefRegion);
  if (!isAway) {
    return { lastRegion, isAwayFromChef: false, isLongTermAway: false, awaySince: null };
  }
  const awaySinceIso = input.awaySince ? input.awaySince.toISOString() : null;
  const isLongTermAway = isLongTermAwayFromChef({
    isAwayFromChef: true,
    awaySince: awaySinceIso,
    nowMs: input.nowMs,
  });
  return {
    lastRegion,
    isAwayFromChef: true,
    isLongTermAway,
    awaySince: awaySinceIso,
  };
}

/**
 * 为一个家庭成员列表批量计算异地展示态（按 userId 索引）。
 *
 * 大厨城市取列表中唯一的 CHEF；家庭无大厨时 `chefRegion` 为 null，
 * 此时所有成员一律视为「不异地」（保守策略）。
 */
export function describeFamilyAway(
  members: readonly Pick<MemberWithUser, 'membership' | 'user'>[],
  nowMs: number,
): Map<string, MemberAwayStatus> {
  const chef = members.find((m) => m.membership.role === 'CHEF');
  const chefRegion = chef?.user.lastRegion ?? null;
  const out = new Map<string, MemberAwayStatus>();
  for (const member of members) {
    out.set(
      member.membership.userId,
      describeMemberAway({
        role: member.membership.role as MemberRole,
        lastRegion: member.user.lastRegion ?? null,
        awaySince: member.membership.awaySince,
        chefRegion,
        nowMs,
      }),
    );
  }
  return out;
}

function firstHeader(
  value: string | string[] | undefined,
): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

/** 兼容反代/CDN 对非 ASCII 城市名的 URL 编码（如 `%E6%B2%88%E9%98%B3%E5%B8%82`）。 */
function decodeHeaderValue(raw: string | null): string | null {
  if (!raw) return null;
  if (!raw.includes('%')) return raw;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

// ============ 客户端 IP 提取（全程不落库/不打日志） ============

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/**
 * 按可信度顺序提取客户端公网 IP；命中私网/回环/链路本地时返回 `null`。
 *
 * 顺序：`cf-connecting-ip` → `x-real-ip` → `x-forwarded-for`（首个非内网）
 *      → `req.ip` → `req.socket.remoteAddress`。
 *
 * 「首个非内网」是有意为之：`x-forwarded-for` 是逗号分隔的链条，
 * 最左侧是原始客户端，但中间可能夹着内网反代；跳过内网即可拿到真实公网入口。
 */
export function extractClientIp(req: RegionRequestLike): string | null {
  const candidates: string[] = [];
  const push = (raw: string | string[] | undefined) => {
    const value = firstHeader(raw);
    if (value) candidates.push(value.trim());
  };
  push(req.headers?.['cf-connecting-ip']);
  push(req.headers?.['x-real-ip']);

  const xff = firstHeader(req.headers?.['x-forwarded-for']);
  if (xff) {
    for (const part of xff.split(',')) {
      const trimmed = part.trim();
      if (trimmed) candidates.push(trimmed);
    }
  }
  push(req.ip ?? undefined);
  push(req.socket?.remoteAddress ?? undefined);

  for (const candidate of candidates) {
    const ip = normalizeIp(candidate);
    if (!ip) continue;
    if (isPrivateIp(ip)) continue;
    return ip;
  }
  return null;
}

/** 去掉 IPv6 的 `::ffff:` 映射前缀与端口，统一成纯地址。 */
export function normalizeIp(raw: string): string | null {
  let ip = raw.trim();
  if (!ip) return null;
  // 形如 `1.2.3.4:5678`（部分反代会把端口带进头里）
  const v4WithPort = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(ip);
  if (v4WithPort) ip = v4WithPort[1]!;
  // IPv6 方括号形式 [::1]:port
  const bracket = /^\[(.+)\](?::\d+)?$/.exec(ip);
  if (bracket) ip = bracket[1]!;
  // ::ffff:1.2.3.4 → 1.2.3.4
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (mapped) ip = mapped[1]!;
  return ip.length > 0 ? ip : null;
}

/**
 * 私网 / 回环 / 链路本地判定（IPv4 + IPv6）。
 *
 * 命中即表示「无法可靠定位到城市」，必须按未采集处理，
 * 否则本地开发环境会被误判为异地，直接锁死食客的点菜与考勤。
 */
export function isPrivateIp(ip: string): boolean {
  // IPv6
  if (ip.includes(':')) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    // 唯一本地地址 fc00::/7
    if (/^f[cd][0-9a-f]{2}:/.test(lower)) return true;
    // 链路本地 fe80::/10
    if (/^fe[89ab][0-9a-f]:/.test(lower)) return true;
    // IPv4 映射地址（理论上 normalizeIp 已剥离，这里兜底）
    if (lower.startsWith('::ffff:')) {
      const mapped = lower.slice('::ffff:'.length);
      if (IPV4_RE.test(mapped)) return isPrivateIpv4(mapped);
    }
    return false;
  }
  if (!IPV4_RE.test(ip)) return true; // 非法/未知格式：保守当作不可用
  return isPrivateIpv4(ip);
}

function isPrivateIpv4(ip: string): boolean {
  const m = IPV4_RE.exec(ip);
  if (!m) return true;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const c = Number(m[3]);
  const d = Number(m[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) return true;
  if (a === 127) return true; // 回环
  if (a === 10) return true; // 10/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 运营商级 NAT 100.64/10
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16/12
  if (a === 192 && b === 168) return true; // 192.168/16
  if (a === 169 && b === 254) return true; // 链路本地 169.254/16
  if (a === 0) return true; // 0.0.0.0/8
  if (a >= 224) return true; // 组播/保留
  return false;
}
