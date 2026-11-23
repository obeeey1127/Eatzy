/**
 * Tab 页公共骨架：家庭胶囊 + 页面标题 + 内容区 + 可选底部浮层。
 *
 * 所有 Tab 页共用它，保证「家庭名 / 角色切换 / 通知」永远在同一个位置，
 * Wave 3 往 children 里填业务内容即可，不用重复处理视角逻辑。
 */
import type { ReactNode } from 'react';
import { useMemo } from 'react';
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
  selectPendingApprovalCount,
  useAppStore,
} from '../store/useAppStore';
import { colors, space, typography } from '../theme/tokens';

export interface TabScaffoldProps {
  title: string;
  subtitle?: string;
  /** 标题右侧的小工具（搜索、筛选等） */
  headerRight?: ReactNode;
  children: ReactNode;
  /** 底部浮层（购物车条 / 主行动按钮） */
  footer?: ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
  scrollable?: boolean;
}

export function TabScaffold({
  title,
  subtitle,
  headerRight,
  children,
  footer,
  contentStyle,
  scrollable = true,
}: TabScaffoldProps) {
  const router = useRouter();
  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const families = useAppStore((state) => state.families);
  const members = useAppStore(selectActiveMembersStable);
  const userId = useAppStore((state) => state.user?.id ?? null);
  const activeViewMode = useAppStore((state) => state.activeViewMode);
  const switchFamily = useAppStore((state) => state.switchFamily);
  const toggleViewMode = useAppStore((state) => state.toggleViewMode);
  const showToast = useAppStore((state) => state.showToast);
  const pendingApprovals = useAppStore(selectPendingApprovalCount);

  const activeFamily = families.find((family) => family.id === activeFamilyId) ?? null;

  const myRole = useMemo(() => {
    const me = members.find((member) => member.userId === userId);
    return me?.role ?? null;
  }, [members, userId]);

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

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <FamilyHeaderCapsule
        familyName={activeFamily?.name ?? '这个家'}
        families={capsuleFamilies}
        activeFamilyId={activeFamilyId}
        members={members}
        currentUserId={userId ?? ''}
        role={activeViewMode}
        canSwitchRole={myRole === 'CHEF'}
        unreadCount={pendingApprovals}
        onSelectFamily={switchFamily}
        onToggleRole={toggleViewMode}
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

      {scrollable ? (
        <ScrollView
          contentContainerStyle={[styles.content, contentStyle]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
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