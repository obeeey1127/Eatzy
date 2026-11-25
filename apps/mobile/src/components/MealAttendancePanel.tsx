/**
 * 本餐「是否回家吃饭」（v1.9 极致瘦身版）。
 *
 * 一份组件吃三种视角，因为这三段文案必须永远一致——分散到厨房看板与三餐看板各写一遍，
 * 必然出现「厨房说 2 人、食客看到 3 人」这种最伤信任的偏差。
 *
 *  v1.9 高度纪律（v1.8 那版把空间全吃光了，菜品列表被挤到首屏之外）：
 *    只读 / 已确认 → 一条 38~42pt 的紧凑单行胶囊条，最多右侧一枚 28pt 文字切换胶囊；
 *    未确认       → 紧凑两行（标题 + 人数 / 并排两颗 sm 按钮），表态完就收回单行。
 *  绝不再用 44pt 高的 Button 堆叠成卡片。
 */
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import type {
  AttendanceDisplayStatus,
  AttendanceStatus,
  MealSlotAttendance,
} from '@eatzy/shared';

import { colors, fonts, hairline, radius, space } from '../theme/tokens';
import { Button } from './Button';

export interface MealAttendancePanelProps {
  /** 本餐出勤 slot；还没拉到时传 null（按「未确认」渲染） */
  slot: MealSlotAttendance | null;
  /**
   * 我本人的态（由调用方用 `selectMyAttendanceStatus` 算好传进来）。
   * 不能直接读 `slot.myStatus`：Mock 演示模式会切家庭成员，slot 是切之前生成的，
   * 直接读会让面板显示上一位成员的「已确认」。缺省时才回退到 slot.myStatus。
   */
  myStatus?: AttendanceDisplayStatus;
  /** 「今天晚餐」这类人类可读标签，用在按钮反馈文案里 */
  mealLabel: string;
  isChef: boolean;
  /**
   * 只读：大厨视角，或**餐次已结束**的食客视角。
   * 只展示一行人数信息，任何「我回家吃 / 这顿不回 / 改不回」都不出现。
   */
  readOnly?: boolean;
  busy?: boolean;
  onSetStatus: (status: AttendanceStatus) => void;
  style?: StyleProp<ViewStyle>;
}

export function MealAttendancePanel({
  slot,
  myStatus,
  isChef,
  readOnly = false,
  busy = false,
  onSetStatus,
  style,
}: MealAttendancePanelProps) {
  const diningMembers = (slot?.members ?? []).filter((member) => member.status === 'DINING');
  const diningCount = Math.max(1, slot?.diningCount ?? diningMembers.length ?? 1);
  const effectiveStatus: AttendanceDisplayStatus =
    myStatus ?? slot?.myStatus ?? 'UNCONFIRMED';
  const diningNames = diningMembers.map((member) => member.nickname).join('、');

  // 只读（大厨 / 餐次已结束）：一行说清人数与名单，不带任何按钮
  if (readOnly || isChef) {
    return (
      <View style={[styles.bar, style]}>
        <Text style={styles.barMain} numberOfLines={1}>
          🏠 本餐 {diningCount} 人用餐
          {diningNames.length > 0 ? (
            <Text style={styles.barSub}>（{diningNames}）</Text>
          ) : null}
        </Text>
      </View>
    );
  }

  // 未确认：唯一允许占两行的场景，因为这里「等你表态」
  if (effectiveStatus === 'UNCONFIRMED') {
    return (
      <View style={[styles.prompt, style]}>
        <View style={styles.promptHead}>
          <Text style={styles.promptTitle} numberOfLines={1}>
            🏠 本餐回家吃饭吗？
          </Text>
          <Text style={styles.promptCount} numberOfLines={1}>
            已有 {diningCount} 人
          </Text>
        </View>
        <View style={styles.promptActions}>
          <Button
            label="🏠 我回家吃"
            size="sm"
            style={styles.promptButton}
            loading={busy}
            onPress={() => onSetStatus('DINING')}
          />
          <Button
            label="🚶 这顿不回"
            variant="secondary"
            size="sm"
            style={styles.promptButton}
            disabled={busy}
            onPress={() => onSetStatus('NOT_DINING')}
          />
        </View>
      </View>
    );
  }

  const dining = effectiveStatus === 'DINING';

  // 已确认：一条紧凑胶囊条，右侧只留一枚 28pt 文字切换
  return (
    <View style={[styles.bar, style]}>
      <Text style={styles.barMain} numberOfLines={1}>
        {dining ? `🏠 回家吃 · ${diningCount}人` : '🚶 本餐不回 · 仅查看'}
        <Text style={styles.barSub}>
          {dining
            ? diningNames.length > 0
              ? `（${diningNames}）`
              : ''
            : ` · ${diningCount}人吃`}
        </Text>
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={dining ? '改成这顿不回家吃' : '改成回家吃'}
        accessibilityState={{ disabled: busy, busy }}
        disabled={busy}
        // 28pt 高 + 8pt hitSlop = 44pt 热区，既保住紧凑高度又不丢触控规范
        hitSlop={8}
        onPress={() => onSetStatus(dining ? 'NOT_DINING' : 'DINING')}
        style={({ pressed }) => [
          styles.switchChip,
          pressed ? styles.switchChipPressed : null,
          busy ? styles.switchChipBusy : null,
        ]}
      >
        <Text style={styles.switchChipText}>
          {busy ? '切换中…' : dining ? '改不回' : '改回家'}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  // 单行胶囊条：38~42pt 总高，把纵向空间还给菜品列表
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    minHeight: 38,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: hairline,
    borderColor: colors.line,
    borderRadius: radius.pill,
    backgroundColor: colors.bgSunken,
  },
  barMain: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700',
    color: colors.ink,
  },
  barSub: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '400',
    color: colors.inkMuted,
  },
  switchChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    minHeight: 28,
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
  },
  switchChipPressed: {
    backgroundColor: colors.cinnabarWash,
  },
  // 弱网 / 慢请求时给明确反馈：按钮变淡 + 文案变「切换中…」，不再毫无反应
  switchChipBusy: {
    opacity: 0.55,
  },
  switchChipText: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '600',
    color: colors.cinnabar,
  },
  // 未确认：紧凑两行，不再套一层暖色卡片
  prompt: {
    gap: space.xs,
    padding: 10,
    borderWidth: hairline,
    borderColor: colors.amber,
    borderRadius: radius.md,
    backgroundColor: colors.amberWash,
  },
  promptHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  promptTitle: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '700',
    color: colors.ink,
  },
  promptCount: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkMuted,
  },
  promptActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  promptButton: {
    flex: 1,
  },
});

export default MealAttendancePanel;
