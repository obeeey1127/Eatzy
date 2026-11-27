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
  FAMILY_HANDOVER_PENDING: 'E2007',
  FAMILY_HANDOVER_NOT_FOUND: 'E2008',
  FAMILY_HANDOVER_NOT_ALLOWED: 'E2009',
  FAMILY_HANDOVER_BLOCKED_BY_ORDER: 'E2010',
  FAMILY_CHEF_STATE_CONFLICT: 'E2011',
  FAMILY_HANDOVER_SELF: 'E2012',
  FAMILY_ROLE_DIRECT_CHANGE_FORBIDDEN: 'E2013',
  FAMILY_HANDOVER_TARGET_UNAVAILABLE: 'E2014',

  // 菜品 E300x
  DISH_NOT_FOUND: 'E3001',
  DISH_INGREDIENT_INVALID: 'E3002',
  DISH_NOT_OWNED: 'E3003',
  DISH_NOT_BY_CURRENT_CHEF: 'E3004',

  // 点单 E400x
  ORDER_SLOT_CLOSED: 'E4001',
  ORDER_ITEM_ALREADY_DECIDED: 'E4002',
  ORDER_LOCKED_FOR_EDIT: 'E4003',
  ORDER_STATE_CONFLICT: 'E4004',
  ORDER_REJECT_REASON_REQUIRED: 'E4005',
  ORDER_NO_CONFIRMED_ITEMS: 'E4006',
  ORDER_CANCEL_NOT_ALLOWED: 'E4007',
  ORDER_WISH_NOT_FOUND: 'E4008',
  ORDER_DISH_ALREADY_SELECTED: 'E4009',
  ORDER_ITEM_ALREADY_RATED: 'E4010',
  ORDER_DINER_NOT_ATTENDING: 'E4011',
  ORDER_SERVE_TIME_OUT_OF_WINDOW: 'E4012',
  MEAL_ATTENDANCE_CLOSED: 'E4013',
  ORDER_ALREADY_COOKING: 'E4014',
  ORDER_SERVE_TIME_LOCKED: 'E4015',
  ORDER_DISH_LIMIT_EXCEEDED: 'E4016',
  MEAL_ATTENDANCE_AWAY_ONLY_DINING: 'E4017',
  ORDER_SLOT_DINE_OUT: 'E4018',
  MEAL_SLOT_SETTINGS_CLOSED: 'E4019',
  MEAL_SLOT_DINE_OUT_CONFIRM_REQUIRED: 'E4020',
  MEAL_SLOT_DINE_OUT_BLOCKED: 'E4021',
  MEAL_PHOTO_LIMIT_EXCEEDED: 'E4022',
  MEAL_PHOTO_NOT_FOUND: 'E4023',
  MEAL_PHOTO_FORBIDDEN: 'E4024',
  MEAL_PHOTO_SLOT_NOT_READY: 'E4025',
  MEAL_SLOT_NOT_DINE_OUT: 'E4026',
  MEAL_PHOTO_DISH_INVALID: 'E4027',

  // 文件/推送 E500x
  UPLOAD_FILE_TOO_LARGE: 'E5001',
  UPLOAD_UNSUPPORTED_FORMAT: 'E5002',
  PUSH_TOKEN_FAILED: 'E5003',

  // 通知 E600x
  NOTIFICATION_NOT_FOUND: 'E6001',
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
  E2004: '你是这个家唯一的大厨，请先把大厨交给别人再离开',
  E2005: '你已经是该家庭成员',
  E2006: '该家庭已进入休眠状态',
  E2007: '已经有待处理的厨师交接，先处理完再发起',
  E2008: '交接申请不存在或已被处理',
  E2009: '你没有权限处理这条交接申请',
  E2010: '家里还有没做完的订单，先完成或取消再交接',
  E2011: '厨师状态刚刚变了，刷新看看最新情况',
  E2012: '不能和自己做厨师交接',
  E2013: '大厨身份只能通过「厨师交接」更换',
  E2014: '对方已不是这个家的成员，交接失效了',

  E3001: '菜品不存在或已被删除',
  E3002: '配料格式不正确',
  E3003: '只能修改自己菜库里的菜',
  E3004: '这道菜不在当前大厨的菜单里，刷新后重选',

  E4001: '该餐次已结束，不可再创建或加菜',
  E4002: '该菜品已被其他大厨处理',
  E4003: '该餐次已锁定审批，暂不可修改点单',
  E4004: '订单状态已被他人变更，请刷新查看最新状态',
  E4005: '驳回菜品时必须填写理由',
  E4006: '没有可确认开火的菜品明细',
  E4007: '当前状态的订单不能取消',
  E4008: '这条心愿菜不存在或已被移除',
  E4009: '这道菜本餐已经有人点过了，换一道试试吧',
  E4010: '这道菜你已经评价过了',
  E4011: '请先确认本餐回家吃饭后再点菜',
  E4012: '期望开饭时间不在本餐合理时间范围内',
  E4013: '该餐次已结束，不能再修改是否回家吃饭',
  E4014: '大厨已经开火了，这道菜只能等下一餐再点',
  E4015: '大厨已经开火了，开饭时间已锁定',
  E4016: '本餐菜品数已达家庭常住人数上限',
  E4017: '当前与大厨不在同一地区，仅支持选择「我回家吃」',
  E4018: '本餐已外出聚餐，暂不可点菜或确认回家',
  E4019: '该餐次已结束，或当前外出状态不允许这项修改',
  E4020: '本餐已有进行中的点单，请确认取消后再标记外出',
  E4021: '本餐已开火或已完成，不能切换为外出聚餐',
  E4022: '每餐次最多 6 张实拍照片',
  E4023: '照片不存在或不属于本家庭',
  E4024: '仅上传者或大厨可操作这张照片',
  E4025: '该餐次尚未开始或没有可记录的用餐',
  E4026: '本餐尚未标记外出，不能填写或补记外出地点/备注',
  E4027: '照片关联的菜品不在本餐订单中',

  E5001: '图片超过 5MB 大小限制',
  E5002: '不支持的图片格式',
  E5003: '推送设备注册失败',

  E6001: '通知不存在或不属于你',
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
  E2007: 409,
  E2008: 404,
  E2009: 403,
  E2010: 409,
  E2011: 409,
  E2012: 400,
  E2013: 409,
  E2014: 409,

  E3001: 404,
  E3002: 400,
  E3003: 403,
  E3004: 409,

  E4001: 409,
  E4002: 409,
  E4003: 409,
  E4004: 409,
  E4005: 400,
  E4006: 400,
  E4007: 409,
  E4008: 404,
  E4009: 409,
  E4010: 409,
  E4011: 400,
  E4012: 400,
  E4013: 409,
  E4014: 409,
  E4015: 409,
  E4016: 409,
  E4017: 400,
  E4018: 409,
  E4019: 409,
  E4020: 409,
  E4021: 409,
  E4022: 409,
  E4023: 404,
  E4024: 403,
  E4025: 409,
  E4026: 409,
  E4027: 400,

  E5001: 413,
  E5002: 415,
  E5003: 500,

  E6001: 404,
};

export const ApiErrorResponseSchema = z.object({
  code: ErrorCodeSchema,
  message: z.string(),
  details: z.record(z.unknown()).optional(),
});

export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;
