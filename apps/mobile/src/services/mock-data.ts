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
  CookingReviewItem,
  DishDetail,
  DishIngredient,
  DishSummary,
  ExternalLink,
  Family,
  FamilyMember,
  MealType,
  MealOrder,
  OrderItem,
  ShoppingListResponse,
  ShoppingListItem,
  TokenPair,
  UserProfile,
} from '@eatzy/shared';
import { MEAL_TYPE_LABELS, ORDER_STATUS_LABELS } from '@eatzy/shared';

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

/** 三位演示成员的 userId：Mock 单机体验靠它切换登录身份（v1.1 WP-M3） */
export const MOCK_MEMBER_IDS = {
  chef: CHEF_ID,
  wife: DINER_WIFE_ID,
  kid: DINER_KID_ID,
} as const;

const DEMO_EMAIL: Record<string, string> = {
  [CHEF_ID]: MOCK_DEMO_ACCOUNT.email,
  [DINER_WIFE_ID]: 'demo+lihui@eatzy.app',
  [DINER_KID_ID]: 'demo+wangxiaobao@eatzy.app',
};

const MEMBER_CHEF_ID = '66666666-6666-4666-8666-000000000001';
const MEMBER_WIFE_ID = '66666666-6666-4666-8666-000000000002';
const MEMBER_KID_ID = '66666666-6666-4666-8666-000000000003';

const ORDER_OPEN_ID = '33333333-3333-4333-8333-000000000001';
const ORDER_APPROVED_ID = '33333333-3333-4333-8333-000000000002';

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

export function defaultMealSlot(): { mealDate: string; mealType: MealType } {
  const hour = new Date().getHours();
  const mealType: MealType = hour < 10 ? 'BREAKFAST' : hour < 15 ? 'LUNCH' : 'DINNER';
  return { mealDate: todayCalendarDate(), mealType };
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
    },
  ];
}

