/**
 * P40-5 账号管理（含注销账号完整向导 —— Apple 5.1.1(v) 合规红线）。
 *
 * 注销不是「一个按钮弹个确认框」就完事，这里按 legal/privacy-policy.html 第九条的口径做全：
 *   ① 影响清单（30 天后匿名化 / 家庭历史订单不塌方 / 最后一位大厨规则）
 *   ② 二次确认（输入密码，Apple 登录用户提示用原账号密码）
 *   ③ 进入 30 天冷静期：展示倒计时，随时可撤回
 * 退出家庭也在这里，并且把「最后一位大厨」的拦阻变成一条可执行的出路（升级候选大厨）。
 */
import { useMemo, useState } from 'react';
import { useRouter } from 'expo-router';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { BottomSheet, Button, Card, StackScaffold, TagBadge } from '../../src/components';
import {
  ACCOUNT_DELETION_COOLDOWN_DAYS,
  selectActiveFamily,
  selectActiveMembersStable,
  useAppStore,
} from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../../src/theme/tokens';

type Step = 'overview' | 'confirm';

const DELETION_IMPACT = [
  '登录立刻失效：所有设备上的会话都会被吊销，冷静期内只能用原账号密码重新登录来撤回。',
  '30 天后个人信息匿名化：邮箱替换为 deleted+随机串@invalid，昵称改为「已注销用户」，头像、密码、第三方登录绑定全部清除。',
  '家庭历史订单不会塌方：你点过的菜、写过的复盘会保留，但创建者统一显示为「已注销用户」，不再能关联到你。',
  '推送 Token、登录令牌、第三方身份标识会物理删除，不做软删除保留。',
  '你会按规则退出所有已加入的家庭；如果某家庭只剩你一位大厨，系统会先把大厨移交给其他成员，无人可交时家庭转为休眠。',
];

