export const API_PREFIX = '/v1';

export const API_ROUTES = {
  // 认证与账号 A1-A11
  auth: {
    register: `${API_PREFIX}/auth/register`,
    login: `${API_PREFIX}/auth/login`,
    loginApple: `${API_PREFIX}/auth/login/apple`,
    refresh: `${API_PREFIX}/auth/refresh`,
    logout: `${API_PREFIX}/auth/logout`,
    me: `${API_PREFIX}/auth/me`,
    avatar: `${API_PREFIX}/auth/me/avatar`,
    deleteRequest: `${API_PREFIX}/auth/me/delete-request`,
    cancelDelete: `${API_PREFIX}/auth/me/cancel-delete`,
    passwordReset: `${API_PREFIX}/auth/password-reset`,
    dietary: `${API_PREFIX}/auth/me/dietary`,
  },

  // 家庭 F1-F8（F6 保留路由但后端固定返回 E2013）
  families: {
    list: `${API_PREFIX}/families`,
    create: `${API_PREFIX}/families`,
    join: `${API_PREFIX}/families/join`,
    inviteCodes: (fid: string) => `${API_PREFIX}/families/${fid}/invite-codes`,
    members: (fid: string) => `${API_PREFIX}/families/${fid}/members`,
    member: (fid: string, userId: string) =>
      `${API_PREFIX}/families/${fid}/members/${userId}`,
    leave: (fid: string) => `${API_PREFIX}/families/${fid}/leave`,
  },

  // 厨师交接 F9-F13
  handovers: {
    list: (fid: string) => `${API_PREFIX}/families/${fid}/chef-handovers`,
    create: (fid: string) => `${API_PREFIX}/families/${fid}/chef-handovers`,
    detail: (fid: string, hid: string) =>
      `${API_PREFIX}/families/${fid}/chef-handovers/${hid}`,
    accept: (fid: string, hid: string) =>
      `${API_PREFIX}/families/${fid}/chef-handovers/${hid}/accept`,
    reject: (fid: string, hid: string) =>
      `${API_PREFIX}/families/${fid}/chef-handovers/${hid}/reject`,
    cancel: (fid: string, hid: string) =>
      `${API_PREFIX}/families/${fid}/chef-handovers/${hid}/cancel`,
  },

  // 菜品 D1-D8
  dishes: {
    list: (fid: string) => `${API_PREFIX}/families/${fid}/dishes`,
    create: (fid: string) => `${API_PREFIX}/families/${fid}/dishes`,
    detail: (fid: string, dishId: string) =>
      `${API_PREFIX}/families/${fid}/dishes/${dishId}`,
    reviews: (fid: string, dishId: string) =>
      `${API_PREFIX}/families/${fid}/dishes/${dishId}/reviews`,
    uploads: (fid: string) => `${API_PREFIX}/families/${fid}/uploads`,
    featured: (fid: string, dishId: string) =>
      `${API_PREFIX}/families/${fid}/dishes/${dishId}/featured`,
  },

  // 点单、采购与复盘 O1-O14
  orders: {
    list: (fid: string) => `${API_PREFIX}/families/${fid}/orders`,
    create: (fid: string) => `${API_PREFIX}/families/${fid}/orders`,
    detail: (fid: string, orderId: string) =>
      `${API_PREFIX}/families/${fid}/orders/${orderId}`,
    item: (fid: string, orderId: string, itemId: string) =>
      `${API_PREFIX}/families/${fid}/orders/${orderId}/items/${itemId}`,
    itemDecision: (fid: string, orderId: string, itemId: string) =>
      `${API_PREFIX}/families/${fid}/orders/${orderId}/items/${itemId}/decision`,
    lock: (fid: string, orderId: string) =>
      `${API_PREFIX}/families/${fid}/orders/${orderId}/lock`,
    approve: (fid: string, orderId: string) =>
      `${API_PREFIX}/families/${fid}/orders/${orderId}/approve`,
    unlock: (fid: string, orderId: string) =>
      `${API_PREFIX}/families/${fid}/orders/${orderId}/unlock`,
    complete: (fid: string, orderId: string) =>
      `${API_PREFIX}/families/${fid}/orders/${orderId}/complete`,
    shoppingList: (fid: string, orderId: string) =>
      `${API_PREFIX}/families/${fid}/orders/${orderId}/shopping-list`,
    shoppingListItems: (fid: string, orderId: string) =>
      `${API_PREFIX}/families/${fid}/orders/${orderId}/shopping-list/items`,
    shoppingListItem: (fid: string, orderId: string, itemId: string) =>
      `${API_PREFIX}/families/${fid}/orders/${orderId}/shopping-list/items/${itemId}`,
    reviews: (fid: string, orderId: string) =>
      `${API_PREFIX}/families/${fid}/orders/${orderId}/reviews`,
    cancel: (fid: string, orderId: string) =>
      `${API_PREFIX}/families/${fid}/orders/${orderId}/cancel`,
    wishReply: (fid: string, orderId: string, wishId: string) =>
      `${API_PREFIX}/families/${fid}/orders/${orderId}/wishes/${wishId}/reply`,
    fastApprove: (fid: string, orderId: string) =>
      `${API_PREFIX}/families/${fid}/orders/${orderId}/fast-approve`,
    attendance: (fid: string) => `${API_PREFIX}/families/${fid}/meal-attendance`,
    serveTime: (fid: string) => `${API_PREFIX}/families/${fid}/meal-attendance/serve-time`,
    note: (fid: string, orderId: string) =>
      `${API_PREFIX}/families/${fid}/orders/${orderId}/note`,
  },

  // 餐次计划与餐桌日记 O22-O29（v2.4）
  mealSlots: {
    settings: (fid: string) => `${API_PREFIX}/families/${fid}/meal-slot-settings`,
    bulkDineOut: (fid: string) =>
      `${API_PREFIX}/families/${fid}/meal-slot-settings/bulk-dine-out`,
    dineOutNote: (fid: string) =>
      `${API_PREFIX}/families/${fid}/meal-slot-settings/dine-out-note`,
    photos: (fid: string) => `${API_PREFIX}/families/${fid}/meal-photos`,
    photo: (fid: string, photoId: string) =>
      `${API_PREFIX}/families/${fid}/meal-photos/${photoId}`,
    photoDishCover: (fid: string, photoId: string) =>
      `${API_PREFIX}/families/${fid}/meal-photos/${photoId}/dish-cover`,
  },

  // 站内通知中心 N1-N3（跨家庭按当前用户）
  notifications: {
    list: `${API_PREFIX}/notifications`,
    read: (id: string) => `${API_PREFIX}/notifications/${id}/read`,
    readAll: `${API_PREFIX}/notifications/read-all`,
  },

  // 设备与系统 X1-X3
  devices: {
    pushToken: `${API_PREFIX}/devices/push-token`,
  },
  system: {
    healthz: `${API_PREFIX}/healthz`,
    version: `${API_PREFIX}/version`,
  },
} as const;
