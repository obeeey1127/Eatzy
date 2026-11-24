/**
 * 本餐「是否回家吃饭」（v1.8 Item #5）。
 *
 * 一份组件吃三种视角，因为这三段文案必须永远一致——分散到厨房看板与三餐看板各写一遍，
 * 必然出现「厨房说 2 人、食客看到 3 人」这种最伤信任的偏差。
 *
 *  大厨（CHEF）：只读，展示 `🏠 本餐回家吃饭：N 人` + 已确认成员昵称胶囊。
 *  食客（DINER）：
 *    未确认 → 暖色引导卡 + 两颗全字按钮（我回家吃 / 这顿不回）；
 *    已回家 → ✓ 已确认 + 轻按钮「改不回家」；
 *    不回家 → 灰字说明（仅可查看，不能点菜）+ 轻按钮「改成回家吃」。
 */
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import type {
  AttendanceDisplayStatus,
  AttendanceStatus,
  MealSlotAttendance,
} from '@eatzy/shared';

import { colors, fonts, hairline, radius, space, typography } from '../theme/tokens';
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
  /** 大厨视角：只显示人数与名单，不显示食客操作条 */
  readOnly?: boolean;
  busy?: boolean;
  onSetStatus: (status: AttendanceStatus) => void;
  style?: StyleProp<ViewStyle>;
}

export function MealAttendancePanel({
  slot,
  myStatus,
  mealLabel,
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

  return (
    <View style={[styles.root, style]}>
      {/* 人数行：无论哪个视角，这一行都是同一句话 */}
      <View style={styles.headRow}>
        <Text style={styles.headTitle}>🏠 本餐回家吃饭：{diningCount} 人</Text>
        {isChef ? <Text style={styles.headHint}>含大厨</Text> : null}
      </View>

      {diningMembers.length > 0 ? (
        <View style={styles.memberRow}>
          {diningMembers.map((member) => (
            <View key={member.userId} style={styles.memberPill}>
              <Text style={styles.memberPillText} numberOfLines={1}>
                {member.nickname}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      {readOnly || isChef ? null : (
        <>
          {effectiveStatus === 'UNCONFIRMED' ? (
            <View style={styles.callout}>
              <Text style={styles.calloutTitle}>这顿饭你回家吃吗？</Text>
              <Text style={[typography.caption, styles.calloutDesc]}>
                确认回家吃饭后即可点菜，大厨也会按人数备菜。
              </Text>
              <View style={styles.actionRow}>
                <Button
                  label="🏠 我回家吃"
                  size="md"
                  style={styles.actionButton}
                  loading={busy}
                  onPress={() => onSetStatus('DINING')}
                />
                <Button
                  label="🚶 这顿不回"
                  variant="secondary"
                  size="md"
                  style={styles.actionButton}
                  disabled={busy}
                  onPress={() => onSetStatus('NOT_DINING')}
                />
              </View>
            </View>
          ) : effectiveStatus === 'DINING' ? (
            <View style={styles.statusRow}>
              <Text style={styles.diningText}>✓ 已确认{mealLabel}回家吃饭</Text>
              <Button
                label="改不回家"
                variant="ghost"
                size="sm"
                compact
                disabled={busy}
                onPress={() => onSetStatus('NOT_DINING')}
              />
            </View>
          ) : (
            <View style={styles.statusRow}>
              <Text style={[typography.caption, styles.notDiningText]}>
                已标记{mealLabel}不回家吃饭（仅可查看，不能点菜）
              </Text>
              <Button
                label="改成回家吃"
                variant="ghost"
                size="sm"
                compact
                disabled={busy}
                onPress={() => onSetStatus('DINING')}
              />
            </View>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: space.xs,
    borderWidth: hairline,
    borderColor: colors.line,
    borderRadius: radius.md,
    backgroundColor: colors.bgSunken,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
  },
  headRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  headTitle: {
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '700',
    color: colors.ink,
  },
  headHint: {
    fontFamily: fonts.body,
    fontSize: 11,
    color: colors.inkMuted,
  },
  memberRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
  },
  memberPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.mossWash,
    borderWidth: hairline,
    borderColor: colors.moss,
    maxWidth: '100%',
  },
  memberPillText: {
    fontFamily: fonts.body,
    fontSize: 11,
    lineHeight: 16,
    fontWeight: '600',
    color: colors.moss,
  },
  // 未确认：暖色引导卡（唯一一处用赭黄实底的地方，因为这是「等你表态」）
  callout: {
    gap: 4,
    borderRadius: radius.sm,
    backgroundColor: colors.amberWash,
    borderWidth: hairline,
    borderColor: colors.amber,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    marginTop: 2,
  },
  calloutTitle: {
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '700',
    color: colors.ink,
  },
  calloutDesc: {
    color: colors.inkSoft,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    marginTop: 2,
  },
  actionButton: {
    flex: 1,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  diningText: {
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '700',
    color: colors.moss,
  },
  notDiningText: {
    flexShrink: 1,
    color: colors.inkSoft,
  },
});

export default MealAttendancePanel;
