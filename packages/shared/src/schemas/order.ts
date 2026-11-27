import { z } from 'zod';
import {
  AttendanceDisplayStatusSchema,
  AttendanceStatusSchema,
  DietaryAvoidTagSchema,
  IngredientCategorySchema,
  ItemStatusSchema,
  MEAL_SLOT_LIMITS,
  MealTypeSchema,
  MemberRoleSchema,
  OrderItemActionSchema,
  OrderStatusSchema,
  ReviewRatingSchema,
  ReviewReactionSchema,
  ServeTimeAlignmentSchema,
  UnitGroupSchema,
  WishStatusSchema,
} from '../enums';
import { DietaryAlertSummarySchema } from '../dietary';
import { CalendarDateSchema, IsoDateTimeSchema, UuidSchema } from './auth';

export const ServeTimeSchema = z
  .string()
  .trim()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, '开饭时间格式需为 HH:mm');
export type ServeTime = z.infer<typeof ServeTimeSchema>;

export const TasteTagSchema = z.string().trim().min(1).max(16);

export const OrderWishInputSchema = z.object({
  dishName: z.string().trim().min(1, '请写下想吃的菜名').max(40, '菜名最多 40 字'),
  remark: z.string().trim().max(120).nullable().optional(),
});
export type OrderWishInput = z.infer<typeof OrderWishInputSchema>;

export const OrderWishSchema = z.object({
  id: UuidSchema,
  requesterId: UuidSchema,
  requesterName: z.string(),
  dishName: z.string(),
  remark: z.string().nullable(),
  status: WishStatusSchema,
  replyNote: z.string().nullable(),
  repliedBy: UuidSchema.nullable(),
  repliedAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
});
export type OrderWish = z.infer<typeof OrderWishSchema>;

export const OrderItemAdjustmentSchema = z.object({
  newQuantity: z.number().int().min(1).max(20).optional(),
  newRemark: z.string().trim().max(200).nullable().optional(),
  newDishId: UuidSchema.optional(),
  newDishName: z.string().max(50).optional(),
  editedBy: UuidSchema,
  reason: z.string().trim().max(200).optional(),
});
export type OrderItemAdjustment = z.infer<typeof OrderItemAdjustmentSchema>;

