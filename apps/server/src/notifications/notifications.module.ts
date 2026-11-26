import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { RealtimeModule } from '../realtime/realtime.module';
import { TokenService } from '../auth/token.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CLOCK, SystemClock } from '../common/clock';

@Module({
  imports: [RealtimeModule],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    JwtAuthGuard,
    TokenService,
    { provide: CLOCK, useClass: SystemClock },
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