export default function AccountSettingsScreen() {
  const router = useRouter();
  const user = useAppStore((state) => state.user);
  const family = useAppStore(selectActiveFamily);
  // 用 Stable 版本：selectActiveMembers 每次 filter 都会返回新数组，当 hook selector 会无限重渲染
  const members = useAppStore(selectActiveMembersStable);
  const logout = useAppStore((state) => state.logout);
  const leaveActiveFamily = useAppStore((state) => state.leaveActiveFamily);
  const updateMemberRole = useAppStore((state) => state.updateMemberRole);
  const requestAccountDeletion = useAppStore((state) => state.requestAccountDeletion);
  const cancelAccountDeletion = useAppStore((state) => state.cancelAccountDeletion);
  const showToast = useAppStore((state) => state.showToast);

  const [step, setStep] = useState<Step>('overview');
  const [password, setPassword] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [candidateSheet, setCandidateSheet] = useState(false);
  const [busyMemberId, setBusyMemberId] = useState<string | null>(null);

  const myMember = useMemo(
    () => members.find((member) => member.userId === user?.id) ?? null,
    [members, user?.id],
  );
  const candidates = useMemo(
    () => members.filter((member) => member.userId !== user?.id),
    [members, user?.id],
  );

  const deletionRequestedAt = user?.deleteRequestedAt ?? null;
  const cooldown = useMemo(() => {
    if (!deletionRequestedAt) {
      return null;
    }
    const start = new Date(deletionRequestedAt).getTime();
    const purgeAt = start + ACCOUNT_DELETION_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
    const daysLeft = Math.max(0, Math.ceil((purgeAt - Date.now()) / (24 * 60 * 60 * 1000)));
    return { purgeAt: new Date(purgeAt), daysLeft };
  }, [deletionRequestedAt]);

  const handleLogout = () => {
    Alert.alert('退出登录？', '退出后需要重新输入邮箱和密码。购物车草稿会保留在本机。', [
      { text: '先不退', style: 'cancel' },
      {
        text: '退出',
        style: 'destructive',
        onPress: () => {
          void logout().then(() => router.replace('/auth/login'));
        },
      },
    ]);
  };

  const doLeave = async () => {
    const result = await leaveActiveFamily();
    if (result.ok) {
      router.replace('/(tabs)/profile');
      return;
    }
    // 最后一位大厨：给出「先升级别人」的可执行出路，而不是只把人挡住
    if (result.message.includes('最后一位大厨') && candidates.length > 0) {
      setCandidateSheet(true);
      return;
    }
    showToast(result.message, 'warn');
  };

  const handleLeave = () => {
    Alert.alert(
      `退出「${family?.name ?? '这个家'}」？`,
      '退出后你看不到家里的菜单和点单了，邀请码还能让你回来。',
      [
        { text: '先不退', style: 'cancel' },
        {
          text: '退出',
          style: 'destructive',
          onPress: () => {
            void doLeave();
          },
        },
      ],
    );
  };

  const promoteThenLeave = async (userId: string) => {
    setBusyMemberId(userId);
    const promoted = await updateMemberRole(userId, 'CHEF');
    if (!promoted.ok) {
      setBusyMemberId(null);
      showToast(promoted.message, 'warn');
      return;
    }
    const left = await leaveActiveFamily();
    setBusyMemberId(null);
    setCandidateSheet(false);
    if (left.ok) {
      router.replace('/(tabs)/profile');
      return;
    }
    showToast(left.message, 'warn');
  };

  const submitDeletion = async () => {
    setSubmitting(true);
    const result = await requestAccountDeletion(password);
    setSubmitting(false);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    setPassword('');
    setStep('overview');
  };

  const handleWithdraw = async () => {
    const result = await cancelAccountDeletion();
    if (!result.ok) {
      showToast(result.message, 'warn');
    }
  };

  return (
    <StackScaffold
      title="账号管理"
      subtitle={user?.email ?? '未登录'}
      footer={
        <Button label="退出登录" variant="secondary" size="lg" fullWidth onPress={handleLogout} />
      }
    >
      {/* 冷静期状态置顶：正在倒计时的时候，这一屏最重要的信息就是它 */}
      {cooldown ? (
        <Card tone="wash" padding={space.md} style={styles.cooldownCard}>
          <View style={styles.cooldownHead}>
            <Text style={styles.cooldownTitle}>注销申请已提交</Text>
            <TagBadge label={`还剩 ${cooldown.daysLeft} 天`} tone="cinnabar" solid />
          </View>
          <Text style={[typography.body, styles.cooldownBody]}>
            预计 {cooldown.purgeAt.toISOString().slice(0, 10)} 执行删除与匿名化。
            在这之前，你可以随时撤回，账号和菜库都会完整恢复。
          </Text>
          <Button
            label="撤回注销申请"
            size="lg"
            fullWidth
            onPress={() => {
              void handleWithdraw();
            }}
          />
        </Card>
      ) : null}

      {step === 'overview' ? (
        <>
          <Card padding={0} style={styles.listCard}>
            <View style={styles.row}>
              <View style={styles.rowText}>
                <Text style={styles.rowLabel}>当前账号</Text>
                <Text style={[typography.caption, styles.rowHint]}>{user?.email ?? '—'}</Text>
              </View>
              <TagBadge label={myMember?.role === 'CHEF' ? '大厨' : '食客'} tone="muted" />
            </View>
            <View style={styles.divider} />
            <Pressable
              accessibilityRole="button"
              onPress={handleLeave}
              style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
            >
              <View style={styles.rowText}>
                <Text style={styles.rowLabel}>退出当前家庭</Text>
                <Text style={[typography.caption, styles.rowHint]}>
                  {family?.name ?? '还没进家庭'}
                  {myMember?.role === 'CHEF' ? ' · 你是大厨' : ''}
                </Text>
              </View>
              <Text style={styles.chevron}>›</Text>
            </Pressable>
          </Card>

          <Card padding={space.md} style={styles.dangerCard}>
            <Text style={styles.dangerTitle}>注销账号</Text>
            <Text style={[typography.caption, styles.dangerBody]}>
              提交后有 {ACCOUNT_DELETION_COOLDOWN_DAYS} 天冷静期，期间可随时撤回。
              到期后个人信息会匿名化清理，家庭历史订单保留但不再关联到你。
            </Text>
            <Button
              label={cooldown ? '已在冷静期中' : '开始注销流程'}
              variant="danger"
              size="lg"
              fullWidth
              disabled={Boolean(cooldown)}
              onPress={() => setStep('confirm')}
            />
          </Card>
        </>
      ) : (
        <>
          <Card tone="wash" padding={space.md} style={styles.impactCard}>
            <Text style={styles.impactTitle}>注销之后会发生这些事</Text>
            {DELETION_IMPACT.map((item) => (
              <View key={item} style={styles.impactRow}>
                <Text style={styles.impactDot}>·</Text>
                <Text style={[typography.body, styles.impactText]}>{item}</Text>
              </View>
            ))}
          </Card>

          <Card padding={space.md} style={styles.confirmCard}>
            <Text style={styles.confirmTitle}>二次确认</Text>
            <Text style={[typography.caption, styles.confirmHint]}>
              邮箱注册账号请输入登录密码；使用 Sign in with Apple 注册且未设密码的账号可留空，勾选下方确认后即可提交。
            </Text>
            <TextInput
              value={password}
              onChangeText={setPassword}
              placeholder="登录密码（Apple 登录用户可留空）"
              placeholderTextColor={colors.inkMuted}
              secureTextEntry
              autoCapitalize="none"
              maxLength={72}
              style={styles.input}
            />
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: acknowledged }}
              onPress={() => setAcknowledged((prev) => !prev)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.xs }}
            >
              <Text style={{ fontSize: 16, color: acknowledged ? colors.cinnabar : colors.inkMuted }}>
                {acknowledged ? '☑' : '☐'}
              </Text>
              <Text style={[typography.caption, { flex: 1, color: colors.inkSoft }]}>
                我已阅读并知晓注销影响，确认进入 30 天冷静期
              </Text>
            </Pressable>
            <Button
              label="确认提交注销申请"
              variant="danger"
              size="lg"
              fullWidth
              loading={submitting}
              disabled={!acknowledged}
              onPress={() => {
                void submitDeletion();
              }}
            />
            <Button
              label="我再想想"
              variant="ghost"
              size="md"
              onPress={() => {
                setAcknowledged(false);
                setStep('overview');
              }}
            />
          </Card>
        </>
      )}

      <BottomSheet
        visible={candidateSheet}
        onClose={() => setCandidateSheet(false)}
        title="先把大厨交给别人"
        subtitle="家里至少要留一位大厨，否则没人能审批点单"
      >
        <Text style={[typography.body, styles.sheetBody]}>
          你是这个家最后一位大厨。选一位家人升为大厨，系统会立刻帮你完成交接并退出家庭。
        </Text>
        {candidates.map((member) => (
          <View key={member.id} style={styles.candidateRow}>
            <View style={styles.candidateText}>
              <Text style={styles.candidateName}>{member.nickname}</Text>
              <Text style={[typography.caption, styles.rowHint]}>
                {member.role === 'CHEF' ? '已是大厨' : '现在是食客'}
              </Text>
            </View>
            <Button
              label="升级并退出"
              size="sm"
              loading={busyMemberId === member.userId}
              disabled={member.role === 'CHEF'}
              onPress={() => {
                void promoteThenLeave(member.userId);
              }}
            />
          </View>
        ))}
        {candidates.length === 0 ? (
          <Text style={[typography.caption, styles.sheetBody]}>
            家里还没有其他成员。可以先邀请一位家人进来，或者直接注销账号（家庭会转为休眠）。
          </Text>
        ) : null}
      </BottomSheet>
    </StackScaffold>
  );
}

