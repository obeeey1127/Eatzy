/**
 * P10-2 盲盒 / 帮我选（独立入口，v1.1 起由 diner.tsx 等页面共用）。
 *
 * v2.0：内容体已抽到 `<BlindboxContent>`，三餐页走「单 Modal 视图机」（MealOrderSheet），
 * 这里保留一层 `<BottomSheet>` 包装，只为兼容「自己主动弹盲盒」的独立场景。
 * 不允许在别的 `BottomSheet` / `Modal` 的 children 里渲染它——那会是 Modal 套 Modal。
 */
import type { BlindboxPlan } from '../services/mock-data';
import { BottomSheet } from './BottomSheet';
import { BlindboxContent } from './BlindboxContent';

export interface BlindboxModalProps {
  visible: boolean;
  onClose: () => void;
  /** 确认后把推荐结果写进购物车，由调用方决定 toast 文案 */
  onApply: (plan: BlindboxPlan) => void;
  /** 拿手菜不够时跳菜库 */
  onGoToDishes?: () => void;
  /** v1.2：用餐人数从购物车带进来，避免用户重复填一遍 */
  initialHeadcount?: number;
  /** v1.2：家人已点的菜 ID，摇盲盒时优先避开，防撞菜 */
  excludeDishIds?: string[];
}

export function BlindboxModal({
  visible,
  onClose,
  onApply,
  onGoToDishes,
  initialHeadcount,
  excludeDishIds,
}: BlindboxModalProps) {
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="🎲 今晚吃什么？"
      subtitle="按人数和口味摇一桌菜，不满意就换一批"
    >
      <BlindboxContent
        onApply={onApply}
        onGoToDishes={onGoToDishes}
        onClose={onClose}
        initialHeadcount={initialHeadcount}
        excludeDishIds={excludeDishIds}
      />
    </BottomSheet>
  );
}

export default BlindboxModal;