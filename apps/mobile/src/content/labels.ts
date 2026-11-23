/**
 * 角色 / 视角的人类可读文案，以及邀请分享话术。
 * UI 里凡是要显示「CHEF / DINER」的地方都从这里取，不各自翻译。
 */
import type { MemberRole } from '@eatzy/shared';

export const MEMBER_ROLES_LABEL: Record<MemberRole, string> = {
  CHEF: '大厨',
  DINER: '食客',
};

export const VIEW_MODE_LABEL: Record<MemberRole, string> = {
  CHEF: '大厨视角',
  DINER: '食客视角',
};

export const VIEW_MODE_HINT: Record<MemberRole, string> = {
  CHEF: '审批点单 · 买菜清单 · 厨房模式',
  DINER: '点菜 · 备注口味 · 摇盲盒',
};

/** 邀请家人的分享文案：说清「这是什么、点哪里、多久有效」 */
export function buildInviteShareText(params: {
  familyName: string;
  code: string;
  expiresAt: string;
}): string {
  const expiresDate = params.expiresAt.slice(0, 10);
  return [
    `来「${params.familyName}」点今晚的菜吧 🍚`,
    `在易吃 App 里输入邀请码：${params.code}`,
    `（8 位，${expiresDate} 前有效）`,
    '进去之后就能看家里的菜单、点单、写口味备注。',
  ].join('\n');
}

/** 邀请码有效期按「天」说人话，避免用户去数日期 */
export function daysUntil(isoDate: string, now: Date = new Date()): number {
  const target = new Date(isoDate).getTime();
  if (Number.isNaN(target)) {
    return 0;
  }
  const diff = target - now.getTime();
  return Math.max(0, Math.ceil(diff / (24 * 60 * 60 * 1000)));
}