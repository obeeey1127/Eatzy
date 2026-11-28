/**
 * P40 我的：账号、家庭入口、只读身份卡、设置入口。
 *
 * v1.1 不再有「切到食客 / 切到大厨」按钮：身份是真实角色，只能经交接改变。
 * 仅 Mock 模式下底部多一块「切换家庭成员身份」，方便单机把三人的私房菜库、
 * 点餐和双向交接完整走一遍；`EXPO_PUBLIC_USE_MOCK=false` 时完全不渲染。
 */
import { useRouter } from 'expo-router';
import Constants from 'expo-constants';
import { useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { HANDOVER_DIRECTION_LABELS } from '@eatzy/shared';
import { ChevronRight } from 'lucide-react-native';

import {
  Button,
  Card,
  DietaryProfileSheet,
  TabScaffold,
  TagBadge,
} from '../../src/components';
import { isMockMode } from '../../src/services/api-client';
import { memberRegionFields } from '../../src/services/meal-plan';
import { resolveImageUrl } from '../../src/services/remote';
import {
  ACCOUNT_DELETION_COOLDOWN_DAYS,
  selectActiveFamily,
  selectActiveMembersStable,
  selectCurrentChef,
  selectFamilyPendingHandover,
  selectMyMember,
  useAppStore,
} from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../../src/theme/tokens';

export default function ProfileScreen() {
  const router = useRouter();
  const user = useAppStore((state) => state.user);
  const family = useAppStore(selectActiveFamily);
  const me = useAppStore(selectMyMember);
  const members = useAppStore(selectActiveMembersStable);
  const currentChef = useAppStore(selectCurrentChef);
  const pending = useAppStore(selectFamilyPendingHandover);
  const switchDemoMember = useAppStore((state) => state.switchDemoMember);
  const showToast = useAppStore((state) => state.showToast);
  const logout = useAppStore((state) => state.logout);

  const [switching, setSwitching] = useState<string | null>(null);
  /** v2.4 常驻忌口浮层（A11） */
  const [dietaryOpen, setDietaryOpen] = useState(false);

  const myRole = me?.role === 'CHEF' ? 'CHEF' : 'DINER';
  const isChef = myRole === 'CHEF';
  const isMock = isMockMode();

  const version = Constants.expoConfig?.version ?? '0.1.0';

  /**
   * v2.4 忌口摘要：一排小字说清「设了什么」。
   * 没设就写「未设置」而不是留空——留空会让人以为这一行是个标题。
   */
  const dietaryTags = user?.dietaryAvoidTags ?? [];
  const dietarySummary =
    dietaryTags.length > 0
      ? `${dietaryTags.slice(0, 2).join('、')}${
          dietaryTags.length > 2 ? ` 等 ${dietaryTags.length} 项` : ''
        }`
      : user?.dietaryNote
        ? '已写备注'
        : '未设置';
  const inCooldown = Boolean(user?.deleteRequestedAt);

  async function handleSwitchDemo(userId: string, nickname: string) {
    if (switching) {
      return;
    }
    setSwitching(userId);
    const result = await switchDemoMember(userId);
    setSwitching(null);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    // 身份变了，Tab 与落点由 myRole 自动跟着走；这里把用户送到对应首页，避免停在无权页
    const role = members.find((member) => member.userId === userId)?.role ?? 'DINER';
    router.replace(role === 'CHEF' ? '/(tabs)/kitchen' : '/(tabs)/orders');
    showToast(`已切换到 ${nickname}`, 'info');
  }

  return (
    <TabScaffold title="我的" subtitle={family?.name ?? '还没进家庭'}>
      {inCooldown ? (
        <Card tone="wash" padding={space.sm}>
          <Pressable onPress={() => router.push('/settings/account')} style={styles.cooldownRow}>
            <Text style={[typography.caption, styles.cooldownText]}>
              你的账号正在 {ACCOUNT_DELETION_COOLDOWN_DAYS} 天注销冷静期里，点击可撤回申请
            </Text>
            <ChevronRight size={15} strokeWidth={1.9} color={colors.cinnabar} />
          </Pressable>
        </Card>
      ) : null}

      <Card
        padding={space.md}
        style={styles.profileCard}
        onPress={() => router.push('/settings/profile')}
        accessibilityLabel="打开个人资料"
      >
        <View style={styles.profileRow}>
          <View style={styles.avatar}>
            {resolveImageUrl(user?.avatarUrl) ? (
              <Image
                source={{ uri: resolveImageUrl(user?.avatarUrl) ?? '' }}
                style={styles.avatarImage}
                resizeMode="cover"
              />
            ) : (
              <Text style={styles.avatarText}>{(user?.nickname ?? '家').slice(0, 1)}</Text>
            )}
          </View>
          <View style={styles.profileText}>
            <View style={styles.nameRow}>
              <Text style={styles.name}>{user?.nickname ?? '还没登录'}</Text>
              <TagBadge
                label={isChef ? '今日唯一大厨' : '食客'}
                tone={isChef ? 'cinnabar' : 'ink'}
              />
            </View>
            <Text style={[typography.caption, styles.email]}>{user?.email ?? '—'}</Text>
          </View>
        </View>

        {/* 只读身份卡：不再有视角开关，说清「为什么不能自己改」并给出入口 */}
        <View
          style={styles.identityRow}
          accessibilityHint="更换厨师需双方同意"
        >
          <Text style={[typography.caption, styles.identityTitle]}>
            {isChef ? '你现在是家里唯一的大厨' : `现在是食客，由 ${currentChef?.nickname ?? '家人'} 掌勺`}
          </Text>
          <Button
            label="厨师交接"
            variant="secondary"
            size="sm"
            onPress={() => router.push('/family/members')}
          />
        </View>

        {pending ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/family/members')}
            style={styles.pendingRow}
          >
            <Text style={[typography.caption, styles.pendingText]}>
              {pending.initiatorId === user?.id
                ? `你已发起「${HANDOVER_DIRECTION_LABELS[pending.direction]}」，等 ${pending.targetNickname} 确认`
                : pending.targetId === user?.id
                  ? `${pending.initiatorNickname} 发起了交接，等你确认`
                  : `${pending.initiatorNickname} 与 ${pending.targetNickname} 正在交接大厨`}
            </Text>
            <ChevronRight size={15} strokeWidth={1.9} color={colors.cinnabar} />
          </Pressable>
        ) : null}
      </Card>

      <Card padding={0} style={styles.listCard}>
        <Row
          label="家庭成员"
          hint={`${members.length} 口人`}
          onPress={() => router.push('/family/members')}
        />
        <Divider />
        <Row label="邀请家人" onPress={() => router.push('/family/invite')} />
        <Divider />
        <Row label="再建一个家庭" onPress={() => router.push('/family/setup')} />
      </Card>

      <Card padding={0} style={styles.listCard}>
        {/* v2.4：常驻忌口。大厨备菜前会看到这些，改一次长期有效 */}
        <Row
          label="我的常驻忌口"
          hint={dietarySummary}
          onPress={() => setDietaryOpen(true)}
        />
        <Divider />
        <Row label="个人资料" onPress={() => router.push('/settings/profile')} />
        <Divider />
        <Row label="推送与保活" onPress={() => router.push('/settings/notifications')} />
        <Divider />
        <Row
          label="关于易吃"
          hint={`v${version}`}
          onPress={() => router.push('/settings/about')}
        />
        <Divider />
        <Row label="隐私政策与用户协议" onPress={() => router.push('/settings/about')} />
        <Divider />
        <Row
          label="账号管理"
          hint={inCooldown ? '冷静期中' : undefined}
          onPress={() => router.push('/settings/account')}
          tone={inCooldown ? 'warn' : 'plain'}
        />
      </Card>

      {/* 仅 Mock：单机切换家庭成员身份（含一位长期异地成员），把私房菜库 / 点餐 / 双向交接完整走一遍 */}
      {isMock ? (
        <Card tone="sunken" padding={space.md} style={styles.demoCard}>
          <Text style={styles.demoTitle}>演示模式：切换家庭成员</Text>
          <Text style={[typography.caption, styles.demoHint]}>
            单机体验各位家人各自的私房菜库与双向交接；真实模式不会出现这一块。
          </Text>
          <View style={styles.demoMembers}>
            {members.map((member) => {
              const active = member.userId === user?.id;
              /** v2.3：异地成员直接把城市写在小字里，切过去前就知道会看到异地视角 */
              const region = memberRegionFields(member, currentChef?.lastRegion ?? null);
              const roleLabel = member.role === 'CHEF' ? '大厨' : '食客';
              return (
                <Pressable
                  key={member.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={
                    region.isAwayFromChef
                      ? `切换到 ${member.nickname}（异地${region.lastRegion ? `·${region.lastRegion}` : ''}）`
                      : `切换到 ${member.nickname}`
                  }
                  disabled={active || switching !== null}
                  onPress={() => {
                    void handleSwitchDemo(member.userId, member.nickname);
                  }}
                  style={[styles.demoChip, active ? styles.demoChipActive : null]}
                >
                  <Text
                    style={[styles.demoChipName, active ? styles.demoChipNameActive : null]}
                    numberOfLines={1}
                  >
                    {member.nickname}
                  </Text>
                  <Text style={[typography.caption, styles.demoChipRole]}>
                    {region.isAwayFromChef
                      ? `异地${region.lastRegion ? `·${region.lastRegion}` : ''}`
                      : roleLabel}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Card>
      ) : null}

      <Button
        label="退出登录"
        variant="secondary"
        size="lg"
        fullWidth
        onPress={() => {
          void logout().then(() => router.replace('/auth/login'));
        }}
      />

      <DietaryProfileSheet visible={dietaryOpen} onClose={() => setDietaryOpen(false)} />
    </TabScaffold>
  );
}

function Row({
  label,
  hint,
  onPress,
  tone = 'plain',
}: {
  label: string;
  hint?: string;
  onPress: () => void;
  tone?: 'plain' | 'warn';
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
    >
      <Text style={[styles.rowLabel, tone === 'warn' ? styles.rowLabelWarn : null]}>{label}</Text>
      <View style={styles.rowRight}>
        {hint ? <Text style={[typography.caption, styles.rowHint]}>{hint}</Text> : null}
        <ChevronRight size={16} strokeWidth={1.75} color={colors.inkMuted} />
      </View>
    </Pressable>
  );
}

function Divider() {
  return <View style={styles.divider} />;
}

const styles = StyleSheet.create({
  cooldownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
    minHeight: 44,
  },
  cooldownText: {
    flex: 1,
    color: colors.cinnabar,
  },
  profileCard: {
    gap: space.sm,
  },
  profileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: radius.md,
    backgroundColor: colors.cinnabar,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImage: {
    width: '100%',
    height: '100%',
  },
  avatarText: {
    fontFamily: fonts.brand,
    fontSize: 22,
    color: colors.onCinnabar,
    fontWeight: '700',
  },
  profileText: {
    flex: 1,
    gap: 2,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  name: {
    fontFamily: fonts.brand,
    fontSize: 20,
    lineHeight: 27,
    fontWeight: '700',
    color: colors.ink,
  },
  email: {
    color: colors.inkMuted,
  },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  identityTitle: {
    flex: 1,
    color: colors.inkSoft,
    fontWeight: '600',
  },
  pendingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.xs,
    minHeight: 44,
  },
  pendingText: {
    flex: 1,
    color: colors.cinnabar,
  },
  demoCard: {
    gap: space.xs,
  },
  demoTitle: {
    fontFamily: fonts.brand,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    color: colors.ink,
  },
  demoHint: {
    color: colors.inkMuted,
  },
  demoMembers: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    flexWrap: 'wrap',
    marginTop: space.xxs,
  },
  demoChip: {
    flex: 1,
    minWidth: 88,
    minHeight: 48,
    paddingVertical: space.xs,
    paddingHorizontal: space.sm,
    borderRadius: radius.sm,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
    gap: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  demoChipActive: {
    borderColor: colors.cinnabarLine,
    backgroundColor: colors.cinnabarWash,
  },
  demoChipName: {
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '600',
    color: colors.ink,
  },
  demoChipNameActive: {
    color: colors.cinnabar,
  },
  demoChipRole: {
    color: colors.inkMuted,
  },
  listCard: {
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.md,
    minHeight: 52,
  },
  rowPressed: {
    backgroundColor: colors.bgSunken,
  },
  rowLabel: {
    fontFamily: fonts.body,
    fontSize: 15,
    color: colors.ink,
  },
  rowLabelWarn: {
    color: colors.cinnabar,
  },
  rowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rowHint: {
    color: colors.inkMuted,
  },
  rowChevron: {
    fontFamily: fonts.body,
    fontSize: 18,
    color: colors.inkMuted,
  },
  divider: {
    height: hairline,
    backgroundColor: colors.line,
    marginLeft: space.md,
  },
});
