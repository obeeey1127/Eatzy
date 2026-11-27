import { z } from 'zod';
import {
  DIETARY_AVOID_TAGS,
  type AttendanceDisplayStatus,
} from './enums';

export interface DietaryAlertMemberInput {
  /** 仅 DINING（本餐确认回家吃饭）成员参与厨房忌口汇总 */
  status: AttendanceDisplayStatus;
  dietaryAvoidTags?: readonly string[];
  dietaryNote?: string | null;
}

export const DietaryAlertSummarySchema = z.object({
  tags: z.array(z.string()),
  notes: z.array(z.string()),
  hasAlerts: z.boolean(),
});
export type DietaryAlertSummary = z.infer<typeof DietaryAlertSummarySchema>;

/**
 * 汇总本餐确认回家吃饭成员的常驻忌口与备注（v2.4 前后端与 Mock 单源纯函数）。
 * - 仅 `status === 'DINING'` 的成员参与汇总（大厨恒 DINING）；
 * - 常用忌口标签按 `DIETARY_AVOID_TAGS` 固定词表顺序去重输出；词表外标签按出现顺序附后；
 * - 自由备注 trim、去空、去重；
 * - 无任何内容时 `hasAlerts === false`，前端据此零噪点不渲染占位。
 */
export function aggregateDietaryAlerts(
  members: readonly DietaryAlertMemberInput[],
): DietaryAlertSummary {
  const tagSet = new Set<string>();
  const extraTags: string[] = [];
  const noteSet = new Set<string>();
  const notes: string[] = [];

  const canonicalSet = new Set<string>(DIETARY_AVOID_TAGS);

  for (const member of members) {
    if (member.status !== 'DINING') {
      continue;
    }
    for (const rawTag of member.dietaryAvoidTags ?? []) {
      const tag = rawTag.trim();
      if (!tag) continue;
      if (canonicalSet.has(tag)) {
        tagSet.add(tag);
      } else if (!tagSet.has(tag)) {
        tagSet.add(tag);
        extraTags.push(tag);
      }
    }
    const note = member.dietaryNote?.trim();
    if (note && !noteSet.has(note)) {
      noteSet.add(note);
      notes.push(note);
    }
  }

  const orderedCanonical = DIETARY_AVOID_TAGS.filter((tag) => tagSet.has(tag));
  const tags = [...orderedCanonical, ...extraTags];

  return {
    tags,
    notes,
    hasAlerts: tags.length > 0 || notes.length > 0,
  };
}
