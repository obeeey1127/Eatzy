import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService, LoggingMailerService, MAILER } from './auth.service';
import { AccountPurgeService } from './account-purge.service';
import { TokenService } from './token.service';
import {
  APPLE_TOKEN_VERIFIER,
  AppleJwksTokenVerifier,
} from './apple-token-verifier';
import {
  Argon2PasswordHasher,
  PASSWORD_HASHER,
} from './password-hasher';
import { CLOCK, SystemClock } from '../common/clock';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { FamilyGuard } from '../common/guards/family.guard';
import { ChefGuard } from '../common/guards/chef.guard';
import { FamilyModule } from '../family/family.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { UploadsModule } from '../uploads/uploads.module';

@Module({
  imports: [FamilyModule, RealtimeModule, UploadsModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    AccountPurgeService,
    TokenService,
    JwtAuthGuard,
    FamilyGuard,
    ChefGuard,
    { provide: CLOCK, useClass: SystemClock },
    { provide: PASSWORD_HASHER, useClass: Argon2PasswordHasher },
    { provide: APPLE_TOKEN_VERIFIER, useClass: AppleJwksTokenVerifier },
    { provide: MAILER, useClass: LoggingMailerService },
  ],
  exports: [
    AuthService,
    AccountPurgeService,
    TokenService,
    JwtAuthGuard,
    FamilyGuard,
    ChefGuard,
    CLOCK,
    PASSWORD_HASHER,
    APPLE_TOKEN_VERIFIER,
  ],
})
export class AuthModule {}
