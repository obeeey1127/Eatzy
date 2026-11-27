/**
 * v2.0 多人综合开饭时间条（三餐卡片 / 厨房看板 / 订单详情共用）。
 *
 * 只说两件事：**建议几点开饭**、**每人的期望各是几点**。
 * 刻意叫「建议」而不是「开饭时间」——大厨仍是最终决策者，算法只做参谋。
 *
 * 折叠态就是一行：`⏰ 建议 19:00 开饭 · 3 人已定`；
 * 展开后横向小胶囊：`我 19:00 · 小明 18:30 · 老婆 18:00`。
 * 晚到留份名单始终可见（这是最容易被忽略、也最容易引发矛盾的一条信息）。
 *
 * T-042 减噪：没人定过时间时**整条不渲染**——「⏰ 还没人定开饭时间」只是占位噪声，
 * 用户实测不想让这种固定提示一直挂在每张卡片上。
 */
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import type { ServeTimePlan } from '@eatzy/shared';
import { ChevronDown, ChevronUp } from 'lucide-react-native';

import { colors, fonts, hairline, radius, space } from '../theme/tokens';

export interface ServeTimePlanBarProps {
  /** 服务端 / Mock 算出的综合计划；缺省时退化为「还没人定」 */
  plan?: ServeTimePlan | null;
  /** 老数据兜底：只有整单一个时间、没有明细时，用它渲染 */
  fallbackServeTime?: string | null;
  /** 我自己的 userId：用于把「我」这个字打在正确的人身上 */
  currentUserId?: string | null;
  /** 默认展开每人明细（厨房看板用；三餐卡片保持折叠） */
  defaultExpanded?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function ServeTimePlanBar({
  plan,
  fallbackServeTime,
  currentUserId,
  defaultExpanded = false,
  style,
}: ServeTimePlanBarProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  const participants = plan?.participants ?? [];
  const lateArrivals = plan?.lateArrivals ?? [];
  const suggested = plan?.suggestedServeTime ?? fallbackServeTime ?? null;
  const hasDetail = participants.length > 0;
  const split = plan?.alignment === 'SPLIT' && !lateArrivals.length;

  // 一条信息都没有就整条不渲染：常驻的「还没人定开饭时间」只是噪声；
  // 晚到留份单独豁免，确保异常数据下也不会吞掉晚到提醒（T-043 P3-6）
  if (!suggested && !hasDetail && lateArrivals.length === 0) {
    return null;
  }

  const summary = suggested
    ? `⏰ 建议 ${suggested} 开饭${
        participants.length > 0 ? ` · ${participants.length} 人已定` : ''
      }`
    : '⏰ 还没人定开饭时间';

  return (
    <View style={[styles.root, style]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`${summary}${hasDetail ? '，点开看每人期望' : ''}`}
        disabled={!hasDetail}
        onPress={() => setExpanded((prev) => !prev)}
        style={({ pressed }) => [styles.bar, pressed && hasDetail ? styles.pressed : null]}
      >
        <Text style={styles.main} numberOfLines={1}>
          {summary}
        </Text>
        {hasDetail ? (
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            {expanded ? (
              <ChevronUp size={14} strokeWidth={2.6} color={colors.cinnabar} />
            ) : (
              <ChevronDown size={14} strokeWidth={2.6} color={colors.cinnabar} />
            )}
          </View>
        ) : null}
      </Pressable>

      {expanded && hasDetail ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipRow}
        >
          {participants.map((participant) => {
            const isMe = currentUserId != null && participant.userId === currentUserId;
            return (
              <View
                key={participant.userId}
                style={[styles.chip, isMe ? styles.chipMe : null]}
              >
                <Text style={[styles.chipText, isMe ? styles.chipTextMe : null]}>
                  {isMe ? '我' : participant.nickname} {participant.expectedServeTime}
                </Text>
              </View>
            );
          })}
        </ScrollView>
      ) : null}

      {/* 晚到留份：温和标注，不评判谁晚归——只是把事实摆在桌面上 */}
      {lateArrivals.length > 0 ? (
        <Text style={styles.late} numberOfLines={2}>
          晚到留一份：
          {lateArrivals
            .map((item) => `${item.nickname} ${item.expectedServeTime}`)
            .join('、')}
        </Text>
      ) : null}

      {split ? (
        <Text style={styles.hint} numberOfLines={1}>
          大家期望差得有点多，可以先商量一个中间时间
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 4,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    minHeight: 34,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: hairline,
    borderColor: colors.line,
    borderRadius: radius.pill,
    backgroundColor: colors.bgSunken,
  },
  pressed: {
    backgroundColor: colors.cinnabarWash,
  },
  main: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700',
    color: colors.ink,
  },
  chipRow: {
    gap: 6,
    paddingVertical: 2,
    paddingRight: space.xs,
  },
  chip: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
  },
  chipMe: {
    borderColor: colors.cinnabar,
    backgroundColor: colors.cinnabarWash,
  },
  chipText: {
    fontFamily: fonts.num,
    fontSize: 12,
    color: colors.inkSoft,
  },
  chipTextMe: {
    color: colors.cinnabar,
    fontWeight: '700',
  },
  late: {
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 16,
    color: colors.amber,
  },
  hint: {
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 16,
    color: colors.inkMuted,
  },
});

export default ServeTimePlanBar;