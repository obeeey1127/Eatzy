/**
 * 破坏性二次确认（三端一致）。
 *
 * 为什么不是直接用 `Alert.alert`：react-native-web 的 `Alert` 是「空实现」，
 * Web 上弹不出任何东西——线上的「撤回这道菜？ / 改不回家？」会直接静默失败，
 * 用户点了没反应，只能再点一次。这里在 Web 上退化成 `window.confirm`，
 * iOS / Android 仍用原生的破坏性按钮样式。
 *
 * v2.0 review P2-16：改成返回 `Promise<boolean>`。
 * 调用方要 `await` 这个结果再结束 busy——否则「确认框还开着，按钮已经恢复可点」，
 * 连点会叠出两个确认框，甚至把同一个动作提交两次。
 *
 * 不新增任何 Modal：这一层只负责「问一句」，视觉与嵌套坑一个都不引入。
 */
import { Alert, Platform } from 'react-native';

export interface ConfirmDestructiveOptions {
  title: string;
  message: string;
  /** 确认按钮文案（默认「确定」） */
  confirmLabel?: string;
  /** 取消按钮文案（默认「先不动」） */
  cancelLabel?: string;
}

/**
 * 三端一致的「问一句」：Web 退化成 `window.confirm`，iOS / Android 走原生 `Alert.alert`。
 *
 * `confirmStyle` 只影响原生确认按钮的视觉：破坏性动作（撤菜 / 改不回家）用 `destructive`
 * 染红，普通确认（「要现在进买菜清单吗？」）保持默认色，别把好意头的动作也染成危险色。
 */
function askConfirm(
  {
    title,
    message,
    confirmLabel = '确定',
    cancelLabel = '先不动',
  }: ConfirmDestructiveOptions,
  confirmStyle: 'destructive' | 'default',
): Promise<boolean> {
  if (Platform.OS === 'web') {
    const target = globalThis as {
      confirm?: (prompt: string) => boolean;
    };
    if (typeof target.confirm === 'function') {
      return Promise.resolve(target.confirm(`${title}\n\n${message}`));
    }
    // 极端环境（SSR / 壳内 WebView 禁用 confirm）下宁可不动：破坏性操作不能静默执行
    return Promise.resolve(false);
  }
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const settle = (value: boolean) => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(value);
    };
    Alert.alert(
      title,
      message,
      [
        { text: cancelLabel, style: 'cancel', onPress: () => settle(false) },
        { text: confirmLabel, style: confirmStyle, onPress: () => settle(true) },
      ],
      // Android 点遮罩 / 返回键关闭：必须显式当成「取消」，否则 Promise 永不 resolve，
      // 调用方的 busy 会一直挂着（按钮永久禁用）
      { cancelable: true, onDismiss: () => settle(false) },
    );
  });
}

/**
 * 问一句「确定吗？」（破坏性操作）。
 * @returns true = 用户确认执行；false = 取消 / 环境无法询问（破坏性操作宁可不做）
 */
export function confirmDestructive(options: ConfirmDestructiveOptions): Promise<boolean> {
  return askConfirm(options, 'destructive');
}

/**
 * 问一句「要不要顺手做这件事？」（非破坏性确认）。
 * @returns true = 用户确认；false = 取消 / 环境无法询问（调用方按「不做」处理）
 */
export function confirmAction(options: ConfirmDestructiveOptions): Promise<boolean> {
  return askConfirm(options, 'default');
}
