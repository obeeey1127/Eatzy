import { Module } from '@nestjs/common';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { IngredientsModule } from '../ingredients/ingredients.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { FamilyGuard } from '../common/guards/family.guard';
import { ChefGuard } from '../common/guards/chef.guard';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { TokenService } from '../auth/token.service';
import { CLOCK, SystemClock } from '../common/clock';

@Module({
  imports: [IngredientsModule, RealtimeModule],
  controllers: [OrdersController],
  providers: [
    OrdersService,
    JwtAuthGuard,
    FamilyGuard,
    ChefGuard,
    TokenService,
    { provide: CLOCK, useClass: SystemClock },
  ],
  exports: [OrdersService],
})
export class OrdersModule {}
