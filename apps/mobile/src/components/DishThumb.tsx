/**
 * 菜品缩略图（v1.8 图文菜单的基础件）。
 *
 * 两种形态，绝不留白块：
 *  - 有封面图 → 圆角 `<Image>` 实拍图；
 *  - 没封面图 → 「新中式瓷盘 + 菜名首字」占位（和菜库卡片同一套笔感）。
 *
 * 加载失败也回落到占位：远端图片 404 / 断网时露出一个灰框比露出首字更难看。
 */
import { useState } from 'react';
import { Image, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { dishInitial } from '../services/dish-image';
import { colors, fonts, hairline } from '../theme/tokens';

export interface DishThumbProps {
  /** 菜名：无图时取首字做占位 */
  name: string;
  /** 已解析成绝对地址的封面图 */
  uri?: string | null;
  /** 边长（正方形），默认 52 */
  size?: number;
  /** 圆角，默认按边长自适应 */
  radius?: number;
  style?: StyleProp<ViewStyle>;
}

export function DishThumb({ name, uri, size = 52, radius, style }: DishThumbProps) {
  const [failed, setFailed] = useState(false);
  const corner = radius ?? Math.max(10, Math.round(size * 0.22));
  const showImage = Boolean(uri) && !failed;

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
        <View style={styles.plateWrap}>
          {/* 瓷盘留白：一圈细描边 + 居首字，像一张手写菜单 */}
          <View
            style={[
              styles.plate,
              {
                width: size * 0.74,
                height: size * 0.74,
                borderRadius: (size * 0.74) / 2,
              },
            ]}
          />
          <Text style={[styles.char, { fontSize: Math.round(size * 0.4) }]} numberOfLines={1}>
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
  plateWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  plate: {
    position: 'absolute',
    borderWidth: 1,
    borderColor: colors.line,
  },
  char: {
    fontFamily: fonts.brand,
    color: colors.ink,
    opacity: 0.82,
    fontWeight: '700',
  },
});

export default DishThumb;
