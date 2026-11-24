/**
 * 大胶囊滑块（SegmentedCapsule）与联动左右滑动卡片容器（SegmentedSwipePager）。
 *
 * 设计细节：
 *  - 一个大圆角胶囊包裹全部选项，内部滑块随点击弹簧过渡，也可直接在胶囊上左右拖动切换；
 *  - 搭配 SegmentedSwipePager 时，左右滑动下方卡片会实时驱动胶囊内滑块逐像素跟手移动；
 *  - 纯 React Native Animated 实现，iOS / Android / Web 三端一致、零新增原生依赖。
 */
import { useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import {
  Animated,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { colors, fonts, hairline, radius, shadow, space } from '../theme/tokens';

export interface SegmentedOption<T extends string = string> {
  key: T;
  label: string;
  /** 可选徽标（如未完结餐次的红点提示） */
  dot?: boolean;
  /** 可选副数字/提示，例如 (3) */
  badge?: string | number;
}

export interface SegmentedCapsuleProps<T extends string = string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  /** 可选：由外部滑动容器实时驱动的进度（0 ~ options.length - 1） */
  scrollProgress?: Animated.Value;
  /** 视觉风格：ink = 墨黑实心滑块（默认）；card = 宣纸白卡滑块 */
  tone?: 'ink' | 'card';
  /** 尺寸：md 默认 42pt，sm 紧凑 34pt */
  size?: 'sm' | 'md';
  style?: StyleProp<ViewStyle>;
}

const TRACK_PADDING = 3;

export function SegmentedCapsule<T extends string = string>({
  options,
  value,
  onChange,
  scrollProgress,
  tone = 'ink',
  size = 'md',
  style,
}: SegmentedCapsuleProps<T>) {
  const count = Math.max(1, options.length);
  const activeIndex = Math.max(
    0,
    options.findIndex((item) => item.key === value),
  );

  const [trackWidth, setTrackWidth] = useState(0);
  const internalProgress = useRef(new Animated.Value(activeIndex)).current;
  const progress = scrollProgress ?? internalProgress;

  // 独立使用时（未传外部 scrollProgress），切换选项用顺滑弹簧驱动滑块
  useEffect(() => {
    if (scrollProgress) {
      return;
    }
    Animated.spring(internalProgress, {
      toValue: activeIndex,
      tension: 120,
      friction: 16,
      useNativeDriver: true,
    }).start();
  }, [activeIndex, internalProgress, scrollProgress]);

  const innerWidth = Math.max(0, trackWidth - TRACK_PADDING * 2);
  const segmentWidth = innerWidth > 0 ? innerWidth / count : 0;

  // 支持直接在胶囊本体上左右滑动切换选项
  const dragStartIndexRef = useRef(activeIndex);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;
  const segmentWidthRef = useRef(segmentWidth);
  segmentWidthRef.current = segmentWidth;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, gesture) =>
          Math.abs(gesture.dx) > 10 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.2,
        onPanResponderGrant: () => {
          dragStartIndexRef.current = activeIndexRef.current;
        },
        onPanResponderMove: (_evt, gesture) => {
          const width = segmentWidthRef.current;
          if (width <= 0 || scrollProgress) {
            return;
          }
          const maxIndex = Math.max(0, optionsRef.current.length - 1);
          const next = Math.max(
            0,
            Math.min(maxIndex, dragStartIndexRef.current + gesture.dx / width),
          );
          internalProgress.setValue(next);
        },
        onPanResponderRelease: (_evt, gesture) => {
          const width = segmentWidthRef.current;
          const list = optionsRef.current;
          const maxIndex = Math.max(0, list.length - 1);
          let targetIndex = dragStartIndexRef.current;
          if (width > 0) {
            const deltaSteps = gesture.dx / width;
            if (Math.abs(gesture.vx) > 0.35) {
              targetIndex = dragStartIndexRef.current + (gesture.vx > 0 ? 1 : -1);
            } else {
              targetIndex = Math.round(dragStartIndexRef.current + deltaSteps);
            }
          }
          targetIndex = Math.max(0, Math.min(maxIndex, targetIndex));
          const picked = list[targetIndex];
          if (picked && targetIndex !== activeIndexRef.current) {
            onChangeRef.current(picked.key);
          } else if (!scrollProgress) {
            Animated.spring(internalProgress, {
              toValue: activeIndexRef.current,
              tension: 120,
              friction: 16,
              useNativeDriver: true,
            }).start();
          }
        },
        onPanResponderTerminate: () => {
          if (!scrollProgress) {
            Animated.spring(internalProgress, {
              toValue: activeIndexRef.current,
              tension: 120,
              friction: 16,
              useNativeDriver: true,
            }).start();
          }
        },
      }),
    [internalProgress, scrollProgress],
  );

  const handleLayout = (event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width;
    if (Math.abs(nextWidth - trackWidth) > 0.5) {
      setTrackWidth(nextWidth);
    }
  };

  const translateX = progress.interpolate({
    inputRange: [0, Math.max(1, count - 1)],
    outputRange: [0, segmentWidth * Math.max(1, count - 1)],
    extrapolate: 'clamp',
  });

  const height = size === 'sm' ? 36 : 44;

  return (
    <View
      onLayout={handleLayout}
      style={[styles.track, { height }, style]}
      {...panResponder.panHandlers}
    >
      {segmentWidth > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.indicator,
            tone === 'ink' ? styles.indicatorInk : styles.indicatorCard,
            {
              width: segmentWidth,
              height: height - TRACK_PADDING * 2,
              transform: [{ translateX }],
            },
          ]}
        />
      ) : null}

      {options.map((option) => {
        const active = option.key === value;
        const activeTextStyle =
          tone === 'ink' ? styles.labelActiveInk : styles.labelActiveCard;
        return (
          <Pressable
            key={option.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(option.key)}
            style={styles.segment}
          >
            <View style={styles.segmentContent}>
              <Text
                style={[
                  styles.label,
                  size === 'sm' ? styles.labelSm : null,
                  active ? activeTextStyle : null,
                ]}
                numberOfLines={1}
              >
                {option.label}
                {option.badge !== undefined ? `（${option.badge}）` : ''}
              </Text>
              {option.dot ? (
                <View
                  style={[
                    styles.dot,
                    active && tone === 'ink' ? styles.dotOnInk : null,
                  ]}
                />
              ) : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

export interface SegmentedSwipePagerProps<T extends string = string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  renderPage: (option: SegmentedOption<T>, index: number, isActive: boolean) => ReactNode;
  tone?: 'ink' | 'card';
  size?: 'sm' | 'md';
  capsuleStyle?: StyleProp<ViewStyle>;
  pagerStyle?: StyleProp<ViewStyle>;
  /** 可选提示文案（如「左右滑动切换早中晚餐」） */
  hint?: string;
}

export function SegmentedSwipePager<T extends string = string>({
  options,
  value,
  onChange,
  renderPage,
  tone = 'ink',
  size = 'md',
  capsuleStyle,
  pagerStyle,
  hint,
}: SegmentedSwipePagerProps<T>) {
  const activeIndex = Math.max(
    0,
    options.findIndex((item) => item.key === value),
  );

  const [pageWidth, setPageWidth] = useState(0);
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const scrollProgress = useRef(new Animated.Value(activeIndex)).current;
  const isDraggingRef = useRef(false);
  const lastProgrammaticIndexRef = useRef(activeIndex);

  // 外部 value 变化或容器首次测量宽度后，滚动到对应页
  useEffect(() => {
    if (pageWidth <= 0) {
      return;
    }
    const changed = lastProgrammaticIndexRef.current !== activeIndex;
    lastProgrammaticIndexRef.current = activeIndex;
    if (!isDraggingRef.current) {
      scrollRef.current?.scrollTo({
        x: activeIndex * pageWidth,
        y: 0,
        animated: changed,
      });
      if (!changed) {
        scrollProgress.setValue(activeIndex);
      }
    }
  }, [activeIndex, pageWidth, scrollProgress]);

  const handleCapsuleChange = (nextKey: T) => {
    const nextIndex = options.findIndex((item) => item.key === nextKey);
    if (nextIndex < 0) {
      return;
    }
    lastProgrammaticIndexRef.current = nextIndex;
    onChange(nextKey);
    if (pageWidth > 0) {
      scrollRef.current?.scrollTo({ x: nextIndex * pageWidth, y: 0, animated: true });
    } else {
      Animated.spring(scrollProgress, {
        toValue: nextIndex,
        tension: 120,
        friction: 16,
        useNativeDriver: true,
      }).start();
    }
  };

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (pageWidth <= 0) {
      return;
    }
    const offsetX = event.nativeEvent.contentOffset.x;
    const clamped = Math.max(0, Math.min(options.length - 1, offsetX / pageWidth));
    scrollProgress.setValue(clamped);
  };

  const commitPageFromOffset = (offsetX: number) => {
    if (pageWidth <= 0) {
      return;
    }
    const nextIndex = Math.max(
      0,
      Math.min(options.length - 1, Math.round(offsetX / pageWidth)),
    );
    const nextOption = options[nextIndex];
    if (nextOption && nextOption.key !== value) {
      lastProgrammaticIndexRef.current = nextIndex;
      onChange(nextOption.key);
    }
  };

  return (
    <View style={styles.pagerWrap}>
      <SegmentedCapsule
        options={options}
        value={value}
        onChange={handleCapsuleChange}
        scrollProgress={pageWidth > 0 ? scrollProgress : undefined}
        tone={tone}
        size={size}
        style={capsuleStyle}
      />

      {hint ? <Text style={styles.swipeHint}>{hint}</Text> : null}

      <View
        style={[styles.viewport, pagerStyle]}
        onLayout={(event) => {
          const w = event.nativeEvent.layout.width;
          if (Math.abs(w - pageWidth) > 0.5) {
            setPageWidth(w);
          }
        }}
      >
        {pageWidth > 0 ? (
          <ScrollView
            ref={scrollRef}
            horizontal
            pagingEnabled
            nestedScrollEnabled
            showsHorizontalScrollIndicator={false}
            decelerationRate="fast"
            scrollEventThrottle={16}
            onScrollBeginDrag={() => {
              isDraggingRef.current = true;
            }}
            onScroll={handleScroll}
            onMomentumScrollEnd={(event) => {
              isDraggingRef.current = false;
              commitPageFromOffset(event.nativeEvent.contentOffset.x);
            }}
            onScrollEndDrag={(event) => {
              // Web 端某些情况下没有 momentum 事件，松手时兜底同步一次
              const vx = event.nativeEvent.velocity?.x ?? 0;
              if (Math.abs(vx) < 0.05) {
                isDraggingRef.current = false;
                commitPageFromOffset(event.nativeEvent.contentOffset.x);
              }
            }}
            contentOffset={{ x: activeIndex * pageWidth, y: 0 }}
          >
            {options.map((option, index) => (
              <View key={option.key} style={[styles.page, { width: pageWidth }]}>
                {renderPage(option, index, index === activeIndex)}
              </View>
            ))}
          </ScrollView>
        ) : (
          <View style={styles.page}>
            {options[activeIndex] ? renderPage(options[activeIndex], activeIndex, true) : null}
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pagerWrap: {
    gap: space.xs,
  },
  track: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.pill,
    backgroundColor: colors.bgSunken,
    borderWidth: hairline,
    borderColor: colors.line,
    padding: TRACK_PADDING,
    position: 'relative',
    overflow: 'hidden',
  },
  indicator: {
    position: 'absolute',
    left: TRACK_PADDING,
    top: TRACK_PADDING,
    borderRadius: radius.pill,
  },
  indicatorInk: {
    backgroundColor: colors.ink,
    ...shadow.card,
  },
  indicatorCard: {
    backgroundColor: colors.bgCard,
    borderWidth: hairline,
    borderColor: colors.line,
    ...shadow.card,
  },
  segment: {
    flex: 1,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  segmentContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 6,
  },
  label: {
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  labelSm: {
    fontSize: 13,
  },
  labelActiveInk: {
    color: colors.bgCard,
    fontWeight: '700',
  },
  labelActiveCard: {
    color: colors.cinnabar,
    fontWeight: '700',
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.cinnabar,
  },
  dotOnInk: {
    backgroundColor: colors.amber,
  },
  swipeHint: {
    fontFamily: fonts.body,
    fontSize: 11,
    color: colors.inkMuted,
    textAlign: 'center',
  },
  viewport: {
    width: '100%',
    overflow: 'hidden',
  },
  page: {
    paddingHorizontal: 1,
  },
});

export default SegmentedCapsule;