export const OrderItemSchema = z.object({
  id: UuidSchema,
  orderId: UuidSchema,
  familyId: UuidSchema,
  requesterId: UuidSchema,
  requesterName: z.string(),
  dishId: UuidSchema,
  dishName: z.string(),
  /** v1.8：菜品缩略图/封面图，便于食客三餐看板直接展示食物图片 */
  dishCoverUrl: z.string().nullable().optional(),
  quantity: z.number().int().min(1).max(20),
  remark: z.string().nullable(),
  status: ItemStatusSchema,
  rejectReason: z.string().nullable(),
  adjustment: OrderItemAdjustmentSchema.nullable(),
  decidedBy: UuidSchema.nullable(),
  decidedAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type OrderItem = z.infer<typeof OrderItemSchema>;

export const OrderDishReviewSchema = z.object({
  id: UuidSchema,
  dishId: UuidSchema,
  authorId: UuidSchema,
  authorName: z.string(),
  rating: ReviewRatingSchema.nullable().optional(),
  reaction: ReviewReactionSchema.default('NOTE'),
  quickTags: z.array(z.string().trim().min(1).max(16)).default([]),
  content: z.string(),
  isAutoDefault: z.boolean().default(false),
  createdAt: IsoDateTimeSchema,
});
export type OrderDishReview = z.infer<typeof OrderDishReviewSchema>;

export const ServeTimeLateArrivalSchema = z.object({
  userId: UuidSchema,
  nickname: z.string(),
  expectedServeTime: ServeTimeSchema,
});
export type ServeTimeLateArrival = z.infer<typeof ServeTimeLateArrivalSchema>;

export const ServeTimeParticipantSchema = z.object({
  userId: UuidSchema,
  nickname: z.string(),
  role: MemberRoleSchema,
  expectedServeTime: ServeTimeSchema,
});
export type ServeTimeParticipant = z.infer<typeof ServeTimeParticipantSchema>;

export const ServeTimePlanSchema = z.object({
  suggestedServeTime: ServeTimeSchema.nullable(),
  earliest: ServeTimeSchema.nullable(),
  latest: ServeTimeSchema.nullable(),
  spreadMinutes: z.number().int().nonnegative().nullable(),
  alignment: ServeTimeAlignmentSchema,
  lateArrivals: z.array(ServeTimeLateArrivalSchema),
  participants: z.array(ServeTimeParticipantSchema),
});
export type ServeTimePlan = z.infer<typeof ServeTimePlanSchema>;

export const MealOrderSchema = z.object({
  id: UuidSchema,
  familyId: UuidSchema,
  mealDate: CalendarDateSchema,
  mealType: MealTypeSchema,
  status: OrderStatusSchema,
  note: z.string().nullable(),
  dinersCount: z.number().int().min(1).max(32).nullable().optional(),
  expectedServeTime: ServeTimeSchema.nullable().optional(),
  /** v2.0 多人期望时间聚合计划（建议时间 + 每人明细 + 晚到留份名单） */
  serveTimePlan: ServeTimePlanSchema.nullable().optional(),
  tasteTags: z.array(TasteTagSchema).default([]),
  wishRequests: z.array(OrderWishSchema).default([]),
  chefUserId: UuidSchema.nullable().optional(),
  chefNickname: z.string().nullable().optional(),
  lockedBy: UuidSchema.nullable(),
  lockedByName: z.string().nullable().optional(),
  lockedAt: IsoDateTimeSchema.nullable(),
  approvedAt: IsoDateTimeSchema.nullable(),
  completedAt: IsoDateTimeSchema.nullable(),
  cancelledBy: UuidSchema.nullable().optional(),
  cancelledAt: IsoDateTimeSchema.nullable().optional(),
  cancelReason: z.string().nullable().optional(),
  version: z.number().int().nonnegative(),
  items: z.array(OrderItemSchema),
  /** 本单内已提交的评价（含 15 天自动默认好评），前端直接用于渲染「待评价 / 已评价」 */
  reviews: z.array(OrderDishReviewSchema).optional().default([]),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type MealOrder = z.infer<typeof MealOrderSchema>;

// O1: GET /v1/families/:fid/orders
export const OrderQuerySchema = z.object({
  date: CalendarDateSchema.optional(),
  fromDate: CalendarDateSchema.optional(),
  toDate: CalendarDateSchema.optional(),
  mealType: MealTypeSchema.optional(),
  status: OrderStatusSchema.optional(),
  /** 是否顺带包含其他日期的未完结单（OPEN/LOCKED/APPROVED），默认 false */
  includeActive: z.coerce.boolean().optional(),
});
export type OrderQuery = z.infer<typeof OrderQuerySchema>;

export const OrderListResponseSchema = z.object({
  orders: z.array(MealOrderSchema),
});
export type OrderListResponse = z.infer<typeof OrderListResponseSchema>;

// O2: POST /v1/families/:fid/orders
export const OrderItemInputSchema = z.object({
  dishId: UuidSchema,
  quantity: z.number().int().min(1).max(1, '每样菜在一顿饭中只能选一次').default(1),
  remark: z.string().trim().max(200).nullable().optional(),
});
export type OrderItemInput = z.infer<typeof OrderItemInputSchema>;

export const CreateOrAppendOrderRequestSchema = z
  .object({
    mealDate: CalendarDateSchema,
    mealType: MealTypeSchema,
    note: z.string().trim().max(300).nullable().optional(),
    dinersCount: z.number().int().min(1).max(32).nullable().optional(),
    expectedServeTime: ServeTimeSchema.nullable().optional(),
    tasteTags: z.array(TasteTagSchema).max(8).optional(),
    items: z.array(OrderItemInputSchema).max(30).default([]),
    wishes: z.array(OrderWishInputSchema).max(5).optional(),
  })
  .superRefine((val, ctx) => {
    const wishCount = val.wishes?.length ?? 0;
    if (val.items.length === 0 && wishCount === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['items'],
        message: '请至少选择一道菜或填写一条心愿菜',
      });
    }
    const seen = new Set<string>();
    val.items.forEach((item, idx) => {
      if (seen.has(item.dishId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['items', idx, 'dishId'],
          message: '同一顿饭每样菜只能选一次',
        });
      }
      seen.add(item.dishId);
    });
  });
export type CreateOrAppendOrderRequest = z.infer<
  typeof CreateOrAppendOrderRequestSchema
>;

export const CreateOrAppendOrderResponseSchema = z.object({
  orderId: UuidSchema,
  status: OrderStatusSchema,
  appendedToExisting: z.boolean(),
  items: z.array(OrderItemSchema),
  wishRequests: z.array(OrderWishSchema).optional(),
});
export type CreateOrAppendOrderResponse = z.infer<
  typeof CreateOrAppendOrderResponseSchema
>;

// O4: PATCH /v1/families/:fid/orders/:orderId/items/:itemId
export const UpdateOrderItemRequestSchema = z.object({
  quantity: z.number().int().min(1).max(1, '每样菜在一顿饭中只能选一次').optional(),
  remark: z.string().trim().max(200).nullable().optional(),
});
export type UpdateOrderItemRequest = z.infer<typeof UpdateOrderItemRequestSchema>;

// O6: POST /v1/families/:fid/orders/:orderId/items/:itemId/decision
export const OrderItemDecisionRequestSchema = z
  .object({
    action: OrderItemActionSchema,
    reason: z.string().trim().max(200).optional(),
    adjustment: z
      .object({
        newQuantity: z.number().int().min(1).max(20).optional(),
        newRemark: z.string().trim().max(200).nullable().optional(),
        newDishId: UuidSchema.optional(),
        reason: z.string().trim().max(200).optional(),
      })
      .optional(),
  })
  .superRefine((val, ctx) => {
    if (val.action === 'REJECT' && (!val.reason || val.reason.trim().length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reason'],
        message: '驳回菜品时必须填写理由',
      });
    }
    if (val.action === 'ADJUST' && !val.adjustment) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['adjustment'],
        message: '微调操作需要提供调整内容',
      });
    }
  });
