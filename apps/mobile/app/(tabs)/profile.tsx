/**
 * P40 我的：账号、家庭入口、视角切换、设置入口。
 *
 * 这一页只做「导航 + 一眼看清身份」，具体设置都落到独立子页：
 *   个人资料 P40-1 · 推送与保活 P40-3 · 关于与合规 P40-4 · 账号与注销 P40-5。
 * 厂商保活指引不再是这里的弹层，而是 P40-3 的正文，避免同一套步骤在两处维护。
 */
import { useRouter } from 'expo-router';
import Constants from 'expo-constants';
import { useMemo } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import type { MemberRole } from '@eatzy/shared';

import { Button, Card, TabScaffold, TagBadge } from '../../src/components';
import { BRAND } from '../../src/content/onboarding';
import { VIEW_MODE_HINT, VIEW_MODE_LABEL } from '../../src/content/labels';
import { resolveImageUrl } from '../../src/services/remote';
import {
  ACCOUNT_DELETION_COOLDOWN_DAYS,
  selectActiveFamily,
  useAppStore,
} from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../../src/theme/tokens';

export default function ProfileScreen() {
  const router = useRouter();
  const user = useAppStore((state) => state.user);
  const family = useAppStore(selectActiveFamily);
  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const membersByFamily = useAppStore((state) => state.membersByFamily);
  const activeViewMode = useAppStore((state) => state.activeViewMode);
  const toggleViewMode = useAppStore((state) => state.toggleViewMode);
  const logout = useAppStore((state) => state.logout);

  const myMember = useMemo(() => {
    if (!activeFamilyId || !user) {
      return null;
    }
    return (
      (membersByFamily[activeFamilyId] ?? []).find((member) => member.userId === user.id) ?? null
    );
  }, [activeFamilyId, membersByFamily, user]);

  const myRole: MemberRole = myMember?.role === 'CHEF' ? 'CHEF' : 'DINER';
  const activeMembers = useMemo(
    () =>
      activeFamilyId
        ? (membersByFamily[activeFamilyId] ?? []).filter((member) => member.status === 'active')
        : [],
    [activeFamilyId, membersByFamily],
  );

  const version = Constants.expoConfig?.version ?? '0.1.0';
  const inCooldown = Boolean(user?.deleteRequestedAt);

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
                label={VIEW_MODE_LABEL[myRole]}
                tone={myRole === 'CHEF' ? 'cinnabar' : 'ink'}
              />
            </View>
            <Text style={[typography.caption, styles.email]}>{user?.email ?? '—'}</Text>
            <Text style={[typography.caption, styles.editHint]}>点这里改昵称和头像 ›</Text>
          </View>
        </View>
        <View style={styles.viewModeRow}>
          <View style={styles.viewModeText}>
            <Text style={[typography.caption, styles.viewModeTitle]}>
              当前是{VIEW_MODE_LABEL[activeViewMode]}
            </Text>
            <Text style={[typography.caption, styles.viewModeHint]}>
              {VIEW_MODE_HINT[activeViewMode]}
            </Text>
          </View>
          {myRole === 'CHEF' ? (
            <Button
              label={activeViewMode === 'CHEF' ? '切到食客' : '切到大厨'}
              variant="secondary"
              size="sm"
              onPress={toggleViewMode}
            />
          ) : (
            <TagBadge label="食客" tone="muted" />
          )}
        </View>
      </Card>

      <Card padding={0} style={styles.listCard}>
        <Row
          label="家庭成员"
          hint={`${activeMembers.length} 口人`}
          onPress={() => router.push('/family/members')}
        />
        <Divider />
        <Row label="邀请家人" hint="8 位邀请码" onPress={() => router.push('/family/invite')} />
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
  viewModeText: {
    flex: 1,
    gap: 1,
  },
  viewModeTitle: {
    color: colors.inkSoft,
    fontWeight: '600',
  },
  viewModeHint: {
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
