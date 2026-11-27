import type {
  ImageVariant,
  ProcessedUpload,
  StorageService,
} from '../uploads/storage.service';

/** 三档 WebP 文件名后缀（`storage_key` 本身不含后缀）。 */
export const MEAL_PHOTO_VARIANTS: readonly ImageVariant[] = [
  'cover',
  'thumb',
  'original',
] as const;

/**
 * 从图片管线的处理结果推导内容寻址 `storage_key`。
 *
 * `ImageProcessingService` 产出的相对路径形如
 * `familyId/202611/<hash>_cover.webp`，去掉档位后缀即是共享基键。
 */
export function storageKeyFromProcessed(processed: ProcessedUpload): string {
  return processed.stored.cover.relativePath.replace(
    /_(cover|thumb|original)\.webp$/,
    '',
  );
}

/** `storage_key` → 三档相对路径（物理文件删除用）。 */
export function mealPhotoRelativePaths(storageKey: string): string[] {
  return MEAL_PHOTO_VARIANTS.map((variant) => `${storageKey}_${variant}.webp`);
}

export interface MealPhotoUrls {
  coverUrl: string;
  thumbUrl: string;
  originalUrl: string;
}

/** `storage_key` → 三档对外 URL（DTO 装配 / 封面清理用）。 */
export function mealPhotoUrls(
  storage: StorageService,
  storageKey: string,
): MealPhotoUrls {
  return {
    coverUrl: storage.publicUrl(`${storageKey}_cover.webp`),
    thumbUrl: storage.publicUrl(`${storageKey}_thumb.webp`),
    originalUrl: storage.publicUrl(`${storageKey}_original.webp`),
  };
}

/** best-effort 删除三档物理文件（不存在静默跳过；单档失败不阻断其余档）。 */
export async function deleteMealPhotoFiles(
  storage: StorageService,
  storageKey: string,
): Promise<void> {
  if (!storage.delete) return;
  for (const relativePath of mealPhotoRelativePaths(storageKey)) {
    try {
      await storage.delete(relativePath);
    } catch {
      // best-effort：孤儿文件由后续清理兜底，绝不阻断业务主流程。
    }
  }
}
