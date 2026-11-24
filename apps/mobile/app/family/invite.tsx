/**
 * P02-5 邀请页：8 位大号邀请码 + 分享文案 + 重置（30 天有效）。
 *
 * 说明：本期未接 expo-clipboard（Wave 2 不加新依赖），分享走系统面板——
 * iOS/Android 的分享面板里都有「拷贝」，等 M2 接 clipboard 再补一键复制。
 */
import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { Alert, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Card, EatzyIllustration } from '../../src/components';
import { buildInviteShareText, daysUntil } from '../../src/content/labels';
import { selectActiveFamily, selectActiveInvite, useAppStore } from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../../src/theme/tokens';

export default function FamilyInviteScreen() {
  const router = useRouter();
  const family = useAppStore(selectActiveFamily);
  const invite = useAppStore(selectActiveInvite);
  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const membersByFamily = useAppStore((state) => state.membersByFamily);
  const regenerateInviteCode = useAppStore((state) => state.regenerateInviteCode);
  const showToast = useAppStore((state) => state.showToast);

  const memberCount = useMemo(() => {
    if (!activeFamilyId) {
      return 0;
    }
    return (membersByFamily[activeFamilyId] ?? []).filter((member) => member.status === 'active')
      .length;
  }, [activeFamilyId, membersByFamily]);

  const code = invite?.code ?? '——';
  const remainingDays = invite ? daysUntil(invite.expiresAt) : 0;

  async function handleShare() {
    if (!invite || !family) {
      showToast('邀请码还没生成，重进一次这页试试', 'warn');
      return;
    }
    const message = buildInviteShareText({
      familyName: family.name,
      code: invite.code,
      expiresAt: invite.expiresAt,
    });
    try {
      await Share.share({ message, title: `加入「${family.name}」` });
    } catch {
      showToast('分享面板没打开，可以截屏发给家人', 'warn');
    }
  }

  function confirmRegenerate() {
    Alert.alert(
      '重置邀请码？',
      '旧的邀请码会立刻失效。已经进家的成员不受影响，还在门外的家人需要你把新码发过去。',
      [
        { text: '不用了', style: 'cancel' },
        {
          text: '重置',
          style: 'destructive',
          onPress: () => {
            void regenerateInviteCode();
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
        <Text style={[typography.h1, styles.title]}>邀请家人</Text>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.hero}>
          <EatzyIllustration name="blindbox-hero" width={150} />
          <Text style={[typography.body, styles.heroText]}>
            把这一串发给家人，他们在「输入邀请码加入」里填进就能看家里的菜单。
          </Text>
        </View>

        <Card padding={space.lg} style={styles.codeCard}>
          <Text style={[typography.caption, styles.codeLabel]}>8 位邀请码</Text>
          <View style={styles.codeBox}>
            {code.split('').map((char, index) => (
              <View key={`${char}-${index}`} style={styles.codeCell}>
                <Text style={styles.codeChar}>{char}</Text>
              </View>
            ))}
          </View>
          <View style={styles.codeMeta}>
            <Text style={[typography.caption, styles.codeMetaText]}>
              {family?.name ?? '这个家'} · {memberCount} 口人
            </Text>
            <Text style={[typography.caption, styles.codeMetaText]}>
              {remainingDays > 0 ? `${remainingDays} 天后过期` : '已过期，重置一下'}
            </Text>
          </View>
        </Card>

        <Button label="分享邀请文案" size="lg" fullWidth onPress={() => void handleShare()} />
        <Button
          label="重置邀请码"
          variant="secondary"
          size="md"
          fullWidth
          onPress={confirmRegenerate}
        />

        <Card padding={space.md} tone="sunken" style={styles.noteCard}>
          <Text style={[typography.caption, styles.noteTitle]}>关于邀请码</Text>
          <Text style={[typography.caption, styles.noteBody]}>
            · 有效期 30 天，可重复使用，最多 20 次；{'\n'}
            · 重置后旧码立刻失效，已加入的家人不受影响；{'\n'}
            · 新人加入默认是食客，想进厨房要把 TA 升级成大厨。
          </Text>
        </Card>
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
  title: {
    fontFamily: fonts.brand,
    letterSpacing: 1,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingBottom: space.xxl,
    gap: space.sm,
  },
  hero: {
    alignItems: 'center',
    gap: space.xs,
    paddingVertical: space.sm,
  },
  heroText: {
    textAlign: 'center',
    color: colors.inkMuted,
    maxWidth: 300,
  },
  codeCard: {
    gap: space.sm,
  },
  codeLabel: {
    letterSpacing: 1,
  },
  codeBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 4,
  },
  codeCell: {
    flex: 1,
    aspectRatio: 0.86,
    borderRadius: radius.sm,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  codeChar: {
    fontFamily: fonts.num,
    fontSize: 22,
    fontWeight: '700',
    color: colors.ink,
  },
  codeMeta: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  codeMetaText: {
    color: colors.inkMuted,
  },
  noteCard: {
    gap: 4,
    marginTop: space.xs,
  },
  noteTitle: {
    color: colors.inkSoft,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  noteBody: {
    color: colors.inkMuted,
    lineHeight: 19,
  },
});