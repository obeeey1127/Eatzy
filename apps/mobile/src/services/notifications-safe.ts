/**
 * `expo-notifications` 的安全加载口（v2.3.1）。
 *
 * 为什么需要这一层：`expo-notifications/build/index.js` 在**模块顶层**静态引入
 * `getExpoPushTokenAsync` → `expo-application` → `requireNativeModule('ExpoApplication')`，
 * 另外还有 10 多个通知原生模块同样在顶层 require。Metro 的 `guardedLoadModule`
 * 捕获到这类 `requireNativeModule` 异常后会直接 `ErrorUtils.reportFatalError`
 * 弹红屏（`Uncaught Error: Cannot find native module 'ExpoApplication'`）——
 * 外层的 `try / catch` 根本拦不住，所以「先 import 再 catch」是无效防护。
 *
 * 唯一可靠的顺序是：**先用绝不抛错的 `requireOptionalNativeModule` 探活所有顶层强依赖，
 * 任一缺失就根本不执行 `import('expo-notifications')`**。
 * 这样在 Expo Go / 精简客户端 / 未链接原生模块的构建里，通知只是静默不可用，绝不红屏。
 */
import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

type NotificationsModule = typeof import('expo-notifications');

/**
 * `expo-notifications` 顶层静态依赖的原生模块（照 `build/*.native.js` 里的
 * `requireNativeModule(...)` 逐个核对，漏一个就还会红屏）。
 * `ExpoApplication` 来自 `expo-application`，是这次崩溃的直接元凶。
 */
const COMMON_NATIVE_MODULES = [
  'ExpoApplication',
  'ExpoNotificationScheduler',
  'ExpoNotificationPermissionsModule',
  'ExpoNotificationsEmitter',
  'ExpoNotificationsHandlerModule',
  'ExpoNotificationPresenter',
  'ExpoBadgeModule',
  'ExpoPushTokenManager',
  'NotificationsServerRegistrationModule',
  'ExpoBackgroundNotificationTasksModule',
  'ExpoNotificationCategoriesModule',
] as const;

/** 只有 Android 才有渠道概念，其他平台缺这两个模块是正常的 */
const ANDROID_NATIVE_MODULES = [
  'ExpoNotificationChannelManager',
  'ExpoNotificationChannelGroupManager',
] as const;

/** 探活：任一原生模块缺失即判定「当前构建不支持通知」 */
function nativeModulesAvailable(): boolean {
  if (Platform.OS === 'web') {
    return false;
  }
  const names: readonly string[] =
    Platform.OS === 'android'
      ? [...COMMON_NATIVE_MODULES, ...ANDROID_NATIVE_MODULES]
      : COMMON_NATIVE_MODULES;
  for (const name of names) {
    try {
      if (!requireOptionalNativeModule(name)) {
        return false;
      }
    } catch {
      // 理论上 requireOptionalNativeModule 不抛，兜一层保证「探活本身绝不崩」
      return false;
    }
  }
  return true;
}

/**
 * 加载 `expo-notifications`；当前环境缺原生模块时返回 `null`。
 * 调用方一律按 `null` 做降级（静默不发通知 / 页面显示「不支持系统推送」）。
 */
export async function loadNotificationsSafe(): Promise<NotificationsModule | null> {
  if (!nativeModulesAvailable()) {
    return null;
  }
  try {
    return await import('expo-notifications');
  } catch {
    // 探活通过但 import 仍失败（极端情况：打包产物缺文件），同样静默降级
    return null;
  }
}

export type { NotificationsModule };