export type OrderItemDecisionRequest = z.infer<
  typeof OrderItemDecisionRequestSchema
>;

// O8: POST /v1/families/:fid/orders/:orderId/approve
export const ApproveOrderResponseSchema = z.object({
  orderId: UuidSchema,
  status: z.literal('APPROVED'),
  approvedAt: IsoDateTimeSchema,
  shoppingListSummary: z.object({
    MAIN: z.number().int().nonnegative(),
    AUXILIARY: z.number().int().nonnegative(),
    SEASONING: z.number().int().nonnegative(),
  }),
});
export type ApproveOrderResponse = z.infer<typeof ApproveOrderResponseSchema>;

// O11: GET /v1/families/:fid/orders/:orderId/shopping-list
export const ShoppingDisplayPartSchema = z.object({
  text: z.string(),
  amount: z.number().nullable().optional(),
  unit: z.string().nullable().optional(),
});
export type ShoppingDisplayPart = z.infer<typeof ShoppingDisplayPartSchema>;

export const ShoppingSourceSchema = z.object({
  dishId: UuidSchema.optional(),
  dishName: z.string(),
  amount: z.number().nullable(),
  unit: z.string().nullable(),
});
export type ShoppingSource = z.infer<typeof ShoppingSourceSchema>;

export const ShoppingListItemSchema = z.object({
  id: UuidSchema,
  orderId: UuidSchema,
  familyId: UuidSchema,
  nameNormalized: z.string(),
  displayName: z.string().optional(),
  displayText: z.string(),
  displayParts: z.array(ShoppingDisplayPartSchema),
  totalAmount: z.number().nullable(),
  unit: z.string().nullable(),
  unitGroup: UnitGroupSchema,
  category: IngredientCategorySchema,
  isPantryStaple: z.boolean(),
  inPantrySection: z.boolean().optional(),
  isManual: z.boolean(),
  sources: z.array(ShoppingSourceSchema),
  isBought: z.boolean(),
  updatedAt: IsoDateTimeSchema,
});
export type ShoppingListItem = z.infer<typeof ShoppingListItemSchema>;

export const ShoppingListGroupSchema = z.object({
  category: IngredientCategorySchema,
  items: z.array(ShoppingListItemSchema),
});
export type ShoppingListGroup = z.infer<typeof ShoppingListGroupSchema>;

export const ShoppingListResponseSchema = z.object({
  orderId: UuidSchema,
  groups: z.array(ShoppingListGroupSchema),
  pantryItems: z.array(ShoppingListItemSchema),
});
export type ShoppingListResponse = z.infer<typeof ShoppingListResponseSchema>;

// O12: PATCH /v1/families/:fid/orders/:orderId/shopping-list/items/:itemId
export const ToggleShoppingItemRequestSchema = z
  .object({
    isBought: z.boolean().optional(),
    isPantryStaple: z.boolean().optional(),
  })
  .refine(
    (val) => val.isBought !== undefined || val.isPantryStaple !== undefined,
    { message: '至少需要更新已买状态或常备调料分组' },
  );
export type ToggleShoppingItemRequest = z.infer<
  typeof ToggleShoppingItemRequestSchema
>;

// O13: POST /v1/families/:fid/orders/:orderId/shopping-list/items
export const AddManualShoppingItemRequestSchema = z.object({
  name: z.string().trim().min(1, '请输入食材或物品名称').max(50),
  displayText: z.string().trim().min(1).max(40).default('适量'),
  category: IngredientCategorySchema.default('AUXILIARY'),
  isPantryStaple: z.boolean().optional().default(false),
});
export type AddManualShoppingItemRequest = z.infer<
  typeof AddManualShoppingItemRequestSchema
