/**
 * 单菜口味备注选择器（v1.8 Item #4）。
 *
 * 为什么要它：以前口味备注要等提交时在向导第 1 步逐行敲输入框，用户挑完菜就想走了，
 * 十有八九留空。现在「挑菜当下」就能点两颗胶囊（少辣 / 不要香菜 / 少盐 / 清淡），
 * 自定义备注折叠在后面，想写再展开。
 *
 * 标签与自由文本分开存（CartLine.remarkTags / CartLine.remark），提交时才拼成
 * OrderItem.remark 一段字符串——这样胶囊才能可靠地一键点掉。
 */
import { useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { colors, fonts, hairline, radius, space, typography } from '../theme/tokens';

/** 家常菜最常用的五档口味，比 shared 的 QUICK_TASTE_TAGS 更聚焦「单菜」粒度 */
export const QUICK_DISH_REMARK_TAGS = ['少辣', '不要香菜', '少盐', '清淡', '原味'] as const;

export interface DishRemarkPickerProps {
  tags: string[];
  onToggle: (tag: string) => void;
  /** 自由备注文本 */
  note: string;
  onChangeNote: (note: string) => void;
  /** 紧凑模式：胶囊更小、不展示输入框（用在三餐页的「已选待提交」条里） */
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function DishRemarkPicker({
  tags,
  onToggle,
  note,
  onChangeNote,
  compact = false,
  style,
}: DishRemarkPickerProps) {
  // 输入框默认收起：只有已经写了字、或用户主动点了「自定义备注」才展开
  const [editing, setEditing] = useState(note.trim().length > 0);
  const showInput = !compact && (editing || note.trim().length > 0);

  return (
    <View style={[styles.root, style]}>
      <View style={styles.chipRow}>
        {QUICK_DISH_REMARK_TAGS.map((tag) => {
          const active = tags.includes(tag);
          return (
            <Pressable
              key={tag}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`${active ? '取消' : '选择'}口味 ${tag}`}
              onPress={() => onToggle(tag)}
              hitSlop={4}
              style={[
                styles.chip,
                compact ? styles.chipCompact : null,
                active ? styles.chipActive : null,
              ]}
            >
              <Text
                style={[
                  styles.chipText,
                  compact ? styles.chipTextCompact : null,
                  active ? styles.chipTextActive : null,
                ]}
              >
                {tag}
              </Text>
            </Pressable>
          );
        })}
        {compact ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="自定义口味备注"
            onPress={() => setEditing((prev) => !prev)}
            hitSlop={4}
            style={[styles.chip, editing ? styles.chipActive : null]}
          >
            <Text style={[styles.chipText, editing ? styles.chipTextActive : null]}>
              {editing ? '收起备注' : '自定义备注'}
            </Text>
          </Pressable>
        )}
      </View>

      {showInput ? (
        <TextInput
          value={note}
          onChangeText={onChangeNote}
          placeholder="比如：多放点汤 / 小宝那份不辣"
          placeholderTextColor={colors.inkMuted}
          maxLength={120}
          style={styles.input}
          autoFocus={false}
        />
      ) : null}

      {compact && tags.length === 0 ? (
        <Text style={[typography.caption, styles.hint]}>点上面口味标签，先选好再一起提交</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 4,
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 4,
  },
  chip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgSunken,
    minHeight: 28,
    justifyContent: 'center',
  },
  chipCompact: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    minHeight: 24,
  },
  chipActive: {
    backgroundColor: colors.cinnabar,
    borderColor: colors.cinnabar,
  },
  chipText: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkSoft,
  },
  chipTextCompact: {
    fontSize: 11,
  },
  chipTextActive: {
    color: colors.onCinnabar,
    fontWeight: '600',
  },
  input: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.ink,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    minHeight: 36,
  },
  hint: {
    color: colors.inkMuted,
  },
});

export default DishRemarkPicker;
