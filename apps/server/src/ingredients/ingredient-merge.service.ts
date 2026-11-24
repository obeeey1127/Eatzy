import { Inject, Injectable } from '@nestjs/common';
import type { IngredientCategory, UnitGroup } from '@eatzy/shared';
import {
  formatNumber,
  normalizeIngredientName,
  normalizeUnit,
} from './ingredient-normalizer';
import type { ShoppingListRecord } from '../db/repositories/ports';

/** 合并输入：一道菜的一行配料（已确定该菜被点几份）。 */
export interface MergeSourceRow {
  dishId: string;
  dishName: string;
  /** 该菜在本餐次的份数；FUZZY 行不乘（保持「适量」）。 */
  quantity: number;
  displayName: string;
  amount: number | null;
  unit: string | null;
  category: IngredientCategory;
  isPantryStaple: boolean;
}

export interface MergedDisplayPart {
  text: string;
  amount?: number | null;
  unit?: string | null;
}

export interface MergedSource {
  dishId?: string;
  dishName: string;
  amount: number | null;
  unit: string | null;
}

export interface MergedShoppingItem {
  nameNormalized: string;
  displayName: string;
  displayText: string;
  displayParts: MergedDisplayPart[];
  totalAmount: number | null;
  unit: string | null;
  unitGroup: UnitGroup;
  category: IngredientCategory;
  isPantryStaple: boolean;
  sources: MergedSource[];
}

/** 落库行（不含 id/时间戳，由仓库补齐）。 */
export type ShoppingListInsert = Omit<
  ShoppingListRecord,
  'id' | 'createdAt' | 'updatedAt'
>;

const CATEGORY_PRIORITY: Record<IngredientCategory, number> = {
  MAIN: 3,
  AUXILIARY: 2,
  SEASONING: 1,
};

/**
 * 展示顺序：COUNT 在前（「2 个 + 150 g」是 docs/03 §6.3 的规范示例），
 * 其后 WEIGHT → VOLUME → SPOON → OTHER → FUZZY。
 */
const GROUP_PRIORITY: Record<UnitGroup, number> = {
  COUNT: 6,
  WEIGHT: 5,
  VOLUME: 4,
  SPOON: 3,
  OTHER: 2,
  FUZZY: 1,
};

/** WEIGHT 基准 g / VOLUME 基准 ml 的展示格式化。 */
function formatBaseTotal(total: number, group: 'WEIGHT' | 'VOLUME'): string {
  const bigUnit = group === 'WEIGHT' ? 'kg' : 'L';
  const baseUnit = group === 'WEIGHT' ? 'g' : 'ml';
  if (total >= 1000) {
    return `${formatNumber(total / 1000)} ${bigUnit}`;
  }
  return `${formatNumber(total)} ${baseUnit}`;
}

/**
 * 食材归一化与智能单位合并引擎（docs/03 §6.3）。
 *
 * 纯计算 + 可注入服务：建菜时复用名称/单位归一化，开火时生成采购清单。
 */
@Injectable()
export class IngredientMergeService {
  /** 单行配料 → 归一化后的落库字段（建菜用）。 */
  normalizeIngredient(input: {
    displayName: string;
    amount: number | null;
    unit: string | null;
  }): {
    nameNormalized: string;
    displayName: string;
    amount: string | null;
    unit: string | null;
    unitGroup: UnitGroup;
  } {
    const nameNormalized = normalizeIngredientName(input.displayName);
    const normalizedUnit = normalizeUnit(input.unit);
    const amount =
      normalizedUnit.group === 'FUZZY' || input.amount === null
        ? null
        : input.amount;
    return {
      nameNormalized,
      displayName: input.displayName.trim(),
      amount: amount === null ? null : formatNumber(amount),
      unit: normalizedUnit.unit,
      unitGroup: normalizedUnit.group,
    };
  }

