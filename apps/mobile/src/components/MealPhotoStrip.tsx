/**
 * 餐桌实拍缩略条（v2.4 Wave B）—— 卡片底部那一行「相册 + 📷 拍一张」。
 *
 * 三条硬约束（docs/07 §5.2）：
 *  1) **零冗余**：既没照片又不让拍时 `return null`，一张卡片都不会多出一行空白；
 *  2) **满 6 张就收入口**：上限是 `MEAL_SLOT_LIMITS.mealPhotosPerSlot`，满了只留照片不给「拍一张」，
 *     免去用户点了才收到一句「最多 6 张」；
 *  3) **单 Modal 互斥交给页面**：这里一个浮层都不挂，只通过 `onOpenPhoto` / `onRequestUpload`
 *     把「用户要看/要拍」告诉父页面，由页面统一决定开哪一个 `BottomSheet`。
 *     条因此被放在记录页、厨房看板、做菜页都能用，不会出现两个 Modal 抢屏幕。
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ImageStyle,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Camera, UtensilsCrossed } from 'lucide-react-native';
import { MEAL_SLOT_LIMITS, type MealPhoto, type MealType } from '@eatzy/shared';

import { useTodayCalendarDate } from '../hooks/useTodayCalendarDate';
import { resolveImageUrl } from '../services/remote';
import { selectFamilyMealPhotos, useAppStore } from '../store/useAppStore';
import { colors, fonts, hairline, radius, space, touch } from '../theme/tokens';

/**
 * 已经是「能直接交给 `<Image>`」的地址形态。
 * `blob:` 必须列进来：Web 端选图后拿到的是 `blob:http://localhost:8081/...`，
 * 它长得像一个 URL 但不是，拼上 API origin 立刻裂图。
 */
const LOADABLE_URI = /^(data:|file:|content:|blob:|https?:)/i;

/**
 * 缩略图的最后一道保险（P1-1）。
 *
 * 开发态服务端会下发 `/uploads/...` 相对路径：这个地址来自三个入口
 * （HTTP 列表、WS 推送、本地持久化缓存），不可能每一处都记得归一，
 * 索性在渲染点再兜一次——三档地址（原图 / 封面 / 缩略）都用它。
 */
function resolvePhotoUri(uri: string): string {
  const trimmed = uri.trim();
  if (trimmed.length === 0 || LOADABLE_URI.test(trimmed)) {
    return trimmed;
  }
  return resolveImageUrl(trimmed) ?? trimmed;
}

/**
 * 相册图片：加载失败（Mock 的本地 URI 被系统清了缓存 / 真机弱网 404）时
 * 回落到「🍽 占位」而不是一块空白，和 `DishThumb` 是同一套兜底思路。
 */
export function MealPhotoImage({
  uri,
  style,
  placeholderLabel = '照片加载失败',
  accessibilityLabel,
}: {
  uri: string;
  style?: StyleProp<ImageStyle>;
  placeholderLabel?: string;
  accessibilityLabel?: string;
}) {
  const resolvedUri = resolvePhotoUri(uri);
  const [failed, setFailed] = useState(false);

  /**
   * P2-2：同一个 `MealPhotoImage` 会被复用着换图（缩略条位置固定、点第 2 张只换 uri）。
   * 没有这句复位的话，第 1 张失败一次之后，后面所有图都只显示「照片加载失败」占位。
   */
  useEffect(() => {
    setFailed(false);
  }, [resolvedUri]);

  if (failed) {
    return (
      <View style={[styles.fallback, style as StyleProp<ViewStyle>]}>
        <UtensilsCrossed size={18} strokeWidth={1.75} color={colors.inkMuted} />
        <Text style={styles.fallbackCaption} numberOfLines={1}>
          {placeholderLabel}
        </Text>
      </View>
    );
  }
  return (
    <Image
      source={{ uri: resolvedUri }}
      style={[styles.image, style]}
      resizeMode="cover"
      onError={() => setFailed(true)}
      accessible
      accessibilityLabel={accessibilityLabel ?? '餐桌实拍照片'}
    />
  );
}

