import { describe, expect, it } from 'vitest';
import { IngredientMergeService, type MergeSourceRow } from './ingredient-merge.service';
import {
  formatNumber,
  normalizeIngredientName,
  normalizeUnit,
  splitAmountUnit,
} from './ingredient-normalizer';
import type { ShoppingListRecord } from '../db/repositories/ports';

const svc = new IngredientMergeService();

function row(overrides: Partial<MergeSourceRow>): MergeSourceRow {
  return {
    dishId: 'dish-1',
    dishName: '测试菜',
    quantity: 1,
    displayName: '排骨',
    amount: 500,
    unit: 'g',
    category: 'MAIN',
    isPantryStaple: false,
    ...overrides,
  };
}

describe('normalizeIngredientName', () => {
  it('maps 西红柿 → 番茄 (alias table)', () => {
    expect(normalizeIngredientName('西红柿')).toBe('番茄');
  });

  it('maps 马铃薯 / 洋芋 → 土豆', () => {
    expect(normalizeIngredientName('马铃薯')).toBe('土豆');
    expect(normalizeIngredientName('洋芋')).toBe('土豆');
  });

  it('maps 生粉 / 玉米淀粉 → 淀粉', () => {
    expect(normalizeIngredientName('生粉')).toBe('淀粉');
    expect(normalizeIngredientName('玉米淀粉')).toBe('淀粉');
  });

  it('maps 猪肋排 / 排骨 → 猪排骨', () => {
    expect(normalizeIngredientName('猪肋排')).toBe('猪排骨');
    expect(normalizeIngredientName('排骨')).toBe('猪排骨');
  });

  it('maps 土鸡蛋 / 柴鸡蛋 / 蛋 → 鸡蛋', () => {
    expect(normalizeIngredientName('土鸡蛋')).toBe('鸡蛋');
    expect(normalizeIngredientName('柴鸡蛋')).toBe('鸡蛋');
    expect(normalizeIngredientName('蛋')).toBe('鸡蛋');
  });

  it('keeps 生菜 and 油麦菜 distinct', () => {
    expect(normalizeIngredientName('生菜')).toBe('生菜');
    expect(normalizeIngredientName('油麦菜')).toBe('油麦菜');
  });

  it('maps 生姜 / 老姜 → 姜 and 小葱 / 香葱 → 葱', () => {
    expect(normalizeIngredientName('生姜')).toBe('姜');
    expect(normalizeIngredientName('老姜')).toBe('姜');
    expect(normalizeIngredientName('小葱')).toBe('葱');
    expect(normalizeIngredientName('香葱')).toBe('葱');
  });

  it('maps 大蒜 / 蒜瓣 → 蒜', () => {
    expect(normalizeIngredientName('大蒜')).toBe('蒜');
    expect(normalizeIngredientName('蒜瓣')).toBe('蒜');
  });

  it('strips bracket notes and trailing measures', () => {
    expect(normalizeIngredientName('排骨（可选）')).toBe('猪排骨');
    expect(normalizeIngredientName('排骨500g')).toBe('猪排骨');
  });

  it('full-width digits/latin are converted and lowercased', () => {
    expect(normalizeIngredientName('Ｂｅｅｆ')).toBe('beef');
  });

  it('suffix alias still resolves (西红柿块 → 番茄块)', () => {
    expect(normalizeIngredientName('西红柿块')).toBe('番茄块');
  });
});

