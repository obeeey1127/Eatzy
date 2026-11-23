/**
 * 新中式纯矢量插画 —— 逐条转写自 assets/illustrations/*.svg。
 * 原资产是 200×160 viewBox 的手绘风矢量，这里保持 1:1 几何关系，只做
 * react-native-svg 的属性改写（kebab-case → camelCase），确保空态/引导页
 * 与 App Store 截图里的插画完全一致。
 */
import type { ReactElement } from 'react';
import Svg, {
  Circle,
  Ellipse,
  G,
  Line,
  Path,
  Rect,
  Text as SvgText,
} from 'react-native-svg';

import { colors } from '../theme/tokens';

export type IllustrationName =
  | 'empty-menu'
  | 'empty-orders'
  | 'empty-shopping'
  | 'offline-network'
  | 'blindbox-hero';

export interface EatzyIllustrationProps {
  name: IllustrationName;
  /** 默认按原始比例 200×160 渲染 */
  width?: number;
  height?: number;
  opacity?: number;
  /** 无障碍描述，默认取插画语义 */
  accessibilityLabel?: string;
}

const VIEW_BOX = '0 0 200 160';
const RATIO = 160 / 200;

/** 空菜单：素瓷碗 + 筷子 + 热气 + 朱砂小印 */
function EmptyMenu(): ReactElement {
  return (
    <>
      <Ellipse cx={100} cy={134} rx={54} ry={6} fill={colors.bgSunken} />
      <Path
        d="M 52 94 C 54 116 70 130 94 130 C 118 130 134 116 136 94 Z"
        fill={colors.bgCard}
        stroke={colors.ink}
        strokeWidth={2.4}
        strokeLinejoin="round"
      />
      <Path
        d="M 84 130.5 C 86 134.5 102 134.5 104 130.5"
        fill="none"
        stroke={colors.inkSoft}
        strokeWidth={1.8}
        strokeLinecap="round"
      />
      <Ellipse
        cx={94}
        cy={94}
        rx={42}
        ry={8.5}
        fill={colors.bgCard}
        stroke={colors.ink}
        strokeWidth={2.4}
      />
      <Ellipse
        cx={94}
        cy={94}
        rx={33}
        ry={6}
        fill="none"
        stroke={colors.inkSoft}
        strokeWidth={1.6}
        opacity={0.45}
      />
      <G
        fill="none"
        stroke={colors.inkSoft}
        strokeWidth={2}
        strokeLinecap="round"
        opacity={0.3}
      >
        <Path d="M 78 84 C 71 76 84 71 78 61 C 74 54 82 49 79 41" />
        <Path d="M 96 82 C 89 73 102 67 96 56 C 92 49 100 44 97 36" />
        <Path d="M 113 84 C 107 77 118 72 113 63 C 109 57 116 52 113 45" />
      </G>
      <Line
        x1={130}
        y1={90}
        x2={170}
        y2={48}
        stroke={colors.ink}
        strokeWidth={3}
        strokeLinecap="round"
      />
      <Line
        x1={137}
        y1={95}
        x2={176}
        y2={55}
        stroke={colors.inkSoft}
        strokeWidth={3}
        strokeLinecap="round"
      />
      <Rect x={150} y={112} width={20} height={20} rx={3} fill={colors.cinnabar} />
      <Rect
        x={154.5}
        y={116.5}
        width={11}
        height={11}
        rx={1}
        fill="none"
        stroke={colors.onCinnabar}
        strokeWidth={1.5}
      />
    </>
  );
}

/** 暂无点单：素盘 + 垂挂食单 + 朱砂落笔 */
function EmptyOrders(): ReactElement {
  return (
    <>
      <Ellipse cx={96} cy={136} rx={56} ry={6} fill={colors.bgSunken} />
      <Circle cx={72} cy={100} r={38} fill={colors.bgCard} stroke={colors.ink} strokeWidth={2.4} />
      <Circle
        cx={72}
        cy={100}
        r={27}
        fill="none"
        stroke={colors.inkSoft}
        strokeWidth={1.8}
        opacity={0.3}
      />
      <Circle
        cx={140}
        cy={31}
        r={3.2}
        fill="none"
        stroke={colors.inkSoft}
        strokeWidth={1.8}
      />
      <Line
        x1={140}
        y1={34}
        x2={140}
        y2={46}
        stroke={colors.inkSoft}
        strokeWidth={1.6}
        strokeLinecap="round"
      />
      <Rect
        x={112}
        y={46}
        width={56}
        height={9}
        rx={4.5}
        fill={colors.bgSunken}
        stroke={colors.inkSoft}
        strokeWidth={2}
      />
      <Rect
        x={112}
        y={113}
        width={56}
        height={9}
        rx={4.5}
        fill={colors.bgSunken}
        stroke={colors.inkSoft}
        strokeWidth={2}
      />
      <Rect
        x={118}
        y={55}
        width={44}
        height={58}
        fill={colors.bgCard}
        stroke={colors.inkSoft}
        strokeWidth={2}
        strokeLinejoin="round"
      />
      <G stroke={colors.inkSoft} strokeWidth={2.2} strokeLinecap="round" opacity={0.45}>
        <Line x1={126} y1={68} x2={154} y2={68} />
        <Line x1={126} y1={77} x2={154} y2={77} />
        <Line x1={126} y1={86} x2={148} y2={86} />
      </G>
      <Line
        x1={126}
        y1={100}
        x2={140}
        y2={100}
        stroke={colors.cinnabar}
        strokeWidth={2.6}
        strokeLinecap="round"
      />
      <Circle cx={147} cy={100} r={1.9} fill={colors.cinnabar} />
    </>
  );
}

