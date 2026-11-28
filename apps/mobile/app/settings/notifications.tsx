/**
 * P40-3 推送与保活设置。
 *
 * 这一页要诚实地回答两件事：
 *  1) 「为什么我收不到提醒？」—— 通知权限 + 国内安卓的省电策略；
 *  2) 「你让我开的这些开关到底有什么用？」—— 只降低被系统清理的概率，不是保证。
 * 厂商步骤文案全部来自 assets/android-autostart-guides.json（通过 src/content/autostart-guides.ts），
 * 改路径只改 JSON，不发版。
 */
import { useEffect, useMemo, useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ChevronDown, ChevronUp } from 'lucide-react-native';

import { Button, Card, StackScaffold, TagBadge } from '../../src/components';
import {
  AUTOSTART_FALLBACK_TIPS,
  AUTOSTART_GUIDES,
  AUTOSTART_HONESTY_NOTE,
  AUTOSTART_INTRO,
  AUTOSTART_WHY,
  orderGuidesForDevice,
} from '../../src/content/autostart-guides';
import { isMockMode } from '../../src/services/api-client';
import { loadNotificationsSafe } from '../../src/services/notifications-safe';
import { REALTIME_STATUS_LABEL } from '../../src/services/realtime';
import { useAppStore } from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, typography } from '../../src/theme/tokens';

const PUSH_PREFS_KEY = 'eatzy.push.prefs.v1';

type PermissionState = 'granted' | 'askable' | 'blocked' | 'unavailable' | 'unknown';

/**
 * 通知模块统一走 `notifications-safe`（先探活原生模块再 import）。
 * 本页不再自己 `import('expo-notifications')`：缺 `ExpoApplication` 时那条路径会直接红屏。
 */
const loadNotificationsModule = loadNotificationsSafe;

function androidDescriptor(): string {
  if (Platform.OS !== 'android') {
    return '';
  }
  // Platform.constants 里能拿到 Manufacturer / Brand / Model，类型定义没有这两个字段，只能宽松取
  const constants = Platform.constants as unknown as Record<string, unknown>;
  return [constants.Manufacturer, constants.Brand, constants.Model]
    .filter((value): value is string => typeof value === 'string' && value.length > 0)
    .join(' ');
}

