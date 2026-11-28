/**
 * 当代东方家宴手账 Design Token（v3.0 Hallmark 全面重塑）—— 严格对照根目录 DESIGN.md。
 * 灵感源自品牌 logo：生宣纸阶 + 刀刻炭墨宋体 + 一笔干刷朱砂印记。
 * 所有页面与组件只允许引用本文件，禁止散落硬编码色值或字族。
 */
import { Platform, type TextStyle, type ViewStyle } from 'react-native';

/** 色彩体系：宣纸四阶纸梯 + 徽墨四阶文字 + 克制印泥信号（全量满足 WCAG AA） */
export const colors = {
  /** 生宣画布底（温润偏沉，降低刺眼度） */
  bg: '#F4EFE4',
  /** 素笺卡片 / 浮层面（无纯白刺眼感） */
  bgCard: '#FBF8F1',
  /** 温润纸井：无边框内嵌区、骨架屏、次级面板底 */
  bgSunken: '#EAE2D2',
  /** 宣纸按压反馈面 */
  bgPressed: '#E2D8C4',

  /** 浓墨主文字 / 主图标（对比度 >14:1） */
  ink: '#1F1D1B',
  /** 淡墨次级正文（对比度 >7.5:1） */
  inkSoft: '#4C463E',
  /** 松烟辅助 / 占位文字（压深至 >=4.6:1 AA 可读） */
  inkMuted: '#756D62',

  /** 朱砂印泥：仅用于页面唯一主行动按钮、品牌印记、未读角标与紧急警示（视口占比 <=5%） */
  cinnabar: '#B53824',
  /** 朱砂按压态 */
  cinnabarPressed: '#952C1B',
  /** 朱砂淡染底（选中微染 / 警示面） */
  cinnabarWash: '#F4E4DE',
  /** 朱砂淡染按压态 */
  cinnabarWashPressed: '#EAD2C8',
  /** 朱砂细线描边（印章框 / 危险次按钮边） */
  cinnabarLine: '#DFB5A9',

  /** 墨丝发丝分割线 */
  line: '#DFD6C5',
  /** 结构强调线 / 次按钮描边 */
  lineStrong: '#C9BFA9',

  /** 石青苔绿：已确认 / 已买 / 已开火（对比度 >6.2:1） */
  moss: '#3F6240',
  /** 苔绿淡染底 */
  mossWash: '#E6EFE5',
  /** 苔绿细描边 */
  mossLine: '#B8CEB6',

  /** 秋香赭黄：心愿单 / 待办 / 忌口提醒（对比度 >=4.8:1） */
  amber: '#9A6315',
  /** 赭黄淡染底 */
  amberWash: '#F6ECD7',
  /** 赭黄细描边 */
  amberLine: '#DEC493',

  /** 朱砂实底上的宣纸浅字 */
  onCinnabar: '#FBF8F1',
  /** 深墨遮罩（浮层背景） */
  scrim: 'rgba(31, 29, 27, 0.36)',
} as const;

export type ColorToken = keyof typeof colors;

/**
 * 字体体系：
 * 品牌/页面标题用「宋体族」，正文用系统无衬线，数字/倒计时用等宽体（tabular-nums）。
 */
export const fonts = {
  brand:
    Platform.select({ ios: 'Songti SC', android: 'serif', default: 'Georgia, "Songti SC", serif' }) ??
    'serif',
  body:
    Platform.select({
      ios: 'PingFang SC',
      android: 'sans-serif',
      default: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
    }) ?? 'System',
  num:
    Platform.select({ ios: 'Menlo', android: 'monospace', default: 'ui-monospace, Menlo, monospace' }) ??
    'monospace',
} as const;

/** 字号层级（常规模式，1.2 倍秩序步进） */
export const fontSize = {
  display: 28,
  h1: 22,
  h2: 17,
  body: 15,
  caption: 12,
} as const;

export const lineHeight = {
  display: 35,
  h1: 29,
  h2: 24,
  body: 22,
  caption: 18,
} as const;

export const typography = {
  /** 页面大标题（宋体，清晰主次） */
  display: {
    fontFamily: fonts.brand,
    fontSize: fontSize.display,
    lineHeight: lineHeight.display,
    fontWeight: '700',
    color: colors.ink,
  } satisfies TextStyle,
  /** 区块 / 卡片标题（宋体） */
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
  /** 数字（耗时 / 数量 / 时间，等宽表格数字） */
  num: {
    fontFamily: fonts.num,
    fontSize: fontSize.body,
    lineHeight: lineHeight.body,
    color: colors.ink,
    fontVariant: ['tabular-nums'],
  } satisfies TextStyle,
} as const;

/** 厨房模式（P22 专属放大规范，单手远距可读） */
export const kitchen = {
  body: 22,
  lineHeight: 34,
  ingredient: 22,
  checkBox: 28,
  touchMin: 56,
  touchGap: 12,
} as const;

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

/** 间距：4pt 网格 */
export const space = {
  xxs: 4,
  xs: 8,
  sm: 12,
  md: 16,
  lg: 20,
  xl: 24,
  xxl: 32,
} as const;

/**
 * 几何圆角（方印 × 温角体系，彻底克制药丸滥用）：
 *  - xs (4): 方印角标 TagBadge
 *  - sm (8): 内嵌纸井、缩略图、芯片
 *  - control (10): 按钮、输入框、分段切换槽
 *  - md (12): 素笺卡片
 *  - lg (20): 底部浮层顶角
 *  - pill (999): 仅用于圆形头像与极少数纯圆图标按钮
 */
export const radius = {
  xs: 4,
  sm: 8,
  control: 10,
  md: 12,
  lg: 20,
  pill: 999,
} as const;

/** 动效（克制沉稳，无多余弹跳） */
export const motion = {
  fast: 140,
  base: 220,
  blindboxFlip: 380,
  addToCart: 280,
  easing: [0.22, 1, 0.36, 1] as const,
} as const;

/** 常规模式下最小可点区域（iOS HIG 44pt） */
export const touch = {
  min: 44,
} as const;

/**
 * 投影纪律（Hallmark F24）：
 *  - 卡片使用 1px 发丝线界定，不叠投影（shadow.card 置空）；
 *  - 投影仅保留给真正脱离画布的悬浮层（Toast / 购物车浮条 / BottomSheet）。
 */
export const shadow = {
  card: {} satisfies ViewStyle,
  floating: {
    shadowColor: colors.ink,
    shadowOpacity: 0.14,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  } satisfies ViewStyle,
  sheet: {
    shadowColor: colors.ink,
    shadowOpacity: 0.18,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: -4 },
    elevation: 12,
  } satisfies ViewStyle,
} as const;

/** 1px 发丝描边 */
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
