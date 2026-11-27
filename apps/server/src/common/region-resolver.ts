import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { normalizeRegionLabel } from '@eatzy/shared';
import { defaultDbFile, newWithFileOnly } from 'ip2region-ts';

/**
 * 公网 IP → 城市名 的解析端口。
 *
 * 只做「纯函数式」查表：输入一个 IP 字符串，返回城市级标签（如 `'沈阳市'`），
 * 解析失败返回 `null`。实现方**不得**以任何形式持久化输入 IP。
 *
 * 拆成独立 Port 的两个理由：
 * 1. 单测可以注入确定性假实现（不依赖 11MB xdb 数据、不受离线库版本影响）；
 * 2. 未来换库（自建 geo 服务、商用 API）只需替换 provider，业务代码零改动。
 */
export const REGION_RESOLVER = Symbol('REGION_RESOLVER');

export interface RegionResolver {
  /**
   * @param ip 已确认为公网的 IPv4 字符串
   * @returns 规范化后的城市名；无法解析返回 `null`
   */
  lookupCity(ip: string): Promise<string | null>;
}

/**
 * 离线纯 JS 实现：`ip2region-ts`（无 native 编译、仓库自带 xdb）。
 *
 * 内存策略：
 * - 默认 `newWithFileOnly`，只保留 512KB 的向量索引句柄，进程常驻堆约 4MB；
 * - 绝不全量 `loadContentFromFile`（那会把 11MB xdb 读进堆，纯属浪费）。
 *
 * 惰性加载：首次查询时才打开数据文件，import 阶段零 I/O，
 * 便于无网络的 CI / 单测环境启动（真正需要解析时才可能失败并降级为 null）。
 *
 * 数据来源说明见 `docs/…`：ip2region 的 IPv4 城市库由社区维护，
 * 命中「一级市」时返回 `中国|0|江苏省|苏州市|电信` 这类管道分隔串，
 * 本实现只取第 4 段（城市），并统一规范化为 `'苏州市'`。
 * 若部署环境有更精确的 CDN/反代城市头，`RegionService` 会优先采用头部（见该文件）。
 */
@Injectable()
export class Ip2RegionResolver implements RegionResolver, OnModuleDestroy {
  private readonly logger = new Logger(Ip2RegionResolver.name);
  private searcherPromise: Promise<SearcherLike | null> | null = null;
  private disabled = false;

  async lookupCity(ip: string): Promise<string | null> {
    // 纵深防御：私网/回环地址即使被误传进来也绝不解库（库会把它们归到「内网IP」）。
    if (!isPublicIpv4(ip)) return null;
    const searcher = await this.load();
    if (!searcher) return null;
    try {
      const result = await searcher.search(ip);
      return parseIp2RegionLabel(result?.region ?? null);
    } catch (err) {
      // 单个 IP 解析异常（脏数据/库越界）不得影响请求，静默降级为 null。
      this.logger.debug(
        `ip2region lookup failed: ${(err as Error).message}`,
      );
      return null;
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.disabled = true;
    this.searcherPromise = null;
  }

  private async load(): Promise<SearcherLike | null> {
    if (this.disabled) return null;
    if (!this.searcherPromise) {
      this.searcherPromise = this.open();
    }
    return this.searcherPromise;
  }

  private async open(): Promise<SearcherLike | null> {
    try {
      const file = process.env.IP2REGION_XDB_PATH?.trim() || defaultDbFile;
      const searcher = newWithFileOnly(file);
      this.logger.log(`IP city resolver ready (offline xdb: ${file})`);
      return searcher;
    } catch (err) {
      // 数据缺失 / 依赖不可用：整体降级。异地区分直接退化为「全部同城」，
      // 宁可不拦截也绝不误杀（误判异地会锁死食客的「不回家吃饭」）。
      this.disabled = true;
      this.logger.warn(
        `IP city resolver disabled (offline xdb unavailable): ${(err as Error).message}`,
      );
      return null;
    }
  }
}

/** 只依赖库暴露的 `search` 形状，便于替换实现与单测桩。 */
type SearcherLike = Pick<ReturnType<typeof newWithFileOnly>, 'search'>;

/**
 * 解析 ip2region 的 `国家|区域|省份|城市|运营商` 串，只保留城市级标签。
 *
 * 规则：
 * - 非中国或城市段为空/`0` → 退回省份段（国家对省级异地同样有意义）；
 * - 都取不到 → `null`。
 *
 * 例：
 *  - `中国|0|江苏省|苏州市|电信` → `'苏州市'`
 *  - `中国|0|北京|北京市|联通`   → `'北京市'`
 *  - `中国|0|上海|上海市|0`      → `'上海市'`
 *  - `美国|0|加利福尼亚|0|0`     → `'加利福尼亚'`
 */
export function parseIp2RegionLabel(region: string | null): string | null {
  const normalized = normalizeRegionLabel(region);
  if (!normalized) return null;
  const parts = normalized.split('|').map((p) => p.trim());
  const city = usable(parts[3]);
  if (city) return normalizeRegionLabel(city);
  const province = usable(parts[2]);
  if (province) return normalizeRegionLabel(province);
  return null;
}

function usable(segment: string | undefined): string | null {
  if (!segment) return null;
  if (segment === '0') return null;
  return segment;
}

/**
 * 仅接受公网 IPv4 字面量（离线 xdb 为 IPv4 城市库）。
 *
 * 私网/回环/链路本地/映射地址等一律拒绝：既有隐私意义（内网地址本就没有
 * 城市语义），也避免库把它们统一归为「内网IP」后被误当成异地城市名。
 */
export function isPublicIpv4(ip: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!match) return false;
  const a = Number(match[1]);
  const b = Number(match[2]);
  const c = Number(match[3]);
  const d = Number(match[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) return false;
  if (a === 10 || a === 127 || a === 0) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT 100.64/10
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 169 && b === 254) return false;
  if (a >= 224) return false; // 组播/保留
  return true;
}
