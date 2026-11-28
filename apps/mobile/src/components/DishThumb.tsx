/**
 * 菜品缩略图（v3.0 宣纸方印字笺）：
 *  - 有封面图 → 端方温角实拍图；
 *  - 无封面图 → 「生宣方印 + 极细内框 + 宋体首字」名牌，呼应品牌 Logo 书法气韵，
 *    取代乏味的灰圆盘占位。
 */
import { useState } from 'react';
import { Image, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { dishInitial } from '../services/dish-image';
import { colors, fonts, hairline, radius as themeRadius } from '../theme/tokens';

export interface DishThumbProps {
  /** 菜名：无图时取首字做占位 */
  name: string;
  /** 已解析成绝对地址的封面图 */
  uri?: string | null;
  /** 边长（正方形），默认 52 */
  size?: number;
  /** 圆角，默认 8pt 端方温角 */
  radius?: number;
  style?: StyleProp<ViewStyle>;
}

export function DishThumb({ name, uri, size = 52, radius, style }: DishThumbProps) {
  const [failed, setFailed] = useState(false);
  const corner = radius ?? themeRadius.sm;
  const showImage = Boolean(uri) && !failed;
  const inset = size >= 56 ? 5 : 4;

  return (
    <View
      style={[
        styles.root,
        { width: size, height: size, borderRadius: corner },
        style,
      ]}
    >
      {showImage ? (
        <Image
          source={{ uri: uri ?? '' }}
          style={[styles.image, { borderRadius: corner }]}
          resizeMode="cover"
          onError={() => setFailed(true)}
          accessible
          accessibilityLabel={`${name}的图片`}
        />
      ) : (
        <View style={styles.sealWrap}>
          <View
            style={[
              styles.innerFrame,
              {
                top: inset,
                right: inset,
                bottom: inset,
                left: inset,
                borderRadius: Math.max(2, corner - 3),
              },
            ]}
          />
          <Text style={[styles.char, { fontSize: Math.round(size * 0.42) }]} numberOfLines={1}>
            {dishInitial(name)}
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    overflow: 'hidden',
    backgroundColor: colors.bgSunken,
    borderWidth: hairline,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  sealWrap: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg,
  },
  innerFrame: {
    position: 'absolute',
    borderWidth: hairline,
    borderColor: colors.lineStrong,
    opacity: 0.75,
  },
  char: {
    fontFamily: fonts.brand,
    color: colors.ink,
    fontWeight: '700',
  },
});

export default DishThumb;
