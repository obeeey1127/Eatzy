/**
 * v2.4 本餐忌口提醒条（厨房看板 / 常亮做菜页共用）。
 *
 * 设计约束来自 docs/07 §4.5 与 §5.2：
 *  - **零噪点**：`hasAlerts === false` 时直接 `return null`，一个像素都不占。
 *    家里没人设忌口却挂一行「暂无忌口」是最典型的冗余提示。
 *  - 克制：暖琥珀底色 + 一行小字，最多列 4 项（再多就「等 N 项」），
 *    不抢主按钮的注意力——它是「别放香菜」的提醒，不是警告。
 */
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import type { DietaryAlertSummary } from '@eatzy/shared';

import { colors, fonts, hairline, radius, space } from '../theme/tokens';

export interface DietaryAlertBarProps {
  alerts?: DietaryAlertSummary | null;
  style?: StyleProp<ViewStyle>;
  /** 厨房模式（做菜页）用大一号的字，灶台前看得清 */
  large?: boolean;
}

export function DietaryAlertBar({ alerts, style, large = false }: DietaryAlertBarProps) {
  // 无忌口 → 完全不渲染（零噪点硬要求）
  if (!alerts?.hasAlerts) {
    return null;
  }
  const parts = [...alerts.tags, ...alerts.notes];
  const shown = parts.slice(0, 4);
  const more = parts.length - shown.length;
  const text = `⚠️ 本餐忌口：${shown.join(' · ')}${more > 0 ? ` 等 ${parts.length} 项` : ''}`;

  return (
    <View
      accessibilityRole="text"
      accessibilityLabel={`本餐忌口提醒：${parts.join('、')}`}
      style={[styles.bar, large ? styles.barLarge : null, style]}
    >
      <Text
        style={[styles.text, large ? styles.textLarge : null]}
        numberOfLines={large ? 3 : 2}
      >
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    backgroundColor: colors.amberWash,
    borderRadius: radius.md,
    borderWidth: hairline,
    borderColor: colors.amber,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
  },
  barLarge: {
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
  text: {
    fontFamily: fonts.body,
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '600',
    color: colors.ink,
  },
  textLarge: {
    fontSize: 17,
    lineHeight: 26,
  },
});

export default DietaryAlertBar;
