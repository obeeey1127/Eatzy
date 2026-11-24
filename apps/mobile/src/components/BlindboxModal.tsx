/**
 * P10-2 盲盒 / 帮我选（独立组件，diner.tsx 与未来的快捷入口共用）。
 *
 * 设计取舍：
 *  - 只从「拿手菜」里摇：心愿单是还没做过的菜，摇出来会让大厨当场翻车；
 *  - 摇牌用 400ms 翻转动效（§6.5 品牌动效），中途换牌，用户感觉是「真的重摇了」；
 *  - 拿手菜 < 2 道直接给友好空态 + 去菜库的出口，不让人对着一个摇不动的按钮发呆。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  BLINDBOX_PRESETS,
  BLINDBOX_PRESET_LABELS,
  DISH_CATEGORY_LABELS,
  type BlindboxPreference,
  type BlindboxPreset,
  type DishSummary,
} from '@eatzy/shared';

import { resolveBlindboxPreset, rollBlindbox, type BlindboxPlan } from '../services/mock-data';
import { selectChefMenu, useAppStore } from '../store/useAppStore';
import { colors, fonts, hairline, motion, radius, space, typography } from '../theme/tokens';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';
import { TagBadge } from './TagBadge';

const PREFERENCES: { key: BlindboxPreference; label: string; hint: string }[] = [
  { key: 'BALANCED', label: '均衡', hint: '荤素各来一点' },
  { key: 'MEAT_HEAVY', label: '多肉', hint: '今天想吃硬菜' },
  { key: 'LIGHT', label: '清爽', hint: '少油少肉' },
];

export interface BlindboxModalProps {
  visible: boolean;
  onClose: () => void;
  /** 确认后把推荐结果写进购物车，由调用方决定 toast 文案 */
  onApply: (plan: BlindboxPlan) => void;
  /** 拿手菜不够时跳菜库 */
  onGoToDishes?: () => void;
  /** v1.2：用餐人数从购物车带进来，避免用户重复填一遍 */
  initialHeadcount?: number;
  /** v1.2：家人已点的菜 ID，摇盲盒时优先避开，防撞菜 */
  excludeDishIds?: string[];
}