  /**
   * 合并某餐次全部 CONFIRMED/ADJUSTED 菜品配料。
   * 返回按分组排序的采购清单草稿（不含手动增补项）。
   */
  merge(rows: MergeSourceRow[]): MergedShoppingItem[] {
    const groups = new Map<
      string,
      {
        nameNormalized: string;
        displayName: string;
        category: IngredientCategory;
        rows: MergeSourceRow[];
      }
    >();

    for (const row of rows) {
      const nameNormalized = normalizeIngredientName(row.displayName);
      if (nameNormalized.length === 0) continue;
      const key = nameNormalized;
      const existing = groups.get(key);
      if (existing) {
        existing.rows.push(row);
        // 类别冲突取最高优先级
        if (
          CATEGORY_PRIORITY[row.category] >
          CATEGORY_PRIORITY[existing.category]
        ) {
          existing.category = row.category;
        }
      } else {
        groups.set(key, {
          nameNormalized,
          displayName: row.displayName.trim(),
          category: row.category,
          rows: [row],
        });
      }
    }

    const out: MergedShoppingItem[] = [];
    for (const group of groups.values()) {
      out.push(this.mergeGroup(group));
    }
    // 稳定排序：类别（主料→辅料→佐料）→ 名称。
    return out.sort((a, b) => {
      const cat =
        CATEGORY_PRIORITY[b.category] - CATEGORY_PRIORITY[a.category];
      if (cat !== 0) return cat;
      return a.nameNormalized.localeCompare(b.nameNormalized);
    });
  }

  private mergeGroup(group: {
    nameNormalized: string;
    displayName: string;
    category: IngredientCategory;
    rows: MergeSourceRow[];
  }): MergedShoppingItem {
    const sources: MergedSource[] = [];
    const fuzzySources: MergedSource[] = [];

    // 可换算组：按基准累加
    const weight = { total: 0, count: 0 };
    const volume = { total: 0, count: 0 };
    // 不可换算组：按字面单位累加
    const literalUnits = new Map<
      string,
      { group: UnitGroup; total: number }
    >();

    for (const row of group.rows) {
      const normalizedUnit = normalizeUnit(row.unit);
      const quantity = Math.max(1, row.quantity || 1);
      const rawAmount = row.amount;

      if (
        normalizedUnit.group === 'FUZZY' ||
        rawAmount === null ||
        !Number.isFinite(rawAmount)
      ) {
        // 适量类不乘份数
        fuzzySources.push({
          dishId: row.dishId,
          dishName: row.dishName,
          amount: null,
          unit: normalizedUnit.unit,
        });
        continue;
      }

      const scaled = rawAmount * quantity;
      sources.push({
        dishId: row.dishId,
        dishName: row.dishName,
        amount: scaled,
        unit: normalizedUnit.unit ?? row.unit,
      });

      if (normalizedUnit.group === 'WEIGHT') {
        weight.total += scaled * normalizedUnit.factor;
        weight.count += 1;
      } else if (normalizedUnit.group === 'VOLUME') {
        volume.total += scaled * normalizedUnit.factor;
        volume.count += 1;
      } else {
        const unitKey = normalizedUnit.unit ?? '';
        const bucket = literalUnits.get(unitKey);
        if (bucket) {
          bucket.total += scaled * normalizedUnit.factor;
        } else {
          literalUnits.set(unitKey, {
            group: normalizedUnit.group,
            total: scaled * normalizedUnit.factor,
          });
        }
      }
    }

    // 组装展示片段
    const parts: { text: string; amount: number; unit: string; group: UnitGroup }[] =
      [];
    if (weight.count > 0) {
      parts.push({
        text: formatBaseTotal(weight.total, 'WEIGHT'),
        amount: Math.round(weight.total * 1000) / 1000,
        unit: 'g',
        group: 'WEIGHT',
      });
    }
    if (volume.count > 0) {
      parts.push({
        text: formatBaseTotal(volume.total, 'VOLUME'),
        amount: Math.round(volume.total * 1000) / 1000,
        unit: 'ml',
        group: 'VOLUME',
      });
    }
    for (const [unit, bucket] of literalUnits) {
      const amount = Math.round(bucket.total * 1000) / 1000;
      parts.push({
        text: `${formatNumber(amount)} ${unit}`.trim(),
        amount,
        unit,
        group: bucket.group,
      });
    }
    parts.sort((a, b) => GROUP_PRIORITY[b.group] - GROUP_PRIORITY[a.group]);

    const allSources = [...sources, ...fuzzySources];
    const isPantryStaple = group.rows.every((r) => r.isPantryStaple);

    if (parts.length === 0) {
      // 纯 FUZZY：合并为一条「适量」
      return {
        nameNormalized: group.nameNormalized,
        displayName: group.nameNormalized,
        displayText: '适量',
        displayParts: [{ text: '适量', amount: null, unit: null }],
        totalAmount: null,
        unit: null,
        unitGroup: 'FUZZY',
        category: group.category,
        isPantryStaple,
        sources: allSources,
      };
    }

    if (parts.length === 1 && fuzzySources.length === 0) {
      const part = parts[0]!;
      return {
        nameNormalized: group.nameNormalized,
        displayName: group.nameNormalized,
        displayText: part.text,
        displayParts: [
          { text: part.text, amount: part.amount, unit: part.unit },
        ],
        totalAmount: part.amount,
        unit: part.unit,
        unitGroup: part.group,
        category: group.category,
        isPantryStaple,
        sources: allSources,
      };
    }

    // 多单位并存（如「2 个 + 150 g」）：单条记录，totalAmount=null。
    const displayParts: MergedDisplayPart[] = parts.map((p) => ({
      text: p.text,
      amount: p.amount,
      unit: p.unit,
    }));
    if (fuzzySources.length > 0) {
      displayParts.push({ text: '适量', amount: null, unit: null });
    }
    return {
      nameNormalized: group.nameNormalized,
      displayName: group.nameNormalized,
      displayText: displayParts.map((p) => p.text).join(' + '),
      displayParts,
      // 仅一种可换算单位时仍保留其基准与总量（fuzzy 只是追加展示）。
      totalAmount: parts.length === 1 ? parts[0]!.amount : null,
      unit: parts.length === 1 ? parts[0]!.unit : null,
      unitGroup:
        parts.length === 1
          ? parts[0]!.group
          : parts.every((p) => p.group === parts[0]!.group)
            ? parts[0]!.group
            : 'OTHER',
      category: group.category,
      isPantryStaple,
      sources: allSources,
    };
  }

