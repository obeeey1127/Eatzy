/**
 * 本餐「是否回家吃饭」（v3.0 端方宣纸纸井条，零 emoji / 零药丸套娃）：
 *  - 淘汰 🏠 / 🚶 / ⏰ emoji，统一用 lucide Home / UserX / Clock / Lock；
 *  - 单行条改为端方温角纸井（radius.control），右侧动作签用 radius.xs；
 *  - 严禁 Modal（名单与快捷时间均内联展开且互斥），全态保持真实 >=44pt 触控热区。
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import type {
  AttendanceDisplayStatus,
  AttendanceStatus,
  MealAttendanceEntry,
  MealSlotAttendance,
} from '@eatzy/shared';
import { ChevronDown, ChevronUp, Clock, Home, Lock, UserX } from 'lucide-react-native';

import { colors, fonts, hairline, radius, space, touch } from '../theme/tokens';
import { Button } from './Button';

export interface MealAttendancePanelProps {
  slot: MealSlotAttendance | null;
  myStatus?: AttendanceDisplayStatus;
  isChef: boolean;
  readOnly?: boolean;
  alreadyOrdered?: boolean;
  awayFromChef?: boolean;
  busy?: boolean;
  myServeTime?: string | null;
  suggestedServeTime?: string | null;
  serveTimeOptions?: readonly string[];
  onEditServeTime?: (time: string | null) => void;
  serveTimeBusy?: boolean;
  serveTimeLocked?: boolean;
  onSetStatus: (status: AttendanceStatus) => void;
  /** 嵌入到共享餐前备忘纸井中时，去掉自身外背景与圆角，展开内容紧贴纸井发丝线 */
  embedded?: boolean;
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
  embedded = false,
  style,
}: MealAttendancePanelProps) {
  const [timeOpen, setTimeOpen] = useState(false);
  const [rosterOpen, setRosterOpen] = useState(false);

  const members: MealAttendanceEntry[] = slot?.members ?? [];
  const diningMembers = members.filter((member) => member.status === 'DINING');
  const diningCount = Math.max(1, slot?.diningCount ?? diningMembers.length ?? 1);
  const effectiveStatus: AttendanceDisplayStatus = myStatus ?? slot?.myStatus ?? 'UNCONFIRMED';

  useEffect(() => {
    setRosterOpen(false);
    setTimeOpen(false);
  }, [slot?.mealDate, slot?.mealType]);

  useEffect(() => {
    if (members.length === 0 && rosterOpen) {
      setRosterOpen(false);
    }
  }, [members.length, rosterOpen]);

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
    .join(' / ');

  const rosterChevron = rosterOpen ? (
    <ChevronUp size={14} strokeWidth={2} color={colors.inkMuted} />
  ) : (
    <ChevronDown size={14} strokeWidth={2} color={colors.inkMuted} />
  );

  const rosterPanel = rosterOpen ? (
    <View style={[styles.roster, embedded ? styles.rosterEmbedded : null]}>
      <Text style={styles.rosterTitle}>
        {`回家吃饭（${diningMembers.length > 0 ? diningCount : 0} 人）`}
      </Text>
      {diningMembers.length > 0 ? (
        <View style={styles.rosterList}>
          {diningMembers.map((member) => (
            <View key={member.userId} style={styles.rosterChip}>
              <Text style={styles.rosterName} numberOfLines={1}>
                {member.nickname}
              </Text>
              {member.role === 'CHEF' ? (
                <Text style={styles.rosterChefTag}>大厨</Text>
              ) : null}
              {member.expectedServeTime ? (
                <Text style={styles.rosterTime}>{member.expectedServeTime}</Text>
              ) : null}
              {member.isAwayFromChef ? (
                <Text style={styles.rosterAwayTag}>团聚</Text>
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

  const canEditTime = Boolean(onEditServeTime) && (!readOnly || isChef);

  const timeChip = serveTimeLocked ? (
    <View
      style={[styles.timeChip, styles.timeChipLocked]}
      accessibilityRole="text"
      accessibilityLabel="大厨已开火，开饭时间已锁定"
    >
      <Lock size={11} strokeWidth={2} color={colors.inkMuted} />
      <Text style={[styles.timeChipText, styles.timeChipTextLocked]}>时间已锁定</Text>
    </View>
  ) : canEditTime ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={myServeTime ? `我希望 ${myServeTime} 开饭，点击修改` : '点上期望开饭时间'}
      accessibilityState={{ expanded: timeOpen }}
      disabled={serveTimeBusy}
      onPress={toggleTime}
      style={styles.timeChipTouch}
    >
      {({ pressed }) => (
        <View
          style={[
            styles.timeChip,
            pressed ? styles.timeChipPressed : null,
            serveTimeBusy ? styles.chipBusy : null,
          ]}
        >
          <Clock size={12} strokeWidth={2} color={colors.cinnabar} />
          <Text style={styles.timeChipText}>
            {serveTimeBusy ? '保存中…' : myServeTime ? myServeTime : '定时间'}
          </Text>
        </View>
      )}
    </Pressable>
  ) : suggestedServeTime ? (
    <Text style={styles.barSub}>建议 {suggestedServeTime}</Text>
  ) : null;

  const timeRow = canEditTime && !serveTimeLocked && timeOpen ? (
    <View style={[styles.timeRow, embedded ? styles.timeRowEmbedded : null]}>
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
            style={styles.timeOptionTouch}
          >
            <View style={[styles.timeOption, active ? styles.timeOptionActive : null]}>
              <Text style={[styles.timeOptionText, active ? styles.timeOptionTextActive : null]}>
                {time}
              </Text>
            </View>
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
        style={styles.timeOptionTouch}
      >
        <View style={[styles.timeOption, !myServeTime ? styles.timeOptionDisabled : null]}>
          <Text style={styles.timeOptionClear}>清除</Text>
        </View>
      </Pressable>
    </View>
  ) : null;

  const compactOnly = readOnly || isChef || (alreadyOrdered && effectiveStatus !== 'NOT_DINING');
  if (compactOnly) {
    const compactLabel =
      readOnly || isChef ? `本餐 ${diningCount} 人用餐` : `本餐 ${diningCount} 人回家`;
    return (
      <View style={[styles.root, embedded ? styles.rootEmbedded : null, style]}>
        <View style={[styles.bar, embedded ? styles.barEmbedded : null]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${compactLabel}，点击${rosterOpen ? '收起' : '展开'}回家吃饭名单`}
            accessibilityState={{ expanded: rosterOpen }}
            onPress={toggleRoster}
            style={styles.barMainPress}
          >
            <Home size={15} strokeWidth={1.8} color={colors.inkSoft} />
            <Text style={styles.barMain} numberOfLines={1}>
              {compactLabel}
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

  if (effectiveStatus === 'UNCONFIRMED') {
    const promptHeadContent = (
      <>
        <Home size={15} strokeWidth={1.85} color={colors.amber} />
        <Text style={styles.promptTitle} numberOfLines={1}>
          本餐回家吃饭吗？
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
            label="我回家吃"
            size="sm"
            style={awayFromChef ? styles.promptButtonWide : styles.promptButton}
            loading={busy}
            onPress={() => onSetStatus('DINING')}
          />
          {awayFromChef ? null : (
            <Button
              label="这顿不回"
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

  return (
    <View style={[styles.root, style]}>
      <View style={styles.bar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${
            dining ? `回家吃，${diningCount}人` : `本餐不回，${diningCount}人吃`
          }，点击${rosterOpen ? '收起' : '展开'}回家吃饭名单`}
          accessibilityState={{ expanded: rosterOpen }}
          onPress={toggleRoster}
          style={styles.barMainPress}
        >
          {dining ? (
            <Home size={15} strokeWidth={1.85} color={colors.moss} />
          ) : (
            <UserX size={15} strokeWidth={1.85} color={colors.inkMuted} />
          )}
          <Text style={styles.barMain} numberOfLines={1}>
            {dining ? `回家吃 · ${diningCount} 人` : '本餐不回'}
            {dining ? null : <Text style={styles.barSub}> · {diningCount} 人吃</Text>}
          </Text>
          {rosterChevron}
        </Pressable>
        {dining ? timeChip : null}
        {awayFromChef && dining ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={dining ? '改成这顿不回家吃' : '改成回家吃'}
            accessibilityState={{ disabled: busy, busy }}
            disabled={busy}
            onPress={() => onSetStatus(dining ? 'NOT_DINING' : 'DINING')}
            style={styles.switchChipTouch}
          >
            {({ pressed }) => (
              <View
                style={[
                  styles.switchChip,
                  pressed ? styles.switchChipPressed : null,
                  busy ? styles.switchChipBusy : null,
                ]}
              >
                <Text style={styles.switchChipText}>
                  {busy ? '切换中…' : dining ? '改不回' : '改回家'}
                </Text>
              </View>
            )}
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
    gap: 6,
  },
  rootEmbedded: {
    gap: 0,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    minHeight: touch.min,
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    borderRadius: radius.sm,
    backgroundColor: colors.bgSunken,
  },
  barEmbedded: {
    borderRadius: 0,
    backgroundColor: 'transparent',
  },
  barMainPress: {
    flex: 1,
    minHeight: touch.min,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  barMain: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '600',
    color: colors.ink,
  },
  barSub: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '400',
    color: colors.inkMuted,
  },
  roster: {
    gap: 8,
    padding: space.sm,
    borderWidth: hairline,
    borderColor: colors.line,
    borderRadius: radius.sm,
    backgroundColor: colors.bgCard,
  },
  rosterEmbedded: {
    borderWidth: 0,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    borderRadius: 0,
    backgroundColor: 'transparent',
  },
  rosterTitle: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  rosterList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  rosterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    maxWidth: '100%',
    paddingHorizontal: 8,
    paddingVertical: 4,
    minHeight: 28,
    borderRadius: radius.xs,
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
    fontWeight: '600',
    color: colors.moss,
  },
  rosterEmpty: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkMuted,
  },
  rosterOthers: {
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 17,
    color: colors.inkMuted,
  },
  timeChipTouch: {
    minHeight: touch.min,
    justifyContent: 'center',
  },
  timeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    justifyContent: 'center',
    borderRadius: radius.xs,
    borderWidth: hairline,
    borderColor: colors.cinnabarLine,
    backgroundColor: colors.cinnabarWash,
  },
  timeChipPressed: {
    backgroundColor: colors.cinnabarWashPressed,
  },
  timeChipText: {
    fontFamily: fonts.num,
    fontSize: 12,
    fontWeight: '600',
    color: colors.cinnabar,
  },
  chipBusy: {
    opacity: 0.55,
  },
  timeChipLocked: {
    borderColor: 'transparent',
    backgroundColor: colors.bgCard,
  },
  timeChipTextLocked: {
    fontFamily: fonts.body,
    fontSize: 11,
    fontWeight: '500',
    color: colors.inkMuted,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    paddingVertical: 2,
  },
  timeRowEmbedded: {
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingHorizontal: space.sm,
    paddingVertical: 8,
  },
  timeOptionTouch: {
    minHeight: touch.min,
    justifyContent: 'center',
  },
  timeOption: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    justifyContent: 'center',
    borderRadius: radius.sm,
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
  switchChipTouch: {
    minHeight: touch.min,
    justifyContent: 'center',
  },
  switchChip: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    justifyContent: 'center',
    borderRadius: radius.xs,
    borderWidth: hairline,
    borderColor: colors.lineStrong,
    backgroundColor: colors.bgCard,
  },
  switchChipPressed: {
    backgroundColor: colors.bgPressed,
  },
  switchChipBusy: {
    opacity: 0.55,
  },
  switchChipText: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  prompt: {
    gap: space.xs,
    padding: space.sm,
    borderWidth: hairline,
    borderColor: colors.amberLine,
    borderRadius: radius.md,
    backgroundColor: colors.bgCard,
  },
  promptHead: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: touch.min,
    gap: space.xs,
  },
  promptTitle: {
    flex: 1,
    fontFamily: fonts.brand,
    fontSize: 16,
    fontWeight: '700',
    color: colors.ink,
  },
  promptCountWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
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
  promptButtonWide: {
    flex: 1,
    minHeight: touch.min,
  },
});

export default MealAttendancePanel;
