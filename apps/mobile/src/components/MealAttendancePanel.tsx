/**
 * 本餐「是否回家吃饭」（v2.0：紧凑单行条 + 个人期望开饭时间胶囊）。
 *
 * 一份组件吃三种视角，因为这三段文案必须永远一致——分散到厨房看板与三餐看板各写一遍，
 * 必然出现「厨房说 2 人、食客看到 3 人」这种最伤信任的偏差。
 *
 *  v1.9 高度纪律（v1.8 那版把空间全吃光了，菜品列表被挤到首屏之外）：
 *    只读 / 已确认 → 一条 38~42pt 的紧凑单行胶囊条，最多右侧两枚 28pt 胶囊；
 *    未确认       → 紧凑两行（标题 + 人数 / 并排两颗 sm 按钮），表态完就收回单行。
 *  绝不再用 44pt 高的 Button 堆叠成卡片。
 *
 *  v2.0 新增 ⏰ 胶囊：点一下在**条下方**展开快捷时间（不是 Modal！）。
 *  为什么不用弹层：三餐页已经有一个「大厨今日菜单」的 BottomSheet，
 *  这里再弹一个就是 Modal 套 Modal 的隐患；纵向展开 6 行胶囊，成本几乎为零。
 */
import { useState } from 'react';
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
  isChef: boolean;
  /**
   * 只读：大厨视角，或**餐次已结束**的食客视角。
   * 只展示一行人数信息，任何「我回家吃 / 这顿不回」都不出现。
   */
  readOnly?: boolean;
  /**
   * v2.3 需求 1：当前食客本餐已经点了菜（有效菜或有效心愿菜）。
   * 已经点菜的人显然就是回家吃，再问他一句只是噪音；
   * 所以整块询问卡与「改不回」都收掉，只留人数 + 开饭时间。
   * 与 `readOnly` 故意解耦：开饭时间仍然可改（没开火、没锁单就该能改）。
   */
  alreadyOrdered?: boolean;
  /**
   * v2.3 需求 3：我与大厨异地（来自 `slot.myIsAwayFromChef`）。
   * 异地的人「这顿不回」是无意义的，所以只给他「我回家吃」。
   */
  awayFromChef?: boolean;
  busy?: boolean;
  /** v2.0：我自己的期望开饭时间（HH:mm）；null = 还没定 */
  myServeTime?: string | null;
  /** v2.0：服务端综合建议时间（大厨视角读一行就够） */
  suggestedServeTime?: string | null;
  /** v2.0：快捷时间选项（页面按餐次传，组件不依赖餐次枚举） */
  serveTimeOptions?: readonly string[];
  /** v2.0：点时间胶囊回调；传 null = 清除。不传则不显示时间入口 */
  onEditServeTime?: (time: string | null) => void;
  /** v2.0：时间提交中（避免连点） */
  serveTimeBusy?: boolean;
  /**
   * v2.0 P1-3：已开火 → 时间冻结。
   * 主动渲染「⏰ 已开火，时间锁定」的禁用胶囊，而不是让用户点开时间行、
   * 选完才被服务端 E4015 打回。
   */
  serveTimeLocked?: boolean;
  onSetStatus: (status: AttendanceStatus) => void;
  style?: StyleProp<ViewStyle>;
}

