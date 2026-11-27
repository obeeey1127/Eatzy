/**
 * 单日日期控制条（餐次记录页专用）。
 *
 * v2.2 需求 3：记录页只保留「今天 + 上一天 / 下一天」。
 *  ① 顶部「今天 / 近 7 天 / 自选区间」三段胶囊、以及浮层里的全部快捷区间
 *     （近 3 天 / 近 7 天 / 近 30 天 / 本月）整块删除——家庭记录一屏就是一顿饭的事，
 *     区间查询在这里是纯噪音，还多占一行首屏；
 *  ② 中间日期胶囊仍然可点，但浮层只剩**单日**日历：点哪天查哪天，没有起止两步；
 *  ③ 「下一天」在已回到今天时置灰，避免一路翻进永远不会有记录的未来日期；
 *  ④ 不在今天时多一颗紧凑「今天」回跳，翻了好几天后一键回来；
 *  ⑤ 内部改用 `useTodayCalendarDate()`，App 常驻跨过 0 点后「今天」判定不会过期。
 */
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTodayCalendarDate } from '../hooks/useTodayCalendarDate';
import { addDaysToCalendarDate } from '../services/mock-data';
import { colors, fonts, hairline, radius, space, typography } from '../theme/tokens';
import { BottomSheet } from './BottomSheet';