>;

// O14: POST /v1/families/:fid/orders/:orderId/reviews
export const CreateCookingReviewRequestSchema = z
  .object({
    dishId: UuidSchema,
    reaction: ReviewReactionSchema.optional(),
    /** v1.5 食客餐品三档评价：优(EXCELLENT) / 良(GOOD) / 中(AVERAGE) */
    rating: ReviewRatingSchema.optional(),
    quickTags: z.array(z.string().trim().min(1).max(16)).max(6).optional(),
    content: z.string().trim().max(2000).optional(),
  })
  .superRefine((val, ctx) => {
    // 带了三档评价（优/良/中）时可一键提交，文字与标签均可选
    if (val.rating !== undefined) {
      return;
    }
    const reaction = val.reaction ?? 'NOTE';
    const hasContent = (val.content ?? '').length > 0;
    const hasTags = (val.quickTags?.length ?? 0) > 0;
    if (reaction === 'NOTE' && !hasContent && !hasTags) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['content'],
        message: '请输入评价或复盘内容',
      });
    }
  });
export type CreateCookingReviewRequest = z.infer<
  typeof CreateCookingReviewRequestSchema
>;

// O15: POST /v1/families/:fid/orders/:orderId/cancel
export const CancelOrderRequestSchema = z.object({
  reason: z.string().trim().max(200).optional(),
});
export type CancelOrderRequest = z.infer<typeof CancelOrderRequestSchema>;

// O16: POST /v1/families/:fid/orders/:orderId/wishes/:wishId/reply
export const ReplyOrderWishRequestSchema = z.object({
  status: z.enum(['ACCEPTED', 'DECLINED']),
  replyNote: z.string().trim().max(120).nullable().optional(),
});
export type ReplyOrderWishRequest = z.infer<typeof ReplyOrderWishRequestSchema>;

// O17: POST /v1/families/:fid/orders/:orderId/fast-approve
export const FastApproveOrderRequestSchema = z.object({
  acceptPendingWishes: z.boolean().optional(),
});
export type FastApproveOrderRequest = z.infer<
  typeof FastApproveOrderRequestSchema
>;

export const FastApproveOrderResponseSchema = z.object({
  orderId: UuidSchema,
  status: z.literal('APPROVED'),
  approvedAt: IsoDateTimeSchema,
  autoConfirmedItemCount: z.number().int().nonnegative(),
  autoAcceptedWishCount: z.number().int().nonnegative(),
  shoppingListSummary: z.object({
    MAIN: z.number().int().nonnegative(),
    AUXILIARY: z.number().int().nonnegative(),
    SEASONING: z.number().int().nonnegative(),
  }),
  order: MealOrderSchema,
});
export type FastApproveOrderResponse = z.infer<
  typeof FastApproveOrderResponseSchema
>;

// O21: PATCH /v1/families/:fid/orders/:orderId/note
export const UpdateOrderNoteRequestSchema = z.object({
  note: z.string().trim().max(300, '留言最多 300 字').nullable(),
});
export type UpdateOrderNoteRequest = z.infer<typeof UpdateOrderNoteRequestSchema>;

// O18 / O19 / O20: 餐次「是否回家吃饭」就餐确认与个人期望开饭时间（大厨默认 DINING，至少 1 人）
export const MealAttendanceEntrySchema = z.object({
  userId: UuidSchema,
  nickname: z.string(),
  avatarUrl: z.string().nullable().optional(),
  role: MemberRoleSchema,
  status: AttendanceDisplayStatusSchema,
  /** v2.0 个人期望开饭时间（HH:mm）；NOT_DINING 时恒为 null */
  expectedServeTime: ServeTimeSchema.nullable().optional(),
  /** v2.3 脱敏后的最近活跃城市/地区名 */
  lastRegion: z.string().nullable().optional(),
  /** v2.3 当前是否与大厨异地 */
  isAwayFromChef: z.boolean().optional(),
  /** v2.3 是否连续 ≥7 天异地（长期异地） */
  isLongTermAway: z.boolean().optional(),
  /** v2.4 常驻忌口标签（家庭内可见） */
  dietaryAvoidTags: z.array(DietaryAvoidTagSchema).optional(),
  /** v2.4 常驻忌口备注 */
  dietaryNote: z.string().nullable().optional(),
  updatedAt: IsoDateTimeSchema.nullable().optional(),
});
export type MealAttendanceEntry = z.infer<typeof MealAttendanceEntrySchema>;

