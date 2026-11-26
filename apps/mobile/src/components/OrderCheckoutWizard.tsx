/**
 * v1.8 三步引导式点单向导（独立 Modal 兼容薄壳）。
 *
 * v2.0：内容体已抽到 `<OrderCheckoutSteps>`，三餐页改用「单 Modal 视图机」（MealOrderSheet）
 * 的 `CHECKOUT` 视图——这样口味卡 / 心愿 / 盲盒 / 提交都在**同一个** Modal 里切换，
 * 不会出现 iOS 上两个 Modal 同时 present 的必然翻车。
 *
 * 复用统一 `<BottomSheet>`（T-036 P2-3），继承非滚动分支的 `flexShrink: 1 / minHeight: 0`
 * 高度链、顶部安全区与 iOS 键盘避让，避免日后被直接复用时复发 P0 裁切。
 */
import { StyleSheet } from 'react-native';
import type { MealOrder } from '@eatzy/shared';

import { BottomSheet } from './BottomSheet';
import { OrderCheckoutSteps } from './OrderCheckoutSteps';

export interface OrderCheckoutWizardProps {
  visible: boolean;
  onClose: () => void;
  /** 当前餐次已结束（已过当天截单时刻或已完成） */
  slotEnded: boolean;
  /** 当前餐次已有的订单（OPEN / LOCKED / APPROVED），决定「新建」还是「追加」 */
  existingOrder: MealOrder | null;
  /** 提交成功：把 orderId 交回页面去跳结果页 */
  onSubmitted: (orderId: string) => void;
}

export function OrderCheckoutWizard({
  visible,
  onClose,
  slotEnded,
  existingOrder,
  onSubmitted,
}: OrderCheckoutWizardProps) {
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      scrollable={false}
      maxHeightRatio={0.92}
      contentStyle={styles.checkoutContent}
    >
      <OrderCheckoutSteps
        onClose={onClose}
        slotEnded={slotEnded}
        existingOrder={existingOrder}
        onSubmitted={onSubmitted}
      />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  checkoutContent: {
    flexShrink: 1,
    minHeight: 0,
  },
});

export default OrderCheckoutWizard;
