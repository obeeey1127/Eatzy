/**
 * 顶部常驻家庭胶囊（§1 Tab 模型 / §2 P02-3）：
 * 家庭名 + 下拉箭头（点开切换抽屉）、大厨/食客视角一键切换、通知铃铛与朱砂红角标。
 * 这个组件是所有 Tab 页的第一个元素，保证「我在哪个家庭、我是谁」永远一眼可见。
 */
import { useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import type { FamilyMember, MemberRole } from '@eatzy/shared';

import { colors, fonts, hairline, radius, shadow, space, touch, typography } from '../theme/tokens';
import { Button } from './Button';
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
  role: MemberRole;
  /** 同一用户双角色时才有视角切换开关 */
  canSwitchRole: boolean;
  unreadCount?: number;
  onSelectFamily: (familyId: string) => void;
  onToggleRole: () => void;
  onPressNotifications?: () => void;
  onPressInvite?: () => void;
  onPressMembers?: () => void;
  onCreateFamily?: () => void;
  style?: StyleProp<ViewStyle>;
}

const ROLE_LABEL: Record<MemberRole, string> = {
  CHEF: '大厨视角',
  DINER: '食客视角',
};

function ChevronDown() {
  return (
    <View style={styles.chevron}>
      {/* 手绘感的下拉箭头：两笔直线，不用图标库 */}
      <View style={[styles.chevronLine, styles.chevronLeft]} />
      <View style={[styles.chevronLine, styles.chevronRight]} />
    </View>
  );
}

