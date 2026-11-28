/**
 * P40-1 个人资料：昵称 + 头像。
 *
 * 头像和菜品封面走同一套「选图 → 压缩 →（真实模式）上传」链路，
 * Mock 模式下保留本地 URI，不假装传到了服务器。
 * 邮箱只读：改邮箱要走重新验证，MVP 不做，宁可显示「不可改」也不做个假入口。
 */
import { useState } from 'react';
import { Image, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button, Card, StackScaffold } from '../../src/components';
import { isMockMode } from '../../src/services/api-client';
import { pickCompressedImage } from '../../src/services/image-picker';
import { resolveImageUrl, uploadAvatarRemote } from '../../src/services/remote';
import { useAppStore } from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, touch, typography } from '../../src/theme/tokens';

export default function ProfileSettingsScreen() {
  const user = useAppStore((state) => state.user);
  const updateProfile = useAppStore((state) => state.updateProfile);
  const showToast = useAppStore((state) => state.showToast);

  const [nickname, setNickname] = useState(user?.nickname ?? '');
  const [avatarUri, setAvatarUri] = useState<string | null>(resolveImageUrl(user?.avatarUrl));
  const [avatarUrl, setAvatarUrl] = useState<string | null>(resolveImageUrl(user?.avatarUrl));
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);

  const pickAvatar = async (target: 'camera' | 'library') => {
    const result = await pickCompressedImage(target, { maxEdge: 800, compress: 0.75 });
    if (result.status === 'cancelled') {
      return;
    }
    if (result.status === 'denied') {
      showToast(
        result.target === 'camera'
          ? '相机权限没给，可以在手机设置里打开，或从相册选一张'
          : '相册权限没给，可以在手机设置里打开',
        'warn',
      );
      return;
    }
    if (result.status === 'failed') {
      showToast('图片处理没成功，换一张试试', 'warn');
      return;
    }

    setAvatarUri(result.uri);

    if (isMockMode()) {
      setAvatarUrl(result.uri);
      showToast('头像选好了（Mock 模式只存在本机）', 'info');
      return;
    }

    setBusy(true);
    try {
      const uploaded = await uploadAvatarRemote({
        uri: result.uri,
        mimeType: result.mimeType,
        fileName: `avatar-${Date.now()}.jpg`,
      });
      const resolved = resolveImageUrl(uploaded.thumbUrl || uploaded.coverUrl);
      setAvatarUri(resolved);
      setAvatarUrl(resolved);
      showToast('头像传上去了', 'success');
    } catch {
      showToast('头像上传失败，可以稍后再试', 'warn');
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (nickname.trim().length === 0) {
      showToast('昵称不能空着，家人要靠它认出你', 'warn');
      return;
    }
    setSaving(true);
    const result = await updateProfile({
      nickname: nickname.trim(),
      avatarUrl,
    });
    setSaving(false);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
  };

  return (
    <StackScaffold
      title="个人资料"
      subtitle="家人看到的就是这个名字和头像"
      footer={
        <Button
          label="保存"
          size="lg"
          fullWidth
          loading={saving || busy}
          onPress={() => {
            void save();
          }}
        />
      }
    >
      <Card padding={space.md} style={styles.section}>
        <View style={styles.avatarRow}>
          <View style={styles.avatar}>
            {avatarUri ? (
              <Image source={{ uri: avatarUri }} style={styles.avatarImage} resizeMode="cover" />
            ) : (
              <Text style={styles.avatarChar}>{nickname.trim().slice(0, 1) || '家'}</Text>
            )}
          </View>
          <View style={styles.avatarActions}>
            <Button
              label="拍一张"
              variant="secondary"
              size="sm"
              loading={busy}
              onPress={() => {
                void pickAvatar('camera');
              }}
            />
            <Button
              label="从相册选"
              variant="secondary"
              size="sm"
              loading={busy}
              onPress={() => {
                void pickAvatar('library');
              }}
            />
            {avatarUri ? (
              <Button
                label="去掉头像"
                variant="ghost"
                size="sm"
                onPress={() => {
                  setAvatarUri(null);
                  setAvatarUrl(null);
                }}
              />
            ) : null}
          </View>
        </View>
      </Card>

      <Card padding={space.md} style={styles.section}>
        <Text style={[typography.caption, styles.fieldLabel]}>昵称</Text>
        <TextInput
          value={nickname}
          onChangeText={setNickname}
          placeholder="家人怎么称呼你"
          placeholderTextColor={colors.inkMuted}
          maxLength={30}
          style={styles.input}
        />
        <Text style={[typography.caption, styles.hint]}>
          昵称会显示在点单、审批和成员列表里，改完立刻生效。
        </Text>

        <View style={styles.divider} />

        <Text style={[typography.caption, styles.fieldLabel]}>登录邮箱</Text>
        <View style={styles.readonlyRow}>
          <Text style={styles.readonlyValue}>{user?.email ?? '—'}</Text>
          <Text style={[typography.caption, styles.hint]}>不可改</Text>
        </View>
        <Text style={[typography.caption, styles.hint]}>
          邮箱是账号唯一标识。需要换绑请先注销再用新邮箱注册，或邮件联系我们。
        </Text>
      </Card>
    </StackScaffold>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: space.xs,
  },
  avatarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  avatar: {
    width: 76,
    height: 76,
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
  avatarChar: {
    fontFamily: fonts.brand,
    fontSize: 30,
    color: colors.onCinnabar,
    fontWeight: '700',
  },
  avatarActions: {
    flex: 1,
    gap: 6,
    alignItems: 'flex-start',
  },
  fieldLabel: {
    color: colors.inkSoft,
  },
  input: {
    fontFamily: fonts.body,
    fontSize: 16,
    color: colors.ink,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.control,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    minHeight: 48,
  },
  hint: {
    color: colors.inkMuted,
    lineHeight: 18,
  },
  divider: {
    height: hairline,
    backgroundColor: colors.line,
    marginVertical: space.xs,
  },
  readonlyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    minHeight: touch.min,
  },
  readonlyValue: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 16,
    color: colors.inkSoft,
  },
});
