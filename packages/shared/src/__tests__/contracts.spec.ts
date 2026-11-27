import { describe, expect, it } from 'vitest';
import {
  API_ROUTES,
  ATTENDANCE_STATUS_LABELS,
  AUTO_REVIEW_DAYS,
  BLINDBOX_PRESET_LABELS,
  BulkDineOutRequestSchema,
  CancelOrderRequestSchema,
  ChefHandoverRequestSchema,
  CreateChefHandoverRequestSchema,
  CreateCookingReviewRequestSchema,
  CreateDishRequestSchema,
  CreateMealPhotoRequestSchema,
  CreateOrAppendOrderRequestSchema,
  DEFAULT_DISH_MEAL_TYPES,
  DIETARY_AVOID_TAGS,
  DishListQuerySchema,
  DishMealTypesSchema,
  LONG_TERM_AWAY_DAYS,
  MEAL_SLOT_LIMITS,
  MealPhotoListQuerySchema,
  MealSlotSettingsQuerySchema,
  NOTIFICATION_TYPE_LABELS,
  SetDishFeaturedRequestSchema,
  UpdateDietaryProfileRequestSchema,
  UpdateMealSlotSettingRequestSchema,
  aggregateDietaryAlerts,
  computeHouseholdDishCap,
  dishMatchesMealType,
  enqueueShoppingSync,
  formatErrandCarryText,
  isDifferentRegion,
  isFeaturedToday,
  isLongTermAwayFromChef,
  isTerminalShoppingSyncError,
  mealSlotKey,
  normalizeDishMealTypes,
  resolveNextOpenMealSlot,
  ERROR_CODES,
  ERROR_HTTP_STATUS,
  ERROR_MESSAGES,
  FastApproveOrderRequestSchema,
  JoinFamilyRequestSchema,
  KITCHEN_TIMER_PRESET_MINUTES,
  MEAL_CUTOFF_TIMES,
  MEAL_DEFAULT_ANCHOR_TIMES,
  MEAL_TYPES,
  MealAttendanceListResponseSchema,
  OrderItemDecisionRequestSchema,
  OrderItemInputSchema,
  OrderQuerySchema,
  QUICK_FEEDBACK_TAGS,
  QUICK_SERVE_TIMES_BY_MEAL,
  QUICK_TASTE_TAGS,
  REVIEW_RATING_LABELS,
  REVIEW_RATINGS,
  RegisterRequestSchema,
  ReplyOrderWishRequestSchema,
  SetMealAttendanceRequestSchema,
  ToggleShoppingItemRequestSchema,
  UpdateOrderItemRequestSchema,
  WS_EVENTS,
  WsChefHandoverChangedPayloadSchema,
  WsMealAttendanceUpdatedPayloadSchema,
  WsOrderCancelledPayloadSchema,
  WsOrderCompletedPayloadSchema,
  WsOrderReviewAddedPayloadSchema,
  WsOrderSubmittedPayloadSchema,
  WsOrderWishRepliedPayloadSchema,
} from '../index';

