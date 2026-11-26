import { describe, expect, it } from 'vitest';
import {
  API_ROUTES,
  ERROR_CODES,
  ERROR_HTTP_STATUS,
  ERROR_MESSAGES,
  MEAL_SERVE_WINDOWS,
  MarkAllNotificationsReadResponseSchema,
  MarkNotificationReadResponseSchema,
  MealOrderSchema,
  MealSlotAttendanceSchema,
  NOTIFICATION_TYPES,
  NOTIFICATION_TYPE_LABELS,
  NotificationListQuerySchema,
  NotificationListResponseSchema,
  NotificationSchema,
  SetMealAttendanceResponseSchema,
  SetServeTimeRequestSchema,
  SetServeTimeResponseSchema,
  WS_EVENTS,
  WsNotificationCreatedPayloadSchema,
  WsOrderAttendanceWithdrawnPayloadSchema,
  ceilToStep,
  computeServeTimePlan,
  isServeTimeWithinMealWindow,
  toLogicalMinutes,
} from '../index';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const U3 = '33333333-3333-4333-8333-333333333333';
const F1 = '44444444-4444-4444-8444-444444444444';
const O1 = '55555555-5555-4555-8555-555555555555';
const N1 = '66666666-6666-4666-8666-666666666666';

describe('v2.0 serve-time consensus algorithm', () => {
  it('handles 0 participants cleanly', () => {
    const plan = computeServeTimePlan('DINNER', []);
    expect(plan).toEqual({
      suggestedServeTime: null,
      earliest: null,
      latest: null,
      spreadMinutes: null,
      alignment: 'NONE',
      lateArrivals: [],
      participants: [],
    });
  });

  it('rounds single participant up to 15-min boundary', () => {
    const plan = computeServeTimePlan('DINNER', [
      { userId: U1, nickname: '小明', role: 'DINER', expectedServeTime: '18:07' },
    ]);
    expect(plan.suggestedServeTime).toBe('18:15');
    expect(plan.alignment).toBe('SINGLE');
    expect(plan.spreadMinutes).toBe(0);
    expect(plan.lateArrivals).toEqual([]);
  });

  it('computes ALIGNED latest for 3 diners within 60-min spread', () => {
    const plan = computeServeTimePlan('DINNER', [
      { userId: U1, nickname: '老婆', role: 'CHEF', expectedServeTime: '18:00' },
      { userId: U2, nickname: '小明', role: 'DINER', expectedServeTime: '18:30' },
      { userId: U3, nickname: '我', role: 'DINER', expectedServeTime: '19:00' },
    ]);
    expect(plan.suggestedServeTime).toBe('19:00');
    expect(plan.alignment).toBe('ALIGNED');
    expect(plan.spreadMinutes).toBe(60);
    expect(plan.lateArrivals).toEqual([]);
  });

  it('excludes >90m late outlier when >=3 participants and marks lateArrivals', () => {
    const plan = computeServeTimePlan('DINNER', [
      { userId: U1, nickname: '老婆', role: 'DINER', expectedServeTime: '18:00' },
      { userId: U2, nickname: '我', role: 'DINER', expectedServeTime: '18:15' },
      { userId: U3, nickname: '加班的弟', role: 'DINER', expectedServeTime: '21:00' },
    ]);
    expect(plan.suggestedServeTime).toBe('18:15');
    expect(plan.alignment).toBe('SPLIT');
    expect(plan.spreadMinutes).toBe(180);
    expect(plan.lateArrivals).toEqual([
      { userId: U3, nickname: '加班的弟', expectedServeTime: '21:00' },
    ]);
  });

  it('does NOT exclude outlier when only 2 participants', () => {
    const plan = computeServeTimePlan('DINNER', [
      { userId: U1, nickname: '老婆', role: 'CHEF', expectedServeTime: '18:00' },
      { userId: U2, nickname: '小明', role: 'DINER', expectedServeTime: '21:00' },
    ]);
    expect(plan.suggestedServeTime).toBe('21:00');
    expect(plan.alignment).toBe('SPLIT');
    expect(plan.lateArrivals).toEqual([]);
  });

  it('normalizes cross-midnight dinner times and clamps within meal window', () => {
    expect(toLogicalMinutes('00:10', MEAL_SERVE_WINDOWS.DINNER)).toBe(1450);
    expect(isServeTimeWithinMealWindow('DINNER', '15:00')).toBe(false);
    expect(isServeTimeWithinMealWindow('DINNER', '23:50')).toBe(true);
    expect(isServeTimeWithinMealWindow('DINNER', '00:10')).toBe(true);
    expect(isServeTimeWithinMealWindow('DINNER', '02:01')).toBe(false);
    expect(isServeTimeWithinMealWindow('BREAKFAST', '07:30')).toBe(true);
    expect(isServeTimeWithinMealWindow('BREAKFAST', '11:00')).toBe(false);
    expect(ceilToStep(1087, 15)).toBe(1095);

    const plan = computeServeTimePlan('DINNER', [
      { userId: U1, nickname: '甲', role: 'CHEF', expectedServeTime: '23:50' },
      { userId: U2, nickname: '乙', role: 'DINER', expectedServeTime: '00:10' },
    ]);
    expect(plan.suggestedServeTime).toBe('00:15');
    expect(plan.earliest).toBe('23:50');
    expect(plan.latest).toBe('00:10');
    expect(plan.spreadMinutes).toBe(20);
    expect(plan.alignment).toBe('ALIGNED');
  });
});

