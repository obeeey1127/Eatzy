/**
 * 出锅实拍浮层（v2.4 Wave B O26–O29）。
 *
 * **一个 `BottomSheet`，两种模式**（`UPLOAD` / `VIEW`），绝不 Modal 套 Modal：
 *  - `UPLOAD`：拍照 / 相册 → 预览（可换一张）→ 可选关联本餐菜品 → 可选配文 → 提交；
 *  - `VIEW`：大图 + 上传者 + 关联菜品 + 配文 + 时间，多张可左右切换，
 *    底部按权限给「设为菜品封面」「删除照片」（全部真实 44pt 热区）。
 *
 * 谁可以删 / 设封面：上传者本人或当前大厨（服务端 E4024 的同一口径）。
 * 页面只负责决定「开不开、开哪个模式」，模式内的所有状态都在这里收口。
 *
 * v2.4 终审 P0-2：上传表单被抽成**无 Modal** 的 `MealPhotoUploadBody`。
 * 做菜页出餐后要串三步（心愿菜收库 → 出餐完成提示 → 拍一张成品照），
 * 三步各自挂一个 `<BottomSheet>`（RN `<Modal>`）在 iOS 上必然翻车：
 * UIKit 不允许同一 tick 里 dismiss 一个 Modal 又 present 另一个，第二个会被直接丢掉，
 * 于是「点拍一张」看起来毫无反应、整页卡在第一个浮层的残影上。
 * 现在表单主体可复用，做菜页把三步塞进**同一个** `<BottomSheet>` 切换内部视图，
 * 零 dismiss + present，iOS 100% 免疫。`MealPhotoSheet` 自己继续复用同一份表单。
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Camera, Image as ImageIcon, UtensilsCrossed } from 'lucide-react-native';
import { MEAL_SLOT_LIMITS, type MealPhoto, type MealType } from '@eatzy/shared';

import { confirmDestructive } from '../services/confirm';
import { pickCompressedImage } from '../services/image-picker';
import { canManageMealPhoto } from '../services/meal-photo';
import { mealSlotLabel } from '../services/mock-data';
import { selectFamilyMealPhotos, selectMyRole, useAppStore } from '../store/useAppStore';
import { colors, fonts, hairline, radius, space, touch, typography } from '../theme/tokens';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';
import { MealPhotoImage } from './MealPhotoStrip';

export type MealPhotoSheetMode = 'UPLOAD' | 'VIEW';

export interface MealPhotoCandidateDish {
  id: string;
  name: string;
}

/**
 * 「打开哪一张 / 拍哪一餐」的最小描述。
 *
 * 页面只持有一个 `MealPhotoSheetTarget | null`，就能保证整页同一时刻只有一个
 * `BottomSheet`（记录页的「照这顿点」、厨房的「餐次计划」都与它互斥）。
 */
export interface MealPhotoSheetTarget {
  mode: MealPhotoSheetMode;
  mealDate: string;
  mealType: MealType;
  /** VIEW 的起点照片；UPLOAD 不用 */
  photoId?: string;
  /** UPLOAD 可关联的本餐菜品（外出餐次不给） */
  dishes?: readonly MealPhotoCandidateDish[];
}

export interface MealPhotoSheetProps {
  visible: boolean;
  mode: MealPhotoSheetMode;
  onClose: () => void;
  mealDate: string;
  mealType: MealType;
  /**
   * UPLOAD 模式可关联的菜品（本餐非驳回明细）。
   * 外出餐次没有菜可关联：页面传空数组或不传，关联区整块不渲染（不是显示一个空列表）。
   */
  dishes?: readonly MealPhotoCandidateDish[];
  /** VIEW 模式的起点照片（点哪张缩略图就看哪张） */
  initialPhotoId?: string | null;
  /** 上传成功后的回调：做菜页用它「拍完自动回厨房」 */
  onUploaded?: () => void;
}

function formatPhotoTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export interface MealPhotoUploadBodyProps {
  mealDate: string;
  mealType: MealType;
  /** 可关联的本餐菜品；空数组 = 这一餐没有菜可关联（外出 / 心愿菜），整块不渲染 */
  dishes?: readonly MealPhotoCandidateDish[];
  /** 照片已进餐桌日记：父级决定「关浮层 / 进下一步」 */
  onUploaded?: () => void;
  /** 底部「先不拍」：父级决定「关浮层 / 回看板」 */
  onDismiss?: () => void;
  /**
   * 换一个值即重置草稿。为什么需要：做菜页把三个步骤塞进同一个 Modal，
   * 从「出餐完成提示」切到「拍一张」时组件可能还是同一个实例，
   * 上一次取消掉的选图 / 配文不该静默粘到这一次。
   */
  resetKey?: string | number | boolean;
}

/**
 * 无 Modal 的上传表单（P0-2 抽出来的可复用主体）。
 *
 * 它自带「收进餐桌日记 / 先不拍」两颗按钮，而不是把按钮留在 `BottomSheet.footer`：
 * 这样调用方（`MealPhotoSheet` 与做菜页的步骤机）都不必为了 footer 反控表单内部状态，
 * 表单成为真正自洽的一块。
 */