describe('normalizeUnit', () => {
  it('classifies weight units and their factors', () => {
    expect(normalizeUnit('g')).toMatchObject({ group: 'WEIGHT', factor: 1 });
    expect(normalizeUnit('克')).toMatchObject({ group: 'WEIGHT', factor: 1 });
    expect(normalizeUnit('kg')).toMatchObject({ group: 'WEIGHT', factor: 1000 });
    expect(normalizeUnit('千克')).toMatchObject({ group: 'WEIGHT', factor: 1000 });
    expect(normalizeUnit('公斤')).toMatchObject({ group: 'WEIGHT', factor: 1000 });
    expect(normalizeUnit('斤')).toMatchObject({ group: 'WEIGHT', factor: 500 });
    expect(normalizeUnit('两')).toMatchObject({ group: 'WEIGHT', factor: 50 });
  });

  it('classifies volume units', () => {
    expect(normalizeUnit('ml')).toMatchObject({ group: 'VOLUME', factor: 1 });
    expect(normalizeUnit('毫升')).toMatchObject({ group: 'VOLUME', factor: 1 });
    expect(normalizeUnit('L')).toMatchObject({ group: 'VOLUME', factor: 1000 });
    expect(normalizeUnit('升')).toMatchObject({ group: 'VOLUME', factor: 1000 });
  });

  it('classifies count units', () => {
    for (const unit of ['个', '只', '根', '条', '支', '颗', '瓣', '片', '把', '束', '瓶', '包', '盒', '袋', '块', '段', '张', '朵']) {
      expect(normalizeUnit(unit).group).toBe('COUNT');
    }
  });

  it('classifies spoon units and 半勺 as 0.5 勺', () => {
    expect(normalizeUnit('勺')).toMatchObject({ unit: '勺', group: 'SPOON', factor: 1 });
    expect(normalizeUnit('汤匙')).toMatchObject({ group: 'SPOON' });
    expect(normalizeUnit('半勺')).toMatchObject({ unit: '勺', group: 'SPOON', factor: 0.5 });
  });

  it('classifies fuzzy units and null/empty', () => {
    for (const unit of ['适量', '少许', '一点', '若干', '半碗']) {
      expect(normalizeUnit(unit).group).toBe('FUZZY');
    }
    expect(normalizeUnit(null).group).toBe('FUZZY');
    expect(normalizeUnit('').group).toBe('FUZZY');
    expect(normalizeUnit('   ').group).toBe('FUZZY');
  });

  it('classifies unknown free-text units as OTHER', () => {
    expect(normalizeUnit('小碗')).toMatchObject({ unit: '小碗', group: 'OTHER' });
  });
});

describe('formatNumber', () => {
  it('trims trailing zeros and rounds to 3 decimals', () => {
    expect(formatNumber(1)).toBe('1');
    expect(formatNumber(1.2)).toBe('1.2');
    expect(formatNumber(1.2001)).toBe('1.2');
    expect(formatNumber(1.23456)).toBe('1.235');
  });
});

describe('splitAmountUnit', () => {
  it('splits amount + unit', () => {
    expect(splitAmountUnit('500g')).toEqual({ amount: 500, unit: 'g' });
    expect(splitAmountUnit('2个')).toEqual({ amount: 2, unit: '个' });
    expect(splitAmountUnit('1.5kg')).toEqual({ amount: 1.5, unit: 'kg' });
  });

  it('treats fuzzy text as null amount', () => {
    expect(splitAmountUnit('适量')).toEqual({ amount: null, unit: '适量' });
  });
});

