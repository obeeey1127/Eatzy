/**
 * 新中式通用组件库统一出口。
 * 页面只从这里 import，组件内部实现（尤其色值）保持可整体替换。
 */
export {
  EatzyIllustration,
  type EatzyIllustrationProps,
  type IllustrationName,
} from './Illustrations';
export { Button, type ButtonProps, type ButtonSize, type ButtonVariant } from './Button';
export { Card, CardTitle, type CardProps, type CardTitleProps } from './Card';
export {
  DiningMetaBar,
  summarizeCategories,
  type DiningMetaBarProps,
} from './DiningMeta';
export {
  DishStatusTag,
  ItemStatusTag,
  OrderStatusTag,
  TagBadge,
  type BadgeSize,
  type BadgeTone,
  type TagBadgeProps,
} from './TagBadge';
export { OrderWishes, type OrderWishesProps } from './OrderWishes';
export {
  OrderCheckoutWizard,
  type OrderCheckoutWizardProps,
} from './OrderCheckoutWizard';
export { OrderCheckoutSteps, type OrderCheckoutStepsProps } from './OrderCheckoutSteps';
export { DishTasteContent, type DishTasteContentProps } from './DishTasteContent';
export { BlindboxContent, type BlindboxContentProps } from './BlindboxContent';
export { MealOrderSheet, type MealOrderSheetProps, type MealOrderSheetView } from './MealOrderSheet';
export {
  OrderFullCard,
  ORDER_PROGRESS_COPY,
  type OrderFullCardProps,
} from './OrderFullCard';
export { ServeTimePlanBar, type ServeTimePlanBarProps } from './ServeTimePlanBar';
export { DishFeedbackBar, type DishFeedbackBarProps } from './DishFeedbackBar';
export { DishThumb, type DishThumbProps } from './DishThumb';
export {
  DishRemarkPicker,
  QUICK_DISH_REMARK_TAGS,
  type DishRemarkPickerProps,
} from './DishRemarkPicker';
export { DishAddSheet, type DishAddSheetProps } from './DishAddSheet';
export { MealAttendancePanel, type MealAttendancePanelProps } from './MealAttendancePanel';
export { EmptyState, type EmptyStateProps } from './EmptyState';
export {
  Skeleton,
  SkeletonCardBlock,
  SkeletonDishGrid,
  SkeletonList,
  type SkeletonProps,
} from './Skeleton';
export {
  FamilyHeaderCapsule,
  type FamilyCapsuleFamily,
  type FamilyHeaderCapsuleProps,
} from './FamilyHeaderCapsule';
export { FloatingCartBar, type FloatingCartBarProps } from './FloatingCartBar';
export { BottomSheet, type BottomSheetProps } from './BottomSheet';
export { DineOutCard, type DineOutCardProps } from './DineOutCard';
export { DietaryAlertBar, type DietaryAlertBarProps } from './DietaryAlertBar';
export { DietaryProfileSheet, type DietaryProfileSheetProps } from './DietaryProfileSheet';
export { FeaturedNoteSheet, type FeaturedNoteSheetProps } from './FeaturedNoteSheet';
export {
  MealSlotSettingsSheet,
  type MealSlotSettingsSheetProps,
} from './MealSlotSettingsSheet';
export {
  MealPhotoSheet,
  MealPhotoUploadBody,
  type MealPhotoCandidateDish,
  type MealPhotoSheetMode,
  type MealPhotoSheetProps,
  type MealPhotoSheetTarget,
  type MealPhotoUploadBodyProps,
} from './MealPhotoSheet';
export { MealPhotoImage, MealPhotoStrip, type MealPhotoStripProps } from './MealPhotoStrip';
export { ReorderSheet, type ReorderSheetProps } from './ReorderSheet';
export { StackScaffold, type StackScaffoldProps } from './StackScaffold';
export { BlindboxModal, type BlindboxModalProps } from './BlindboxModal';
export { Toast, ToastHost, type ToastProps } from './Toast';
export { OfflineBanner, type OfflineBannerProps } from './OfflineBanner';
export { HandoverBanner } from './HandoverBanner';
export { FormField, type FormFieldProps } from './FormField';
export { ConsentRow, type ConsentRowProps } from './ConsentRow';
export { TabScaffold, type TabScaffoldProps } from './TabScaffold';
export {
  SegmentedCapsule,
  SegmentedSwipePager,
  type SegmentedCapsuleProps,
  type SegmentedOption,
  type SegmentedSwipePagerHandle,
  type SegmentedSwipePagerProps,
} from './SegmentedCapsule';
export {
  DateRangeFilterBar,
  type DateRangeFilterBarProps,
} from './DateRangeFilterBar';
