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

import { Button, Card, TabScaffold, TagBadge } from '../../src/components';
import { BRAND } from '../../src/content/onboarding';
import { isMockMode } from '../../src/services/api-client';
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

  const myRole = me?.role === 'CHEF' ? 'CHEF' : 'DINER';
  const isChef = myRole === 'CHEF';
  const isMock = isMockMode();

  const version = Constants.expoConfig?.version ?? '0.1.0';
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
          <Pressable onPress={() => router.push('/settings/account')}>
            <Text style={[typography.caption, styles.cooldownText]}>
              你的账号正在 {ACCOUNT_DELETION_COOLDOWN_DAYS} 天注销冷静期里。点这里可以撤回申请 →
            </Text>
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
            <Text style={[typography.caption, styles.editHint]}>点这里改昵称和头像 ›</Text>
          </View>
        </View>

        {/* 只读身份卡：不再有视角开关，说清「为什么不能自己改」并给出入口 */}
        <View style={styles.identityRow}>
          <View style={styles.identityText}>
            <Text style={[typography.caption, styles.identityTitle]}>
              {isChef ? '你现在是家里唯一的大厨' : `现在是食客，由 ${currentChef?.nickname ?? '家人'} 掌勺`}
            </Text>
            <Text style={[typography.caption, styles.identityHint]}>
              更换厨师需双方同意
            </Text>
          </View>
          <Button
            label="厨师交接 →"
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
                ? `你已发起「${HANDOVER_DIRECTION_LABELS[pending.direction]}」，等 ${pending.targetNickname} 确认 ›`
                : pending.targetId === user?.id
                  ? `${pending.initiatorNickname} 发起了交接，等你确认 ›`
                  : `${pending.initiatorNickname} 与 ${pending.targetNickname} 正在交接大厨 ›`}
            </Text>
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
        <Row label="邀请家人" hint="8 位邀请码" onPress={() => router.push('/family/invite')} />
        <Divider />
        <Row
          label="家庭做菜记录"
          hint="按日期回看餐次"
          onPress={() => router.navigate('/(tabs)/history')}
        />
        <Divider />
        <Row label="再建一个家庭" hint="当大厨" onPress={() => router.push('/family/setup')} />
      </Card>

      <Card padding={0} style={styles.listCard}>
        <Row label="个人资料" hint="昵称 / 头像" onPress={() => router.push('/settings/profile')} />
        <Divider />
        <Row
          label="推送与保活"
          hint="安卓自启动指引"
          onPress={() => router.push('/settings/notifications')}
        />
        <Divider />
        <Row
          label="关于易吃"
          hint={`v${version}`}
          onPress={() => router.push('/settings/about')}
        />
        <Divider />
        <Row
          label="隐私政策与用户协议"
          hint="上架合规"
          onPress={() => router.push('/settings/about')}
        />
        <Divider />
        <Row
          label="账号管理"
          hint={inCooldown ? '冷静期中' : '退出家庭 / 注销账号'}
          onPress={() => router.push('/settings/account')}
          tone={inCooldown ? 'warn' : 'plain'}
        />
      </Card>

      {/* 仅 Mock：单机切换三人身份，把私房菜库 / 点餐 / 双向交接完整走一遍 */}
      {isMock ? (
        <Card padding={space.md} style={styles.demoCard}>
          <Text style={styles.demoTitle}>演示模式 · 切换家庭成员身份</Text>
          <Text style={[typography.caption, styles.demoHint]}>
            单机体验三人各自的私房菜库与双向交接；真实模式不会出现这一块。
          </Text>
          <View style={styles.demoMembers}>
            {members.map((member) => {
              const active = member.userId === user?.id;
              return (
                <Pressable
                  key={member.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={`切换到 ${member.nickname}`}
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
                    {member.role === 'CHEF' ? '大厨' : '食客'}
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

      <Text style={[typography.caption, styles.footerNote]}>
        {BRAND.nameZh}（{BRAND.nameEn}）· 家庭私有外卖点单，不做配送与支付
      </Text>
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
        <Text style={styles.rowChevron}>›</Text>
      </View>
    </Pressable>
  );
}

function Divider() {
  return <View style={styles.divider} />;
}

const styles = StyleSheet.create({
  cooldownText: {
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
    borderRadius: radius.pill,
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
  editHint: {
    color: colors.cinnabar,
  },
  viewModeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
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
  identityText: {
    flex: 1,
    gap: 1,
  },
  identityTitle: {
    color: colors.inkSoft,
    fontWeight: '600',
  },
  identityHint: {
    color: colors.inkMuted,
  },
  pendingRow: {
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.xs,
  },
  pendingText: {
    color: colors.cinnabar,
  },
  demoCard: {
    gap: space.xs,
    borderColor: colors.cinnabar,
    borderStyle: 'dashed',
  },
  demoTitle: {
    fontFamily: fonts.brand,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    color: colors.cinnabar,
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
    paddingVertical: space.xs,
    paddingHorizontal: space.sm,
    borderRadius: radius.md,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
    gap: 1,
    alignItems: 'center',
  },
  demoChipActive: {
    borderColor: colors.cinnabar,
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
  footerNote: {
    textAlign: 'center',
    color: colors.inkMuted,
    marginTop: space.xs,
  },
});
