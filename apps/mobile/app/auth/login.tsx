/**
 * P01-1 / P01-2 登录页。
 * 食客/大厨都从这一页进：邮箱密码为主，iOS 追加 Sign in with Apple，
 * 底部留一条「先逛逛体验」给内测与 App Review 用（一键进演示家庭）。
 */
import { useRouter } from 'expo-router';
import * as AppleAuthentication from 'expo-apple-authentication';
import { useEffect, useState } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChevronRight, Eye, EyeOff } from 'lucide-react-native';
import { LoginRequestSchema } from '@eatzy/shared';

import { Button, ConsentRow, EatzyIllustration, FormField } from '../../src/components';
import { BRAND } from '../../src/content/onboarding';
import { isMockMode } from '../../src/services/api-client';
import { MOCK_DEMO_ACCOUNT } from '../../src/services/mock-data';
import { selectMyRole, useAppStore } from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, touch, typography } from '../../src/theme/tokens';

export default function LoginScreen() {
  const router = useRouter();
  const login = useAppStore((state) => state.login);
  const loginWithApple = useAppStore((state) => state.loginWithApple);
  const enterDemo = useAppStore((state) => state.enterDemo);
  const showToast = useAppStore((state) => state.showToast);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [consented, setConsented] = useState(false);
  const [consentError, setConsentError] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [appleAvailable, setAppleAvailable] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'ios') {
      return;
    }
    AppleAuthentication.isAvailableAsync()
      .then(setAppleAvailable)
      .catch(() => setAppleAvailable(false));
  }, []);

  function goNext(hasFamily: boolean) {
    if (!hasFamily) {
      router.replace('/family/setup');
      return;
    }
    // 落点按真实角色：厨师进厨房，食客进点餐（myRole 还没就绪时先不跳，
    // 交给 index.tsx 的闸门统一判定，避免出现「先跳 diner 再被重定向」的闪动）。
    const myRole = selectMyRole(useAppStore.getState());
    if (myRole === null) {
      router.replace('/');
      return;
    }
    router.replace(myRole === 'CHEF' ? '/(tabs)/kitchen' : '/(tabs)/orders');
  }

  function validate(): boolean {
    const parsed = LoginRequestSchema.safeParse({ email, password });
    if (parsed.success) {
      setEmailError(null);
      setPasswordError(null);
      return true;
    }
    const fieldErrors = parsed.error.flatten().fieldErrors;
    setEmailError(fieldErrors.email?.[0] ?? null);
    setPasswordError(fieldErrors.password?.[0] ?? null);
    return false;
  }

  async function handleLogin() {
    setFormError(null);
    if (!consented) {
      setConsentError(true);
      showToast('先读一下隐私政策与用户协议，勾上再继续', 'warn');
      return;
    }
    if (!validate()) {
      return;
    }
    setBusy(true);
    try {
      const result = await login({ email: email.trim(), password });
      if (!result.ok) {
        setFormError(result.message);
        return;
      }
      const hasFamily = useAppStore.getState().families.length > 0;
      goNext(hasFamily);
    } finally {
      setBusy(false);
    }
  }

  async function handleApple() {
    if (!consented) {
      setConsentError(true);
      showToast('先读一下隐私政策与用户协议，勾上再继续', 'warn');
      return;
    }
    setBusy(true);
    try {
      const credential = await AppleAuthentication.signInAsync({
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
      });
      if (!credential.identityToken) {
        showToast('Apple 没有返回登录凭证，再试一次', 'warn');
        return;
      }
      const result = await loginWithApple({
        identityToken: credential.identityToken,
        authorizationCode: credential.authorizationCode ?? undefined,
        nickname: credential.fullName?.givenName ?? undefined,
      });
      if (result.ok) {
        // 以 store 最新状态判断，避免读到渲染闭包里的旧 families
        goNext(useAppStore.getState().families.length > 0);
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes('canceled')) {
        // 用户主动取消，不打扰
        return;
      }
      showToast('Apple 登录没成功，可以先用邮箱密码进', 'warn');
    } finally {
      setBusy(false);
    }
  }

  async function handleDemo() {
    setBusy(true);
    try {
      const result = await enterDemo();
      if (result.ok) {
        goNext(true);
      }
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
          <View style={styles.brandBlock}>
            <Image
              source={require('../../assets/brand-logo.jpeg')}
              style={styles.sealLogo}
              resizeMode="cover"
              accessibilityLabel="易吃品牌标志"
            />
            <View style={styles.brandText}>
              <Text style={[typography.display, styles.title]}>回来啦</Text>
              <Text style={[typography.body, styles.subtitle]}>{BRAND.tagline}</Text>
            </View>
          </View>

          <View style={styles.form}>
            <FormField
              label="邮箱"
              value={email}
              onChangeText={(text) => {
                setEmail(text);
                setEmailError(null);
              }}
              placeholder="you@example.com"
              keyboardType="email-address"
              autoComplete="email"
              textContentType="emailAddress"
              error={emailError}
              editable={!busy}
            />
            <FormField
              label="密码"
              value={password}
              onChangeText={(text) => {
                setPassword(text);
                setPasswordError(null);
              }}
              placeholder="至少 8 位"
              secureTextEntry={!showPassword}
              autoComplete="password"
              textContentType="password"
              error={passwordError}
              editable={!busy}
              onSubmitEditing={() => {
                void handleLogin();
              }}
              returnKeyType="go"
              right={
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={showPassword ? '隐藏密码' : '显示密码'}
                  onPress={() => setShowPassword((value) => !value)}
                  style={styles.eyeButton}
                >
                  {showPassword ? (
                    <EyeOff size={18} strokeWidth={1.75} color={colors.inkSoft} />
                  ) : (
                    <Eye size={18} strokeWidth={1.75} color={colors.inkSoft} />
                  )}
                </Pressable>
              }
            />

            {formError ? <Text style={styles.formError}>{formError}</Text> : null}

            <ConsentRow
              checked={consented}
              error={consentError && !consented}
              onToggle={() => {
                setConsented((value) => !value);
                setConsentError(false);
              }}
            />

            <Button
              label="登录"
              size="lg"
              fullWidth
              loading={busy}
              onPress={() => {
                void handleLogin();
              }}
            />

            {appleAvailable ? (
              <Button
                label="通过 Apple 登录"
                variant="secondary"
                size="lg"
                fullWidth
                disabled={busy}
                onPress={() => {
                  void handleApple();
                }}
              />
            ) : null}

            <View style={styles.formDivider} />

            <View style={styles.linkRow}>
              <Pressable
                accessibilityRole="link"
                onPress={() => router.push('/auth/register')}
                style={({ pressed }) => [styles.linkButton, pressed ? styles.linkPressed : null]}
              >
                <Text style={styles.linkText}>还没有账号？注册一个</Text>
                <ChevronRight size={15} strokeWidth={1.75} color={colors.inkMuted} />
              </Pressable>
            </View>
          </View>

          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void handleDemo();
            }}
            disabled={busy}
            style={({ pressed }) => [styles.demoWell, pressed ? styles.demoPressed : null]}
          >
            <EatzyIllustration name="blindbox-hero" width={68} />
            <View style={styles.demoText}>
              <Text style={styles.demoTitle}>先逛逛体验</Text>
              <Text style={[typography.caption, styles.demoBody]}>
                一键进入演示家庭「王家小馆」：3 口人、8 道菜、2 条点单，全部可点可审批。
              </Text>
              {isMockMode() ? (
                <Text style={[typography.caption, styles.demoHint]}>
                  演示账号 {MOCK_DEMO_ACCOUNT.email} / {MOCK_DEMO_ACCOUNT.password}
                </Text>
              ) : null}
            </View>
            <ChevronRight size={18} strokeWidth={1.75} color={colors.inkMuted} />
          </Pressable>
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
    paddingTop: space.xl,
    paddingBottom: space.xxl,
    gap: space.lg,
  },
  brandBlock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingBottom: space.xs,
  },
  sealLogo: {
    width: 52,
    height: 52,
    borderRadius: radius.sm,
    borderWidth: hairline,
    borderColor: colors.line,
  },
  brandText: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontFamily: fonts.brand,
    letterSpacing: 2,
  },
  subtitle: {
    color: colors.inkMuted,
  },
  form: {
    gap: space.md,
    backgroundColor: colors.bgCard,
    borderRadius: radius.md,
    borderWidth: hairline,
    borderColor: colors.line,
    padding: space.lg,
  },
  eyeButton: {
    minWidth: touch.min,
    minHeight: touch.min,
    marginRight: -space.xs,
    alignItems: 'center',
    justifyContent: 'center',
  },
  formError: {
    fontFamily: fonts.body,
    fontSize: 13,
    lineHeight: 19,
    color: colors.cinnabar,
  },
  formDivider: {
    height: hairline,
    backgroundColor: colors.line,
  },
  linkRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  linkButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: touch.min,
    paddingHorizontal: space.sm,
    borderRadius: radius.sm,
  },
  linkPressed: {
    backgroundColor: colors.bgSunken,
  },
  linkText: {
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.inkSoft,
  },
  demoWell: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.md,
    padding: space.md,
    minHeight: touch.min,
  },
  demoPressed: {
    backgroundColor: colors.bgPressed,
  },
  demoText: {
    flex: 1,
    gap: 3,
  },
  demoTitle: {
    fontFamily: fonts.brand,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.ink,
  },
  demoBody: {
    color: colors.inkSoft,
  },
  demoHint: {
    color: colors.cinnabar,
  },
});
