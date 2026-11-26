import { z } from 'zod';
import { MealTypeSchema, NotificationTypeSchema } from '../enums';
import { CalendarDateSchema, IsoDateTimeSchema, UuidSchema } from './auth';

export const NotificationSchema = z.object({
  id: UuidSchema,
  familyId: UuidSchema,
  familyName: z.string().nullable().optional(),
  type: NotificationTypeSchema,
  title: z.string(),
  body: z.string(),
  orderId: UuidSchema.nullable(),
  mealDate: CalendarDateSchema.nullable(),
  mealType: MealTypeSchema.nullable(),
  payload: z.record(z.unknown()).default({}),
  readAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
});
export type Notification = z.infer<typeof NotificationSchema>;

// N1: GET /v1/notifications
export const NotificationListQuerySchema = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  unreadOnly: z.coerce.boolean().optional(),
  /** 可选：只查某个家庭；缺省返回当前用户跨家庭的全部通知 */
  familyId: UuidSchema.optional(),
});
export type NotificationListQuery = z.infer<typeof NotificationListQuerySchema>;

export const NotificationListResponseSchema = z.object({
  items: z.array(NotificationSchema),
  nextCursor: z.string().nullable(),
  unreadCount: z.number().int().nonnegative(),
});
export type NotificationListResponse = z.infer<typeof NotificationListResponseSchema>;

// N2: PATCH /v1/notifications/:id/read
export const MarkNotificationReadResponseSchema = z.object({
  id: UuidSchema,
  readAt: IsoDateTimeSchema,
  unreadCount: z.number().int().nonnegative(),
});
export type MarkNotificationReadResponse = z.infer<
  typeof MarkNotificationReadResponseSchema
>;

// N3: POST /v1/notifications/read-all
export const MarkAllNotificationsReadResponseSchema = z.object({
  updatedCount: z.number().int().nonnegative(),
  unreadCount: z.literal(0),
});
export type MarkAllNotificationsReadResponse = z.infer<
  typeof MarkAllNotificationsReadResponseSchema
>;
