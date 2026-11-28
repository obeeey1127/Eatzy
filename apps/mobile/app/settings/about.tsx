/**
 * P40-4 关于易吃与隐私合规。
 *
 * 上架合规必需页，内容必须能对上 legal/privacy-policy.html 的口径：
 *  - 数据存在中国大陆的家庭自托管服务器上，HTTPS 传输，不出境、不售卖、不共享给广告商；
 *  - 不接入广告或第三方归因 SDK，不做跨 App / 跨网站追踪；
 *  - 注销入口在 App 内完成（我的 - 账号管理），30 天冷静期可撤回。
 * 摘要写在这里，完整条文在 legal/ 下的静态页（部署后由 store-copy.json 的 URL 指向）。
 */
import { useState } from 'react';
import Constants from 'expo-constants';
import { Alert, Image, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';

import { BottomSheet, Button, Card, StackScaffold, TagBadge } from '../../src/components';
import { BRAND, LEGAL_COPY } from '../../src/content/onboarding';
import { useAppStore } from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../../src/theme/tokens';

type LegalSheet = 'privacy' | 'terms' | null;

const PRIVACY_SUMMARY = [
  '我们收集的东西很少：邮箱、昵称、头像（可选）、你创建的菜品与点单记录、推送 Token。',
  '数据存在中国大陆境内的家庭自托管服务器上，全程 HTTPS，不出境、不售卖、不共享给广告商。',
  '不接入广告 SDK 或第三方归因 SDK，不做跨 App / 跨网站追踪，因此不需要 ATT 授权弹窗。',
  '你可以在「我的」里的「账号管理」随时注销账号：30 天冷静期内可撤回，到期后个人信息匿名化清理。',
  '家庭历史订单在注销后保留但不再关联到你——它是全家的用餐记录，整条删除会让家人的买菜清单出现缺口。',
];

const TERMS_SUMMARY = [
  '易吃是家庭自用工具，不是外卖平台：没有商家、没有支付、没有配送、没有公开内容社区。',
  '一个账号可以加入多个家庭；家庭内分「大厨」和「食客」两种角色，权限由大厨分配。',
  '大厨负责上传菜谱与审批点单，食客负责点菜与写口味备注，双方都不要在备注里填写敏感个人信息。',
  '请不要上传违法内容或他人作品；教学外链只做跳转，内容版权归原作者。',
  '我们可能为了修复缺陷、改进体验而更新本协议，重大变更会在 App 内提示。',
];

export default function AboutScreen() {
  const user = useAppStore((state) => state.user);
  const [sheet, setSheet] = useState<LegalSheet>(null);

  const version = Constants.expoConfig?.version ?? '0.1.0';
  const buildNumber =
    Constants.expoConfig?.ios?.buildNumber ??
    (typeof Constants.expoConfig?.android?.versionCode === 'number'
      ? String(Constants.expoConfig.android.versionCode)
      : null);

  const openExternal = (url: string, label: string) => {
    void Linking.openURL(url).catch(() => {
      // 域名还是 store-copy.json 里的占位符时打开会失败，如实说明而不是假装成功
      Alert.alert(
        `${label}暂时打不开`,
        '线上地址还没配置好（store-copy.json 里的域名占位符未替换）。上面的摘要已经覆盖了核心条款。',
      );
    });
  };

  return (
    <StackScaffold title="关于易吃" subtitle={`${BRAND.nameZh} ${BRAND.nameEn}`}>
      <View style={styles.brandBlock}>
        <Image
          source={require('../../assets/brand-logo.jpeg')}
          style={styles.logo}
          resizeMode="cover"
          accessibilityLabel="易吃 Eatzy 品牌标志"
        />
        <Text style={styles.brandName}>{BRAND.nameZh}</Text>
        <Text style={[typography.caption, styles.tagline]}>{BRAND.tagline}</Text>
        <View style={styles.versionRow}>
          <TagBadge label={`v${version}`} tone="muted" />
          {buildNumber ? <TagBadge label={`build ${buildNumber}`} tone="muted" /> : null}
        </View>
      </View>

      <Card padding={0} style={styles.listCard}>
        <Row label="隐私政策" hint="摘要 + 完整版" onPress={() => setSheet('privacy')} />
        <View style={styles.divider} />
        <Row label="用户协议" hint="摘要 + 完整版" onPress={() => setSheet('terms')} />
        <View style={styles.divider} />
        <Row
          label="支持与反馈"
          hint="邮件联系"
          onPress={() => openExternal(LEGAL_COPY.supportUrl, '支持页面')}
        />
      </Card>

      <Card padding={space.md} style={styles.section}>
        <Text style={styles.sectionTitle}>数据存在哪里</Text>
        <Text style={[typography.body, styles.body]}>
          易吃的数据存在你家庭自己部署的服务器上（中国大陆节点），数据库与图片文件均不出境。
          账号密码加盐哈希存储，登录令牌短期有效并支持吊销。
        </Text>
      </Card>

      <Card padding={space.md} style={styles.section}>
        <Text style={styles.sectionTitle}>我们不做的事</Text>
        <Text style={[typography.body, styles.body]}>
          没有开屏广告、没有信息流广告、没有第三方归因 SDK；不追踪你在其他 App 或网站上的行为；
          不把你的数据卖给或共享给广告商。这也是我们不需要 ATT 授权弹窗的原因。
        </Text>
      </Card>

      <Card padding={space.md} style={styles.section}>
        <Text style={styles.sectionTitle}>注销与删除</Text>
        <Text style={[typography.body, styles.body]}>
          注销入口在 App 内完成，不需要联系客服、不需要登录网页：
          进入「我的」页面，点「账号管理」，再点「注销账号」。提交后有 30 天冷静期，随时可以撤回。
        </Text>
        {user?.deleteRequestedAt ? (
          <Text style={[typography.caption, styles.warn]}>
            你的账号当前处于注销冷静期，可以在「账号管理」里撤回。
          </Text>
        ) : null}
      </Card>

      <Text style={[typography.caption, styles.footer]}>
        © 2026 易吃（Eatzy）· 家庭私有外卖点单，不做配送与支付
      </Text>

      <BottomSheet
        visible={sheet !== null}
        onClose={() => setSheet(null)}
        title={sheet === 'privacy' ? '隐私政策摘要' : '用户协议摘要'}
        subtitle="完整条文以线上正式版本为准"
        footer={
          <>
            <Button
              label="在浏览器打开完整版"
              size="lg"
              fullWidth
              onPress={() =>
                openExternal(
                  sheet === 'privacy' ? LEGAL_COPY.privacyPolicyUrl : LEGAL_COPY.termsOfServiceUrl,
                  sheet === 'privacy' ? '隐私政策' : '用户协议',
                )
              }
            />
            <Button label="知道了" variant="ghost" size="md" onPress={() => setSheet(null)} />
          </>
        }
      >
        {(sheet === 'privacy' ? PRIVACY_SUMMARY : TERMS_SUMMARY).map((item) => (
          <View key={item} style={styles.summaryRow}>
            <Text style={styles.summaryDot}>·</Text>
            <Text style={[typography.body, styles.summaryText]}>{item}</Text>
          </View>
        ))}
      </BottomSheet>
    </StackScaffold>
  );
}

function Row({ label, hint, onPress }: { label: string; hint?: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
    >
      <Text style={styles.rowLabel}>{label}</Text>
      <View style={styles.rowRight}>
        {hint ? <Text style={styles.rowHint}>{hint}</Text> : null}
        <ChevronRight size={16} strokeWidth={1.75} color={colors.inkMuted} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  brandBlock: {
    alignItems: 'center',
    gap: space.xs,
    paddingVertical: space.lg,
  },
  logo: {
    width: 84,
    height: 84,
    borderRadius: radius.md,
    borderWidth: hairline,
    borderColor: colors.line,
    marginBottom: space.xxs,
  },
  brandName: {
    fontFamily: fonts.brand,
    fontSize: 26,
    lineHeight: 34,
    fontWeight: '700',
    color: colors.ink,
    letterSpacing: 4,
  },
  tagline: {
    color: colors.inkMuted,
    textAlign: 'center',
  },
  versionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: space.xxs,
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
  rowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rowHint: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkMuted,
  },
  divider: {
    height: hairline,
    backgroundColor: colors.line,
    marginLeft: space.md,
  },
  section: {
    gap: space.xxs,
  },
  sectionTitle: {
    fontFamily: fonts.brand,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.ink,
  },
  body: {
    color: colors.inkSoft,
    fontSize: 14,
    lineHeight: 21,
  },
  warn: {
    color: colors.cinnabar,
    marginTop: space.xxs,
  },
  footer: {
    color: colors.inkMuted,
    textAlign: 'center',
    marginTop: space.xs,
  },
  summaryRow: {
    flexDirection: 'row',
    gap: 6,
  },
  summaryDot: {
    fontFamily: fonts.body,
    fontSize: 15,
    lineHeight: 22,
    color: colors.cinnabar,
  },
  summaryText: {
    flex: 1,
    color: colors.ink,
    fontSize: 14,
    lineHeight: 22,
  },
});
