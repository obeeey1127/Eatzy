import { z } from 'zod';

export const USER_STATUSES = ['active', 'deleted'] as const;
export const UserStatusSchema = z.enum(USER_STATUSES);
export type UserStatus = z.infer<typeof UserStatusSchema>;

export const MEMBER_ROLES = ['CHEF', 'DINER'] as const;
export const MemberRoleSchema = z.enum(MEMBER_ROLES);
export type MemberRole = z.infer<typeof MemberRoleSchema>;

export const MEMBER_STATUSES = ['active', 'left'] as const;
export const MemberStatusSchema = z.enum(MEMBER_STATUSES);
export type MemberStatus = z.infer<typeof MemberStatusSchema>;

export const DISH_STATUSES = ['CAN_COOK', 'WANT_TO_TRY'] as const;
export const DishStatusSchema = z.enum(DISH_STATUSES);
export type DishStatus = z.infer<typeof DishStatusSchema>;

export const DISH_CATEGORIES = [
  'MEAT',
  'VEGETABLE',
  'SOUP',
  'STAPLE',
  'DESSERT',
  'OTHER',
] as const;
export const DishCategorySchema = z.enum(DISH_CATEGORIES);
export type DishCategory = z.infer<typeof DishCategorySchema>;

export const MEAL_TYPES = ['BREAKFAST', 'LUNCH', 'DINNER'] as const;
export const MealTypeSchema = z.enum(MEAL_TYPES);
export type MealType = z.infer<typeof MealTypeSchema>;

/**
 * v2.2 菜品默认适用餐次：午餐与晚餐共用正餐菜单，早餐另配菜单。
 * 历史存量菜品与未指定适用餐次的新菜均默认归入午/晚餐。
 */
export const DEFAULT_DISH_MEAL_TYPES: readonly MealType[] = ['LUNCH', 'DINNER'] as const;

/** 归一化菜品适用餐次（去重 + 按早/午/晚固定顺序，空值回落默认午/晚餐） */
export function normalizeDishMealTypes(
  mealTypes?: readonly MealType[] | null,
): MealType[] {
  if (!mealTypes || mealTypes.length === 0) {
    return [...DEFAULT_DISH_MEAL_TYPES];
  }
  const set = new Set<MealType>(mealTypes);
  const ordered = MEAL_TYPES.filter((mealType) => set.has(mealType));
  return ordered.length > 0 ? ordered : [...DEFAULT_DISH_MEAL_TYPES];
}

/** 判断一道菜是否适用于指定餐次（前后端与 Mock 单源口径） */
export function dishMatchesMealType(
  mealTypes: readonly MealType[] | null | undefined,
  mealType: MealType,
): boolean {
  return normalizeDishMealTypes(mealTypes).includes(mealType);
}

export const ORDER_STATUSES = [
  'OPEN',
  'LOCKED',
  'APPROVED',
  'COMPLETED',
  'CANCELLED',
] as const;
export const OrderStatusSchema = z.enum(ORDER_STATUSES);
export type OrderStatus = z.infer<typeof OrderStatusSchema>;

export const ITEM_STATUSES = [
  'PENDING',
  'CONFIRMED',
  'REJECTED',
  'ADJUSTED',
] as const;
export const ItemStatusSchema = z.enum(ITEM_STATUSES);
export type ItemStatus = z.infer<typeof ItemStatusSchema>;

export const ORDER_ITEM_ACTIONS = ['CONFIRM', 'REJECT', 'ADJUST'] as const;
export const OrderItemActionSchema = z.enum(ORDER_ITEM_ACTIONS);
export type OrderItemAction = z.infer<typeof OrderItemActionSchema>;

export const INGREDIENT_CATEGORIES = [
  'MAIN',
  'AUXILIARY',
  'SEASONING',
] as const;
export const IngredientCategorySchema = z.enum(INGREDIENT_CATEGORIES);
export type IngredientCategory = z.infer<typeof IngredientCategorySchema>;

export const UNIT_GROUPS = [
  'WEIGHT',
  'VOLUME',
  'COUNT',
  'SPOON',
  'FUZZY',
  'OTHER',
] as const;
export const UnitGroupSchema = z.enum(UNIT_GROUPS);
export type UnitGroup = z.infer<typeof UnitGroupSchema>;

export const PUSH_PROVIDERS = [
  'APNS',
  'XIAOMI',
  'HUAWEI',
  'OPPO',
  'VIVO',
  'JPUSH',
] as const;
export const PushProviderSchema = z.enum(PUSH_PROVIDERS);
export type PushProvider = z.infer<typeof PushProviderSchema>;