describe('IngredientMergeService.merge', () => {
  it('converts 500g + 0.2斤 → 600 g', () => {
    const out = svc.merge([
      row({ amount: 500, unit: 'g' }),
      row({ amount: 0.2, unit: '斤', dishName: '糖醋排骨' }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]!.nameNormalized).toBe('猪排骨');
    expect(out[0]!.displayText).toBe('600 g');
    expect(out[0]!.totalAmount).toBe(600);
    expect(out[0]!.unit).toBe('g');
  });

  it('formats ≥1000g as kg without trailing zeros', () => {
    const out = svc.merge([row({ amount: 1200, unit: 'g' })]);
    expect(out[0]!.displayText).toBe('1.2 kg');
    expect(out[0]!.totalAmount).toBe(1200);
  });

  it('formats exactly 1000g as 1 kg', () => {
    const out = svc.merge([row({ amount: 1000, unit: 'g' })]);
    expect(out[0]!.displayText).toBe('1 kg');
  });

  it('converts volume to L when ≥1000ml', () => {
    const out = svc.merge([
      row({ displayName: '牛奶', amount: 600, unit: 'ml', category: 'AUXILIARY' }),
      row({ displayName: '牛奶', amount: 600, unit: '毫升', category: 'AUXILIARY' }),
    ]);
    expect(out[0]!.displayText).toBe('1.2 L');
    expect(out[0]!.unitGroup).toBe('VOLUME');
  });

  it('keeps incompatible units as one record: 2 个 + 150 g', () => {
    const out = svc.merge([
      row({ displayName: '鸡蛋', amount: 2, unit: '个' }),
      row({ displayName: '鸡蛋', amount: 150, unit: 'g', dishName: '紫菜蛋花汤' }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]!.displayText).toBe('2 个 + 150 g');
    expect(out[0]!.totalAmount).toBeNull();
    expect(out[0]!.displayParts).toHaveLength(2);
    expect(out[0]!.sources).toHaveLength(2);
  });

  it('keeps 1 把 + 50 g for 香菜', () => {
    const out = svc.merge([
      row({ displayName: '香菜', amount: 1, unit: '把', category: 'AUXILIARY' }),
      row({ displayName: '香菜', amount: 50, unit: 'g', category: 'AUXILIARY' }),
    ]);
    expect(out[0]!.displayText).toBe('1 把 + 50 g');
  });

  it('merges 生抽 2勺 + 1勺 → 3 勺', () => {
    const out = svc.merge([
      row({ displayName: '生抽', amount: 2, unit: '勺', category: 'SEASONING' }),
      row({ displayName: '生抽', amount: 1, unit: '勺', category: 'SEASONING' }),
    ]);
    expect(out[0]!.displayText).toBe('3 勺');
    expect(out[0]!.unitGroup).toBe('SPOON');
  });

  it('handles 半勺 as 0.5 勺', () => {
    const out = svc.merge([
      row({ displayName: '香油', amount: 1, unit: '半勺', category: 'SEASONING' }),
      row({ displayName: '香油', amount: 1, unit: '勺', category: 'SEASONING' }),
    ]);
    expect(out[0]!.displayText).toBe('1.5 勺');
  });

  it('merges 番茄 and 西红柿 via alias', () => {
    const out = svc.merge([
      row({ displayName: '番茄', amount: 2, unit: '个', category: 'VEGETABLE' as never }),
      row({ displayName: '西红柿', amount: 1, unit: '个', category: 'VEGETABLE' as never }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]!.nameNormalized).toBe('番茄');
    expect(out[0]!.displayText).toBe('3 个');
  });

  it('multiplies by dish quantity', () => {
    const out = svc.merge([row({ amount: 200, unit: 'g', quantity: 2 })]);
    expect(out[0]!.totalAmount).toBe(400);
    expect(out[0]!.displayText).toBe('400 g');
  });

  it('does NOT multiply fuzzy items by quantity', () => {
    const out = svc.merge([
      row({ displayName: '盐', amount: null, unit: '适量', category: 'SEASONING', quantity: 3 }),
    ]);
    expect(out[0]!.displayText).toBe('适量');
    expect(out[0]!.unitGroup).toBe('FUZZY');
  });

  it('collects fuzzy across dishes into one 适量 with sources', () => {
    const out = svc.merge([
      row({ displayName: '盐', amount: null, unit: '适量', category: 'SEASONING', dishName: 'A' }),
      row({ displayName: '盐', amount: null, unit: '少许', category: 'SEASONING', dishName: 'B' }),
      row({ displayName: '盐', amount: null, unit: '适量', category: 'SEASONING', dishName: 'C' }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]!.displayText).toBe('适量');
    expect(out[0]!.sources.map((s) => s.dishName)).toEqual(['A', 'B', 'C']);
  });

  it('appends 适量 to a convertible total when fuzzy rows coexist', () => {
    const out = svc.merge([
      row({ displayName: '盐', amount: 5, unit: 'g', category: 'SEASONING' }),
      row({ displayName: '盐', amount: null, unit: '适量', category: 'SEASONING' }),
    ]);
    expect(out[0]!.displayText).toBe('5 g + 适量');
  });

  it('resolves category conflict with MAIN > AUXILIARY > SEASONING', () => {
    const out = svc.merge([
      row({ displayName: '葱', amount: 1, unit: '根', category: 'SEASONING' }),
      row({ displayName: '葱', amount: 1, unit: '根', category: 'MAIN' }),
    ]);
    expect(out[0]!.category).toBe('MAIN');
  });

  it('marks isPantryStaple only when every source is a pantry staple', () => {
    const allStaple = svc.merge([
      row({ displayName: '盐', amount: 1, unit: 'g', category: 'SEASONING', isPantryStaple: true }),
      row({ displayName: '盐', amount: 1, unit: 'g', category: 'SEASONING', isPantryStaple: true }),
    ]);
    expect(allStaple[0]!.isPantryStaple).toBe(true);

    const mixed = svc.merge([
      row({ displayName: '盐', amount: 1, unit: 'g', category: 'SEASONING', isPantryStaple: true }),
      row({ displayName: '盐', amount: 1, unit: 'g', category: 'SEASONING', isPantryStaple: false }),
    ]);
    expect(mixed[0]!.isPantryStaple).toBe(false);
  });

  it('sorts MAIN before AUXILIARY before SEASONING', () => {
    const out = svc.merge([
      row({ displayName: '盐', amount: 1, unit: 'g', category: 'SEASONING' }),
      row({ displayName: '葱', amount: 1, unit: '根', category: 'AUXILIARY' }),
      row({ displayName: '肉', amount: 1, unit: 'g', category: 'MAIN' }),
    ]);
    expect(out.map((i) => i.category)).toEqual(['MAIN', 'AUXILIARY', 'SEASONING']);
  });
});

describe('IngredientMergeService.buildRegeneratedItems', () => {
  const baseExisting = (overrides: Partial<ShoppingListRecord>): ShoppingListRecord => ({
    id: 'x',
    orderId: 'o1',
    familyId: 'f1',
    nameNormalized: '盐',
    displayText: '5 g',
    displayParts: [],
    totalAmount: '5',
    unit: 'g',
    unitGroup: 'WEIGHT',
    category: 'SEASONING',
    isPantryStaple: false,
    isManual: false,
    sources: [],
    isBought: false,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  });

  it('preserves manual items untouched', () => {
    const merged = svc.merge([row({ displayName: '排骨', amount: 500, unit: 'g' })]);
    const manual = baseExisting({
      id: 'm1',
      nameNormalized: '保鲜膜',
      displayText: '1 卷',
      isManual: true,
      category: 'AUXILIARY',
    });
    const inserts = svc.buildRegeneratedItems({
      orderId: 'o1',
      familyId: 'f1',
      merged,
      existing: [manual],
    });
    const manualOut = inserts.filter((i) => i.isManual);
    expect(manualOut).toHaveLength(1);
    expect(manualOut[0]!.nameNormalized).toBe('保鲜膜');
    expect(inserts.filter((i) => !i.isManual)).toHaveLength(1);
  });

  it('carries isBought for unchanged auto items by nameNormalized', () => {
    const merged = svc.merge([row({ displayName: '排骨', amount: 500, unit: 'g' })]);
    const existing = baseExisting({
      nameNormalized: '猪排骨',
      isBought: true,
      category: 'MAIN',
    });
    const inserts = svc.buildRegeneratedItems({
      orderId: 'o1',
      familyId: 'f1',
      merged,
      existing: [existing],
    });
    expect(inserts[0]!.isBought).toBe(true);
  });
});

describe('IngredientMergeService.buildRegeneratedItems — v1.3 常备调料保留', () => {
  const baseExisting = (overrides: Partial<ShoppingListRecord>): ShoppingListRecord => ({
    id: 'x',
    orderId: 'o1',
    familyId: 'f1',
    nameNormalized: '猪排骨',
    displayText: '500 g',
    displayParts: [],
    totalAmount: '500',
    unit: 'g',
    unitGroup: 'WEIGHT',
    category: 'MAIN',
    isPantryStaple: false,
    isManual: false,
    sources: [],
    isBought: false,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  });

  it('keeps isPantryStaple=true set by the chef when regenerating', () => {
    const merged = svc.merge([row({ displayName: '排骨', amount: 500, unit: 'g' })]);
    expect(merged[0]!.isPantryStaple).toBe(false);
    const inserts = svc.buildRegeneratedItems({
      orderId: 'o1',
      familyId: 'f1',
      merged,
      existing: [baseExisting({ isPantryStaple: true })],
    });
    expect(inserts[0]!.isPantryStaple).toBe(true);
  });

  it('keeps isPantryStaple=false chosen by the chef even if the recipe says staple', () => {
    const merged = svc.merge([
      row({
        displayName: '盐', amount: 2, unit: 'g', category: 'SEASONING',
        isPantryStaple: true,
      }),
    ]);
    expect(merged[0]!.isPantryStaple).toBe(true);
    const inserts = svc.buildRegeneratedItems({
      orderId: 'o1',
      familyId: 'f1',
      merged,
      existing: [baseExisting({
        nameNormalized: '盐', category: 'SEASONING', isPantryStaple: false,
      })],
    });
    expect(inserts[0]!.isPantryStaple).toBe(false);
  });

  it('falls back to the merged pantry flag for brand-new items', () => {
    const merged = svc.merge([
      row({
        displayName: '生抽', amount: 2, unit: '勺', category: 'SEASONING',
        isPantryStaple: true,
      }),
    ]);
    const inserts = svc.buildRegeneratedItems({
      orderId: 'o1', familyId: 'f1', merged, existing: [],
    });
    expect(inserts[0]!.isPantryStaple).toBe(true);
  });
});
