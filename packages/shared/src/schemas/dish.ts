import { z } from 'zod';
import {
  DEFAULT_DISH_MEAL_TYPES,
  DishCategorySchema,
  DishScopeSchema,
  DishSourceTypeSchema,
  DishStatusSchema,
  ExternalLinkPlatformSchema,
  IngredientCategorySchema,
  MEAL_SLOT_LIMITS,
  MEAL_TYPES,
  MealTypeSchema,
  MemberRoleSchema,
  ReviewRatingSchema,
  ReviewReactionSchema,
  UnitGroupSchema,
} from '../enums';

/** v2.2 菜品适用餐次校验：至少选 1 个餐次，自动去重并按早/午/晚排序 */
export const DishMealTypesSchema = z
  .array(MealTypeSchema)
  .min(1, '至少选择一个适用餐次')
  .max(3)
  .transform((list) => MEAL_TYPES.filter((mealType) => list.includes(mealType)));
import { CalendarDateSchema, IsoDateTimeSchema, UuidSchema } from './auth';

export const ExternalLinkSchema = z.object({
  platform: ExternalLinkPlatformSchema,
  title: z.string().trim().min(1).max(80),
  url: z.string().trim().url('请输入有效的教学链接'),
});
export type ExternalLink = z.infer<typeof ExternalLinkSchema>;

export const DishIngredientInputSchema = z.object({
  displayName: z.string().trim().min(1, '配料名不能为空').max(40),
  amount: z.number().positive().max(999999).nullable().optional(),
  unit: z.string().trim().max(20).nullable().optional(),
  category: IngredientCategorySchema.default('MAIN'),
  isPantryStaple: z.boolean().default(false),
  sortOrder: z.number().int().nonnegative().optional(),
});
export type DishIngredientInput = z.infer<typeof DishIngredientInputSchema>;

export const DishIngredientSchema = z.object({
  id: UuidSchema,
  dishId: UuidSchema,
  nameNormalized: z.string(),
  displayName: z.string(),
  amount: z.number().nullable(),
  unit: z.string().nullable(),
  unitGroup: UnitGroupSchema.nullable(),
  category: IngredientCategorySchema,
  isPantryStaple: z.boolean(),
  sortOrder: z.number().int(),
});
export type DishIngredient = z.infer<typeof DishIngredientSchema>;

export const CookingReviewItemSchema = z.object({
  id: UuidSchema,
  dishId: UuidSchema,
  orderId: UuidSchema.nullable(),
  authorId: UuidSchema,
  authorName: z.string(),
  authorRole: MemberRoleSchema.optional(),
  reaction: ReviewReactionSchema.default('NOTE'),
  rating: ReviewRatingSchema.nullable().optional(),
  isAutoDefault: z.boolean().optional(),
  quickTags: z.array(z.string().trim().min(1).max(16)).default([]),
  content: z.string().min(1).max(2000),
  createdAt: IsoDateTimeSchema,
});
export type CookingReviewItem = z.infer<typeof CookingReviewItemSchema>;

export const DishRatingSummarySchema = z.object({
  EXCELLENT: z.number().int().nonnegative(),
  GOOD: z.number().int().nonnegative(),
  AVERAGE: z.number().int().nonnegative(),
});
export type DishRatingSummary = z.infer<typeof DishRatingSummarySchema>;

