/**
 * P02-4 成员与厨师交接（v1.1 单厨师制唯一换角色入口）。
 *
 * 旧的「升级为大厨 / 改成食客」直接改角色按钮已彻底删除：角色只能经交接互换。
 * 双向交接的两种方向：
 *   CHEF_INVITE  我是大厨 → 对每位活跃食客显示「请 TA 接班」
 *   DINER_APPLY  我是食客 → 对当前大厨显示「申请当大厨」
 * 已有 PENDING 时顶部卡片展示双方、方向与「24 小时内有效」，
 * 发起人可撤回、接收人可同意/暂不更换；存在未完结订单时给出可执行出路。
 */
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { HANDOVER_DIRECTION_LABELS } from '@eatzy/shared';

import { Button, Card, TagBadge } from '../../src/components';
import { isMockMode } from '../../src/services/api-client';
import { householdDishCap, memberRegionFields } from '../../src/services/meal-plan';
import {
  selectActiveFamily,
  selectActiveMembersStable,
  selectCurrentChef,
  selectFamilyPendingHandover,
  selectMyMember,
  selectMyRole,
  selectUnfinishedOrderCount,
  useAppStore,
} from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../../src/theme/tokens';

export default function FamilyMembersScreen() {
  const router = useRouter();
  const family = useAppStore(selectActiveFamily);
  const user = useAppStore((state) => state.user);
  // 用 Stable 版本：selectActiveMembers 每次 filter 都会返回新数组，当 hook selector 会无限重渲染
  const members = useAppStore(selectActiveMembersStable);
  const me = useAppStore(selectMyMember);
  const currentChef = useAppStore(selectCurrentChef);
  const pending = useAppStore(selectFamilyPendingHandover);
  const blockingCount = useAppStore(selectUnfinishedOrderCount);
  const createHandover = useAppStore((state) => state.createHandover);
  const acceptHandover = useAppStore((state) => state.acceptHandover);
  const rejectHandover = useAppStore((state) => state.rejectHandover);
  const cancelHandover = useAppStore((state) => state.cancelHandover);
  const switchDemoMember = useAppStore((state) => state.switchDemoMember);
  const removeMember = useAppStore((state) => state.removeMember);
  const showToast = useAppStore((state) => state.showToast);

  const [busyId, setBusyId] = useState<string | null>(null);

  const isChef = me?.role === 'CHEF';
  const isMock = isMockMode();
  const others = useMemo(
    () => members.filter((member) => member.userId !== user?.id),
    [members, user?.id],
  );

  /**
   * v2.3：家庭常住人数 / 默认点菜上限。
   * 用 shared 的 `computeHouseholdDishCap` 算，而不是自己 filter——
   * 否则这里写「常住 3 人」、三餐页写「最多 4 道」，用户就会怀疑到底哪个算数。
   */
  const household = useMemo(
    () =>
      householdDishCap(members, () => 'UNCONFIRMED' as const, currentChef?.lastRegion ?? null),
    [members, currentChef],
  );

  const myPending = pending && pending.initiatorId === user?.id ? pending : null;
  const incomingPending = pending && pending.targetId === user?.id ? pending : null;
  const hasBlockingOrders = blockingCount > 0;

  /** 发起交接：统一在这里把「为什么不能发」说清楚，而不是让用户点了才看到错误码 */
  async function startHandover(targetUserId: string, direction: 'CHEF_INVITE' | 'DINER_APPLY') {
    if (hasBlockingOrders) {
      Alert.alert(
        '先把订单处理完',
        `家里还有 ${blockingCount} 单没做完。交接会让审批人换人，所以要先完成或取消这些订单。`,
        isChef
          ? [
              { text: '知道了', style: 'cancel' },
              { text: '去厨房处理', onPress: () => router.push('/(tabs)/kitchen') },
            ]
          : [
              { text: '知道了', style: 'cancel' },
              { text: '查看订单', onPress: () => router.push('/(tabs)/orders') },
            ],
      );
      return;
    }
    setBusyId(targetUserId);
    const result = await createHandover(targetUserId, direction);
    setBusyId(null);
    if (!result.ok) {
      showToast(result.message, 'warn');
    }
  }

  function confirmInvite(targetUserId: string, nickname: string) {
    Alert.alert(
      `请 ${nickname} 接班当大厨？`,
      'TA 同意后，你会变成食客，TA 的私房菜库会成为全家点餐的菜单。需要双方同意才能生效。',
      [
        { text: '再想想', style: 'cancel' },
        {
          text: '发起交接',
          onPress: () => {
            void startHandover(targetUserId, 'CHEF_INVITE');
          },
        },
      ],
    );
  }

  function confirmApply(chefUserId: string, nickname: string) {
    Alert.alert(
      `申请接替 ${nickname} 当大厨？`,
      '发出申请后要等 TA 同意。你名下的菜会成为全家点餐的菜单，所以先确认菜库里已经有菜。',
      [
        { text: '再想想', style: 'cancel' },
        {
          text: '发出申请',
          onPress: () => {
            void startHandover(chefUserId, 'DINER_APPLY');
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
                showToast(result.message, 'warn');
              }
            })();
          },
        },
      ],
    );
  }

  async function handleAccept() {
    if (!incomingPending) {
      return;
    }
    if (hasBlockingOrders) {
      showToast('先把未完结的订单处理掉，才能接手大厨', 'warn');
      return;
    }
    setBusyId(incomingPending.id);
    const result = await acceptHandover(incomingPending.id);
    setBusyId(null);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    const nextRole = selectMyRole(useAppStore.getState());
    router.replace(nextRole === 'CHEF' ? '/(tabs)/kitchen' : '/(tabs)/orders');
  }

  async function handleReject() {
    if (!incomingPending) {
      return;
    }
    setBusyId(incomingPending.id);
    const result = await rejectHandover(incomingPending.id);
    setBusyId(null);
    if (!result.ok) {
      showToast(result.message, 'warn');
    }
  }

  async function handleCancel() {
    if (!myPending) {
      return;
    }
    setBusyId(myPending.id);
    const result = await cancelHandover(myPending.id);
    setBusyId(null);
    if (!result.ok) {
      showToast(result.message, 'warn');
    }
  }

  /** Mock 单机演示：以对方身份点同意 / 拒绝，把「双向交接」在单机上走完 */
  async function simulateAs(partnerUserId: string, action: 'ACCEPT' | 'REJECT') {
    if (!pending) {
      return;
    }
    const switched = await switchDemoMember(partnerUserId);
    if (!switched.ok) {
      showToast(switched.message, 'warn');
      return;
    }
    const result =
      action === 'ACCEPT' ? await acceptHandover(pending.id) : await rejectHandover(pending.id);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    if (action === 'ACCEPT') {
      const nextRole = selectMyRole(useAppStore.getState());
      router.replace(nextRole === 'CHEF' ? '/(tabs)/kitchen' : '/(tabs)/orders');
    }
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
          <Text style={[typography.h1, styles.title]}>成员与厨师交接</Text>
          <Text style={[typography.caption, styles.subtitle]}>
            {family?.name ?? '这个家'} · {members.length} 口人
          </Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {/* 家庭只有一个人：交接无从谈起，给邀请出路而不是无效按钮 */}
        {members.length < 2 ? (
          <Card tone="wash" padding={space.md} style={styles.pendingCard}>
            <Text style={styles.pendingTitle}>家里只有你一个人</Text>
            <Text style={[typography.caption, styles.pendingBody]}>
              邀请家人进来后才能交接大厨。现在你是唯一大厨，也是唯一食客。
            </Text>
            <Button
              label="邀请家人"
              size="sm"
              onPress={() => router.push('/family/invite')}
            />
          </Card>
        ) : null}

        {/* PENDING 卡片：整个家庭至多一条，双方看到的内容不同 */}
        {pending ? (
          <Card tone="wash" padding={space.md} style={styles.pendingCard}>
            <View style={styles.pendingHead}>
              <TagBadge
                label={HANDOVER_DIRECTION_LABELS[pending.direction]}
                tone="cinnabar"
                solid
              />
              <Text style={[typography.caption, styles.pendingExpiry]}>24 小时内有效</Text>
            </View>
            <Text style={styles.pendingTitle}>
              {pending.direction === 'CHEF_INVITE'
                ? `${pending.initiatorNickname} 请 ${pending.targetNickname} 接班`
                : `${pending.initiatorNickname} 申请接替 ${pending.targetNickname} 当大厨`}
            </Text>
            {pending.message ? (
              <Text style={[typography.caption, styles.pendingBody]}>附言：{pending.message}</Text>
            ) : null}

            {hasBlockingOrders ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push(isChef ? '/(tabs)/kitchen' : '/(tabs)/orders')}
                hitSlop={6}
              >
                <Text style={[typography.caption, styles.blockingHint]}>
                  {isChef
                    ? `家里还有 ${blockingCount} 单没做完，处理完才能交接 · 去厨房处理 →`
                    : `家里还有 ${blockingCount} 单没做完，需等大厨完成或取消 · 查看订单 →`}
                </Text>
              </Pressable>
            ) : null}

            {/* 接收人视角：同意 / 暂不更换 */}
            {incomingPending ? (
              <View style={styles.pendingActions}>
                <Button
                  label="同意交接"
                  size="md"
                  loading={busyId === pending.id}
                  disabled={hasBlockingOrders}
                  onPress={() => {
                    void handleAccept();
                  }}
                  style={styles.pendingAction}
                />
                <Button
                  label="暂不更换"
                  variant="secondary"
                  size="md"
                  disabled={busyId === pending.id}
                  onPress={() => {
                    void handleReject();
                  }}
                  style={styles.pendingAction}
                />
              </View>
            ) : null}

            {/* 发起人视角：撤回 */}
            {myPending ? (
              <Button
                label="撤回申请"
                variant="secondary"
                size="md"
                fullWidth
                loading={busyId === pending.id}
                onPress={() => {
                  void handleCancel();
                }}
              />
            ) : null}

            {/* 仅 Mock：以对方身份同意 / 拒绝，单机走完双向闭环。
                只对发起人展示：接收人本身就有真实的「同意/暂不更换」按钮。 */}
            {isMock && myPending ? (
              <View style={styles.mockActions}>
                <Text style={[typography.caption, styles.mockLabel]}>演示快捷操作（仅 Mock）</Text>
                <View style={styles.pendingActions}>
                  <Button
                    label={`模拟 ${pending.targetNickname} 同意`}
                    variant="ghost"
                    size="sm"
                    disabled={hasBlockingOrders || busyId !== null}
                    onPress={() => {
                      void simulateAs(pending.targetId, 'ACCEPT');
                    }}
                    style={styles.pendingAction}
                  />
                  <Button
                    label={`模拟 ${pending.targetNickname} 拒绝`}
                    variant="ghost"
                    size="sm"
                    disabled={busyId !== null}
                    onPress={() => {
                      void simulateAs(pending.targetId, 'REJECT');
                    }}
                    style={styles.pendingAction}
                  />
                </View>
              </View>
            ) : null}
          </Card>
        ) : null}

        {/*
          v2.3：只有存在长期异地成员时才提示常住人数。
          全员同城时这句话毫无信息量，只会变成又一行噪音。
        */}
        {household.residentCount < members.length ? (
          <Text style={[typography.caption, styles.householdNote]}>
            常住 {household.residentCount} 人 · 默认每餐最多 {household.dishLimit} 道菜
          </Text>
        ) : null}

        {members.map((member) => {
          const isMe = member.userId === user?.id;
          const isChefMember = member.role === 'CHEF';
          const canInvite = isChef && !isChefMember && !pending;
          const canApply = !isChef && isChefMember && !pending;
          // v2.3：异地标签只展示脱敏后的城市名，绝不出现 IP
          const region = memberRegionFields(member, currentChef?.lastRegion ?? null);
          const awayLabel = region.isAwayFromChef
            ? region.lastRegion
              ? `${region.isLongTermAway ? '长期异地' : '异地'} · ${region.lastRegion}`
              : '异地'
            : null;
          return (
            <Card key={member.id} padding={space.md} style={styles.memberCard}>
              <View style={styles.memberRow}>
                <View
                  style={[
                    styles.avatar,
                    { backgroundColor: isChefMember ? colors.cinnabar : colors.bgSunken },
                  ]}
                >
                  <Text
                    style={[
                      styles.avatarText,
                      { color: isChefMember ? colors.onCinnabar : colors.inkSoft },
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
                    {isChefMember ? '今日唯一大厨 · 审批点单、进厨房' : '食客 · 点菜、维护自己的私房菜'}
                  </Text>
                  {awayLabel ? (
                    <TagBadge label={awayLabel} tone="muted" style={styles.awayBadge} />
                  ) : null}
                </View>
                {isChefMember ? (
                  <TagBadge label="今日唯一大厨" tone="cinnabar" solid />
                ) : (
                  <TagBadge label="食客" tone="ink" />
                )}
              </View>

              {/* 双向交接按钮：大厨看食客 → 请 TA 接班；食客看大厨 → 申请当大厨 */}
              {canInvite ? (
                <View style={styles.actions}>
                  <Button
                    label="请 TA 接班"
                    size="sm"
                    loading={busyId === member.userId}
                    onPress={() => confirmInvite(member.userId, member.nickname)}
                  />
                  <Button
                    label="移出家庭"
                    variant="ghost"
                    size="sm"
                    onPress={() => confirmRemove(member.userId, member.nickname)}
                  />
                </View>
              ) : null}
              {canApply ? (
                <View style={styles.actions}>
                  <Button
                    label="申请当大厨"
                    size="sm"
                    loading={busyId === member.userId}
                    onPress={() => confirmApply(member.userId, member.nickname)}
                  />
                </View>
              ) : null}

              {/* 自己的卡片：说清「不能单方面卸任」这条硬规则 */}
              {isMe && isChefMember ? (
                <Text style={[typography.caption, styles.selfNote]}>
                  需有家人同意接班后才能卸任，不能单方面切为食客。
                </Text>
              ) : null}
              {isMe && !isChefMember ? (
                <Text style={[typography.caption, styles.selfNote]}>
                  想掌勺就向当前大厨发起申请，等 TA 同意后你才成为大厨。
                </Text>
              ) : null}
            </Card>
          );
        })}

        <Card tone="wash" padding={space.md} style={styles.tipCard}>
          <Text style={[typography.caption, styles.tipTitle]}>一个家只有一位大厨</Text>
          <Text style={[typography.caption, styles.tipBody]}>
            大厨负责审批点单、锁单开火和买菜清单。想换人掌勺只能走「厨师交接」：发起 → 对方同意 →
            双方角色原子互换。家里还有没做完的订单时，交接会被拦住，先把单做完或取消。
          </Text>
        </Card>

        {others.length === 0 ? null : (
          <Button
            label="邀请家人进来"
            variant="secondary"
            size="lg"
            fullWidth
            onPress={() => router.push('/family/invite')}
            style={styles.inviteButton}
          />
        )}

        {currentChef && currentChef.userId !== user?.id ? (
          <Text style={[typography.caption, styles.note]}>
            当前由 {currentChef.nickname} 掌勺。想换人，双方都得点头。
          </Text>
        ) : null}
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
  pendingCard: {
    gap: space.xs,
  },
  pendingHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  pendingExpiry: {
    color: colors.inkMuted,
  },
  pendingTitle: {
    fontFamily: fonts.brand,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.ink,
  },
  pendingBody: {
    color: colors.inkSoft,
  },
  blockingHint: {
    color: colors.amber,
  },
  pendingActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  pendingAction: {
    flex: 1,
  },
  mockActions: {
    gap: 4,
    borderTopWidth: hairline,
    borderTopColor: colors.cinnabar,
    paddingTop: space.xs,
  },
  mockLabel: {
    color: colors.cinnabar,
    letterSpacing: 0.5,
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
  /** v2.3 异地标签：淡雅到只是“说明”，不抢角色角标的注意力 */
  awayBadge: {
    alignSelf: 'flex-start',
    marginTop: 2,
  },
  householdNote: {
    color: colors.inkMuted,
    paddingHorizontal: 2,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.xs,
  },
  selfNote: {
    color: colors.inkMuted,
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
