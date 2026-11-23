import type { UnitGroup } from '@eatzy/shared';

/**
 * 食材名称归一化 + 单位分类（docs/03 §6.1 / §6.2）。
 *
 * 纯函数模块：无 NestJS 依赖，可被建菜、采购清单、测试直接复用。
 */

/** 全角 → 半角（ASCII 可见区 + 全角空格）。 */
export function toHalfWidth(input: string): string {
  let out = '';
  for (const ch of input) {
    const code = ch.codePointAt(0)!;
    if (code === 0x3000) {
      out += ' ';
    } else if (code >= 0xff01 && code <= 0xff5e) {
      out += String.fromCharCode(code - 0xfee0);
    } else {
      out += ch;
    }
  }
  return out;
}

/** 内置中式常见食材别名（≥50 条），键 = 归一化后的别名，值 = 规范名。 */
const ALIASES: Record<string, string> = {
  // 番茄 / 土豆 / 淀粉
  西红柿: '番茄',
  洋柿子: '番茄',
  圣女果: '小番茄',
  马铃薯: '土豆',
  洋芋: '土豆',
  土豆块: '土豆',
  生粉: '淀粉',
  玉米淀粉: '淀粉',
  红薯淀粉: '淀粉',
  土豆淀粉: '淀粉',
  芡粉: '淀粉',
  // 蛋类
  土鸡蛋: '鸡蛋',
  柴鸡蛋: '鸡蛋',
  笨鸡蛋: '鸡蛋',
  蛋: '鸡蛋',
  鸡子: '鸡蛋',
  鸭蛋: '鸭蛋',
  // 猪肉
  猪肋排: '猪排骨',
  排骨: '猪排骨',
  小排: '猪排骨',
  肋排: '猪排骨',
  五花: '五花肉',
  三层肉: '五花肉',
  猪五花: '五花肉',
  里脊: '猪里脊',
  猪里脊肉: '猪里脊',
  肉末: '猪肉末',
  猪肉馅: '猪肉末',
  // 牛羊肉
  牛里脊: '牛里脊',
  肥牛卷: '肥牛',
  牛腩块: '牛腩',
  羊排: '羊排',
  羊肉片: '羊肉',
  // 鸡鸭
  鸡胸脯: '鸡胸肉',
  鸡胸: '鸡胸肉',
  鸡翅中: '鸡翅',
  翅中: '鸡翅',
  鸡腿肉: '鸡腿',
  整鸡: '鸡',
  // 水产
  明虾: '虾',
  大虾: '虾',
  基围虾: '虾',
  虾仁儿: '虾仁',
  鱿鱼须: '鱿鱼',
  带鱼段: '带鱼',
  // 蔬菜
  圆白菜: '包菜',
  卷心菜: '包菜',
  洋白菜: '包菜',
  青椒: '青椒',
  柿子椒: '青椒',
  灯笼椒: '甜椒',
  彩椒: '甜椒',
  西红柿椒: '甜椒',
  油麦菜: '油麦菜',
  生菜: '生菜',
  莴苣: '莴笋',
  青笋: '莴笋',
  胡萝卜: '胡萝卜',
  红萝卜: '胡萝卜',
  白萝卜: '白萝卜',
  萝卜: '白萝卜',
  大白菜: '白菜',
  娃娃菜: '白菜',
  青菜: '小白菜',
  小油菜: '小白菜',
  上海青: '小白菜',
  香菇: '香菇',
  冬菇: '香菇',
  蘑菇: '蘑菇',
  金针菇: '金针菇',
  金菇: '金针菇',
  木耳: '木耳',
  黑木耳: '木耳',
  云耳: '木耳',
  银耳: '银耳',
  白木耳: '银耳',
  // 葱姜蒜
  生姜: '姜',
  老姜: '姜',
  姜片: '姜',
  姜末: '姜',
  小葱: '葱',
  香葱: '葱',
  大葱: '大葱',
  葱段: '葱',
  葱花: '葱',
  大蒜: '蒜',
  蒜瓣: '蒜',
  蒜头: '蒜',
  蒜末: '蒜',
  蒜蓉: '蒜',
  // 调料
  生抽: '生抽',
  酱油: '酱油',
  老抽: '老抽',
  陈醋: '醋',
  香醋: '醋',
  米醋: '醋',
  白醋: '醋',
  料酒: '料酒',
  黄酒: '料酒',
  花雕: '料酒',
  白糖: '糖',
  砂糖: '糖',
  冰糖: '冰糖',
  食盐: '盐',
  精盐: '盐',
  鸡精: '鸡精',
  味精: '味精',
  蚝油: '蚝油',
  香油: '香油',
  芝麻油: '香油',
  麻油: '香油',
  花椒粒: '花椒',
  花椒粉: '花椒',
  干辣椒: '干辣椒',
  小米椒: '小米辣',
  小米辣椒: '小米辣',
  郫县豆瓣: '豆瓣酱',
  豆瓣: '豆瓣酱',
  胡椒粉: '胡椒',
  白胡椒粉: '胡椒',
  黑胡椒: '黑胡椒',
  // 其他
  花生米: '花生',
  香菜: '香菜',
  芫荽: '香菜',
  豆腐块: '豆腐',
  嫩豆腐: '豆腐',
  老豆腐: '豆腐',
  北豆腐: '豆腐',
  南豆腐: '豆腐',
};

