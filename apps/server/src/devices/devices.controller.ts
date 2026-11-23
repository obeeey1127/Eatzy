import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import {
  RegisterPushTokenRequestSchema,
  type RegisterPushTokenRequest,
  type RegisterPushTokenResponse,
} from '@eatzy/shared';
import { DevicesService } from './devices.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthenticatedUser } from '../common/types/request-context';

@Controller('devices')
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  // X1
  @Post('push-token')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  registerPushToken(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(RegisterPushTokenRequestSchema))
    body: RegisterPushTokenRequest,
  ): Promise<RegisterPushTokenResponse> {
    return this.devices.registerPushToken({ userId: user.id, body });
  }
}