/** 清单已买齐：编织菜篮 + 青菜叶 + 苔绿勾选徽标 */
function EmptyShopping(): ReactElement {
  return (
    <>
      <Ellipse cx={100} cy={138} rx={52} ry={6} fill={colors.bgSunken} />
      <Path
        d="M 68 92 C 70 56 130 56 132 92"
        fill="none"
        stroke={colors.inkSoft}
        strokeWidth={3}
        strokeLinecap="round"
      />
      <Path
        d="M 84 88 C 78 78 84 66 96 66 C 97 76 92 85 84 88 Z"
        fill={colors.bgSunken}
        stroke={colors.inkSoft}
        strokeWidth={2}
        strokeLinejoin="round"
      />
      <Path
        d="M 88 86 C 88 78 91 71 95 68"
        fill="none"
        stroke={colors.inkSoft}
        strokeWidth={1.4}
        opacity={0.45}
        strokeLinecap="round"
      />
      <Path
        d="M 106 88 C 105 78 112 68 122 68 C 121 78 115 86 106 88 Z"
        fill={colors.bgCard}
        stroke={colors.inkSoft}
        strokeWidth={2}
        strokeLinejoin="round"
      />
      <Path
        d="M 108 86 C 110 78 114 72 119 69"
        fill="none"
        stroke={colors.inkSoft}
        strokeWidth={1.4}
        opacity={0.45}
        strokeLinecap="round"
      />
      <Path
        d="M 56 92 L 144 92 L 134 130 L 66 130 Z"
        fill={colors.bgSunken}
        stroke={colors.inkSoft}
        strokeWidth={2.4}
        strokeLinejoin="round"
      />
      <G stroke={colors.inkSoft} strokeWidth={1.6} opacity={0.35} strokeLinecap="round">
        <Line x1={59} y1={102} x2={141} y2={102} />
        <Line x1={62} y1={112} x2={138} y2={112} />
        <Line x1={65} y1={122} x2={135} y2={122} />
      </G>
      <G stroke={colors.inkSoft} strokeWidth={1.5} opacity={0.28} strokeLinecap="round">
        <Line x1={76} y1={97} x2={76} y2={129} />
        <Line x1={92} y1={97} x2={92} y2={129} />
        <Line x1={108} y1={97} x2={108} y2={129} />
        <Line x1={124} y1={97} x2={124} y2={129} />
      </G>
      <Rect
        x={52}
        y={86}
        width={96}
        height={11}
        rx={5.5}
        fill={colors.bgCard}
        stroke={colors.inkSoft}
        strokeWidth={2.4}
      />
      <Circle cx={142} cy={112} r={17} fill={colors.moss} stroke={colors.bgCard} strokeWidth={2.5} />
      <Path
        d="M 134 112 L 139.5 118 L 151 105.5"
        fill="none"
        stroke={colors.bgCard}
        strokeWidth={3.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  );
}

/** 网络离线：一盏茶 + 断开的云纹 + 朱砂断点 */
function OfflineNetwork(): ReactElement {
  return (
    <>
      <Ellipse cx={100} cy={140} rx={48} ry={5.5} fill={colors.bgSunken} />
      <Ellipse
        cx={100}
        cy={127}
        rx={44}
        ry={8}
        fill={colors.bgCard}
        stroke={colors.inkSoft}
        strokeWidth={2}
      />
      <Path
        d="M 76 100 C 78 118 86 125 100 125 C 114 125 122 118 124 100 Z"
        fill={colors.bgCard}
        stroke={colors.ink}
        strokeWidth={2.4}
        strokeLinejoin="round"
      />
      <Ellipse
        cx={100}
        cy={100}
        rx={24}
        ry={5.5}
        fill={colors.bgCard}
        stroke={colors.ink}
        strokeWidth={2.4}
      />
      <Ellipse
        cx={100}
        cy={100}
        rx={18}
        ry={4}
        fill={colors.bgSunken}
        stroke={colors.inkSoft}
        strokeWidth={1.5}
        opacity={0.45}
      />
      <G fill="none" stroke={colors.inkSoft} strokeWidth={1.8} strokeLinecap="round" opacity={0.25}>
        <Path d="M 91 93 C 88 89 93 86 91 83" />
        <Path d="M 109 93 C 106 89 111 86 109 83" />
      </G>
      <Path
        d="M 34 78 C 27 78 22 73 24 67 C 25.5 62 30 59.5 35 60.5 C 36 53 43 48 50 51 C 55 44.5 65 45.5 68 53 C 76 51 82 57 80 64 C 86 65.5 87.5 72 83 75.5 C 81 77 79 78 76.5 78"
        fill="none"
        stroke={colors.inkSoft}
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M 96 78 C 91 78 88 74 90 69.5 C 91.5 66 95 64.5 98 65.2 C 99.5 60 105 57 110 59.5 C 114 55.5 121 57 122.5 62 C 128.5 62.5 131 68 128 72 C 126.5 75 123.5 76.5 120.5 76.5"
        fill="none"
        stroke={colors.inkSoft}
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <G
        stroke={colors.inkSoft}
        strokeWidth={2}
        strokeLinecap="round"
        opacity={0.35}
        strokeDasharray="7 6"
      >
        <Line x1={30} y1={86} x2={74} y2={86} />
        <Line x1={96} y1={86} x2={170} y2={86} />
      </G>
      <Circle cx={85} cy={86} r={3.5} fill={colors.cinnabar} />
    </>
  );
}

/** 盲盒：竹制食签筒 + 朱砂「吃」字签 */
function BlindboxHero(): ReactElement {
  return (
    <>
      <Ellipse cx={100} cy={142} rx={46} ry={5.5} fill={colors.bgSunken} />
      <Line
        x1={84}
        y1={88}
        x2={80}
        y2={52}
        stroke={colors.inkSoft}
        strokeWidth={3}
        strokeLinecap="round"
      />
      <Line
        x1={116}
        y1={88}
        x2={121}
        y2={56}
        stroke={colors.inkSoft}
        strokeWidth={3}
        strokeLinecap="round"
      />
      <Line
        x1={124}
        y1={88}
        x2={133}
        y2={68}
        stroke={colors.inkSoft}
        strokeWidth={2.6}
        strokeLinecap="round"
        opacity={0.85}
      />
      <Line
        x1={100}
        y1={88}
        x2={100}
        y2={44}
        stroke={colors.ink}
        strokeWidth={3.2}
        strokeLinecap="round"
      />
      <Rect x={86} y={18} width={28} height={26} rx={4} fill={colors.cinnabar} />
      <Circle cx={100} cy={23} r={1.8} fill={colors.cinnabarWash} />
      {/* 源 SVG 里「吃」是文本节点：显式指定宋体族与字号，避免 RN 下用默认无衬线体 */}
      <SvgText
        x={100}
        y={37}
        textAnchor="middle"
        fontFamily="Songti SC, Noto Serif SC, Source Han Serif SC, serif"
        fontSize={15}
        fill={colors.onCinnabar}
      >
        吃
      </SvgText>
      <Path
        d="M 72 88 L 72 130 Q 72 138 100 138 Q 128 138 128 130 L 128 88 Z"
        fill={colors.bgSunken}
        stroke={colors.ink}
        strokeWidth={2.4}
        strokeLinejoin="round"
      />
      <G fill="none" stroke={colors.inkSoft} strokeWidth={1.6} opacity={0.3}>
        <Path d="M 72 104 Q 100 111 128 104" />
        <Path d="M 72 121 Q 100 128 128 121" />
      </G>
      <Ellipse
        cx={100}
        cy={88}
        rx={28}
        ry={8}
        fill={colors.bgCard}
        stroke={colors.ink}
        strokeWidth={2.4}
      />
      <Ellipse
        cx={100}
        cy={88}
        rx={21}
        ry={5.5}
        fill={colors.line}
        stroke={colors.inkSoft}
        strokeWidth={1.4}
        opacity={0.9}
      />
    </>
  );
}

const ACCESSIBILITY_LABELS: Record<IllustrationName, string> = {
  'empty-menu': '空菜单：素瓷碗与筷子，碗上浮着热气',
  'empty-orders': '暂无点单：素盘与一卷垂挂的食单',
  'empty-shopping': '清单已买齐：编织菜篮与苔绿色勾选徽标',
  'offline-network': '网络离线：一盏茶与断开的云纹',
  'blindbox-hero': '帮我选：竹制食签筒与写着吃字的朱砂签',
};

const RENDERERS: Record<IllustrationName, () => ReactElement> = {
  'empty-menu': EmptyMenu,
  'empty-orders': EmptyOrders,
  'empty-shopping': EmptyShopping,
  'offline-network': OfflineNetwork,
  'blindbox-hero': BlindboxHero,
};

export function EatzyIllustration({
  name,
  width = 200,
  height,
  opacity,
  accessibilityLabel,
}: EatzyIllustrationProps): ReactElement {
  const Renderer = RENDERERS[name];
  return (
    <Svg
      width={width}
      height={height ?? Math.round(width * RATIO)}
      viewBox={VIEW_BOX}
      opacity={opacity}
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel ?? ACCESSIBILITY_LABELS[name]}
    >
      <Renderer />
    </Svg>
  );
}

export default EatzyIllustration;