export const EXTERNAL_LINK_PLATFORMS = [
  'BILIBILI',
  'XIAOHONGSHU',
  'XIACHUFANG',
  'DOUYIN',
  'OTHER',
] as const;
export const ExternalLinkPlatformSchema = z.enum(EXTERNAL_LINK_PLATFORMS);
export type ExternalLinkPlatform = z.infer<typeof ExternalLinkPlatformSchema>;

export const DISH_SOURCE_TYPES = ['MANUAL', 'AI_PARSE'] as const;
export const DishSourceTypeSchema = z.enum(DISH_SOURCE_TYPES);
export type DishSourceType = z.infer<typeof DishSourceTypeSchema>;

export const AUTH_PROVIDERS = ['apple', 'wechat', 'phone'] as const;
export const AuthProviderSchema = z.enum(AUTH_PROVIDERS);
export type AuthProvider = z.infer<typeof AuthProviderSchema>;

export const DEVICE_PLATFORMS = ['ios', 'android'] as const;
export const DevicePlatformSchema = z.enum(DEVICE_PLATFORMS);
export type DevicePlatform = z.infer<typeof DevicePlatformSchema>;

export const BLINDBOX_PREFERENCES = ['BALANCED', 'MEAT_HEAVY', 'LIGHT'] as const;
export const BlindboxPreferenceSchema = z.enum(BLINDBOX_PREFERENCES);
export type BlindboxPreference = z.infer<typeof BlindboxPreferenceSchema>;

export const BLINDBOX_PRESETS = ['TWO_ONE', 'THREE_ONE', 'FOUR_ONE', 'AUTO'] as const;
export const BlindboxPresetSchema = z.enum(BLINDBOX_PRESETS);
export type BlindboxPreset = z.infer<typeof BlindboxPresetSchema>;

export const WISH_STATUSES = ['PENDING', 'ACCEPTED', 'DECLINED'] as const;
export const WishStatusSchema = z.enum(WISH_STATUSES);
export type WishStatus = z.infer<typeof WishStatusSchema>;

export const REVIEW_REACTIONS = ['LIKE', 'NOTE'] as const;
export const ReviewReactionSchema = z.enum(REVIEW_REACTIONS);
export type ReviewReaction = z.infer<typeof ReviewReactionSchema>;

/** 食客餐品评价等级（电商式三档：优 / 良 / 中） */
export const REVIEW_RATINGS = ['EXCELLENT', 'GOOD', 'AVERAGE'] as const;
export const ReviewRatingSchema = z.enum(REVIEW_RATINGS);
export type ReviewRating = z.infer<typeof ReviewRatingSchema>;

/** 订单完结后未评价自动默认好评的天数 */
export const AUTO_REVIEW_DAYS = 15;

/** v1.8 食客就餐确认（是否回家吃饭）：大厨默认 DINING，食客可设为 DINING / NOT_DINING */
export const ATTENDANCE_STATUSES = ['DINING', 'NOT_DINING'] as const;
export const AttendanceStatusSchema = z.enum(ATTENDANCE_STATUSES);
export type AttendanceStatus = z.infer<typeof AttendanceStatusSchema>;

/** 展示用三态：含尚未表态的 UNCONFIRMED */
export const ATTENDANCE_DISPLAY_STATUSES = ['DINING', 'NOT_DINING', 'UNCONFIRMED'] as const;
export const AttendanceDisplayStatusSchema = z.enum(ATTENDANCE_DISPLAY_STATUSES);
export type AttendanceDisplayStatus = z.infer<typeof AttendanceDisplayStatusSchema>;

/** v2.0 综合开饭时间对齐度 */
export const SERVE_TIME_ALIGNMENTS = ['NONE', 'SINGLE', 'ALIGNED', 'SPLIT'] as const;
export const ServeTimeAlignmentSchema = z.enum(SERVE_TIME_ALIGNMENTS);
export type ServeTimeAlignment = z.infer<typeof ServeTimeAlignmentSchema>;

/** v2.0 各餐次合理期望开饭时间窗口（DINNER 允许跨午夜至次日 02:00） */
export const MEAL_SERVE_WINDOWS: Record<MealType, { start: string; end: string }> = {
  BREAKFAST: { start: '05:00', end: '10:30' },
  LUNCH: { start: '10:30', end: '15:00' },
  DINNER: { start: '16:00', end: '02:00' },
} as const;

