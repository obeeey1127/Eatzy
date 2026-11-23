/**
 * P40 我的：账号、家庭入口、视角切换、推送设置说明、关于与合规。
 * 推送设置直接复用 assets/android-autostart-guides.json 的文案（国内安卓省电策略那段），
 * 避免同一套操作步骤在文档和 App 里写成两个版本。
 */
import { useRouter } from 'expo-router';
import Constants from 'expo-constants';
import { useMemo, useState } from 'react';
import {
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { MemberRole } from '@eatzy/shared';

import autostartGuides from '../../../../assets/android-autostart-guides.json';
import { Button, Card, TabScaffold, TagBadge } from '../../src/components';
import { BRAND, LEGAL_COPY } from '../../src/content/onboarding';
import { VIEW_MODE_HINT, VIEW_MODE_LABEL } from '../../src/content/labels';
import { selectActiveFamily, useAppStore } from '../../src/store/useAppStore';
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
  const showToast = useAppStore((state) => state.showToast);

  const [pushSheetOpen, setPushSheetOpen] = useState(false);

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

  return (
    <TabScaffold title="我的" subtitle={family?.name ?? '还没进家庭'}>
      <Card padding={space.md} style={styles.profileCard}>
        <View style={styles.profileRow}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{(user?.nickname ?? '家').slice(0, 1)}</Text>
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
        <Row
          label="再建一个家庭"
          hint="当大厨"
          onPress={() => router.push('/family/setup')}
        />
      </Card>

      <Card padding={0} style={styles.listCard}>
        <Row label="推送设置" hint="安卓自启动指引" onPress={() => setPushSheetOpen(true)} />
        <Divider />
        <Row
          label="关于易吃"
          hint={`v${version}`}
          onPress={() => showToast(`${BRAND.nameZh} v${version} · ${BRAND.tagline}`, 'info')}
        />
        <Divider />
        <Row
          label="隐私政策"
          hint="上架合规"
          onPress={() => {
            void Linking.openURL(LEGAL_COPY.privacyPolicyUrl);
          }}
        />
        <Divider />
        <Row
          label="用户协议"
          hint=""
          onPress={() => {
            void Linking.openURL(LEGAL_COPY.termsOfServiceUrl);
          }}
        />
        <Divider />
        <Row
          label="注销账号"
          hint="30 天冷静期（Wave 3）"
          onPress={() => showToast('注销流程（P40-5）在 Wave 3 上线，先不给你挖坑', 'info')}
          tone="warn"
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

      <Modal
        visible={pushSheetOpen}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setPushSheetOpen(false)}
      >
        <Pressable style={styles.scrim} onPress={() => setPushSheetOpen(false)}>
          <Pressable style={styles.sheet} onPress={() => undefined}>
            <View style={styles.sheetHandle} />
            <Text style={[typography.h2, styles.sheetTitle]}>推送设置</Text>
            <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.sheetContent}>
              <Text style={[typography.body, styles.sheetIntro]}>{autostartGuides.intro}</Text>
              <Text style={[typography.caption, styles.sheetWhy]}>{autostartGuides.why}</Text>
              {autostartGuides.guides.map((guide) => (
                <Card key={guide.id} padding={space.sm} style={styles.guideCard}>
                  <Text style={styles.guideTitle}>{guide.displayName}</Text>
                  {guide.steps.map((step, index) => (
                    <Text key={`${guide.id}-${index}`} style={[typography.caption, styles.step]}>
                      {index + 1}. {step}
                    </Text>
                  ))}
                  <Text style={[typography.caption, styles.guideTip]}>{guide.tip}</Text>
                </Card>
              ))}
            </ScrollView>
            <Button label="知道了" size="md" fullWidth onPress={() => setPushSheetOpen(false)} />
          </Pressable>
        </Pressable>
      </Modal>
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
  scrim: {
    flex: 1,
    backgroundColor: colors.scrim,
    justifyContent: 'flex-end',
  },
  sheet: {
    maxHeight: '86%',
    backgroundColor: colors.bgCard,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: space.xl,
    gap: space.sm,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.line,
    marginBottom: space.xs,
  },
  sheetTitle: {
    fontFamily: fonts.brand,
  },
  sheetScroll: {
    flexGrow: 0,
  },
  sheetContent: {
    gap: space.sm,
  },
  sheetIntro: {
    color: colors.inkSoft,
  },
  sheetWhy: {
    color: colors.inkMuted,
  },
  guideCard: {
    gap: 4,
  },
  guideTitle: {
    fontFamily: fonts.body,
    fontSize: 15,
    fontWeight: '600',
    color: colors.ink,
  },
  step: {
    color: colors.inkSoft,
  },
  guideTip: {
    color: colors.cinnabar,
  },
});