export function createMockFamily(): Family {
  return {
    id: MOCK_FAMILY_ID,
    name: '王家小馆',
    createdBy: CHEF_ID,
    role: 'CHEF',
    memberCount: 3,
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
    memberCount: 3,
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
};

const REVIEW_RIBS: CookingReviewItem = {
  id: '99999999-9999-4999-8999-000000000001',
  dishId: DISH_IDS.ribs,
  orderId: ORDER_APPROVED_ID,
  authorId: CHEF_ID,
  authorName: '王建国',
  content: '这次糖色刚好，排骨收得亮。冰糖下锅后一直小火，闻到焦糖香就下排骨。',
  createdAt: iso(21, 12, 40),
};

const REVIEW_TOMATO: CookingReviewItem = {
  id: '99999999-9999-4999-8999-000000000002',
  dishId: DISH_IDS.tomatoEgg,
  orderId: ORDER_APPROVED_ID,
  authorId: CHEF_ID,
  authorName: '王建国',
  content: '番茄先炒出沙再回鸡蛋，汤汁才挂得住饭。小宝说这次比上次好吃。',
  createdAt: iso(21, 12, 35),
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
      status: 'CAN_COOK',
      prepTimeMinutes: 32,
      myNotes:
        '糖色是关键：冰糖小火 80 秒就够，炒过头发苦。排骨冷水下锅焯，水开后撇净浮沫再捞，别用热水冲。',
      externalLinks: [BILIBILI_LINK],
      sourceType: 'MANUAL',
      successCookCount: 12,
      createdBy: CHEF_ID,
      createdAt: iso(1, 10),
      updatedAt: iso(21, 13),
      ingredients: [
        ingredient(DISH_IDS.ribs, '猪排骨', 600, 'g', 'MAIN', false, 'WEIGHT'),
        ingredient(DISH_IDS.ribs, '冰糖', 30, 'g', 'SEASONING', true, 'WEIGHT'),
        ingredient(DISH_IDS.ribs, '生抽', 2, '勺', 'SEASONING', true, 'SPOON'),
        ingredient(DISH_IDS.ribs, '料酒', 1, '勺', 'SEASONING', true, 'SPOON'),
        ingredient(DISH_IDS.ribs, '姜', 3, '片', 'AUXILIARY', false, 'COUNT'),
        ingredient(DISH_IDS.ribs, '八角', 2, '颗', 'SEASONING', true, 'COUNT'),
      ],
      recentReviews: [REVIEW_RIBS],
    },
    {
      id: DISH_IDS.tomatoEgg,
      familyId: MOCK_FAMILY_ID,
      name: '番茄炒蛋',
      coverUrl: null,
      thumbUrl: null,
      category: 'VEGETABLE',
      status: 'CAN_COOK',
      prepTimeMinutes: 10,
      myNotes: '番茄先去皮；鸡蛋炒到七成熟就盛出，回锅只要 20 秒，久了就老。',
      externalLinks: [],
      sourceType: 'MANUAL',
      successCookCount: 26,
      createdBy: CHEF_ID,
      createdAt: iso(1, 10),
      updatedAt: iso(21, 13),
      ingredients: [
        ingredient(DISH_IDS.tomatoEgg, '番茄', 2, '个', 'MAIN', false, 'COUNT'),
        ingredient(DISH_IDS.tomatoEgg, '鸡蛋', 150, 'g', 'MAIN', false, 'WEIGHT'),
        ingredient(DISH_IDS.tomatoEgg, '小葱', 1, '根', 'AUXILIARY', false, 'COUNT'),
        ingredient(DISH_IDS.tomatoEgg, '白糖', 5, 'g', 'SEASONING', true, 'WEIGHT'),
        ingredient(DISH_IDS.tomatoEgg, '盐', null, '适量', 'SEASONING', true, 'FUZZY'),
      ],
      recentReviews: [REVIEW_TOMATO],
    },
    {
      id: DISH_IDS.tomatoSoup,
      familyId: MOCK_FAMILY_ID,
      name: '番茄蛋花汤',
      coverUrl: null,
      thumbUrl: null,
      category: 'SOUP',
      status: 'CAN_COOK',
      prepTimeMinutes: 12,
      myNotes: '蛋液沿锅边细线淋进去，水微沸就关火，蛋花才散得开、不发柴。',
      externalLinks: [],
      sourceType: 'MANUAL',
      successCookCount: 9,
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
      status: 'CAN_COOK',
      prepTimeMinutes: 25,
      myNotes: '水开后再上锅，8 分钟关火虚蒸 2 分钟。鱼眼鼓出来、脊背能轻松挑开就是熟了。',
      externalLinks: [XIACHUFANG_LINK],
      sourceType: 'MANUAL',
      successCookCount: 7,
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
      status: 'CAN_COOK',
      prepTimeMinutes: 18,
      myNotes: '四季豆必须煸到起虎皮、完全断生，半生的四季豆不能吃。',
      externalLinks: [],
      sourceType: 'MANUAL',
      successCookCount: 4,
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
  ];
  // 属主在 DISH_OWNERS 里集中定义：改归属只改一张表，不用翻 8 个菜品对象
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
  return createMockDishDetails().map(toDishSummary);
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

export function createMockOrders(): MealOrder[] {
  const openItems: OrderItem[] = [
    orderItem({
      id: '44444444-4444-4444-8444-000000000001',
      orderId: ORDER_OPEN_ID,
      requesterId: DINER_WIFE_ID,
      requesterName: '李慧',
      dishId: DISH_IDS.ribs,
      dishName: '红烧排骨',
      quantity: 2,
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
      dishId: DISH_IDS.bass,
      dishName: '清蒸鲈鱼',
      quantity: 1,
      remark: '鱼买大一点的',
      status: 'CONFIRMED',
      createdAt: iso(21, 9, 16),
      decidedBy: CHEF_ID,
      decidedAt: iso(21, 9, 30),
    }),
    orderItem({
      id: '44444444-4444-4444-8444-000000000014',
      orderId: ORDER_APPROVED_ID,
      requesterId: DINER_KID_ID,
      requesterName: '王小宝',
      dishId: DISH_IDS.cola,
      dishName: '可乐鸡翅',
      quantity: 1,
      remark: null,
      status: 'CONFIRMED',
      createdAt: iso(21, 9, 18),
      decidedBy: CHEF_ID,
      decidedAt: iso(21, 9, 30),
    }),
    orderItem({
      id: '44444444-4444-4444-8444-000000000015',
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
    orderItem({
      id: '44444444-4444-4444-8444-000000000016',
      orderId: ORDER_APPROVED_ID,
      requesterId: DINER_KID_ID,
      requesterName: '王小宝',
      dishId: DISH_IDS.ribs,
      dishName: '红烧排骨',
      quantity: 1,
      remark: null,
      status: 'CONFIRMED',
      createdAt: iso(21, 9, 20),
      decidedBy: CHEF_ID,
      decidedAt: iso(21, 9, 30),
    }),
  ];

  return [
    {
      id: ORDER_OPEN_ID,
      familyId: MOCK_FAMILY_ID,
      mealDate: todayCalendarDate(),
      mealType: 'DINNER',
      status: 'OPEN',
      note: '我 7 点到家，早点开火',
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
      createdAt: iso(23, 17, 20),
      updatedAt: iso(23, 17, 46),
    },
    {
      id: ORDER_APPROVED_ID,
      familyId: MOCK_FAMILY_ID,
      mealDate: todayCalendarDate(),
      mealType: 'LUNCH',
      status: 'APPROVED',
      note: '中午简单吃，鲈鱼是给小宝补的',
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
      createdAt: iso(21, 9, 12),
      updatedAt: iso(21, 9, 35),
    },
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

// ---------------------------------------------------------------- 盲盒推荐

export interface BlindboxPlan {
  dishIds: string[];
  dishNames: string[];
  /** 「3 个人 · 2 荤 1 素 1 汤」这类说明 */
  summary: string;
}

/**
 * 盲盒（P10-2）：只从「拿手菜」里摇，按人数与荤素偏好配 2-4 道。
 * 纯函数，方便 Wave 3 直接接「换一批」按钮。
 */
export function rollBlindbox(
  dishes: DishSummary[],
  headcount: number,
  preference: BlindboxPreference,
  seed = Math.random(),
): BlindboxPlan {
  const cookable = dishes.filter((dish) => dish.status === 'CAN_COOK');
  const meatPool = cookable.filter((dish) => dish.category === 'MEAT');
  const vegPool = cookable.filter((dish) => dish.category === 'VEGETABLE');
  const soupPool = cookable.filter((dish) => dish.category === 'SOUP');
  const staplePool = cookable.filter((dish) => dish.category === 'STAPLE');

  const pick = (pool: DishSummary[], count: number): DishSummary[] => {
    if (pool.length === 0 || count <= 0) {
      return [];
    }
    // 用 seed 做确定性起点，避免每帧重排导致的抖动
    const start = Math.floor(seed * pool.length) % pool.length;
    const picked: DishSummary[] = [];
    for (let i = 0; i < count && i < pool.length; i += 1) {
      const dish = pool[(start + i) % pool.length];
      if (dish && !picked.includes(dish)) {
        picked.push(dish);
      }
    }
    return picked;
  };

  const meatCount = preference === 'MEAT_HEAVY' ? 2 : preference === 'LIGHT' ? 1 : 2;
  const vegCount = preference === 'MEAT_HEAVY' ? 1 : 2;
  const soupCount = headcount >= 3 ? 1 : 0;
  const stapleCount = headcount >= 4 ? 1 : 0;

  const chosen = [
    ...pick(meatPool, meatCount),
    ...pick(vegPool, vegCount),
    ...pick(soupPool, soupCount),
    ...pick(staplePool, stapleCount),
  ].slice(0, 4);

  const veggieTotal = chosen.filter((dish) => dish.category === 'VEGETABLE').length;
  const meatTotal = chosen.filter((dish) => dish.category === 'MEAT').length;
  const soupTotal = chosen.filter((dish) => dish.category === 'SOUP').length;

  const parts = [`${headcount} 个人`];
  if (meatTotal > 0) {
    parts.push(`${meatTotal} 荤`);
  }
  if (veggieTotal > 0) {
    parts.push(`${veggieTotal} 素`);
  }
  if (soupTotal > 0) {
    parts.push(`${soupTotal} 汤`);
  }

  return {
    dishIds: chosen.map((dish) => dish.id),
    dishNames: chosen.map((dish) => dish.name),
    summary: parts.join(' · '),
  };
}

/** 菜库空态下要看得懂的一句话（供 P10 / P30 复用） */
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