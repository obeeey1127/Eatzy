/**
 * P22 厨房烹饪视图（严格按 docs/02 §6.4 厨房模式规范实现）。
 *
 * 这里的每个尺寸都是「灶台前看得清、手上有油也不会点错」换来的：
 *  - 屏幕常亮（expo-keep-awake）+ 顶部「☀ 屏幕常亮」徽标，让人知道屏幕不会自己黑；
 *  - 禁用手势返回，左上角自定义返回必须二次确认；安卓物理返回键同样拦截；
 *  - 正文 22pt / 行高 34，配料每行 28pt 勾选框，底部按钮 56pt；
 *  - 历史踩坑置顶朱砂警示框，做法笔记 + 一键跳外部教学视频；
 *  - 「这道完成」→ P22-1 快捷复盘（可跳过）→ 复盘追加进时间线并刷新置顶心得。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useKeepAwake } from 'expo-keep-awake';
import {
  Alert,
  BackHandler,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  EXTERNAL_LINK_PLATFORM_LABELS,
  type DishDetail,
  type OrderItem,
} from '@eatzy/shared';

import { BottomSheet, Button, Card, EmptyState } from '../../../src/components';
import { mealSlotLabel } from '../../../src/services/mock-data';
import { selectOrderById, useAppStore } from '../../../src/store/useAppStore';
import {
  colors,
  fonts,
  hairline,
  kitchen,
  kitchenTypography,
  radius,
  space,
} from '../../../src/theme/tokens';

function formatClock(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60)
    .toString()
    .padStart(2, '0');
  const seconds = (totalSeconds % 60).toString().padStart(2, '0');
  return `${minutes}:${seconds}`;
}

function formatAmount(amount: number | null, unit: string | null): string {
  if (amount === null) {
    return unit ?? '适量';
  }
  const pretty = Number.isInteger(amount)
    ? String(amount)
    : String(Math.round(amount * 100) / 100);
  return unit ? `${pretty} ${unit}` : pretty;
}

export default function KitchenCookScreen() {
  // §6.4：厨房模式屏幕常亮
  useKeepAwake();

  const router = useRouter();
  const params = useLocalSearchParams<{ orderId?: string }>();
  const orderId = params.orderId ?? '';

  const order = useAppStore((state) => selectOrderById(state, orderId));
  const dishDetails = useAppStore((state) => state.dishDetails);
  const loadDishDetail = useAppStore((state) => state.loadDishDetail);
  const loadOrderDetail = useAppStore((state) => state.loadOrderDetail);
  const createOrderReview = useAppStore((state) => state.createOrderReview);
  const completeOrder = useAppStore((state) => state.completeOrder);
  const showToast = useAppStore((state) => state.showToast);

  const [index, setIndex] = useState(0);
  const [checked, setChecked] = useState<Record<string, string[]>>({});
  const [doneItemIds, setDoneItemIds] = useState<string[]>([]);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewText, setReviewText] = useState('');
  const [saving, setSaving] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [running, setRunning] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  /** 只有「已同意 / 已微调」的菜才会进厨房，驳回的不做 */
  const cookItems = useMemo<OrderItem[]>(() => {
    if (!order) {
      return [];
    }
    return order.items.filter(
      (item) => item.status === 'CONFIRMED' || item.status === 'ADJUSTED',
    );
  }, [order]);

  const current = cookItems[index] ?? null;

  const detailById = useMemo(() => {
    const map = new Map<string, DishDetail>();
    for (const detail of dishDetails) {
      map.set(detail.id, detail);
    }
    return map;
  }, [dishDetails]);

  const currentDetail = current ? detailById.get(current.dishId) ?? null : null;

  useEffect(() => {
    void loadOrderDetail(orderId);
  }, [orderId, loadOrderDetail]);

  // 当前这道菜的详情（配料 / 做法 / 历史心得）按需拉
  useEffect(() => {
    if (current) {
      void loadDishDetail(current.dishId);
    }
  }, [current, loadDishDetail]);

  // 计时器：开始/暂停/重置
  useEffect(() => {
    if (!running) {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      return;
    }
    timerRef.current = setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [running]);

  const confirmLeave = () => {
    Alert.alert('离开厨房模式？', '计时会暂停，已勾选的配料会保留在这一页。', [
      { text: '继续做菜', style: 'cancel' },
      {
        text: '先离开',
        style: 'destructive',
        onPress: () => {
          setRunning(false);
          router.back();
        },
      },
    ]);
  };

  // 安卓物理返回键同样要二次确认，避免手上沾水误触退出
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      confirmLeave();
      return true;
    });
    return () => subscription.remove();
  });

  const currentChecked = current ? checked[current.id] ?? [] : [];

  const toggleIngredient = (ingredientId: string) => {
    if (!current) {
      return;
    }
    setChecked((state) => {
      const list = state[current.id] ?? [];
      return {
        ...state,
        [current.id]: list.includes(ingredientId)
          ? list.filter((id) => id !== ingredientId)
          : [...list, ingredientId],
      };
    });
  };

  const markDone = () => {
    if (!current) {
      return;
    }
    setDoneItemIds((state) =>
      state.includes(current.id) ? state : [...state, current.id],
    );
  };

  const finishReview = async (content: string | null) => {
    if (!current) {
      return;
    }
    if (content === null) {
      // 跳过也要把这道理标记完成：不能因为不想写字就卡住整餐
      markDone();
      setReviewOpen(false);
      setReviewText('');
      return;
    }
    setSaving(true);
    const result = await createOrderReview(orderId, current.dishId, content);
    setSaving(false);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    markDone();
    setReviewOpen(false);
    setReviewText('');
  };

  const finishMeal = async () => {
    const result = await completeOrder(orderId);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    router.replace('/(tabs)/kitchen');
  };

  if (!order || cookItems.length === 0) {
    return (
      <>
        <Stack.Screen options={{ gestureEnabled: false, headerShown: false }} />
        <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
          <EmptyState
            illustration="empty-orders"
            title="这一餐还没有可做的菜"
            description="先回厨房把家人的点单逐个点头，确认后才会进厨房模式。"
            actionLabel="回厨房看板"
            onAction={() => router.replace('/(tabs)/kitchen')}
          />
        </SafeAreaView>
      </>
    );
  }

  const allDone = doneItemIds.length >= cookItems.length;
  const ingredients = currentDetail?.ingredients ?? [];
  const pinnedTip = currentDetail?.recentReviews[0]?.content ?? currentDetail?.myNotes ?? null;
  const teachingLink = currentDetail?.externalLinks[0] ?? null;
  const reviewHistory = currentDetail?.recentReviews ?? [];

  return (
    <>
      {/* §6.4：厨房模式禁用手势返回，只走自定义按钮 */}
      <Stack.Screen options={{ gestureEnabled: false, headerShown: false }} />
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        {/* 顶部：返回 + 菜名 + 计时器 + 常亮徽标 */}
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="返回（会二次确认）"
            onPress={confirmLeave}
            hitSlop={10}
            style={styles.back}
          >
            <Text style={styles.backText}>←</Text>
          </Pressable>
          <View style={styles.headerText}>
            <Text style={styles.headerTitle} numberOfLines={1}>
              🔥 {current?.dishName ?? '这道菜'}
              {current && current.quantity > 1 ? ` ×${current.quantity}` : ''}
            </Text>
            <Text style={styles.headerMeta} numberOfLines={1}>
              {mealSlotLabel(order.mealDate, order.mealType)} · 第 {index + 1}/
              {cookItems.length} 道
            </Text>
          </View>
          <View style={styles.timerBox}>
            <Text style={styles.timerValue}>{formatClock(elapsed)}</Text>
            <View style={styles.timerButtons}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={running ? '暂停计时' : '开始计时'}
                onPress={() => setRunning((value) => !value)}
                hitSlop={8}
                style={styles.timerButton}
              >
                <Text style={styles.timerButtonText}>{running ? '⏸' : '▶'}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="重置计时"
                onPress={() => {
                  setRunning(false);
                  setElapsed(0);
                }}
                hitSlop={8}
                style={styles.timerButton}
              >
                <Text style={styles.timerButtonText}>↺</Text>
              </Pressable>
            </View>
          </View>
        </View>

        <View style={styles.awakeBar}>
          <Text style={styles.awakeText}>☀ 屏幕常亮</Text>
          <Text style={styles.awakeHint}>做菜时屏幕不会自动熄灭</Text>
        </View>

        {/* 菜品快捷切换条 */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.switcherContent}
          style={styles.switcher}
        >
          {cookItems.map((item, itemIndex) => {
            const active = itemIndex === index;
            const done = doneItemIds.includes(item.id);
            return (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setIndex(itemIndex)}
                style={[styles.switchChip, active ? styles.switchChipActive : null]}
              >
                <Text
                  style={[styles.switchText, active ? styles.switchTextActive : null]}
                  numberOfLines={1}
                >
                  {done ? '✓ ' : ''}
                  {item.dishName}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          {/* 置顶朱砂警示框：上次踩坑 */}
          {pinnedTip ? (
            <View style={styles.warnBox}>
              <Text style={styles.warnLabel}>⚠ 上次踩坑 / 历史心得</Text>
              <Text style={styles.warnBody}>{pinnedTip}</Text>
            </View>
          ) : null}

          {ingredients.length > 0 ? (
            <Card padding={space.md} style={styles.section}>
              <Text style={styles.sectionTitle}>🥩 配料（点一下打钩）</Text>
              {ingredients.map((ingredient) => {
                const isChecked = currentChecked.includes(ingredient.id);
                return (
                  <Pressable
                    key={ingredient.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: isChecked }}
                    accessibilityLabel={`${ingredient.displayName} ${formatAmount(
                      ingredient.amount,
                      ingredient.unit,
                    )}`}
                    onPress={() => toggleIngredient(ingredient.id)}
                    style={styles.ingredientRow}
                  >
                    <View
                      style={[styles.checkBox, isChecked ? styles.checkBoxDone : null]}
                    >
                      {isChecked ? <Text style={styles.checkMark}>✓</Text> : null}
                    </View>
                    <Text
                      style={[
                        kitchenTypography.body,
                        styles.ingredientName,
                        isChecked ? styles.ingredientDone : null,
                      ]}
                    >
                      {ingredient.displayName}
                    </Text>
                    <Text
                      style={[
                        kitchenTypography.body,
                        styles.ingredientAmount,
                        isChecked ? styles.ingredientDone : null,
                      ]}
                    >
                      {formatAmount(ingredient.amount, ingredient.unit)}
                    </Text>
                  </Pressable>
                );
              })}
            </Card>
          ) : null}

          <Card padding={space.md} style={styles.section}>
            <Text style={styles.sectionTitle}>👨‍🍳 做法</Text>
            <Text style={kitchenTypography.body}>
              {currentDetail?.myNotes?.trim().length
                ? currentDetail.myNotes
                : '这道菜还没写做法笔记。做完之后在复盘里写一句，下次就顺手了。'}
            </Text>
            {teachingLink ? (
              <Button
                label={`📺 看${EXTERNAL_LINK_PLATFORM_LABELS[teachingLink.platform]}教学`}
                variant="secondary"
                size="lg"
                fullWidth
                onPress={() => {
                  void Linking.openURL(teachingLink.url).catch(() =>
                    showToast('没能打开链接，可以复制到浏览器试试', 'warn'),
                  );
                }}
              />
            ) : null}
          </Card>

          {reviewHistory.length > 1 ? (
            <Card padding={space.md} style={styles.section}>
              <Text style={styles.sectionTitle}>📝 复盘时间线</Text>
              {reviewHistory.slice(1, 5).map((review) => (
                <View key={review.id} style={styles.reviewRow}>
                  <Text style={kitchenTypography.caption}>
                    {review.authorName} · {review.createdAt.slice(0, 10)}
                  </Text>
                  <Text style={kitchenTypography.body}>{review.content}</Text>
                </View>
              ))}
            </Card>
          ) : null}

          {allDone ? (
            <Card tone="moss" padding={space.md} style={styles.section}>
              <Text style={styles.doneTitle}>🎉 本餐全部做完了</Text>
              <Text style={kitchenTypography.body}>
                通知家人开饭吧。这一餐会归档到历史，复盘留在菜库里。
              </Text>
              <Button
                label="通知家人开饭啦"
                size="lg"
                fullWidth
                onPress={() => {
                  void finishMeal();
                }}
              />
            </Card>
          ) : null}
        </ScrollView>

        {/* 底部防误触大按钮（≥56pt，间距 ≥12pt） */}
        <View style={styles.actionBar}>
          <View style={styles.actionRow}>
            <Button
              label="← 上一道"
              variant="secondary"
              size="lg"
              disabled={index === 0}
              onPress={() => {
                setIndex((value) => Math.max(0, value - 1));
                setRunning(false);
                setElapsed(0);
              }}
              style={styles.actionSide}
            />
            <Button
              label="下一道 →"
              variant="secondary"
              size="lg"
              disabled={index >= cookItems.length - 1}
              onPress={() => {
                setIndex((value) => Math.min(cookItems.length - 1, value + 1));
                setRunning(false);
                setElapsed(0);
              }}
              style={styles.actionSide}
            />
          </View>
          <Button
            label={doneItemIds.includes(current?.id ?? '') ? '✅ 这道已完成' : '✅ 这道完成（写复盘）'}
            size="lg"
            fullWidth
            onPress={() => {
              setRunning(false);
              setReviewOpen(true);
            }}
          />
        </View>

        <BottomSheet
          visible={reviewOpen}
          onClose={() => setReviewOpen(false)}
          title="这道菜做得怎么样？"
          subtitle="写一句就行，下次做同一道菜时会置顶提醒你"
          footer={
            <>
              <Button
                label="保存复盘"
                size="lg"
                fullWidth
                loading={saving}
                onPress={() => {
                  const content = reviewText.trim();
                  if (content.length === 0) {
                    showToast('写一句也行，比如「冰糖小火 80 秒刚好」', 'warn');
                    return;
                  }
                  void finishReview(content);
                }}
              />
              <Button
                label="跳过，直接下一道"
                variant="ghost"
                size="md"
                onPress={() => {
                  void finishReview(null);
                }}
              />
            </>
          }
        >
          <TextInput
            value={reviewText}
            onChangeText={setReviewText}
            placeholder="比如：冰糖小火 80 秒刚好，糖色别炒过头"
            placeholderTextColor={colors.inkMuted}
            maxLength={2000}
            multiline
            style={styles.reviewInput}
          />
          <Text style={styles.reviewHint}>
            复盘会追加进这道菜的时间线，不会覆盖以前的记录。
          </Text>
        </BottomSheet>
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingTop: space.xs,
    paddingBottom: space.xs,
  },
  back: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgCard,
    borderWidth: hairline,
    borderColor: colors.line,
  },
  backText: {
    fontFamily: fonts.num,
    fontSize: 20,
    color: colors.ink,
  },
  headerText: {
    flex: 1,
    gap: 1,
  },
  headerTitle: {
    ...kitchenTypography.title,
    fontSize: 22,
    lineHeight: 28,
  },
  headerMeta: {
    fontFamily: fonts.body,
    fontSize: 13,
    lineHeight: 18,
    color: colors.inkSoft,
  },
  timerBox: {
    alignItems: 'flex-end',
    gap: 2,
  },
  timerValue: {
    fontFamily: fonts.num,
    fontSize: 20,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.ink,
    fontVariant: ['tabular-nums'],
  },
  timerButtons: {
    flexDirection: 'row',
    gap: 6,
  },
  timerButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.bgCard,
    borderWidth: hairline,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timerButtonText: {
    fontFamily: fonts.num,
    fontSize: 13,
    color: colors.inkSoft,
  },
  awakeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingBottom: space.xs,
  },
  awakeText: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '700',
    color: colors.amber,
  },
  awakeHint: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkMuted,
  },
  switcher: {
    flexGrow: 0,
    borderTopWidth: hairline,
    borderBottomWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
  },
  switcherContent: {
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
  switchChip: {
    paddingHorizontal: space.sm,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.bgSunken,
    borderWidth: hairline,
    borderColor: colors.line,
    minHeight: 36,
    justifyContent: 'center',
    maxWidth: 160,
  },
  switchChipActive: {
    backgroundColor: colors.cinnabar,
    borderColor: colors.cinnabar,
  },
  switchText: {
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.inkSoft,
  },
  switchTextActive: {
    color: colors.onCinnabar,
    fontWeight: '700',
  },
  content: {
    paddingHorizontal: space.md,
    paddingTop: space.sm,
    paddingBottom: space.lg,
    gap: space.sm,
  },
  warnBox: {
    backgroundColor: colors.cinnabarWash,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.cinnabar,
    padding: space.md,
    gap: 4,
  },
  warnLabel: {
    fontFamily: fonts.body,
    fontSize: 15,
    fontWeight: '700',
    color: colors.cinnabar,
    letterSpacing: 0.5,
  },
  warnBody: {
    fontFamily: fonts.body,
    fontSize: kitchen.body,
    lineHeight: kitchen.lineHeight,
    color: colors.ink,
  },
  section: {
    gap: space.xs,
  },
  sectionTitle: {
    fontFamily: fonts.brand,
    fontSize: 18,
    lineHeight: 26,
    fontWeight: '700',
    color: colors.ink,
  },
  ingredientRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    // §6.4：相邻可点区域间距 ≥12pt，行高不低于 56pt
    minHeight: kitchen.touchMin,
    paddingVertical: 6,
    borderBottomWidth: hairline,
    borderBottomColor: colors.line,
  },
  checkBox: {
    width: kitchen.checkBox,
    height: kitchen.checkBox,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: colors.inkMuted,
    backgroundColor: colors.bgCard,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkBoxDone: {
    backgroundColor: colors.moss,
    borderColor: colors.moss,
  },
  checkMark: {
    fontFamily: fonts.num,
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '700',
    color: colors.bgCard,
  },
  ingredientName: {
    flex: 1,
  },
  ingredientAmount: {
    color: colors.inkSoft,
  },
  ingredientDone: {
    textDecorationLine: 'line-through',
    color: colors.inkMuted,
  },
  reviewRow: {
    gap: 2,
    paddingTop: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
  },
  doneTitle: {
    fontFamily: fonts.brand,
    fontSize: 20,
    lineHeight: 28,
    fontWeight: '700',
    color: colors.ink,
  },
  actionBar: {
    paddingHorizontal: space.md,
    paddingTop: space.xs,
    paddingBottom: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    backgroundColor: colors.bg,
    // §6.4：按钮间距 ≥12pt
    gap: kitchen.touchGap,
  },
  actionRow: {
    flexDirection: 'row',
    gap: kitchen.touchGap,
  },
  actionSide: {
    flex: 1,
  },
  reviewInput: {
    fontFamily: fonts.body,
    fontSize: 17,
    lineHeight: 26,
    color: colors.ink,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.md,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    minHeight: 96,
    textAlignVertical: 'top',
  },
  reviewHint: {
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 17,
    color: colors.inkMuted,
  },
});
