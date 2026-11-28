/**
 * P02-1 / P02-2 家庭引导：无家庭时全屏不可跳过（但允许退出登录，不做死胡同）。
 * 两条路：创建我的家庭（自动成为大厨）/ 输入 8 位邀请码加入（成为食客）。
 */
import { useRouter } from 'expo-router';
import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, EatzyIllustration, FormField } from '../../src/components';
import { selectMyRole, useAppStore } from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, touch, typography } from '../../src/theme/tokens';

type Mode = 'create' | 'join';

export default function FamilySetupScreen() {
  const router = useRouter();
  const createFamily = useAppStore((state) => state.createFamily);
  const joinFamily = useAppStore((state) => state.joinFamily);
  const logout = useAppStore((state) => state.logout);
  const user = useAppStore((state) => state.user);

  const [mode, setMode] = useState<Mode>('create');
  const [familyName, setFamilyName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCreate() {
    setError(null);
    setBusy(true);
    try {
      const result = await createFamily(familyName);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      // 建家成功的人恒为大厨，直接进厨房（不再是默认的 diner）
      router.replace('/(tabs)/kitchen');
    } finally {
      setBusy(false);
    }
  }

  async function handleJoin() {
    setError(null);
    setBusy(true);
    try {
      const result = await joinFamily(inviteCode);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      const myRole = selectMyRole(useAppStore.getState());
      router.replace(myRole === 'CHEF' ? '/(tabs)/kitchen' : '/(tabs)/orders');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.hero}>
            <EatzyIllustration name="empty-menu" width={176} />
            <Text style={[typography.display, styles.title]}>先认个门</Text>
            <Text style={[typography.body, styles.subtitle]}>
              {user ? `${user.nickname}，` : ''}易吃按家庭隔离：一家人共用一份菜单和点单。
              你可以自己开一户，也可以用家人的邀请码进去。
            </Text>
          </View>

          <View style={styles.tabs}>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: mode === 'create' }}
              onPress={() => {
                setMode('create');
                setError(null);
              }}
              style={[styles.tab, mode === 'create' ? styles.tabActive : null]}
            >
              <Text style={[styles.tabLabel, mode === 'create' ? styles.tabLabelActive : null]}>
                创建我的家庭
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: mode === 'join' }}
              onPress={() => {
                setMode('join');
                setError(null);
              }}
              style={[styles.tab, mode === 'join' ? styles.tabActive : null]}
            >
              <Text style={[styles.tabLabel, mode === 'join' ? styles.tabLabelActive : null]}>
                输入邀请码加入
              </Text>
            </Pressable>
          </View>

          <View style={styles.card}>
            {mode === 'create' ? (
              <>
                <FormField
                  label="家庭名称"
                  value={familyName}
                  onChangeText={(text) => {
                    setFamilyName(text);
                    setError(null);
                  }}
                  placeholder="比如：王家小馆"
                  maxLength={30}
                  autoCapitalize="none"
                  editable={!busy}
                  hint="家里人都看得到这个名字，之后能改"
                  returnKeyType="done"
                  onSubmitEditing={() => {
                    void handleCreate();
                  }}
                />
                {error ? <Text style={styles.error}>{error}</Text> : null}
                <Button
                  label="创建，我来当大厨"
                  size="lg"
                  fullWidth
                  loading={busy}
                  onPress={() => {
                    void handleCreate();
                  }}
                />
                <Text style={[typography.caption, styles.note]}>
                  大厨负责审批点单、看买菜清单、进厨房模式；之后能把家人升级成大厨。
                </Text>
              </>
            ) : (
              <>
                <FormField
                  label="8 位邀请码"
                  value={inviteCode}
                  onChangeText={(text) => {
                    setInviteCode(text.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8));
                    setError(null);
                  }}
                  placeholder="例如 WJ7K2M9X"
                  maxLength={8}
                  autoCapitalize="characters"
                  editable={!busy}
                  hint="大厨在「我的」里的「邀请家人」中能看到，30 天内有效"
                  inputStyle={styles.codeInput}
                  returnKeyType="done"
                  onSubmitEditing={() => {
                    void handleJoin();
                  }}
                />
                {error ? <Text style={styles.error}>{error}</Text> : null}
                <Button
                  label="加入家庭"
                  size="lg"
                  fullWidth
                  loading={busy}
                  disabled={inviteCode.length !== 8}
                  onPress={() => {
                    void handleJoin();
                  }}
                />
                <Text style={[typography.caption, styles.note]}>
                  加入后你是食客：可以点菜、写口味备注、摇盲盒。想进厨房要让大厨升级你。
                </Text>
              </>
            )}
          </View>

          <Button
            label="先退出，换个账号"
            variant="ghost"
            size="sm"
            onPress={() => {
              void logout().then(() => {
                router.replace('/auth/login');
              });
            }}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  flex: {
    flex: 1,
  },
  content: {
    paddingHorizontal: space.xl,
    paddingTop: space.lg,
    paddingBottom: space.xxl,
    gap: space.lg,
  },
  hero: {
    alignItems: 'center',
    gap: space.xs,
  },
  title: {
    fontFamily: fonts.brand,
    letterSpacing: 3,
    marginTop: space.xs,
  },
  subtitle: {
    textAlign: 'center',
    color: colors.inkMuted,
    maxWidth: 320,
  },
  tabs: {
    flexDirection: 'row',
    backgroundColor: colors.bgSunken,
    borderRadius: radius.control,
    padding: 4,
    gap: 4,
  },
  tab: {
    flex: 1,
    minHeight: touch.min,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
  },
  tabActive: {
    backgroundColor: colors.bgCard,
    borderWidth: hairline,
    borderColor: colors.line,
  },
  tabLabel: {
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.inkMuted,
  },
  tabLabelActive: {
    color: colors.ink,
    fontWeight: '600',
  },
  card: {
    gap: space.md,
    backgroundColor: colors.bgCard,
    borderRadius: radius.md,
    borderWidth: hairline,
    borderColor: colors.line,
    padding: space.lg,
  },
  codeInput: {
    fontFamily: fonts.num,
    fontSize: 22,
    letterSpacing: 6,
  },
  error: {
    fontFamily: fonts.body,
    fontSize: 13,
    lineHeight: 19,
    color: colors.cinnabar,
  },
  note: {
    color: colors.inkMuted,
  },
});
