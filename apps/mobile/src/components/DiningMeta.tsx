/**
 * 用餐信息条（v3.0 零 emoji 图标）：
 * 用 lucide Users / Clock 与自然间距取代 👥 / ⏰ / 中点拼接。
 */
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Clock, Users } from 'lucide-react-native';

import { colors, fonts } from '../theme/tokens';
import { TagBadge } from './TagBadge';

export interface DiningMetaBarProps {
  dinersCount?: number | null;
  expectedServeTime?: string | null;
  tasteTags?: string[] | null;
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

  if (!hasCount && !hasTime && tags.length === 0) {
    return null;
  }

  const iconSize = compact ? 12 : 13;

  return (
    <View style={[styles.root, compact ? styles.rootCompact : null, style]}>
      {hasCount ? (
        <View style={styles.metaItem}>
          <Users size={iconSize} strokeWidth={1.8} color={colors.inkMuted} />
          <Text style={[styles.text, compact ? styles.textCompact : null]}>
            {dinersCount} 人
          </Text>
        </View>
      ) : null}
      {hasTime ? (
        <View style={styles.metaItem}>
          <Clock size={iconSize} strokeWidth={1.8} color={colors.inkMuted} />
          <Text style={[styles.text, compact ? styles.textCompact : null]}>
            {expectedServeTime} 开饭
          </Text>
        </View>
      ) : null}
      {tags.map((tag) => (
        <View key={tag} style={styles.tagWrap}>
          <TagBadge label={tag} tone="muted" />
        </View>
      ))}
    </View>
  );
}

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
    gap: 10,
  },
  rootCompact: {
    gap: 8,
  },
  metaItem: {
    flexDirection: 'row',
    alignItems: 'center',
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
  tagWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});

export default DiningMetaBar;
