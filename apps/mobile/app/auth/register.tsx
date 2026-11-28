/**
 * P01-1 注册页：邮箱 + 密码 + 昵称，表单用 @eatzy/shared 的 RegisterRequestSchema 校验，
 * 保证客户端提示与后端 400 的字段错误完全同源。
 */
import { useRouter } from 'expo-router';
import { useState } from 'react';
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
import { ChevronLeft, Eye, EyeOff } from 'lucide-react-native';
import { RegisterRequestSchema } from '@eatzy/shared';

import { Button, ConsentRow, FormField } from '../../src/components';
import { useAppStore } from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, touch, typography } from '../../src/theme/tokens';

export default function RegisterScreen() {
  const router = useRouter();
  const register = useAppStore((state) => state.register);
  const showToast = useAppStore((state) => state.showToast);

  const [nickname, setNickname] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [consented, setConsented] = useState(false);
  const [consentError, setConsentError] = useState(false);
  const [errors, setErrors] = useState<{
    nickname?: string;
    email?: string;
    password?: string;
    confirm?: string;
  }>({});
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  async function handleSubmit() {
    setFormError(null);
    if (!consented) {
      setConsentError(true);
      showToast('先读一下隐私政策与用户协议，勾上再继续', 'warn');
      return;
    }

    const parsed = RegisterRequestSchema.safeParse({
      email: email.trim(),
      password,
      nickname: nickname.trim().length > 0 ? nickname.trim() : undefined,
    });

    const nextErrors: typeof errors = {};
    if (!parsed.success) {
      const fieldErrors = parsed.error.flatten().fieldErrors;
      nextErrors.email = fieldErrors.email?.[0];
      nextErrors.password = fieldErrors.password?.[0];
      nextErrors.nickname = fieldErrors.nickname?.[0];
    }
    if (password !== confirm) {
      nextErrors.confirm = '两次输入的密码不一样';
    }
    setErrors(nextErrors);
    if (Object.values(nextErrors).some(Boolean)) {
      return;
    }

    setBusy(true);
    try {
      const result = await register({
        email: email.trim(),
        password,
        nickname: nickname.trim().length > 0 ? nickname.trim() : undefined,
      });
      if (!result.ok) {
        setFormError(result.message);
        return;
      }
      showToast('账号建好了，接下来建个家庭', 'success');
      router.replace('/family/setup');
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
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="返回登录"
            onPress={() => router.back()}
            style={({ pressed }) => [styles.back, pressed ? styles.backPressed : null]}
          >
            <ChevronLeft size={20} strokeWidth={1.75} color={colors.ink} />
            <Text style={styles.backText}>返回</Text>
          </Pressable>

          <View style={styles.brandBlock}>
            <Image
              source={require('../../assets/brand-logo.jpeg')}
              style={styles.sealLogo}
              resizeMode="cover"
              accessibilityLabel="易吃品牌标志"
            />
            <View style={styles.header}>
              <Text style={[typography.display, styles.title]}>建个账号</Text>
              <Text style={[typography.body, styles.subtitle]}>
                一个账号能进多个家庭；昵称就是家人在 App 里看到的名字。
              </Text>
            </View>
          </View>

          <View style={styles.form}>
            <FormField
              label="昵称"
              value={nickname}
              onChangeText={(text) => {
                setNickname(text);
                setErrors((current) => ({ ...current, nickname: undefined }));
              }}
              placeholder="家里人怎么叫你"
              maxLength={30}
              error={errors.nickname}
              editable={!busy}
              hint="可以不填，默认用邮箱前缀"
            />
            <FormField
              label="邮箱"
              value={email}
              onChangeText={(text) => {
                setEmail(text);
                setErrors((current) => ({ ...current, email: undefined }));
              }}
              placeholder="you@example.com"
              keyboardType="email-address"
              autoComplete="email"
              textContentType="emailAddress"
              error={errors.email}
              editable={!busy}
            />
            <FormField
              label="密码"
              value={password}
              onChangeText={(text) => {
                setPassword(text);
                setErrors((current) => ({ ...current, password: undefined }));
              }}
              placeholder="至少 8 位"
              secureTextEntry={!showPassword}
              autoComplete="new-password"
              textContentType="newPassword"
              error={errors.password}
              editable={!busy}
              hint="8-72 位，建议字母加数字"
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
            <FormField
              label="再输一次密码"
              value={confirm}
              onChangeText={(text) => {
                setConfirm(text);
                setErrors((current) => ({ ...current, confirm: undefined }));
              }}
              placeholder="确认密码"
              secureTextEntry={!showPassword}
              error={errors.confirm}
              editable={!busy}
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
              label="注册"
              size="lg"
              fullWidth
              loading={busy}
              onPress={() => {
                void handleSubmit();
              }}
            />

            <View style={styles.formDivider} />

            <Pressable
              accessibilityRole="link"
              onPress={() => router.replace('/auth/login')}
              style={({ pressed }) => [styles.footerLink, pressed ? styles.backPressed : null]}
            >
              <Text style={styles.linkText}>已经有账号？去登录</Text>
            </Pressable>
          </View>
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
    paddingTop: space.xs,
    paddingBottom: space.xxl,
    gap: space.md,
  },
  back: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minHeight: touch.min,
    marginLeft: -space.xs,
    paddingHorizontal: space.xs,
    borderRadius: radius.sm,
  },
  backPressed: {
    backgroundColor: colors.bgSunken,
  },
  backText: {
    fontFamily: fonts.body,
    fontSize: 15,
    color: colors.inkSoft,
  },
  brandBlock: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
  },
  sealLogo: {
    width: 44,
    height: 44,
    borderRadius: radius.sm,
    borderWidth: hairline,
    borderColor: colors.line,
    marginTop: 4,
  },
  header: {
    flex: 1,
    gap: space.xxs,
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
  footerLink: {
    alignSelf: 'center',
    minHeight: touch.min,
    paddingHorizontal: space.sm,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  linkText: {
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.inkSoft,
  },
});