export function MealAttendancePanel({
  slot,
  myStatus,
  isChef,
  readOnly = false,
  alreadyOrdered = false,
  awayFromChef = false,
  busy = false,
  myServeTime,
  suggestedServeTime,
  serveTimeOptions = [],
  onEditServeTime,
  serveTimeBusy = false,
  serveTimeLocked = false,
  onSetStatus,
  style,
}: MealAttendancePanelProps) {
  const [timeOpen, setTimeOpen] = useState(false);

  const diningMembers = (slot?.members ?? []).filter((member) => member.status === 'DINING');
  const diningCount = Math.max(1, slot?.diningCount ?? diningMembers.length ?? 1);
  const effectiveStatus: AttendanceDisplayStatus = myStatus ?? slot?.myStatus ?? 'UNCONFIRMED';
  const diningNames = diningMembers.map((member) => member.nickname).join('、');

  /**
   * P1-2：只读面板（餐次已结束 / 只读视角）默认不给改时间；
   * 唯一例外是大厨——他自己的期望时间本来就该在厨房卡里定。
   * 页面在餐次结束后会直接不传 `onEditServeTime`，这里再加一道保险。
   */
  const canEditTime = Boolean(onEditServeTime) && (!readOnly || isChef);
  const timeChipLabel = myServeTime ? `⏰ ${myServeTime}` : '⏰ 定时间';

  /** ⏰ 胶囊：点击展开/收起快捷时间行；已开火时是禁用态锁定胶囊 */
  const timeChip = serveTimeLocked ? (
    <View
      style={[styles.timeChip, styles.timeChipLocked]}
      accessibilityRole="text"
      accessibilityLabel="大厨已开火，开饭时间已锁定"
    >
      <Text style={[styles.timeChipText, styles.timeChipTextLocked]}>⏰ 已开火，时间锁定</Text>
    </View>
  ) : canEditTime ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={myServeTime ? `我希望 ${myServeTime} 开饭，点击修改` : '点上期望开饭时间'}
      accessibilityState={{ expanded: timeOpen }}
      disabled={serveTimeBusy}
      hitSlop={8}
      onPress={() => setTimeOpen((prev) => !prev)}
      style={({ pressed }) => [
        styles.timeChip,
        pressed ? styles.timeChipPressed : null,
        serveTimeBusy ? styles.chipBusy : null,
      ]}
    >
      <Text style={styles.timeChipText}>{serveTimeBusy ? '保存中…' : timeChipLabel}</Text>
    </Pressable>
  ) : suggestedServeTime ? (
    <Text style={styles.barSub}>· ⏰ 建议 {suggestedServeTime}</Text>
  ) : null;

  /** 展开后的快捷时间行：选完自动收起，不额外弹任何浮层 */
  const timeRow = canEditTime && !serveTimeLocked && timeOpen ? (
    <View style={styles.timeRow}>
      {serveTimeOptions.map((time) => {
        const active = myServeTime === time;
        return (
          <Pressable
            key={time}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            disabled={serveTimeBusy}
            onPress={() => {
              onEditServeTime?.(active ? null : time);
              setTimeOpen(false);
            }}
            style={[styles.timeOption, active ? styles.timeOptionActive : null]}
          >
            <Text style={[styles.timeOptionText, active ? styles.timeOptionTextActive : null]}>
              {time}
            </Text>
          </Pressable>
        );
      })}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="清除我的期望时间"
        disabled={serveTimeBusy || !myServeTime}
        onPress={() => {
          onEditServeTime?.(null);
          setTimeOpen(false);
        }}
        style={[styles.timeOption, !myServeTime ? styles.timeOptionDisabled : null]}
      >
        <Text style={styles.timeOptionClear}>清除</Text>
      </Pressable>
    </View>
  ) : null;

  /**
   * 紧凑只读条：
   *  - 大厨 / 餐次已结束：展示「本餐 N 人用餐」；
   *  - v2.3 需求 1：食客在本餐已点菜且当前非 NOT_DINING → 不再问「回不回家」，
   *    只留「本餐 N 人回家」＋ 开饭时间胶囊（锁单后改为 NOT_DINING 时不走此早退，
   *    避免食客失去「改回回家吃」的入口，见 T-049 P0-1）。
   */
  const compactOnly = readOnly || isChef || (alreadyOrdered && effectiveStatus !== 'NOT_DINING');
  if (compactOnly) {
    const compactLabel =
      readOnly || isChef
        ? `🏠 本餐 ${diningCount} 人用餐`
        : `🏠 本餐 ${diningCount} 人回家`;
    return (
      <View style={[styles.root, style]}>
        <View style={styles.bar}>
          <Text style={styles.barMain} numberOfLines={1}>
            {compactLabel}
            {diningNames.length > 0 ? (
              <Text style={styles.barSub}>（{diningNames}）</Text>
            ) : null}
          </Text>
          {timeChip}
        </View>
        {timeRow}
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
            {awayFromChef ? '异地 · 回家再点' : `已有 ${diningCount} 人`}
          </Text>
        </View>
        <View style={styles.promptActions}>
          <Button
            label="🏠 我回家吃"
            size="sm"
            style={awayFromChef ? styles.promptButtonWide : styles.promptButton}
            loading={busy}
            onPress={() => onSetStatus('DINING')}
          />
          {/* v2.3：异地家人只能「回家吃」——「这顿不回」在这里既无意义也会抖动点菜上限 */}
          {awayFromChef ? null : (
            <Button
              label="🚶 这顿不回"
              variant="secondary"
              size="sm"
              style={styles.promptButton}
              disabled={busy}
              onPress={() => onSetStatus('NOT_DINING')}
            />
          )}
        </View>
      </View>
    );
  }

  const dining = effectiveStatus === 'DINING';

  // 已确认：一条紧凑胶囊条，右侧最多两枚 28pt 胶囊（时间 / 改状态）
  return (
    <View style={[styles.root, style]}>
      <View style={styles.bar}>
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
        {dining ? timeChip : null}
        {/* v2.3：异地家人已确认回家后不再给「改不回」（与后端 E4017 一致） */}
        {awayFromChef && dining ? null : (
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
        )}
      </View>
      {timeRow}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 4,
  },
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
  // ⏰ 我自己的期望时间（点开才出现快捷时间行，不弹 Modal）
  timeChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    minHeight: 28,
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.cinnabar,
    backgroundColor: colors.cinnabarWash,
  },
  timeChipPressed: {
    opacity: 0.8,
  },
  timeChipText: {
    fontFamily: fonts.num,
    fontSize: 12,
    fontWeight: '700',
    color: colors.cinnabar,
  },
  chipBusy: {
    opacity: 0.55,
  },
  /** 已开火：时间冻结的禁用胶囊（不响应点击，也不展开时间行） */
  timeChipLocked: {
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
  },
  timeChipTextLocked: {
    fontFamily: fonts.body,
    fontSize: 11,
    fontWeight: '600',
    color: colors.inkMuted,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    paddingHorizontal: 2,
  },
  timeOption: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    minHeight: 28,
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
  },
  timeOptionActive: {
    backgroundColor: colors.cinnabar,
    borderColor: colors.cinnabar,
  },
  timeOptionDisabled: {
    opacity: 0.45,
  },
  timeOptionText: {
    fontFamily: fonts.num,
    fontSize: 12,
    color: colors.inkSoft,
  },
  timeOptionTextActive: {
    color: colors.onCinnabar,
    fontWeight: '700',
  },
  timeOptionClear: {
    fontFamily: fonts.body,
    fontSize: 12,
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
  /** 异地：只剩一颗主按钮，就给它整行宽度 —— 单独孤零零的半行按钮看着像残缺 */
  promptButtonWide: {
    flex: 1,
    minHeight: 44,
  },
});

export default MealAttendancePanel;