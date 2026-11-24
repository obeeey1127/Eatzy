/**
 * 菜品图片解析（v1.8）。
 *
 * 为什么单独一个文件：
 *  「这道菜长什么样」在订单明细、三餐看板、菜库、向导里都要用，规则却只有一条——
 *  先用明细自带的 `dishCoverUrl`（v1.8 新增，后端随单返回，离线也准），
 *  缺省时再按 `dishId` 回菜库补查 `thumbUrl ?? coverUrl`（老数据 / 老后端没有这个字段）。
 *  抄到四个页面里必然出现「有的地方有图、有的地方是白块」。
 */
import type { DishSummary } from '@eatzy/shared';

import { resolveImageUrl } from './remote';

export interface DishImageSource {
  dishId: string;
  dishCoverUrl?: string | null;
}

/** 返回可直接喂给 `<Image source={{ uri }} />` 的绝对地址；完全没有图时返回 null */
export function resolveDishImageUrl(
  item: DishImageSource,
  dishes: readonly DishSummary[],
): string | null {
  const direct = resolveImageUrl(item.dishCoverUrl ?? null);
  if (direct) {
    return direct;
  }
  const dish = dishes.find((candidate) => candidate.id === item.dishId);
  return resolveImageUrl(dish?.thumbUrl ?? dish?.coverUrl ?? null);
}

/** 菜名首字：无封面图时的瓷盘占位字 */
export function dishInitial(name: string): string {
  return name.trim().slice(0, 1) || '菜';
}
