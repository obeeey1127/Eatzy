/**
 * 智能买菜清单合并算法（前端 Mock 侧实现，行为对齐 docs/03 §6）。
 * 真实合并以内核为主，这里保证 Mock 演示与真接口形状一致：
 *  - 同食材同单位 → 求和
 *  - 同食材不同单位（个 / g）→ 双单位并排展示，不强行换算
 *  - 「适量 / 少许」→ 合并一条，标注来源菜品
 *  - is_pantry_staple 佐料 → 折叠进「家里已有」
 */
import type {
  DishDetail,
  IngredientCategory,
  MealOrder,
  ShoppingDisplayPart,
  ShoppingListItem,
  ShoppingListGroup,
  ShoppingListResponse,
  ShoppingSource,
  UnitGroup,
} from '@eatzy/shared';

interface BucketPart {
  amount: number | null;
  unit: string | null;
  unitGroup: UnitGroup;
  sources: ShoppingSource[];
}

interface Bucket {
  name: string;
  category: IngredientCategory;
  isPantryStaple: boolean;
  parts: BucketPart[];
  firstSeen: number;
}

const GROUP_ORDER: IngredientCategory[] = ['MAIN', 'AUXILIARY', 'SEASONING'];

/** 双单位并排时的展示优先级（越小越靠前） */
const UNIT_PRIORITY: Record<UnitGroup, number> = {
  COUNT: 0,
  FUZZY: 1,
  WEIGHT: 2,
  VOLUME: 3,
  SPOON: 4,
  OTHER: 5,
};

function unitGroupOf(unit: string | null, amount: number | null): UnitGroup {
  if (amount === null || unit === null) {
    return 'FUZZY';
  }
  if (unit === 'g' || unit === 'kg' || unit === '斤' || unit === '两') {
    return 'WEIGHT';
  }
  if (unit === 'ml' || unit === 'L') {
    return 'VOLUME';
  }
  if (unit === '勺' || unit === '茶匙') {
    return 'SPOON';
  }
  if (unit === '适量' || unit === '少许' || unit === '适量（合并）') {
    return 'FUZZY';
  }
  return 'COUNT';
}

function formatAmount(amount: number | null, unit: string | null): string {
  if (amount === null || unit === null) {
    return unit ?? '适量';
  }
  const pretty = Number.isInteger(amount) ? String(amount) : String(Math.round(amount * 100) / 100);
  return unit === 'g' || unit === 'ml' ? `${pretty} ${unit}` : `${pretty} ${unit}`;
}

/** 只有「未驳回」且订单已确认开火的明细才计入采购 */
export function collectIngredients(
  order: MealOrder,
  dishDetails: DishDetail[],
): { dishId: string; dishName: string; detail: DishDetail }[] {
  const dishById = new Map(dishDetails.map((detail) => [detail.id, detail]));
  const collected: { dishId: string; dishName: string; detail: DishDetail }[] = [];
  for (const item of order.items) {
    if (item.status !== 'CONFIRMED' && item.status !== 'ADJUSTED') {
      continue;
    }
    const detail = dishById.get(item.dishId);
    if (!detail) {
      continue;
    }
    collected.push({ dishId: item.dishId, dishName: item.dishName, detail });
  }
  return collected;
}

export interface BuildShoppingListInput {
  familyId: string;
  order: MealOrder;
  dishDetails: DishDetail[];
  /** 固定时间戳，便于快照对比 */
  updatedAt?: string;
}

