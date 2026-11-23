/**
 * P01-3 忘记密码：只做「发重置邮件」这一步，成功后留在原地给清晰反馈，
 * 不做假的重置表单（真实改密在邮件落地页完成，见 docs/03 A10）。
 */
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PasswordResetRequestSchema } from '@eatzy/shared';

import { Button, EatzyIllustration, FormField } from '../../src/components';
import { useAppStore } from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../../src/theme/tokens';

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const requestPasswordReset = useAppStore((state) => state.requestPasswordReset);

  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function handleSubmit() {
    const parsed = PasswordResetRequestSchema.safeParse({ email: email.trim() });
    if (!parsed.success) {
      setError(parsed.error.flatten().fieldErrors.email?.[0] ?? '请输入有效邮箱');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const result = await requestPasswordReset(parsed.data.email);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setSentTo(parsed.data.email);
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
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="返回登录"
            onPress={() => router.back()}
            hitSlop={8}
            style={styles.back}
          >
            <Text style={styles.backText}>← 返回</Text>
          </Pressable>

          {sentTo ? (
            <View style={styles.successBlock}>
              <EatzyIllustration name="empty-orders" width={168} />
              <Text style={[typography.h1, styles.successTitle]}>邮件已经发出去了</Text>
              <Text style={[typography.body, styles.successBody]}>
                重置链接已经发到 {sentTo}，10 分钟内有效。没收到的话，翻一下垃圾邮件，或确认邮箱有没有打错。
              </Text>
              <Button
                label="回去登录"
                size="lg"
                fullWidth
                onPress={() => router.replace('/auth/login')}
                style={styles.successButton}
              />
              <Button
                label="换个邮箱再发一次"
                variant="ghost"
                size="sm"
                onPress={() => setSentTo(null)}
              />
            </View>
          ) : (
            <>
              <View style={styles.header}>
                <Text style={[typography.display, styles.title]}>找回密码</Text>
                <Text style={[typography.body, styles.subtitle]}>
                  填注册时用的邮箱，我们给你发一条重置链接。链接 10 分钟内有效。
                </Text>
              </View>

              <View style={styles.form}>
                <FormField
                  label="邮箱"
                  value={email}
                  onChangeText={(text) => {
                    setEmail(text);
                    setError(null);
                  }}
                  placeholder="you@example.com"
                  keyboardType="email-address"
                  autoComplete="email"
                  textContentType="emailAddress"
                  error={error}
                  editable={!busy}
                  returnKeyType="send"
                  onSubmitEditing={() => {
                    void handleSubmit();
                  }}
                />
                <Button
                  label="发送重置邮件"
                  size="lg"
                  fullWidth
                  loading={busy}
                  onPress={() => {
                    void handleSubmit();
                  }}
                />
              </View>
            </>
          )}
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
    paddingTop: space.sm,
    paddingBottom: space.xxl,
    gap: space.lg,
  },
  back: {
    alignSelf: 'flex-start',
    paddingVertical: space.xs,
  },
  backText: {
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.inkMuted,
  },
  header: {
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
    borderRadius: radius.lg,
    borderWidth: hairline,
    borderColor: colors.line,
    padding: space.lg,
  },
  successBlock: {
    alignItems: 'center',
    gap: space.sm,
    paddingTop: space.lg,
  },
  successTitle: {
    fontFamily: fonts.brand,
    textAlign: 'center',
  },
  successBody: {
    textAlign: 'center',
    color: colors.inkMuted,
    maxWidth: 300,
  },
  successButton: {
    marginTop: space.sm,
  },
});