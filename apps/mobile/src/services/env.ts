/**
 * 环境变量读取（Expo EXPO_PUBLIC_* 约定）。
 * 注意：必须写成 `process.env.EXPO_PUBLIC_X` 这样的静态成员访问，babel-preset-expo
 * 才会在打包时把字面量替换成真实值；动态 key 取值在真机上是 undefined。
 */
declare const process: {
  env: {
    EXPO_PUBLIC_API_URL?: string;
    EXPO_PUBLIC_USE_MOCK?: string;
    EXPO_PUBLIC_WS_URL?: string;
    [key: string]: string | undefined;
  };
};

export const EXPO_PUBLIC_API_URL = process.env.EXPO_PUBLIC_API_URL ?? '';
export const EXPO_PUBLIC_USE_MOCK = process.env.EXPO_PUBLIC_USE_MOCK ?? 'true';
export const EXPO_PUBLIC_WS_URL = process.env.EXPO_PUBLIC_WS_URL ?? '';

/** 默认走 Mock（除非显式 EXPO_PUBLIC_USE_MOCK=false），保证无后端也能全交互体验 */
export const USE_MOCK_BY_DEFAULT = EXPO_PUBLIC_USE_MOCK !== 'false';