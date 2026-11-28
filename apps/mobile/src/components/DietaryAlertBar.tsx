/**
 * 本餐忌口提醒条（v3.0 宣纸左侧印标条，厨房看板 / 常亮做菜页共用）：
 * 零噪点：无忌口时 return null；有忌口时用无外框淡染纸井 + 左侧 3px 秋香竖标 + lucide 图标，
 * 避免在卡片内部再套一层粗边框盒子。
 */
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import type { DietaryAlertSummary } from '@eatzy/shared';
import { AlertCircle } from 'lucide-react-native';

import { colors, fonts, radius, space } from '../theme/tokens';

export interface DietaryAlertBarProps {
  alerts?: DietaryAlertSummary | null;
  style?: StyleProp<ViewStyle>;
  /** 厨房模式（做菜页）用大一号的字，灶台前看得清 */
  large?: boolean;
}

export function DietaryAlertBar({ alerts, style, large = false }: DietaryAlertBarProps) {
  if (!alerts?.hasAlerts) {
    return null;
  }
  const parts = [...alerts.tags, ...alerts.notes];
  const shown = parts.slice(0, 4);
  const more = parts.length - shown.length;
  const text = `本餐忌口：${shown.join('、')}${more > 0 ? ` 等 ${parts.length} 项` : ''}`;

  return (
    <View
      accessibilityRole="text"
      accessibilityLabel={`本餐忌口提醒：${parts.join('、')}`}
      style={[styles.bar, large ? styles.barLarge : null, style]}
    >
      <View style={styles.accentRule} />
      <AlertCircle
        size={large ? 18 : 15}
        strokeWidth={1.9}
        color={colors.amber}
        style={styles.icon}
      />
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
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    backgroundColor: colors.amberWash,
    borderRadius: radius.sm,
    paddingVertical: 8,
    paddingRight: space.sm,
    paddingLeft: 11,
    overflow: 'hidden',
  },
  barLarge: {
    paddingVertical: space.sm,
    paddingRight: space.md,
    paddingLeft: 14,
  },
  accentRule: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 3,
    backgroundColor: colors.amber,
  },
  icon: {
    flexShrink: 0,
  },
  text: {
    flex: 1,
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
