/**
 * 顶部常驻家庭页眉（v3.0 家宴册页眉）：
 *  - 卸掉厚重的白药丸外壳与粗糙手绘 View 图标，换为平铺宣纸页眉 + lucide Bell / ChevronDown；
 *  - 家庭切换抽屉统一复用 <BottomSheet>，消除手写裸 Modal 与冗余 eyebrow。
 */
import { useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import type { FamilyMember, MemberRole } from '@eatzy/shared';
import { Bell, ChevronDown, ChevronRight, Plus } from 'lucide-react-native';

import { colors, fonts, hairline, radius, space, touch, typography } from '../theme/tokens';
import { BottomSheet } from './BottomSheet';
import { TagBadge } from './TagBadge';

export interface FamilyCapsuleFamily {
  id: string;
  name: string;
  role: MemberRole;
  memberCount?: number;
}

export interface FamilyHeaderCapsuleProps {
  familyName: string;
  families: FamilyCapsuleFamily[];
  activeFamilyId: string | null;
  members: FamilyMember[];
  currentUserId: string;
  /** 我的真实角色（只读，不提供切换入口） */
  role: MemberRole;
  unreadCount?: number;
  onSelectFamily: (familyId: string) => void;
  onPressNotifications?: () => void;
  onPressInvite?: () => void;
  onPressMembers?: () => void;
  onCreateFamily?: () => void;
  style?: StyleProp<ViewStyle>;
}

const ROLE_LABEL: Record<MemberRole, string> = {
  CHEF: '大厨',
  DINER: '食客',
};

function Avatar({ nickname, active }: { nickname: string; active?: boolean }) {
  const initial = nickname.trim().slice(0, 1) || '家';
  return (
    <View
      style={[
        styles.avatar,
        { backgroundColor: active ? colors.cinnabar : colors.bgSunken },
      ]}
    >
      <Text style={[styles.avatarText, { color: active ? colors.onCinnabar : colors.inkSoft }]}>
        {initial}
      </Text>
    </View>
  );
}

export function FamilyHeaderCapsule({
  familyName,
  families,
  activeFamilyId,
  members,
  currentUserId,
  role,
  unreadCount = 0,
  onSelectFamily,
  onPressNotifications,
  onPressInvite,
  onPressMembers,
  onCreateFamily,
  style,
}: FamilyHeaderCapsuleProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  const me = members.find((member) => member.userId === currentUserId);
  const others = members.filter(
    (member) => member.userId !== currentUserId && member.status === 'active',
  );
  const avatarMembers = me ? [me, ...others] : others;
  const visibleAvatars = avatarMembers.slice(0, 3);
  const overflow = Math.max(0, avatarMembers.length - visibleAvatars.length);

  return (
    <>
      <View style={[styles.root, style]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`当前家庭 ${familyName}，点开切换家庭`}
          onPress={() => setDrawerOpen(true)}
          style={({ pressed }) => [styles.familyTrigger, pressed ? styles.triggerPressed : null]}
        >
          <Text style={styles.familyName} numberOfLines={1}>
            {familyName}
          </Text>
          <ChevronDown size={15} strokeWidth={1.9} color={colors.inkMuted} />
          <View style={styles.avatarGroup}>
            {visibleAvatars.map((member, index) => (
              <View
                key={member.id}
                style={[
                  styles.avatarStackItem,
                  index > 0 ? { marginLeft: -6 } : null,
                ]}
              >
                <Avatar nickname={member.nickname} active={member.userId === currentUserId} />
              </View>
            ))}
            {overflow > 0 ? (
              <View style={[styles.avatarStackItem, styles.overflowBadge]}>
                <Text style={styles.overflowText}>+{overflow}</Text>
              </View>
            ) : null}
          </View>
        </Pressable>

        <View style={styles.actions}>
          <TagBadge
            label={ROLE_LABEL[role]}
            tone={role === 'CHEF' ? 'cinnabar' : 'ink'}
            style={styles.roleBadge}
          />

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={unreadCount > 0 ? `通知，${unreadCount} 条未读` : '通知'}
            onPress={onPressNotifications}
            style={({ pressed }) => [styles.bellButton, pressed ? styles.triggerPressed : null]}
          >
            <Bell size={19} strokeWidth={1.75} color={colors.ink} />
            {unreadCount > 0 ? (
              <View style={styles.bellBadge}>
                <Text style={styles.bellBadgeText}>{unreadCount > 99 ? '99+' : unreadCount}</Text>
              </View>
            ) : null}
          </Pressable>
        </View>
      </View>

      <BottomSheet
        visible={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="切换家庭"
      >
        <View style={styles.familyList}>
          {families.map((family) => {
            const active = family.id === activeFamilyId;
            return (
              <Pressable
                key={family.id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  setDrawerOpen(false);
                  if (!active) {
                    onSelectFamily(family.id);
                  }
                }}
                style={({ pressed }) => [
                  styles.familyRow,
                  active ? styles.familyRowActive : null,
                  pressed ? styles.familyRowPressed : null,
                ]}
              >
                <View style={styles.familyRowText}>
                  <Text style={styles.familyRowName} numberOfLines={1}>
                    {family.name}
                  </Text>
                  <Text style={[typography.caption, styles.familyRowMeta]}>
                    {family.role === 'CHEF' ? '大厨' : '食客'}
                    {family.memberCount ? ` / ${family.memberCount} 口人` : ''}
                  </Text>
                </View>
                {active ? <TagBadge label="当前" tone="cinnabar" solid /> : null}
              </Pressable>
            );
          })}
        </View>

        <View style={styles.sheetDivider} />

        <View style={styles.sheetLinks}>
          {onPressInvite ? (
            <Pressable
              onPress={() => {
                setDrawerOpen(false);
                onPressInvite();
              }}
              style={({ pressed }) => [styles.sheetAction, pressed ? styles.familyRowPressed : null]}
            >
              <Text style={styles.sheetActionText}>邀请家人</Text>
              <View style={styles.sheetActionRight}>
                <Text style={[typography.caption, styles.sheetActionHint]}>8 位邀请码</Text>
                <ChevronRight size={16} strokeWidth={1.75} color={colors.inkMuted} />
              </View>
            </Pressable>
          ) : null}

          {onPressMembers ? (
            <Pressable
              onPress={() => {
                setDrawerOpen(false);
                onPressMembers();
              }}
              style={({ pressed }) => [styles.sheetAction, pressed ? styles.familyRowPressed : null]}
            >
              <Text style={styles.sheetActionText}>家庭成员</Text>
              <View style={styles.sheetActionRight}>
                <Text style={[typography.caption, styles.sheetActionHint]}>
                  {members.length} 人
                </Text>
                <ChevronRight size={16} strokeWidth={1.75} color={colors.inkMuted} />
              </View>
            </Pressable>
          ) : null}

          {onCreateFamily ? (
            <Pressable
              onPress={() => {
                setDrawerOpen(false);
                onCreateFamily();
              }}
              style={({ pressed }) => [styles.sheetAction, pressed ? styles.familyRowPressed : null]}
            >
              <View style={styles.createRowLeft}>
                <Plus size={16} strokeWidth={1.9} color={colors.cinnabar} />
                <Text style={[styles.sheetActionText, styles.createActionText]}>再建一个家庭</Text>
              </View>
              <ChevronRight size={16} strokeWidth={1.75} color={colors.inkMuted} />
            </Pressable>
          ) : null}
        </View>
      </BottomSheet>
    </>
  );
}

const styles = StyleSheet.create({
  root: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: space.xxs,
    gap: space.xs,
  },
  familyTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: touch.min,
    paddingRight: space.xs,
    borderRadius: radius.sm,
    maxWidth: '68%',
  },
  triggerPressed: {
    backgroundColor: colors.bgSunken,
  },
  familyName: {
    fontFamily: fonts.brand,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    color: colors.ink,
    flexShrink: 1,
  },
  avatarGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: 4,
  },
  avatarStackItem: {
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: colors.bg,
  },
  avatar: {
    width: 21,
    height: 21,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontFamily: fonts.body,
    fontSize: 10,
    fontWeight: '600',
  },
  overflowBadge: {
    width: 21,
    height: 21,
    borderRadius: radius.pill,
    backgroundColor: colors.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: -6,
  },
  overflowText: {
    fontFamily: fonts.num,
    fontSize: 9,
    color: colors.inkSoft,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  roleBadge: {
    alignSelf: 'center',
  },
  bellButton: {
    width: touch.min,
    height: touch.min,
    marginRight: -space.xs,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bellBadge: {
    position: 'absolute',
    top: 7,
    right: 6,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.cinnabar,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: colors.bg,
  },
  bellBadgeText: {
    fontFamily: fonts.num,
    fontSize: 9,
    lineHeight: 12,
    color: colors.onCinnabar,
    fontWeight: '700',
  },
  familyList: {
    gap: space.xs,
  },
  familyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: space.sm,
    paddingHorizontal: space.sm,
    borderRadius: radius.control,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
    minHeight: 54,
  },
  familyRowActive: {
    borderColor: colors.cinnabarLine,
    backgroundColor: colors.cinnabarWash,
  },
  familyRowPressed: {
    backgroundColor: colors.bgSunken,
  },
  familyRowText: {
    flex: 1,
    gap: 2,
  },
  familyRowName: {
    fontFamily: fonts.body,
    fontSize: 15,
    fontWeight: '600',
    color: colors.ink,
  },
  familyRowMeta: {
    color: colors.inkMuted,
  },
  sheetDivider: {
    height: hairline,
    backgroundColor: colors.line,
    marginVertical: space.xxs,
  },
  sheetLinks: {
    gap: 2,
  },
  sheetAction: {
    paddingVertical: space.sm,
    paddingHorizontal: space.xs,
    borderRadius: radius.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: touch.min,
  },
  sheetActionText: {
    fontFamily: fonts.body,
    fontSize: 15,
    color: colors.ink,
    fontWeight: '500',
  },
  sheetActionRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  sheetActionHint: {
    color: colors.inkMuted,
  },
  createRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  createActionText: {
    color: colors.cinnabar,
    fontWeight: '600',
  },
});

export default FamilyHeaderCapsule;
