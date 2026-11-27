/**
 * Mock 数据层：无后端时也能把「王家小馆」完整走通（Wave 3 全业务页直接吃这份数据）。
 * 全部字段严格符合 @eatzy/shared 的 Zod 契约，Wave 4 切真接口时只换数据来源、不换类型。
 *
 * 数据设计对应 docs/02-product-ux-spec.md §5 的三个演示场景：
 *  1) 待审批订单（OPEN，逐菜 PENDING）→ 大厨审批流
 *  2) 已开火订单（APPROVED）→ 买菜清单 + 烹饪视图
 *  3) 合并后的清单含双单位（番茄/鸡蛋 = 2 个 + 150 g）与常备调料折叠区
 */
import type {
  AuthFamilySummary,
  AuthSessionResponse,
  BlindboxPreference,
  BlindboxPreset,
  CookingReviewItem,
  DishDetail,
  DishIngredient,
  DishSummary,
  ExternalLink,
  Family,
  FamilyMember,
  MealPhoto,
  MealSlotSetting,
  MealType,
  MealOrder,
  Notification,
  NotificationType,
  OrderDishReview,
  OrderItem,
  OrderWish,
  ShoppingListResponse,
  ShoppingListItem,
  TokenPair,
  UserProfile,
} from '@eatzy/shared';
import {
  BLINDBOX_PRESET_LABELS,
  MEAL_CUTOFF_TIMES,
  MEAL_DEFAULT_ANCHOR_TIMES,
  MEAL_TYPES,
  MEAL_TYPE_LABELS,
  ORDER_STATUS_LABELS,
} from '@eatzy/shared';

import { buildShoppingList } from './shopping-list';

/** 演示账号（对应 assets/store-copy.json 的 demoAccount） */
export const MOCK_DEMO_ACCOUNT = {
  email: 'demo@eatzy.app',
  password: 'eatzy-demo-2026',
} as const;

export const MOCK_FAMILY_ID = '11111111-1111-4111-8111-000000000001';
export const MOCK_INVITE_CODE = 'WJ7K2M9X';

const CHEF_ID = '77777777-7777-4777-8777-000000000001';
const DINER_WIFE_ID = '77777777-7777-4777-8777-000000000002';
const DINER_KID_ID = '77777777-7777-4777-8777-000000000003';
/** v2.3：长期异地（上海）的家人，用来开箱即测「异地只能选回家吃」与点菜上限 */
const DINER_AWAY_ID = '77777777-7777-4777-8777-000000000004';

/** 演示家庭的常驻地（大厨所在地）；异地判定以它为基准 */
export const MOCK_CHEF_REGION = '沈阳市';

/** 四位演示成员的 userId：Mock 单机体验靠它切换登录身份（v1.1 WP-M3） */
export const MOCK_MEMBER_IDS = {
  chef: CHEF_ID,
  wife: DINER_WIFE_ID,
  kid: DINER_KID_ID,
  /** v2.3：异地·上海的大伯，切过去就能看到异地视角 */
  awayMember: DINER_AWAY_ID,
} as const;

const DEMO_EMAIL: Record<string, string> = {
  [CHEF_ID]: MOCK_DEMO_ACCOUNT.email,
  [DINER_WIFE_ID]: 'demo+lihui@eatzy.app',
  [DINER_KID_ID]: 'demo+wangxiaobao@eatzy.app',
  [DINER_AWAY_ID]: 'demo+wangdaming@eatzy.app',
};

const MEMBER_CHEF_ID = '66666666-6666-4666-8666-000000000001';
const MEMBER_WIFE_ID = '66666666-6666-4666-8666-000000000002';
const MEMBER_KID_ID = '66666666-6666-4666-8666-000000000003';
const MEMBER_AWAY_ID = '66666666-6666-4666-9666-000000000004';

const ORDER_OPEN_ID = '33333333-3333-4333-8333-000000000001';
const ORDER_APPROVED_ID = '33333333-3333-4333-8333-000000000002';
/** v1.3 新增：昨天的已完结餐次，用来直接体验「夸菜 / 写复盘」 */
export const ORDER_COMPLETED_ID = '33333333-3333-4333-8333-000000000003';
/** v1.5 新增：20 天前就完结、一直没人评价的餐次，用来演示「15 天自动默认好评」 */
export const ORDER_OLD_COMPLETED_ID = '33333333-3333-4333-8333-000000000004';

/** 15 天到期后系统自动补写的评价文案（Mock 与真后端保持同一句人话） */
export const AUTO_DEFAULT_REVIEW_CONTENT = '15天未评价，系统默认好评';

function iso(day: number, hour: number, minute = 0): string {
  const dd = day.toString().padStart(2, '0');
  const hh = hour.toString().padStart(2, '0');
  const mm = minute.toString().padStart(2, '0');
  return `2026-11-${dd}T${hh}:${mm}:00.000+08:00`;
}