/** v2.0 站内通知事件类型 */
export const NOTIFICATION_TYPES = [
  'ORDER_SUBMITTED',
  'ORDER_ITEM_DECIDED',
  'ORDER_LOCKED',
  'ORDER_APPROVED',
  'ORDER_COMPLETED',
  'ORDER_CANCELLED',
  'ORDER_WISH_REPLIED',
  'ORDER_REVIEW_ADDED',
  'ORDER_ATTENDANCE_WITHDRAWN',
  'ORDER_SERVE_TIME_UPDATED',
  'CHEF_HANDOVER_CHANGED',
  'FAMILY_MEMBER_CHANGED',
  'ORDER_DINE_OUT_SET',
  'ORDER_DINE_OUT_REVOKED',
] as const;
export const NotificationTypeSchema = z.enum(NOTIFICATION_TYPES);
export type NotificationType = z.infer<typeof NotificationTypeSchema>;

export const NOTIFICATION_TYPE_LABELS: Record<NotificationType, string> = {
  ORDER_SUBMITTED: '新点单',
  ORDER_ITEM_DECIDED: '审批结果',
  ORDER_LOCKED: '已锁单',
  ORDER_APPROVED: '已开火',
  ORDER_COMPLETED: '已开饭',
  ORDER_CANCELLED: '已取消',
  ORDER_WISH_REPLIED: '心愿回复',
  ORDER_REVIEW_ADDED: '新评价',
  ORDER_ATTENDANCE_WITHDRAWN: '行程变动',
  ORDER_SERVE_TIME_UPDATED: '时间调整',
  CHEF_HANDOVER_CHANGED: '厨师交接',
  FAMILY_MEMBER_CHANGED: '家庭动态',
  ORDER_DINE_OUT_SET: '本餐外出',
  ORDER_DINE_OUT_REVOKED: '外出已撤销',
};

/** v2.4 家庭成员常驻忌口标准词表（自定义需求走 dietaryNote） */
export const DIETARY_AVOID_TAGS = [
  '不吃香菜',
  '不吃葱姜蒜',
  '海鲜过敏',
  '不吃辣',
  '少油少盐',
  '不吃内脏',
  '素食',
  '乳糖不耐',
  '花生过敏',
  '不吃鸡蛋',
  '不吃牛肉',
  '不吃羊肉',
] as const;
export const DietaryAvoidTagSchema = z.enum(DIETARY_AVOID_TAGS);
export type DietaryAvoidTag = z.infer<typeof DietaryAvoidTagSchema>;

/** v2.4 餐次设置 / 忌口 / 推荐 / 餐桌照片统一边界常量 */
export const MEAL_SLOT_LIMITS = {
  guestCountMax: 12,
  venueNameMax: 40,
  dineOutNoteMax: 80,
  dietaryTagsMax: 8,
  dietaryNoteMax: 80,
  featuredNoteMax: 30,
  mealPhotosPerSlot: 6,
  mealPhotoCaptionMax: 120,
} as const;

export const QUICK_FEEDBACK_TAGS = [
  '超下饭',
  '咸淡刚好',
  '火候绝了',
  '下次少盐',
  '下次少辣',
  '汤很鲜',
] as const;

export const KITCHEN_TIMER_PRESET_MINUTES = [5, 10, 15, 20, 30] as const;

/** 快捷口味/忌口标签（前后端共享推荐词表，亦允许用户自定义标签） */
export const QUICK_TASTE_TAGS = [
  '清淡',
  '少辣',
  '微辣',
  '不要香菜',
  '不要葱姜蒜',
  '少油少盐',
  '软烂一点',
  '多放点汤',
] as const;

/** 快捷预计开饭时间选项（历史兼容） */
export const QUICK_SERVE_TIMES = [
  '12:00',
  '12:30',
  '18:00',
  '18:30',
  '19:00',
  '19:30',
] as const;

/** 按早/中/晚餐区分的快捷预计开饭时间选项 */
export const QUICK_SERVE_TIMES_BY_MEAL: Record<MealType, readonly string[]> = {
  BREAKFAST: ['07:30', '08:00', '08:30', '09:00'],
  LUNCH: ['11:30', '12:00', '12:30', '13:00'],
  DINNER: ['18:00', '18:30', '19:00', '19:30'],
} as const;

/** 各餐次默认锚点时刻（HH:mm，用于厨房按当前时间匹配最近一餐） */
export const MEAL_DEFAULT_ANCHOR_TIMES: Record<MealType, string> = {
  BREAKFAST: '08:00',
  LUNCH: '12:00',
  DINNER: '18:30',
} as const;

