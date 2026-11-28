/**
 * 🎲 盲盒内容体（v2.0 从 `BlindboxModal` 抽出）。
 *
 * 抽出来的原因和 `DishTasteContent` 一样：三餐页的「大厨今日菜单」只能是**一个** Modal，
 * 盲盒不能再是它的兄弟 Modal（iOS 同时 present 两个 Modal 必翻车）。
 * 状态全部留在内容体里，底部按钮也由它自己渲染——因为「摇出什么」这件事
 * 只有它自己知道，把状态提到父容器反而会多一层无意义的受控接口。
 *
 * 设计取舍（沿用 v1.9）：
 *  - 只从「拿手菜」里摇：心愿单是还没做过的菜，摇出来会让大厨当场翻车；
 *  - 摇牌用 400ms 翻转动效，中途换牌，用户感觉是「真的重摇了」；
 *  - 拿手菜 < 2 道直接给友好空态 + 去菜库的出口。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { Check, Dices, Minus, Plus, Sparkles } from 'lucide-react-native';
import {
  BLINDBOX_PRESETS,
  BLINDBOX_PRESET_LABELS,
  DISH_CATEGORY_LABELS,
  MEAL_TYPE_LABELS,
  dishMatchesMealType,
  type BlindboxPreference,
  type BlindboxPreset,
  type DishSummary,
  type MealType,
} from '@eatzy/shared';

import { resolveBlindboxPreset, rollBlindbox, type BlindboxPlan } from '../services/mock-data';
import { selectChefMenu, useAppStore } from '../store/useAppStore';
import { colors, fonts, hairline, motion, radius, space, touch, typography } from '../theme/tokens';
import { Button } from './Button';
import { TagBadge } from './TagBadge';

const PREFERENCES: { key: BlindboxPreference; label: string; hint: string }[] = [
  { key: 'BALANCED', label: '均衡', hint: '荤素各来一点' },
  { key: 'MEAT_HEAVY', label: '多肉', hint: '今天想吃硬菜' },
  { key: 'LIGHT', label: '清爽', hint: '少油少肉' },
];

export interface BlindboxContentProps {
  /** 确认后把推荐结果写进购物车，由调用方决定 toast 文案 */
  onApply: (plan: BlindboxPlan) => void;
  /** 拿手菜不够时跳菜库 */
  onGoToDishes?: () => void;
  /** v2.3：名额已满时的出口——切到「✨ 许愿」视图（心愿菜不占名额） */
  onGoToWish?: () => void;
  /** 收起当前浮层（返回菜单 / 关闭整张 Sheet 由调用方决定） */
  onClose: () => void;
  /** 从购物车带进来的用餐人数，避免用户重复填 */
  initialHeadcount?: number;
  /** 家人已点的菜 ID，摇盲盒时优先避开，防撞菜 */
  excludeDishIds?: string[];
  /**
   * v2.2 需求 2：按餐次限菜池。
   * 早餐只从早餐菜里摇，午餐/晚餐只从正餐菜里摇——
   * 否则早餐会摇出“可乐鸡翅 + 蒜薹西兰花”这种根本没人早上想吃的套餐。
   */
  mealType?: MealType;
  /**
   * v2.3：本餐还剩下的点菜名额（已扣掉家人已点 + 我待选）。
   * 摇出来的套餐道数不会超过它；为 0 时直接禁用抽取，并指向「✨ 许愿」。
   */
  maxDishes?: number;
}