  /**
   * 把合并结果转成落库行，并保留既有手动项与已购状态。
   *
   * - 自动项（isManual=false）按合并结果重新生成；
   * - `existing` 中 `is_manual=true` 的项原样保留；
   * - 自动项按 `nameNormalized` 匹配既有行，沿用其 `isBought` 与大厨手动调整过的
   *   `isPantryStaple`（「常备调料 / 今日必买」分组重新开火后不丢失）。
   */
  buildRegeneratedItems(input: {
    orderId: string;
    familyId: string;
    merged: MergedShoppingItem[];
    existing: ShoppingListRecord[];
  }): ShoppingListInsert[] {
    const manualItems = input.existing.filter((i) => i.isManual);
    const previousByName = new Map<string, ShoppingListRecord>();
    for (const item of input.existing) {
      if (item.isManual) continue;
      if (!previousByName.has(item.nameNormalized)) {
        previousByName.set(item.nameNormalized, item);
      }
    }

    const autoRows: ShoppingListInsert[] = input.merged.map((item) => {
      const prev = previousByName.get(item.nameNormalized);
      return {
        orderId: input.orderId,
        familyId: input.familyId,
        nameNormalized: item.nameNormalized,
        displayText: item.displayText,
        displayParts: item.displayParts,
        totalAmount:
          item.totalAmount === null ? null : formatNumber(item.totalAmount),
        unit: item.unit,
        unitGroup: item.unitGroup,
        category: item.category,
        isPantryStaple: prev ? prev.isPantryStaple : item.isPantryStaple,
        isManual: false,
        sources: item.sources,
        isBought: prev?.isBought ?? false,
      };
    });

    const manualRows: ShoppingListInsert[] = manualItems.map((item) => ({
      orderId: item.orderId,
      familyId: item.familyId,
      nameNormalized: item.nameNormalized,
      displayText: item.displayText,
      displayParts: item.displayParts,
      totalAmount: item.totalAmount,
      unit: item.unit,
      unitGroup: item.unitGroup,
      category: item.category,
      isPantryStaple: item.isPantryStaple,
      isManual: true,
      sources: item.sources,
      isBought: item.isBought,
    }));

    return [...autoRows, ...manualRows];
  }
}
