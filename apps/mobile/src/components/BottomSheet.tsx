/**
 * 底部浮层（Sheet）—— P10-2 盲盒、P21-1 手动增补、P22-1 复盘等所有「从底部上滑」的容器。
 *
 * 为什么抽出来：Wave 3 有 6 个页面要弹浮层，每个页面自己写一遍 Modal + scrim + 圆角 +
 * 键盘避让，会写出 6 套略有差异的边距。统一在这里控制，视觉走查只改一处。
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
  type StyleProp,
  type ViewStyle,
} from 'react-native';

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
        <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="关闭浮层">
          {/* 内层 Animated.View + Pressable 实现顺滑上滑过渡且吞掉冒泡 */}
          <Animated.View
            style={[
              styles.sheet,
              {
                maxHeight: `${Math.round(maxHeightRatio * 100)}%`,
                transform: [{ translateY: slideY }],
              },
            ]}
          >
            <Pressable style={styles.sheetInner} onPress={() => undefined}>
              <View style={styles.handle} />
              {title ? (
                <View style={styles.header}>
                  <View style={styles.headerText}>
                    <Text style={[typography.h2, styles.title]}>{title}</Text>
                    {subtitle ? (
                      <Text style={[typography.caption, styles.subtitle]}>{subtitle}</Text>
                    ) : null}
                  </View>
                  <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="收起">
                    <Text style={[typography.caption, styles.close]}>收起 ▾</Text>
                  </Pressable>
                </View>
              ) : null}

              {scrollable ? (
                <ScrollView
                  style={styles.flex}
                  contentContainerStyle={[styles.content, contentStyle]}
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                >
                  {children}
                </ScrollView>
              ) : (
                <View style={[styles.content, contentStyle]}>{children}</View>
              )}

              {footer ? <View style={styles.footer}>{footer}</View> : null}
            </Pressable>
          </Animated.View>
        </Pressable>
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
    backgroundColor: colors.bgCard,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: space.xl,
  },
  sheetInner: {
    gap: space.sm,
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
  close: {
    color: colors.inkMuted,
    paddingTop: 4,
  },
  content: {
    gap: space.sm,
    paddingBottom: space.xs,
  },
  footer: {
    gap: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
});

export default BottomSheet;