export interface MealPhotoStripProps {
  mealDate: string;
  mealType: MealType;
  /** 是否允许补传：历史日期 / 已完成出餐 / 外出聚餐都能补，进行中的餐次由页面给 false */
  canUpload: boolean;
  /** 点缩略图 → 让页面打开大图浮层 */
  onOpenPhoto: (photoId: string) => void;
  /** 点「📷 拍一张」→ 让页面打开上传浮层 */
  onRequestUpload: () => void;
  /**
   * 是否自带一条顶部发丝分隔线（P3-1）。
   *
   * 为什么放在这里而不是父卡片：父卡片用
   * `{children ? <View style={divider}>{children}</View> : null}` 判断是不准的——
   * `children` 是一个 React 元素，它内部 `return null` 时父卡片依然认为「有内容」，
   * 于是外出卡底部多出一条无内容的空分隔线。分隔线跟着本组件一起 `return null`，
   * 才能真正做到「没照片也不让拍 = 零噪点」。
   */
  withTopDivider?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function MealPhotoStrip({
  mealDate,
  mealType,
  canUpload,
  onOpenPhoto,
  onRequestUpload,
  withTopDivider = false,
  style,
}: MealPhotoStripProps) {
  // 只订阅「这一个家庭的照片数组」：引用稳定，槽位过滤放到 useMemo，避免每次渲染新数组
  const familyPhotos = useAppStore((state) =>
    selectFamilyMealPhotos(state, state.activeFamilyId),
  );
  const photos = useMemo(
    () =>
      familyPhotos.filter(
        (photo) => photo.mealDate === mealDate && photo.mealType === mealType,
      ),
    [familyPhotos, mealDate, mealType],
  );

  // 未来日期不能提前拍（服务端同样回 E4025）：入口直接不出现，别让用户点了才被打回
  const today = useTodayCalendarDate();
  const limit = MEAL_SLOT_LIMITS.mealPhotosPerSlot;
  const canAdd = canUpload && mealDate <= today && photos.length < limit;
  // 零噪点：没有照片、也不让拍，就什么都不占
  if (photos.length === 0 && !canAdd) {
    return null;
  }

  return (
    <View style={[styles.strip, withTopDivider ? styles.stripDivider : null, style]}>
      {photos.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.thumbs}
        >
          {photos.map((photo: MealPhoto) => (
            <Pressable
              key={photo.id}
              accessibilityRole="button"
              accessibilityLabel={`查看${photo.uploaderNickname}拍的这张餐桌实拍`}
              onPress={() => onOpenPhoto(photo.id)}
              style={({ pressed }) => [styles.thumb, pressed ? styles.thumbPressed : null]}
            >
              <MealPhotoImage uri={photo.thumbUrl} style={styles.thumbImage} />
            </Pressable>
          ))}
        </ScrollView>
      ) : null}

      {canAdd ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="拍一张出锅实拍"
          onPress={onRequestUpload}
          style={({ pressed }) => [styles.pill, pressed ? styles.pillPressed : null]}
        >
          <Camera size={15} strokeWidth={1.75} color={colors.inkSoft} />
          <Text style={styles.pillText}>拍一张</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const THUMB_SIZE = 68;

const styles = StyleSheet.create({
  strip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  /** 属于照片区自己的分隔线：本组件返回 null 时它会一起消失（P3-1） */
  stripDivider: {
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.xs,
    marginTop: space.xxs,
  },
  thumbs: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingRight: space.xxs,
  },
  thumb: {
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: radius.sm,
    overflow: 'hidden',
    backgroundColor: colors.bgSunken,
  },
  thumbPressed: {
    opacity: 0.72,
  },
  thumbImage: {
    width: '100%',
    height: '100%',
  },
  /**
   * 「拍一张」按钮：真实 44pt 热区（不靠 hitSlop——父卡片有 padding，
   * 外扩的命中区会被裁掉，这正是文档 §5.2 点名的那条）。
   */
  pill: {
    minHeight: touch.min,
    minWidth: 96,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: space.sm,
    borderRadius: radius.control,
    backgroundColor: colors.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillPressed: {
    backgroundColor: colors.bgPressed,
  },
  pillText: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  image: {
    width: '100%',
    height: '100%',
  },
  fallback: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: colors.bgSunken,
  },
  fallbackCaption: {
    fontFamily: fonts.body,
    fontSize: 10,
    color: colors.inkMuted,
    paddingHorizontal: 4,
  },
});

export default MealPhotoStrip;
