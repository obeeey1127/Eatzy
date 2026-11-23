/**
 * 新中式极简 Design Token —— 严格对照 docs/02-product-ux-spec.md §6。
 * 色彩取自品牌 logo 校准值；所有页面/组件只允许引用这里，禁止散落硬编码色值。
 */
import { Platform, type TextStyle, type ViewStyle } from 'react-native';

/** §6.1 色彩 */
export const colors = {
  /** 全局暖米白底（logo 底色） */
  bg: '#F6F0E2',
  /** 卡片 / 浮层面 */
  bgCard: '#FFFDF6',
  /** 分区底、骨架屏、禁用底 */
  bgSunken: '#EFE8D8',
  /** 主文字 / 主图标（墨黑） */
  ink: '#1C1C26',
  /** 次级文字 */
  inkSoft: '#4A473F',
  /** 辅助 / 占位文字 */
  inkMuted: '#8C857A',
  /** 朱砂红点睛：主按钮、关键计数、警示框、品牌元素 */
  cinnabar: '#B93B26',
  /** 朱砂按压态 */
  cinnabarPressed: '#9E3220',
  /** 朱砂 8% 淡染底（选中态 / 警示框底） */
  cinnabarWash: '#F7E6E0',
  /** 分割线 / 描边 */
  line: '#E9E1D2',
  /** 成功 / 已买 / 已开火 */
  moss: '#5F7E5A',
  /** 苔绿淡染底 */
  mossWash: '#EAF2E8',
  /** 心愿单 / 待办 / 提醒 */
  amber: '#C98A2D',
  /** 赭黄淡染底 */
  amberWash: '#FDF3DF',
  /** 朱砂底上的文字 */
  onCinnabar: '#FFFDF6',
  /** 遮罩（家庭切换抽屉等浮层） */
  scrim: 'rgba(28, 28, 38, 0.32)',
} as const;

export type ColorToken = keyof typeof colors;

/**
 * §6.2 字体
 * 品牌位用「宋体族」：iOS 用系统 Songti SC，Android 回退 serif；
 * 内嵌思源宋体子集（约 1-2MB）留到 M2 包体评估后再接，此处只保留 token 语义。
 */
export const fonts = {
  brand:
    Platform.select({ ios: 'Songti SC', android: 'serif', default: 'serif' }) ??
    'serif',
  body:
    Platform.select({
      ios: 'PingFang SC',
      android: 'sans-serif',
      default: 'System',
    }) ?? 'System',
  num:
    Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }) ??
    'monospace',
} as const;

/** §6.3 字号层级（常规模式） */
export const fontSize = {
  display: 28,
  h1: 22,
  h2: 18,
  body: 15,
  caption: 12,
} as const;

export const lineHeight = {
  display: 34,
  h1: 30,
  h2: 26,
  body: 22,
  caption: 17,
} as const;

export const typography = {
  /** 页面大标题（宋体） */
  display: {
    fontFamily: fonts.brand,
    fontSize: fontSize.display,
    lineHeight: lineHeight.display,
    fontWeight: '700',
    color: colors.ink,
  } satisfies TextStyle,
  /** 卡片标题 */
  h1: {
    fontFamily: fonts.brand,
    fontSize: fontSize.h1,
    lineHeight: lineHeight.h1,
    fontWeight: '700',
    color: colors.ink,
  } satisfies TextStyle,
  /** 列表主文 */
  h2: {
    fontFamily: fonts.body,
    fontSize: fontSize.h2,
    lineHeight: lineHeight.h2,
    fontWeight: '600',
    color: colors.ink,
  } satisfies TextStyle,
  /** 正文 */
  body: {
    fontFamily: fonts.body,
    fontSize: fontSize.body,
    lineHeight: lineHeight.body,
    color: colors.inkSoft,
  } satisfies TextStyle,
  /** 辅助说明 */
  caption: {
    fontFamily: fonts.body,
    fontSize: fontSize.caption,
    lineHeight: lineHeight.caption,
    color: colors.inkMuted,
  } satisfies TextStyle,
  /** 数字（耗时 / 数量 / 时间，等宽特性） */
  num: {
    fontFamily: fonts.num,
    fontSize: fontSize.body,
    lineHeight: lineHeight.body,
    color: colors.ink,
    fontVariant: ['tabular-nums'],
  } satisfies TextStyle,
} as const;

/** §6.4 厨房模式（P22 专属放大规范） */
export const kitchen = {
  /** 正文 / 步骤 */
  body: 22,
  lineHeight: 34,
  /** 配料文字 */
  ingredient: 22,
  /** 配料行独立勾选框 */
  checkBox: 28,
  /** 最小可点区域 */
  touchMin: 56,
  /** 相邻可点区域最小间距 */
  touchGap: 12,
} as const;

/** 厨房模式文本样式，直接铺在 P22 的步骤 / 配料上 */
export const kitchenTypography = {
  body: {
    fontFamily: fonts.body,
    fontSize: kitchen.body,
    lineHeight: kitchen.lineHeight,
    color: colors.ink,
  } satisfies TextStyle,
  title: {
    fontFamily: fonts.brand,
    fontSize: 26,
    lineHeight: 36,
    fontWeight: '700',
    color: colors.ink,
  } satisfies TextStyle,
  caption: {
    fontFamily: fonts.body,
    fontSize: 16,
    lineHeight: 26,
    color: colors.inkSoft,
  } satisfies TextStyle,
} as const;

/** §6.5 间距：4pt 网格 */
export const space = {
  xxs: 4,
  xs: 8,
  sm: 12,
  md: 16,
  lg: 20,
  xl: 24,
  xxl: 32,
} as const;

/** §6.5 圆角 */
export const radius = {
  sm: 8,
  md: 14,
  lg: 20,
  pill: 999,
} as const;

/** §6.5 动效（毫秒） */
export const motion = {
  fast: 150,
  base: 240,
  blindboxFlip: 400,
  addToCart: 300,
  /** cubic-bezier(0.22, 1, 0.36, 1) 的贝塞尔等价参数，供 Animated 使用 */
  easing: [0.22, 1, 0.36, 1] as const,
} as const;

/** 常规模式下最小可点区域（iOS HIG 44pt） */
export const touch = {
  min: 44,
} as const;

/** 极浅投影：新中式不用重投影，只留一层「纸浮起来」的边缘 */
export const shadow = {
  card: {
    shadowColor: colors.ink,
    shadowOpacity: 0.04,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 1,
  } satisfies ViewStyle,
  floating: {
    shadowColor: colors.ink,
    shadowOpacity: 0.14,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  } satisfies ViewStyle,
  sheet: {
    shadowColor: colors.ink,
    shadowOpacity: 0.18,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: -6 },
    elevation: 12,
  } satisfies ViewStyle,
} as const;

/** 1px 发丝描边（RN 在部分机型 1px 会被抹掉，最少 1） */
export const hairline = 1;

export const theme = {
  colors,
  fonts,
  fontSize,
  lineHeight,
  typography,
  kitchen,
  kitchenTypography,
  space,
  radius,
  motion,
  touch,
  shadow,
  hairline,
} as const;

export type Theme = typeof theme;