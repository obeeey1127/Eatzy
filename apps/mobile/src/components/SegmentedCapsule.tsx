/**
 * 大胶囊滑块（SegmentedCapsule）与联动左右滑动卡片容器（SegmentedSwipePager）。
 *
 * 设计细节：
 *  - 一个大圆角胶囊包裹全部选项，内部滑块随点击弹簧过渡，也可直接在胶囊上左右拖动切换；
 *  - 搭配 SegmentedSwipePager 时，左右滑动下方卡片会实时驱动胶囊内滑块逐像素跟手移动；
 *  - 纯 React Native Animated 实现，iOS / Android / Web 三端一致、零新增原生依赖。
 */
import {
  useContext,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
  type RefObject,
} from 'react';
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
import { TabScaffoldViewportContext } from './TabScaffold';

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
  /**
   * 允许「再次点击已选中项」也回调 onChange 的 key 白名单（默认空）。
   * 为「自选区间」这类**动作型**选项准备：它既是当前状态，又必须能反复唤起选择器，
   * 否则已经处于 CUSTOM 态时再点就毫无反应（v1.9 修的就是这个）。
   */
  allowReselectKeys?: readonly T[];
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
  allowReselectKeys,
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
            onPress={() => {
              // 点已在选中的胶囊不该再跑一次 onChange：重复触发会把父页的
              // setState（如餐次）重跑一遍，在 Web 上还会白澀一个滚动帧（v1.7 review P1-1）。
              // 例外：allowReselectKeys 里的「动作型」选项必须能重复触发。
              if (active && !allowReselectKeys?.includes(option.key)) {
                return;
              }
              onChange(option.key);
            }}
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
  /**
   * 为 true 时不内部渲染胶囊。
   * v1.9 吸顶：胶囊被页面提到 `TabScaffold` 的 stickyHeader 里固定住了，
   * 这里只负责滑动容器本体，否则会出现「两颗胶囊」并且进度不同步。
   */
  hideCapsule?: boolean;
  /**
   * 外部进度值：传入后水平滑动进度直接写进它，
   * 吸顶的 `<SegmentedCapsule scrollProgress={externalProgress} />` 才能逐像素跟手。
   */
  externalProgress?: Animated.Value;
  /**
   * 命令式句柄：点吸顶胶囊时调 `scrollToKey(next)`，
   * 既能触发 onChange，又能保持 `scrollTo({ animated: true })` 的顺滑动画
   * （而不会被「外部 value 变化 → 无动画对齐」的 effect 打断）。
   */
  pagerRef?: RefObject<SegmentedSwipePagerHandle<T> | null>;
}