export function MealPhotoUploadBody({
  mealDate,
  mealType,
  dishes,
  onUploaded,
  onDismiss,
  resetKey,
}: MealPhotoUploadBodyProps) {
  const familyPhotos = useAppStore((state) => selectFamilyMealPhotos(state, state.activeFamilyId));
  const uploadMealPhoto = useAppStore((state) => state.uploadMealPhoto);
  const showToast = useAppStore((state) => state.showToast);

  const slotPhotos = useMemo(
    () =>
      familyPhotos.filter(
        (photo) => photo.mealDate === mealDate && photo.mealType === mealType,
      ),
    [familyPhotos, mealDate, mealType],
  );

  const [picked, setPicked] = useState<{ uri: string; mimeType: string } | null>(null);
  const [dishId, setDishId] = useState<string | null>(null);
  const [caption, setCaption] = useState('');
  const [busy, setBusy] = useState(false);

  const limit = MEAL_SLOT_LIMITS.mealPhotosPerSlot;
  const captionMax = MEAL_SLOT_LIMITS.mealPhotoCaptionMax;
  const full = slotPhotos.length >= limit;
  const dishCandidates = dishes ?? [];
  const canLinkDish = dishCandidates.length > 0 && !full;

  // 每次重新打开（resetKey 变化）都清空草稿
  useEffect(() => {
    setPicked(null);
    setDishId(null);
    setCaption('');
    setBusy(false);
  }, [resetKey]);

  /**
   * P3-11：相册 / 相机是异步的原生调用，双击会拉起两次，第二次的返回会把
   * 第一次选好的图覆盖掉（或让用户在相册里连开两层）。`picking` 与 `busy` 分开：
   * `busy` 是提交中，`picking` 是选图中，两者都会屏蔽重复点击。
   */
  const [picking, setPicking] = useState(false);

  const pick = async (target: 'camera' | 'library') => {
    if (busy || picking) {
      return;
    }
    setPicking(true);
    try {
      const result = await pickCompressedImage(target, { maxEdge: 1600, compress: 0.7 });
      if (result.status === 'cancelled') {
        return;
      }
      if (result.status === 'denied') {
        showToast(
          result.target === 'camera'
            ? '相机权限没给，可以在系统设置里打开，或直接从相册选'
            : '相册权限没给，可以在系统设置里打开',
          'warn',
        );
        return;
      }
      if (result.status === 'failed') {
        showToast('图片处理没成功，换一张试试', 'warn');
        return;
      }
      setPicked({ uri: result.uri, mimeType: result.mimeType });
    } finally {
      setPicking(false);
    }
  };

  const submitUpload = async () => {
    if (busy) {
      return;
    }
    if (!picked) {
      showToast('先拍一张或从相册选一张', 'warn');
      return;
    }
    /**
     * 满 6 张的拦截放在本地：服务端会回 E4022，但用户已经选完图才被打回更糟。
     * 计数用「当前槽位照片数」，与 store / 服务端的口径完全一致。
     */
    if (full) {
      showToast(`每餐次最多 ${limit} 张实拍照片`, 'warn');
      return;
    }
    setBusy(true);
    const result = await uploadMealPhoto({
      uri: picked.uri,
      mimeType: picked.mimeType,
      mealDate,
      mealType,
      dishId: canLinkDish ? dishId : null,
      caption: caption.trim().length > 0 ? caption.trim() : null,
    });
    setBusy(false);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    onUploaded?.();
  };

  /**
   * P3-6：满 6 张时不再给选图区与提交按钮，只留一句只读说明。
   * 以前的写法是「按钮变灰 + 副标题解释」，用户仍会点一下、仍会进相册选完图、
   * 然后才在提交时被打回——把选择入口收掉，是唯一不浪费用户动作的做法。
   */
  if (full) {
    return (
      <>
        <Text style={[typography.caption, styles.hint]}>
          这一餐已记满 {limit} 张，先删一张再补拍。
        </Text>
        <Button label="知道了" variant="ghost" size="sm" onPress={onDismiss} />
      </>
    );
  }

  return (
    <>
      {picked ? (
        <View style={styles.previewWrap}>
          <MealPhotoImage
            uri={picked.uri}
            style={styles.preview}
            accessibilityLabel="刚选好的实拍照片预览"
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="换一张照片"
            disabled={picking}
            onPress={() => {
              void pick('library');
            }}
            style={({ pressed }) => [
              styles.pill,
              pressed || picking ? styles.pillPressed : null,
            ]}
          >
            <Text style={styles.pillText}>{picking ? '打开相册…' : '换一张'}</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.pickRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="调用相机拍一张"
            disabled={picking}
            onPress={() => {
              void pick('camera');
            }}
            style={({ pressed }) => [
              styles.pickButton,
              styles.pickPrimary,
              pressed || picking ? styles.pickPressed : null,
            ]}
          >
            <Camera size={16} strokeWidth={1.75} color={colors.cinnabar} />
            <Text style={styles.pickPrimaryText}>拍一张</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="从相册选择"
            disabled={picking}
            onPress={() => {
              void pick('library');
            }}
            style={({ pressed }) => [
              styles.pickButton,
              pressed || picking ? styles.pickPressed : null,
            ]}
          >
            <ImageIcon size={16} strokeWidth={1.75} color={colors.inkSoft} />
            <Text style={styles.pickText}>从相册选</Text>
          </Pressable>
        </View>
      )}

      {canLinkDish ? (
        <View style={styles.field}>
          <Text style={[typography.caption, styles.fieldLabel]}>
            关联一道菜（可选，设封面要用）
          </Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            {dishCandidates.map((dish) => {
              const selected = dishId === dish.id;
              return (
                <Pressable
                  key={dish.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={`${selected ? '取消关联' : '关联'}${dish.name}`}
                  onPress={() => setDishId(selected ? null : dish.id)}
                  style={({ pressed }) => [
                    styles.chip,
                    selected ? styles.chipActive : null,
                    pressed ? styles.chipPressed : null,
                  ]}
                >
                  <Text
                    style={[styles.chipText, selected ? styles.chipTextActive : null]}
                    numberOfLines={1}
                  >
                    {dish.name}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      <View style={styles.field}>
        <Text style={[typography.caption, styles.fieldLabel]}>配一句话（可选）</Text>
        <TextInput
          value={caption}
          onChangeText={setCaption}
          placeholder="比如：今晚的红烧肉太香了"
          placeholderTextColor={colors.inkMuted}
          maxLength={captionMax}
          multiline
          style={styles.input}
        />
        <Text style={[typography.caption, styles.counter]}>
          {caption.length}/{captionMax}
        </Text>
      </View>

      <Button
        label="收进餐桌日记"
        size="lg"
        fullWidth
        loading={busy}
        disabled={!picked || busy || picking}
        onPress={() => {
          void submitUpload();
        }}
      />
      <Button label="先不拍" variant="ghost" size="sm" onPress={onDismiss} />
    </>
  );
}

export function MealPhotoSheet({
  visible,
  mode,
  onClose,
  mealDate,
  mealType,
  dishes,
  initialPhotoId,
  onUploaded,
}: MealPhotoSheetProps) {
  const familyPhotos = useAppStore((state) => selectFamilyMealPhotos(state, state.activeFamilyId));
  const allDishes = useAppStore((state) => state.dishesByFamily[state.activeFamilyId ?? '']);
  const userId = useAppStore((state) => state.user?.id ?? null);
  const isChef = useAppStore(selectMyRole) === 'CHEF';
  const deleteMealPhoto = useAppStore((state) => state.deleteMealPhoto);
  const setMealPhotoAsDishCover = useAppStore((state) => state.setMealPhotoAsDishCover);
  const showToast = useAppStore((state) => state.showToast);

  const slotPhotos = useMemo(
    () =>
      familyPhotos.filter(
        (photo) => photo.mealDate === mealDate && photo.mealType === mealType,
      ),
    [familyPhotos, mealDate, mealType],
  );

  /** 该菜品是否还在菜库（不在 = 已被删除，标签要如实说「原菜品已删除」） */
  const dishExists = (dishId: string | null): boolean =>
    dishId !== null && (allDishes ?? []).some((dish) => dish.id === dishId);

  // ---------------------------------------------------------------- VIEW 状态
  const [index, setIndex] = useState(0);
  const [viewBusy, setViewBusy] = useState<'cover' | 'delete' | null>(null);

  const limit = MEAL_SLOT_LIMITS.mealPhotosPerSlot;
  const full = slotPhotos.length >= limit;

  // 每次打开都清掉 VIEW 的忙碌态，避免上一次的「删除中…」粘过来
  useEffect(() => {
    if (!visible) {
      return;
    }
    setViewBusy(null);
  }, [visible, mode]);

  // VIEW：把起点照片对到索引上（外部换了点的那张就跟着换）
  useEffect(() => {
    if (!visible || mode !== 'VIEW') {
      return;
    }
    if (!initialPhotoId) {
      setIndex(0);
      return;
    }
    const found = slotPhotos.findIndex((photo) => photo.id === initialPhotoId);
    setIndex(found >= 0 ? found : 0);
    // slotPhotos 故意不进依赖：删掉一张后数组会变，但用户当前看的位置由删除逻辑自己校正
  }, [visible, mode, initialPhotoId]);

  const current: MealPhoto | null = slotPhotos[index] ?? slotPhotos[0] ?? null;

  const submitCover = async (photo: MealPhoto) => {
    if (viewBusy) {
      return;
    }
    setViewBusy('cover');
    const result = await setMealPhotoAsDishCover(photo.id);
    setViewBusy(null);
    if (!result.ok) {
      showToast(result.message, 'warn');
    }
    // 成功 Toast 由 store 统一弹（「已设为菜品新封面」），这里不再重复
  };

  const confirmDelete = async (photo: MealPhoto) => {
    if (viewBusy) {
      return;
    }
    const confirmed = await confirmDestructive({
      title: '删除这张照片？',
      message: '删除后这张餐桌实拍会从家庭餐桌日记里消失，且不会自动恢复。',
      confirmLabel: '删除照片',
      cancelLabel: '留着',
    });
    if (!confirmed) {
      return;
    }
    const remaining = slotPhotos.filter((item) => item.id !== photo.id);
    setViewBusy('delete');
    const result = await deleteMealPhoto(photo.id);
    setViewBusy(null);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    if (remaining.length === 0) {
      onClose();
      return;
    }
    setIndex(Math.min(index, remaining.length - 1));
  };

  const title = mode === 'UPLOAD' ? '拍一张出锅实拍' : '餐桌日记';
  const subtitle =
    mode === 'UPLOAD'
      ? full
        ? `这一餐已经记满 ${limit} 张，先删一张再传`
        : `${mealSlotLabel(mealDate, mealType)}，还能再记 ${limit - slotPhotos.length} 张`
      : `${mealSlotLabel(mealDate, mealType)}，${
          slotPhotos.length > 1 ? `${slotPhotos.length} 张可切换` : '家里这一餐的实拍'
        }`;

  return (
    <BottomSheet visible={visible} onClose={onClose} title={title} subtitle={subtitle}>
      {mode === 'UPLOAD' ? (
        <MealPhotoUploadBody
          mealDate={mealDate}
          mealType={mealType}
          dishes={dishes}
          resetKey={`${mealDate}|${mealType}|${visible}`}
          onUploaded={() => {
            onUploaded?.();
            onClose();
          }}
          onDismiss={onClose}
        />
      ) : current ? (
        <>
          <MealPhotoImage
            uri={current.coverUrl}
            style={styles.hero}
            accessibilityLabel={`${current.uploaderNickname}拍的餐桌实拍`}
          />

          {slotPhotos.length > 1 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.thumbs}
            >
              {slotPhotos.map((photo, i) => (
                <Pressable
                  key={photo.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: i === index }}
                  accessibilityLabel={`看第 ${i + 1} 张照片`}
                  onPress={() => setIndex(i)}
                  style={[
                    styles.thumb,
                    i === index ? styles.thumbActive : null,
                  ]}
                >
                  <MealPhotoImage uri={photo.thumbUrl} style={styles.thumbImage} />
                </Pressable>
              ))}
            </ScrollView>
          ) : null}

          <View style={styles.metaRow}>
            <Text style={styles.metaName}>{current.uploaderNickname}</Text>
            {current.dishId ? (
              <View style={styles.dishTagRow}>
                <UtensilsCrossed size={13} strokeWidth={1.75} color={colors.cinnabar} />
                <Text style={[typography.caption, styles.dishTag]} numberOfLines={1}>
                  {/* 菜被删除后仍要如实说明，而不是留一个空白标签或直接报错 */}
                  {dishExists(current.dishId) ? current.dishName ?? '这道菜' : '原菜品已删除'}
                </Text>
              </View>
            ) : null}
            <Text style={[typography.caption, styles.time]}>
              {formatPhotoTime(current.createdAt)}
            </Text>
          </View>

          {current.caption ? (
            <Text style={styles.caption}>{current.caption}</Text>
          ) : null}

          {canManageMealPhoto(current, userId, isChef) ? (
            <View style={styles.actionRow}>
              {current.dishId && dishExists(current.dishId) ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="把这张照片设为菜品封面"
                  disabled={viewBusy !== null}
                  onPress={() => {
                    void submitCover(current);
                  }}
                  style={({ pressed }) => [
                    styles.actionPill,
                    pressed || viewBusy !== null ? styles.pillPressed : null,
                  ]}
                >
                  <Text style={styles.actionText}>
                    {viewBusy === 'cover' ? '设置中…' : '设为菜品封面'}
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="删除这张照片"
                disabled={viewBusy !== null}
                onPress={() => {
                  void confirmDelete(current);
                }}
                style={({ pressed }) => [
                  styles.actionPill,
                  styles.dangerPill,
                  pressed || viewBusy !== null ? styles.pillPressed : null,
                ]}
              >
                <Text style={[styles.actionText, styles.dangerText]}>
                  {viewBusy === 'delete' ? '删除中…' : '删除照片'}
                </Text>
              </Pressable>
            </View>
          ) : (
            <Text style={[typography.caption, styles.hint]}>
              只有上传者或大厨可以删除 / 设为菜品封面
            </Text>
          )}

        </>
      ) : (
        <Text style={[typography.caption, styles.hint]}>这一餐还没有照片。</Text>
      )}
    </BottomSheet>
  );
}

const THUMB_SIZE = 56;

const styles = StyleSheet.create({
  pickRow: {
    flexDirection: 'row',
    gap: space.xs,
  },
  pickButton: {
    // 真实 44pt：浮层里也是按钮，同样不能靠 hitSlop
    minHeight: touch.min + 8,
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    borderRadius: radius.control,
    backgroundColor: colors.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickPrimary: {
    backgroundColor: colors.cinnabarWash,
    borderWidth: hairline,
    borderColor: colors.cinnabarLine,
  },
  pickPressed: {
    opacity: 0.8,
  },
  pickPrimaryText: {
    fontFamily: fonts.body,
    fontSize: 15,
    fontWeight: '700',
    color: colors.cinnabar,
  },
  pickText: {
    fontFamily: fonts.body,
    fontSize: 15,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  previewWrap: {
    gap: space.xs,
  },
  preview: {
    width: '100%',
    height: 200,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: colors.bgSunken,
  },
  pill: {
    minHeight: touch.min,
    alignSelf: 'flex-start',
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
  field: {
    gap: 4,
  },
  fieldLabel: {
    color: colors.inkSoft,
  },
  chipRow: {
    flexDirection: 'row',
    gap: space.xs,
    paddingVertical: 2,
  },
  chip: {
    minHeight: touch.min,
    paddingHorizontal: space.sm,
    borderRadius: radius.sm,
    backgroundColor: colors.bgSunken,
    justifyContent: 'center',
  },
  chipActive: {
    borderWidth: hairline,
    borderColor: colors.cinnabarLine,
    backgroundColor: colors.cinnabarWash,
  },
  chipPressed: {
    opacity: 0.8,
  },
  chipText: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  chipTextActive: {
    color: colors.cinnabar,
  },
  input: {
    fontFamily: fonts.body,
    fontSize: 16,
    lineHeight: 22,
    color: colors.ink,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.control,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    minHeight: 72,
    textAlignVertical: 'top',
  },
  counter: {
    alignSelf: 'flex-end',
    fontFamily: fonts.num,
    fontVariant: ['tabular-nums'],
    color: colors.inkMuted,
  },
  hero: {
    width: '100%',
    height: 240,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: colors.bgSunken,
  },
  thumbs: {
    flexDirection: 'row',
    gap: space.xs,
    paddingVertical: 2,
  },
  thumb: {
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: radius.sm,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'transparent',
    backgroundColor: colors.bgSunken,
  },
  thumbActive: {
    borderColor: colors.cinnabar,
  },
  thumbImage: {
    width: '100%',
    height: '100%',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    flexWrap: 'wrap',
  },
  metaName: {
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '700',
    color: colors.ink,
  },
  dishTagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 1,
  },
  dishTag: {
    color: colors.cinnabar,
    flexShrink: 1,
  },
  time: {
    marginLeft: 'auto',
    fontFamily: fonts.num,
    fontVariant: ['tabular-nums'],
    color: colors.inkMuted,
  },
  caption: {
    fontFamily: fonts.body,
    fontSize: 15,
    lineHeight: 22,
    color: colors.inkSoft,
  },
  actionRow: {
    flexDirection: 'row',
    gap: space.xs,
    paddingTop: space.xxs,
  },
  actionPill: {
    minHeight: touch.min,
    paddingHorizontal: space.md,
    borderRadius: radius.control,
    backgroundColor: colors.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dangerPill: {
    borderWidth: hairline,
    borderColor: colors.cinnabarLine,
    backgroundColor: colors.cinnabarWash,
  },
  actionText: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  dangerText: {
    color: colors.cinnabar,
  },
  hint: {
    color: colors.inkMuted,
  },
});

export default MealPhotoSheet;