export const DishSummarySchema = z.object({
  id: UuidSchema,
  familyId: UuidSchema,
  name: z.string().min(1).max(50),
  coverUrl: z.string().nullable(),
  thumbUrl: z.string().nullable().optional(),
  category: DishCategorySchema,
  /** v2.2 适用餐次（默认 ['LUNCH', 'DINNER']，早餐菜为 ['BREAKFAST']，通用菜含三餐） */
  mealTypes: z.array(MealTypeSchema).min(1).default([...DEFAULT_DISH_MEAL_TYPES]),
  status: DishStatusSchema,
  prepTimeMinutes: z.number().int().min(1).max(600).nullable(),
  myNotes: z.string().nullable(),
  externalLinks: z.array(ExternalLinkSchema),
  sourceType: DishSourceTypeSchema,
  successCookCount: z.number().int().nonnegative(),
  likeCount: z.number().int().nonnegative().optional(),
  ratingSummary: DishRatingSummarySchema.optional(),
  createdBy: UuidSchema,
  ownerNickname: z.string().nullable().optional(),
  /** v2.4 今日推荐 / 清冰箱日期（上海日历日 YYYY-MM-DD） */
  featuredDate: CalendarDateSchema.nullable().optional(),
  /** v2.4 是否在今天生效（featuredDate === todayShanghai） */
  featuredToday: z.boolean().optional(),
  /** v2.4 今日推荐理由/清冰箱小字（如「冰箱剩半颗白菜」） */
  featuredNote: z.string().nullable().optional(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type DishSummary = z.infer<typeof DishSummarySchema>;

export const DishDetailSchema = DishSummarySchema.extend({
  ingredients: z.array(DishIngredientSchema),
  recentReviews: z.array(CookingReviewItemSchema),
});
export type DishDetail = z.infer<typeof DishDetailSchema>;

// D1: GET /v1/families/:fid/dishes
export const DishListQuerySchema = z.object({
  scope: DishScopeSchema.default('CHEF_MENU'),
  category: DishCategorySchema.optional(),
  /** v2.2 按餐次筛选菜单（BREAKFAST 仅看早餐菜，LUNCH/DINNER 看午晚餐正餐菜） */
  mealType: MealTypeSchema.optional(),
  status: DishStatusSchema.optional(),
  q: z.string().trim().max(50).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type DishListQuery = z.infer<typeof DishListQuerySchema>;

export const DishListResponseSchema = z.object({
  items: z.array(DishSummarySchema),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  total: z.number().int().nonnegative(),
});
export type DishListResponse = z.infer<typeof DishListResponseSchema>;

// D2: POST /v1/families/:fid/dishes
export const CreateDishRequestSchema = z.object({
  name: z.string().trim().min(1, '菜名不能为空').max(50, '菜名最多 50 字'),
  coverUrl: z.string().trim().min(1).nullable().optional(),
  category: DishCategorySchema.default('OTHER'),
  mealTypes: DishMealTypesSchema.optional().default([...DEFAULT_DISH_MEAL_TYPES]),
  status: DishStatusSchema.default('CAN_COOK'),
  prepTimeMinutes: z.number().int().min(1).max(600).nullable().optional(),
  myNotes: z.string().trim().max(5000).nullable().optional(),
  externalLinks: z.array(ExternalLinkSchema).max(10).optional().default([]),
  ingredients: z.array(DishIngredientInputSchema).max(60).optional().default([]),
});
export type CreateDishRequest = z.infer<typeof CreateDishRequestSchema>;

// D4: PATCH /v1/families/:fid/dishes/:dishId
export const UpdateDishRequestSchema = CreateDishRequestSchema.partial();
export type UpdateDishRequest = z.infer<typeof UpdateDishRequestSchema>;

// D6: GET /v1/families/:fid/dishes/:dishId/reviews
export const DishReviewsResponseSchema = z.object({
  reviews: z.array(CookingReviewItemSchema),
});
export type DishReviewsResponse = z.infer<typeof DishReviewsResponseSchema>;

// D7: POST /v1/families/:fid/uploads
export const UploadImageResponseSchema = z.object({
  hash: z.string().min(8),
  coverUrl: z.string().min(1),
  thumbUrl: z.string().min(1),
  originalUrl: z.string().min(1),
  sizeBytes: z.number().int().positive(),
});
export type UploadImageResponse = z.infer<typeof UploadImageResponseSchema>;

// D8: PUT /v1/families/:fid/dishes/:dishId/featured
export const SetDishFeaturedRequestSchema = z.object({
  featured: z.boolean(),
  featuredNote: z
    .string()
    .trim()
    .max(MEAL_SLOT_LIMITS.featuredNoteMax)
    .nullable()
    .optional(),
});
export type SetDishFeaturedRequest = z.infer<typeof SetDishFeaturedRequestSchema>;

export const SetDishFeaturedResponseSchema = z.object({
  dish: DishSummarySchema,
});
export type SetDishFeaturedResponse = z.infer<typeof SetDishFeaturedResponseSchema>;
