import { describe, expect, it } from 'vitest';
import {
  API_ROUTES,
  CreateDishRequestSchema,
  CreateOrAppendOrderRequestSchema,
  ERROR_CODES,
  ERROR_HTTP_STATUS,
  ERROR_MESSAGES,
  JoinFamilyRequestSchema,
  OrderItemDecisionRequestSchema,
  RegisterRequestSchema,
  WS_EVENTS,
  WsOrderSubmittedPayloadSchema,
} from '../index';

describe('@eatzy/shared contracts', () => {
  it('defines matching messages and HTTP statuses for every error code', () => {
    const codes = Object.values(ERROR_CODES);
    expect(codes.length).toBe(24);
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
          quantity: 2,
          remark: '不要香菜',
        },
      ],
    });
    expect(order.items[0]?.quantity).toBe(2);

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
});
