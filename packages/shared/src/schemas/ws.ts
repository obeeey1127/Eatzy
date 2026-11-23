import { z } from 'zod';
import { ItemStatusSchema, MealTypeSchema } from '../enums';
import { CalendarDateSchema, UuidSchema } from './auth';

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
  SHOPPING_ITEM_BOUGHT: 'shopping.item.bought',
  DISH_CREATED: 'dish.created',
  DISH_UPDATED: 'dish.updated',
  FAMILY_MEMBER_CHANGED: 'family.member.changed',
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
});

export const WsShoppingItemBoughtPayloadSchema = z.object({
  familyId: UuidSchema,
  orderId: UuidSchema,
  itemId: UuidSchema,
  isBought: z.boolean(),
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

export type WsOrderSubmittedPayload = z.infer<typeof WsOrderSubmittedPayloadSchema>;
export type WsOrderItemDecidedPayload = z.infer<typeof WsOrderItemDecidedPayloadSchema>;
export type WsOrderLockChangedPayload = z.infer<typeof WsOrderLockChangedPayloadSchema>;
export type WsOrderApprovedPayload = z.infer<typeof WsOrderApprovedPayloadSchema>;
export type WsOrderCompletedPayload = z.infer<typeof WsOrderCompletedPayloadSchema>;
export type WsShoppingItemBoughtPayload = z.infer<typeof WsShoppingItemBoughtPayloadSchema>;
export type WsDishChangedPayload = z.infer<typeof WsDishChangedPayloadSchema>;
export type WsFamilyMemberChangedPayload = z.infer<typeof WsFamilyMemberChangedPayloadSchema>;
