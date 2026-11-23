import { Module } from '@nestjs/common';
import { FamilyController } from './family.controller';
import { FamilyService } from './family.service';
import { ChefContinuityService } from './chef-continuity.service';
import { CLOCK, SystemClock } from '../common/clock';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { FamilyGuard } from '../common/guards/family.guard';
import { ChefGuard } from '../common/guards/chef.guard';
import { TokenService } from '../auth/token.service';
import { RealtimeModule } from '../realtime/realtime.module';

@Module({
  imports: [RealtimeModule],
  controllers: [FamilyController],
  providers: [
    FamilyService,
    ChefContinuityService,
    TokenService,
    JwtAuthGuard,
    FamilyGuard,
    ChefGuard,
    { provide: CLOCK, useClass: SystemClock },
  ],
  exports: [
    FamilyService,
    ChefContinuityService,
    TokenService,
    JwtAuthGuard,
    FamilyGuard,
    ChefGuard,
    CLOCK,
  ],
})
export class FamilyModule {}
