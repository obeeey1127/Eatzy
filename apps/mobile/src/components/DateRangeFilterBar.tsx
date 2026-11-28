/**
 * 单日日期眉栏（v3.0 一体式宣纸日历条）：
 *  - 淘汰三颗分离药丸与 📅 emoji，改用一体式端方纸栏 + 发丝线分隔 + lucide 图标；
 *  - 全量满足 >=44pt 真实触控热区，零未来日期误翻。
 */
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react-native';

import { useTodayCalendarDate } from '../hooks/useTodayCalendarDate';
import { addDaysToCalendarDate } from '../services/mock-data';
import { colors, fonts, hairline, radius, space, touch } from '../theme/tokens';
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

function formatMd(ymd: string): string {
  return ymd.length >= 10 ? `${ymd.slice(5, 7)}月${ymd.slice(8, 10)}日` : ymd;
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
  const today = useTodayCalendarDate();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [viewYear, setViewYear] = useState(() => parseDateParts(date).year);
  const [viewMonth, setViewMonth] = useState(() => parseDateParts(date).month);

  const monthCells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);
  const isToday = date === today;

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
          onPress={() => shiftDay(-1)}
          style={({ pressed }) => [styles.stepBtn, pressed ? styles.pressed : null]}
        >
          <ChevronLeft size={16} strokeWidth={1.9} color={colors.inkSoft} />
          <Text style={styles.stepBtnText}>前一天</Text>
        </Pressable>

        <View style={styles.divider} />

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="选择具体日期"
          onPress={openPicker}
          style={({ pressed }) => [
            styles.dateDisplay,
            !isToday ? styles.dateDisplayActive : null,
            pressed ? styles.pressed : null,
          ]}
        >
          <Calendar
            size={14}
            strokeWidth={1.8}
            color={isToday ? colors.inkSoft : colors.cinnabar}
          />
          <Text
            style={[styles.dateDisplayText, !isToday ? styles.dateDisplayTextActive : null]}
            numberOfLines={1}
          >
            {isToday ? `今天 ${formatMd(today)}` : date}
          </Text>
          <ChevronDown
            size={14}
            strokeWidth={1.8}
            color={isToday ? colors.inkMuted : colors.cinnabar}
          />
        </Pressable>

        <View style={styles.divider} />

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="看下一天"
          accessibilityState={{ disabled: isToday }}
          disabled={isToday}
          onPress={() => shiftDay(1)}
          style={({ pressed }) => [
            styles.stepBtn,
            isToday ? styles.stepBtnDisabled : null,
            pressed && !isToday ? styles.pressed : null,
          ]}
        >
          <Text style={[styles.stepBtnText, isToday ? styles.stepBtnTextDisabled : null]}>
            后一天
          </Text>
          <ChevronRight
            size={16}
            strokeWidth={1.9}
            color={isToday ? colors.lineStrong : colors.inkSoft}
          />
        </Pressable>
      </View>

      <BottomSheet
        visible={pickerOpen}
        onClose={() => setPickerOpen(false)}
        title="选择日期"
        subtitle={date === today ? '今天' : `当前 ${date}`}
      >
        <View style={styles.monthBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="上个月"
            onPress={() => shiftMonth(-1)}
            style={({ pressed }) => [styles.monthNavBtn, pressed ? styles.pressed : null]}
          >
            <ChevronLeft size={16} strokeWidth={1.9} color={colors.inkSoft} />
            <Text style={styles.monthNavText}>上月</Text>
          </Pressable>
          <Text style={styles.monthTitle}>
            {viewYear} 年 {viewMonth} 月
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="下个月"
            onPress={() => shiftMonth(1)}
            style={({ pressed }) => [styles.monthNavBtn, pressed ? styles.pressed : null]}
          >
            <Text style={styles.monthNavText}>下月</Text>
            <ChevronRight size={16} strokeWidth={1.9} color={colors.inkSoft} />
          </Pressable>
        </View>

        <View style={styles.weekRow}>
          {WEEKDAYS.map((day) => (
            <Text key={day} style={styles.weekCell}>
              {day}
            </Text>
          ))}
        </View>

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
                    styles.dayBox,
                    active ? styles.dayBoxActive : null,
                    isTodayCell && !active ? styles.dayBoxToday : null,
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
    alignItems: 'stretch',
    minHeight: touch.min,
    borderRadius: radius.control,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
    overflow: 'hidden',
  },
  divider: {
    width: hairline,
    backgroundColor: colors.line,
    marginVertical: 10,
  },
  stepBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    minHeight: touch.min,
    paddingHorizontal: space.sm,
  },
  stepBtnDisabled: {
    opacity: 0.5,
  },
  stepBtnText: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.inkSoft,
    fontWeight: '500',
  },
  stepBtnTextDisabled: {
    color: colors.inkMuted,
  },
  dateDisplay: {
    flex: 1,
    minHeight: touch.min,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: space.xs,
  },
  dateDisplayActive: {
    backgroundColor: colors.cinnabarWash,
  },
  dateDisplayText: {
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '600',
    color: colors.ink,
  },
  dateDisplayTextActive: {
    color: colors.cinnabar,
  },
  pressed: {
    backgroundColor: colors.bgSunken,
  },
  monthBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  monthNavBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minHeight: touch.min,
    paddingHorizontal: space.xs,
    borderRadius: radius.sm,
  },
  monthNavText: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  monthTitle: {
    fontFamily: fonts.brand,
    fontSize: 17,
    fontWeight: '700',
    color: colors.ink,
  },
  weekRow: {
    flexDirection: 'row',
    paddingVertical: space.xxs,
    borderBottomWidth: hairline,
    borderBottomColor: colors.line,
  },
  weekCell: {
    flex: 1,
    textAlign: 'center',
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkMuted,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingTop: space.xxs,
  },
  daySlot: {
    width: '14.2857%',
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayBox: {
    width: 36,
    height: 36,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayBoxActive: {
    backgroundColor: colors.cinnabar,
  },
  dayBoxToday: {
    borderWidth: hairline,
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
    opacity: 0.4,
  },
});
