import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller';
import { DbModule } from './db/db.module';
import { AuthModule } from './auth/auth.module';
import { FamilyModule } from './family/family.module';
import { DishesModule } from './dishes/dishes.module';
import { OrdersModule } from './orders/orders.module';
import { UploadsModule } from './uploads/uploads.module';
import { DevicesModule } from './devices/devices.module';
import { RealtimeModule } from './realtime/realtime.module';

@Module({
  imports: [
    DbModule,
    FamilyModule,
    AuthModule,
    DishesModule,
    OrdersModule,
    UploadsModule,
    DevicesModule,
    RealtimeModule,
  ],
  controllers: [HealthController],
  providers: [],
})
export class AppModule {}
