import { z } from 'zod';
import {
  AttendanceStatusSchema,
  HandoverDirectionSchema,
  HandoverStatusSchema,
  ItemStatusSchema,
  MEAL_SLOT_LIMITS,
  MealTypeSchema,
  ReviewRatingSchema,
  ReviewReactionSchema,
} from '../enums';
import { CalendarDateSchema, UuidSchema } from './auth';
import { MealPhotoSchema } from './meal-photo';
import { NotificationSchema } from './notification';
import { ServeTimeSchema } from './order';

export const WS_EVENTS = {
  AUTH: 'AUTH',
  AUTH_OK: 'AUTH_OK',
  AUTH_ERROR: 'AUTH_ERROR',
  ORDER_SUBMITTED: 'order.submitted',
  ORDER_ITEM_DECIDED: 'order.item.decided',
  ORDER_LOCKED: 'order.locked',
  ORDER_UNLOCKED: 'order.unlocked',
  ORDER_APPROVED: 'order.approved',
  ORDER_COMPLETED: 'order.completed',
  ORDER_CANCELLED: 'order.cancelled',
  ORDER_WISH_REPLIED: 'order.wish.replied',
  ORDER_REVIEW_ADDED: 'order.review.added',
  SHOPPING_ITEM_BOUGHT: 'shopping.item.bought',
  DISH_CREATED: 'dish.created',
  DISH_UPDATED: 'dish.updated',
  FAMILY_MEMBER_CHANGED: 'family.member.changed',
  CHEF_HANDOVER_CHANGED: 'chef.handover.changed',
  MEAL_ATTENDANCE_UPDATED: 'meal.attendance.updated',
  ORDER_ATTENDANCE_WITHDRAWN: 'order.attendance.withdrawn',
  NOTIFICATION_CREATED: 'notification.created',
  MEAL_SLOT_SETTINGS_UPDATED: 'meal.slot.settings.updated',
  MEAL_PHOTO_ADDED: 'meal.photo.added',
  MEAL_PHOTO_DELETED: 'meal.photo.deleted',
} as const;

export type WsEventName = (typeof WS_EVENTS)[keyof typeof WS_EVENTS];

export const WsClientAuthSchema = z.object({
  type: z.literal('AUTH'),
  token: z.string().min(1),
});
export type WsClientAuth = z.infer<typeof WsClientAuthSchema>;

export const WsOrderSubmittedPayloadSchema = z.object({
  familyId: UuidSchema,
  orderId: UuidSchema,
  mealDate: CalendarDateSchema,
  mealType: MealTypeSchema,
  requesterName: z.string(),
  count: z.number().int().positive(),
});

export const WsOrderItemDecidedPayloadSchema = z.object({
  familyId: UuidSchema,
  orderId: UuidSchema,
  itemId: UuidSchema,
  status: ItemStatusSchema,
  byChefName: z.string(),
});

export const WsOrderLockChangedPayloadSchema = z.object({
  familyId: UuidSchema,
  orderId: UuidSchema,
  byName: z.string(),
});

export const WsOrderApprovedPayloadSchema = z.object({
  familyId: UuidSchema,
  orderId: UuidSchema,
  mealDate: CalendarDateSchema,
  mealType: MealTypeSchema,
});

export const WsOrderCompletedPayloadSchema = z.object({
  familyId: UuidSchema,
  orderId: UuidSchema,
  mealDate: CalendarDateSchema.optional(),
  mealType: MealTypeSchema.optional(),
  chefName: z.string().optional(),
  dishCount: z.number().int().nonnegative().optional(),
});

export const WsShoppingItemBoughtPayloadSchema = z.object({
  familyId: UuidSchema,
  orderId: UuidSchema,
  itemId: UuidSchema,
  isBought: z.boolean(),
  isPantryStaple: z.boolean().optional(),
});

export const WsDishChangedPayloadSchema = z.object({
  familyId: UuidSchema,
  dishId: UuidSchema,
  name: z.string(),
  byName: z.string(),
});

export const WsFamilyMemberChangedPayloadSchema = z.object({
  familyId: UuidSchema,
  type: z.enum(['join', 'role', 'leave']),
  userName: z.string(),
});

export const WsChefHandoverChangedPayloadSchema = z.object({
  familyId: UuidSchema,
  requestId: UuidSchema,
  direction: HandoverDirectionSchema,
  status: HandoverStatusSchema,
  initiatorId: UuidSchema,
  initiatorName: z.string(),
  targetId: UuidSchema,
  targetName: z.string(),
  /** ACCEPTED 时为互换后的新厨师；其余状态为当前厨师 */
  currentChefUserId: UuidSchema.nullable(),
});

export const WsOrderCancelledPayloadSchema = z.object({
  familyId: UuidSchema,
  orderId: UuidSchema,
  byName: z.string(),
  reason: z.string().nullable(),
});