function BellIcon({ color }: { color: string }) {
  return (
    <View style={styles.bell}>
      <View style={[styles.bellBody, { borderColor: color }]} />
      <View style={[styles.bellClapper, { backgroundColor: color }]} />
    </View>
  );
}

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
  canSwitchRole,
  unreadCount = 0,
  onSelectFamily,
  onToggleRole,
  onPressNotifications,
  onPressInvite,
  onPressMembers,
  onCreateFamily,
  style,
}: FamilyHeaderCapsuleProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  // 头像组：自己在最前，其余按加入顺序取前两位，最多三个圆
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
          hitSlop={8}
          style={({ pressed }) => [styles.capsule, pressed ? styles.capsulePressed : null]}
        >
          <Text style={styles.familyName} numberOfLines={1}>
            {familyName}
          </Text>
          <ChevronDown />
          <View style={styles.avatarGroup}>
            {visibleAvatars.map((member, index) => (
              <View
                key={member.id}
                style={[
                  styles.avatarStackItem,
                  // 让圆片互相叠压出「一家人挤在一起」的感觉
                  index > 0 ? { marginLeft: -8 } : null,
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
          {canSwitchRole ? (
            <Pressable
              accessibilityRole="switch"
              accessibilityState={{ checked: role === 'CHEF' }}
              accessibilityLabel={role === 'CHEF' ? '切到食客视角' : '切到大厨视角'}
              onPress={onToggleRole}
              hitSlop={6}
              style={({ pressed }) => [styles.roleSwitch, pressed ? styles.roleSwitchPressed : null]}
            >
              <View
                style={[
                  styles.roleThumb,
                  role === 'CHEF' ? styles.roleThumbChef : styles.roleThumbDiner,
                ]}
              />
              <Text
                style={[
                  styles.roleText,
                  role === 'CHEF' ? styles.roleTextActive : styles.roleTextInactive,
                ]}
              >
                厨
              </Text>
              <Text
                style={[
                  styles.roleText,
                  role === 'DINER' ? styles.roleTextActive : styles.roleTextInactive,
                ]}
              >
                食
              </Text>
            </Pressable>
          ) : (
            <TagBadge label={ROLE_LABEL[role]} tone={role === 'CHEF' ? 'cinnabar' : 'ink'} />
          )}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={unreadCount > 0 ? `通知，${unreadCount} 条未读` : '通知'}
            onPress={onPressNotifications}
            hitSlop={8}
            style={({ pressed }) => [styles.bellButton, pressed ? styles.roleSwitchPressed : null]}
          >
            <BellIcon color={colors.inkSoft} />
            {unreadCount > 0 ? (
              <View style={styles.bellBadge}>
                <Text style={styles.bellBadgeText}>{unreadCount > 99 ? '99+' : unreadCount}</Text>
              </View>
            ) : null}
          </Pressable>
        </View>
      </View>

      <Modal
        visible={drawerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setDrawerOpen(false)}
        statusBarTranslucent
      >
        <Pressable style={styles.scrim} onPress={() => setDrawerOpen(false)}>
          {/* 内层再包一个 Pressable 以吞掉点击，避免点抽屉本体时关闭 */}
          <Pressable style={styles.sheet} onPress={() => undefined}>
            <View style={styles.sheetHandle} />
            <Text style={[typography.caption, styles.sheetEyebrow]}>我所在的家</Text>
            <ScrollView style={styles.sheetList} contentContainerStyle={styles.sheetListContent}>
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
                        {family.memberCount ? ` · ${family.memberCount} 口人` : ''}
                      </Text>
                    </View>
                    {active ? <TagBadge label="当前" tone="cinnabar" solid /> : null}
                  </Pressable>
                );
              })}
            </ScrollView>

            <View style={styles.sheetDivider} />

            {canSwitchRole ? (
              <Pressable
                accessibilityRole="switch"
                accessibilityState={{ checked: role === 'CHEF' }}
                onPress={() => {
                  setDrawerOpen(false);
                  onToggleRole();
                }}
                style={({ pressed }) => [styles.sheetAction, pressed ? styles.familyRowPressed : null]}
              >
                <Text style={styles.sheetActionText}>
                  切到{role === 'CHEF' ? '食客' : '大厨'}视角
                </Text>
                <Text style={[typography.caption, styles.sheetActionHint]}>
                  当前：{ROLE_LABEL[role]}
                </Text>
              </Pressable>
            ) : null}

            {onPressInvite ? (
              <Pressable
                onPress={() => {
                  setDrawerOpen(false);
                  onPressInvite();
                }}
                style={({ pressed }) => [styles.sheetAction, pressed ? styles.familyRowPressed : null]}
              >
                <Text style={styles.sheetActionText}>邀请家人</Text>
                <Text style={[typography.caption, styles.sheetActionHint]}>8 位邀请码</Text>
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
                <Text style={[typography.caption, styles.sheetActionHint]}>
                  {members.length} 人
                </Text>
              </Pressable>
            ) : null}

            <Button
              label="收起"
              variant="ghost"
              size="md"
              fullWidth
              onPress={() => setDrawerOpen(false)}
              style={styles.sheetClose}
            />

            {onCreateFamily ? (
              <Pressable
                onPress={() => {
                  setDrawerOpen(false);
                  onCreateFamily();
                }}
                style={styles.createFamily}
              >
                <Text style={styles.createFamilyText}>+ 再建一个家庭</Text>
              </Pressable>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  root: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    gap: space.xs,
  },
  capsule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.bgCard,
    borderWidth: hairline,
    borderColor: colors.line,
    maxWidth: '62%',
  },
  capsulePressed: {
    backgroundColor: colors.bgSunken,
  },
  familyName: {
    fontFamily: fonts.brand,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.ink,
    flexShrink: 1,
  },
  chevron: {
    width: 10,
    height: 6,
    justifyContent: 'center',
    alignItems: 'center',
  },
  chevronLine: {
    position: 'absolute',
    width: 6,
    height: 1.6,
    backgroundColor: colors.inkMuted,
    borderRadius: 1,
  },
  chevronLeft: {
    transform: [{ translateX: -2 }, { rotate: '45deg' }],
  },
  chevronRight: {
    transform: [{ translateX: 2 }, { rotate: '-45deg' }],
  },
  avatarGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: 2,
  },
  avatarStackItem: {
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: colors.bgCard,
  },
  avatar: {
    width: 22,
    height: 22,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontFamily: fonts.body,
    fontSize: 11,
    fontWeight: '600',
  },
  overflowBadge: {
    width: 22,
    height: 22,
    borderRadius: radius.pill,
    backgroundColor: colors.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: -8,
  },
  overflowText: {
    fontFamily: fonts.num,
    fontSize: 10,
    color: colors.inkSoft,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  roleSwitch: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 30,
    paddingHorizontal: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.bgSunken,
    borderWidth: hairline,
    borderColor: colors.line,
    minWidth: 78,
    justifyContent: 'space-between',
    gap: 6,
    // 滑块靠绝对定位挪动，裁掉越界部分才不会顶出圆角
    overflow: 'hidden',
  },
  roleSwitchPressed: {
    opacity: 0.8,
  },
  roleThumb: {
    position: 'absolute',
    width: 30,
    height: 24,
    borderRadius: radius.pill,
    backgroundColor: colors.cinnabar,
    left: 3,
    top: 2.5,
  },
  roleThumbChef: {
    left: 3,
  },
  roleThumbDiner: {
    left: 44,
  },
  roleText: {
    width: 28,
    textAlign: 'center',
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 24,
    fontWeight: '600',
  },
  roleTextActive: {
    color: colors.onCinnabar,
  },
  roleTextInactive: {
    color: colors.inkMuted,
  },
  bellButton: {
    width: touch.min - 12,
    height: touch.min - 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bell: {
    width: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bellBody: {
    width: 13,
    height: 12,
    borderWidth: 1.6,
    borderBottomWidth: 0,
    borderTopLeftRadius: 7,
    borderTopRightRadius: 7,
    borderBottomLeftRadius: 2,
    borderBottomRightRadius: 2,
  },
  bellClapper: {
    width: 4,
    height: 3,
    borderRadius: 2,
    marginTop: 1.5,
  },
  bellBadge: {
    position: 'absolute',
    top: 0,
    right: 0,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 3,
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
  scrim: {
    flex: 1,
    backgroundColor: colors.scrim,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.bgCard,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingTop: space.xs,
    paddingHorizontal: space.lg,
    paddingBottom: space.xl,
    gap: space.xxs,
    ...shadow.sheet,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.line,
    marginBottom: space.sm,
  },
  sheetEyebrow: {
    letterSpacing: 1,
    marginBottom: space.xxs,
  },
  sheetList: {
    maxHeight: 240,
  },
  sheetListContent: {
    gap: 6,
    paddingBottom: space.xs,
  },
  familyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: space.sm,
    paddingHorizontal: space.sm,
    borderRadius: radius.md,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
  },
  familyRowActive: {
    borderColor: colors.cinnabar,
    backgroundColor: colors.cinnabarWash,
  },
  familyRowPressed: {
    backgroundColor: colors.bgSunken,
  },
  familyRowText: {
    flex: 1,
    gap: 1,
  },
  familyRowName: {
    fontFamily: fonts.body,
    fontSize: 16,
    fontWeight: '600',
    color: colors.ink,
  },
  familyRowMeta: {
    color: colors.inkMuted,
  },
  sheetDivider: {
    height: hairline,
    backgroundColor: colors.line,
    marginVertical: space.xs,
  },
  sheetAction: {
    paddingVertical: space.sm,
    paddingHorizontal: space.xxs,
    borderRadius: radius.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
  },
  sheetActionText: {
    fontFamily: fonts.body,
    fontSize: 15,
    color: colors.ink,
  },
  sheetActionHint: {
    color: colors.inkMuted,
  },
  sheetClose: {
    marginTop: space.xs,
  },
  createFamily: {
    alignSelf: 'center',
    paddingVertical: space.xs,
    paddingHorizontal: space.sm,
  },
  createFamilyText: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.inkMuted,
  },
});

export default FamilyHeaderCapsule;