/** 返回 YYYY-MM-DD，mealDate 只允许日历日期 */
export function calendarDate(offsetDays = 0): string {
  const base = new Date(2026, 10, 23); // 2026-11-23，固定基准方便离线演示稳定
  base.setDate(base.getDate() + offsetDays);
  const y = base.getFullYear();
  const m = (base.getMonth() + 1).toString().padStart(2, '0');
  const d = base.getDate().toString().padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function todayCalendarDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = (now.getMonth() + 1).toString().padStart(2, '0');
  const d = now.getDate().toString().padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToCalendarDate(date: string, offsetDays: number): string {
  const [yearPart, monthPart, dayPart] = date.split('-');
  const base = new Date(
    Number(yearPart ?? '2026'),
    Number(monthPart ?? '01') - 1,
    Number(dayPart ?? '01'),
  );
  base.setDate(base.getDate() + offsetDays);
  const y = base.getFullYear();
  const m = (base.getMonth() + 1).toString().padStart(2, '0');
  const d = base.getDate().toString().padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 「今晚晚餐」这类人类可读的餐次标签 */
export function mealSlotLabel(mealDate: string, mealType: MealType): string {
  const today = todayCalendarDate();
  const tomorrow = addDaysToCalendarDate(today, 1);
  const dayLabel =
    mealDate === today ? '今天' : mealDate === tomorrow ? '明天' : mealDate.slice(5).replace('-', '/');
  return `${dayLabel}${MEAL_TYPE_LABELS[mealType]}`;
}

export interface MealSlotState {
  ended: boolean;
  /** COMPLETED = 这餐已经做完；PAST_TIME = 日期已过或已过截止时刻 */
  reason: 'COMPLETED' | 'PAST_TIME' | null;
}

/** HH:mm → 当天的分钟数，便于和截止时刻做纯数值比较 */
function minutesOfClock(clock: string): number {
  const [hourPart, minutePart] = clock.split(':');
  return Number(hourPart ?? '0') * 60 + Number(minutePart ?? '0');
}

/**
 * 餐次是否已结束（v1.5）：结束后不许再创建订单、也不许加菜。
 *
 * 三条判定按「先说最确定的」排序：已有 COMPLETED 订单 > 日期已过 > 今天已过截止时刻。
 * 截止时刻取 shared 的 MEAL_CUTOFF_TIMES（早 10:30 / 午 14:30 / 晚 21:30），前后端同一份真相。
 */
export function isMealSlotEnded(
  mealDate: string,
  mealType: MealType,
  ordersInFamily: Pick<MealOrder, 'mealDate' | 'mealType' | 'status'>[] = [],
  now: Date = new Date(),
): MealSlotState {
  const completed = ordersInFamily.some(
    (order) =>
      order.mealDate === mealDate &&
      order.mealType === mealType &&
      order.status === 'COMPLETED',
  );
  if (completed) {
    return { ended: true, reason: 'COMPLETED' };
  }

  const today = todayCalendarDate();
  if (mealDate < today) {
    return { ended: true, reason: 'PAST_TIME' };
  }
  if (mealDate > today) {
    return { ended: false, reason: null };
  }

  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const cutoff = minutesOfClock(MEAL_CUTOFF_TIMES[mealType]);
  return nowMinutes >= cutoff
    ? { ended: true, reason: 'PAST_TIME' }
    : { ended: false, reason: null };
}

/** 餐次顺序（早 → 午 → 晚）上前后移动 n 格，跨天自动进位 */
export function shiftMealSlot(
  slot: { mealDate: string; mealType: MealType },
  steps: number,
): { mealDate: string; mealType: MealType } {
  let index = MEAL_TYPES.indexOf(slot.mealType) + steps;
  let mealDate = slot.mealDate;
  while (index >= MEAL_TYPES.length) {
    index -= MEAL_TYPES.length;
    mealDate = addDaysToCalendarDate(mealDate, 1);
  }
  while (index < 0) {
    index += MEAL_TYPES.length;
    mealDate = addDaysToCalendarDate(mealDate, -1);
  }
  return { mealDate, mealType: MEAL_TYPES[index] as MealType };
}

/**
 * 默认餐次：从「今天早餐」往后找第一个还没过截止时刻的餐次。
 * 22:00 打开 App 时不会再默认到今天晚餐（已过 21:30 截止），而是明天早餐——
 * 点菜页一进来就能提交，避免「默认餐次已结束」的别扭体验。
 */
export function defaultMealSlot(): { mealDate: string; mealType: MealType } {
  const now = new Date();
  const today = todayCalendarDate();
  const candidates: { mealDate: string; mealType: MealType }[] = [
    ...MEAL_TYPES.map((mealType) => ({ mealDate: today, mealType })),
    ...MEAL_TYPES.map((mealType) => ({
      mealDate: addDaysToCalendarDate(today, 1),
      mealType,
    })),
  ];
  return (
    candidates.find((slot) => !isMealSlotEnded(slot.mealDate, slot.mealType, [], now).ended) ?? {
      mealDate: addDaysToCalendarDate(today, 1),
      mealType: 'BREAKFAST',
    }
  );
}

/**
 * CookingReviewItem（菜库时间线形状）→ OrderDishReview（订单内嵌形状）。
 * 两者字段几乎一致，差在订单内嵌版没有 orderId、且 isAutoDefault 必填——
 * 种子数据走一次归一化，“订单里的 reviews” 与 “菜库里的 recentReviews” 永远同一份内容。
 */
export function toOrderDishReview(review: CookingReviewItem): OrderDishReview {
  return {
    id: review.id,
    dishId: review.dishId,
    authorId: review.authorId,
    authorName: review.authorName,
    rating: review.rating ?? null,
    reaction: review.reaction,
    quickTags: review.quickTags,
    content: review.content,
    isAutoDefault: review.isAutoDefault ?? false,
    createdAt: review.createdAt,
  };
}

/** 15 天自动默认好评的订单内嵌形状（Mock 与真后端同一套语义） */
export function autoDefaultOrderReview(params: {
  id: string;
  dishId: string;
  authorId: string;
  authorName: string;
  createdAt: string;
}): OrderDishReview {
  return {
    id: params.id,
    dishId: params.dishId,
    authorId: params.authorId,
    authorName: params.authorName,
    rating: 'EXCELLENT',
    reaction: 'LIKE',
    quickTags: [],
    content: AUTO_DEFAULT_REVIEW_CONTENT,
    isAutoDefault: true,
    createdAt: params.createdAt,
  };
}

/**
 * 餐次锚点：把「哪天的哪一餐」折算成本地毫秒时间戳。
 * 优先用订单自己写的开饭时间，缺省回落到该餐次的默认锚点（早 08:00 / 午 12:00 / 晚 18:30）。
 * 厨房看板靠它挑「离此刻最近的一餐」，不然一屏堆着三餐，大厨根本不知道先动哪锅。
 */
export function getOrderAnchorTimestamp(
  order: Pick<MealOrder, 'mealDate' | 'mealType' | 'expectedServeTime'>,
): number {
  const anchor = order.expectedServeTime ?? MEAL_DEFAULT_ANCHOR_TIMES[order.mealType];
  const [yearPart, monthPart, dayPart] = order.mealDate.split('-');
  const [hourPart, minutePart] = anchor.split(':');
  return new Date(
    Number(yearPart ?? '2026'),
    Number(monthPart ?? '01') - 1,
    Number(dayPart ?? '01'),
    Number(hourPart ?? '12'),
    Number(minutePart ?? '00'),
  ).getTime();
}

/**
 * 点餐页主标题：不再写死「今晚吃什么」。
 * 今天用口语「今晚」，明天用「明晚」，早/午统一说「早餐 / 午餐」。
 */
export function mealHeadline(mealDate: string, mealType: MealType): string {
  const today = todayCalendarDate();
  const tomorrow = addDaysToCalendarDate(today, 1);
  const mealLabel = MEAL_TYPE_LABELS[mealType];
  if (mealDate === today) {
    // 今天用最口语的说法：今晚 / 今天早餐 / 今天午餐
    return mealType === 'DINNER' ? '今晚吃什么' : `今天${mealLabel}吃什么`;
  }
  if (mealDate === tomorrow) {
    return mealType === 'DINNER' ? '明晚吃什么' : `明天${mealLabel}吃什么`;
  }
  return `${mealDate.slice(5).replace('-', '/')} ${mealLabel}吃什么`;
}

// ---------------------------------------------------------------- 用户与家庭

export function createMockUser(): UserProfile {
  return {
    id: CHEF_ID,
    email: MOCK_DEMO_ACCOUNT.email,
    nickname: '王建国',
    avatarUrl: null,
    status: 'active',
    deleteRequestedAt: null,
    // v2.4：大厨自己先不设忌口，进「我的」页可立刻试一次 A11
    dietaryAvoidTags: [],
    dietaryNote: null,
    createdAt: iso(1, 9),
  };
}

export function createMockTokens(): TokenPair {
  return {
    accessToken: 'mock-access-token-v1',
    refreshToken: 'mock-refresh-token-v1',
    expiresInSeconds: 3600,
  };
}

/**
 * 按成员 userId 造一份 UserProfile：Mock 模式「切换家庭成员身份」时用它改写登录态。
 * 不切换 userId 就没法让 selectMyRole / selectMyDishes 跟着变，页面也就无法做到零特判。
 */
export function createMockMemberProfile(userId: string): UserProfile {
  const members = createMockMembers();
  const member = members.find((item) => item.userId === userId) ?? members[0];
  if (!member) {
    return createMockUser();
  }
  return {
    ...createMockUser(),
    id: member.userId,
    email: DEMO_EMAIL[member.userId] ?? MOCK_DEMO_ACCOUNT.email,
    nickname: member.nickname,
    avatarUrl: member.avatarUrl,
    // 切身份时忌口档案跟着走：否则切到小宝后「我的常驻忌口」显示的是大厨的空档案
    dietaryAvoidTags: member.dietaryAvoidTags ?? [],
    dietaryNote: member.dietaryNote ?? null,
  };
}

export function createMockMembers(): FamilyMember[] {
  return [
    {
      id: MEMBER_CHEF_ID,
      familyId: MOCK_FAMILY_ID,
      userId: CHEF_ID,
      nickname: '王建国',
      avatarUrl: null,
      role: 'CHEF',
      status: 'active',
      isOwner: true,
      joinedAt: iso(1, 9),
      // v2.3：大厨恒为常驻地基准，异地判定以他为准
      lastRegion: MOCK_CHEF_REGION,
      isAwayFromChef: false,
      isLongTermAway: false,
      awaySince: null,
    },
    {
      id: MEMBER_WIFE_ID,
      familyId: MOCK_FAMILY_ID,
      userId: DINER_WIFE_ID,
      nickname: '李慧',
      avatarUrl: null,
      role: 'DINER',
      status: 'active',
      isOwner: false,
      joinedAt: iso(2, 20),
      lastRegion: MOCK_CHEF_REGION,
      isAwayFromChef: false,
      isLongTermAway: false,
      awaySince: null,
      // v2.4 忌口种子：厨房提醒条一进演示就有东西可看（含标签 + 自由备注两种形态）
      dietaryAvoidTags: ['少油少盐'],
      dietaryNote: '汤别太咸',
    },
    {
      id: MEMBER_KID_ID,
      familyId: MOCK_FAMILY_ID,
      userId: DINER_KID_ID,
      nickname: '王小宝',
      avatarUrl: null,
      role: 'DINER',
      status: 'active',
      isOwner: false,
      joinedAt: iso(3, 21),
      lastRegion: MOCK_CHEF_REGION,
      isAwayFromChef: false,
      isLongTermAway: false,
      awaySince: null,
      // v2.4：小宝不吃香菜 —— 厨房页 / 做菜页的忌口提醒条由此汇总
      dietaryAvoidTags: ['不吃香菜'],
      dietaryNote: null,
    },
    {
      // v2.3：14 天前起常居上海，早已超过 7 天阈值 → 移出常住人口，点菜上限只剩 3 道
      id: MEMBER_AWAY_ID,
      familyId: MOCK_FAMILY_ID,
      userId: DINER_AWAY_ID,
      nickname: '王大明',
      avatarUrl: null,
      role: 'DINER',
      status: 'active',
      isOwner: false,
      joinedAt: iso(4, 19),
      lastRegion: '上海市',
      isAwayFromChef: true,
      isLongTermAway: true,
      awaySince: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString(),
      dietaryAvoidTags: [],
      dietaryNote: null,
    },
  ];
}

export function createMockFamily(): Family {
  return {
    id: MOCK_FAMILY_ID,
    name: '王家小馆',
    createdBy: CHEF_ID,
    role: 'CHEF',
    memberCount: 4,
    currentChefUserId: CHEF_ID,
    currentChefNickname: '王建国',
    createdAt: iso(1, 9),
  };
}

export function createMockSession(): AuthSessionResponse {
  const summary: AuthFamilySummary = {
    familyId: MOCK_FAMILY_ID,
    name: '王家小馆',
    role: 'CHEF',
    status: 'active',
    memberCount: 4,
    joinedAt: iso(1, 9),
  };
  return {
    user: createMockUser(),
    families: [summary],
    tokens: createMockTokens(),
    pendingDeletion: false,
  };
}

// ---------------------------------------------------------------- 菜库

const BILIBILI_LINK: ExternalLink = {
  platform: 'BILIBILI',
  title: '老饭骨 · 红烧排骨的家常做法',
  url: 'https://www.bilibili.com/video/BV1GJ411x7h7',
};

const XIACHUFANG_LINK: ExternalLink = {
  platform: 'XIACHUFANG',
  title: '清蒸鲈鱼：水开后 8 分钟',
  url: 'https://www.xiachufang.com/recipe/106102937/',
};

const XIAOHONGSHU_LINK: ExternalLink = {
  platform: 'XIAOHONGSHU',
  title: '可乐鸡翅收汁不糊锅的三个细节',
  url: 'https://www.xiaohongshu.com/explore/65f0c1a0000000000d00b3e2',
};

const BILIBILI_LINK_TANG_CU: ExternalLink = {
  platform: 'BILIBILI',
  title: '糖醋里脊 · 糖醋汁 1:1:1 配比',
  url: 'https://www.bilibili.com/video/BV1xT4y1o7Zc',
};

let ingredientSeq = 0;
function ingredient(
  dishId: string,
  displayName: string,
  amount: number | null,
  unit: string | null,
  category: DishIngredient['category'],
  isPantryStaple = false,
  unitGroup: DishIngredient['unitGroup'] = null,
): DishIngredient {
  ingredientSeq += 1;
  return {
    id: `88888888-8888-4888-8888-${ingredientSeq.toString().padStart(12, '0')}`,
    dishId,
    nameNormalized: displayName,
    displayName,
    amount,
    unit,
    unitGroup,
    category,
    isPantryStaple,
    sortOrder: ingredientSeq,
  };
}

const DISH_IDS = {
  ribs: '22222222-2222-4222-8222-000000000001',
  tomatoEgg: '22222222-2222-4222-8222-000000000002',
  tomatoSoup: '22222222-2222-4222-8222-000000000003',
  bass: '22222222-2222-4222-8222-000000000004',
  beans: '22222222-2222-4222-8222-000000000005',
  cola: '22222222-2222-4222-8222-000000000006',
  broccoli: '22222222-2222-4222-8222-000000000007',
  sweetSour: '22222222-2222-4222-8222-000000000008',
  // v2.2 早餐菜单：与午/晚餐正餐菜完全分开，点菜浮层按餐次过滤后一眼就能看出区别
  congee: '22222222-2222-4222-8222-000000000009',
  scallionNoodle: '22222222-2222-4222-8222-000000000010',
  eggSandwich: '22222222-2222-4222-8222-000000000011',
  soyMilkYoutiao: '22222222-2222-4222-8222-000000000012',
  scallionEgg: '22222222-2222-4222-8222-000000000013',
  oatFruitBowl: '22222222-2222-4222-8222-000000000014',
} as const;

export const DISH_ID_MAP = DISH_IDS;

/**
 * 菜品属主表（v1.1 单厨师制 · 个人私房菜库）：每道菜只属于一位成员。
 * 初始唯一大厨王建国名下 3 道；李慧与王小宝各有自己的拿手菜，
 * 交接之后 selectChefMenu 会自动换源，点餐页菜品随之变化。
 */
export const DISH_OWNERS: Record<
  string,
  { userId: string; nickname: string }
> = {
  [DISH_IDS.ribs]: { userId: CHEF_ID, nickname: '王建国' },
  [DISH_IDS.bass]: { userId: CHEF_ID, nickname: '王建国' },
  [DISH_IDS.cola]: { userId: CHEF_ID, nickname: '王建国' },
  [DISH_IDS.tomatoEgg]: { userId: DINER_WIFE_ID, nickname: '李慧' },
  [DISH_IDS.tomatoSoup]: { userId: DINER_WIFE_ID, nickname: '李慧' },
  [DISH_IDS.broccoli]: { userId: DINER_WIFE_ID, nickname: '李慧' },
  [DISH_IDS.beans]: { userId: DINER_KID_ID, nickname: '王小宝' },
  [DISH_IDS.sweetSour]: { userId: DINER_KID_ID, nickname: '王小宝' },
  // 早餐 6 道都在大厨名下：早餐菜单要能直接被食客在「早餐」餐次里点到
  [DISH_IDS.congee]: { userId: CHEF_ID, nickname: '王建国' },
  [DISH_IDS.scallionNoodle]: { userId: CHEF_ID, nickname: '王建国' },
  [DISH_IDS.eggSandwich]: { userId: CHEF_ID, nickname: '王建国' },
  [DISH_IDS.soyMilkYoutiao]: { userId: CHEF_ID, nickname: '王建国' },
  [DISH_IDS.scallionEgg]: { userId: CHEF_ID, nickname: '王建国' },
  [DISH_IDS.oatFruitBowl]: { userId: CHEF_ID, nickname: '王建国' },
};

const REVIEW_RIBS: CookingReviewItem = {
  id: '99999999-9999-4999-8999-000000000001',
  dishId: DISH_IDS.ribs,
  orderId: ORDER_APPROVED_ID,
  authorId: CHEF_ID,
  authorName: '王建国',
  authorRole: 'CHEF',
  reaction: 'NOTE',
  quickTags: [],
  content: '这次糖色刚好，排骨收得亮。冰糖下锅后一直小火，闻到焦糖香就下排骨。',
  createdAt: iso(21, 12, 40),
};

const REVIEW_TOMATO: CookingReviewItem = {
  id: '99999999-9999-4999-8999-000000000002',
  dishId: DISH_IDS.tomatoEgg,
  orderId: ORDER_APPROVED_ID,
  authorId: CHEF_ID,
  authorName: '王建国',
  authorRole: 'CHEF',
  reaction: 'NOTE',
  quickTags: [],
  content: '番茄先炒出沙再回鸡蛋，汤汁才挂得住饭。小宝说这次比上次好吃。',
  createdAt: iso(21, 12, 35),
};

/**
 * v1.3 食客夸菜反馈：红烧排骨是家里口碑最好的一道，预置两条真实形状的 DINER 评价。
 * 字段严格对齐 CookingReviewItemSchema——reaction 必须是 LIKE/NOTE，quickTags 每条 1~16 字，
 * content 不能为空串（食客只点赞时也要落一句人话，后端 O14 同样这么写）。
 */
const REVIEW_RIBS_LIKE_WIFE: CookingReviewItem = {
  id: '99999999-9999-4999-8999-000000000011',
  dishId: DISH_IDS.ribs,
  orderId: ORDER_COMPLETED_ID,
  authorId: DINER_WIFE_ID,
  authorName: '李慧',
  authorRole: 'DINER',
  reaction: 'LIKE',
  // v1.5 三档评价：李慧给红烧排骨打了「优」，做菜页与订单页都按 rating 渲染已评徽标
  rating: 'EXCELLENT',
  quickTags: ['超下饭', '咸淡刚好'],
  content: '👍 好吃再做',
  createdAt: iso(22, 19, 20),
};

const REVIEW_RIBS_LIKE_KID: CookingReviewItem = {
  id: '99999999-9999-4999-8999-000000000012',
  dishId: DISH_IDS.ribs,
  orderId: ORDER_COMPLETED_ID,
  authorId: DINER_KID_ID,
  authorName: '王小宝',
  authorRole: 'DINER',
  reaction: 'LIKE',
  rating: 'EXCELLENT',
  quickTags: ['火候绝了'],
  content: '排骨好嫩，下次还要吃！',
  createdAt: iso(22, 19, 26),
};

/** 番茄炒蛋一条带建议标签的食客反馈，方便演示「下次少盐」这类口味调整 */
const REVIEW_TOMATO_FEEDBACK: CookingReviewItem = {
  id: '99999999-9999-4999-8999-000000000013',
  dishId: DISH_IDS.tomatoEgg,
  orderId: ORDER_COMPLETED_ID,
  authorId: DINER_WIFE_ID,
  authorName: '李慧',
  authorRole: 'DINER',
  reaction: 'NOTE',
  rating: 'GOOD',
  quickTags: ['下次少盐'],
  content: '今天番茄偏酸，糖可以多一点点。',
  createdAt: iso(22, 19, 32),
};

export function createMockDishDetails(): DishDetail[] {
  ingredientSeq = 0;
  const list: DishDetail[] = [
    {
      id: DISH_IDS.ribs,
      familyId: MOCK_FAMILY_ID,
      name: '红烧排骨',
      coverUrl: null,
      thumbUrl: null,
      category: 'MEAT',
      // v2.2 适用餐次：8 道正餐菜全部只归午/晚餐，早餐菜单另配（见文件末尾 6 道早餐菜）
      mealTypes: ['LUNCH', 'DINNER'],
      status: 'CAN_COOK',
      prepTimeMinutes: 32,
      myNotes:
        '糖色是关键：冰糖小火 80 秒就够，炒过头发苦。排骨冷水下锅焯，水开后撇净浮沫再捞，别用热水冲。',
      externalLinks: [BILIBILI_LINK],
      sourceType: 'MANUAL',
      successCookCount: 12,
      // v1.3 口碑：家里两位食客都夸过这道菜，厨房模式要能一眼看到「夸过 N 次」
      likeCount: 12,
      createdBy: CHEF_ID,
      createdAt: iso(1, 10),
      updatedAt: iso(22, 19, 26),
      ingredients: [
        ingredient(DISH_IDS.ribs, '猪排骨', 600, 'g', 'MAIN', false, 'WEIGHT'),
        ingredient(DISH_IDS.ribs, '冰糖', 30, 'g', 'SEASONING', true, 'WEIGHT'),
        ingredient(DISH_IDS.ribs, '生抽', 2, '勺', 'SEASONING', true, 'SPOON'),
        ingredient(DISH_IDS.ribs, '料酒', 1, '勺', 'SEASONING', true, 'SPOON'),
        ingredient(DISH_IDS.ribs, '姜', 3, '片', 'AUXILIARY', false, 'COUNT'),
        ingredient(DISH_IDS.ribs, '八角', 2, '颗', 'SEASONING', true, 'COUNT'),
      ],
      recentReviews: [REVIEW_RIBS_LIKE_KID, REVIEW_RIBS_LIKE_WIFE, REVIEW_RIBS],
    },
    {
      id: DISH_IDS.tomatoEgg,
      familyId: MOCK_FAMILY_ID,
      name: '番茄炒蛋',
      coverUrl: null,
      thumbUrl: null,
      category: 'VEGETABLE',
      mealTypes: ['LUNCH', 'DINNER'],
      status: 'CAN_COOK',
      prepTimeMinutes: 10,
      myNotes: '番茄先去皮；鸡蛋炒到七成熟就盛出，回锅只要 20 秒，久了就老。',
      externalLinks: [],
      sourceType: 'MANUAL',
      successCookCount: 26,
      likeCount: 8,
      createdBy: CHEF_ID,
      createdAt: iso(1, 10),
      updatedAt: iso(22, 19, 32),
      ingredients: [
        ingredient(DISH_IDS.tomatoEgg, '番茄', 2, '个', 'MAIN', false, 'COUNT'),
        ingredient(DISH_IDS.tomatoEgg, '鸡蛋', 150, 'g', 'MAIN', false, 'WEIGHT'),
        ingredient(DISH_IDS.tomatoEgg, '小葱', 1, '根', 'AUXILIARY', false, 'COUNT'),
        ingredient(DISH_IDS.tomatoEgg, '白糖', 5, 'g', 'SEASONING', true, 'WEIGHT'),
        ingredient(DISH_IDS.tomatoEgg, '盐', null, '适量', 'SEASONING', true, 'FUZZY'),
      ],
      recentReviews: [REVIEW_TOMATO_FEEDBACK, REVIEW_TOMATO],
    },
    {
      id: DISH_IDS.tomatoSoup,
      familyId: MOCK_FAMILY_ID,
      name: '番茄蛋花汤',
      coverUrl: null,
      thumbUrl: null,
      category: 'SOUP',
      mealTypes: ['LUNCH', 'DINNER'],
      status: 'CAN_COOK',
      prepTimeMinutes: 12,
      myNotes: '蛋液沿锅边细线淋进去，水微沸就关火，蛋花才散得开、不发柴。',
      externalLinks: [],
      sourceType: 'MANUAL',
      successCookCount: 9,
      likeCount: 3,
      createdBy: CHEF_ID,
      createdAt: iso(2, 8),
      updatedAt: iso(20, 19),
      ingredients: [
        ingredient(DISH_IDS.tomatoSoup, '番茄', 150, 'g', 'MAIN', false, 'WEIGHT'),
        ingredient(DISH_IDS.tomatoSoup, '鸡蛋', 2, '个', 'MAIN', false, 'COUNT'),
        ingredient(DISH_IDS.tomatoSoup, '紫菜', 5, 'g', 'AUXILIARY', false, 'WEIGHT'),
        ingredient(DISH_IDS.tomatoSoup, '小葱', 1, '根', 'AUXILIARY', false, 'COUNT'),
        ingredient(DISH_IDS.tomatoSoup, '香油', null, '适量', 'SEASONING', true, 'FUZZY'),
        ingredient(DISH_IDS.tomatoSoup, '盐', null, '适量', 'SEASONING', true, 'FUZZY'),
      ],
      recentReviews: [],
    },
    {
      id: DISH_IDS.bass,
      familyId: MOCK_FAMILY_ID,
      name: '清蒸鲈鱼',
      coverUrl: null,
      thumbUrl: null,
      category: 'MEAT',
      mealTypes: ['LUNCH', 'DINNER'],
      status: 'CAN_COOK',
      prepTimeMinutes: 25,
      myNotes: '水开后再上锅，8 分钟关火虚蒸 2 分钟。鱼眼鼓出来、脊背能轻松挑开就是熟了。',
      externalLinks: [XIACHUFANG_LINK],
      sourceType: 'MANUAL',
      successCookCount: 7,
      likeCount: 5,
      createdBy: CHEF_ID,
      createdAt: iso(4, 11),
      updatedAt: iso(19, 18),
      ingredients: [
        ingredient(DISH_IDS.bass, '鲈鱼', 1, '条', 'MAIN', false, 'COUNT'),
        ingredient(DISH_IDS.bass, '姜', 4, '片', 'AUXILIARY', false, 'COUNT'),
        ingredient(DISH_IDS.bass, '小葱', 2, '根', 'AUXILIARY', false, 'COUNT'),
        ingredient(DISH_IDS.bass, '蒸鱼豉油', 3, '勺', 'SEASONING', true, 'SPOON'),
        ingredient(DISH_IDS.bass, '料酒', 1, '勺', 'SEASONING', true, 'SPOON'),
      ],
      recentReviews: [],
    },
    {
      id: DISH_IDS.beans,
      familyId: MOCK_FAMILY_ID,
      name: '干煸四季豆',
      coverUrl: null,
      thumbUrl: null,
      category: 'VEGETABLE',
      mealTypes: ['LUNCH', 'DINNER'],
      status: 'CAN_COOK',
      prepTimeMinutes: 18,
      myNotes: '四季豆必须煸到起虎皮、完全断生，半生的四季豆不能吃。',
      externalLinks: [],
      sourceType: 'MANUAL',
      successCookCount: 4,
      likeCount: 2,
      createdBy: CHEF_ID,
      createdAt: iso(5, 9),
      updatedAt: iso(18, 19),
      ingredients: [
        ingredient(DISH_IDS.beans, '四季豆', 300, 'g', 'MAIN', false, 'WEIGHT'),
        ingredient(DISH_IDS.beans, '猪肉末', 50, 'g', 'AUXILIARY', false, 'WEIGHT'),
        ingredient(DISH_IDS.beans, '干辣椒', 5, '个', 'AUXILIARY', false, 'COUNT'),
        ingredient(DISH_IDS.beans, '蒜', 3, '瓣', 'AUXILIARY', false, 'COUNT'),
        ingredient(DISH_IDS.beans, '生抽', 1, '勺', 'SEASONING', true, 'SPOON'),
        ingredient(DISH_IDS.beans, '盐', null, '适量', 'SEASONING', true, 'FUZZY'),
      ],
      recentReviews: [],
    },
    {
      id: DISH_IDS.cola,
      familyId: MOCK_FAMILY_ID,
      name: '可乐鸡翅',
      coverUrl: null,
      thumbUrl: null,
      category: 'MEAT',
      mealTypes: ['LUNCH', 'DINNER'],
      status: 'WANT_TO_TRY',
      prepTimeMinutes: 30,
      myNotes: '还没正式做过。小宝在视频里看到就点名要吃，先记下来。收汁最后 3 分钟要一直翻，糖分容易糊锅。',
      externalLinks: [XIAOHONGSHU_LINK],
      sourceType: 'MANUAL',
      successCookCount: 0,
      createdBy: CHEF_ID,
      createdAt: iso(10, 21),
      updatedAt: iso(10, 21),
      ingredients: [
        ingredient(DISH_IDS.cola, '鸡翅', 8, '个', 'MAIN', false, 'COUNT'),
        ingredient(DISH_IDS.cola, '可乐', 330, 'ml', 'MAIN', false, 'VOLUME'),
        ingredient(DISH_IDS.cola, '生抽', 2, '勺', 'SEASONING', true, 'SPOON'),
        ingredient(DISH_IDS.cola, '姜', 3, '片', 'AUXILIARY', false, 'COUNT'),
        ingredient(DISH_IDS.cola, '料酒', 1, '勺', 'SEASONING', true, 'SPOON'),
      ],
      recentReviews: [],
    },
    {
      id: DISH_IDS.broccoli,
      familyId: MOCK_FAMILY_ID,
      name: '蒜蓉西兰花',
      coverUrl: null,
      thumbUrl: null,
      category: 'VEGETABLE',
      mealTypes: ['LUNCH', 'DINNER'],
      status: 'WANT_TO_TRY',
      prepTimeMinutes: 12,
      myNotes: null,
      externalLinks: [],
      sourceType: 'MANUAL',
      successCookCount: 0,
      createdBy: CHEF_ID,
      createdAt: iso(11, 20),
      updatedAt: iso(11, 20),
      ingredients: [
        ingredient(DISH_IDS.broccoli, '西兰花', 1, '颗', 'MAIN', false, 'COUNT'),
        ingredient(DISH_IDS.broccoli, '蒜', 4, '瓣', 'AUXILIARY', false, 'COUNT'),
        ingredient(DISH_IDS.broccoli, '蚝油', 1, '勺', 'SEASONING', true, 'SPOON'),
      ],
      recentReviews: [],
    },
    {
      id: DISH_IDS.sweetSour,
      familyId: MOCK_FAMILY_ID,
      name: '糖醋里脊',
      coverUrl: null,
      thumbUrl: null,
      category: 'MEAT',
      mealTypes: ['LUNCH', 'DINNER'],
      status: 'WANT_TO_TRY',
      prepTimeMinutes: 40,
      myNotes: '复炸一次才脆。糖醋汁按 1:1:1 调，出锅前再淋一勺热油会更亮。',
      externalLinks: [BILIBILI_LINK_TANG_CU],
      sourceType: 'MANUAL',
      successCookCount: 0,
      createdBy: CHEF_ID,
      createdAt: iso(12, 21),
      updatedAt: iso(12, 21),
      ingredients: [
        ingredient(DISH_IDS.sweetSour, '猪里脊', 400, 'g', 'MAIN', false, 'WEIGHT'),
        ingredient(DISH_IDS.sweetSour, '番茄酱', 3, '勺', 'SEASONING', true, 'SPOON'),
        ingredient(DISH_IDS.sweetSour, '白醋', 2, '勺', 'SEASONING', true, 'SPOON'),
        ingredient(DISH_IDS.sweetSour, '白糖', 30, 'g', 'SEASONING', true, 'WEIGHT'),
        ingredient(DISH_IDS.sweetSour, '淀粉', 50, 'g', 'SEASONING', true, 'WEIGHT'),
      ],
      recentReviews: [],
    },

    // ---------------------------------------------------------------- v2.2 早餐
    // 这 6 道只适用于早餐（mealTypes: ['BREAKFAST']）：午餐/晚餐菜单里看不到它们，
    // 早餐浮层里也不会混进红烧排骨与可乐鸡翅。
    {
      id: DISH_IDS.congee,
      familyId: MOCK_FAMILY_ID,
      name: '皮蛋瘦肉粥',
      coverUrl: null,
      thumbUrl: null,
      category: 'SOUP',
      mealTypes: ['BREAKFAST'],
      status: 'CAN_COOK',
      prepTimeMinutes: 35,
      myNotes: '米先泡 30 分钟再煮，粥才绵。肉丝用淀粉抓过最后 5 分钟下，久煮就柴。',
      externalLinks: [],
      sourceType: 'MANUAL',
      successCookCount: 18,
      likeCount: 9,
      createdBy: CHEF_ID,
      createdAt: iso(8, 7),
      updatedAt: iso(22, 7, 20),
      ingredients: [
        ingredient(DISH_IDS.congee, '珍珠米', 120, 'g', 'MAIN', false, 'WEIGHT'),
        ingredient(DISH_IDS.congee, '皮蛋', 2, '个', 'MAIN', false, 'COUNT'),
        ingredient(DISH_IDS.congee, '猪里脊', 150, 'g', 'MAIN', false, 'WEIGHT'),
        ingredient(DISH_IDS.congee, '姜丝', 5, 'g', 'AUXILIARY', false, 'WEIGHT'),
        ingredient(DISH_IDS.congee, '小葱', 2, '根', 'AUXILIARY', false, 'COUNT'),
        ingredient(DISH_IDS.congee, '盐', 3, 'g', 'SEASONING', true, 'WEIGHT'),
        ingredient(DISH_IDS.congee, '香油', 1, '勺', 'SEASONING', true, 'SPOON'),
      ],
      recentReviews: [],
    },
    {
      id: DISH_IDS.scallionNoodle,
      familyId: MOCK_FAMILY_ID,
      name: '葱油拌面',
      coverUrl: null,
      thumbUrl: null,
      category: 'STAPLE',
      mealTypes: ['BREAKFAST'],
      status: 'CAN_COOK',
      prepTimeMinutes: 15,
      myNotes: '葱段冷油下锅小火熬到发黄才香；生抽老抽 2:1，最后那勺葱油一定要热。',
      externalLinks: [],
      sourceType: 'MANUAL',
      successCookCount: 21,
      likeCount: 6,
      createdBy: CHEF_ID,
      createdAt: iso(8, 7, 10),
      updatedAt: iso(21, 8),
      ingredients: [
        ingredient(DISH_IDS.scallionNoodle, '细面条', 200, 'g', 'MAIN', false, 'WEIGHT'),
        ingredient(DISH_IDS.scallionNoodle, '小葱', 6, '根', 'MAIN', false, 'COUNT'),
        ingredient(DISH_IDS.scallionNoodle, '生抽', 2, '勺', 'SEASONING', true, 'SPOON'),
        ingredient(DISH_IDS.scallionNoodle, '老抽', 1, '勺', 'SEASONING', true, 'SPOON'),
        ingredient(DISH_IDS.scallionNoodle, '白糖', 10, 'g', 'SEASONING', true, 'WEIGHT'),
        ingredient(DISH_IDS.scallionNoodle, '食用油', 3, '勺', 'SEASONING', true, 'SPOON'),
      ],
      recentReviews: [],
    },
    {
      id: DISH_IDS.eggSandwich,
      familyId: MOCK_FAMILY_ID,
      name: '煎蛋三明治',
      coverUrl: null,
      thumbUrl: null,
      category: 'STAPLE',
      mealTypes: ['BREAKFAST'],
      status: 'CAN_COOK',
      prepTimeMinutes: 10,
      myNotes: '吐司先干锅两面烘 20 秒，夹起来不会软塌；蛋黄留溏心，孩子更喜欢。',
      externalLinks: [],
      sourceType: 'MANUAL',
      successCookCount: 14,
      likeCount: 5,
      createdBy: CHEF_ID,
      createdAt: iso(9, 6, 50),
      updatedAt: iso(20, 7, 30),
      ingredients: [
        ingredient(DISH_IDS.eggSandwich, '吐司', 4, '片', 'MAIN', false, 'COUNT'),
        ingredient(DISH_IDS.eggSandwich, '鸡蛋', 2, '个', 'MAIN', false, 'COUNT'),
        ingredient(DISH_IDS.eggSandwich, '生菜', 4, '片', 'AUXILIARY', false, 'COUNT'),
        ingredient(DISH_IDS.eggSandwich, '火腿片', 4, '片', 'AUXILIARY', false, 'COUNT'),
        ingredient(DISH_IDS.eggSandwich, '蛋黄酱', 2, '勺', 'SEASONING', true, 'SPOON'),
        ingredient(DISH_IDS.eggSandwich, '黑胡椒', 1, 'g', 'SEASONING', true, 'WEIGHT'),
      ],
      recentReviews: [],
    },
    {
      id: DISH_IDS.soyMilkYoutiao,
      familyId: MOCK_FAMILY_ID,
      name: '现磨豆浆油条',
      coverUrl: null,
      thumbUrl: null,
      category: 'OTHER',
      mealTypes: ['BREAKFAST'],
      status: 'CAN_COOK',
      prepTimeMinutes: 20,
      myNotes: '黄豆前一晚泡好，破壁机打两遍再煮开，煮的时候守着锅，溢出来就是一灶台。',
      externalLinks: [],
      sourceType: 'MANUAL',
      successCookCount: 26,
      likeCount: 11,
      createdBy: CHEF_ID,
      createdAt: iso(7, 6, 40),
      updatedAt: iso(23, 6, 45),
      ingredients: [
        ingredient(DISH_IDS.soyMilkYoutiao, '黄豆', 100, 'g', 'MAIN', false, 'WEIGHT'),
        ingredient(DISH_IDS.soyMilkYoutiao, '清水', 1000, 'ml', 'AUXILIARY', false, 'VOLUME'),
        ingredient(DISH_IDS.soyMilkYoutiao, '油条', 2, '根', 'MAIN', false, 'COUNT'),
        ingredient(DISH_IDS.soyMilkYoutiao, '白糖', 20, 'g', 'SEASONING', true, 'WEIGHT'),
      ],
      recentReviews: [],
    },
    {
      id: DISH_IDS.scallionEgg,
      familyId: MOCK_FAMILY_ID,
      name: '小葱摊鸡蛋',
      coverUrl: null,
      thumbUrl: null,
      category: 'OTHER',
      mealTypes: ['BREAKFAST'],
      status: 'CAN_COOK',
      prepTimeMinutes: 8,
      myNotes: '蛋液里掺一勺水，摊出来更嫩；油要热到微微冒烟再倒蛋液。',
      externalLinks: [],
      sourceType: 'MANUAL',
      successCookCount: 31,
      likeCount: 7,
      createdBy: CHEF_ID,
      createdAt: iso(7, 6, 55),
      updatedAt: iso(23, 7, 5),
      ingredients: [
        ingredient(DISH_IDS.scallionEgg, '鸡蛋', 4, '个', 'MAIN', false, 'COUNT'),
        ingredient(DISH_IDS.scallionEgg, '小葱', 3, '根', 'AUXILIARY', false, 'COUNT'),
        ingredient(DISH_IDS.scallionEgg, '盐', 2, 'g', 'SEASONING', true, 'WEIGHT'),
        ingredient(DISH_IDS.scallionEgg, '食用油', 2, '勺', 'SEASONING', true, 'SPOON'),
      ],
      recentReviews: [],
    },
    {
      id: DISH_IDS.oatFruitBowl,
      familyId: MOCK_FAMILY_ID,
      name: '牛奶燕麦水果碗',
      coverUrl: null,
      thumbUrl: null,
      category: 'OTHER',
      mealTypes: ['BREAKFAST'],
      status: 'CAN_COOK',
      prepTimeMinutes: 5,
      myNotes: '即食燕麦用热牛奶泡 3 分钟就够，水果最后放，不然会发酸。',
      externalLinks: [],
      sourceType: 'MANUAL',
      successCookCount: 9,
      likeCount: 4,
      createdBy: CHEF_ID,
      createdAt: iso(10, 7, 15),
      updatedAt: iso(19, 7, 40),
      ingredients: [
        ingredient(DISH_IDS.oatFruitBowl, '即食燕麦', 60, 'g', 'MAIN', false, 'WEIGHT'),
        ingredient(DISH_IDS.oatFruitBowl, '牛奶', 300, 'ml', 'MAIN', false, 'VOLUME'),
        ingredient(DISH_IDS.oatFruitBowl, '香蕉', 1, '根', 'AUXILIARY', false, 'COUNT'),
        ingredient(DISH_IDS.oatFruitBowl, '蓝莓', 50, 'g', 'AUXILIARY', false, 'WEIGHT'),
        ingredient(DISH_IDS.oatFruitBowl, '蜂蜜', 1, '勺', 'SEASONING', true, 'SPOON'),
      ],
      recentReviews: [],
    },
  ];
  // 属主在 DISH_OWNERS 里集中定义：改归属只改一张表，不用翻 14 个菜品对象
  return list.map((detail) => {
    const owner = DISH_OWNERS[detail.id];
    return owner
      ? { ...detail, createdBy: owner.userId, ownerNickname: owner.nickname }
      : detail;
  });
}

function toDishSummary(detail: DishDetail): DishSummary {
  const { ingredients, recentReviews, ...summary } = detail;
  void ingredients;
  void recentReviews;
  return summary;
}

export function createMockDishes(): DishSummary[] {
  const today = todayCalendarDate();
  return createMockDishDetails().map((detail) => {
    const summary = toDishSummary(detail);
    // v2.4 今日推荐种子：故意选**大厨名下、且当前没有出现在种子订单里**的清蒸鲈鱼，
    // 这样食客一打开菜单就能看到真正的「置顶 + 小徽标 + 冰箱剩半颗白菜」，
    // 而不是被「家人已选」的置灰卡挡住效果。
    if (detail.id === DISH_IDS.bass) {
      return {
        ...summary,
        featuredDate: today,
        featuredToday: true,
        featuredNote: '冰箱剩半颗白菜',
      };
    }
    return summary;
  });
}

// ---------------------------------------------------------------- 点单

function orderItem(params: {
  id: string;
  orderId: string;
  requesterId: string;
  requesterName: string;
  dishId: string;
  dishName: string;
  quantity: number;
  remark: string | null;
  status: OrderItem['status'];
  createdAt: string;
  rejectReason?: string | null;
  decidedBy?: string | null;
  decidedAt?: string | null;
}): OrderItem {
  return {
    id: params.id,
    orderId: params.orderId,
    familyId: MOCK_FAMILY_ID,
    requesterId: params.requesterId,
    requesterName: params.requesterName,
    dishId: params.dishId,
    dishName: params.dishName,
    quantity: params.quantity,
    remark: params.remark,
    status: params.status,
    rejectReason: params.rejectReason ?? null,
    adjustment: null,
    decidedBy: params.decidedBy ?? null,
    decidedAt: params.decidedAt ?? null,
    createdAt: params.createdAt,
    updatedAt: params.createdAt,
  };
}

/**
 * 演示用的临时心愿菜：李慧希望今晚能喝到热汤。
 * 放在 OPEN 订单上，这样食客扫码进点餐页、大厨进厨房看板都能第一眼看到「心愿菜」区块。
 */
const ORDER_OPEN_WISH: OrderWish = {
  id: '88888888-8888-4888-8888-000000000001',
  requesterId: DINER_WIFE_ID,
  requesterName: '李慧',
  dishName: '玉米排骨汤',
  remark: '晚上降温想喝热汤',
  status: 'PENDING',
  replyNote: null,
  repliedBy: null,
  repliedAt: null,
  createdAt: iso(23, 17, 52),
};

export function createMockOrders(): MealOrder[] {
  const openItems: OrderItem[] = [
    orderItem({
      id: '44444444-4444-4444-8444-000000000001',
      orderId: ORDER_OPEN_ID,
      requesterId: DINER_WIFE_ID,
      requesterName: '李慧',
      dishId: DISH_IDS.ribs,
      dishName: '红烧排骨',
      // v1.4：一顿饭里每样菜只能选一次（后端 E4009），种子数据也不能出现 quantity: 2
      quantity: 1,
      remark: '少辣，小宝也吃',
      status: 'PENDING',
      createdAt: iso(23, 17, 20),
    }),
    orderItem({
      id: '44444444-4444-4444-8444-000000000002',
      orderId: ORDER_OPEN_ID,
      requesterId: DINER_KID_ID,
      requesterName: '王小宝',
      dishId: DISH_IDS.cola,
      dishName: '可乐鸡翅',
      quantity: 1,
      remark: '多放可乐',
      status: 'PENDING',
      createdAt: iso(23, 17, 46),
    }),
  ];

  // 初始预置订单里的每一道菜都必须属于初始大厨王建国（v1.1 单厨师制）：
  // 后端 O2 会强校验 dish.createdBy === activeChef，Mock 数据也不能有例外，
  // 否则「交接拦截」与「点餐页只显示当前厨师菜单」两条规则自相矛盾。
  const approvedItems: OrderItem[] = [
    orderItem({
      id: '44444444-4444-4444-8444-000000000011',
      orderId: ORDER_APPROVED_ID,
      requesterId: DINER_WIFE_ID,
      requesterName: '李慧',
      dishId: DISH_IDS.ribs,
      dishName: '红烧排骨',
      quantity: 1,
      remark: null,
      status: 'CONFIRMED',
      createdAt: iso(21, 9, 12),
      decidedBy: CHEF_ID,
      decidedAt: iso(21, 9, 30),
    }),
    orderItem({
      id: '44444444-4444-4444-8444-000000000012',
      orderId: ORDER_APPROVED_ID,
      requesterId: DINER_KID_ID,
      requesterName: '王小宝',
      dishId: DISH_IDS.bass,
      dishName: '清蒸鲈鱼',
      quantity: 1,
      remark: '不要姜丝',
      status: 'CONFIRMED',
      createdAt: iso(21, 9, 15),
      decidedBy: CHEF_ID,
      decidedAt: iso(21, 9, 30),
    }),
    orderItem({
      id: '44444444-4444-4444-8444-000000000013',
      orderId: ORDER_APPROVED_ID,
      requesterId: DINER_WIFE_ID,
      requesterName: '李慧',
      dishId: DISH_IDS.cola,
      dishName: '可乐鸡翅',
      quantity: 1,
      remark: '收汁多一点',
      status: 'CONFIRMED',
      createdAt: iso(21, 9, 19),
      decidedBy: CHEF_ID,
      decidedAt: iso(21, 9, 30),
    }),
  ];

  /**
   * v1.3 演示用已完结餐次（昨天晚餐）。
   * 不能动今天晚餐那单（OPEN，模块 2 的审批演示靠它），所以另开一单：
   * 食客可以在「我的订单」里直接体验「👍 好吃再做 / 💬 留反馈」，
   * 大厨也能在厨房看到已完成餐次的口碑沉淀。
   */
  const completedItems: OrderItem[] = [
    orderItem({
      id: '44444444-4444-4444-8444-000000000021',
      orderId: ORDER_COMPLETED_ID,
      requesterId: DINER_WIFE_ID,
      requesterName: '李慧',
      dishId: DISH_IDS.ribs,
      dishName: '红烧排骨',
      quantity: 1,
      remark: '多留点汤汁拌饭',
      status: 'CONFIRMED',
      createdAt: iso(22, 9, 12),
      decidedBy: CHEF_ID,
      decidedAt: iso(22, 9, 20),
    }),
    orderItem({
      id: '44444444-4444-4444-8444-000000000022',
      orderId: ORDER_COMPLETED_ID,
      requesterId: DINER_WIFE_ID,
      requesterName: '李慧',
      dishId: DISH_IDS.tomatoEgg,
      dishName: '番茄炒蛋',
      quantity: 1,
      remark: null,
      status: 'CONFIRMED',
      createdAt: iso(22, 9, 16),
      decidedBy: CHEF_ID,
      decidedAt: iso(22, 9, 20),
    }),
    orderItem({
      id: '44444444-4444-4444-8444-000000000023',
      orderId: ORDER_COMPLETED_ID,
      requesterId: DINER_KID_ID,
      requesterName: '王小宝',
      dishId: DISH_IDS.broccoli,
      dishName: '蒜蓉西兰花',
      quantity: 1,
      remark: '蒜末多放一点',
      status: 'CONFIRMED',
      createdAt: iso(22, 9, 18),
      decidedBy: CHEF_ID,
      decidedAt: iso(22, 9, 20),
    }),
  ];

  /**
   * v1.5 演示用「超过 15 天一直没人评」的餐次：
   * 一进来就能在「餐次记录」里看到系统自动补写的默认好评，而不是一片空白。
   */
  const oldCompletedItems: OrderItem[] = [
    orderItem({
      id: '44444444-4444-4444-8444-000000000031',
      orderId: ORDER_OLD_COMPLETED_ID,
      requesterId: DINER_WIFE_ID,
      requesterName: '李慧',
      dishId: DISH_IDS.tomatoSoup,
      dishName: '番茄蛋汤',
      quantity: 1,
      remark: null,
      status: 'CONFIRMED',
      createdAt: iso(3, 9, 12),
      decidedBy: CHEF_ID,
      decidedAt: iso(3, 9, 20),
    }),
  ];

  // 演示餐次按「此刻还能不能点」自动选位：任何时段打开 App 都有一单可追加、一单进行中。
  const openSlot = defaultMealSlot();
  const approvedSlot = shiftMealSlot(openSlot, 1);

  const seeded: MealOrder[] = [
    {
      id: ORDER_OPEN_ID,
      familyId: MOCK_FAMILY_ID,
      mealDate: openSlot.mealDate,
      mealType: openSlot.mealType,
      status: 'OPEN',
      note: '我 7 点到家，早点开火',
      // v1.2 用餐元数据：让「扫码进来看一眼」就能看到人数 / 开饭时间 / 口味标签的完整效果
      dinersCount: 3,
      expectedServeTime: '18:30',
      tasteTags: ['少辣', '不要香菜'],
      wishRequests: [ORDER_OPEN_WISH],
      chefUserId: CHEF_ID,
      chefNickname: '王建国',
      lockedBy: null,
      lockedByName: null,
      lockedAt: null,
      approvedAt: null,
      completedAt: null,
      cancelledBy: null,
      cancelledAt: null,
      cancelReason: null,
      version: 2,
      items: openItems,
      reviews: [],
      createdAt: iso(23, 17, 20),
      updatedAt: iso(23, 17, 46),
    },
    {
      id: ORDER_APPROVED_ID,
      familyId: MOCK_FAMILY_ID,
      mealDate: approvedSlot.mealDate,
      mealType: approvedSlot.mealType,
      status: 'APPROVED',
      note: '中午简单吃，鲈鱼是给小宝补的',
      // 已开火的历史餐次同样补上用餐元数据，方便详情页 / 厨房卡片统一渲染（不必判空）
      dinersCount: 3,
      expectedServeTime: '12:00',
      tasteTags: ['清淡'],
      wishRequests: [],
      chefUserId: CHEF_ID,
      chefNickname: '王建国',
      lockedBy: CHEF_ID,
      lockedByName: '王建国',
      lockedAt: iso(21, 9, 32),
      approvedAt: iso(21, 9, 35),
      completedAt: null,
      cancelledBy: null,
      cancelledAt: null,
      cancelReason: null,
      version: 5,
      items: approvedItems,
      reviews: [],
      createdAt: iso(21, 9, 12),
      updatedAt: iso(21, 9, 35),
    },
    {
      id: ORDER_COMPLETED_ID,
      familyId: MOCK_FAMILY_ID,
      mealDate: addDaysToCalendarDate(todayCalendarDate(), -1),
      mealType: 'DINNER',
      status: 'COMPLETED',
      note: '昨天这顿吃得干净，排骨汤汁都拌饭了',
      dinersCount: 3,
      expectedServeTime: '18:30',
      tasteTags: ['清淡'],
      wishRequests: [],
      chefUserId: CHEF_ID,
      chefNickname: '王建国',
      lockedBy: CHEF_ID,
      lockedByName: '王建国',
      lockedAt: iso(22, 9, 22),
      approvedAt: iso(22, 9, 25),
      completedAt: iso(22, 19, 40),
      cancelledBy: null,
      cancelledAt: null,
      cancelReason: null,
      version: 6,
      items: completedItems,
      // 排骨两人评了「优」、番茄炒蛋一条「良」；蒜蓉西兰花**没人评**
      // → 食客一进订单就能看到「待评价（剩 N 天默认好评）」并实际点一下三档按钮
      reviews: [
        toOrderDishReview(REVIEW_RIBS_LIKE_WIFE),
        toOrderDishReview(REVIEW_RIBS_LIKE_KID),
        toOrderDishReview(REVIEW_TOMATO_FEEDBACK),
      ],
      createdAt: iso(22, 9, 12),
      updatedAt: iso(22, 19, 40),
    },
    {
      id: ORDER_OLD_COMPLETED_ID,
      familyId: MOCK_FAMILY_ID,
      mealDate: addDaysToCalendarDate(todayCalendarDate(), -20),
      mealType: 'DINNER',
      status: 'COMPLETED',
      note: '这顿之后一直忙，没顾上评价',
      dinersCount: 3,
      expectedServeTime: '18:30',
      tasteTags: [],
      wishRequests: [],
      chefUserId: CHEF_ID,
      chefNickname: '王建国',
      lockedBy: CHEF_ID,
      lockedByName: '王建国',
      lockedAt: iso(3, 9, 22),
      approvedAt: iso(3, 9, 25),
      completedAt: iso(3, 19, 40),
      cancelledBy: null,
      cancelledAt: null,
      cancelReason: null,
      version: 3,
      items: oldCompletedItems,
      reviews: [
        autoDefaultOrderReview({
          id: '99999999-9999-4999-8999-000000000021',
          dishId: DISH_IDS.tomatoSoup,
          authorId: DINER_WIFE_ID,
          authorName: '李慧',
          createdAt: iso(3, 19, 40),
        }),
      ],
      createdAt: iso(3, 9, 12),
      updatedAt: iso(3, 19, 40),
    },
  ];

  // v1.8：演示订单的每一道菜都补上菜品封面图，食客三餐看板才能「图文并茂」而不是纯文字干列。
  // 这里统一后处理而不是逐条传参：orderItem() 有 10 多处调用，漏一个就少一张图。
  const coverById = new Map(
    createMockDishDetails().map((dish) => [dish.id, dish.thumbUrl ?? dish.coverUrl ?? null]),
  );
  return seeded.map((order) => ({
    ...order,
    items: order.items.map((item) => ({
      ...item,
      dishCoverUrl: item.dishCoverUrl ?? coverById.get(item.dishId) ?? null,
    })),
  }));
}

// ---------------------------------------------------------------- 站内通知（v2.0）

/**
 * v2.3 需求 1：种子订单里「已经点过菜」的食客，初始考勤必须是 DINING。
 *
 * 为什么必须由种子订单反推而不是手写一份名单：开单餐次是按「此刻还能不能点」
 * 动态选的（`defaultMealSlot()`），写死的日期一会儿就不对了。这里只缓存推导结果，
 * 且用「当前默认餐次的签名」做失效判断——跨过餐次后自动重算。
 */
let seedDiningMemo: { signature: string; bySlot: Map<string, Set<string>> } | null = null;

function buildSeedDiningMap(): Map<string, Set<string>> {
  const bySlot = new Map<string, Set<string>>();
  for (const order of createMockOrders()) {
    if (order.status === 'CANCELLED') {
      continue;
    }
    const key = `${order.mealDate}#${order.mealType}`;
    let diners = bySlot.get(key);
    if (!diners) {
      diners = new Set<string>();
      bySlot.set(key, diners);
    }
    // 只算「有效菜 / 有效心愿菜」：被驳回、被拒的心愿都不代表他真的会回来吃饭
    for (const item of order.items) {
      if (item.status !== 'REJECTED') {
        diners.add(item.requesterId);
      }
    }
    for (const wish of order.wishRequests ?? []) {
      if (wish.status !== 'DECLINED') {
        diners.add(wish.requesterId);
      }
    }
  }
  return bySlot;
}

/**
 * 种子订单里该餐次已经点过菜的食客 userId。
 * 出勤表初始化时用它兑现「已点菜的人一定在家」——否则一进 App 就是
 * 「李慧的排骨躺在拼单里、看板却还在问她本餐回不回家吃饭」的状态割裂。
 */
export function seedOrderedDinerIds(mealDate: string, mealType: MealType): readonly string[] {
  const slot = defaultMealSlot();
  const signature = `${slot.mealDate}#${slot.mealType}`;
  if (!seedDiningMemo || seedDiningMemo.signature !== signature) {
    seedDiningMemo = { signature, bySlot: buildSeedDiningMap() };
  }
  const diners = seedDiningMemo.bySlot.get(`${mealDate}#${mealType}`);
  return diners ? Array.from(diners) : [];
}

/**
 * 演示用通知种子（3 条家庭内 + 1 条跟家庭无关的跨家庭消息）。
 *
 * 设计意图：一进通知中心就要能同时看到「未读 / 已读 / 跨家庭」三种形态，
 * 否则用户无法判断红点到底代不代表列表，也就无法发现徽标对不上。
 * 时间全部相对 `now` 生成，今天 / 昨天 / 更早三个分组都能真实分出来。
 */
export function createMockNotifications(): Notification[] {
  const minutesAgo = (minutes: number): string =>
    new Date(Date.now() - minutes * 60 * 1000).toISOString();
  const orders = createMockOrders();
  const openOrder = orders.find((order) => order.status === 'OPEN') ?? null;
  const approvedOrder = orders.find((order) => order.status === 'APPROVED') ?? null;
  // P2-6：家庭名一律从家庭对象取，不在多处硬编码同一个字符串
  const homeFamilyName = createMockFamily().name;

  const row = (input: {
    id: string;
    type: NotificationType;
    title: string;
    body: string;
    orderId?: string | null;
    mealDate?: string | null;
    mealType?: MealType | null;
    familyId?: string;
    familyName?: string | null;
    minutes: number;
    read: boolean;
  }): Notification => ({
    id: input.id,
    familyId: input.familyId ?? MOCK_FAMILY_ID,
    familyName: input.familyName === undefined ? homeFamilyName : input.familyName,
    type: input.type,
    title: input.title,
    body: input.body,
    orderId: input.orderId ?? null,
    mealDate: input.mealDate ?? null,
    mealType: input.mealType ?? null,
    payload: {},
    readAt: input.read ? minutesAgo(Math.max(1, input.minutes - 5)) : null,
    createdAt: minutesAgo(input.minutes),
  });

  return [
    row({
      id: 'eeeeeeee-eeee-4eee-8eee-000000000001',
      type: 'ORDER_ATTENDANCE_WITHDRAWN',
      title: '李慧这顿不回家吃了',
      body: '从今天的这一餐撤掉了 1 道菜，人数已更新为 2 人。',
      orderId: openOrder?.id ?? null,
      mealDate: openOrder?.mealDate ?? todayCalendarDate(),
      mealType: openOrder?.mealType ?? 'DINNER',
      minutes: 12,
      read: false,
    }),
    row({
      id: 'eeeeeeee-eeee-4eee-8eee-000000000002',
      type: 'ORDER_APPROVED',
      title: '大厨已开火',
      body: '这一餐已经确认，做好会再通知你一声。',
      orderId: approvedOrder?.id ?? null,
      mealDate: approvedOrder?.mealDate ?? todayCalendarDate(),
      mealType: approvedOrder?.mealType ?? 'LUNCH',
      minutes: 150,
      read: true,
    }),
    row({
      id: 'eeeeeeee-eeee-4eee-8eee-000000000003',
      type: 'ORDER_WISH_REPLIED',
      title: '心愿菜有回复了',
      body: '大厨答应下次给你做「玉米排骨汤」。',
      orderId: openOrder?.id ?? null,
      mealDate: openOrder?.mealDate ?? todayCalendarDate(),
      mealType: openOrder?.mealType ?? 'DINNER',
      minutes: 60 * 26,
      read: true,
    }),
    row({
      id: 'eeeeeeee-eeee-4eee-8eee-000000000004',
      type: 'FAMILY_MEMBER_CHANGED',
      title: '外婆家来了新成员',
      body: '李慧 加入了外婆家，一起去看看成员列表吧。',
      // 跨家庭：行内必须显示家庭名，否则用户不知道这条消息属于哪个家
      familyId: '11111111-1111-4111-8111-000000000009',
      familyName: '外婆家',
      minutes: 60 * 24 * 4,
      read: false,
    }),
  ];
}

// ---------------------------------------------------------------- 买菜清单

/**
 * 已开火餐次的合并清单：直接跑一遍 buildShoppingList（与审批后生成的清单同一套规则），
 * 再补两个演示态——猪排骨已勾选、香菜是手动增补项。
 * 好处：Mock 数据与真实合并逻辑永远只有一份，不会各写一套。
 */
export function createMockShoppingList(): ShoppingListResponse {
  const approved = createMockOrders().find((order) => order.status === 'APPROVED');
  if (!approved) {
    return { orderId: '', groups: [], pantryItems: [] };
  }

  const generated = buildShoppingList({
    familyId: MOCK_FAMILY_ID,
    order: approved,
    dishDetails: createMockDishDetails(),
    updatedAt: iso(21, 9, 36),
  });

  const manualItem: ShoppingListItem = {
    id: '55555555-5555-4555-8555-000000000001',
    orderId: approved.id,
    familyId: MOCK_FAMILY_ID,
    nameNormalized: '香菜',
    displayName: '香菜',
    displayText: '1 小把',
    displayParts: [{ text: '1 小把', amount: 1, unit: '把' }],
    totalAmount: 1,
    unit: '把',
    unitGroup: 'FUZZY',
    category: 'AUXILIARY',
    isPantryStaple: false,
    inPantrySection: false,
    isManual: true,
    sources: [],
    isBought: false,
    updatedAt: iso(21, 9, 36),
  };

  const groups = generated.groups.map((group) => {
    // 演示「已经买过一项」：菜市场里最先买到的通常就是主料
    const items = group.items.map((item) =>
      item.nameNormalized === '猪排骨' ? { ...item, isBought: true } : item,
    );
    return group.category === 'AUXILIARY'
      ? { ...group, items: [...items, manualItem] }
      : { ...group, items };
  });

  if (!groups.some((group) => group.category === 'AUXILIARY')) {
    groups.push({ category: 'AUXILIARY', items: [manualItem] });
  }

  return { ...generated, groups };
}

export const MOCK_INVITE = {
  code: MOCK_INVITE_CODE,
  expiresAt: '2026-12-23T09:00:00.000+08:00',
  maxUses: 20,
  usedCount: 2,
} as const;

// ---------------------------------------------------------------- 餐次计划（v2.4）

/** 一条「未外出」的餐次设置：外出一律走这个空态，避免各处手写六个 null */
export function emptyMealSlotSetting(
  familyId: string,
  mealDate: string,
  mealType: MealType,
): MealSlotSetting {
  const stamp = new Date().toISOString();
  return {
    familyId,
    mealDate,
    mealType,
    dineOut: false,
    venueName: null,
    dineOutNote: null,
    guestCount: 0,
    dineOutSetBy: null,
    dineOutSetByName: null,
    dineOutSetAt: null,
    updatedAt: stamp,
  };
}

/**
 * 演示用的餐次计划种子。
 * 只种**昨天晚餐外出**一条：今天的三餐保持可点菜，用户想试 O23/O24 随时能点；
 * 而记录页往前翻一天就能看到真实的外出卡片（含地点 + 备注 + 补记入口）。
 */
export function createMockMealSlotSettings(): MealSlotSetting[] {
  const mealDate = addDaysToCalendarDate(todayCalendarDate(), -1);
  return [
    {
      familyId: MOCK_FAMILY_ID,
      mealDate,
      mealType: 'DINNER',
      dineOut: true,
      venueName: '海底捞（万象城店）',
      dineOutNote: '给妈妈补过生日，锅底点了鸳鸯',
      guestCount: 0,
      dineOutSetBy: CHEF_ID,
      dineOutSetByName: '王建国',
      dineOutSetAt: `${mealDate}T17:20:00.000+08:00`,
      updatedAt: `${mealDate}T17:20:00.000+08:00`,
    },
  ];
}

// ---------------------------------------------------------------- 盲盒推荐

export interface BlindboxPlan {
  dishIds: string[];
  dishNames: string[];
  /** 「三菜一汤 · 2荤 1素 1汤」这类说明（按实际摇出的配比如实展示） */
  summary: string;
  /** 本次实际生效的套餐档位（AUTO 会按人数解析成具体档位） */
  preset: BlindboxPreset;
}

/** 套餐档位 → 各分类目标数量 */
const PRESET_TARGETS: Record<
  Exclude<BlindboxPreset, 'AUTO'>,
  { meat: number; vegetable: number; soup: number }
> = {
  TWO_ONE: { meat: 1, vegetable: 1, soup: 1 },
  THREE_ONE: { meat: 2, vegetable: 1, soup: 1 },
  FOUR_ONE: { meat: 2, vegetable: 2, soup: 1 },
};

/**
 * 「按人数配」：1-2 人两菜一汤，3 人三菜一汤，4 人及以上四菜一汤。
 * 单独抽出来，BlindboxModal 也要用它把 AUTO 显示成具体档位。
 */
export function resolveBlindboxPreset(
  preset: BlindboxPreset,
  headcount: number,
): Exclude<BlindboxPreset, 'AUTO'> {
  if (preset !== 'AUTO') {
    return preset;
  }
  if (headcount <= 2) {
    return 'TWO_ONE';
  }
  return headcount >= 4 ? 'FOUR_ONE' : 'THREE_ONE';
}

/** 用 seed 做确定性洗牌：同一次「摇」内各分类顺序一致，换 seed 就换一批牌 */
function seededShuffle<T>(items: T[], seed: number): T[] {
  const arr = [...items];
  let state = Math.floor(Math.abs(seed) * 2 ** 31) >>> 0 || 1;
  const next = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    const a = arr[i] as T;
    const b = arr[j] as T;
    arr[i] = b;
    arr[j] = a;
  }
  return arr;
}

/**
 * 盲盒（P10-2）：只从「拿手菜」里摇。
 *
 * v1.2 升级为「几菜一汤」套餐一键摇：
 *  - 按套餐配比从 MEAT / VEGETABLE / SOUP 分类里优先挑；
 *  - `excludeDishIds`（家人已点的菜）优先避开，防撞菜；
 *  - 某分类菜不足（没录汤 / 只有 3 道菜）时从其余拿手菜补足，
 *    并在 summary 里如实写清实际配比，绝不出错、不空盘。
 */
export function rollBlindbox(
  dishes: DishSummary[],
  headcount: number,
  preference: BlindboxPreference,
  seed = Math.random(),
  options: { preset?: BlindboxPreset; excludeDishIds?: string[]; maxDishes?: number } = {},
): BlindboxPlan {
  const cookable = dishes.filter((dish) => dish.status === 'CAN_COOK');
  const excluded = new Set(options.excludeDishIds ?? []);
  const resolved = resolveBlindboxPreset(options.preset ?? 'AUTO', headcount);
  const target = PRESET_TARGETS[resolved];

  // 口味微调：多肉多要一道荤、清爽少要一道荤（至少 1 道，不然就不成席了）
  let meatTarget = target.meat;
  if (preference === 'MEAT_HEAVY') {
    meatTarget += 1;
  } else if (preference === 'LIGHT') {
    meatTarget = Math.max(1, meatTarget - 1);
  }
  // v2.3：剩余点菜名额不够时先砍套餐道数——摇出一桌子菜却被上限拦住，比少两道更难受
  const desiredTotal =
    typeof options.maxDishes === 'number'
      ? Math.max(0, Math.min(meatTarget + target.vegetable + target.soup, Math.floor(options.maxDishes)))
      : meatTarget + target.vegetable + target.soup;

  // 未点过的菜排在前面：这是「防撞菜」的实现方式——不硬排除，只是优先级更低
  const byCategory = (category: DishSummary['category']): DishSummary[] => {
    const pool = cookable.filter((dish) => dish.category === category);
    const fresh = seededShuffle(
      pool.filter((dish) => !excluded.has(dish.id)),
      seed,
    );
    const used = seededShuffle(
      pool.filter((dish) => excluded.has(dish.id)),
      seed,
    );
    return [...fresh, ...used];
  };

  const chosen: DishSummary[] = [];
  const chosenIds = new Set<string>();

  const take = (pool: DishSummary[], count: number) => {
    for (const dish of pool) {
      if (count <= 0) {
        return;
      }
      if (chosenIds.has(dish.id)) {
        continue;
      }
      chosen.push(dish);
      chosenIds.add(dish.id);
      count -= 1;
    }
  };

  take(byCategory('MEAT'), meatTarget);
  take(byCategory('VEGETABLE'), target.vegetable);
  take(byCategory('SOUP'), target.soup);

  // v2.3：套餐道数可能大于本餐剩余名额，先按「荤 → 素 → 汤」的顺序砍到上限
  if (chosen.length > desiredTotal) {
    chosen.splice(desiredTotal);
    chosenIds.clear();
    for (const dish of chosen) {
      chosenIds.add(dish.id);
    }
  }

  // 优雅降级：某个分类不够（例如大厨没录汤）就从其余拿手菜里补，
  // 优先补未点过的，避免摇出来一桌全是家人已经点过的菜。
  if (chosen.length < Math.min(desiredTotal, cookable.length)) {
    const rest = [
      ...seededShuffle(
        cookable.filter((dish) => !excluded.has(dish.id)),
        seed,
      ),
      ...seededShuffle(
        cookable.filter((dish) => excluded.has(dish.id)),
        seed,
      ),
    ];
    take(rest, Math.min(desiredTotal, cookable.length) - chosen.length);
  }

  const meatTotal = chosen.filter((dish) => dish.category === 'MEAT').length;
  const vegTotal = chosen.filter((dish) => dish.category === 'VEGETABLE').length;
  const soupTotal = chosen.filter((dish) => dish.category === 'SOUP').length;

  const parts: string[] = [];
  if (meatTotal > 0) {
    parts.push(`${meatTotal}荤`);
  }
  if (vegTotal > 0) {
    parts.push(`${vegTotal}素`);
  }
  if (soupTotal > 0) {
    parts.push(`${soupTotal}汤`);
  }
  // 荤素汤之外还有主食/甜品/其他：别让配比说明与实际道数对不上
  const otherTotal = chosen.length - meatTotal - vegTotal - soupTotal;
  if (otherTotal > 0) {
    parts.push(`${otherTotal}道其他`);
  }

  const presetLabel = BLINDBOX_PRESET_LABELS[resolved];
  const short =
    soupTotal < target.soup ||
    meatTotal < meatTarget ||
    vegTotal < target.vegetable ||
    chosen.length < desiredTotal;

  return {
    dishIds: chosen.map((dish) => dish.id),
    dishNames: chosen.map((dish) => dish.name),
    preset: resolved,
    summary: short
      ? `${presetLabel} · 当前大厨有 ${cookable.length} 道拿手菜，已配齐 ${parts.join(' ')}`
      : `${presetLabel} · ${parts.join(' ')}`,
  };
}

export const MOCK_COPY = {
  emptyMenuTitle: '大厨还没上传菜单',
  emptyMenuBody: '催一催 TA，把拿手菜放进来，今晚就不用再问了。',
  emptyOrdersTitle: '还没有点过菜',
  emptyOrdersBody: `挑几道想吃的，提交后大厨会在「厨房」里看到。`,
  emptyShoppingTitle: '清单已买齐',
  emptyShoppingBody: '今天的菜都到齐了，可以开火了。',
  offlineTitle: '菜谱正在路上…',
  offlineBody: '网络不太好，正在重试。已经有菜单还能继续看。',
  orderStatusHint: ORDER_STATUS_LABELS,
  mealTypeHint: MEAL_TYPE_LABELS,
} as const;

// ---------------------------------------------------------------- 餐桌实拍（v2.4 Wave B）

/**
 * 演示用餐桌实拍图（内联 data URI，约 5KB PNG）。
 *
 * 为什么不写外链：Mock 模式要能在断网 / 内网 / 模拟器里都看到真实的相册效果，
 * 外链一挂就是一片裂图；仓库里也没有现成的本地图片资源。`data:image/png;base64,`
 * 在 iOS / Android / Web 三端 `<Image>` 都直接支持，是这里唯一「零依赖且必不裂」的形态。
 */
const MOCK_MEAL_PHOTO_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAeAAAAFoCAMAAAC46dgSAAAAeFBMVEX//fb69uz28OL17+Hy7N7x6dju6dvv59bu6Nru59jt59rs5NPp4dLp3sfo3cbn3MXm28Xl28Tk2sPj2MLi18Hg1sDe1L7ly6Hc0rzb0bzYzrnVy7fSybXQxrPPxbLNxLHLwq+csJHJii2jelDlZ1KWbkZfflq5OyY0imldAAAUYElEQVR42u3daXdiuREGYC6TzoQE78sx3qDdPfD//2Ha3E1LSSpJpauFqk85pzEe8+Qtqe7G6gdX07VaczVdDMzAXAzMxcBcDMyVApgHCR6TuLhFczEwFwNzMTAXA3PxmMRjEhe3aC4G5mJgLgbmYmAuHpN4TOLiFs3FwFwMzMXAXAzMxWMSF49J3KK5GJiLgbkYmIuBuXhM4uIxiVs0FwNzMTAXA3MxMBePSVw8JnGL5mJgrssEvuJKXfmA+bOvAHnFvG0Th45J/IkvXkuOSfxpV5PiFfu2Lbxi37aFV8zbNvGKfdsWXrFv28IrHo/aHpdWHOC2I7xi37aFV+zbtjADMzD71izMwK0D84TU9qy04gC3HeEV+7YtzMAMzMAMzFU/MH+kdQqveEhqe1DiBLeeYAZmYAZmYC4G5mJgLh6TuHhM4gRzi2ZgBmZgLgbmYmAuHpO4eEziBHOLLrB+MXDbvr9+MXDTvHHCDFyBLwO3zRslzGNS48I8JjUuzC2agRl42fqHVJiBi/P9h1SYgYvjpRVmYLCuzbWAbw7gyxiTrn0qGS+pMI9JAbTJmBMIc4sWcLdwLYhML3zZwFZXvW6+KykzA9PibkPqZqgkyOTCFwoM267gsinfUBtTC18i8DXO1SltRC5J+NLGpOswWiPzzY2BuRTgyxqTYm1B5dtbGLkM4Qtq0WS4OvKtgBxPTCp8KcDkuoDxLZUxpfBFAKfB1ZBvwSAz8FK8q3QlEt8SEBMKNw+cXlcyvhONwzs1nXDbY9J2KV4xxrBxLuGWx6QldeUYi8ZhxGTA7bbo5Xkl4rtIYirhVoHz8FISEwm3CZyP10W8uHCTwFl5Z+L7+944kJiBS+XViW+DiEmEmxuTiuAlIqYQbm1MKoV3Ir4HiZcTbqtFb0vynUMcTMzA5cZXDrFI7NOn44UbAi6PFyD2DXG0cDvAFL4bqKiEBWKPEMcKtwIcx7vBFAmx0qfLAS58TAr3lQw7qOKVz/91D2CIkwu3MSaF8TpgzdBhxA+BxHHCTbToEF8vW105XPh+WeEGgP3bc5itphzQpsEQMzCpb6xuqPEg/BAQ4hjh6oGDeDuKCiJ+FEK8iHDtwF6+hLpBxmfhRzDEyYQrH5N8fKl1BWMf4acQ4XDgusckD980vL7EvfAj1KYTCVfdovG+yXRnYz/hB303nUa4ZmC0b2JeL+Kz8Bzi5MIVA2N9F+D1IQ4VvjhgpO9CvB7EvfDT2KYTC1cLjPftlqsA4Xtpq0UvXOuYhPPdLOuLDfH3f/yz1KbTCVc6JqF8F+dFEw/CT57CIcB1tmisrxfNaa7kfXo54SqB6X1Pei0tfJtGuFZgNC+G7ASX8qqvvoiIv4Gftc00/TJcIzDaF5XLk61UXawxVvjZV9gF/KsBYESD/vZ1o7l9pxd/fZELb9MI1z8moXxxbE7e4bVfemGI0cKPD8pOi1C4vjHJ6btx+k7CJ0xBvprwcSyPEPfAqjDxRqu6Fo3wxbFhfU9fXy7ho1yJhWFgk3BtwM4GjfT9Fj7RAB/1QgpvKYXbAHb7nqjr68sufDzGCb8oOy3iZbg+4FJ8B+HjMVL4Ja1wXcDL+7qAj0dyYa8m7RSuakxyNegEvg7g4zFSeCsKp1iGqxqTyvL9I3w8UgjvXp5BYZImXVOLdgQ4ha8d+HiMF96Owk9phCsCvk7t+/u7QoF//qlQ4d3YpHvh8zFLquMdFQEnbtC/xwoC/vkTEMYdtRSFvzdatBGuBzhxgH//BoWRwD9/hgt/A+8MG6144XqAF/OVhGmAg4Rpzg1XMybZA2w+QPkbWlntvuLLccA/f8LCuBMPf/6y191OWYapzv7XMiYFNmi473oAn7wCHB7hV0OEo5t0LS3aEWCEm4cvMsI+wJ0rwq+JmnQlwGEN2hjLDMAdokmLwlRNmoEdwCf0FGyZhHER3mmzEsEtaXUAU/jahG3AJ8xhLASwj7B01uHigY0X2C0IDB/okIFtwmfgV71Jx0e4ijHJFeAOp/Y7DPiEOtEA+qKBpwi/+O6znMI1jEk0AfaIsPuAdNcdMdV5RngH7bOuFshwVuDr3MAacdelAX4dI/xIuM+qANjhSwB8cr0OuBrL27fkCOcEvl4C+OR+GeJqyjjgN2WfhY0whXBG4LPv1t/XE/iEelVnvhoaA2wR3k4RfvE92kEhnBs4IMA+Y5L5hL/N2t8XE+Gd/6hEAZxvTLICm24iDAL2rQBge4TfxH2WzyocPyuVmmAr8Cmtr1O48wZWIzytwldXiTOcD9jtmw/45O2LEh4j/OAR4VjhOoFPiX2twl0wcI4IZwO+jgI+Jfa1CHdhwG/QKnydXjgjsNO3Q0w/iEufaYVDbgyPi3CccL3APhe20wl3wcCmCF8FCq9xwrnGpOu0wNo5BCLhLhJYjvBNTIR/4GalXAm2AgNPSoq+L4UixKEP7+iBiSO8xkU4E/A1Crgjve0ocimOeDrLn7/0XYqw5zYLFF7jhPMBuzt0ILDxWqvAduDxILyVK8LiEWmPHg0Jr3HCDEwnbAV+j+rRtQEjO3RHfF+oc+xKJaz16DnCwd83vMYJZwO+wQB3xPf9ug+cpAPWI3znE2FNeI0TzjImXRcH7DgwRgkcuM3ShAcX17CUJcEJgb++QoRdh7apgN+UHh0DvMZFOBfwDWaPFSBcJrC5R+P30arwGiecA/i6NGD32UdK4OAeLQuvccIFAksPdKf1NQhTATt69Htkj5aF1zjh0oG75oC1Ht0c8NkXDdwVAXyKB/54B4913IQKr3HCGcakywWWenTIIiwKiziWWan8BHetAUs92hdYEF6jMlwBcJccGHGJFwHwB8EiXANw73vRwLvwRdhbOBfwrQdwl/xAh/saPhrg99hJ2F+4CuAuOfDJdY0mGXDfo5/DF2GH8LrGBHsIO4At72W/RpMY+CUVcAFjUhAwkXD4VQQUwB9EwOZZqYSzSYOvL3CHfWhwFcC7F+9bhTEZLuJYdChwh30opcs3KzDBoQ6LcN3Ag8x0laNx0HF9XU6X7rIsG/An3S6rVeBOvU65NmCyRdhDuEBgozBwpwF4sNH1jWbLd2h6YLRwRcDgvULws3TACTj8KgKSKzqIga+wLXrhMWn0vbvz7dGGu/3gp2FBRzgyAv/5W/cm4LgIF/cIh2Bg4/26hsed6Qew8gJ/UgOvEfHN0KJDgS133BufZ6ccngy/EKijAxbmpFjg9T/rkoHvvYCtz8xwP7DwFBfhlMD34cDrWoF1YcdTb7yBO+M8nezepL24CO+iB+G2gJ2P9z2hnrpj/D/MEncXXh6wR492PqDbC9g2bsX42jfR2YBzjUkewIhH7J8wj1Vyj1s1ARf6vUkoYEWYEti+G0/jmzfBdQGbvuYG9UxZ9248xpeBQ4GPCOAj5pmy7t14jC8Dq8APSGEssHvccT5FNoLX6cvAyYERD/oO92VgEmDjF1XR+Erv07UBnG9MenjECecB7ih9D/tLHJOwEUZ9E5m/L/yFV8cgXQTwxR2LdvRoQRgFE+QLC3cdqa8D+K5x4K03sOeBKAOwqdVjHlnoHWABmPB8cAXAj6gIpwA27sYDgZ0B3u8vBBi9y/KLcLAvkXAEcOg1WVUAP1FFODOwwzcr8NL3JjEwEXChY5IHsIdw6BaLaJvl+P7gCZjuzoY6WjRdhMsFHn31Kek5bgwuH5gwwqe8wNgA091dWDKw0qMphAPOI9l8j9S+h/2BfgluDLiL89V/3OKbAFhbgi8I+DlWOPALY82+xwS+0hJMsscqdkxSd1l2YLcw7rr1Iyx8jAe2+c4degZ+JdpjFTsmjc/JGoGdEd50YZe7Yq+1iwPeuAOsL8FRz8kqvkWPEb5D9WjzeUOv2xISAq/cwNYj0YG+5QNPizBeuNMk0Led5PVVl2CCPVYdwOdF2AFsuoYWdRtZlxbY6qt3aMLDHOUDC4uwM8Ib24eMu6soCfAGE2Bbh45YggsG1hbh522UcIe65ySH79yhTVNw+BJc7pgELMLuJm0X7hC3JNADb1ANWggw3QV3RY9JwCLsirBbWEbuuq5LDuz2nbbQ+pAUvwSX3KKvxkV4ivCLAxgl7KhlfY0BjvjepKqAlR5djHAK3znAhB26FuChR79s0wtTAiN8J+BP+UQDUYcuGvhKPif83aMLEab2dXXo2+AOXTywPCg9v+xcwEsIE/muRN9PaIsVPSQVPSYJEb6fI1yAcApfc4DvowJc8pgE7qPPwA7hVVphkuOTaoP+VLdYNHvowls0tM3a4YQ3yYSJ4qsswEqAqbZYpQODPfrVDZyuTVO1Z6FB6wEm7NBVACvbrJzCiXzhAFN06NKBjRF2Cic45tHR8QoN+nypTqotVj3AWoQXEdbOK6fwdQV4GeA8Y5K2zRoijBYmIPa+OtbPF7kCBwOXPSYZI4wTXp4YxWvyTRHg4lv0uM06n3EQIowUXi0rjOJVfcXb+qUAj+cZ2gY2RdhDeFNUfDXfpAGuBVhfhdHCSxEjeSVfYIelr8AXAKxss4YIv2GFlyDG8kK+coMWAhy/xaoHWI2wn3BqYjSv7AvvsIAALwCca0zSbxU+R/jcpN88hM/Em2S6SF6777TDir4puKYxCVyFxybtI5yI2IdX9+0XYHiHRbEC19Ci1QiL+yw/4Z54Q62L5gV94R0WWYCrALZF2E+Y1NhT1+WbJsDVAE8RVvZZvbA/8YZE15dX8f0cG/QbtMMiCXAdwOCoNDZpb+F4Y39dwPcw+0oNmnBEqg34Rozw3KTf3r2FZ+RNmO3G99fJvLqv3qDv4kekSsYkbZ9FIzwbI5Xnl/v/Ks3XugCT7bAqGZPgox3CMtwLBxBLyiZo6RVBv2OL9IV2WLHAdbRocJ8lLMPvEcKasqmC3x3y/Zx84QWYKsBVAVuFI4kt0JHvqfL6+V4MsNqkxWWYUJi+AN/D6CtuoMcFmLZBVwRsatLTMvz+/lEescYL+AILMFmDrg8YIbwti1f13SN9FwbOPCZpwg+wcFEh1nndvg/EvrWMSdI+S16Gp42WILwtN77jCSTBd95gjQsw1Q6rqhYNNWl5o/UtXArx1hBf4QTh7DtssBI06LqA4WVYF85PbOM1+D6n8a0P2LjR0oW3WXk9fOEN1gUCz8I9sFk4IzHIO5z9tfvK5xhofCsDVpv0JDzvtN4G4c88xBZedfs87q8UX9IGXdWY5CmcgxjmleO7rG9NYxK8DI87LVm4D/FIvF1SF+bV2rMwH80DEvUCXF+LtgprC/Ef4v1SxAZdIL7q8pvUtz5gs/AOFl4ixls7r8l3l963QuBxGbZmWGjTAvE2qS7Me+h5gfYM5/eG1rdG4HmjJe+0YOHvEO+nTk2NvLXoTrxqfFXfaX91S+9bJbBTeGrTM/GfIje26g68e4l3as+L+VY3JpmFx0MeQIhH4sOWDHlr19V41fiOhzdS+1Y3JqkbrV54PvOgtekxxJ/DscLtNlZZeoeDiXc8MqnEd2rP4vkFyZcYuMoWPQvfqMJymwaIDyqyB7Pyc4fDwZVeiFdoz4LvTRrfWoHRwlKf/tyPOZa6tUsaeunBojtNRmp3zuBbLTAkPG21DCHuUzwbH0BlZx0OCF2ZV4mvNB6l9a0XGBCWQuwgPozGPswHa00rgJVXjO8CvhUDi8LKZloNsU48xXgvEgW5atsqkFeLr7J9TuVb6ZhkEO7b9LSbNhBbjYMK1gV4hd2zvH1O5lvpmOQWFkIME583Qft9rLLwDsN7mnjl+C7lW3OL1oSHNj3stdSVWCYeY/y5nxZkX+Xph0ZdIbwir7L69rurvj2n9yUHziE8bbWgEOvEsvFeyjHKWXv98D6yrs6rxVfcXuX1LRZYEpZ20yjivlcLyDqeqQ4K7qTr4hV3z8l96wc2CI8hFvq0yXhGBrJsK+HnPiy6cnce2/NCvg0AD8JKmwb7tEIsGJ+RP0U2hGz/PwTcQRfifdF4pfaczBcP/ONHiYOSLjyF+EEIsU4MGA/Kn4IiUNK/Sj8t6+q8w+wLxTedL1oNn+DlI6y1aaBPA8SjsaL8oVqq2dVpP6Z3erPzivFdoD17BNijRWcUlkMsbrYGYrOxgixBi6W/7N2mK/KOm6vl4uvhWzqwJiyGeCIWYgwZQ8rWEn9U1R3CK/Aa4pvSNxFwFmF/4tlYQsY4K69/03TL4PXwrQBYERb69EysdGrRWFPWrMF/F99A1J16s8Tbd+fFfJMB5xVWQqwTm41NzC5aQBfmVeJbjq/PmJRlVNJC7CaejVVkKzTw2ldJ1827THyvvMT8Epwrw2qIJWK7MajsLvENQF2Zd8H4XvmBVQKshVgglmI8G0vIHszyj+0U3Sm8Gu9C8U0NnE/YTSwag8g2aeCVM66om5nX09cfOL+wTjx36tG4Rx6UIWZ77QTbEXfUHXszxFuebwBwqcRjjCfjAXlU3vnQDrYTbq8rhLcS3jDgjMIysbijHozlHE/Ik7JBWvznFxVXyO6gK+6cF+QN8PUdk/JOSzCxFOPJWECelBVopYRXPT9r0f3WBcK7JO9VCFVQgssIMUQs5VhClp1NJf/A05OeXZi30PiGtugyiRXjEVlR1rHBf3+acRXdqnhjgEsjVo0lZAOzjXbC1XQr4o0DLuHAx0isG0/IIrNZWnpN/2Mirqq7IG8cUCxwxvpLrX/p9W+x/tPXf6Ea/k16PfB+2u8s/lOqGBhprDJL2BqqkbZK3eAxqZz621D/oyvTr6jjA6o7wWCKTTmOKOB31PLx1A8MG/+VEvevij6bJoBhYgJk+G2r+mQaATYRBzOb366yz6UZYDuyB7PtTSr8TJoCdhhbpd0/WOcHUvuY5DE5RVW1n0ZrCUYH2aOq/iQaBSZibuAzaBo4CrmRv7954ADmpv7yCwHGSLf5B18a8MVVg2MS1wWMSVzcohmYi4G5GJiLgbl4TOLiMYmLWzQDczEwFwNzMTAXj0lcPCZxcYu++Po/qMAayn4XfhgAAAAASUVORK5CYII=';

/**
 * 演示餐桌实拍：昨天晚餐（也就是被标成「海底捞外出」的那一顿）。
 *
 * 为什么放昨天：用户打开「记录」往左划一天，立刻能看到完整的餐桌相册
 * （缩略图横条 + 大图查看 + 配文），不用先自己拍一张才能验证这套交互。
 * 外出餐次按契约不能关联菜品（dishId = null），正好演示「无菜品标签」的形态。
 */
export function createMockMealPhotos(): MealPhoto[] {
  const mealDate = addDaysToCalendarDate(todayCalendarDate(), -1);
  return [
    {
      id: '55555555-5555-4555-8555-000000000001',
      familyId: MOCK_FAMILY_ID,
      mealDate,
      mealType: 'DINNER',
      dishId: null,
      dishName: null,
      uploaderId: DINER_WIFE_ID,
      uploaderNickname: '李慧',
      caption: '给妈妈补过生日，鸳鸯锅先下虾滑',
      coverUrl: MOCK_MEAL_PHOTO_DATA_URI,
      thumbUrl: MOCK_MEAL_PHOTO_DATA_URI,
      originalUrl: MOCK_MEAL_PHOTO_DATA_URI,
      createdAt: `${mealDate}T19:12:00.000+08:00`,
    },
  ];
}