const styles = StyleSheet.create({
  cooldownCard: {
    gap: space.xs,
  },
  cooldownHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  cooldownTitle: {
    fontFamily: fonts.brand,
    fontSize: 18,
    lineHeight: 25,
    fontWeight: '700',
    color: colors.cinnabar,
  },
  cooldownBody: {
    color: colors.ink,
  },
  listCard: {
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    paddingHorizontal: space.md,
    minHeight: 60,
  },
  rowPressed: {
    backgroundColor: colors.bgSunken,
  },
  rowText: {
    flex: 1,
    gap: 1,
  },
  rowLabel: {
    fontFamily: fonts.body,
    fontSize: 15,
    color: colors.ink,
  },
  rowHint: {
    color: colors.inkMuted,
  },
  chevron: {
    fontFamily: fonts.body,
    fontSize: 18,
    color: colors.inkMuted,
  },
  divider: {
    height: hairline,
    backgroundColor: colors.line,
    marginLeft: space.md,
  },
  dangerCard: {
    gap: space.xs,
  },
  dangerTitle: {
    fontFamily: fonts.brand,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.cinnabar,
  },
  dangerBody: {
    color: colors.inkSoft,
    lineHeight: 19,
  },
  impactCard: {
    gap: 6,
  },
  impactTitle: {
    fontFamily: fonts.brand,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.cinnabar,
  },
  impactRow: {
    flexDirection: 'row',
    gap: 6,
  },
  impactDot: {
    fontFamily: fonts.body,
    fontSize: 15,
    lineHeight: 22,
    color: colors.cinnabar,
  },
  impactText: {
    flex: 1,
    color: colors.ink,
    fontSize: 14,
    lineHeight: 21,
  },
  confirmCard: {
    gap: space.xs,
  },
  confirmTitle: {
    fontFamily: fonts.brand,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.ink,
  },
  confirmHint: {
    color: colors.inkMuted,
    lineHeight: 19,
  },
  input: {
    fontFamily: fonts.body,
    fontSize: 16,
    color: colors.ink,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.md,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    minHeight: 48,
  },
  sheetBody: {
    color: colors.inkSoft,
  },
  candidateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    minHeight: 56,
    borderBottomWidth: hairline,
    borderBottomColor: colors.line,
  },
  candidateText: {
    flex: 1,
    gap: 1,
  },
  candidateName: {
    fontFamily: fonts.body,
    fontSize: 16,
    fontWeight: '600',
    color: colors.ink,
  },
});
