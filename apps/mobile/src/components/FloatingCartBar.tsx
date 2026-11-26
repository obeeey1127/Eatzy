/**
 * 浮动购物车条（P10-3 入口）：墨黑圆角胶囊 + 朱砂红「去结算」。
 * 只在购物车非空时出现；新增菜品落入时左侧购物篮图标与计数有轻盈弹跳反馈。
 */
import { useEffect, useRef } from 'react';
import {
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { colors, fonts, hairline, radius, shadow, space, touch } from '../theme/tokens';

export interface FloatingCartBarProps {
  count: number;
  /** 例如「今晚晚餐 · 3 道」，缺省只显示道数 */
  caption?: string;
  ctaLabel?: string;
  disabled?: boolean;
  /** 飞入动画落点时自增，触发左侧购物篮弹跳 */
  pulseNonce?: number;
  onPress: () => void;
  /**
   * v2.0：右侧「去提交」单独可点（左侧点回菜单继续加菜）。
   * 不传时整条都是同一个动作，保持旧调用方行为不变。
   */
  onCtaPress?: () => void;
  style?: StyleProp<ViewStyle>;
}

export function FloatingCartBar({
  count,
  caption,
  ctaLabel = '去结算',
  disabled = false,
  pulseNonce = 0,
  onPress,
  onCtaPress,
  style,
}: FloatingCartBarProps) {
  const prevCountRef = useRef(0);
  const enterAnim = useRef(new Animated.Value(count > 0 ? 1 : 0)).current;
  const basketScale = useRef(new Animated.Value(1)).current;

  const triggerBounce = () => {
    basketScale.stopAnimation();
    Animated.sequence([
      Animated.spring(basketScale, {
        toValue: 1.28,
        tension: 260,
        friction: 10,
        useNativeDriver: true,
      }),
      Animated.spring(basketScale, {
        toValue: 1,
        tension: 180,
        friction: 12,
        useNativeDriver: true,
      }),
    ]).start();
  };

  useEffect(() => {
    const prev = prevCountRef.current;
    prevCountRef.current = count;
    if (count > 0 && prev === 0) {
      enterAnim.setValue(0);
      Animated.spring(enterAnim, {
        toValue: 1,
        tension: 120,
        friction: 14,
        useNativeDriver: true,
      }).start();
    }
    if (count > prev && pulseNonce === 0) {
      triggerBounce();
    }
  }, [count, enterAnim, pulseNonce]);

  useEffect(() => {
    if (pulseNonce > 0 && count > 0) {
      triggerBounce();
    }
  }, [pulseNonce, count]);

  if (count <= 0) {
    return null;
  }

  const translateY = enterAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [24, 0],
  });

  return (
    <Animated.View
      style={[
        { opacity: enterAnim, transform: [{ translateY }] },
        style,
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`购物车 ${count} 道菜，${ctaLabel}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => [
          styles.root,
          pressed ? styles.pressed : null,
          disabled ? styles.disabled : null,
        ]}
      >
        <View style={styles.left}>
          <Animated.View style={[styles.cartGlyph, { transform: [{ scale: basketScale }] }]}>
            {/* 极简购物篮线条：保留手写感，不用第三方图标 */}
            <View style={styles.cartBasket} />
            <View style={styles.cartHandle} />
          </Animated.View>
          <View>
            <Animated.Text style={[styles.count, { transform: [{ scale: basketScale }] }]}>
              <Text style={styles.countNum}>{count}</Text> 道
            </Animated.Text>
            {caption ? (
              <Text style={styles.caption} numberOfLines={1}>
                {caption}
              </Text>
            ) : null}
          </View>
        </View>
        <View style={styles.cta}>
          <Text style={styles.ctaText}>{ctaLabel}</Text>
          <Text style={styles.ctaArrow}>→</Text>
        </View>
      </Pressable>
      {/* 右侧「去提交」单独一颗热区：覆盖在 cta 胶囊上方，点它直达提交而不是回菜单 */}
      {onCtaPress ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${ctaLabel}，共 ${count} 道`}
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={onCtaPress}
          style={styles.ctaOverlay}
        />
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.ink,
    borderRadius: radius.pill,
    paddingLeft: space.md,
    paddingRight: 6,
    paddingVertical: 6,
    minHeight: touch.min + 4,
    ...shadow.floating,
  },
  /** 覆盖在右侧胶囊上方的透明热区（宽度与 cta 一致，不挡左侧） */
  ctaOverlay: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    width: 108,
    borderTopRightRadius: radius.pill,
    borderBottomRightRadius: radius.pill,
  },
  pressed: {
    opacity: 0.92,
  },
  disabled: {
    opacity: 0.5,
  },
  left: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    flexShrink: 1,
  },
  cartGlyph: {
    width: 24,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cartBasket: {
    width: 18,
    height: 11,
    borderWidth: 1.6,
    borderColor: colors.bgCard,
    borderTopWidth: 0,
    borderBottomLeftRadius: 3,
    borderBottomRightRadius: 3,
    marginTop: 5,
  },
  cartHandle: {
    position: 'absolute',
    top: 1,
    width: 9,
    height: 8,
    borderWidth: 1.6,
    borderBottomWidth: 0,
    borderColor: colors.bgCard,
    borderTopLeftRadius: 5,
    borderTopRightRadius: 5,
  },
  count: {
    fontFamily: fonts.body,
    fontSize: 15,
    lineHeight: 20,
    color: colors.bgCard,
    fontWeight: '600',
  },
  countNum: {
    fontFamily: fonts.num,
    fontSize: 17,
    fontWeight: '700',
    color: colors.bgCard,
  },
  caption: {
    fontFamily: fonts.body,
    fontSize: 11,
    lineHeight: 15,
    color: colors.line,
    maxWidth: 170,
  },
  cta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.cinnabar,
    borderRadius: radius.pill,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderWidth: hairline,
    borderColor: colors.cinnabarPressed,
  },
  ctaText: {
    fontFamily: fonts.body,
    fontSize: 15,
    fontWeight: '700',
    color: colors.onCinnabar,
  },
  ctaArrow: {
    fontFamily: fonts.num,
    fontSize: 14,
    color: colors.onCinnabar,
  },
});

export default FloatingCartBar;
