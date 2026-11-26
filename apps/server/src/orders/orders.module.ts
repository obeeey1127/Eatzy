import { Module } from '@nestjs/common';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { MealAttendanceController } from './meal-attendance.controller';
import { MealAttendanceService } from './meal-attendance.service';
import { IngredientsModule } from '../ingredients/ingredients.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { FamilyGuard } from '../common/guards/family.guard';
import { ChefGuard } from '../common/guards/chef.guard';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { TokenService } from '../auth/token.service';
import { CLOCK, SystemClock } from '../common/clock';

@Module({
  imports: [IngredientsModule, RealtimeModule, NotificationsModule],
  controllers: [OrdersController, MealAttendanceController],
  providers: [
    OrdersService,
    MealAttendanceService,
    JwtAuthGuard,
    FamilyGuard,
    ChefGuard,
    TokenService,
    { provide: CLOCK, useClass: SystemClock },
  ],
  exports: [OrdersService],
})
export class OrdersModule {}
