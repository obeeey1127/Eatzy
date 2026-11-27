import { z } from 'zod';
import { MEAL_SLOT_LIMITS, MealTypeSchema } from '../enums';
import { ErrorCodeSchema } from '../errors';
import { CalendarDateSchema, IsoDateTimeSchema, UuidSchema } from './auth';

export const MealSlotSettingSchema = z.object({
  familyId: UuidSchema,
  mealDate: CalendarDateSchema,
  mealType: MealTypeSchema,
  dineOut: z.boolean(),
  venueName: z.string().nullable(),
  dineOutNote: z.string().nullable(),
  guestCount: z.number().int().min(0).max(MEAL_SLOT_LIMITS.guestCountMax),
  dineOutSetBy: UuidSchema.nullable(),
  dineOutSetByName: z.string().nullable().optional(),
  dineOutSetAt: IsoDateTimeSchema.nullable(),
  updatedAt: IsoDateTimeSchema,
});
export type MealSlotSetting = z.infer<typeof MealSlotSettingSchema>;

// O22: GET /v1/families/:fid/meal-slot-settings
export const MealSlotSettingsQuerySchema = z
  .object({
    date: CalendarDateSchema.optional(),
    fromDate: CalendarDateSchema.optional(),
    toDate: CalendarDateSchema.optional(),
  })
  .refine(
    (v) => v.date !== undefined || (v.fromDate !== undefined && v.toDate !== undefined),
    { message: '请提供 date 或 fromDate + toDate' },
  );
export type MealSlotSettingsQuery = z.infer<typeof MealSlotSettingsQuerySchema>;

export const MealSlotSettingsResponseSchema = z.object({
  settings: z.array(MealSlotSettingSchema),
});
export type MealSlotSettingsResponse = z.infer<typeof MealSlotSettingsResponseSchema>;

// O23: PUT /v1/families/:fid/meal-slot-settings
export const UpdateMealSlotSettingRequestSchema = z
  .object({
    mealDate: CalendarDateSchema,
    mealType: MealTypeSchema,
    dineOut: z.boolean().optional(),
    venueName: z.string().trim().max(MEAL_SLOT_LIMITS.venueNameMax).nullable().optional(),
    dineOutNote: z.string().trim().max(MEAL_SLOT_LIMITS.dineOutNoteMax).nullable().optional(),
    guestCount: z.number().int().min(0).max(MEAL_SLOT_LIMITS.guestCountMax).optional(),
    confirmCancelExisting: z.boolean().optional().default(false),
  })
  .superRefine((v, ctx) => {
    if (
      v.dineOut === undefined &&
      v.guestCount === undefined &&
      v.venueName === undefined &&
      v.dineOutNote === undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: '至少修改一项餐次设置',
      });
    }
  });
export type UpdateMealSlotSettingRequest = z.infer<
  typeof UpdateMealSlotSettingRequestSchema
>;

export const UpdateMealSlotSettingResponseSchema = z.object({
  setting: MealSlotSettingSchema,
  cancelledOrderId: UuidSchema.nullable(),
});
export type UpdateMealSlotSettingResponse = z.infer<
  typeof UpdateMealSlotSettingResponseSchema
>;

// O24: POST /v1/families/:fid/meal-slot-settings/bulk-dine-out
export const BulkDineOutRequestSchema = z.object({
  mealDate: CalendarDateSchema,
  /** 省略 = 当天所有未结束餐次 */
  mealTypes: z.array(MealTypeSchema).min(1).max(3).optional(),
  venueName: z.string().trim().max(MEAL_SLOT_LIMITS.venueNameMax).nullable().optional(),
  dineOutNote: z.string().trim().max(MEAL_SLOT_LIMITS.dineOutNoteMax).nullable().optional(),
  confirmCancelExisting: z.boolean().optional().default(false),
});
export type BulkDineOutRequest = z.infer<typeof BulkDineOutRequestSchema>;

export const BulkDineOutResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    mealType: MealTypeSchema,
    setting: MealSlotSettingSchema,
    cancelledOrderId: UuidSchema.nullable(),
  }),
  z.object({
    ok: z.literal(false),
    mealType: MealTypeSchema,
    code: ErrorCodeSchema,
    message: z.string(),
  }),
]);
export type BulkDineOutResult = z.infer<typeof BulkDineOutResultSchema>;

export const BulkDineOutResponseSchema = z.object({
  mealDate: CalendarDateSchema,
  results: z.array(BulkDineOutResultSchema),
});
export type BulkDineOutResponse = z.infer<typeof BulkDineOutResponseSchema>;

// O25: PATCH /v1/families/:fid/meal-slot-settings/dine-out-note
export const UpdateDineOutNoteRequestSchema = z.object({
  mealDate: CalendarDateSchema,
  mealType: MealTypeSchema,
  dineOutNote: z.string().trim().max(MEAL_SLOT_LIMITS.dineOutNoteMax).nullable(),
});
export type UpdateDineOutNoteRequest = z.infer<typeof UpdateDineOutNoteRequestSchema>;

export const UpdateDineOutNoteResponseSchema = z.object({
  setting: MealSlotSettingSchema,
});
export type UpdateDineOutNoteResponse = z.infer<typeof UpdateDineOutNoteResponseSchema>;