const ALIAS_KEYS = Object.keys(ALIASES).sort((a, b) => b.length - a.length);

/** 末尾紧贴的量词/数量（如「排骨500g」「鸡蛋2个」），拆剥后保留名称。 */
const TRAILING_MEASURE_RE =
  /^(.*?)(\d+(?:\.\d+)?\s*(?:kg|KG|Kg|g|G|克|千克|公斤|斤|两|ml|ML|mL|l|L|升|毫升|个|只|根|条|支|颗|瓣|片|把|束|瓶|包|盒|袋|块|段|张|朵|勺|汤匙|茶匙|半勺)?)$/;

/** 括号备注（中英文括号）。 */
const BRACKET_RE = /[（(【\[][^）)】\]]*[）)】\]]/g;

/** 单位表：字面 → [unit_group, 换算到基准的系数]。 */
const UNIT_TABLE: Record<string, { group: UnitGroup; factor: number }> = {
  // WEIGHT（基准 g）
  g: { group: 'WEIGHT', factor: 1 },
  克: { group: 'WEIGHT', factor: 1 },
  kg: { group: 'WEIGHT', factor: 1000 },
  千克: { group: 'WEIGHT', factor: 1000 },
  公斤: { group: 'WEIGHT', factor: 1000 },
  斤: { group: 'WEIGHT', factor: 500 },
  两: { group: 'WEIGHT', factor: 50 },
  // VOLUME（基准 ml）
  ml: { group: 'VOLUME', factor: 1 },
  毫升: { group: 'VOLUME', factor: 1 },
  l: { group: 'VOLUME', factor: 1000 },
  升: { group: 'VOLUME', factor: 1000 },
  // SPOON（半勺 = 0.5 勺，在 normalizeUnit 中特殊处理）
  勺: { group: 'SPOON', factor: 1 },
  汤匙: { group: 'SPOON', factor: 1 },
  茶匙: { group: 'SPOON', factor: 1 },
  半勺: { group: 'SPOON', factor: 0.5 },
  // COUNT
  个: { group: 'COUNT', factor: 1 },
  只: { group: 'COUNT', factor: 1 },
  根: { group: 'COUNT', factor: 1 },
  条: { group: 'COUNT', factor: 1 },
  支: { group: 'COUNT', factor: 1 },
  颗: { group: 'COUNT', factor: 1 },
  瓣: { group: 'COUNT', factor: 1 },
  片: { group: 'COUNT', factor: 1 },
  把: { group: 'COUNT', factor: 1 },
  束: { group: 'COUNT', factor: 1 },
  瓶: { group: 'COUNT', factor: 1 },
  包: { group: 'COUNT', factor: 1 },
  盒: { group: 'COUNT', factor: 1 },
  袋: { group: 'COUNT', factor: 1 },
  块: { group: 'COUNT', factor: 1 },
  段: { group: 'COUNT', factor: 1 },
  张: { group: 'COUNT', factor: 1 },
  朵: { group: 'COUNT', factor: 1 },
  // FUZZY
  适量: { group: 'FUZZY', factor: 1 },
  少许: { group: 'FUZZY', factor: 1 },
  一点: { group: 'FUZZY', factor: 1 },
  若干: { group: 'FUZZY', factor: 1 },
  半碗: { group: 'FUZZY', factor: 1 },
};