export interface SegmentedSwipePagerHandle<T extends string = string> {
  /** 按 key 平滑滚到对应页；会同时触发 onChange */
  scrollToKey: (key: T) => void;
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
  hideCapsule = false,
  externalProgress,
  pagerRef,
}: SegmentedSwipePagerProps<T>) {
  const activeIndex = Math.max(
    0,
    options.findIndex((item) => item.key === value),
  );

  const [pageWidth, setPageWidth] = useState(0);
  /**
   * 每页的**真实内容高度**（v1.9.1）。
   * 早 / 午 / 晚三页并排渲染在同一个横向 ScrollView 里，flex row 默认
   * `alignItems: 'stretch'`，整条横向容器的交叉轴尺寸 = 最高那一页（比如晚餐 15 道菜），
   * 于是只有一张短卡片的早餐页底下会拖出上千像素纯空白，外层纵向 ScrollView 能一直滑进空白。
   * 现在按 key 记录每页自身高度，把横向容器精确约束到**当前激活页**的高度。
   */
  const [pageHeights, setPageHeights] = useState<Record<string, number>>({});
  const activePageHeight = pageHeights[value] ?? 0;
  /**
   * 跨页滑动途中（松手落页前）的临时高度（v1.9.2）。
   * `value` 只在松手 / 防抖后才提交，所以短页拖向长页时，进来的一半长页会被
   * 短暂裁在短页高度，松手才突然弹开（视觉突变）。
   * 这里在跨页区间内取相邻两页较大的高度，落回整页立刻置 `null`，
   * 回到「严格以当前激活页高度为底」——停在短页时绝无底部空白。
   */
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  const viewportHeight = dragHeight ?? activePageHeight;
  /**
   * 外层纵向 ScrollView 的可见高度与底部留白（v2.0.1 T-038 需求 1 / T-039B P1-1 & P3-4）。
   * viewportHeight = 0 表示没有 TabScaffold 骨架，保持旧行为，不猜高度。
   */
  const { viewportHeight: scrollViewportHeight, contentBottomPadding } = useContext(
    TabScaffoldViewportContext,
  );
  /**
   * 横向 ScrollView 相对「TabScaffold 内容区顶部」的真实纵向偏移 = pagerWrap.y + viewport.y。
   *  - pagerWrap.y 包含页面上方的所有兄弟节点（如菜库的搜索框、分类胶囊、家人筛选）；
   *  - viewport.y 包含分页器自身的内置胶囊与 swipeHint；
   *  - 未完成首次测量前保持 null（T-039B P3-1 哨兵），避免首帧以 0 过冲再回落。
   */
  const [pagerWrapY, setPagerWrapY] = useState<number | null>(null);
  const [viewportY, setViewportY] = useState<number | null>(null);
  const viewportTopOffset =
    pagerWrapY !== null && viewportY !== null ? pagerWrapY + viewportY : null;
  /**
   * 短页最低可撑高度 = 可见视口 - 真实顶部偏移（pagerWrap.y + viewport.y） - 内容区底部留白。
   * 严格扣满这三项，才能让「顶部兄弟 + 内置胶囊/hint + 分页高度 + paddingBottom」恰好等于可见视口：
   * 横向分页容器铺满整屏余量（✓ 卡片下方空白区也能左右滑），
   * 同时短页总内容高度严格 ≤ 一屏（✓ 菜库搜索 0 结果 / 空餐次页绝不会多出一截纵向空白）。
   */
  const minSwipeHeight =
    scrollViewportHeight > 0 && viewportTopOffset !== null
      ? Math.max(0, Math.round(scrollViewportHeight - viewportTopOffset - contentBottomPadding))
      : 0;
  /** 最终高度：长页照旧按真实内容高度滚，短页撑满可见余量 */
  const resolvedHeight =
    viewportHeight > 0
      ? Math.max(viewportHeight, minSwipeHeight)
      : minSwipeHeight > 0
        ? minSwipeHeight
        : 0;
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const internalProgress = useRef(new Animated.Value(activeIndex)).current;
  const scrollProgress = externalProgress ?? internalProgress;
  /** 防抖提交定时器（Web 端滑动全靠它落页） */
  const commitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 父组件传进来的 value 随时变，防抖回调必须读最新值，不然会反复提交同一个页码 */
  const valueRef = useRef(value);
  valueRef.current = value;
  /** 这一页是组件自己滚过去的（胶囊点击 / 滑动提交），对齐 effect 不要插手 */
  const selfDrivenIndexRef = useRef<number | null>(null);

  // 只在「宽度变了」（首次测量 0 → >0 / 旋屏 / 分屏）时做一次无动画对齐。
  // activeIndex 变化故意不放在依赖里：那一路由 handleCapsuleChange 的
  // scrollTo({ animated: true }) 驱动，让 onScroll 自然带着胶囊滑块跟手滑动。
  // v1.7 review P1-2：以前每次 activeIndex 变化都会再 scrollTo(animated: false)，
  // 把刚启动的顺滑动画当场打断。
  useEffect(() => {
    if (pageWidth <= 0) {
      return;
    }
    scrollRef.current?.scrollTo({ x: activeIndex * pageWidth, y: 0, animated: false });
    scrollProgress.setValue(activeIndex);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageWidth, scrollProgress]);

  // 外部（父页自动对焦、日期 / 餐次重定位）改变 value 时，滚动容器必须跟过去；
  // 但胶囊点击与滑动提交这两条「自己驱动」的路径已经滚过了，绝不能再用
  // 无动画 scrollTo 把它们打断，否则就是 P1-2 那个动画被吃掉的老毛病。
  useEffect(() => {
    if (pageWidth <= 0) {
      // 还没首帧布局：吸顶胶囊用的是外部 progress，这里补一个弹簧兜底，
      // 否则点胶囊后滑块不动，得等布局完成才有反应。
      if (externalProgress) {
        Animated.spring(externalProgress, {
          toValue: activeIndex,
          tension: 120,
          friction: 16,
          useNativeDriver: true,
        }).start();
      }
      return;
    }
    if (selfDrivenIndexRef.current === activeIndex) {
      selfDrivenIndexRef.current = null;
      return;
    }
    scrollRef.current?.scrollTo({ x: activeIndex * pageWidth, y: 0, animated: false });
    scrollProgress.setValue(activeIndex);
  }, [activeIndex, externalProgress, pageWidth, scrollProgress]);

  const handleCapsuleChange = (nextKey: T) => {
    const nextIndex = options.findIndex((item) => item.key === nextKey);
    if (nextIndex < 0) {
      return;
    }
    onChange(nextKey);
    selfDrivenIndexRef.current = nextIndex;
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

  // 吸顶胶囊在页面外面，只能通过句柄驱动这里滚动；走的就是同一条
  // handleCapsuleChange（onChange + 顺滑 scrollTo），动画不会被对齐 effect 打断。
  const handleCapsuleChangeRef = useRef(handleCapsuleChange);
  handleCapsuleChangeRef.current = handleCapsuleChange;
  useImperativeHandle(
    pagerRef,
    () => ({ scrollToKey: (key: T) => handleCapsuleChangeRef.current(key) }),
    [pagerRef],
  );

  const commitPageFromOffset = (
    offsetX: number,
    optionsOverride: { settleDragHeight?: boolean } = {},
  ) => {
    if (pageWidth <= 0) {
      return;
    }
    // 落页即回到「当前页自身高度」：默认清空跨页临时高度；
    // 但 onScrollEndDrag 时惯性/回弹还会继续触发 onScroll，不提前清以免出现瞬间塌缩闪动（T-031 P2-1）
    if (optionsOverride.settleDragHeight !== false) {
      setDragHeight(null);
    }
    const nextIndex = Math.max(
      0,
      Math.min(options.length - 1, Math.round(offsetX / pageWidth)),
    );
    const nextOption = options[nextIndex];
    if (nextOption && nextOption.key !== valueRef.current) {
      selfDrivenIndexRef.current = nextIndex;
      onChange(nextOption.key);
    }
  };

  // react-native-web 不派发 onScrollEndDrag / onMomentumScrollEnd，
  // 所以用 120ms 防抖在「滚动停住」后自己提交页码，否则 Web 上左右滑动永远切不了餐次；
  // 原生端同样受益：手指一停就落页，不必等 momentum 减速结束。
  const scheduleCommit = (offsetX: number) => {
    if (commitTimerRef.current) {
      clearTimeout(commitTimerRef.current);
    }
    commitTimerRef.current = setTimeout(() => {
      commitTimerRef.current = null;
      commitPageFromOffset(offsetX);
    }, 120);
  };

  // 卸载时清掉待触发的定时器，避免 setState on unmounted component
  useEffect(
    () => () => {
      if (commitTimerRef.current) {
        clearTimeout(commitTimerRef.current);
        commitTimerRef.current = null;
      }
    },
    [],
  );

  /**
   * 单页测量回调：变化超过 1px 才写 state，避免亚像素抖动把 onLayout 变成死循环。
   * 测量容器本身不被拉伸（`pagerContent` 的 alignItems: 'flex-start'），
   * 所以它上报的高度永远等于该页内容的真实高度，内容动态增减也能实时跟上。
   *
   * 允许记录 `0`：合法空页（比如今天还没点菜的餐次）高度就是 0，
   * 用 `hasOwn` 判断「是否已测量过」而不是 `> 0`，否则空页永远记不上、首帧还会跳一下。
   */
  const handlePageLayout = (key: T, height: number) => {
    const next = Math.max(0, Math.ceil(height));
    setPageHeights((prev) => {
      const measured = Object.prototype.hasOwnProperty.call(prev, key);
      const current = prev[key];
      if (measured && current !== undefined && Math.abs(current - next) <= 1) {
        return prev;
      }
      return { ...prev, [key]: next };
    });
  };

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (pageWidth <= 0) {
      return;
    }
    const offsetX = event.nativeEvent.contentOffset.x;
    const clamped = Math.max(0, Math.min(options.length - 1, offsetX / pageWidth));
    scrollProgress.setValue(clamped);

    // 跨页区间内按相邻两页较高的那个撑高度，消掉短→长页的裁切与松手突变；
    // 落回整页（|progress - round| < 0.02）立刻清空，交还给 activePageHeight。
    const settled = Math.abs(clamped - Math.round(clamped)) < 0.02;
    let nextDragHeight: number | null = null;
    if (!settled) {
      const floorIndex = Math.floor(clamped);
      const ceilIndex = Math.min(options.length - 1, Math.ceil(clamped));
      if (floorIndex !== ceilIndex) {
        const floorKey = options[floorIndex]?.key;
        const ceilKey = options[ceilIndex]?.key;
        if (floorKey !== undefined && ceilKey !== undefined) {
          const floorHeight = pageHeights[floorKey];
          const ceilHeight = pageHeights[ceilKey];
          if (floorHeight !== undefined && ceilHeight !== undefined) {
            nextDragHeight = Math.max(floorHeight, ceilHeight);
          }
        }
      }
    }
    // 只在值真的变了才写 state：onScroll 每帧都跑，避免高频重渲染
    setDragHeight((prev) => (prev === nextDragHeight ? prev : nextDragHeight));

    scheduleCommit(offsetX);
  };

  /**
   * 统一的测量包装：`collapsable={false}` 保证这个 View 在原生端真实存在，onLayout 才会上报。
   * 不变量：被包住的 page 根节点禁止 `flex: 1` / `height: '100%'`，必须保持 auto 高度；
   * 否则测量会被父容器拉满或塌缩为 0，`pageHeights` 就再也不能代表「这一页真实内容高度」，
   * 短页底部空白 / 高度跳动会全部反弹。
   */
  const renderMeasuredPage = (
    option: SegmentedOption<T>,
    index: number,
    isActive: boolean,
  ) => (
    <View
      collapsable={false}
      onLayout={(event) => handlePageLayout(option.key, event.nativeEvent.layout.height)}
    >
      {renderPage(option, index, isActive)}
    </View>
  );

  return (
    <View
      style={styles.pagerWrap}
      onLayout={(event) => {
        const y = Math.round(event.nativeEvent.layout.y);
        setPagerWrapY((prev) => (prev !== null && Math.abs(prev - y) <= 1 ? prev : y));
      }}
    >
      {hideCapsule ? null : (
        <SegmentedCapsule
          options={options}
          value={value}
          onChange={handleCapsuleChange}
          scrollProgress={pageWidth > 0 ? scrollProgress : undefined}
          tone={tone}
          size={size}
          style={capsuleStyle}
        />
      )}

      {hint ? <Text style={styles.swipeHint}>{hint}</Text> : null}

      <View
        style={[
          styles.viewport,
          // 高度锁到当前页（跨页途中锁到相邻两页的较大值）：短页面底部不再被相邻长页面顶出空白；
          // 短页另撑到「可见视口余量」，让整屏任意位置横滑都能切换早 / 午 / 晚
          resolvedHeight > 0 ? { height: resolvedHeight } : null,
          pagerStyle,
        ]}
        onLayout={(event) => {
          const w = event.nativeEvent.layout.width;
          if (Math.abs(w - pageWidth) > 0.5) {
            setPageWidth(w);
          }
          const y = Math.round(event.nativeEvent.layout.y);
          setViewportY((prev) => (prev !== null && Math.abs(prev - y) <= 1 ? prev : y));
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
            style={resolvedHeight > 0 ? { height: resolvedHeight } : undefined}
            // 关键：让每一页按自身固有高度排版，而不是被相邻长页面一起拉高
            contentContainerStyle={styles.pagerContent}
            onScroll={handleScroll}
            onMomentumScrollEnd={(event) => {
              // 幂等兜底：松手后惯性滚动停住的终点也提交一次（与防抖提交同价）
              commitPageFromOffset(event.nativeEvent.contentOffset.x);
            }}
            onScrollEndDrag={(event) => {
              // 原生端手指一松就提交，不再按 velocity 卡条件：
              // 以前 vx ≥ 0.05 时不提交，如果后续没有 momentum 事件（快速短拖常见），
              // 页码就永远停在旧值上（v1.7 review P0-1 的另一半）。
              // 此时惯性/回弹仍在滚动中，dragHeight 留给 onMomentumScrollEnd / 防抖落页再清（T-031 P2-1）。
              commitPageFromOffset(event.nativeEvent.contentOffset.x, {
                settleDragHeight: false,
              });
            }}
            contentOffset={{ x: activeIndex * pageWidth, y: 0 }}
          >
            {options.map((option, index) => (
              <View
                key={option.key}
                style={[styles.page, { width: pageWidth }]}
                // 非激活页整页隔离开：不可见页上的按钮不能被误触到
                pointerEvents={index === activeIndex ? 'auto' : 'none'}
              >
                {renderMeasuredPage(option, index, index === activeIndex)}
              </View>
            ))}
          </ScrollView>
        ) : (
          <View style={styles.page}>
            {/* 首帧兜底分支同样挂测量容器：提前记下激活页高度，消掉首帧测量后的高度跳动 */}
            {options[activeIndex]
              ? renderMeasuredPage(options[activeIndex], activeIndex, true)
              : null}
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
  pagerContent: {
    // 交叉轴（纵向）不再 stretch：每页高度 = 自身内容高度
    alignItems: 'flex-start',
  },
  page: {
    paddingHorizontal: 1,
  },
});

export default SegmentedCapsule;