export function buildShoppingList({
  familyId,
  order,
  dishDetails,
  updatedAt = new Date().toISOString(),
}: BuildShoppingListInput): ShoppingListResponse {
  const buckets: Bucket[] = [];
  const bucketIndex = new Map<string, number>();
  let seq = 0;

  for (const entry of collectIngredients(order, dishDetails)) {
    const multiplier = order.items.find((item) => item.dishId === entry.dishId)?.quantity ?? 1;
    for (const ingredient of entry.detail.ingredients) {
      const unitGroup =
        ingredient.unitGroup ?? unitGroupOf(ingredient.unit, ingredient.amount);
      const key = `${ingredient.nameNormalized}::${ingredient.category}`;
      const amount = ingredient.amount === null ? null : ingredient.amount * multiplier;
      const source: ShoppingSource = {
        dishId: entry.dishId,
        dishName: entry.dishName,
        amount,
        unit: ingredient.unit,
      };

      const existingIndex = bucketIndex.get(key);
      if (existingIndex === undefined) {
        bucketIndex.set(key, buckets.length);
        buckets.push({
          name: ingredient.displayName,
          category: ingredient.category,
          isPantryStaple: ingredient.isPantryStaple,
          parts: [{ amount, unit: ingredient.unit, unitGroup, sources: [source] }],
          firstSeen: seq,
        });
        seq += 1;
        continue;
      }

      const bucket = buckets[existingIndex];
      if (!bucket) {
        continue;
      }
      const partKey = `${ingredient.unit ?? 'fuzzy'}`;
      const part = bucket.parts.find((candidate) => `${candidate.unit ?? 'fuzzy'}` === partKey);
      if (!part) {
        // 同食材不同单位：保留为独立 part，界面并排展示
        bucket.parts.push({ amount, unit: ingredient.unit, unitGroup, sources: [source] });
        continue;
      }
      part.sources.push(source);
      if (part.amount !== null && amount !== null) {
        part.amount += amount;
      } else {
        // 「适量」类相加没有意义，保持 null 只累计来源
        part.amount = null;
      }
    }
  }

  const toItem = (bucket: Bucket): ShoppingListItem => {
    // 双单位展示顺序固定为「计数/模糊 → 重量 → 容量 → 勺 → 其他」，
    // 这样「2 个 + 150 g」不会因为菜品遍历顺序不同而变成「150 g + 2 个」。
    const orderedParts = [...bucket.parts].sort(
      (a, b) => UNIT_PRIORITY[a.unitGroup] - UNIT_PRIORITY[b.unitGroup],
    );
    const descriptionParts: ShoppingDisplayPart[] = orderedParts.map((part) => ({
      text: formatAmount(part.amount, part.unit),
      amount: part.amount,
      unit: part.unit,
    }));
    const isFuzzy = bucket.parts.length === 1 && bucket.parts[0]?.amount === null;
    const single = bucket.parts.length === 1 ? bucket.parts[0] : undefined;
    const sources = bucket.parts.flatMap((part) => part.sources);
    const sourceCount = new Set(sources.map((source) => source.dishName)).size;

    const displayText = isFuzzy
      ? `适量${sourceCount > 1 ? `（合并 ×${sourceCount} 道）` : ''}`
      : descriptionParts.map((part) => part.text).join(' + ');

    return {
      // 生成 uuid 形状的稳定 ID（Mock 侧重算也能对上同一行）
      id: `00000000-0000-4000-8000-${String(bucket.firstSeen + 1).padStart(12, '0')}`,
      orderId: order.id,
      familyId,
      nameNormalized: bucket.name,
      displayName: bucket.name,
      displayText,
      displayParts: descriptionParts,
      totalAmount: single && single.amount !== null ? single.amount : null,
      unit: single?.unit ?? null,
      unitGroup: single?.unitGroup ?? (bucket.parts.length > 1 ? 'OTHER' : 'FUZZY'),
      category: bucket.category,
      isPantryStaple: bucket.isPantryStaple,
      inPantrySection: bucket.isPantryStaple,
      isManual: false,
      sources,
      isBought: false,
      updatedAt,
    };
  };

  const byCategory = new Map<IngredientCategory, ShoppingListItem[]>();
  const pantryItems: ShoppingListItem[] = [];

  for (const bucket of buckets) {
    const item = toItem(bucket);
    if (bucket.isPantryStaple) {
      pantryItems.push(item);
      continue;
    }
    const list = byCategory.get(bucket.category) ?? [];
    list.push(item);
    byCategory.set(bucket.category, list);
  }

  const groups: ShoppingListGroup[] = GROUP_ORDER.filter((category) => category !== 'SEASONING')
    .map((category) => ({
      category,
      items: byCategory.get(category) ?? [],
    }))
    .filter((group) => group.items.length > 0);

  // 主料、辅料之外若还有非折叠的佐料，仍要出现在三栏里（不让家人漏买）
  const looseSeasonings = byCategory.get('SEASONING') ?? [];
  if (looseSeasonings.length > 0) {
    groups.push({ category: 'SEASONING', items: looseSeasonings });
  }

  return { orderId: order.id, groups, pantryItems };
}