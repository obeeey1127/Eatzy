import { z } from 'zod';

export const ERROR_CODES = {
  // 认证 E000x
  AUTH_INVALID_CREDENTIALS: 'E0001',
  AUTH_UNAUTHORIZED: 'E0002',
  AUTH_REFRESH_REUSED: 'E0003',
  AUTH_ACCOUNT_DELETED: 'E0004',

  // 校验/系统 E100x
  VALIDATION_FAILED: 'E1001',
  INTERNAL_ERROR: 'E1002',
  RATE_LIMITED: 'E1003',

  // 家庭 E200x
  FAMILY_NOT_MEMBER: 'E2001',
  FAMILY_CHEF_REQUIRED: 'E2002',
  FAMILY_INVITE_INVALID: 'E2003',
  FAMILY_LAST_CHEF: 'E2004',
  FAMILY_ALREADY_MEMBER: 'E2005',
  FAMILY_DORMANT: 'E2006',

  // 菜品 E300x
  DISH_NOT_FOUND: 'E3001',
  DISH_INGREDIENT_INVALID: 'E3002',

  // 点单 E400x
  ORDER_SLOT_CLOSED: 'E4001',
  ORDER_ITEM_ALREADY_DECIDED: 'E4002',
  ORDER_LOCKED_FOR_EDIT: 'E4003',
  ORDER_STATE_CONFLICT: 'E4004',
  ORDER_REJECT_REASON_REQUIRED: 'E4005',
  ORDER_NO_CONFIRMED_ITEMS: 'E4006',

  // 文件/推送 E500x
  UPLOAD_FILE_TOO_LARGE: 'E5001',
  UPLOAD_UNSUPPORTED_FORMAT: 'E5002',
  PUSH_TOKEN_FAILED: 'E5003',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export const ERROR_CODE_VALUES = Object.values(ERROR_CODES) as [ErrorCode, ...ErrorCode[]];
export const ErrorCodeSchema = z.enum(ERROR_CODE_VALUES);

export const ERROR_MESSAGES: Record<ErrorCode, string> = {
  E0001: '邮箱或密码错误',
  E0002: '未登录或登录态已过期，请重新登录',
  E0003: '登录凭证异常，请重新登录',
  E0004: '该账号已注销',

  E1001: '请求参数有误',
  E1002: '服务端出了点小问题，请稍后重试',
  E1003: '操作过于频繁，请稍后再试',

  E2001: '你不是该家庭成员，无权访问',
  E2002: '该操作需要大厨权限',
  E2003: '邀请码无效、已过期或已达上限',
  E2004: '家庭至少需要保留一位大厨，请先升级其他成员为大厨',
  E2005: '你已经是该家庭成员',
  E2006: '该家庭已进入休眠状态',

  E3001: '菜品不存在或已被删除',
  E3002: '配料格式不正确',

  E4001: '该餐次订单已完结，不可重复创建',
  E4002: '该菜品已被其他大厨处理',
  E4003: '该餐次已锁定审批，暂不可修改点单',
  E4004: '订单状态已被他人变更，请刷新查看最新状态',
  E4005: '驳回菜品时必须填写理由',
  E4006: '没有可确认开火的菜品明细',

  E5001: '图片超过 5MB 大小限制',
  E5002: '不支持的图片格式',
  E5003: '推送设备注册失败',
};

export const ERROR_HTTP_STATUS: Record<ErrorCode, number> = {
  E0001: 401,
  E0002: 401,
  E0003: 401,
  E0004: 403,

  E1001: 400,
  E1002: 500,
  E1003: 429,

  E2001: 403,
  E2002: 403,
  E2003: 400,
  E2004: 409,
  E2005: 409,
  E2006: 410,

  E3001: 404,
  E3002: 400,

  E4001: 409,
  E4002: 409,
  E4003: 409,
  E4004: 409,
  E4005: 400,
  E4006: 400,

  E5001: 413,
  E5002: 415,
  E5003: 500,
};

export const ApiErrorResponseSchema = z.object({
  code: ErrorCodeSchema,
  message: z.string(),
  details: z.record(z.unknown()).optional(),
});

export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;
