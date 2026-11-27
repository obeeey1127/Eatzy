import { z } from 'zod';
import { MEAL_SLOT_LIMITS, MealTypeSchema } from '../enums';
import { CalendarDateSchema, IsoDateTimeSchema, UuidSchema } from './auth';

export const MealPhotoSchema = z.object({
  id: UuidSchema,
  familyId: UuidSchema,
  mealDate: CalendarDateSchema,
  mealType: MealTypeSchema,
  dishId: UuidSchema.nullable(),
  dishName: z.string().nullable().optional(),
  uploaderId: UuidSchema,
  uploaderNickname: z.string(),
  caption: z.string().nullable(),
  // 与 UploadImageResponseSchema 一致：允许生产 https 与开发 /uploads 相对路径
  coverUrl: z.string().min(1),
  thumbUrl: z.string().min(1),
  originalUrl: z.string().min(1),
  createdAt: IsoDateTimeSchema,
});
export type MealPhoto = z.infer<typeof MealPhotoSchema>;

// O26: POST /v1/families/:fid/meal-photos (multipart fields)
export const CreateMealPhotoRequestSchema = z.object({
  mealDate: CalendarDateSchema,
  mealType: MealTypeSchema,
  dishId: UuidSchema.nullable().optional(),
  caption: z
    .string()
    .trim()
    .max(MEAL_SLOT_LIMITS.mealPhotoCaptionMax)
    .nullable()
    .optional(),
});
export type CreateMealPhotoRequest = z.infer<typeof CreateMealPhotoRequestSchema>;

export const CreateMealPhotoResponseSchema = z.object({
  photo: MealPhotoSchema,
});
export type CreateMealPhotoResponse = z.infer<typeof CreateMealPhotoResponseSchema>;

// O27: GET /v1/families/:fid/meal-photos
export const MealPhotoListQuerySchema = z
  .object({
    mealDate: CalendarDateSchema.optional(),
    mealType: MealTypeSchema.optional(),
    fromDate: CalendarDateSchema.optional(),
    toDate: CalendarDateSchema.optional(),
  })
  .refine(
    (v) => v.mealDate !== undefined || (v.fromDate !== undefined && v.toDate !== undefined),
    { message: '请提供 mealDate 或 fromDate + toDate' },
  );
export type MealPhotoListQuery = z.infer<typeof MealPhotoListQuerySchema>;

export const MealPhotoListResponseSchema = z.object({
  photos: z.array(MealPhotoSchema),
});
export type MealPhotoListResponse = z.infer<typeof MealPhotoListResponseSchema>;

// O28: DELETE /v1/families/:fid/meal-photos/:photoId
export const DeleteMealPhotoResponseSchema = z.object({
  deleted: z.literal(true),
});
export type DeleteMealPhotoResponse = z.infer<typeof DeleteMealPhotoResponseSchema>;

// O29: POST /v1/families/:fid/meal-photos/:photoId/dish-cover
export const SetMealPhotoAsDishCoverResponseSchema = z.object({
  dishId: UuidSchema,
  coverUrl: z.string().min(1),
});
export type SetMealPhotoAsDishCoverResponse = z.infer<
  typeof SetMealPhotoAsDishCoverResponseSchema
>;