export interface DateRangeFilterBarProps {
  /** 当前查询的单日（`YYYY-MM-DD`） */
  date: string;
  /** 换到另一天；只传单日，不再有区间概念 */
  onChange: (nextDate: string) => void;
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

/** 2026-03-05 → 03/05，控制条里比完整日期好读 */
function formatMd(ymd: string): string {
  return ymd.length >= 10 ? `${ymd.slice(5, 7)}/${ymd.slice(8, 10)}` : ymd;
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

export function DateRangeFilterBar({ date, onChange }: DateRangeFilterBarProps) {
  // 需求 5 的老坑：渲染时算一次的 today 在常驻 Tab 上跨 0 点就是过期值
  const today = useTodayCalendarDate();
  const [pickerOpen, setPickerOpen] = useState(false);
  // 日历默认停在当前查询日所在月份：翻了好几天再打开也能直接看到那几天
  const [viewYear, setViewYear] = useState(() => parseDateParts(date).year);
  const [viewMonth, setViewMonth] = useState(() => parseDateParts(date).month);

  const monthCells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);
  const isToday = date === today;

  /**
   * 前后翻一天。未来没有记录可查，所以往后最多翻到今天；
   * 往前不设限（只受本地订单缓存能覆盖到的范围影响，翻不到就是空态）。
   */
  const shiftDay = (delta: number) => {
    const next = addDaysToCalendarDate(date, delta);
    onChange(next > today ? today : next);
  };

  const openPicker = () => {
    const parts = parseDateParts(date);
    setViewYear(parts.year);
    setViewMonth(parts.month);
    setPickerOpen(true);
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

  /** 单日选择：点哪天查哪天，立刻收起浮层，没有第二步确认 */
  const pickDay = (ymd: string) => {
    if (ymd > today) {
      return;
    }
    setPickerOpen(false);
    onChange(ymd);
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.bar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="看前一天"
          hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
          onPress={() => shiftDay(-1)}
          style={styles.stepBtn}
        >
          <Text style={styles.stepBtnText}>‹ 上一天</Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="选择具体日期"
          hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
          onPress={openPicker}
          style={[styles.dateDisplay, isToday ? null : styles.dateDisplayActive]}
        >
          <Text
            style={[styles.dateDisplayText, isToday ? null : styles.dateDisplayTextActive]}
            numberOfLines={1}
          >
            📅 {isToday ? `今天 · ${formatMd(today)}` : date} ▾
          </Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="看下一天"
          accessibilityState={{ disabled: isToday }}
          disabled={isToday}
          hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
          onPress={() => shiftDay(1)}
          style={[styles.stepBtn, isToday ? styles.stepBtnDisabled : null]}
        >
          <Text style={[styles.stepBtnText, isToday ? styles.stepBtnTextDisabled : null]}>
            下一天 ›
          </Text>
        </Pressable>
      </View>

      {/* 翻到历史某天时才出现：一行 26pt 的小胶囊，配纵向 10pt hitSlop 达 ≥44pt 热区（T-046 P2-6） */}
      {isToday ? null : (
        <View style={styles.jumpRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="回到今天"
            hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
            onPress={() => onChange(today)}
            style={styles.jumpBtn}
          >
            <Text style={styles.jumpBtnText}>今天</Text>
          </Pressable>
        </View>
      )}

      <BottomSheet
        visible={pickerOpen}
        onClose={() => setPickerOpen(false)}
        title="选择日期"
        subtitle={date === today ? '今天' : `当前 ${date}`}
      >
        {/* 月份导航 */}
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

        {/* 日历格子：未来的日期直接置灰不可点，避免翻进「永远没记录」的那几天 */}
        <View style={styles.grid}>
          {monthCells.map((ymd, index) => {
            if (!ymd) {
              return <View key={`empty-${index}`} style={styles.daySlot} />;
            }
            const isFuture = ymd > today;
            const active = ymd === date;
            const isTodayCell = ymd === today;
            return (
              <Pressable
                key={ymd}
                accessibilityRole="button"
                accessibilityLabel={ymd}
                accessibilityState={{ selected: active, disabled: isFuture }}
                disabled={isFuture}
                onPress={() => pickDay(ymd)}
                style={styles.daySlot}
              >
                <View
                  style={[
                    styles.dayCircle,
                    active ? styles.dayCircleActive : null,
                    isTodayCell && !active ? styles.dayCircleToday : null,
                  ]}
                >
                  <Text
                    style={[
                      styles.dayText,
                      active ? styles.dayTextActive : null,
                      isFuture ? styles.dayTextDisabled : null,
                      isTodayCell && !active ? styles.dayTextToday : null,
                    ]}
                  >
                    {Number(ymd.slice(8))}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>

        {isToday ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="回到今天"
            hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
            onPress={() => {
              setPickerOpen(false);
              onChange(today);
            }}
            style={styles.pickerTodayBtn}
          >
            <Text style={styles.pickerTodayText}>回到今天（{formatMd(today)}）</Text>
          </Pressable>
        )}
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: space.xs,
  },
  bar: {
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
  stepBtnDisabled: {
    backgroundColor: colors.bgSunken,
  },
  stepBtnText: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkSoft,
    fontWeight: '600',
  },
  stepBtnTextDisabled: {
    color: colors.inkMuted,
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
  /** 翻到历史某天：用朱砂描边提醒「你看的不是今天」 */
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
  jumpRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  jumpBtn: {
    minHeight: 26,
    justifyContent: 'center',
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.cinnabar,
    backgroundColor: colors.cinnabarWash,
  },
  jumpBtnText: {
    fontFamily: fonts.body,
    fontSize: 11,
    fontWeight: '700',
    color: colors.cinnabar,
  },
  monthBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  monthNavBtn: {
    minHeight: 34,
    justifyContent: 'center',
    paddingHorizontal: space.xs,
  },
  monthNavText: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  monthTitle: {
    fontFamily: fonts.brand,
    fontSize: 15,
    fontWeight: '700',
    color: colors.ink,
  },
  weekRow: {
    flexDirection: 'row',
  },
  weekCell: {
    flex: 1,
    textAlign: 'center',
    fontFamily: fonts.body,
    fontSize: 11,
    color: colors.inkMuted,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  daySlot: {
    width: '14.2857%',
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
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
  dayTextDisabled: {
    color: colors.inkMuted,
    opacity: 0.45,
  },
  pickerTodayBtn: {
    alignSelf: 'center',
    minHeight: 34,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
  },
  pickerTodayText: {
    ...typography.caption,
    color: colors.inkSoft,
    fontWeight: '600',
  },
});
