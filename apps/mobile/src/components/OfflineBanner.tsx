/**
 * 断网横幅（§7）：顶部米黄横幅「网络不太好，正在重试…」，数据继续用本地缓存。
 * 非阻断式：绝不弹全屏遮罩，家人正在点菜时不该被抢走焦点。
 */
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WifiOff } from 'lucide-react-native';

import { colors, fonts, hairline, space } from '../theme/tokens';

export interface OfflineBannerProps {
  visible: boolean;
  message?: string;
}

export function OfflineBanner({
  visible,
  message = '网络不太好，正在重试…',
}: OfflineBannerProps) {
  const insets = useSafeAreaInsets();

  if (!visible) {
    return null;
  }

  return (
    <View
      style={[styles.root, { paddingTop: Math.max(insets.top + 4, 7) }]}
      accessibilityRole="alert"
    >
      <WifiOff size={14} strokeWidth={1.85} color={colors.amber} />
      <Text style={styles.text} numberOfLines={2}>
        {message}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    backgroundColor: colors.amberWash,
    borderBottomWidth: hairline,
    borderBottomColor: colors.amberLine,
    paddingHorizontal: space.md,
    paddingBottom: 7,
  },
  text: {
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 17,
    color: colors.inkSoft,
  },
});

export default OfflineBanner;