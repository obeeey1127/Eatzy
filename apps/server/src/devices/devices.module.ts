import { Module } from '@nestjs/common';
import { DevicesController } from './devices.controller';
import { DevicesService } from './devices.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { TokenService } from '../auth/token.service';
import { CLOCK, SystemClock } from '../common/clock';

@Module({
  controllers: [DevicesController],
  providers: [
    DevicesService,
    JwtAuthGuard,
    TokenService,
    { provide: CLOCK, useClass: SystemClock },
  ],
  exports: [DevicesService],
})
export class DevicesModule {}
