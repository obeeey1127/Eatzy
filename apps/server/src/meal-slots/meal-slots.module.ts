import { Module } from '@nestjs/common';
import { MealSlotsController } from './meal-slots.controller';
import { MealSlotsService } from './meal-slots.service';
import { OrdersModule } from '../orders/orders.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { FamilyGuard } from '../common/guards/family.guard';
import { ChefGuard } from '../common/guards/chef.guard';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { TokenService } from '../auth/token.service';

/**
 * v2.4 餐次计划模块（O22–O25）。
 *
 * 依赖方向单向：本模块 → `OrdersModule`（复用 `cancelWithinTx`），
 * `OrdersModule` 不导入本模块，因此无循环依赖。
 */
@Module({
  imports: [OrdersModule, RealtimeModule, NotificationsModule],
  controllers: [MealSlotsController],
  providers: [MealSlotsService, JwtAuthGuard, FamilyGuard, ChefGuard, TokenService],
  exports: [MealSlotsService],
})
export class MealSlotsModule {}
