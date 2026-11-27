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
 *
 *  v2.3.1 需求 3：条上的人数文案本身可点，点开在**条下方内联**列出「谁回家吃饭」
 *  （昵称 / 大厨 / 各自期望开饭时间 / 回家团聚），仍然严禁任何 Modal。
 *  名单与开饭时间两处展开互斥，且切餐次 / 切日期时必须一起收起，
 *  否则上一条晚餐的名单会残留在明天早餐的卡片里。
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import type {
  AttendanceDisplayStatus,
  AttendanceStatus,
  MealAttendanceEntry,
  MealSlotAttendance,
} from '@eatzy/shared';

import { ChevronDown, ChevronUp } from 'lucide-react-native';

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
  /** v2.3.1：回家吃饭名单的内联展开态（与 timeOpen 互斥） */
  const [rosterOpen, setRosterOpen] = useState(false);

  const members: MealAttendanceEntry[] = slot?.members ?? [];
  const diningMembers = members.filter((member) => member.status === 'DINING');
  const diningCount = Math.max(1, slot?.diningCount ?? diningMembers.length ?? 1);
  const effectiveStatus: AttendanceDisplayStatus = myStatus ?? slot?.myStatus ?? 'UNCONFIRMED';
  const diningNames = diningMembers.map((member) => member.nickname).join('、');

  /**
   * 切餐次 / 切日期就重置两个展开态：
   * 面板是跟着「当前这一餐」的 slot 走的，展开态留着会把上一餐的名单带到下一餐。
   */
  useEffect(() => {
    setRosterOpen(false);
    setTimeOpen(false);
  }, [slot?.mealDate, slot?.mealType]);

  // T-051 P2-1：若刷新后成员列表变空，自动收起展开面板，避免开关消失却关不掉
  useEffect(() => {
    if (members.length === 0 && rosterOpen) {
      setRosterOpen(false);
    }
  }, [members.length, rosterOpen]);

  /** 名单与时间行互斥展开：两行同时撑开会把菜品列表挤到屏幕外 */
  const toggleRoster = () => {
    const next = !rosterOpen;
    setRosterOpen(next);
    if (next) {
      setTimeOpen(false);
    }
  };

  const toggleTime = () => {
    const next = !timeOpen;
    setTimeOpen(next);
    if (next) {
      setRosterOpen(false);
    }
  };

  /**
   * 非「回家吃饭」的成员：分类压成一行小字，只在真有这类人时出现。
   * 「异地」优先：异地的人不管表没表态，归到异地那一类，不能同时出现在「不回」里重复一遍。
   */
  const notDiningMembers = members.filter(
    (member) => member.status === 'NOT_DINING' && member.isAwayFromChef !== true,
  );
  const unconfirmedMembers = members.filter(
    (member) => member.status === 'UNCONFIRMED' && !member.isAwayFromChef,
  );
  const awayPendingMembers = members.filter(
    (member) => member.isAwayFromChef === true && member.status !== 'DINING',
  );
  const othersLine = [
    notDiningMembers.length > 0
      ? `不回：${notDiningMembers.map((member) => member.nickname).join('、')}`
      : null,
    unconfirmedMembers.length > 0
      ? `未表态：${unconfirmedMembers.map((member) => member.nickname).join('、')}`
      : null,
    awayPendingMembers.length > 0
      ? `异地：${awayPendingMembers.map((member) => member.nickname).join('、')}`
      : null,
  ]
    .filter((line): line is string => line !== null)
    .join(' · ');

  const rosterChevron = rosterOpen ? (
    <ChevronUp size={13} strokeWidth={2.6} color={colors.inkMuted} />
  ) : (
    <ChevronDown size={13} strokeWidth={2.6} color={colors.inkMuted} />
  );

  /** 内联人员明细（新中式紧凑胶囊）：严禁 Modal，只在本条下方展开 */
  const rosterPanel = rosterOpen ? (
    <View style={styles.roster}>
      {/* 名单为空时不说「N 人」：slot 未拉到时 diningCount 有个保底 1，会凭空多出一个人 */}
      <Text style={styles.rosterTitle}>
        {`回家吃饭（${diningMembers.length > 0 ? diningCount : 0} 人）`}
      </Text>
      {diningMembers.length > 0 ? (
        <View style={styles.rosterList}>
          {diningMembers.map((member) => (
            <View key={member.userId} style={styles.rosterPill}>
              <Text style={styles.rosterName} numberOfLines={1}>
                {member.nickname}
              </Text>
              {member.role === 'CHEF' ? (
                <Text style={styles.rosterChefTag}>大厨</Text>
              ) : null}
              {member.expectedServeTime ? (
                <Text style={styles.rosterTime}>⏰ {member.expectedServeTime}</Text>
              ) : null}
              {member.isAwayFromChef ? (
                <Text style={styles.rosterAwayTag}>回家团聚</Text>
              ) : null}
            </View>
          ))}
        </View>
      ) : (
        <Text style={styles.rosterEmpty}>还没人确认回家吃饭</Text>
      )}
      {othersLine.length > 0 ? (
        <Text style={styles.rosterOthers} numberOfLines={2}>
          {othersLine}
        </Text>
      ) : null}
    </View>
  ) : null;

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
      onPress={toggleTime}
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
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${compactLabel}，点击${rosterOpen ? '收起' : '展开'}回家吃饭名单`}
            accessibilityState={{ expanded: rosterOpen }}
            // bar 与 barMainPress 均保证 minHeight: 44，不依赖超父边界的 hitSlop（T-051 P1-1）
            hitSlop={{ left: 6, right: 6 }}
            onPress={toggleRoster}
            style={styles.barMainPress}
          >
            <Text style={styles.barMain} numberOfLines={1}>
              {compactLabel}
              {diningNames.length > 0 ? (
                <Text style={styles.barSub}>（{diningNames}）</Text>
              ) : null}
            </Text>
            {rosterChevron}
          </Pressable>
          {timeChip}
        </View>
        {rosterPanel}
        {timeRow}
      </View>
    );
  }

  // 未确认：唯一允许占两行的场景，因为这里「等你表态」
  if (effectiveStatus === 'UNCONFIRMED') {
    const promptHeadContent = (
      <>
        <Text style={styles.promptTitle} numberOfLines={1}>
          🏠 本餐回家吃饭吗？
        </Text>
        <View style={styles.promptCountWrap}>
          <Text style={styles.promptCount} numberOfLines={1}>
            {awayFromChef ? '异地 · 回家再点' : `已有 ${diningCount} 人`}
          </Text>
          {members.length > 0 ? rosterChevron : null}
        </View>
      </>
    );
    return (
      <View style={[styles.prompt, style]}>
        {members.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`本餐回家吃饭吗，已有 ${diningCount} 人回家，点击${rosterOpen ? '收起' : '展开'}名单`}
            accessibilityState={{ expanded: rosterOpen }}
            onPress={toggleRoster}
            style={styles.promptHead}
          >
            {promptHeadContent}
          </Pressable>
        ) : (
          <View style={styles.promptHead}>{promptHeadContent}</View>
        )}
        {rosterPanel}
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
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${
            dining ? `回家吃，${diningCount}人` : `本餐不回，${diningCount}人吃`
          }，点击${rosterOpen ? '收起' : '展开'}回家吃饭名单`}
          accessibilityState={{ expanded: rosterOpen }}
          hitSlop={{ left: 6, right: 6 }}
          onPress={toggleRoster}
          style={styles.barMainPress}
        >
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
          {rosterChevron}
        </Pressable>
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
      {rosterPanel}
      {timeRow}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 4,
  },
  // 单行胶囊条：minHeight 44 保证可展开名单按钮的触控热区真实达标（T-051 P1-1）
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    minHeight: 44,
    paddingHorizontal: 10,
    paddingVertical: 2,
    borderWidth: hairline,
    borderColor: colors.line,
    borderRadius: radius.pill,
    backgroundColor: colors.bgSunken,
  },
  barMainPress: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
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
  /** v2.3.1 内联人员明细：新中式紧凑面板（不用 Modal，直接在条下方展开） */
  roster: {
    gap: 6,
    padding: 10,
    borderWidth: hairline,
    borderColor: colors.line,
    borderRadius: radius.md,
    backgroundColor: colors.bgCard,
  },
  rosterTitle: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '700',
    color: colors.inkSoft,
  },
  rosterList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  // 每人一枚胶囊：昵称 + 身份 / 时间 / 团聚标记，只读不点，不必 44pt；限宽防长昵称撑破行
  rosterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: '100%',
    paddingHorizontal: 8,
    paddingVertical: 4,
    minHeight: 28,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
  },
  rosterName: {
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '600',
    color: colors.ink,
  },
  rosterChefTag: {
    fontFamily: fonts.body,
    fontSize: 10,
    fontWeight: '700',
    color: colors.cinnabar,
  },
  rosterTime: {
    fontFamily: fonts.num,
    fontSize: 11,
    color: colors.inkMuted,
  },
  rosterAwayTag: {
    fontFamily: fonts.body,
    fontSize: 10,
    color: colors.moss,
  },
  rosterEmpty: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkMuted,
  },
  // 不回 / 未表态 / 异地：一行小字分类带过，不占一屏
  rosterOthers: {
    fontFamily: fonts.body,
    fontSize: 11,
    lineHeight: 15,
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
  /** 未确认态标题整行可点开名单：minHeight 44 保证触控热区真实达标（T-051 P1-1） */
  promptHead: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    gap: space.xs,
  },
  promptTitle: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '700',
    color: colors.ink,
  },
  promptCountWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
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