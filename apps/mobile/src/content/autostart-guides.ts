/**
 * P40-3 国内安卓厂商保活 / 自启动分步指引。
 *
 * 文案唯一来源是 assets/store-copy.json 的兄弟文件 assets/android-autostart-guides.json：
 * 厂商改路径时只改那个 JSON，App 不用发版；这里只做「类型收敛 + 机型匹配」，
 * 绝不二次抄写步骤文案，避免文档和界面写出两个版本。
 */
import guidesJson from '../../../../assets/android-autostart-guides.json';

/** JSON 里的 vendor 是字符串，收敛成联合类型后，匹配逻辑才能穷举 */
export type AutostartVendor =
  | 'huawei'
  | 'honor'
  | 'xiaomi'
  | 'oppo'
  | 'vivo'
  | 'generic';

export interface AutostartGuide {
  id: string;
  vendor: AutostartVendor;
  displayName: string;
  osNames: string[];
  aliases: string[];
  steps: string[];
  tip: string;
}

const VENDOR_ORDER: AutostartVendor[] = [
  'huawei',
  'honor',
  'xiaomi',
  'oppo',
  'vivo',
  'generic',
];

function normalizeVendor(raw: string): AutostartVendor {
  return VENDOR_ORDER.find((vendor) => vendor === raw) ?? 'generic';
}

export const AUTOSTART_INTRO: string = guidesJson.intro;
export const AUTOSTART_WHY: string = guidesJson.why;
export const AUTOSTART_FALLBACK_TIPS: string[] = [...guidesJson.fallbackTips];

export const AUTOSTART_GUIDES: AutostartGuide[] = guidesJson.guides.map((guide) => ({
  id: guide.id,
  vendor: normalizeVendor(guide.vendor),
  displayName: guide.displayName,
  osNames: [...guide.osNames],
  aliases: [...guide.aliases],
  steps: [...guide.steps],
  tip: guide.tip,
}));

export function findGuideByVendor(vendor: AutostartVendor): AutostartGuide {
  return (
    AUTOSTART_GUIDES.find((guide) => guide.vendor === vendor) ??
    AUTOSTART_GUIDES[AUTOSTART_GUIDES.length - 1] ??
    {
      id: 'autostart-generic',
      vendor: 'generic',
      displayName: '其他安卓机型（通用）',
      osNames: [],
      aliases: [],
      steps: [],
      tip: '',
    }
  );
}

/**
 * 按机型把命中的那套指引顶到最前。
 * React Native 里拿不到 Build.MANUFACTURER，所以调用方把 `Platform.constants`
 * 里能读到的 Manufacturer / Brand / Model 拼成字符串传进来（iOS 传空串即可）。
 */
export function orderGuidesForDevice(
  deviceDescriptor: string,
  guides: AutostartGuide[] = AUTOSTART_GUIDES,
): AutostartGuide[] {
  const haystack = deviceDescriptor.toLowerCase();
  if (haystack.trim().length === 0) {
    return guides;
  }
  const matched = guides.find((guide) =>
    guide.aliases.some((alias) => {
      const needle = alias.toLowerCase().replace(/\s+/g, '');
      return needle.length > 0 && haystack.replace(/\s+/g, '').includes(needle);
    }),
  );
  if (!matched) {
    return guides;
  }
  return [matched, ...guides.filter((guide) => guide.id !== matched.id)];
}

/** 机型说明卡上那句「诚实说明」：告诉用户这一步只是改善、不是保证 */
export const AUTOSTART_HONESTY_NOTE =
  '这些开关只能降低被系统清理的概率，不能 100% 保证后台常驻。真正稳定的做法是接入厂商推送通道（华为 Push Kit / 小米 MiPush / OPPO / vivo Push），我们已经排在后续版本。';
