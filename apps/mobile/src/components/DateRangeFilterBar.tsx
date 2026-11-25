/**
 * 日期与日期区间筛选栏（餐次记录 / 我的订单共用）。
 *
 * v1.6：去掉「昨天」，快捷预设只留「今天 / 近 7 天 / 自选」+ 交互式日历浮层。
 *
 * v1.9 修的是「记录页的自选区间没做完」：
 *  ① 已经处于 CUSTOM 态时再点「自选区间」毫无反应 —— SegmentedCapsule 以前会
 *     在 `active` 时直接早退，现在用 `allowReselectKeys` 放行这个动作型选项；
 *  ② RANGE 只点了开始日（draftEnd === null）时确认按钮还能按、文案还会变成单日 ——
 *     现在明确「第 1 步选开始 → 第 2 步选结束」，没选完结束日按钮直接置灰；
 *  ③ 多日区间点「‹ 前一天」会把区间塌缩成单日 —— 现在按区间跨度整体平移。
 */
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { addDaysToCalendarDate, todayCalendarDate } from '../services/mock-data';
import type { OrderDateRange } from '../store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../theme/tokens';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';
import { SegmentedCapsule } from './SegmentedCapsule';

export type DateFilterPreset = 'TODAY' | 'WEEK' | 'CUSTOM';
type PickerMode = 'SINGLE' | 'RANGE';

