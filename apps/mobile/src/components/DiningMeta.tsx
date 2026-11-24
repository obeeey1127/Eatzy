/**
 * v1.2 用餐信息条 —— 「👥 3人 · ⏰ 18:30开饭 · 少辣 不要香菜」。
 *
 * 为什么抽成组件：食客点餐页的「本餐家人已点」汇总卡、大厨厨房看板、订单详情、
 * 我的订单四处都要展示同一份信息。抄四遍必然出现「有的地方显示人数、有的不显示」。
 * 三个字段全部可空：没填就整条不渲染，不留一行空白占位。
 */
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors, fonts, hairline, radius, space, typography } from '../theme/tokens';
import { TagBadge } from './TagBadge';

export interface DiningMetaBarProps {
  dinersCount?: number | null;
  expectedServeTime?: string | null;
  tasteTags?: string[] | null;
  /** 紧凑模式：不换行、标签更小（点餐页汇总卡里用） */
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function DiningMetaBar({
  dinersCount,
  expectedServeTime,
  tasteTags,
  compact = false,
  style,
}: DiningMetaBarProps) {
  const tags = (tasteTags ?? []).filter((tag) => tag.trim().length > 0);
  const hasCount = typeof dinersCount === 'number' && dinersCount > 0;
  const hasTime = Boolean(expectedServeTime && expectedServeTime.trim().length > 0);

  // 三项都没有就别渲染：空白行会让卡片看起来「少了一块」
  if (!hasCount && !hasTime && tags.length === 0) {
    return null;
  }

  return (
    <View style={[styles.root, compact ? styles.rootCompact : null, style]}>
      {hasCount ? (
        <Text style={[styles.text, compact ? styles.textCompact : null]}>
          👥 {dinersCount}人
        </Text>
      ) : null}
      {hasCount && (hasTime || tags.length > 0) ? <Text style={styles.dot}>·</Text> : null}
      {hasTime ? (
        <Text style={[styles.text, compact ? styles.textCompact : null]}>
          ⏰ {expectedServeTime}开饭
        </Text>
      ) : null}
      {tags.map((tag) => (
        <View key={tag} style={styles.tagWrap}>
          <TagBadge label={tag} tone="muted" />
        </View>
      ))}
    </View>
  );
}

/**
 * 「本餐家人已点」的荤素汤统计：`2荤 1素 1汤`。
 * 按菜库里对应菜的 category 统计——订单明细本身只存 dishId，分类得回菜库查。
 */
export function summarizeCategories(
  counts: { MEAT: number; VEGETABLE: number; SOUP: number },
): string {
  const parts: string[] = [];
  if (counts.MEAT > 0) {
    parts.push(`${counts.MEAT}荤`);
  }
  if (counts.VEGETABLE > 0) {
    parts.push(`${counts.VEGETABLE}素`);
  }
  if (counts.SOUP > 0) {
    parts.push(`${counts.SOUP}汤`);
  }
  return parts.join(' ');
}

const styles = StyleSheet.create({
  root: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  rootCompact: {
    gap: 4,
  },
  text: {
    fontFamily: fonts.body,
    fontSize: 13,
    lineHeight: 19,
    color: colors.inkSoft,
  },
  textCompact: {
    fontSize: 12,
    lineHeight: 17,
  },
  dot: {
    fontFamily: fonts.num,
    fontSize: 12,
    color: colors.inkMuted,
  },
  tagWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  // 预留：汇总卡里的心愿行与点菜摘要芯片共用同一套细边框语言
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: space.xs,
    paddingVertical: 3,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
  },
  pillText: {
    fontFamily: fonts.body,
    fontSize: 11,
    lineHeight: 16,
    color: colors.inkSoft,
  },
  hintText: {
    ...typography.caption,
    color: colors.inkMuted,
  },
});

export default DiningMetaBar;
