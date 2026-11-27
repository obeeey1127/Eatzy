/**
 * v2.4「照这顿点」纯函数层（docs/07 §4.6）。
 *
 * 为什么做成纯函数而不是塞进 ReorderSheet：
 *  1) 过滤顺序是**有副作用的可读性陷阱**（驳回 → 下架 → 非本餐菜 → 家人已点 → 限量截断），
 *     写进 700 行组件里没人能验证它是否与约定一致；
 *  2) Mock 单机与真机必须给出同一份结果，纯函数是唯一能保证这件事的地方；
 *  3) 单测 / 后续迭代（比如加「连带口味」）只改这一处。
 */
import {
  dishMatchesMealType,
  type DishSummary,
  type MealOrder,
  type MealType,
  type OrderItem,
} from '@eatzy/shared';

/** 一道菜没被带上的原因（用于 Toast 汇报，措辞必须是人话） */
export type ReorderSkipReason = 'REMOVED' | 'NOT_CHEF' | 'MEAL_TYPE' | 'TAKEN' | 'NO_QUOTA';

export interface ReorderSkip {
  dishName: string;
  reason: ReorderSkipReason;
  /** 给人看的一句话，直接拼进 Toast */
  label: string;
}

export interface ReorderPlan {
  /** 真正会写进购物车的菜 */
  picks: DishSummary[];
  /** 没带上的菜及原因 */
  skipped: ReorderSkip[];
  /** 本餐剩余名额 */
  remaining: number;
}

const REASON_LABEL: Record<ReorderSkipReason, string> = {
  REMOVED: '已下架',
  NOT_CHEF: '不属于当前大厨',
  MEAL_TYPE: '非本餐菜',
  TAKEN: '家人已点',
  NO_QUOTA: '超出本餐名额',
};

export interface BuildReorderPlanInput {
  /** 源订单（已完结的那一餐） */
  sourceOrder: MealOrder;
  targetMealType: MealType;
  /** 家里还在的菜品（已排除软删除） */
  dishes: readonly DishSummary[];
  /** 当前大厨 userId（null = 家庭休眠，全部视为不属于大厨） */
  chefUserId: string | null;
  /** 目标餐次已有订单的明细（可能为空） */
  targetItems: readonly OrderItem[];
  /** 目标餐次点菜上限 */
  dishLimit: number;
  /** 目标餐次已被点上的有效菜数（非 REJECTED） */
  existingActiveDishCount: number;
}

/**
 * 按 docs/07 §4.6 的顺序生成「照这顿点」计划：
 *  ① 源订单里 `status !== 'REJECTED'` 的明细；
 *  ② 菜品不存在 / 已软删 → 已下架；
 *  ③ `dish.createdBy !== 当前大厨` → 不属于当前大厨；
 *  ④ `!dishMatchesMealType` → 非本餐菜；
 *  ⑤ 目标餐次已有非 REJECTED 同名菜 → 家人已点；
 *  ⑥ 按剩余名额截断（`remaining = max(0, dishLimit - existingActiveDishCount)`）。
 */
export function buildReorderPlan(input: BuildReorderPlanInput): ReorderPlan {
  const {
    sourceOrder,
    targetMealType,
    dishes,
    chefUserId,
    targetItems,
    dishLimit,
    existingActiveDishCount,
  } = input;

  const dishById = new Map(dishes.map((dish) => [dish.id, dish]));
  const takenDishIds = new Set(
    targetItems.filter((item) => item.status !== 'REJECTED').map((item) => item.dishId),
  );

  const remaining = Math.max(0, dishLimit - existingActiveDishCount);
  const picks: DishSummary[] = [];
  const skipped: ReorderSkip[] = [];
  const seen = new Set<string>();

  for (const item of sourceOrder.items) {
    if (item.status === 'REJECTED') {
      continue;
    }
    // 源订单内理论上不会有重复菜；出现也只带一次
    if (seen.has(item.dishId)) {
      continue;
    }
    seen.add(item.dishId);

    const dish = dishById.get(item.dishId);
    if (!dish) {
      skipped.push({ dishName: item.dishName, reason: 'REMOVED', label: REASON_LABEL.REMOVED });
      continue;
    }
    if (!chefUserId || dish.createdBy !== chefUserId) {
      skipped.push({ dishName: dish.name, reason: 'NOT_CHEF', label: REASON_LABEL.NOT_CHEF });
      continue;
    }
    if (!dishMatchesMealType(dish.mealTypes, targetMealType)) {
      skipped.push({ dishName: dish.name, reason: 'MEAL_TYPE', label: REASON_LABEL.MEAL_TYPE });
      continue;
    }
    if (takenDishIds.has(dish.id)) {
      skipped.push({ dishName: dish.name, reason: 'TAKEN', label: REASON_LABEL.TAKEN });
      continue;
    }
    if (picks.length >= remaining) {
      skipped.push({ dishName: dish.name, reason: 'NO_QUOTA', label: REASON_LABEL.NO_QUOTA });
      continue;
    }
    picks.push(dish);
  }

  return { picks, skipped, remaining };
}

/**
 * 把计划翻成一句 Toast（docs/07 §4.6 的 6/7 条）：
 * - 有带入：`已带入 2 道，1 道非本餐菜已跳过`
 * - 一道都没带入且是名额问题：`本餐已点满 5 道，先调整一下再带菜吧`
 */
export function describeReorderResult(plan: ReorderPlan, dishLimit: number): string {
  const total = plan.picks.length + plan.skipped.length;
  if (plan.picks.length === 0) {
    if (plan.skipped.every((item) => item.reason === 'NO_QUOTA')) {
      return `本餐已点满 ${dishLimit} 道，先调整一下再带菜吧`;
    }
    if (plan.skipped.length === 0) {
      return '这一顿没有可以带过来的菜';
    }
    return `没有能带过来的菜（${summarizeSkips(plan.skipped)}）`;
  }
  const head = `已带入 ${plan.picks.length} 道`;
  if (plan.skipped.length === 0) {
    return total > 0 ? `${head}，可以提交了` : head;
  }
  return `${head}，${summarizeSkips(plan.skipped)}`;
}

/** 按原因归并：`1 道非本餐菜已跳过，1 道家人已点已跳过` */
export function summarizeSkips(skipped: readonly ReorderSkip[]): string {
  const order: ReorderSkipReason[] = ['REMOVED', 'NOT_CHEF', 'MEAL_TYPE', 'TAKEN', 'NO_QUOTA'];
  const buckets = new Map<ReorderSkipReason, number>();
  for (const item of skipped) {
    buckets.set(item.reason, (buckets.get(item.reason) ?? 0) + 1);
  }
  return order
    .filter((reason) => (buckets.get(reason) ?? 0) > 0)
    .map((reason) => `${buckets.get(reason)} 道${REASON_LABEL[reason]}已跳过`)
    .join('，');
}
