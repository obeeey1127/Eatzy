/**
 * 实时「今天」日历日期（`YYYY-MM-DD`），跨过本地 0 点自动翻日。
 *
 * 为什么需要它（v2.0.2 需求 5）：厨房看板 / 三餐页的 `today` 以前是渲染时算一次的常量，
 * 页面一直挂着（Tab 常驻）就再也不会变——于是「昨晚收尾的卡片」会一直留在看板上，
 * 而需求是「保留到第二天 0 点后自动清除」。这里把日期做成会自己滚动的状态。
 *
 * 三条刷新路径缺一不可：
 *  ① 次日 00:00 的 `setTimeout`（+200ms 缓冲，避免边界上早 1ms 触发拿到昨天）；
 *  ② `AppState` 回到 `active`：手机熄屏 / 后台时系统会节流甚至冻结定时器，
 *     早上打开 App 时定时器可能才刚被唤醒；
 *  ③ Web 的 `visibilitychange`：浏览器标签页被切换时同样会节流定时器（AppState 在 Web 上不可靠）。
 */
import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';

import { todayCalendarDate } from '../services/mock-data';

/** 距「本地时区下一个 00:00:00」的毫秒数；多给 200ms，别在边界上抢跑 */
function msUntilNextLocalMidnight(): number {
  const now = new Date();
  const nextMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    0,
    0,
  );
  return Math.max(1000, nextMidnight.getTime() - now.getTime() + 200);
}

export function useTodayCalendarDate(): string {
  const [today, setToday] = useState<string>(() => todayCalendarDate());

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    /** 重算一次日期；日期没变时 `setToday` 传同一份字符串，不会引发额外渲染 */
    const sync = () => {
      const next = todayCalendarDate();
      setToday((prev) => (prev === next ? prev : next));
    };

    const clearTimer = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    /** 递归排下一次翻日：每次醒来都按「现在」重新算距离，避免累计漂移 */
    const schedule = () => {
      clearTimer();
      if (disposed) {
        return;
      }
      timer = setTimeout(() => {
        timer = null;
        sync();
        schedule();
      }, msUntilNextLocalMidnight());
    };

    schedule();

    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        return;
      }
      // 回前台先同步一次，再按当前时间重排定时器（旧定时器的目标时刻可能早已过去）
      sync();
      schedule();
    });

    let removeVisibilityListener: (() => void) | null = null;
    // 本项目没有 DOM lib（tsconfig types 只挂 react / react-native），
    // 跟确认框那边一样用 `globalThis` 上的窄类型拿浏览器对象
    const webDocument =
      Platform.OS === 'web'
        ? (
            globalThis as {
              document?: {
                visibilityState?: string;
                addEventListener?: (type: string, listener: () => void) => void;
                removeEventListener?: (type: string, listener: () => void) => void;
              };
            }
          ).document
        : undefined;
    if (webDocument?.addEventListener) {
      const onVisibilityChange = () => {
        if (webDocument.visibilityState !== 'visible') {
          return;
        }
        sync();
        schedule();
      };
      webDocument.addEventListener('visibilitychange', onVisibilityChange);
      removeVisibilityListener = () =>
        webDocument.removeEventListener?.('visibilitychange', onVisibilityChange);
    }

    return () => {
      disposed = true;
      clearTimer();
      appStateSubscription.remove();
      removeVisibilityListener?.();
    };
    // 只在挂载时装一次：内部所有刷新都走 sync / schedule，不依赖外部变量
  }, []);

  return today;
}

export default useTodayCalendarDate;
