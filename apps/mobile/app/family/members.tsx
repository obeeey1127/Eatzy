/**
 * P02-4 成员管理（仅大厨可见管理项）。
 * 关键兜底：最后一位大厨不可降级 / 不可移出——用中文弹窗说清「为什么」并给出可行路径，
 * 而不是把按钮置灰了让人猜（对齐 shared 的 E2004）。
 */
import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MEMBER_ROLES_LABEL } from '../../src/content/labels';

import { Button, Card, TagBadge } from '../../src/components';
import { selectActiveFamily, useAppStore } from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../../src/theme/tokens';

export default function FamilyMembersScreen() {
  const router = useRouter();
  const family = useAppStore(selectActiveFamily);
  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const membersByFamily = useAppStore((state) => state.membersByFamily);
  const user = useAppStore((state) => state.user);
  const updateMemberRole = useAppStore((state) => state.updateMemberRole);
  const removeMember = useAppStore((state) => state.removeMember);

  const members = useMemo(
    () =>
      activeFamilyId
        ? (membersByFamily[activeFamilyId] ?? []).filter((member) => member.status === 'active')
        : [],
    [activeFamilyId, membersByFamily],
  );

  const me = useMemo(
    () => members.find((member) => member.userId === user?.id) ?? null,
    [members, user?.id],
  );

  const isChef = me?.role === 'CHEF';

  function confirmRoleChange(userId: string, nickname: string, nextRole: 'CHEF' | 'DINER') {
    const promoting = nextRole === 'CHEF';
    Alert.alert(
      promoting ? `把 ${nickname} 升级为大厨？` : `把 ${nickname} 改成食客？`,
      promoting
        ? '大厨能看到全部点单、审批菜品、进厨房模式和买菜清单。'
        : '改成食客后，TA 只能点菜和看自己的订单，不能再审批。',
      [
        { text: '再想想', style: 'cancel' },
        {
          text: promoting ? '升级' : '降级',
          style: promoting ? 'default' : 'destructive',
          onPress: () => {
            void (async () => {
              const result = await updateMemberRole(userId, nextRole);
              if (!result.ok) {
                Alert.alert('这一步做不了', result.message, [{ text: '知道了' }]);
              }
            })();
          },
        },
      ],
    );
  }

  function confirmRemove(userId: string, nickname: string) {
    Alert.alert(
      `把 ${nickname} 移出「${family?.name ?? '这个家'}」？`,
      '移出后 TA 看不到家里的菜单和点单了，邀请码还能让 TA 回来。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '移出',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              const result = await removeMember(userId);
              if (!result.ok) {
                Alert.alert('这一步做不了', result.message, [{ text: '知道了' }]);
              }
            })();
          },
        },
      ],
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="返回"
          onPress={() => router.back()}
          hitSlop={8}
          style={styles.back}
        >
          <Text style={styles.backText}>←</Text>
        </Pressable>
        <View style={styles.headerText}>
          <Text style={[typography.h1, styles.title]}>家庭成员</Text>
          <Text style={[typography.caption, styles.subtitle]}>
            {family?.name ?? '这个家'} · {members.length} 口人
          </Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {members.map((member) => {
          const isMe = member.userId === user?.id;
          const role = MEMBER_ROLES_LABEL[member.role];
          return (
            <Card key={member.id} padding={space.md} style={styles.memberCard}>
              <View style={styles.memberRow}>
                <View
                  style={[
                    styles.avatar,
                    { backgroundColor: member.role === 'CHEF' ? colors.cinnabar : colors.bgSunken },
                  ]}
                >
                  <Text
                    style={[
                      styles.avatarText,
                      { color: member.role === 'CHEF' ? colors.onCinnabar : colors.inkSoft },
                    ]}
                  >
                    {member.nickname.slice(0, 1)}
                  </Text>
                </View>
                <View style={styles.memberText}>
                  <View style={styles.nameRow}>
                    <Text style={styles.name}>{member.nickname}</Text>
                    {isMe ? <TagBadge label="我" tone="muted" /> : null}
                    {member.isOwner ? <TagBadge label="户主" tone="amber" /> : null}
                  </View>
                  <Text style={[typography.caption, styles.meta]}>
                    {role}
                    {member.role === 'CHEF' ? ' · 能审批点单、进厨房' : ' · 能点菜、摇盲盒'}
                  </Text>
                </View>
                <TagBadge
                  label={member.role === 'CHEF' ? '大厨' : '食客'}
                  tone={member.role === 'CHEF' ? 'cinnabar' : 'ink'}
                  size="md"
                />
              </View>

              {isChef ? (
                <View style={styles.actions}>
                  {member.role === 'CHEF' ? (
                    <Button
                      label="改成食客"
                      variant="secondary"
                      size="sm"
                      onPress={() => confirmRoleChange(member.userId, member.nickname, 'DINER')}
                    />
                  ) : (
                    <Button
                      label="升级为大厨"
                      size="sm"
                      onPress={() => confirmRoleChange(member.userId, member.nickname, 'CHEF')}
                    />
                  )}
                  <Button
                    label="移出家庭"
                    variant="ghost"
                    size="sm"
                    onPress={() => confirmRemove(member.userId, member.nickname)}
                  />
                </View>
              ) : null}
            </Card>
          );
        })}

        <Card tone="wash" padding={space.md} style={styles.tipCard}>
          <Text style={[typography.caption, styles.tipTitle]}>家里至少留一位大厨</Text>
          <Text style={[typography.caption, styles.tipBody]}>
            如果只剩一位大厨，TA 不能被降级或移出——否则没人能审批点单。先把另一位家人升级成大厨，再改这一位。
          </Text>
        </Card>

        {isChef ? (
          <Button
            label="邀请家人进来"
            variant="secondary"
            size="lg"
            fullWidth
            onPress={() => router.push('/family/invite')}
            style={styles.inviteButton}
          />
        ) : (
          <Text style={[typography.caption, styles.note]}>
            只有大厨能改角色。想升级的话，让大厨在「家庭成员」里点一下你的名字。
          </Text>
        )}
      </ScrollView>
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
    paddingVertical: space.sm,
  },
  back: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backText: {
    fontFamily: fonts.body,
    fontSize: 20,
    color: colors.inkSoft,
  },
  headerText: {
    flex: 1,
    gap: 1,
  },
  title: {
    fontFamily: fonts.brand,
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
  memberCard: {
    gap: space.sm,
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontFamily: fonts.brand,
    fontSize: 17,
    fontWeight: '700',
  },
  memberText: {
    flex: 1,
    gap: 2,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  name: {
    fontFamily: fonts.body,
    fontSize: 16,
    fontWeight: '600',
    color: colors.ink,
  },
  meta: {
    color: colors.inkMuted,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.xs,
  },
  tipCard: {
    marginTop: space.xs,
    gap: 4,
  },
  tipTitle: {
    color: colors.cinnabar,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  tipBody: {
    color: colors.inkSoft,
  },
  inviteButton: {
    marginTop: space.sm,
  },
  note: {
    textAlign: 'center',
    color: colors.inkMuted,
    marginTop: space.sm,
  },
});