/**
 * 浮动购物车条（P10-3 入口）：墨黑圆角胶囊 + 朱砂红「去结算」。
 * 只在购物车非空时出现，避免新家庭首屏被空条占位。
 */
import type { StyleProp, ViewStyle } from 'react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, fonts, hairline, radius, shadow, space, touch } from '../theme/tokens';

export interface FloatingCartBarProps {
  count: number;
  /** 例如「今晚晚餐 · 3 道」，缺省只显示道数 */
  caption?: string;
  ctaLabel?: string;
  disabled?: boolean;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}

export function FloatingCartBar({
  count,
  caption,
  ctaLabel = '去结算',
  disabled = false,
  onPress,
  style,
}: FloatingCartBarProps) {
  if (count <= 0) {
    return null;
  }

  return (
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
        style,
      ]}
    >
      <View style={styles.left}>
        <View style={styles.cartGlyph}>
          {/* 极简购物篮线条：保留手写感，不用第三方图标 */}
          <View style={styles.cartBasket} />
          <View style={styles.cartHandle} />
        </View>
        <View>
          <Text style={styles.count}>
            <Text style={styles.countNum}>{count}</Text> 道
          </Text>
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
    width: 22,
    height: 20,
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