export function BlindboxModal({
  visible,
  onClose,
  onApply,
  onGoToDishes,
  initialHeadcount,
  excludeDishIds,
}: BlindboxModalProps) {
  // 盲盒只能从「当前厨师的菜单」里摇：摇出别人的菜下单会被后端 E3004 拦（v1.1 单厨师制）
  const dishes = useAppStore(selectChefMenu);
  const [headcount, setHeadcount] = useState(() =>
    Math.max(1, Math.min(8, initialHeadcount ?? 3)),
  );
  const [preference, setPreference] = useState<BlindboxPreference>('BALANCED');
  // 默认「按人数配」：人数是从购物车带进来的已知信息，按它配出来的桌最合理，
  // 套餐行也会顺带解释清楚「为什么是这几道」
  const [preset, setPreset] = useState<BlindboxPreset>('AUTO');
  const [plan, setPlan] = useState<BlindboxPlan | null>(null);

  const flip = useRef(new Animated.Value(0)).current;
  const rollingRef = useRef(false);

  const cookableCount = dishes.filter((dish) => dish.status === 'CAN_COOK').length;
  const notEnough = cookableCount < 2;

  const dishById = new Map(dishes.map((dish) => [dish.id, dish]));
  const pickedDishes: DishSummary[] = (plan?.dishIds ?? [])
    .map((dishId) => dishById.get(dishId))
    .filter((dish): dish is DishSummary => dish !== undefined);

  // 家人已点的菜：只在当前厨师菜单里的才算（换厨师后旧菜 ID 不再出现）
  const excludeIds = useMemo(
    () => (excludeDishIds ?? []).filter((dishId) => dishById.has(dishId)),
    // dishById 每次渲染都新建，用 dishes 的引用当依赖就够了
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [excludeDishIds, dishes],
  );

  const rollOptions = useMemo(
    () => ({ preset, excludeDishIds: excludeIds }),
    [preset, excludeIds],
  );

  /** AUTO 档位在 UI 上要显示成「按人数配 → 三菜一汤」，否则用户不知道会摇几道 */
  const effectivePreset = resolveBlindboxPreset(preset, headcount);

  function roll() {
    if (rollingRef.current || notEnough) {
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

  // 每次打开都重新摇一次，避免看到上次的旧结果
  useEffect(() => {
    if (!visible) {
      return;
    }
    setPlan(null);
    if (notEnough) {
      return;
    }
    // 打开时把人数同步成购物车里的用餐人数（用户可能刚在购物车里改过）
    if (initialHeadcount !== undefined) {
      setHeadcount(Math.max(1, Math.min(8, initialHeadcount)));
    }
    setPlan(rollBlindbox(dishes, initialHeadcount ?? headcount, preference, Math.random(), rollOptions));
    // 只在「打开」这一刻重置，不跟着人数/口味联动——用户点「摇一摇」时才换牌
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const rotateY = flip.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '90deg'] });
  const flipOpacity = flip.interpolate({ inputRange: [0, 1], outputRange: [1, 0.35] });

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="🎲 今晚吃什么？"
      subtitle="按人数和口味摇一桌菜，不满意就换一批"
      footer={
        notEnough ? (
          <>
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
          </>
        ) : (
          <>
            <Button
              label="就这样，加进购物车 ✓"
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
                label="换一批 🎲"
                variant="secondary"
                size="md"
                onPress={roll}
                style={styles.footerButton}
              />
              <Button
                label="摇一摇"
                variant="ghost"
                size="md"
                onPress={roll}
                style={styles.footerButton}
              />
            </View>
          </>
        )
      }
    >
      {notEnough ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyTitle}>拿手菜太少了，盲盒不够摇 🎲</Text>
          <Text style={[typography.body, styles.emptyBody]}>
            现在只有 {cookableCount} 道拿手菜。先去菜库添两道，摇出来的搭配才像一桌饭。
          </Text>
        </View>
      ) : (
        <>
          {/* v1.2：几菜一汤套餐一键摇，点一下直接换配比 */}
          <View style={styles.presetBlock}>
            <View style={styles.presetHeader}>
              <Text style={[typography.body, styles.rowLabel]}>套餐</Text>
              <Text style={[typography.caption, styles.presetHint]}>
                {preset === 'AUTO'
                  ? `按人数配 → ${BLINDBOX_PRESET_LABELS[effectivePreset]}`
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
                      if (!rollingRef.current && !notEnough) {
                        setPlan(
                          rollBlindbox(dishes, headcount, preference, Math.random(), {
                            preset: item,
                            excludeDishIds: excludeIds,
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
                hitSlop={8}
                style={styles.stepButton}
              >
                <Text style={styles.stepText}>−</Text>
              </Pressable>
              <Text style={styles.stepValue}>{headcount}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="增加人数"
                onPress={() => setHeadcount((value) => Math.min(8, value + 1))}
                hitSlop={8}
                style={styles.stepButton}
              >
                <Text style={styles.stepText}>＋</Text>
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
            {PREFERENCES.find((item) => item.key === preference)?.hint ?? ''} · 从 {cookableCount}{' '}
            道拿手菜里摇
            {excludeIds.length > 0 ? ` · 已避开家人点过的 ${excludeIds.length} 道` : ''}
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
        </>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    minHeight: 44,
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
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepText: {
    fontFamily: fonts.num,
    fontSize: 16,
    color: colors.inkSoft,
  },
  stepValue: {
    fontFamily: fonts.num,
    fontSize: 17,
    color: colors.ink,
    minWidth: 22,
    textAlign: 'center',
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
    borderRadius: radius.pill,
    backgroundColor: colors.bgSunken,
    borderWidth: hairline,
    borderColor: colors.line,
    minHeight: 34,
    justifyContent: 'center',
  },
  chipActive: {
    backgroundColor: colors.cinnabar,
    borderColor: colors.cinnabar,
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
    borderWidth: hairline,
    borderColor: colors.line,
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
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  footerButton: {
    flex: 1,
  },
});

export default BlindboxModal;