/** 模糊量词：即使写成「一把」也归入 FUZZY（手抓语义，非精确根数）。 */
const FUZZY_UNITS = new Set(['适量', '少许', '一点', '若干', '半碗']);

export interface NormalizedUnit {
  /** 规范单位字面（如 'g'、'个'、'勺'）。FUZZY/未知单位返回原样（去空白）。 */
  unit: string | null;
  group: UnitGroup;
  /** 换算到基准（g / ml）的系数；不可换算为 1。 */
  factor: number;
}

/** 单位归一化 + 分类。 */
export function normalizeUnit(raw: string | null | undefined): NormalizedUnit {
  if (raw === null || raw === undefined) {
    return { unit: null, group: 'FUZZY', factor: 1 };
  }
  const trimmed = toHalfWidth(raw).trim();
  if (trimmed.length === 0) {
    return { unit: null, group: 'FUZZY', factor: 1 };
  }
  const lower = trimmed.toLowerCase();
  // 「半勺」按 0.5 勺累加，规范单位统一为「勺」。
  if (trimmed === '半勺') return { unit: '勺', group: 'SPOON', factor: 0.5 };
  // 先查原字面（中文单位），再查小写（英文单位）。
  const entry = UNIT_TABLE[trimmed] ?? UNIT_TABLE[lower];
  if (entry) {
    const canonical = UNIT_TABLE[trimmed] ? trimmed : lower;
    return { unit: canonical, group: entry.group, factor: entry.factor };
  }
  return { unit: trimmed, group: 'OTHER', factor: 1 };
}

/** 名称归一化：去空白 → 拆剥末尾量词 → 全角转半角 → 小写 → NFKC → 去括号 → 别名映射。 */
export function normalizeIngredientName(raw: string): string {
  let name = raw.trim();
  if (name.length === 0) return '';

  // 括号备注整体移除（括号内容通常是「可选」「切块」之类备注）。
  name = name.replace(BRACKET_RE, ' ');

  // 拆剥末尾紧贴的「数量+单位」，如「排骨500g」→「排骨」。
  const measureMatch = TRAILING_MEASURE_RE.exec(name.trim());
  if (measureMatch && measureMatch[1] !== undefined) {
    const stripped = measureMatch[1].trim();
    if (stripped.length > 0) name = stripped;
  }

  name = toHalfWidth(name);
  name = name.normalize('NFKC');
  name = name.trim().toLowerCase();
  // 压缩内部空白并去掉常见分隔符
  name = name.replace(/[\s·•\-_/]+/g, '');

  if (name.length === 0) return '';

  // 别名映射：最长键优先，命中即替换（支持「西红柿块」这类前后缀）。
  for (const key of ALIAS_KEYS) {
    if (name === key) return ALIASES[key]!;
    if (name.startsWith(key) && name.length > key.length) {
      return ALIASES[key]! + name.slice(key.length);
    }
  }
  return name;
}

/** 拆分「数量 + 单位」自由文本（用于 O13 手动项 / 建菜时的便捷输入）。 */
export function splitAmountUnit(text: string): {
  amount: number | null;
  unit: string | null;
} {
  const normalized = toHalfWidth(text).trim();
  if (normalized.length === 0) return { amount: null, unit: null };
  if (FUZZY_UNITS.has(normalized)) return { amount: null, unit: normalized };
  const match =
    /^(\d+(?:\.\d+)?)\s*(kg|g|克|千克|公斤|斤|两|ml|毫升|l|升|个|只|根|条|支|颗|瓣|片|把|束|瓶|包|盒|袋|块|段|张|朵|勺|汤匙|茶匙|半勺)?$/i.exec(
      normalized,
    );
  if (!match) return { amount: null, unit: null };
  const amount = Number.parseFloat(match[1]!);
  return {
    amount: Number.isFinite(amount) ? amount : null,
    unit: match[2] ?? null,
  };
}

/** 数字格式化：最多 3 位小数，去掉末尾多余的 0（1.200 → 1.2，1.000 → 1）。 */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.round(value * 1000) / 1000;
  return String(rounded);
}