describe('@eatzy/shared contracts', () => {
  it('defines matching messages and HTTP statuses for every error code', () => {
    const codes = Object.values(ERROR_CODES);
    expect(codes.length).toBe(56);
    for (const code of codes) {
      expect(ERROR_MESSAGES[code]).toBeTruthy();
      expect(ERROR_HTTP_STATUS[code]).toBeGreaterThanOrEqual(400);
    }
  });

  it('validates registration and trims/normalizes join invite codes', () => {
    const reg = RegisterRequestSchema.parse({
      email: ' chef@example.com ',
      password: 'password123',
      nickname: '王大厨',
    });
    expect(reg.email).toBe('chef@example.com');

    const join = JoinFamilyRequestSchema.parse({ code: ' ab12cd34 ' });
    expect(join.code).toBe('AB12CD34');

    expect(() => JoinFamilyRequestSchema.parse({ code: 'SHORT' })).toThrow();
  });

  it('enforces reject reason and adjustment payload on order item decisions', () => {
    expect(() =>
      OrderItemDecisionRequestSchema.parse({ action: 'REJECT' }),
    ).toThrow(/驳回菜品时必须填写理由/);

    const validReject = OrderItemDecisionRequestSchema.parse({
      action: 'REJECT',
      reason: '今天排骨卖完了',
    });
    expect(validReject.action).toBe('REJECT');

    expect(() =>
      OrderItemDecisionRequestSchema.parse({ action: 'ADJUST' }),
    ).toThrow(/微调操作需要提供调整内容/);

    const validConfirm = OrderItemDecisionRequestSchema.parse({
      action: 'CONFIRM',
    });
    expect(validConfirm.action).toBe('CONFIRM');
  });

  it('validates dish creation with structured ingredients and external links', () => {
    const dish = CreateDishRequestSchema.parse({
      name: '红烧排骨',
      category: 'MEAT',
      status: 'CAN_COOK',
      prepTimeMinutes: 35,
      externalLinks: [
        {
          platform: 'BILIBILI',
          title: '家庭版红烧排骨',
          url: 'https://www.bilibili.com/video/BV1xx411c7mD',
        },
      ],
      ingredients: [
        { displayName: '猪肋排', amount: 500, unit: 'g', category: 'MAIN' },
        {
          displayName: '生抽',
          amount: 2,
          unit: '勺',
          category: 'SEASONING',
          isPantryStaple: true,
        },
      ],
    });
    expect(dish.ingredients).toHaveLength(2);
    expect(dish.ingredients[1]?.isPantryStaple).toBe(true);
  });

  it('validates meal order submission and API route builders', () => {
    const order = CreateOrAppendOrderRequestSchema.parse({
      mealDate: '2026-11-24',
      mealType: 'DINNER',
      note: '少辣',
      items: [
        {
          dishId: '11111111-1111-4111-8111-111111111111',
          quantity: 1,
          remark: '不要香菜',
        },
      ],
    });
    expect(order.items[0]?.quantity).toBe(1);

    expect(API_ROUTES.orders.shoppingList('f1', 'o1')).toBe(
      '/v1/families/f1/orders/o1/shopping-list',
    );
    expect(WS_EVENTS.ORDER_APPROVED).toBe('order.approved');

    const wsPayload = WsOrderSubmittedPayloadSchema.parse({
      familyId: '11111111-1111-4111-8111-111111111111',
      orderId: '22222222-2222-4222-8222-222222222222',
      mealDate: '2026-11-24',
      mealType: 'DINNER',
      requesterName: '老婆',
      count: 2,
    });
    expect(wsPayload.count).toBe(2);
  });

  it('validates v1.1 single-chef handover, dish scope, and cancel order contracts', () => {
    const query = DishListQuerySchema.parse({});
    expect(query.scope).toBe('CHEF_MENU');

    const createReq = CreateChefHandoverRequestSchema.parse({
      targetUserId: '33333333-3333-4333-8333-333333333333',
      direction: 'CHEF_INVITE',
      message: ' 今天你来做红烧肉吧 ',
    });
    expect(createReq.message).toBe('今天你来做红烧肉吧');

    const handover = ChefHandoverRequestSchema.parse({
      id: '44444444-4444-4444-8444-444444444444',
      familyId: '11111111-1111-4111-8111-111111111111',
      direction: 'DINER_APPLY',
      status: 'PENDING',
      initiatorId: '33333333-3333-4333-8333-333333333333',
      initiatorNickname: '李慧',
      targetId: '22222222-2222-4222-8222-222222222222',
      targetNickname: '王建国',
      message: null,
      respondedBy: null,
      respondedAt: null,
      expiresAt: '2026-11-25T12:00:00.000Z',
      createdAt: '2026-11-24T12:00:00.000Z',
    });
    expect(handover.status).toBe('PENDING');

    expect(API_ROUTES.handovers.accept('f1', 'h1')).toBe(
      '/v1/families/f1/chef-handovers/h1/accept',
    );
    expect(API_ROUTES.orders.cancel('f1', 'o1')).toBe(
      '/v1/families/f1/orders/o1/cancel',
    );

    const cancelBody = CancelOrderRequestSchema.parse({ reason: ' 改去外面吃了 ' });
    expect(cancelBody.reason).toBe('改去外面吃了');

    const wsHandover = WsChefHandoverChangedPayloadSchema.parse({
      familyId: '11111111-1111-4111-8111-111111111111',
      requestId: '44444444-4444-4444-8444-444444444444',
      direction: 'CHEF_INVITE',
      status: 'ACCEPTED',
      initiatorId: '22222222-2222-4222-8222-222222222222',
      initiatorName: '王建国',
      targetId: '33333333-3333-4333-8333-333333333333',
      targetName: '李慧',
      currentChefUserId: '33333333-3333-4333-8333-333333333333',
    });
    expect(wsHandover.status).toBe('ACCEPTED');
    expect(WS_EVENTS.CHEF_HANDOVER_CHANGED).toBe('chef.handover.changed');

    const wsCancel = WsOrderCancelledPayloadSchema.parse({
      familyId: '11111111-1111-4111-8111-111111111111',
      orderId: '55555555-5555-4555-8555-555555555555',
      byName: '王建国',
      reason: '换大厨前先取消',
    });
    expect(wsCancel.byName).toBe('王建国');
  });

  it('validates v1.2 dining metadata, wish-only orders, and wish reply contracts', () => {
    // 空 items 且空 wishes 拒绝
    expect(() =>
      CreateOrAppendOrderRequestSchema.parse({
        mealDate: '2026-11-24',
        mealType: 'DINNER',
        items: [],
      }),
    ).toThrow(/请至少选择一道菜或填写一条心愿菜/);

    // 仅提交临时心愿菜 + 人数/开饭时间/口味标签允许通过
    const wishOnly = CreateOrAppendOrderRequestSchema.parse({
      mealDate: '2026-11-24',
      mealType: 'DINNER',
      dinersCount: 4,
      expectedServeTime: '18:30',
      tasteTags: ['少辣', '不要香菜'],
      items: [],
      wishes: [{ dishName: ' 玉米排骨汤 ', remark: '想喝热汤' }],
    });
    expect(wishOnly.dinersCount).toBe(4);
    expect(wishOnly.expectedServeTime).toBe('18:30');
    expect(wishOnly.wishes?.[0]?.dishName).toBe('玉米排骨汤');
    expect(QUICK_TASTE_TAGS).toContain('少辣');
    expect(BLINDBOX_PRESET_LABELS.THREE_ONE).toBe('三菜一汤');

    // 非法时间格式拒绝
    expect(() =>
      CreateOrAppendOrderRequestSchema.parse({
        mealDate: '2026-11-24',
        mealType: 'DINNER',
        expectedServeTime: '25:99',
        items: [],
        wishes: [{ dishName: '排骨汤' }],
      }),
    ).toThrow(/HH:mm/);

    const reply = ReplyOrderWishRequestSchema.parse({
      status: 'ACCEPTED',
      replyNote: '今晚就煲',
    });
    expect(reply.status).toBe('ACCEPTED');
    expect(API_ROUTES.orders.wishReply('f1', 'o1', 'w1')).toBe(
      '/v1/families/f1/orders/o1/wishes/w1/reply',
    );
    expect(WS_EVENTS.ORDER_WISH_REPLIED).toBe('order.wish.replied');

    const wsReply = WsOrderWishRepliedPayloadSchema.parse({
      familyId: '11111111-1111-4111-8111-111111111111',
      orderId: '22222222-2222-4222-8222-222222222222',
      wishId: '33333333-3333-4333-8333-333333333333',
      dishName: '玉米排骨汤',
      status: 'ACCEPTED',
      byChefName: '王建国',
      replyNote: '今晚就煲',
    });
    expect(wsReply.dishName).toBe('玉米排骨汤');
  });

  it('validates v1.3 fast-approve, pantry toggle, and diner praise review contracts', () => {
    expect(API_ROUTES.orders.fastApprove('f1', 'o1')).toBe(
      '/v1/families/f1/orders/o1/fast-approve',
    );
    const fastBody = FastApproveOrderRequestSchema.parse({
      acceptPendingWishes: true,
    });
    expect(fastBody.acceptPendingWishes).toBe(true);

    const pantryToggle = ToggleShoppingItemRequestSchema.parse({
      isPantryStaple: false,
    });
    expect(pantryToggle.isPantryStaple).toBe(false);
    expect(() => ToggleShoppingItemRequestSchema.parse({})).toThrow(
      /至少需要更新/,
    );

    const likeOnly = CreateCookingReviewRequestSchema.parse({
      dishId: '11111111-1111-4111-8111-111111111111',
      reaction: 'LIKE',
    });
    expect(likeOnly.reaction).toBe('LIKE');

    expect(() =>
      CreateCookingReviewRequestSchema.parse({
        dishId: '11111111-1111-4111-8111-111111111111',
        content: '   ',
      }),
    ).toThrow(/请输入评价或复盘内容/);

    expect(KITCHEN_TIMER_PRESET_MINUTES).toContain(15);
    expect(QUICK_FEEDBACK_TAGS).toContain('超下饭');

    const wsReview = WsOrderReviewAddedPayloadSchema.parse({
      familyId: '11111111-1111-4111-8111-111111111111',
      orderId: '22222222-2222-4222-8222-222222222222',
      dishId: '33333333-3333-4333-8333-333333333333',
      dishName: '红烧排骨',
      authorName: '李慧',
      reaction: 'LIKE',
    });
    expect(wsReview.reaction).toBe('LIKE');
  });

  it('validates v1.4 single-dish-per-meal constraint, E4009, and meal serve-time presets', () => {
    expect(ERROR_CODES.ORDER_DISH_ALREADY_SELECTED).toBe('E4009');
    expect(ERROR_HTTP_STATUS.E4009).toBe(409);

    expect(() =>
      OrderItemInputSchema.parse({
        dishId: '11111111-1111-4111-8111-111111111111',
        quantity: 2,
      }),
    ).toThrow(/只能选一次/);

    expect(() =>
      UpdateOrderItemRequestSchema.parse({ quantity: 2 }),
    ).toThrow(/只能选一次/);

    expect(() =>
      CreateOrAppendOrderRequestSchema.parse({
        mealDate: '2026-11-24',
        mealType: 'LUNCH',
        items: [
          { dishId: '11111111-1111-4111-8111-111111111111', quantity: 1 },
          { dishId: '11111111-1111-4111-8111-111111111111', quantity: 1 },
        ],
      }),
    ).toThrow(/只能选一次/);

    for (const mealType of MEAL_TYPES) {
      expect(QUICK_SERVE_TIMES_BY_MEAL[mealType].length).toBeGreaterThanOrEqual(4);
      expect(MEAL_DEFAULT_ANCHOR_TIMES[mealType]).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
    }
  });

  it('validates v1.5 3-tier dish ratings, date-range order queries, meal cutoffs, and completion WS', () => {
    expect(ERROR_CODES.ORDER_ITEM_ALREADY_RATED).toBe('E4010');
    expect(ERROR_HTTP_STATUS.E4010).toBe(409);
    expect(AUTO_REVIEW_DAYS).toBe(15);
    expect(REVIEW_RATINGS).toEqual(['EXCELLENT', 'GOOD', 'AVERAGE']);
    for (const rating of REVIEW_RATINGS) {
      expect(REVIEW_RATING_LABELS[rating]).toBeTruthy();
    }
    for (const mealType of MEAL_TYPES) {
      expect(MEAL_CUTOFF_TIMES[mealType]).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
    }

    const ratedOnly = CreateCookingReviewRequestSchema.parse({
      dishId: '11111111-1111-4111-8111-111111111111',
      rating: 'GOOD',
    });
    expect(ratedOnly.rating).toBe('GOOD');

    const query = OrderQuerySchema.parse({
      fromDate: '2026-11-18',
      toDate: '2026-11-24',
      includeActive: 'true',
    });
    expect(query.fromDate).toBe('2026-11-18');
    expect(query.includeActive).toBe(true);

    const wsCompleted = WsOrderCompletedPayloadSchema.parse({
      familyId: '11111111-1111-4111-8111-111111111111',
      orderId: '22222222-2222-4222-8222-222222222222',
      mealDate: '2026-11-24',
      mealType: 'DINNER',
      chefName: '王建国',
      dishCount: 3,
    });
    expect(wsCompleted.dishCount).toBe(3);
  });

  it('validates v1.8 meal attendance RSVP, E4011, and attendance WS contracts', () => {
    expect(ERROR_CODES.ORDER_DINER_NOT_ATTENDING).toBe('E4011');
    expect(ERROR_HTTP_STATUS.E4011).toBe(400);
    expect(ATTENDANCE_STATUS_LABELS.DINING).toBe('回家吃饭');
    expect(API_ROUTES.orders.attendance('f1')).toBe('/v1/families/f1/meal-attendance');
    expect(WS_EVENTS.MEAL_ATTENDANCE_UPDATED).toBe('meal.attendance.updated');

    const req = SetMealAttendanceRequestSchema.parse({
      mealDate: '2026-11-25',
      mealType: 'DINNER',
      status: 'DINING',
    });
    expect(req.status).toBe('DINING');

    const listRes = MealAttendanceListResponseSchema.parse({
      date: '2026-11-25',
      slots: [
        {
          mealDate: '2026-11-25',
          mealType: 'DINNER',
          diningCount: 2,
          myStatus: 'DINING',
          members: [
            {
              userId: '11111111-1111-4111-8111-111111111111',
              nickname: '王建国',
              avatarUrl: null,
              role: 'CHEF',
              status: 'DINING',
              updatedAt: null,
            },
            {
              userId: '22222222-2222-4222-8222-222222222222',
              nickname: '李慧',
              avatarUrl: null,
              role: 'DINER',
              status: 'DINING',
              updatedAt: '2026-11-25T10:00:00.000Z',
            },
          ],
        },
      ],
    });
    expect(listRes.slots[0]?.diningCount).toBe(2);

    const wsAtt = WsMealAttendanceUpdatedPayloadSchema.parse({
      familyId: '11111111-1111-4111-8111-111111111111',
      mealDate: '2026-11-25',
      mealType: 'DINNER',
      userId: '22222222-2222-4222-8222-222222222222',
      userName: '李慧',
      status: 'DINING',
      diningCount: 2,
    });
    expect(wsAtt.diningCount).toBe(2);
  });

  it('validates v2.2 dish mealTypes defaults, dedupe, ordering, and query filter', () => {
    expect(DEFAULT_DISH_MEAL_TYPES).toEqual(['LUNCH', 'DINNER']);

    const defaultDish = CreateDishRequestSchema.parse({ name: '番茄炒蛋' });
    expect(defaultDish.mealTypes).toEqual(['LUNCH', 'DINNER']);

    const breakfastDish = CreateDishRequestSchema.parse({
      name: '皮蛋瘦肉粥',
      mealTypes: ['BREAKFAST'],
    });
    expect(breakfastDish.mealTypes).toEqual(['BREAKFAST']);

    const deduped = DishMealTypesSchema.parse(['DINNER', 'BREAKFAST', 'DINNER']);
    expect(deduped).toEqual(['BREAKFAST', 'DINNER']);

    expect(() => DishMealTypesSchema.parse([])).toThrow(/至少选择一个适用餐次/);

    expect(normalizeDishMealTypes(undefined)).toEqual(['LUNCH', 'DINNER']);
    expect(dishMatchesMealType(undefined, 'BREAKFAST')).toBe(false);
    expect(dishMatchesMealType(undefined, 'LUNCH')).toBe(true);
    expect(dishMatchesMealType(undefined, 'DINNER')).toBe(true);
    expect(dishMatchesMealType(['BREAKFAST'], 'BREAKFAST')).toBe(true);
    expect(dishMatchesMealType(['BREAKFAST'], 'DINNER')).toBe(false);

    const query = DishListQuerySchema.parse({ scope: 'CHEF_MENU', mealType: 'BREAKFAST' });
    expect(query.mealType).toBe('BREAKFAST');
  });

  it('validates v2.3 region detection, long-term away threshold, and household dish cap', () => {
    expect(LONG_TERM_AWAY_DAYS).toBe(7);
    expect(ERROR_CODES.ORDER_DISH_LIMIT_EXCEEDED).toBe('E4016');
    expect(ERROR_CODES.MEAL_ATTENDANCE_AWAY_ONLY_DINING).toBe('E4017');

    // 本地/空地区不误判异地
    expect(isDifferentRegion(null, '沈阳市')).toBe(false);
    expect(isDifferentRegion('LOCAL', '沈阳市')).toBe(false);
    expect(isDifferentRegion('沈阳市', '沈阳市')).toBe(false);
    expect(isDifferentRegion('上海市', '沈阳市')).toBe(true);

    // 7 天长期异地阈值
    const now = Date.parse('2026-11-27T12:00:00.000Z');
    expect(
      isLongTermAwayFromChef({
        isAwayFromChef: true,
        awaySince: '2026-11-21T12:00:00.000Z', // 6 天
        nowMs: now,
      }),
    ).toBe(false);
    expect(
      isLongTermAwayFromChef({
        isAwayFromChef: true,
        awaySince: '2026-11-20T12:00:00.000Z', // 整 7 天
        nowMs: now,
      }),
    ).toBe(true);

    // 4 人家庭 1 人长期异地 → 常住 3 人，上限 3 道；该异地成员点「我回家吃」→ 动态 +1 变 4 道
    const baseCap = computeHouseholdDishCap([
      { userId: 'u1', role: 'CHEF', status: 'DINING', isLongTermAway: false },
      { userId: 'u2', role: 'DINER', status: 'DINING', isLongTermAway: false },
      { userId: 'u3', role: 'DINER', status: 'UNCONFIRMED', isLongTermAway: false },
      { userId: 'u4', role: 'DINER', status: 'UNCONFIRMED', isLongTermAway: true },
    ]);
    expect(baseCap).toEqual({
      residentCount: 3,
      returningAwayCount: 0,
      guestCount: 0,
      dishLimit: 3,
    });

    const reunionCap = computeHouseholdDishCap([
      { userId: 'u1', role: 'CHEF', status: 'DINING', isLongTermAway: false },
      { userId: 'u2', role: 'DINER', status: 'DINING', isLongTermAway: false },
      { userId: 'u3', role: 'DINER', status: 'UNCONFIRMED', isLongTermAway: false },
      { userId: 'u4', role: 'DINER', status: 'DINING', isLongTermAway: true },
    ]);
    expect(reunionCap).toEqual({
      residentCount: 3,
      returningAwayCount: 1,
      guestCount: 0,
      dishLimit: 4,
    });
  });

  it('validates v2.4 dine-out, guests, featured dishes, dietary alerts, errand text, sync queue, and meal photos', () => {
    // 路由与通知/错误码
    expect(API_ROUTES.auth.dietary).toBe('/v1/auth/me/dietary');
    expect(API_ROUTES.dishes.featured('f1', 'd1')).toBe('/v1/families/f1/dishes/d1/featured');
    expect(API_ROUTES.mealSlots.settings('f1')).toBe('/v1/families/f1/meal-slot-settings');
    expect(API_ROUTES.mealSlots.bulkDineOut('f1')).toBe(
      '/v1/families/f1/meal-slot-settings/bulk-dine-out',
    );
    expect(API_ROUTES.mealSlots.photos('f1')).toBe('/v1/families/f1/meal-photos');
    expect(WS_EVENTS.MEAL_SLOT_SETTINGS_UPDATED).toBe('meal.slot.settings.updated');
    expect(WS_EVENTS.MEAL_PHOTO_ADDED).toBe('meal.photo.added');
    expect(NOTIFICATION_TYPE_LABELS.ORDER_DINE_OUT_SET).toBe('本餐外出');
    expect(ERROR_CODES.ORDER_SLOT_DINE_OUT).toBe('E4018');
    expect(ERROR_CODES.MEAL_PHOTO_DISH_INVALID).toBe('E4027');
    expect(MEAL_SLOT_LIMITS.mealPhotosPerSlot).toBe(6);

    // 今日有客 +N 上限计算
    const guestCap = computeHouseholdDishCap(
      [
        { userId: 'u1', role: 'CHEF', status: 'DINING', isLongTermAway: false },
        { userId: 'u2', role: 'DINER', status: 'DINING', isLongTermAway: false },
      ],
      { guestCount: 3 },
    );
    expect(guestCap).toEqual({
      residentCount: 2,
      returningAwayCount: 0,
      guestCount: 3,
      dishLimit: 5,
    });

    // 今日推荐跨 0 点失效与槽位键
    expect(mealSlotKey('2026-11-27', 'DINNER')).toBe('2026-11-27:DINNER');
    expect(isFeaturedToday('2026-11-27', '2026-11-27')).toBe(true);
    expect(isFeaturedToday('2026-11-26', '2026-11-27')).toBe(false);
    expect(isFeaturedToday(null, '2026-11-27')).toBe(false);

    // 照这顿点：自动跳过已过截单和外出/不可用餐次
    expect(
      resolveNextOpenMealSlot({
        today: '2026-11-27',
        minutes: 12 * 60, // 12:00（早餐已过，午餐未过）
        isUnavailable: (d, t) => d === '2026-11-27' && t === 'LUNCH',
      }),
    ).toEqual({ mealDate: '2026-11-27', mealType: 'DINNER' });
    expect(
      resolveNextOpenMealSlot({
        today: '2026-11-27',
        minutes: 22 * 60, // 22:00（今天全部已过截单）
      }),
    ).toEqual({ mealDate: '2026-11-28', mealType: 'BREAKFAST' });

    // 家庭忌口自动汇总（仅 DINING 参与，按固定词表顺序去重）
    expect(DIETARY_AVOID_TAGS).toContain('不吃香菜');
    const alerts = aggregateDietaryAlerts([
      { status: 'DINING', dietaryAvoidTags: ['不吃辣', '不吃香菜'], dietaryNote: '少放糖' },
      { status: 'DINING', dietaryAvoidTags: ['不吃香菜'], dietaryNote: '少放糖' },
      { status: 'NOT_DINING', dietaryAvoidTags: ['海鲜过敏'], dietaryNote: '不计入' },
    ]);
    expect(alerts).toEqual({
      tags: ['不吃香菜', '不吃辣'],
      notes: ['少放糖'],
      hasAlerts: true,
    });
    expect(aggregateDietaryAlerts([{ status: 'DINING' }]).hasAlerts).toBe(false);

    // 顺路带菜文案与截断
    expect(formatErrandCarryText([])).toBe('');
    expect(
      formatErrandCarryText([
        { name: '大葱', displayText: '1 根' },
        { name: '嫩豆腐', displayText: '1 盒' },
        { name: '大葱', displayText: '1 根' },
      ]),
    ).toBe('回家顺路带一下：大葱 1 根、嫩豆腐 1 盒');
    expect(
      formatErrandCarryText(
        Array.from({ length: 12 }, (_, idx) => ({ name: `菜${idx + 1}` })),
      ),
    ).toContain('等 12 样');

    // 离线买菜队列合并去重与终态判定
    let q = enqueueShoppingSync([], {
      familyId: 'f1',
      orderId: 'o1',
      itemId: 'i1',
      isBought: true,
      updatedAt: 100,
    });
    q = enqueueShoppingSync(q, {
      familyId: 'f1',
      orderId: 'o1',
      itemId: 'i1',
      isBought: false,
      updatedAt: 200,
    });
    expect(q).toHaveLength(1);
    expect(q[0]?.isBought).toBe(false);
    expect(isTerminalShoppingSyncError(ERROR_CODES.ORDER_SLOT_CLOSED)).toBe(true);
    expect(isTerminalShoppingSyncError(ERROR_CODES.INTERNAL_ERROR)).toBe(false);
    expect(isTerminalShoppingSyncError(null, 404)).toBe(true);

    // 请求 Schema 校验
    expect(() =>
      UpdateMealSlotSettingRequestSchema.parse({
        mealDate: '2026-11-27',
        mealType: 'DINNER',
      }),
    ).toThrow(/至少修改一项/);
    expect(
      BulkDineOutRequestSchema.parse({
        mealDate: '2026-11-27',
        venueName: ' 海底捞 ',
      }).venueName,
    ).toBe('海底捞');
    expect(
      UpdateDietaryProfileRequestSchema.parse({
        dietaryAvoidTags: ['不吃香菜'],
        dietaryNote: ' 少盐 ',
      }).dietaryNote,
    ).toBe('少盐');
    expect(
      SetDishFeaturedRequestSchema.parse({ featured: true, featuredNote: ' 剩半颗白菜 ' })
        .featuredNote,
    ).toBe('剩半颗白菜');
    expect(() => MealSlotSettingsQuerySchema.parse({})).toThrow(/date 或 fromDate/);
    expect(() => MealPhotoListQuerySchema.parse({})).toThrow(/mealDate 或 fromDate/);
    expect(
      CreateMealPhotoRequestSchema.parse({
        mealDate: '2026-11-27',
        mealType: 'DINNER',
        caption: ' 红烧肉出锅 ',
      }).caption,
    ).toBe('红烧肉出锅');
  });
});
