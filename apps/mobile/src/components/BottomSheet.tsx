/**
 * 底部浮层（Sheet）—— P10-2 盲盒、P21-1 手动增补、P22-1 复盘等所有「从底部上滑」的容器。
 *
 * 为什么抽出来：Wave 3 有 6 个页面要弹浮层，每个页面自己写一遍 Modal + scrim + 圆角 +
 * 键盘避让，会写出 6 套略有差异的边距。统一在这里控制，视觉走查只改一处。
 *
 * v1.9.1 修的是两个会让整张浮层「看起来是空的」的硬 Bug：
 *  ① 内容区 `<ScrollView style={{ flex: 1 }}>` 在 auto-height 容器里
 *     （外层只有 `maxHeight` 百分比、没有具体高度）会被 `flexBasis: 0` 直接压成 0px，
 *     于是「点＋的口味卡」「自选区间日历」只剩标题和底部按钮，主体内容完全消失。
 *     现在改成**按窗口像素算出来的具体 maxHeight**，短内容按自身高度撑开，
 *     长内容固定头尾、中间内滚，iOS / Android / Web 三端一致。
 *  ② 遮罩改成与卡片**同级**的一层 `Pressable`，卡片内部不再套一个「吞冒泡」的 `Pressable`。
 *     这里只是结构更简洁、层级与原生命中测试一致：react-native-web 0.21.4 的
 *     `PressResponder` 在非 `disabled` 时本来就会自己 `stopPropagation()`，
 *     并不会因为父子嵌套就误关（早期注释把它写成「必然冒泡」是不准确的）。
 *
 * v1.9.2 收的体验债：
 *  ③ 去掉手工 `chromeReserve`（曾静态扣掉 ~236px，iPhone SE 上可用高度只剩 351，
 *     单日日历最后一行落在折叠线外）。现在只给 `ScrollView` 一个绝对 maxHeight，
 *     由 `flexShrink` 让它在 header / footer 之后吃掉剩余空间——Yoga 3.2.1 实测：
 *     header / footer 设 `flexShrink: 0` 后永不被挤出屏幕，小屏可多拿约 20~45px 真实高度
 *     （具体随安全区高度与 footer 按钮数变化）。
 *  ④ 顶部接安全区：`transparent + statusBarTranslucent` 下键盘弹起、内容过高时 sheet 会顶到 y=0，
 *     标题与「收起 ▾」会和状态栏 / 灵动岛重叠。scrim 现在带 `Math.max(insets.top, 12)` 内边距，
 *     高度预算也算的是「去掉状态栏后的可用高度」。
 *  ⑤ iOS 下 `ScrollView` 开启 `automaticallyAdjustKeyboardInsets`，辅助底部输入框滚入视野。
 */
import { useEffect, useRef, type ReactNode } from 'react';
import {
  Animated,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { X } from 'lucide-react-native';

import { colors, hairline, radius, space, typography } from '../theme/tokens';

export interface BottomSheetProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  children: ReactNode;
  /** 固定在浮层底部、不随内容滚动的区域（主按钮） */
  footer?: ReactNode;
  /** 内容默认可滚动；内容很短时传 false，避免 ScrollView 抢掉高度 */
  scrollable?: boolean;
  /** 最大高度占屏比例，默认 0.88 */
  maxHeightRatio?: number;
  contentStyle?: StyleProp<ViewStyle>;
}