/** 各餐次当天截止时刻（HH:mm，超过该时刻视为本餐已结束，不可再新建或加菜） */
export const MEAL_CUTOFF_TIMES: Record<MealType, string> = {
  BREAKFAST: '10:30',
  LUNCH: '14:30',
  DINNER: '21:30',
} as const;

export const HANDOVER_DIRECTIONS = ['CHEF_INVITE', 'DINER_APPLY'] as const;
export const HandoverDirectionSchema = z.enum(HANDOVER_DIRECTIONS);
export type HandoverDirection = z.infer<typeof HandoverDirectionSchema>;

export const HANDOVER_STATUSES = [
  'PENDING',
  'ACCEPTED',
  'REJECTED',
  'CANCELLED',
  'EXPIRED',
] as const;
export const HandoverStatusSchema = z.enum(HANDOVER_STATUSES);
export type HandoverStatus = z.infer<typeof HandoverStatusSchema>;

/** D1 查询范围：当前厨师菜单 / 我的私房菜库 / 全家庭（只读参考） */
export const DISH_SCOPES = ['CHEF_MENU', 'MINE', 'ALL'] as const;
export const DishScopeSchema = z.enum(DISH_SCOPES);
export type DishScope = z.infer<typeof DishScopeSchema>;

export const DISH_CATEGORY_LABELS: Record<DishCategory, string> = {
  MEAT: '荤菜',
  VEGETABLE: '素菜',
  SOUP: '靓汤',
  STAPLE: '主食',
  DESSERT: '甜品',
  OTHER: '其他',
};

export const DISH_STATUS_LABELS: Record<DishStatus, string> = {
  CAN_COOK: '拿手菜',
  WANT_TO_TRY: '待解锁',
};

export const MEAL_TYPE_LABELS: Record<MealType, string> = {
  BREAKFAST: '早餐',
  LUNCH: '午餐',
  DINNER: '晚餐',
};

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  OPEN: '拼单中',
  LOCKED: '审批锁单',
  APPROVED: '已开火',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
};

export const ITEM_STATUS_LABELS: Record<ItemStatus, string> = {
  PENDING: '待审批',
  CONFIRMED: '已同意',
  REJECTED: '已驳回',
  ADJUSTED: '已微调',
};

export const INGREDIENT_CATEGORY_LABELS: Record<IngredientCategory, string> = {
  MAIN: '主料',
  AUXILIARY: '辅料',
  SEASONING: '佐料',
};

export const EXTERNAL_LINK_PLATFORM_LABELS: Record<ExternalLinkPlatform, string> = {
  BILIBILI: 'B站',
  XIAOHONGSHU: '小红书',
  XIACHUFANG: '下厨房',
  DOUYIN: '抖音',
  OTHER: '外链',
};

export const HANDOVER_DIRECTION_LABELS: Record<HandoverDirection, string> = {
  CHEF_INVITE: '请 TA 接班',
  DINER_APPLY: '申请当大厨',
};

export const HANDOVER_STATUS_LABELS: Record<HandoverStatus, string> = {
  PENDING: '等待确认',
  ACCEPTED: '已交接',
  REJECTED: '已拒绝',
  CANCELLED: '已撤回',
  EXPIRED: '已过期',
};

export const DISH_SCOPE_LABELS: Record<DishScope, string> = {
  CHEF_MENU: '当前大厨的菜',
  MINE: '我的菜库',
  ALL: '全家菜库',
};

export const BLINDBOX_PRESET_LABELS: Record<BlindboxPreset, string> = {
  TWO_ONE: '两菜一汤',
  THREE_ONE: '三菜一汤',
  FOUR_ONE: '四菜一汤',
  AUTO: '按人数配',
};

export const WISH_STATUS_LABELS: Record<WishStatus, string> = {
  PENDING: '待大厨回复',
  ACCEPTED: '大厨记下了',
  DECLINED: '下次再做',
};

export const REVIEW_REACTION_LABELS: Record<ReviewReaction, string> = {
  LIKE: '好吃再做',
  NOTE: '口味反馈',
};

export const REVIEW_RATING_LABELS: Record<ReviewRating, string> = {
  EXCELLENT: '优 · 超赞',
  GOOD: '良 · 不错',
  AVERAGE: '中 · 一般',
};

export const ATTENDANCE_STATUS_LABELS: Record<AttendanceDisplayStatus, string> = {
  DINING: '回家吃饭',
  NOT_DINING: '本餐不回',
  UNCONFIRMED: '未确认',
};