export default function NotificationSettingsScreen() {
  const realtimeStatus = useAppStore((state) => state.realtimeStatus);
  // Mock 模式下压根没有 WebSocket 连接，状态行要说清楚而不是显示「未连接」
  const mockMode = isMockMode();

  const [permission, setPermission] = useState<PermissionState>('unknown');
  const [requesting, setRequesting] = useState(false);
  const [backgroundPolling, setBackgroundPolling] = useState(false);
  const [expandedGuideId, setExpandedGuideId] = useState<string | null>(null);

  const guides = useMemo(() => orderGuidesForDevice(androidDescriptor()), []);

  useEffect(() => {
    void (async () => {
      try {
        const Notifications = await loadNotificationsModule();
        if (!Notifications) {
          setPermission('unavailable');
          return;
        }
        const current = await Notifications.getPermissionsAsync();
        setPermission(
          current.granted ? 'granted' : current.canAskAgain ? 'askable' : 'blocked',
        );
      } catch {
        setPermission('unknown');
      }
    })();
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const raw = await AsyncStorage.getItem(PUSH_PREFS_KEY);
        if (!raw) {
          return;
        }
        const parsed = JSON.parse(raw) as { backgroundPolling?: boolean };
        setBackgroundPolling(parsed.backgroundPolling === true);
      } catch {
        // 读不到就用默认值，不打扰用户
      }
    })();
  }, []);

  const toggleBackgroundPolling = (next: boolean) => {
    setBackgroundPolling(next);
    void AsyncStorage.setItem(
      PUSH_PREFS_KEY,
      JSON.stringify({ backgroundPolling: next }),
    ).catch(() => undefined);
  };

  const requestPermission = async () => {
    setRequesting(true);
    try {
      const Notifications = await loadNotificationsModule();
      if (!Notifications) {
        setPermission('unavailable');
        return;
      }
      const result = await Notifications.requestPermissionsAsync();
      setPermission(
        result.granted ? 'granted' : result.canAskAgain ? 'askable' : 'blocked',
      );
    } catch {
      setPermission('unknown');
    } finally {
      setRequesting(false);
    }
  };

  const permissionLabel: Record<PermissionState, string> = {
    granted: '已允许通知',
    askable: '还没允许，可以现在开启',
    blocked: '已被系统拒绝，需要去设置里打开',
    unavailable: '当前运行环境不支持系统推送',
    unknown: '暂时读不到权限状态',
  };

  return (
    <StackScaffold title="推送与保活" subtitle="决定你能不能及时收到家人的点单提醒">
      <Card padding={space.md} style={styles.section}>
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>通知权限</Text>
          <TagBadge
            label={permissionLabel[permission]}
            tone={permission === 'granted' ? 'moss' : permission === 'blocked' ? 'cinnabar' : 'amber'}
          />
        </View>
        <Text style={[typography.caption, styles.hint]}>
          易吃只在你家人点单、大厨开火时提醒你，不做营销推送。随时可以在系统设置里关掉。
        </Text>
        <View style={styles.buttonRow}>
          {permission !== 'granted' ? (
            <Button
              label="开启通知"
              size="md"
              loading={requesting}
              disabled={permission === 'blocked' || permission === 'unavailable'}
              onPress={() => {
                void requestPermission();
              }}
              style={styles.flexButton}
            />
          ) : null}
          <Button
            label="去系统设置"
            variant="secondary"
            size="md"
            onPress={() => {
              void Linking.openSettings().catch(() => undefined);
            }}
            style={styles.flexButton}
          />
        </View>
      </Card>

      <Card padding={space.md} style={styles.section}>
        <Text style={styles.sectionTitle}>后台与连接</Text>
        <View style={styles.switchRow}>
          <View style={styles.switchText}>
            <Text style={styles.switchLabel}>大厨端后台轮询</Text>
            <Text style={[typography.caption, styles.hint]}>
              打开 App 时每隔一段时间主动拉一次新点单，弥补实时连接被系统掐断的缺口。
            </Text>
          </View>
          <Switch
            value={backgroundPolling}
            onValueChange={toggleBackgroundPolling}
            trackColor={{ false: colors.bgSunken, true: colors.moss }}
            thumbColor={colors.bgCard}
          />
        </View>
        <View style={styles.statusRow}>
          <Text style={[typography.caption, styles.hint]}>实时连接</Text>
          <Text
            style={[
              styles.statusValue,
              realtimeStatus === 'online' ? styles.statusOnline : null,
            ]}
          >
            {mockMode ? 'Mock 模式（无需连接）' : REALTIME_STATUS_LABEL[realtimeStatus]}
          </Text>
        </View>
        <Text style={[typography.caption, styles.hint]}>
          说明：轮询只在 App 还活着的时候有效。App 被系统彻底杀掉后，只能靠厂商推送通道唤醒，
          这块我们排在后续版本接入。
        </Text>
      </Card>

      <Card padding={space.md} style={styles.section}>
        <Text style={styles.sectionTitle}>国内安卓自启动设置</Text>
        <Text style={[typography.body, styles.body]}>{AUTOSTART_INTRO}</Text>
        <Text style={[typography.caption, styles.hint]}>{AUTOSTART_WHY}</Text>
        <Text style={[typography.caption, styles.honesty]}>{AUTOSTART_HONESTY_NOTE}</Text>
      </Card>

      {guides.map((guide, index) => {
        const expanded = expandedGuideId === guide.id;
        const isFirst = index === 0 && Platform.OS === 'android';
        return (
          <Card key={guide.id} padding={0} style={styles.guideCard}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              onPress={() => setExpandedGuideId(expanded ? null : guide.id)}
              style={({ pressed }) => [styles.guideHeader, pressed ? styles.guidePressed : null]}
            >
              <View style={styles.guideHeaderText}>
                <View style={styles.guideTitleRow}>
                  <Text style={styles.guideTitle}>{guide.displayName}</Text>
                  {isFirst ? <TagBadge label="按你的机型排前面" tone="cinnabar" /> : null}
                </View>
                <Text style={[typography.caption, styles.hint]}>
                  {guide.osNames.slice(0, 3).join(' / ')} · {guide.steps.length} 步
                </Text>
              </View>
              {expanded ? (
                <ChevronUp size={18} strokeWidth={1.75} color={colors.inkMuted} />
              ) : (
                <ChevronDown size={18} strokeWidth={1.75} color={colors.inkMuted} />
              )}
            </Pressable>
            {expanded ? (
              <View style={styles.guideBody}>
                {guide.steps.map((step, stepIndex) => (
                  <View key={`${guide.id}-${stepIndex}`} style={styles.stepRow}>
                    <Text style={styles.stepIndex}>{stepIndex + 1}</Text>
                    <Text style={[typography.body, styles.stepText]}>{step}</Text>
                  </View>
                ))}
                <View style={styles.tipBox}>
                  <Text style={[typography.caption, styles.tipText]}>{guide.tip}</Text>
                </View>
              </View>
            ) : null}
          </Card>
        );
      })}

      <Card padding={space.md} style={styles.section}>
        <Text style={styles.sectionTitle}>还是收不到提醒？</Text>
        {AUTOSTART_FALLBACK_TIPS.map((tip) => (
          <View key={tip} style={styles.fallbackRow}>
            <Text style={styles.fallbackDot}>·</Text>
            <Text style={[typography.body, styles.body]}>{tip}</Text>
          </View>
        ))}
      </Card>

      <Text style={[typography.caption, styles.footerNote]}>
        共收录 {AUTOSTART_GUIDES.length} 套厂商路径。厂商改版导致步骤对不上时，告诉我们机型与系统版本。
      </Text>
    </StackScaffold>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: space.xs,
  },
  sectionTitle: {
    fontFamily: fonts.brand,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.ink,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  hint: {
    color: colors.inkMuted,
    lineHeight: 18,
  },
  body: {
    color: colors.inkSoft,
    fontSize: 14,
    lineHeight: 21,
  },
  honesty: {
    color: colors.cinnabar,
    lineHeight: 19,
  },
  buttonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    marginTop: space.xxs,
  },
  flexButton: {
    flex: 1,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
  },
  switchText: {
    flex: 1,
    gap: 2,
  },
  switchLabel: {
    fontFamily: fonts.body,
    fontSize: 15,
    fontWeight: '600',
    color: colors.ink,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.xs,
  },
  statusValue: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.inkMuted,
    flexShrink: 1,
    textAlign: 'right',
  },
  statusOnline: {
    color: colors.moss,
    fontWeight: '600',
  },
  guideCard: {
    overflow: 'hidden',
  },
  guideHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    padding: space.md,
    minHeight: 60,
  },
  guidePressed: {
    backgroundColor: colors.bgSunken,
  },
  guideHeaderText: {
    flex: 1,
    gap: 2,
  },
  guideTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  guideTitle: {
    fontFamily: fonts.body,
    fontSize: 15,
    fontWeight: '600',
    color: colors.ink,
  },
  guideBody: {
    paddingHorizontal: space.md,
    paddingBottom: space.md,
    gap: space.xs,
    borderTopWidth: hairline,
    borderTopColor: colors.line,
    paddingTop: space.sm,
  },
  stepRow: {
    flexDirection: 'row',
    gap: space.xs,
  },
  stepIndex: {
    fontFamily: fonts.num,
    fontSize: 13,
    lineHeight: 21,
    fontWeight: '700',
    color: colors.cinnabar,
    minWidth: 16,
    fontVariant: ['tabular-nums'],
  },
  stepText: {
    flex: 1,
    color: colors.ink,
    fontSize: 14,
    lineHeight: 21,
  },
  tipBox: {
    backgroundColor: colors.amberWash,
    borderRadius: radius.sm,
    padding: space.sm,
    marginTop: space.xxs,
  },
  tipText: {
    color: colors.inkSoft,
    lineHeight: 19,
  },
  fallbackRow: {
    flexDirection: 'row',
    gap: 6,
  },
  fallbackDot: {
    fontFamily: fonts.body,
    fontSize: 14,
    lineHeight: 21,
    color: colors.cinnabar,
  },
  footerNote: {
    color: colors.inkMuted,
    textAlign: 'center',
  },
});