export function BottomSheet({
  visible,
  onClose,
  title,
  subtitle,
  children,
  footer,
  scrollable = true,
  maxHeightRatio = 0.88,
  contentStyle,
}: BottomSheetProps) {
  const slideY = useRef(new Animated.Value(36)).current;
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (!visible) {
      return;
    }
    slideY.setValue(36);
    Animated.spring(slideY, {
      toValue: 0,
      tension: 120,
      friction: 16,
      useNativeDriver: true,
    }).start();
  }, [slideY, visible]);

  // 高度预算必须算成**具体像素**：外层只给百分比 maxHeight 时，容器高度仍是 auto，
  // 里面任何 flexBasis: 0 的子项（包括 ScrollView 的默认样式）都会被压成 0px。
  // 预算基数扣掉 insets.top：scrim 已经为安全区留了内边距，这里再按整屏算会溢出一截。
  //
  // 不再预扣 header / footer 的「估算高度」：以前静态扣 ~236px，小屏（iPhone SE 667pt）
  // 下 ScrollView 只剩 351，单日日历最后一行掉到折叠线外。现在 ScrollView 只吃 maxHeight
  // 这个上界，真实高度由 flex 分配（header / footer 的 flexShrink 为 0，ScrollView 为 1）。
  const maxSheetHeight = Math.round((windowHeight - insets.top) * maxHeightRatio);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={[styles.scrim, { paddingTop: Math.max(insets.top, 12) }]}>
          {/* 背景遮罩单独一层、与卡片同级：卡片内部怎么点都不会冒泡到这里把浮层关掉 */}
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="关闭浮层"
          />

          <Animated.View
            style={[
              styles.sheet,
              {
                maxHeight: maxSheetHeight,
                transform: [{ translateY: slideY }],
              },
            ]}
          >
            <View style={styles.handle} />
            {title ? (
              <View style={styles.header}>
                <View style={styles.headerText}>
                  <Text style={[typography.h2, styles.title]}>{title}</Text>
                  {subtitle ? (
                    <Text style={[typography.caption, styles.subtitle]}>{subtitle}</Text>
                  ) : null}
                </View>
                {/* 关闭按钮从「收起 ▾」文字换成常用圆形 × 图标：所有浮层视觉一致、触控区更大 */}
                <Pressable
                  onPress={onClose}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="关闭"
                  style={styles.closeButton}
                >
                  <X size={18} strokeWidth={2.2} color={colors.inkSoft} />
                </Pressable>
              </View>
            ) : null}

            {scrollable ? (
              // 严禁 flex: 1 —— 见文件头 ① 的说明
              <ScrollView
                style={[styles.scroll, { maxHeight: maxSheetHeight }]}
                contentContainerStyle={[styles.content, contentStyle]}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                // iOS 键盘弹起时把正在输入的底部输入框自动滚进视野（Android 由系统 adjustResize 处理）
                automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
              >
                {children}
              </ScrollView>
            ) : (
              // P0-1：非滚动分支的高度链。
              // `styles.content` 只有 gap / padding，没有参与 flex 分配的能力；
              // 里面放的是自带内滚的 CHECKOUT 时，外层必须给它一个可收缩且
              // minHeight:0 的盒子，否则内容会把 footer 顶出屏幕（小屏 + 键盘必现）。
              // 注意：只给这个分支加，不碰滚动分支的 contentContainerStyle。
              <View style={[styles.content, styles.nonScrollContent, contentStyle]}>
                {children}
              </View>
            )}

            {footer ? <View style={styles.footer}>{footer}</View> : null}
          </Animated.View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  scrim: {
    flex: 1,
    backgroundColor: colors.scrim,
    justifyContent: 'flex-end',
  },
  sheet: {
    width: '100%',
    // 遮罩是同级 absoluteFill 层：给它一个更高的 zIndex，
    // 保证 Web（positioned 元素按 DOM 顺序叠加）与原生端都点在卡片上而不是遮罩上
    zIndex: 1,
    // 键盘弹出时 KeyboardAvoidingView 会把可用高度压小，maxHeight 是绝对值不会自己收，
    // flexShrink 让卡片跟着收，再由内部 ScrollView 吸收（flexShrink: 1）
    flexShrink: 1,
    gap: space.sm,
    backgroundColor: colors.bgCard,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: space.xl,
  },
  /**
   * ScrollView 的默认样式（RN 与 react-native-web 都有）带 `flexGrow: 1`，
   * 在 auto-height 容器里会抢高度甚至塌缩。这里显式归零 flexGrow、
   * 保留 flexShrink 让超长内容在 maxHeight 处被裁切并内滚。
   */
  scroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.line,
    marginBottom: space.xs,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: space.sm,
    // 绝不参与收缩：高度不够时只压中间的 ScrollView，头尾永远留在屏幕内
    flexShrink: 0,
  },
  headerText: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontFamily: typography.h1.fontFamily,
  },
  subtitle: {
    color: colors.inkMuted,
  },
  /** 圆形图标关闭按钮：36pt 触控区（配 hitSlop 实际更大），比「收起 ▾」更接近系统习惯 */
  closeButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgSunken,
    flexShrink: 0,
  },
  content: {
    gap: space.sm,
    paddingBottom: space.xs,
  },
  /**
   * 非滚动分支专用：允许收缩并把最小高度压到 0，
   * 让里面的内滚区域（CHECKOUT 三步向导）自己吸收高度差。
   */
  nonScrollContent: {
    flexShrink: 1,
    minHeight: 0,
  },
  footer: {
    gap: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
    // 同上：按钮区永远完整可见，收缩压力全部交给内容区
    flexShrink: 0,
  },
});

export default BottomSheet;
