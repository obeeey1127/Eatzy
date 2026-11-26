/**
 * 栈页公共骨架（所有 P4~P8 的二级页面共用）。
 *
 * 和 TabScaffold 的分工：Tab 页要家庭胶囊 + 角色标识，二级页不要；
 * 二级页只要「返回 + 标题 + 内容 + 可选底部行动条」，所以单独抽一个，
 * 免得 8 个页面各写一套 header 边距。
 */
import type { ReactNode } from 'react';
import { useRouter } from 'expo-router';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { colors, hairline, radius, space, typography } from '../theme/tokens';

export interface StackScaffoldProps {
  title: string;
  subtitle?: string;
  headerRight?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  scrollable?: boolean;
  /** 自定义返回行为（厨房模式要弹二次确认） */
  onBack?: () => void;
  /** 隐藏返回箭头：沉浸式页面自己画返回按钮 */
  hideBack?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  /** 内容区是否带左右留白，默认 true */
  padded?: boolean;
  /** 下拉刷新（通知中心 / 历史记录这类「随时会变」的列表） */
  refreshing?: boolean;
  onRefresh?: () => void;
}

export function StackScaffold({
  title,
  subtitle,
  headerRight,
  children,
  footer,
  scrollable = true,
  onBack,
  hideBack = false,
  contentStyle,
  padded = true,
  refreshing,
  onRefresh,
}: StackScaffoldProps) {
  const router = useRouter();

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <View style={styles.header}>
        {hideBack ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="返回"
            onPress={onBack ?? (() => router.back())}
            hitSlop={10}
            style={styles.back}
          >
            <Text style={styles.backText}>←</Text>
          </Pressable>
        )}
        <View style={styles.headerText}>
          <Text style={[typography.h1, styles.title]} numberOfLines={1}>
            {title}
          </Text>
          {subtitle ? (
            <Text style={[typography.caption, styles.subtitle]} numberOfLines={2}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {headerRight}
      </View>

      {scrollable ? (
        <ScrollView
          contentContainerStyle={[
            styles.content,
            padded ? null : styles.contentFlush,
            contentStyle,
          ]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            onRefresh ? (
              <RefreshControl
                refreshing={refreshing === true}
                onRefresh={onRefresh}
                tintColor={colors.inkMuted}
              />
            ) : undefined
          }
        >
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.flexContent, padded ? null : styles.contentFlush, contentStyle]}>
          {children}
        </View>
      )}

      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: space.sm,
    borderBottomWidth: hairline,
    borderBottomColor: colors.line,
  },
  back: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgCard,
    borderWidth: hairline,
    borderColor: colors.line,
  },
  backText: {
    fontFamily: typography.h2.fontFamily,
    fontSize: 18,
    lineHeight: 22,
    color: colors.ink,
  },
  headerText: {
    flex: 1,
    gap: 1,
  },
  title: {
    letterSpacing: 0.5,
  },
  subtitle: {
    color: colors.inkMuted,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.xxl,
    gap: space.sm,
  },
  contentFlush: {
    paddingHorizontal: 0,
  },
  flexContent: {
    flex: 1,
    paddingHorizontal: space.lg,
  },
  footer: {
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    backgroundColor: colors.bg,
    gap: space.xs,
  },
});

export default StackScaffold;
