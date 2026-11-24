/**
 * 日期与日期区间筛选栏（餐次记录 / 我的订单共用）。
 *
 * v1.6 升级：
 *  - 去掉「昨天」冗余选项，快捷预设仅保留「今天 / 近 7 天 / 自选」；
 *  - 点击中间日期条弹出交互式日历 BottomSheet，支持切换「具体某一天」或「日期区间（起止日）」；
 *  - 纯跨端实现（iOS / Android / Web 表现完全一致），不依赖额外原生日期选择器。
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
  const [draftEnd, setDraftEnd] = useState<string | null>(range.toDate ?? anchorDate);

  const monthCells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);

  const openPicker = (preferredMode?: PickerMode) => {
    const isCurrentlyRange = Boolean(
      range.fromDate && range.toDate && range.fromDate !== range.toDate,
    );
    const nextMode = preferredMode ?? (isCurrentlyRange ? 'RANGE' : 'SINGLE');
    const base = range.date ?? range.fromDate ?? today;
    const parts = parseDateParts(base);
    setPickerMode(nextMode);
    setViewYear(parts.year);
    setViewMonth(parts.month);
    setDraftSingle(range.date ?? range.toDate ?? today);
    setDraftStart(range.fromDate ?? range.date ?? today);
    setDraftEnd(range.toDate ?? range.date ?? today);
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

  const shiftByDay = (delta: number) => {
    const base = range.date ?? range.toDate ?? today;
    const nextDate = addDaysToCalendarDate(base, delta);
    onChange(nextDate === today ? 'TODAY' : 'CUSTOM', { date: nextDate });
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

  const handleTapDay = (ymd: string) => {
    if (pickerMode === 'SINGLE') {
      setDraftSingle(ymd);
      return;
    }
    if (!draftStart || (draftStart && draftEnd)) {
      setDraftStart(ymd);
      setDraftEnd(null);
      return;
    }
    if (ymd < draftStart) {
      setDraftEnd(draftStart);
      setDraftStart(ymd);
    } else {
      setDraftEnd(ymd);
    }
  };

  const confirmPicker = () => {
    if (pickerMode === 'SINGLE') {
      onChange(draftSingle === today ? 'TODAY' : 'CUSTOM', { date: draftSingle });
    } else {
      const from = draftStart;
      const to = draftEnd ?? draftStart;
      onChange('CUSTOM', from === to ? { date: from } : { fromDate: from, toDate: to });
    }
    setPickerOpen(false);
  };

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
        size="sm"
        tone="ink"
      />

      <View style={styles.stepper}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="前一天"
          onPress={() => shiftByDay(-1)}
          style={styles.stepBtn}
        >
          <Text style={styles.stepBtnText}>‹ 前一天</Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="点击选择具体日期或日期区间"
          onPress={() => openPicker()}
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
          accessibilityLabel="后一天"
          onPress={() => shiftByDay(1)}
          style={styles.stepBtn}
        >
          <Text style={styles.stepBtnText}>后一天 ›</Text>
        </Pressable>
      </View>

      <BottomSheet
        visible={pickerOpen}
        onClose={() => setPickerOpen(false)}
        title="选择查询时间"
        subtitle="可以查具体某一天，也可以查某一天到某一天的区间"
        footer={
          <Button
            label={
              pickerMode === 'SINGLE'
                ? `查询 ${draftSingle}`
                : `查询 ${draftStart} ~ ${draftEnd ?? draftStart}`
            }
            size="lg"
            fullWidth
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
          onChange={setPickerMode}
          tone="card"
          size="sm"
        />

        {pickerMode === 'RANGE' ? (
          <View style={styles.rangeSummary}>
            <View style={styles.rangeBadge}>
              <Text style={styles.rangeBadgeLabel}>开始日期</Text>
              <Text style={styles.rangeBadgeValue}>{draftStart}</Text>
            </View>
            <Text style={styles.rangeArrow}>→</Text>
            <View style={styles.rangeBadge}>
              <Text style={styles.rangeBadgeLabel}>结束日期</Text>
              <Text style={styles.rangeBadgeValue}>
                {draftEnd ?? '请再点一个日期'}
              </Text>
            </View>
          </View>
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
    backgroundColor: colors.bgSunken,
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    alignItems: 'center',
    gap: 1,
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
  rangeArrow: {
    fontFamily: fonts.num,
    fontSize: 14,
    color: colors.inkMuted,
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
