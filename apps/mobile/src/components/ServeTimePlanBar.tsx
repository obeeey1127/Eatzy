/**
 * 多人综合开饭时间条（v3.0 一体化纸井版）：
 *  - 只有 1 人定时间时，同行直接显示「建议 HH:mm 开饭 · XX 已定」，不再在下方孤零零展开一颗独立红框芯片；
 *  - >=2 人定时间时才可点击展开，且展开后的成员明细收纳在同一块 bgSunken 纸井内部（1px 发丝线分隔）；
 *  - 支持 `embedded` 嵌入模式，可与 MealAttendancePanel 共用同一块餐前备忘纸井。
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import type { ServeTimePlan } from '@eatzy/shared';
import { ChevronDown, ChevronUp, Clock } from 'lucide-react-native';

import { colors, fonts, hairline, radius, space, touch } from '../theme/tokens';

export interface ServeTimePlanBarProps {
  /** 服务端 / Mock 算出的综合计划；缺省时退化为「还没人定」 */
  plan?: ServeTimePlan | null;
  /** 老数据兜底：只有整单一个时间、没有明细时，用它渲染 */
  fallbackServeTime?: string | null;
  /** 我自己的 userId：用于把「我」这个字打在正确的人身上 */
  currentUserId?: string | null;
  /** 默认展开每人明细（仅在 >=2 人已定时生效，避免单人重复展示） */
  defaultExpanded?: boolean;
  /** 嵌入到外层共享纸井时去掉自身圆角与背景 */
  embedded?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function ServeTimePlanBar({
  plan,
  fallbackServeTime,
  currentUserId,
  defaultExpanded = false,
  embedded = false,
  style,
}: ServeTimePlanBarProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  const participants = plan?.participants ?? [];
  const lateArrivals = plan?.lateArrivals ?? [];
  const suggested = plan?.suggestedServeTime ?? fallbackServeTime ?? null;
  const canExpand = participants.length >= 2;
  const split = plan?.alignment === 'SPLIT' && !lateArrivals.length;

  if (!suggested && participants.length === 0 && lateArrivals.length === 0) {
    return null;
  }

  const singleParticipant = participants.length === 1 ? participants[0] : null;
  const singleActorLabel = singleParticipant
    ? currentUserId != null && singleParticipant.userId === currentUserId
      ? '我已定'
      : `${singleParticipant.nickname}已定`
    : null;

  const summary = suggested ? `建议 ${suggested} 开饭` : '还没人定开饭时间';
  const showDetailPanel = canExpand && expanded;

  return (
    <View style={[styles.root, embedded ? styles.rootEmbedded : styles.rootStandalone, style]}>
      <Pressable
        accessibilityRole={canExpand ? 'button' : 'text'}
        accessibilityState={canExpand ? { expanded } : undefined}
        accessibilityLabel={`${summary}${
          singleActorLabel ? `，${singleActorLabel}` : participants.length > 1 ? `，${participants.length} 人已定，点开看每人期望` : ''
        }`}
        disabled={!canExpand}
        onPress={() => setExpanded((prev) => !prev)}
        style={({ pressed }) => [
          styles.bar,
          pressed && canExpand ? styles.pressed : null,
        ]}
      >
        <Clock size={15} strokeWidth={1.8} color={colors.inkSoft} style={styles.clockIcon} />
        <Text style={styles.main} numberOfLines={1}>
          {summary}
        </Text>
        {singleActorLabel ? (
          <Text style={styles.metaText} numberOfLines={1}>
            {singleActorLabel}
          </Text>
        ) : canExpand ? (
          <View style={styles.expandRight}>
            <Text style={styles.metaText}>{participants.length} 人已定</Text>
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              {expanded ? (
                <ChevronUp size={14} strokeWidth={2} color={colors.inkMuted} />
              ) : (
                <ChevronDown size={14} strokeWidth={2} color={colors.inkMuted} />
              )}
            </View>
          </View>
        ) : null}
      </Pressable>

      {showDetailPanel ? (
        <View style={styles.detailPanel}>
          {participants.map((participant) => {
            const isMe = currentUserId != null && participant.userId === currentUserId;
            return (
              <View key={participant.userId} style={styles.detailRow}>
                <Text style={[styles.detailName, isMe ? styles.detailNameMe : null]} numberOfLines={1}>
                  {isMe ? '我' : participant.nickname}
                </Text>
                <Text style={[styles.detailTime, isMe ? styles.detailTimeMe : null]}>
                  {participant.expectedServeTime}
                </Text>
              </View>
            );
          })}
        </View>
      ) : null}

      {lateArrivals.length > 0 ? (
        <View style={styles.extraRow}>
          <Text style={styles.late} numberOfLines={2}>
            晚到留一份：
            {lateArrivals
              .map((item) => `${item.nickname} ${item.expectedServeTime}`)
              .join('、')}
          </Text>
        </View>
      ) : null}

      {split ? (
        <View style={styles.extraRow}>
          <Text style={styles.hint} numberOfLines={1}>
            大家期望差得有点多，可以先商量一个中间时间
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    overflow: 'hidden',
  },
  rootStandalone: {
    borderRadius: radius.sm,
    backgroundColor: colors.bgSunken,
  },
  rootEmbedded: {
    backgroundColor: 'transparent',
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    minHeight: touch.min,
    paddingHorizontal: space.sm,
    paddingVertical: 8,
  },
  pressed: {
    backgroundColor: colors.bgPressed,
  },
  clockIcon: {
    flexShrink: 0,
  },
  main: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '600',
    color: colors.ink,
  },
  expandRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  metaText: {
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 17,
    color: colors.inkMuted,
  },
  detailPanel: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingHorizontal: space.sm,
    paddingVertical: 8,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  detailName: {
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 17,
    color: colors.inkSoft,
  },
  detailNameMe: {
    color: colors.ink,
    fontWeight: '600',
  },
  detailTime: {
    fontFamily: fonts.num,
    fontSize: 12,
    lineHeight: 17,
    color: colors.inkMuted,
    fontVariant: ['tabular-nums'],
  },
  detailTimeMe: {
    color: colors.cinnabar,
    fontWeight: '700',
  },
  extraRow: {
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
  },
  late: {
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 17,
    color: colors.amber,
  },
  hint: {
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 17,
    color: colors.inkMuted,
  },
});

export default ServeTimePlanBar;
