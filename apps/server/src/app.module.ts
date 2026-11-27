import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller';
import { CommonModule } from './common/common.module';
import { DbModule } from './db/db.module';
import { AuthModule } from './auth/auth.module';
import { FamilyModule } from './family/family.module';
import { DishesModule } from './dishes/dishes.module';
import { OrdersModule } from './orders/orders.module';
import { UploadsModule } from './uploads/uploads.module';
import { DevicesModule } from './devices/devices.module';
import { RealtimeModule } from './realtime/realtime.module';
import { NotificationsModule } from './notifications/notifications.module';
import { MealSlotsModule } from './meal-slots/meal-slots.module';
import { MealPhotosModule } from './meal-photos/meal-photos.module';

@Module({
  imports: [
    CommonModule,
    DbModule,
    FamilyModule,
    AuthModule,
    DishesModule,
    OrdersModule,
    UploadsModule,
    DevicesModule,
    RealtimeModule,
    NotificationsModule,
    MealSlotsModule,
    MealPhotosModule,
  ],
  controllers: [HealthController],
  providers: [],
})
export class AppModule {}
