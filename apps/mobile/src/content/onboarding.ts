/**
 * 引导页文案与插画映射。
 * 文案**直接复用** assets/store-copy.json 的 onboardingSlides 与 iosInfoPlist 说明文案，
 * 不在 App 里二次抄写，改文案只改那一个 JSON（避免两处不一致）。
 */
import storeCopy from '../../../../assets/store-copy.json';

import type { IllustrationName } from '../components/Illustrations';

export interface OnboardingSlide {
  id: string;
  order: number;
  title: string;
  subtitle: string;
  illustration: IllustrationName;
  illustrationAlt: string;
  accent: string;
}

const ILLUSTRATION_BY_FILE: Record<string, IllustrationName> = {
  'empty-menu.svg': 'empty-menu',
  'empty-orders.svg': 'empty-orders',
  'empty-shopping.svg': 'empty-shopping',
  'offline-network.svg': 'offline-network',
  'blindbox-hero.svg': 'blindbox-hero',
};

export const ONBOARDING_SLIDES: OnboardingSlide[] = storeCopy.onboardingSlides.map((slide) => ({
  id: slide.id,
  order: slide.order,
  title: slide.title,
  subtitle: slide.subtitle,
  illustration: ILLUSTRATION_BY_FILE[slide.illustration] ?? 'empty-menu',
  illustrationAlt: slide.illustrationAlt,
  accent: slide.accent,
}));

/** 通知权限「温润预说明」：用 Info.plist 那份三段式文案做前置卡片，不直接弹系统框 */
export const NOTIFICATION_PITCH = {
  title: '先跟你说一声：会给你发这些提醒',
  body: storeCopy.iosInfoPlist.NSUserNotificationsUsageDescription,
  primaryLabel: '知道了，进去看看',
  secondaryLabel: '暂不开启',
} as const;

export const BRAND = {
  nameZh: '易吃',
  nameEn: 'Eatzy',
  tagline: storeCopy.app.positioning,
} as const;

export const LEGAL_COPY = {
  privacyPolicyUrl: storeCopy.appStoreMetadata.privacyPolicyUrl,
  termsOfServiceUrl: storeCopy.appStoreMetadata.termsOfServiceUrl,
  supportUrl: storeCopy.appStoreMetadata.supportUrl,
  consentPrefix: '读过了并同意',
  privacyLabel: '《隐私政策》',
  termsLabel: '《用户协议》',
  conjunction: '与',
} as const;