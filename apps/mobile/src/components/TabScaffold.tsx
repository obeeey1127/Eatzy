/**
 * Tab 页公共骨架：家庭胶囊 + 页面标题 + 内容区 + 可选底部浮层。
 *
 * 所有 Tab 页共用它，保证「家庭名 / 角色切换 / 通知」永远在同一个位置，
 * Wave 3 往 children 里填业务内容即可，不用重复处理视角逻辑。
 */
import {
  createContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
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
  useAppStore,
} from '../store/useAppStore';
import { colors, hairline, space, typography } from '../theme/tokens';

export interface TabScaffoldViewportInfo {
  /** 外层纵向 ScrollView 的可见视口高度（不含吸顶区 / 标题 / 吸底 footer） */
  viewportHeight: number;
  /** 内容容器实际的底部 paddingBottom（默认 space.xxl，允许 contentStyle 覆盖） */
  contentBottomPadding: number;
}

/**
 * 内容滚动区的**可见视口度量**（v2.0.1 T-038 需求 1 / T-039B P3-4）。
 *
 * 为什么需要它：`SegmentedSwipePager` 把横向 ScrollView 的高度锁成「当前页内容高度」，
 * 空餐次卡片只有 ~180pt，于是下半屏落在横向分页容器**外面**——手指滑在卡片下方空白区时
 * 摸不到分页容器，整屏左右滑动就失效了。分页器必须知道「我现在还能占多高」以及
 * 「外层内容容器的底部留白」，才能把短页撑满可见余量（同时绝不制造多余纵向滚动）。
 *
 * 默认 viewportHeight = 0 表示没有外层骨架（独立使用分页器）时保持旧行为，不猜测高度。
 */
export const TabScaffoldViewportContext = createContext<TabScaffoldViewportInfo>({
  viewportHeight: 0,
  contentBottomPadding: 0,
});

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
  /** 外层纵向 ScrollView 的可见高度（不含吸顶区 / 标题 / 吸底 footer） */
  const [scrollViewportHeight, setScrollViewportHeight] = useState(0);
  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const families = useAppStore((state) => state.families);
  const members = useAppStore(selectActiveMembersStable);
  const userId = useAppStore((state) => state.user?.id ?? null);
  const myRole = useAppStore(selectMyRole);
  const switchFamily = useAppStore((state) => state.switchFamily);
  /**
   * v2.0：铃铛只绑「真实未读通知数」。
   * 旧版绑的是 `selectPendingApprovalCount`（待审批菜数）——那个数字属于厨房看板，
   * 放进铃铛就会变成「红点 5 个，点进去只有 2 条消息」的信任损耗。
   * 大厨的「还有 N 道菜等你点头」已移到厨房卡内的提示胶囊。
   */
  const unreadNotifications = useAppStore((state) => state.notificationsUnread);

  const activeFamily = families.find((family) => family.id === activeFamilyId) ?? null;

  /** 解析内容区真实的 paddingBottom，避免分页器跨组件硬编码 space.xxl（T-039B P3-4） */
  const flattenedContent = StyleSheet.flatten([styles.content, contentStyle]);
  const contentBottomPadding =
    typeof flattenedContent?.paddingBottom === 'number'
      ? flattenedContent.paddingBottom
      : space.xxl;
  const viewportInfo = useMemo<TabScaffoldViewportInfo>(
    () => ({ viewportHeight: scrollViewportHeight, contentBottomPadding }),
    [scrollViewportHeight, contentBottomPadding],
  );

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

  // P2-1：通知未读数的「进 App / 切前台」刷新已上移到根布局 `app/_layout.tsx`。
  // 以前每个 Tab 都挂一份 AppState 监听，4 个 Tab + 前台事件会并发打出 5 个 N1。

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <FamilyHeaderCapsule
        familyName={activeFamily?.name ?? '这个家'}
        families={capsuleFamilies}
        activeFamilyId={activeFamilyId}
        members={members}
        currentUserId={userId ?? ''}
        role={myRole ?? 'DINER'}
        unreadCount={unreadNotifications}
        onSelectFamily={switchFamily}
        // v2.0：铃铛进通知中心（旧版只弹一句 Toast，用户永远看不到历史消息）
        onPressNotifications={() => router.push('/notifications')}
        onPressInvite={() => router.push('/family/invite')}
        onPressMembers={() => router.push('/family/members')}
        onCreateFamily={() => router.push('/family/setup')}
      />

      <View style={styles.titleRow}>
        <View style={styles.titleText}>
          <Text style={[typography.display, styles.title]}>{title}</Text>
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
          // 只上报可见高度（ScrollView 自身高度），不掺内容高度：
          // 分页器据此算「短页还能撑多高」，量的是内容高度的话这个值会被自己撑大而失控
          onLayout={(event) => {
            const next = Math.round(event.nativeEvent.layout.height);
            setScrollViewportHeight((prev) => (Math.abs(prev - next) <= 1 ? prev : next));
          }}
        >
          {/* Provider 不产生布局节点：children 仍是内容容器的直接子节点，onLayout 的 y 才是真偏移 */}
          <TabScaffoldViewportContext.Provider value={viewportInfo}>
            {children}
          </TabScaffoldViewportContext.Provider>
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
    paddingTop: space.xxs,
    paddingBottom: space.sm,
  },
  titleText: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: 26,
    lineHeight: 33,
  },
  subtitle: {
    color: colors.inkMuted,
  },
  sticky: {
    backgroundColor: colors.bg,
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
    borderBottomWidth: hairline,
    borderBottomColor: colors.line,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.xxl,
    gap: space.md,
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