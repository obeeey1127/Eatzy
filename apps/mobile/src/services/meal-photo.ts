/**
 * 餐桌实拍（v2.4 Wave B）的纯规则 —— 页面 / store / Mock 共用一份，避免三处各判一套。
 *
 * 这里只放**不需要网络也不需要 sharp** 的判断：
 *  - 上传窗口（docs/07 §4.8）；
 *  - 「我能不能删 / 设为封面」（上传者或当前大厨）；
 *  - 排序与槽位比较。
 *
 * 真正的 6 张上限、菜品归属、幂等由服务端事务内裁定；Mock 模式下 store 用同一批常量
 * 与错误码复刻，页面只需要读 `MEAL_SLOT_LIMITS` 决定「还要不要显示拍一张」。
 */
import type { MealPhoto, MealType, OrderStatus } from '@eatzy/shared';

export interface MealPhotoWindowInput {
  mealDate: string;
  mealType: MealType;
  /** 上海时区的今天（`todayCalendarDate()`） */
  today: string;
  /** 本餐非取消订单的状态；没有订单传 null */
  orderStatus: OrderStatus | null;
  /** 本餐是否已标记外出聚餐 */
  dineOut: boolean;
}

/**
 * 上传窗口是否打开（与 apps/server 的 `isMealPhotoWindowOpen` 同一条判据）。
 *
 * 少了一档「今天的开火时刻（分钟）是否已到」：那一档需要上海时区的分钟快照，
 * 客户端和 Mock 都没有可靠的同一份时钟。少判它只会让服务端多回一次 E4025
 * （页面会如实提示「该餐次尚未开始」），不会造成越权或多写数据。
 */
export function isMealPhotoWindowOpen(input: MealPhotoWindowInput): boolean {
  const { mealDate, today, orderStatus, dineOut } = input;
  const hasMeal = (orderStatus !== null && orderStatus !== 'CANCELLED') || dineOut;
  if (!hasMeal || mealDate > today) {
    return false;
  }
  // 历史餐次可以补传：餐桌日记本来就是「事后想起来才记」的东西
  if (mealDate < today) {
    return true;
  }
  // 当天提前做完出餐也允许
  if (orderStatus === 'COMPLETED') {
    return true;
  }
  // 今天：已开火或外出进行中才算「这顿已经在发生了」
  return dineOut || orderStatus === 'APPROVED';
}

/** 仅上传者或当前大厨可删除 / 设为封面（服务端 E4024 的客户端口径） */
export function canManageMealPhoto(
  photo: Pick<MealPhoto, 'uploaderId'>,
  userId: string | null,
  isChef: boolean,
): boolean {
  if (isChef) {
    return true;
  }
  return userId !== null && photo.uploaderId === userId;
}

/** 是否属于同一餐次 */
export function isSameMealSlot(photo: MealPhoto, mealDate: string, mealType: MealType): boolean {
  return photo.mealDate === mealDate && photo.mealType === mealType;
}

/**
 * 排序：服务端按 `created_at DESC` 下发，本地追加（刚拍的）也放最前。
 * 返回新数组而不是就地改，避免 store 里的旧引用被悄悄修改。
 *
 * 同秒上传（并发补记 / 一次传多张）时 `createdAt` 会完全相等，
 * 只比时间会让排序结果依赖 `Array.prototype.sort` 的入参顺序，
 * 于是「新传的那张」在两次渲染里前后跳位。这里再用 id 做一次稳定兜底。
 */
export function sortMealPhotos(photos: readonly MealPhoto[]): MealPhoto[] {
  return [...photos].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
  );
}
