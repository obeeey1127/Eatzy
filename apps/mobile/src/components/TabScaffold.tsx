/**
 * Tab 页公共骨架：家庭胶囊 + 页面标题 + 内容区 + 可选底部浮层。
 *
 * 所有 Tab 页共用它，保证「家庭名 / 角色切换 / 通知」永远在同一个位置，
 * Wave 3 往 children 里填业务内容即可，不用重复处理视角逻辑。
 */
import { useEffect, useMemo, useRef, type ComponentRef, type ReactNode } from 'react';
import { useRouter } from 'expo-router';
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { FamilyHeaderCapsule, type FamilyCapsuleFamily } from './FamilyHeaderCapsule';
import {
  selectActiveMembersStable,
  selectMyRole,
  selectPendingApprovalCount,
  useAppStore,
} from '../store/useAppStore';
import { colors, hairline, space, typography } from '../theme/tokens';

export interface TabScaffoldProps {
  title: string;
  subtitle?: string;
  /** 标题右侧的小工具（搜索、筛选等） */
  headerRight?: ReactNode;
  /**
   * 吸顶区（v1.9）：固定渲染在标题行与内容滚动区之间，不随内容滚走。
   * 三餐 / 厨房把「早 | 午 | 晚」胶囊放这里，滚到顶就钉住。
   * 故意不用 ScrollView 的 stickyHeaderIndices：RN Web 上会多算一层 gap，
   * 三端（iOS / Android / Web）表现不一致，而这里是零兼容坑的纯布局方案。
   */
  stickyHeader?: ReactNode;
  children: ReactNode;
  /** 底部浮层（购物车条 / 主行动按钮） */
  footer?: ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
  scrollable?: boolean;
  /**
   * 变化时把内容区自动滚回顶部（v1.9.1）。
   * 三餐 / 厨房在切日期或切餐次时传入，否则从滑到底部的长页面
   * 切到只有一张短卡片的页面时，纵向偏移还停在下面，看上去就像「一片空白」。
   */
  scrollResetKey?: string | number;
}

export function TabScaffold({
  title,
  subtitle,
  headerRight,
  stickyHeader,
  children,
  footer,
  contentStyle,
  scrollable = true,
  scrollResetKey,
}: TabScaffoldProps) {
  const router = useRouter();
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const families = useAppStore((state) => state.families);
  const members = useAppStore(selectActiveMembersStable);
  const userId = useAppStore((state) => state.user?.id ?? null);
  const myRole = useAppStore(selectMyRole);
  const switchFamily = useAppStore((state) => state.switchFamily);
  const showToast = useAppStore((state) => state.showToast);
  const pendingApprovals = useAppStore(selectPendingApprovalCount);

  const activeFamily = families.find((family) => family.id === activeFamilyId) ?? null;

  const capsuleFamilies: FamilyCapsuleFamily[] = useMemo(
    () =>
      families.map((family) => ({
        id: family.id,
        name: family.name,
        role: family.role,
        memberCount: family.memberCount,
      })),
    [families],
  );

  // 切日期 / 切餐次后视角归顶：短页面的底部就是最后一张卡片，不会再滑进空白区
  useEffect(() => {
    if (scrollResetKey === undefined) {
      return;
    }
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [scrollResetKey]);

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <FamilyHeaderCapsule
        familyName={activeFamily?.name ?? '这个家'}
        families={capsuleFamilies}
        activeFamilyId={activeFamilyId}
        members={members}
        currentUserId={userId ?? ''}
        role={myRole ?? 'DINER'}
        unreadCount={pendingApprovals}
        onSelectFamily={switchFamily}
        onPressNotifications={() => {
          showToast(
            pendingApprovals > 0
              ? `厨房里还有 ${pendingApprovals} 道菜等你点头`
              : '暂时没有新提醒，有家人点单会在这里冒红点',
            'info',
          );
        }}
        onPressInvite={() => router.push('/family/invite')}
        onPressMembers={() => router.push('/family/members')}
        onCreateFamily={() => router.push('/family/setup')}
      />

      <View style={styles.titleRow}>
        <View style={styles.titleText}>
          <Text style={[typography.h1, styles.title]}>{title}</Text>
          {subtitle ? (
            <Text style={[typography.caption, styles.subtitle]}>{subtitle}</Text>
          ) : null}
        </View>
        {headerRight}
      </View>

      {stickyHeader ? <View style={styles.sticky}>{stickyHeader}</View> : null}

      {scrollable ? (
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={[styles.content, contentStyle]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          // 内容没超出一屏时禁止 iOS 橡皮筋向下拖出空白（v1.9.1）
          alwaysBounceVertical={false}
        >
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.flexContent, contentStyle]}>{children}</View>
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
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: space.sm,
  },
  titleText: {
    flex: 1,
    gap: 1,
  },
  title: {
    letterSpacing: 1,
  },
  subtitle: {
    color: colors.inkMuted,
  },
  sticky: {
    backgroundColor: colors.bg,
    paddingHorizontal: space.lg,
    paddingBottom: space.xs,
    borderBottomWidth: hairline,
    borderBottomColor: colors.line,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingBottom: space.xxl,
    gap: space.sm,
  },
  flexContent: {
    flex: 1,
    paddingHorizontal: space.lg,
  },
  footer: {
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
  },
});

export default TabScaffold;