describe('v2.0 contracts: errors, routes, notifications, attendance impact & WS', () => {
  it('registers E4012-E4015 and E6001 with HTTP statuses and labels', () => {
    expect(ERROR_CODES.ORDER_SERVE_TIME_OUT_OF_WINDOW).toBe('E4012');
    expect(ERROR_CODES.MEAL_ATTENDANCE_CLOSED).toBe('E4013');
    expect(ERROR_CODES.ORDER_ALREADY_COOKING).toBe('E4014');
    expect(ERROR_CODES.ORDER_SERVE_TIME_LOCKED).toBe('E4015');
    expect(ERROR_CODES.NOTIFICATION_NOT_FOUND).toBe('E6001');

    expect(ERROR_HTTP_STATUS.E4012).toBe(400);
    expect(ERROR_HTTP_STATUS.E4014).toBe(409);
    expect(ERROR_HTTP_STATUS.E6001).toBe(404);
    expect(ERROR_MESSAGES.E4014).toContain('开火');

    expect(API_ROUTES.orders.serveTime(F1)).toBe(`/v1/families/${F1}/meal-attendance/serve-time`);
    expect(API_ROUTES.notifications.list).toBe('/v1/notifications');
    expect(API_ROUTES.notifications.read(N1)).toBe(`/v1/notifications/${N1}/read`);
    expect(API_ROUTES.notifications.readAll).toBe('/v1/notifications/read-all');
    expect(NOTIFICATION_TYPES.length).toBe(12);
    expect(NOTIFICATION_TYPE_LABELS.ORDER_ATTENDANCE_WITHDRAWN).toBeTruthy();
  });

  it('validates notification schemas, O20 serve-time, attendance impact & WS payloads', () => {
    const query = NotificationListQuerySchema.parse({ limit: '15', unreadOnly: 'true' });
    expect(query.limit).toBe(15);
    expect(query.unreadOnly).toBe(true);

    const notif = NotificationSchema.parse({
      id: N1,
      familyId: F1,
      familyName: '我家',
      type: 'ORDER_APPROVED',
      title: '大厨已开火',
      body: '今晚已开火',
      orderId: O1,
      mealDate: '2026-11-26',
      mealType: 'DINNER',
      payload: {},
      readAt: null,
      createdAt: '2026-11-26T09:00:00.000Z',
    });
    expect(NotificationListResponseSchema.parse({
      items: [notif],
      nextCursor: null,
      unreadCount: 1,
    }).unreadCount).toBe(1);

    expect(
      MarkNotificationReadResponseSchema.parse({
        id: N1,
        readAt: '2026-11-26T09:01:00.000Z',
        unreadCount: 0,
      }).unreadCount,
    ).toBe(0);
    expect(
      MarkAllNotificationsReadResponseSchema.parse({
        updatedCount: 3,
        unreadCount: 0,
      }).updatedCount,
    ).toBe(3);

    const wsNotif = WsNotificationCreatedPayloadSchema.parse({
      familyId: F1,
      notification: notif,
      unreadCount: 1,
    });
    expect(WS_EVENTS.NOTIFICATION_CREATED).toBe('notification.created');
    expect(wsNotif.notification.id).toBe(N1);

    const wsWithdrawn = WsOrderAttendanceWithdrawnPayloadSchema.parse({
      familyId: F1,
      orderId: O1,
      mealDate: '2026-11-26',
      mealType: 'DINNER',
      userId: U2,
      userName: '小明',
      withdrawnItemNames: ['红烧排骨'],
      withdrawnWishCount: 0,
      orderCancelled: false,
      dishesKept: false,
      suggestedServeTime: '18:30',
    });
    expect(WS_EVENTS.ORDER_ATTENDANCE_WITHDRAWN).toBe('order.attendance.withdrawn');
    expect(wsWithdrawn.withdrawnItemNames).toEqual(['红烧排骨']);

    const req = SetServeTimeRequestSchema.parse({
      mealDate: '2026-11-26',
      mealType: 'DINNER',
      expectedServeTime: '19:00',
    });
    expect(req.expectedServeTime).toBe('19:00');

    const slot = MealSlotAttendanceSchema.parse({
      mealDate: '2026-11-26',
      mealType: 'DINNER',
      diningCount: 2,
      myStatus: 'DINING',
      suggestedServeTime: '19:00',
      members: [
        { userId: U1, nickname: '大厨', role: 'CHEF', status: 'DINING', expectedServeTime: '18:30' },
        { userId: U2, nickname: '小明', role: 'DINER', status: 'DINING', expectedServeTime: '19:00' },
      ],
    });
    expect(
      SetServeTimeResponseSchema.parse({
        slot,
        orderId: O1,
        suggestedServeTime: '19:00',
      }).suggestedServeTime,
    ).toBe('19:00');

    const attRes = SetMealAttendanceResponseSchema.parse({
      slot,
      impact: {
        orderId: O1,
        orderStatus: 'OPEN',
        withdrawnItemCount: 2,
        withdrawnItemNames: ['红烧排骨', '番茄炒蛋'],
        withdrawnWishCount: 1,
        orderCancelled: false,
        dishesKept: false,
        suggestedServeTime: '18:30',
      },
    });
    expect(attRes.impact?.withdrawnItemCount).toBe(2);

    // Backward compatibility: legacy MealOrder without serveTimePlan still parses
    const legacyOrder = MealOrderSchema.parse({
      id: O1,
      familyId: F1,
      mealDate: '2026-11-26',
      mealType: 'DINNER',
      status: 'OPEN',
      note: null,
      lockedBy: null,
      lockedAt: null,
      approvedAt: null,
      completedAt: null,
      version: 0,
      items: [],
      createdAt: '2026-11-26T08:00:00.000Z',
      updatedAt: '2026-11-26T08:00:00.000Z',
    });
    expect(legacyOrder.serveTimePlan).toBeUndefined();
  });
});