export function BlindboxContent({
  onApply,
  onGoToDishes,
  onGoToWish,
  onClose,
  initialHeadcount,
  excludeDishIds,
  mealType,
  maxDishes,
}: BlindboxContentProps) {
  // 盲盒只能从「当前厨师的菜单」里摇：摇出别人的菜下单会被后端 E3004 拦（v1.1 单厨师制）
  const menu = useAppStore(selectChefMenu);
  const dishes = useMemo(
    () => (mealType ? menu.filter((dish) => dishMatchesMealType(dish.mealTypes, mealType)) : menu),
    [menu, mealType],
  );
  const [headcount, setHeadcount] = useState(() =>
    Math.max(1, Math.min(8, initialHeadcount ?? 3)),
  );
  const [preference, setPreference] = useState<BlindboxPreference>('BALANCED');
  // 默认「按人数配」：人数是从购物车带进来的已知信息，按它配出来的桌最合理
  const [preset, setPreset] = useState<BlindboxPreset>('AUTO');
  const [plan, setPlan] = useState<BlindboxPlan | null>(null);

  const flip = useRef(new Animated.Value(0)).current;
  const rollingRef = useRef(false);

  const cookableCount = dishes.filter((dish) => dish.status === 'CAN_COOK').length;
  const notEnough = cookableCount < 2;
  /** v2.3：名额上限（未传就是无上限）。名额为 0 时连摇都不让摇 */
  const quota = typeof maxDishes === 'number' ? Math.max(0, Math.floor(maxDishes)) : null;
  const quotaExhausted = quota !== null && quota <= 0;
  /** 空态文案带上餐次：“早餐的拿手菜不够”比笼统一句“拿手菜太少”管用得多 */
  const slotLabel = mealType ? MEAL_TYPE_LABELS[mealType] : '';

  const dishById = useMemo(() => new Map(dishes.map((dish) => [dish.id, dish])), [dishes]);
  const pickedDishes: DishSummary[] = (plan?.dishIds ?? [])
    .map((dishId) => dishById.get(dishId))
    .filter((dish): dish is DishSummary => dish !== undefined);

  // 家人已点的菜：只在当前厨师菜单里的才算（换厨师后旧菜 ID 不再出现）
  const excludeIds = useMemo(
    () => (excludeDishIds ?? []).filter((dishId) => dishById.has(dishId)),
    [excludeDishIds, dishById],
  );

  const rollOptions = useMemo(
    () => ({
      preset,
      excludeDishIds: excludeIds,
      ...(quota !== null ? { maxDishes: quota } : {}),
    }),
    [preset, excludeIds, quota],
  );

  /** AUTO 档位在 UI 上要显示成「按人数配 → 三菜一汤」，否则用户不知道会摇几道 */
  const effectivePreset = resolveBlindboxPreset(preset, headcount);

  function roll() {
    if (rollingRef.current || notEnough || quotaExhausted) {
      return;
    }
    rollingRef.current = true;
    Animated.timing(flip, {
      toValue: 1,
      duration: motion.blindboxFlip / 2,
      useNativeDriver: true,
    }).start(() => {
      setPlan(rollBlindbox(dishes, headcount, preference, Math.random(), rollOptions));
      Animated.timing(flip, {
        toValue: 0,
        duration: motion.blindboxFlip / 2,
        useNativeDriver: true,
      }).start(() => {
        rollingRef.current = false;
      });
    });
  }

  // 每次挂载 / 重新进入 BLINDBOX 都重摇一次，避免看到上次的旧结果
  useEffect(() => {
    if (notEnough || quotaExhausted) {
      return;
    }
    // 把人数同步成购物车里的用餐人数（用户可能刚在购物车里改过）
    const nextHeadcount = Math.max(1, Math.min(8, initialHeadcount ?? headcount));
    if (initialHeadcount !== undefined) {
      setHeadcount(nextHeadcount);
    }
    setPlan(
      rollBlindbox(dishes, nextHeadcount, preference, Math.random(), {
        preset,
        excludeDishIds: excludeIds,
        ...(quota !== null ? { maxDishes: quota } : {}),
      }),
    );
    // 只在「打开」这一刻重置，不跟着人数/口味联动——用户点「摇一摇」时才换牌
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rotateY = flip.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '90deg'] });
  const flipOpacity = flip.interpolate({ inputRange: [0, 1], outputRange: [1, 0.35] });

  if (notEnough) {
    return (
      <View style={styles.emptyWrap}>
        <View style={styles.emptyBox}>
          <Text style={styles.emptyTitle}>
            {slotLabel ? `${slotLabel}拿手菜太少了，盲盒不够摇` : '拿手菜太少了，盲盒不够摇'}
          </Text>
          <Text style={[typography.body, styles.emptyBody]}>
            现在只有 {cookableCount} 道{slotLabel}拿手菜。先给这一餐添两道，摇出来的搭配才像一桌饭。
          </Text>
        </View>
        <Button
          label="去菜库添两道拿手菜"
          size="lg"
          fullWidth
          onPress={() => {
            onClose();
            onGoToDishes?.();
          }}
        />
        <Button label="先不摇" variant="ghost" size="sm" onPress={onClose} />
      </View>
    );
  }

  /**
   * v2.3：名额已满。不硬摇一桌放不进去的菜，直接说清楚出路：
   * 「许愿」不占名额，是这种时候唯一该被引导的动作。
   */
  if (quotaExhausted) {
    return (
      <View style={styles.emptyWrap}>
        <View style={styles.emptyBox}>
          <Text style={styles.emptyTitle}>本餐已满，可以留个心愿菜</Text>
          <Text style={[typography.body, styles.emptyBody]}>
            本餐正式的菜品名额已经用完。心愿菜不占名额——想吃就许一个。
          </Text>
        </View>
        <Button
          label="去许愿"
          leftIcon={<Sparkles size={16} strokeWidth={1.75} color={colors.onCinnabar} />}
          size="lg"
          fullWidth
          onPress={() => {
            if (onGoToWish) {
              onGoToWish();
              return;
            }
            onClose();
          }}
        />
        <Button label="先不摇" variant="ghost" size="sm" onPress={onClose} />
      </View>
    );
  }

  return (
    <>
      {/* 套餐：一键摇几菜一汤 */}
      <View style={styles.presetBlock}>
        <View style={styles.presetHeader}>
          <Text style={[typography.body, styles.rowLabel]}>套餐</Text>
          <Text style={[typography.caption, styles.presetHint]}>
            {preset === 'AUTO'
              ? `按人数配：${BLINDBOX_PRESET_LABELS[effectivePreset]}`
              : BLINDBOX_PRESET_LABELS[effectivePreset]}
          </Text>
        </View>
        <View style={styles.chipRow}>
          {BLINDBOX_PRESETS.map((item) => {
            const active = preset === item;
            return (
              <Pressable
                key={item}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  setPreset(item);
                  // 换套餐立刻重摇：不重摇的话结果卡还是上一档的配比，看起来像没生效
                  if (!rollingRef.current && !quotaExhausted) {
                    setPlan(
                      rollBlindbox(dishes, headcount, preference, Math.random(), {
                        preset: item,
                        excludeDishIds: excludeIds,
                        ...(quota !== null ? { maxDishes: quota } : {}),
                      }),
                    );
                  }
                }}
                style={[styles.chip, active ? styles.chipActive : null]}
              >
                <Text style={[styles.chipText, active ? styles.chipTextActive : null]}>
                  {BLINDBOX_PRESET_LABELS[item]}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.row}>
        <Text style={[typography.body, styles.rowLabel]}>人数</Text>
        <View style={styles.stepper}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="减少人数"
            onPress={() => setHeadcount((value) => Math.max(1, value - 1))}
            style={styles.stepButton}
          >
            <Minus size={16} strokeWidth={1.8} color={colors.inkSoft} />
          </Pressable>
          <Text style={styles.stepValue}>{headcount}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="增加人数"
            onPress={() => setHeadcount((value) => Math.min(8, value + 1))}
            style={styles.stepButton}
          >
            <Plus size={16} strokeWidth={1.8} color={colors.inkSoft} />
          </Pressable>
        </View>
      </View>

      <View style={styles.row}>
        <Text style={[typography.body, styles.rowLabel]}>口味</Text>
        <View style={styles.chipRow}>
          {PREFERENCES.map((item) => {
            const active = preference === item.key;
            return (
              <Pressable
                key={item.key}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setPreference(item.key)}
                style={[styles.chip, active ? styles.chipActive : null]}
              >
                <Text style={[styles.chipText, active ? styles.chipTextActive : null]}>
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      <Text style={[typography.caption, styles.preferenceHint]}>
        {PREFERENCES.find((item) => item.key === preference)?.hint ?? ''}，从 {cookableCount}{' '}
        道拿手菜里摇
        {excludeIds.length > 0 ? `（已避开家人点过的 ${excludeIds.length} 道）` : ''}
      </Text>

      <Animated.View
        style={[
          styles.resultCard,
          { transform: [{ perspective: 800 }, { rotateY }], opacity: flipOpacity },
        ]}
      >
        {plan ? (
          <>
            <Text style={[typography.caption, styles.resultSummary]}>{plan.summary}</Text>
            {pickedDishes.map((dish) => (
              <View key={dish.id} style={styles.resultRow}>
                <Text style={styles.resultName} numberOfLines={1}>
                  {dish.name}
                </Text>
                <View style={styles.resultMeta}>
                  <TagBadge label={DISH_CATEGORY_LABELS[dish.category]} tone="muted" />
                  <Text style={styles.resultTime}>
                    {dish.prepTimeMinutes ? `${dish.prepTimeMinutes} 分钟` : '用时不定'}
                  </Text>
                </View>
              </View>
            ))}
            {pickedDishes.length === 0 ? (
              <Text style={[typography.caption, styles.resultSummary]}>
                这一轮没配出合适的组合，再摇一次试试。
              </Text>
            ) : null}
          </>
        ) : (
          <Text style={[typography.caption, styles.resultSummary]}>正在摇牌…</Text>
        )}
      </Animated.View>

      {/* 动作区留在内容体里：它读的是本组件内部的 plan 状态 */}
      <View style={styles.actions}>
        <Button
          label="就这样，加进购物车"
          leftIcon={<Check size={16} strokeWidth={2} color={colors.onCinnabar} />}
          size="lg"
          fullWidth
          disabled={pickedDishes.length === 0}
          onPress={() => {
            if (plan) {
              onApply(plan);
            }
            onClose();
          }}
        />
        <View style={styles.footerRow}>
          <Button
            label="换一批"
            leftIcon={<Dices size={16} strokeWidth={1.75} color={colors.ink} />}
            variant="secondary"
            size="md"
            onPress={roll}
            style={styles.footerButton}
          />
          <Button label="摇一摇" variant="ghost" size="md" onPress={roll} style={styles.footerButton} />
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    minHeight: touch.min,
  },
  rowLabel: {
    color: colors.inkSoft,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  stepButton: {
    width: touch.min,
    height: touch.min,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepValue: {
    fontFamily: fonts.num,
    fontSize: 17,
    color: colors.ink,
    minWidth: 22,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  presetBlock: {
    gap: 6,
  },
  presetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  presetHint: {
    color: colors.cinnabar,
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  chip: {
    paddingHorizontal: space.sm,
    paddingVertical: 7,
    borderRadius: radius.sm,
    backgroundColor: colors.bgSunken,
    minHeight: touch.min,
    justifyContent: 'center',
  },
  chipActive: {
    backgroundColor: colors.cinnabar,
  },
  chipText: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.inkSoft,
  },
  chipTextActive: {
    color: colors.onCinnabar,
    fontWeight: '600',
  },
  preferenceHint: {
    color: colors.inkMuted,
  },
  resultCard: {
    backgroundColor: colors.bgSunken,
    borderRadius: radius.md,
    padding: space.md,
    gap: space.xs,
    minHeight: 132,
    justifyContent: 'center',
  },
  resultSummary: {
    color: colors.inkMuted,
    letterSpacing: 0.5,
  },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
    minHeight: 30,
  },
  resultName: {
    flex: 1,
    fontFamily: fonts.brand,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.ink,
  },
  resultMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  resultTime: {
    fontFamily: fonts.num,
    fontSize: 11,
    color: colors.inkMuted,
    fontVariant: ['tabular-nums'],
  },
  emptyWrap: {
    gap: space.xs,
  },
  emptyBox: {
    gap: space.xs,
    paddingVertical: space.md,
  },
  emptyTitle: {
    fontFamily: fonts.brand,
    fontSize: 18,
    lineHeight: 26,
    fontWeight: '700',
    color: colors.ink,
  },
  emptyBody: {
    color: colors.inkMuted,
  },
  actions: {
    gap: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  footerButton: {
    flex: 1,
  },
});

export default BlindboxContent;