export const MealSlotAttendanceSchema = z.object({
  mealDate: CalendarDateSchema,
  mealType: MealTypeSchema,
  /** 本餐确认回家吃饭的总人数（含大厨与 v2.4 访客数，恒 >= 1） */
  diningCount: z.number().int().min(1),
  myStatus: AttendanceDisplayStatusSchema,
  /** v2.3 当前查看者是否与大厨异地（为 true 时禁选「这顿不回」，仅留「我回家吃」） */
  myIsAwayFromChef: z.boolean().optional(),
  /** v2.3 家庭实际同城长期生活人数（大厨恒计入，恒 >= 1） */
  residentCount: z.number().int().min(1).optional(),
  /** v2.3/v2.4 本餐整单可点正式菜品上限（常住 + 团聚 + 访客，心愿菜不占名额） */
  dishLimit: z.number().int().min(1).optional(),
  /** v2.4 本餐是否外出聚餐 */
  dineOut: z.boolean().optional(),
  /** v2.4 外出餐厅 / 地点名称 */
  venueName: z.string().nullable().optional(),
  /** v2.4 外出聚餐备注 */
  dineOutNote: z.string().nullable().optional(),
  /** v2.4 本餐额外访客人数（0..12） */
  guestCount: z.number().int().min(0).max(MEAL_SLOT_LIMITS.guestCountMax).optional(),
  /** v2.4 本餐确认回家成员的忌口汇总 */
  dietaryAlerts: DietaryAlertSummarySchema.optional(),
  /** v2.0 服务端综合计算的建议开饭时间 */
  suggestedServeTime: ServeTimeSchema.nullable().optional(),
  /** v2.0 综合开饭时间完整明细（含每人期望与晚到名单） */
  serveTimePlan: ServeTimePlanSchema.optional(),
  members: z.array(MealAttendanceEntrySchema),
});
export type MealSlotAttendance = z.infer<typeof MealSlotAttendanceSchema>;

export const MealAttendanceQuerySchema = z.object({
  date: CalendarDateSchema.optional(),
});
export type MealAttendanceQuery = z.infer<typeof MealAttendanceQuerySchema>;

export const MealAttendanceListResponseSchema = z.object({
  date: CalendarDateSchema,
  slots: z.array(MealSlotAttendanceSchema),
});
export type MealAttendanceListResponse = z.infer<
  typeof MealAttendanceListResponseSchema
>;

export const SetMealAttendanceRequestSchema = z.object({
  mealDate: CalendarDateSchema,
  mealType: MealTypeSchema,
  status: AttendanceStatusSchema,
  /** 可选：切为 DINING 时一并设置个人期望开饭时间 */
  expectedServeTime: ServeTimeSchema.nullable().optional(),
});
export type SetMealAttendanceRequest = z.infer<
  typeof SetMealAttendanceRequestSchema
>;

export const SetMealAttendanceImpactSchema = z.object({
  orderId: UuidSchema.nullable(),
  orderStatus: OrderStatusSchema.nullable(),
  withdrawnItemCount: z.number().int().nonnegative(),
  withdrawnItemNames: z.array(z.string()),
  withdrawnWishCount: z.number().int().nonnegative(),
  orderCancelled: z.boolean(),
  /** LOCKED / APPROVED 下改不回家时不删菜，由大厨处置 */
  dishesKept: z.boolean(),
  suggestedServeTime: ServeTimeSchema.nullable(),
});
export type SetMealAttendanceImpact = z.infer<typeof SetMealAttendanceImpactSchema>;

export const SetMealAttendanceResponseSchema = z.object({
  slot: MealSlotAttendanceSchema,
  impact: SetMealAttendanceImpactSchema.optional(),
});
export type SetMealAttendanceResponse = z.infer<
  typeof SetMealAttendanceResponseSchema
>;

// O20: PUT /v1/families/:fid/meal-attendance/serve-time
export const SetServeTimeRequestSchema = z.object({
  mealDate: CalendarDateSchema,
  mealType: MealTypeSchema,
  expectedServeTime: ServeTimeSchema.nullable(),
});
export type SetServeTimeRequest = z.infer<typeof SetServeTimeRequestSchema>;

export const SetServeTimeResponseSchema = z.object({
  slot: MealSlotAttendanceSchema,
  orderId: UuidSchema.nullable(),
  suggestedServeTime: ServeTimeSchema.nullable(),
});
export type SetServeTimeResponse = z.infer<typeof SetServeTimeResponseSchema>;
