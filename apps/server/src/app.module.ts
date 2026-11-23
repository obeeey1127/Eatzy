import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller';
import { DbModule } from './db/db.module';
import { AuthModule } from './auth/auth.module';
import { FamilyModule } from './family/family.module';

@Module({
  imports: [DbModule, FamilyModule, AuthModule],
  controllers: [HealthController],
  providers: [],
})
export class AppModule {}
