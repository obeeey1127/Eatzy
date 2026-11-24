/**
 * 底部 Tab 的极简线性图标：24×24 网格、1.7 stroke、圆角端点。
 * 不用图标库，保持与插画同一套手绘笔感，也让包体不额外变大。
 */
import type { ReactElement } from 'react';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';

export interface TabIconProps {
  color: string;
  size?: number;
  /** 选中态可以稍微加粗一点 */
  focused?: boolean;
}

const VIEW_BOX = '0 0 24 24';

function strokeWidth(focused?: boolean): number {
  return focused ? 2 : 1.7;
}

/** 点餐：一碗饭 + 一双筷子 */
export function BowlIcon({ color, size = 24, focused }: TabIconProps): ReactElement {
  return (
    <Svg width={size} height={size} viewBox={VIEW_BOX} fill="none">
      <Path
        d="M3.5 11.5h17c0 4.2-3.4 7.2-8.5 7.2s-8.5-3-8.5-7.2Z"
        stroke={color}
        strokeWidth={strokeWidth(focused)}
        strokeLinejoin="round"
      />
      <Path
        d="M8 8.6c-1.1-.9.2-1.9-.5-2.9M12 8.6c-1.1-.9.2-1.9-.5-2.9M16 8.6c-1.1-.9.2-1.9-.5-2.9"
        stroke={color}
        strokeWidth={strokeWidth(focused)}
        strokeLinecap="round"
      />
    </Svg>
  );
}

/** 厨房：灶火 */
export function FlameIcon({ color, size = 24, focused }: TabIconProps): ReactElement {
  return (
    <Svg width={size} height={size} viewBox={VIEW_BOX} fill="none">
      <Path
        d="M12 3.5c3.6 3 4.8 5.2 4.8 7.6 0 1.4-.5 2.4-1.3 3.3.2-1.9-.6-3.4-2-4.7.2 2.3-.7 3.6-2 4.6-1 .8-1.6 1.8-1.6 3 0 1.1.6 2.1 1.6 2.8-2.9-.5-4.9-2.9-4.9-5.8 0-2.7 1.6-4.6 3.4-6.2.4 1.2 1 2 1.6 2.5.6-2.7 1.4-5.1.4-7.1Z"
        stroke={color}
        strokeWidth={strokeWidth(focused)}
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/** 菜库：一本摊开的册子 */
export function BookIcon({ color, size = 24, focused }: TabIconProps): ReactElement {
  return (
    <Svg width={size} height={size} viewBox={VIEW_BOX} fill="none">
      <Path
        d="M4 5.2c2.6-.6 5-.4 8 1.1v13c-3-1.5-5.4-1.7-8-1.1V5.2Z"
        stroke={color}
        strokeWidth={strokeWidth(focused)}
        strokeLinejoin="round"
      />
      <Path
        d="M20 5.2c-2.6-.6-5-.4-8 1.1v13c3-1.5 5.4-1.7 8-1.1V5.2Z"
        stroke={color}
        strokeWidth={strokeWidth(focused)}
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/** 订单：一张有折角的单据 */
export function ReceiptIcon({ color, size = 24, focused }: TabIconProps): ReactElement {
  return (
    <Svg width={size} height={size} viewBox={VIEW_BOX} fill="none">
      <Path
        d="M6 3.5h9.5L19 7v13.5l-2.2-1.4-2.1 1.4-2.2-1.4-2.2 1.4-2.1-1.4L6 20V3.5Z"
        stroke={color}
        strokeWidth={strokeWidth(focused)}
        strokeLinejoin="round"
      />
      <Line
        x1="9"
        y1="9"
        x2="15.5"
        y2="9"
        stroke={color}
        strokeWidth={strokeWidth(focused)}
        strokeLinecap="round"
      />
      <Line
        x1="9"
        y1="12.6"
        x2="14"
        y2="12.6"
        stroke={color}
        strokeWidth={strokeWidth(focused)}
        strokeLinecap="round"
      />
    </Svg>
  );
}

/** 记录：一只时钟（餐次记录按日期区间查） */
export function HistoryIcon({ color, size = 24, focused }: TabIconProps): ReactElement {
  return (
    <Svg width={size} height={size} viewBox={VIEW_BOX} fill="none">
      <Circle cx="12" cy="12" r="8.2" stroke={color} strokeWidth={strokeWidth(focused)} />
      <Path
        d="M12 7.4v4.9l3.3 1.9"
        stroke={color}
        strokeWidth={strokeWidth(focused)}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/** 我的：一个人 */
export function PersonIcon({ color, size = 24, focused }: TabIconProps): ReactElement {
  return (
    <Svg width={size} height={size} viewBox={VIEW_BOX} fill="none">
      <Circle cx="12" cy="8.4" r="3.6" stroke={color} strokeWidth={strokeWidth(focused)} />
      <Path
        d="M4.8 20c.7-3.7 3.6-5.6 7.2-5.6s6.5 1.9 7.2 5.6"
        stroke={color}
        strokeWidth={strokeWidth(focused)}
        strokeLinecap="round"
      />
    </Svg>
  );
}

/** 通知铃铛（页面内也用） */
export function BellGlyph({ color, size = 24 }: TabIconProps): ReactElement {
  return (
    <Svg width={size} height={size} viewBox={VIEW_BOX} fill="none">
      <Path
        d="M6.5 16.5c.8-.8 1.2-1.8 1.2-3.2v-1.6c0-2.6 1.9-4.7 4.3-4.7s4.3 2.1 4.3 4.7v1.6c0 1.4.4 2.4 1.2 3.2H6.5Z"
        stroke={color}
        strokeWidth={1.7}
        strokeLinejoin="round"
      />
      <Path
        d="M10.5 19c.4.7 1 1 1.5 1s1.1-.3 1.5-1"
        stroke={color}
        strokeWidth={1.7}
        strokeLinecap="round"
      />
      <Rect x="11.2" y="3.6" width="1.6" height="1.6" rx="0.8" fill={color} />
    </Svg>
  );
}