export const WsOrderWishRepliedPayloadSchema = z.object({
  familyId: UuidSchema,
  orderId: UuidSchema,
  wishId: UuidSchema,
  dishName: z.string(),
  status: z.enum(['ACCEPTED', 'DECLINED']),
  byChefName: z.string(),
  replyNote: z.string().nullable(),
});

export const WsOrderReviewAddedPayloadSchema = z.object({
  familyId: UuidSchema,
  orderId: UuidSchema,
  dishId: UuidSchema,
  dishName: z.string(),
  authorName: z.string(),
  reaction: ReviewReactionSchema,
  rating: ReviewRatingSchema.nullable().optional(),
});

export const WsMealAttendanceUpdatedPayloadSchema = z.object({
  familyId: UuidSchema,
  mealDate: CalendarDateSchema,
  mealType: MealTypeSchema,
  userId: UuidSchema,
  userName: z.string(),
  status: AttendanceStatusSchema,
  diningCount: z.number().int().min(1),
  suggestedServeTime: ServeTimeSchema.nullable().optional(),
});

export const WsOrderAttendanceWithdrawnPayloadSchema = z.object({
  familyId: UuidSchema,
  orderId: UuidSchema,
  mealDate: CalendarDateSchema,
  mealType: MealTypeSchema,
  userId: UuidSchema,
  userName: z.string(),
  withdrawnItemNames: z.array(z.string()),
  withdrawnWishCount: z.number().int().nonnegative(),
  orderCancelled: z.boolean(),
  dishesKept: z.boolean(),
  suggestedServeTime: ServeTimeSchema.nullable(),
});

export const WsNotificationCreatedPayloadSchema = z.object({
  familyId: UuidSchema,
  notification: NotificationSchema,
  unreadCount: z.number().int().nonnegative(),
});

export const WsMealSlotSettingsUpdatedPayloadSchema = z.object({
  familyId: UuidSchema,
  mealDate: CalendarDateSchema,
  mealType: MealTypeSchema,
  dineOut: z.boolean(),
  venueName: z.string().nullable(),
  dineOutNote: z.string().nullable(),
  guestCount: z.number().int().min(0).max(MEAL_SLOT_LIMITS.guestCountMax),
  /** O25 补记备注等场景可省略；O23 外出/访客变更时必带 */
  diningCount: z.number().int().min(1).optional(),
  dishLimit: z.number().int().min(1).optional(),
  byName: z.string(),
  cancelledOrderId: UuidSchema.nullable().optional(),
});

export const WsMealPhotoAddedPayloadSchema = z.object({
  familyId: UuidSchema,
  photo: MealPhotoSchema,
});

export const WsMealPhotoDeletedPayloadSchema = z.object({
  familyId: UuidSchema,
  photoId: UuidSchema,
  mealDate: CalendarDateSchema,
  mealType: MealTypeSchema,
});

export type WsOrderSubmittedPayload = z.infer<typeof WsOrderSubmittedPayloadSchema>;
export type WsOrderItemDecidedPayload = z.infer<typeof WsOrderItemDecidedPayloadSchema>;
export type WsOrderLockChangedPayload = z.infer<typeof WsOrderLockChangedPayloadSchema>;
export type WsOrderApprovedPayload = z.infer<typeof WsOrderApprovedPayloadSchema>;
export type WsOrderCompletedPayload = z.infer<typeof WsOrderCompletedPayloadSchema>;
export type WsOrderCancelledPayload = z.infer<typeof WsOrderCancelledPayloadSchema>;
export type WsOrderWishRepliedPayload = z.infer<typeof WsOrderWishRepliedPayloadSchema>;
export type WsOrderReviewAddedPayload = z.infer<typeof WsOrderReviewAddedPayloadSchema>;
export type WsShoppingItemBoughtPayload = z.infer<typeof WsShoppingItemBoughtPayloadSchema>;
export type WsDishChangedPayload = z.infer<typeof WsDishChangedPayloadSchema>;
export type WsFamilyMemberChangedPayload = z.infer<typeof WsFamilyMemberChangedPayloadSchema>;
export type WsChefHandoverChangedPayload = z.infer<
  typeof WsChefHandoverChangedPayloadSchema
>;
export type WsMealAttendanceUpdatedPayload = z.infer<
  typeof WsMealAttendanceUpdatedPayloadSchema
>;
export type WsOrderAttendanceWithdrawnPayload = z.infer<
  typeof WsOrderAttendanceWithdrawnPayloadSchema
>;
export type WsNotificationCreatedPayload = z.infer<
  typeof WsNotificationCreatedPayloadSchema
>;
export type WsMealSlotSettingsUpdatedPayload = z.infer<
  typeof WsMealSlotSettingsUpdatedPayloadSchema
>;
export type WsMealPhotoAddedPayload = z.infer<typeof WsMealPhotoAddedPayloadSchema>;
export type WsMealPhotoDeletedPayload = z.infer<typeof WsMealPhotoDeletedPayloadSchema>;