export interface DateRangeFilterBarProps {
  preset: DateFilterPreset;
  range: OrderDateRange;
  onChange: (nextPreset: DateFilterPreset, nextRange: OrderDateRange) => void;
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

/** 浮层里的快捷区间胶囊 */
const QUICK_RANGES = [
  { key: '3D', label: '近 3 天', days: 3 },
  { key: '7D', label: '近 7 天', days: 7 },
  { key: '30D', label: '近 30 天', days: 30 },
  { key: 'MONTH', label: '本月', days: 0 },
] as const;

function parseDateParts(dateStr: string): { year: number; month: number; day: number } {
  const parts = dateStr.split('-');
  const y = Number(parts[0] ?? '2026');
  const m = Number(parts[1] ?? '1');
  const d = Number(parts[2] ?? '1');
  return {
    year: Number.isFinite(y) && y > 0 ? y : 2026,
    month: Number.isFinite(m) && m >= 1 && m <= 12 ? m : 1,
    day: Number.isFinite(d) && d >= 1 && d <= 31 ? d : 1,
  };
}

function formatYmd(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** 2026-03-05 → 03/05，日历摘要里比完整日期好读 */
function formatMd(ymd: string): string {
  return ymd.length >= 10 ? `${ymd.slice(5, 7)}/${ymd.slice(8, 10)}` : ymd;
}

/** 含首尾的天数：同一天 = 1 天 */
function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00`);
  const b = Date.parse(`${to}T00:00:00`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    return 1;
  }
  return Math.max(1, Math.round(Math.abs(b - a) / 86_400_000) + 1);
}

function buildMonthGrid(year: number, month: number): (string | null)[] {
  const firstDayOfWeek = new Date(year, month - 1, 1).getDay();
  const daysInMonth = new Date(year, month, 0).getDate();
  const cells: (string | null)[] = [];
  for (let i = 0; i < firstDayOfWeek; i += 1) {
    cells.push(null);
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(formatYmd(year, month, day));
  }
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }
  return cells;
}

function rangeLabel(range: OrderDateRange): string {
  if (range.date) {
    return range.date;
  }
  if (range.fromDate && range.toDate) {
    return range.fromDate === range.toDate
      ? range.fromDate
      : `${range.fromDate} ~ ${range.toDate}`;
  }
  return range.fromDate ?? range.toDate ?? todayCalendarDate();
}

export function DateRangeFilterBar({ preset, range, onChange }: DateRangeFilterBarProps) {
  const today = todayCalendarDate();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerMode, setPickerMode] = useState<PickerMode>('SINGLE');

  const anchorDate = range.date ?? range.toDate ?? range.fromDate ?? today;
  const anchorParts = parseDateParts(anchorDate);

  const [viewYear, setViewYear] = useState(anchorParts.year);
  const [viewMonth, setViewMonth] = useState(anchorParts.month);
  const [draftSingle, setDraftSingle] = useState(anchorDate);
  const [draftStart, setDraftStart] = useState(range.fromDate ?? anchorDate);
  const [draftEnd, setDraftEnd] = useState<string | null>(
    range.toDate ?? (range.date ? null : anchorDate),
  );

  const monthCells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);

  /** 多日区间：左右翻页按整段平移，不能把用户自选的区间塌缩成单日 */
  const multiDay = Boolean(
    range.fromDate && range.toDate && range.fromDate !== range.toDate,
  );

  const syncViewTo = (ymd: string) => {
    const parts = parseDateParts(ymd);
    setViewYear(parts.year);
    setViewMonth(parts.month);
  };

  const openPicker = (preferredMode?: PickerMode) => {
    const isCurrentlyRange = Boolean(
      range.fromDate && range.toDate && range.fromDate !== range.toDate,
    );
    const nextMode = preferredMode ?? (isCurrentlyRange ? 'RANGE' : 'SINGLE');
    setPickerMode(nextMode);

    if (nextMode === 'RANGE') {
      // 起止日都齐了 → 回填整段；只有单日 → 把结束日留空，明确引导用户点第 2 步
      const start = range.fromDate ?? range.date ?? today;
      const end = isCurrentlyRange ? (range.toDate ?? null) : null;
      setDraftStart(start);
      setDraftEnd(end);
      // 打开 RANGE 时日历必须落在「开始日期」所在的月份，否则用户看到的是一屏别的月份
      syncViewTo(start);
    } else {
      const single = range.date ?? range.toDate ?? today;
      setDraftSingle(single);
      setDraftStart(range.fromDate ?? single);
      setDraftEnd(range.toDate ?? single);
      syncViewTo(single);
    }
    setPickerOpen(true);
  };

  const selectPreset = (nextPreset: DateFilterPreset) => {
    if (nextPreset === 'TODAY') {
      onChange('TODAY', { date: today });
      return;
    }
    if (nextPreset === 'WEEK') {
      onChange('WEEK', { fromDate: addDaysToCalendarDate(today, -6), toDate: today });
      return;
    }
    openPicker('RANGE');
  };

  /**
   * 点中间那颗「📅 … ▾」时间胶囊：**永远**完整弹出日历（v1.9.1 问题 3）。
   * 多日区间直接用 RANGE 打开并回填整段起止日；单日（TODAY / CUSTOM 单天）用 SINGLE 打开，
   * 顶部仍可一键切「具体某一天 / 日期区间（起止日）」。
   * 以前用户点了没反应，是因为 BottomSheet 里的日历被压成了 0px 高（见 BottomSheet 文件头）。
   */
  const openCalendarFromPill = () => {
    openPicker(multiDay ? 'RANGE' : undefined);
  };

  const shiftByDay = (delta: number) => {
    const base = range.date ?? range.toDate ?? today;
    const nextDate = addDaysToCalendarDate(base, delta);
    onChange(nextDate === today ? 'TODAY' : 'CUSTOM', { date: nextDate });
  };

  /** 多日区间整体平移：跨度保持不变（近 7 天往前翻还是 7 天） */
  const shiftPeriod = (delta: number) => {
    const from = range.fromDate ?? range.toDate ?? today;
    const to = range.toDate ?? range.fromDate ?? today;
    const span = daysBetween(from, to);
    const step = delta * span;
    onChange('CUSTOM', {
      fromDate: addDaysToCalendarDate(from, step),
      toDate: addDaysToCalendarDate(to, step),
    });
  };

  const stepBack = () => {
    if (multiDay) {
      shiftPeriod(-1);
      return;
    }
    shiftByDay(-1);
  };

  const stepForward = () => {
    if (multiDay) {
      shiftPeriod(1);
      return;
    }
    shiftByDay(1);
  };

  const shiftMonth = (delta: number) => {
    let nextMonth = viewMonth + delta;
    let nextYear = viewYear;
    if (nextMonth < 1) {
      nextMonth = 12;
      nextYear -= 1;
    } else if (nextMonth > 12) {
      nextMonth = 1;
      nextYear += 1;
    }
    setViewYear(nextYear);
    setViewMonth(nextMonth);
  };

  /** 浮层里的快捷区间：一键填好起止日，并把日历同步到开始日所在月份 */
  const applyQuickRange = (days: number) => {
    let from: string;
    let to: string;
    if (days <= 0) {
      // 本月：从当月 1 号到今天（跨月时自然就是「本月至今」）
      const parts = parseDateParts(today);
      from = formatYmd(parts.year, parts.month, 1);
      to = today;
    } else {
      from = addDaysToCalendarDate(today, -(days - 1));
      to = today;
    }
    setPickerMode('RANGE');
    setDraftStart(from);
    setDraftEnd(to);
    syncViewTo(from);
  };

  const handleTapDay = (ymd: string) => {
    if (pickerMode === 'SINGLE') {
      setDraftSingle(ymd);
      return;
    }
    // 起止都齐了 → 这次点击是「新一轮区间的开始」，先把结束日清空
    if (draftStart && draftEnd) {
      setDraftStart(ymd);
      setDraftEnd(null);
      return;
    }
    if (!draftStart) {
      setDraftStart(ymd);
      setDraftEnd(null);
      return;
    }
    if (ymd < draftStart) {
      // 点早了：自动交换起止，省得用户自己重来
      setDraftEnd(draftStart);
      setDraftStart(ymd);
      return;
    }
    // 同一天 = 单日区间
    setDraftEnd(ymd);
  };

  const rangeDays = draftEnd ? daysBetween(draftStart, draftEnd) : 0;
  const rangeReady = pickerMode === 'SINGLE' || draftEnd !== null;

  const confirmPicker = () => {
    if (pickerMode === 'SINGLE') {
      onChange(draftSingle === today ? 'TODAY' : 'CUSTOM', { date: draftSingle });
    } else {
      // 没选结束日就不该走到这里（按钮已置灰），兜底也不静默当单日提交
      if (!draftEnd) {
        return;
      }
      const [from, to] =
        draftEnd < draftStart ? [draftEnd, draftStart] : [draftStart, draftEnd];
      onChange('CUSTOM', from === to ? { date: from } : { fromDate: from, toDate: to });
    }
    setPickerOpen(false);
  };

  const confirmLabel =
    pickerMode === 'SINGLE'
      ? `查询 ${formatMd(draftSingle)}`
      : !draftEnd
        ? '请先点选结束日期'
        : `查询 ${formatMd(draftStart)} ~ ${formatMd(draftEnd)}（共 ${rangeDays} 天）`;

  return (
    <View style={styles.wrap}>
      <SegmentedCapsule
        options={[
          { key: 'TODAY', label: '今天' },
          { key: 'WEEK', label: '近 7 天' },
          { key: 'CUSTOM', label: '自选区间' },
        ]}
        value={preset}
        onChange={selectPreset}
        // 「自选区间」是动作型选项：已经是 CUSTOM 时再点也必须能重新唤起日历
        allowReselectKeys={['CUSTOM']}
        size="sm"
        tone="ink"
      />

      <View style={styles.stepper}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={multiDay ? '上一周期' : '前一天'}
          onPress={stepBack}
          style={styles.stepBtn}
        >
          <Text style={styles.stepBtnText}>{multiDay ? '‹ 上期' : '‹ 前一天'}</Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="点击选择具体日期或日期区间"
          onPress={openCalendarFromPill}
          style={[
            styles.dateDisplay,
            preset === 'CUSTOM' ? styles.dateDisplayActive : null,
          ]}
        >
          <Text
            style={[
              styles.dateDisplayText,
              preset === 'CUSTOM' ? styles.dateDisplayTextActive : null,
            ]}
            numberOfLines={1}
          >
            📅 {rangeLabel(range)} ▾
          </Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={multiDay ? '下一周期' : '后一天'}
          onPress={stepForward}
          style={styles.stepBtn}
        >
          <Text style={styles.stepBtnText}>{multiDay ? '下期 ›' : '后一天 ›'}</Text>
        </Pressable>
      </View>

      <BottomSheet
        visible={pickerOpen}
        onClose={() => setPickerOpen(false)}
        title="选择查询时间"
        subtitle="可以查具体某一天，也可以查某一天到某一天的区间"
        footer={
          <Button
            label={confirmLabel}
            size="lg"
            fullWidth
            disabled={!rangeReady}
            onPress={confirmPicker}
          />
        }
      >
        <SegmentedCapsule
          options={[
            { key: 'SINGLE', label: '具体某一天' },
            { key: 'RANGE', label: '日期区间（起止日）' },
          ]}
          value={pickerMode}
          onChange={(next) => {
            setPickerMode(next);
            if (next === 'RANGE') {
              // 从单日切到区间：日历回到开始日所在月份，结束日留空等用户点
              setDraftStart(draftSingle);
              setDraftEnd(null);
              syncViewTo(draftSingle);
            } else {
              setDraftSingle(draftEnd ?? draftStart);
              syncViewTo(draftEnd ?? draftStart);
            }
          }}
          tone="card"
          size="sm"
        />

        {pickerMode === 'RANGE' ? (
          <>
            {/* 两步引导：① 开始日期 → ② 结束日期 */}
            <View style={styles.rangeSummary}>
              <View style={[styles.rangeBadge, styles.rangeBadgeDone]}>
                <Text style={styles.rangeBadgeLabel}>① 开始日期</Text>
                <Text style={styles.rangeBadgeValue}>{draftStart}</Text>
              </View>
              <Text style={styles.rangeArrow}>→</Text>
              <View
                style={[
                  styles.rangeBadge,
                  draftEnd ? styles.rangeBadgeDone : styles.rangeBadgePending,
                ]}
              >
                <Text style={styles.rangeBadgeLabel}>② 结束日期</Text>
                <Text
                  style={[
                    styles.rangeBadgeValue,
                    draftEnd ? null : styles.rangeBadgeValuePending,
                  ]}
                >
                  {draftEnd ?? '待点选'}
                </Text>
              </View>
            </View>

            <Text
              style={[
                typography.caption,
                draftEnd ? styles.stepHintDone : styles.stepHintPending,
              ]}
            >
              {draftEnd
                ? `已选 ${formatMd(draftStart)} ~ ${formatMd(draftEnd)}，共 ${rangeDays} 天`
                : '第 2 步：请点选结束日期（再点同一天可选单日）'}
            </Text>

            {/* 快捷区间：不想一格格点就一键填好 */}
            <View style={styles.quickRow}>
              {QUICK_RANGES.map((item) => (
                <Pressable
                  key={item.key}
                  accessibilityRole="button"
                  accessibilityLabel={`快捷选择 ${item.label}`}
                  onPress={() => applyQuickRange(item.days)}
                  style={styles.quickChip}
                >
                  <Text style={styles.quickChipText}>{item.label}</Text>
                </Pressable>
              ))}
            </View>
          </>
        ) : (
          <Text style={[typography.caption, styles.modeHint]}>
            点选下方日历中的任意一天即可查询当天记录
          </Text>
        )}

        {/* 月份切换头 */}
        <View style={styles.monthBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="上个月"
            onPress={() => shiftMonth(-1)}
            style={styles.monthNavBtn}
            hitSlop={8}
          >
            <Text style={styles.monthNavText}>‹ 上月</Text>
          </Pressable>
          <Text style={styles.monthTitle}>
            {viewYear} 年 {viewMonth} 月
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="下个月"
            onPress={() => shiftMonth(1)}
            style={styles.monthNavBtn}
            hitSlop={8}
          >
            <Text style={styles.monthNavText}>下月 ›</Text>
          </Pressable>
        </View>

        {/* 星期头 */}
        <View style={styles.weekRow}>
          {WEEKDAYS.map((day) => (
            <Text key={day} style={styles.weekCell}>
              {day}
            </Text>
          ))}
        </View>

        {/* 日历格子 */}
        <View style={styles.grid}>
          {monthCells.map((ymd, index) => {
            if (!ymd) {
              return <View key={`empty-${index}`} style={styles.daySlot} />;
            }
            const dayNum = Number(ymd.slice(8));
            const isToday = ymd === today;
            const isSelectedSingle = pickerMode === 'SINGLE' && ymd === draftSingle;
            const isRangeEdge =
              pickerMode === 'RANGE' &&
              (ymd === draftStart || (draftEnd !== null && ymd === draftEnd));
            const isInRange =
              pickerMode === 'RANGE' &&
              draftEnd !== null &&
              ymd > draftStart &&
              ymd < draftEnd;
            const active = isSelectedSingle || isRangeEdge;

            return (
              <Pressable
                key={ymd}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => handleTapDay(ymd)}
                style={[
                  styles.daySlot,
                  isInRange ? styles.daySlotInRange : null,
                ]}
              >
                <View
                  style={[
                    styles.dayCircle,
                    active ? styles.dayCircleActive : null,
                    isToday && !active ? styles.dayCircleToday : null,
                  ]}
                >
                  <Text
                    style={[
                      styles.dayText,
                      active ? styles.dayTextActive : null,
                      isToday && !active ? styles.dayTextToday : null,
                    ]}
                  >
                    {dayNum}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: space.xs,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  stepBtn: {
    minHeight: 36,
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
    justifyContent: 'center',
  },
  stepBtnText: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkSoft,
    fontWeight: '600',
  },
  dateDisplay: {
    flex: 1,
    minHeight: 36,
    borderRadius: radius.pill,
    backgroundColor: colors.bgSunken,
    borderWidth: hairline,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.sm,
  },
  dateDisplayActive: {
    backgroundColor: colors.cinnabarWash,
    borderColor: colors.cinnabar,
  },
  dateDisplayText: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '600',
    color: colors.ink,
  },
  dateDisplayTextActive: {
    color: colors.cinnabar,
  },
  modeHint: {
    color: colors.inkMuted,
    textAlign: 'center',
  },
  rangeSummary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  rangeBadge: {
    flex: 1,
    borderRadius: radius.sm,
    borderWidth: hairline,
    borderColor: colors.line,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    alignItems: 'center',
    gap: 1,
  },
  rangeBadgeDone: {
    backgroundColor: colors.bgSunken,
  },
  // ② 还没选：朱砂描边提示「现在该点这一步」
  rangeBadgePending: {
    backgroundColor: colors.cinnabarWash,
    borderColor: colors.cinnabar,
  },
  rangeBadgeLabel: {
    fontFamily: fonts.body,
    fontSize: 11,
    color: colors.inkMuted,
  },
  rangeBadgeValue: {
    fontFamily: fonts.num,
    fontSize: 13,
    fontWeight: '700',
    color: colors.ink,
  },
  rangeBadgeValuePending: {
    color: colors.cinnabar,
    fontFamily: fonts.body,
  },
  rangeArrow: {
    fontFamily: fonts.num,
    fontSize: 14,
    color: colors.inkMuted,
  },
  stepHintPending: {
    color: colors.cinnabar,
    fontWeight: '600',
    textAlign: 'center',
  },
  stepHintDone: {
    color: colors.moss,
    fontWeight: '600',
    textAlign: 'center',
  },
  quickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  quickChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    minHeight: 30,
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
  },
  quickChipText: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  monthBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  monthNavBtn: {
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.bgSunken,
  },
  monthNavText: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  monthTitle: {
    fontFamily: fonts.brand,
    fontSize: 16,
    fontWeight: '700',
    color: colors.ink,
  },
  weekRow: {
    flexDirection: 'row',
  },
  weekCell: {
    width: '14.2857%',
    textAlign: 'center',
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkMuted,
    paddingBottom: 4,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  daySlot: {
    width: '14.2857%',
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  daySlotInRange: {
    backgroundColor: colors.cinnabarWash,
  },
  dayCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayCircleActive: {
    backgroundColor: colors.cinnabar,
  },
  dayCircleToday: {
    borderWidth: 1,
    borderColor: colors.cinnabar,
  },
  dayText: {
    fontFamily: fonts.num,
    fontSize: 14,
    color: colors.ink,
  },
  dayTextActive: {
    color: colors.onCinnabar,
    fontWeight: '700',
  },
  dayTextToday: {
    color: colors.cinnabar,
    fontWeight: '700',
  },
});

export default DateRangeFilterBar;
