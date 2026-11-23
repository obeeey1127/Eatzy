/**
 * 骨架屏（§7）：暖灰米色块，不用转圈。
 * 只做一层很轻的呼吸透明度，避免在新中式暖底上出现刺眼的闪烁。
 */
import { useEffect, useRef } from 'react';
import {
  Animated,
  StyleSheet,
  View,
  type DimensionValue,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { colors, radius, space } from '../theme/tokens';

export interface SkeletonProps {
  width?: DimensionValue;
  height?: number;
  /** 圆角，默认 radius.sm */
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
}

export function Skeleton({ width = '100%', height = 16, borderRadius, style }: SkeletonProps) {
  const pulse = useRef(new Animated.Value(0.55)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 700,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.55,
          duration: 700,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        {
          width,
          height,
          borderRadius: borderRadius ?? radius.sm,
          backgroundColor: colors.bgSunken,
          opacity: pulse,
        },
        style,
      ]}
    />
  );
}

/** 菜品卡片骨架（点餐首页左分类右卡片流） */
export function SkeletonDishGrid({ count = 4 }: { count?: number }) {
  return (
    <View style={styles.grid}>
      {Array.from({ length: count }, (_, index) => (
        <View key={index} style={styles.gridCell}>
          <Skeleton height={92} borderRadius={radius.md} />
          <Skeleton width="70%" height={18} style={styles.gapSm} />
          <Skeleton width="40%" height={14} />
        </View>
      ))}
    </View>
  );
}

/** 列表行骨架（订单 / 成员 / 买菜清单） */
export function SkeletonList({ count = 3, height = 64 }: { count?: number; height?: number }) {
  return (
    <View style={styles.list}>
      {Array.from({ length: count }, (_, index) => (
        <Skeleton key={index} height={height} borderRadius={radius.md} />
      ))}
    </View>
  );
}

/** 卡片内文本骨架 */
export function SkeletonCardBlock() {
  return (
    <View style={styles.cardBlock}>
      <Skeleton width="45%" height={20} />
      <Skeleton width="85%" height={15} />
      <Skeleton width="60%" height={15} />
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  gridCell: {
    width: '48%',
    gap: 6,
  },
  gapSm: {
    marginTop: space.xs,
  },
  list: {
    gap: space.sm,
  },
  cardBlock: {
    gap: space.xs,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
  },
});

export default Skeleton;