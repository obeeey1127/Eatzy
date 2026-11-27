/**
 * 生成买菜清单「顺路带菜」微信快捷文案（v2.4 前后端/Mock 单源纯函数）。
 *
 * 例：`回家顺路带一下：大葱 1 根、嫩豆腐 1 盒`
 * - 空列表返回 `''`；
 * - 按格式化后的条目去重；
 * - 超过 `maxItems`（默认 10）截断并追加 ` 等 N 样`。
 */
export function formatErrandCarryText(
  items: readonly { name: string; displayText?: string | null }[],
  options?: { maxItems?: number; prefix?: string },
): string {
  const maxItems = Math.max(1, Math.floor(options?.maxItems ?? 10));
  const prefix = options?.prefix ?? '回家顺路带一下：';

  const seen = new Set<string>();
  const labels: string[] = [];

  for (const item of items) {
    const name = item.name.trim();
    if (!name) continue;
    const qty = item.displayText?.trim();
    const label = qty && qty !== name ? `${name} ${qty}` : name;
    if (seen.has(label)) continue;
    seen.add(label);
    labels.push(label);
  }

  if (labels.length === 0) {
    return '';
  }

  if (labels.length > maxItems) {
    return `${prefix}${labels.slice(0, maxItems).join('、')} 等 ${labels.length} 样`;
  }

  return `${prefix}${labels.join('、')}`;
}
