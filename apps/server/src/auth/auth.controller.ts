import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  AppleLoginRequestSchema,
  DeleteAccountRequestSchema,
  LoginRequestSchema,
  LogoutRequestSchema,
  PasswordResetRequestSchema,
  RefreshTokenRequestSchema,
  RegisterRequestSchema,
  UpdateDietaryProfileRequestSchema,
  UpdateProfileRequestSchema,
  type AppleLoginRequest,
  type AuthMeResponse,
  type AuthSessionResponse,
  type CancelDeleteResponse,
  type DeleteAccountRequest,
  type DeleteAccountResponse,
  type DietaryProfileResponse,
  type LoginRequest,
  type LogoutRequest,
  type PasswordResetRequest,
  type RefreshTokenRequest,
  type RegisterRequest,
  type TokenPair,
  type UpdateDietaryProfileRequest,
  type UpdateProfileRequest,
  type UserProfile,
} from '@eatzy/shared';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthenticatedUser } from '../common/types/request-context';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  // A1
  @Post('register')
  @HttpCode(201)
  register(
    @Body(new ZodValidationPipe(RegisterRequestSchema)) body: RegisterRequest,
  ): Promise<AuthSessionResponse> {
    return this.auth.register(body);
  }

  // A2
  @Post('login')
  @HttpCode(200)
  login(
    @Body(new ZodValidationPipe(LoginRequestSchema)) body: LoginRequest,
  ): Promise<AuthSessionResponse> {
    return this.auth.login(body);
  }

  // A3
  @Post('login/apple')
  @HttpCode(200)
  loginApple(
    @Body(new ZodValidationPipe(AppleLoginRequestSchema))
    body: AppleLoginRequest,
  ): Promise<AuthSessionResponse> {
    return this.auth.loginWithApple({
      identityToken: body.identityToken,
      nickname: body.nickname,
      deviceName: body.deviceName,
    });
  }

  // A4
  @Post('refresh')
  @HttpCode(200)
  refresh(
    @Body(new ZodValidationPipe(RefreshTokenRequestSchema))
    body: RefreshTokenRequest,
  ): Promise<TokenPair> {
    return this.auth.refresh({
      refreshToken: body.refreshToken,
      deviceName: body.deviceName,
    });
  }

  // A5
  @Post('logout')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  logout(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(LogoutRequestSchema)) body: LogoutRequest,
  ): Promise<{ loggedOut: true }> {
    return this.auth.logout({
      userId: user.id,
      refreshToken: body.refreshToken,
    });
  }

  // A6
  @Get('me')
  @UseGuards(JwtAuthGuard)
  getMe(@CurrentUser() user: AuthenticatedUser): Promise<AuthMeResponse> {
    return this.auth.getMe(user.id);
  }

  // A7
  @Patch('me')
  @UseGuards(JwtAuthGuard)
  updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(UpdateProfileRequestSchema))
    body: UpdateProfileRequest,
  ): Promise<UserProfile> {
    return this.auth.updateMe(user.id, body);
  }

  // A11
  @Put('me/dietary')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  updateDietary(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(UpdateDietaryProfileRequestSchema))
    body: UpdateDietaryProfileRequest,
  ): Promise<DietaryProfileResponse> {
    return this.auth.updateDietary(user.id, body);
  }

  // A8
  @Post('me/delete-request')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  requestDeletion(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(DeleteAccountRequestSchema))
    body: DeleteAccountRequest,
  ): Promise<DeleteAccountResponse> {
    return this.auth.requestDeletion({
      userId: user.id,
      password: body.password,
      reason: body.reason,
    });
  }

  // A9
  @Post('me/cancel-delete')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  cancelDeletion(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<CancelDeleteResponse> {
    return this.auth.cancelDeletion(user.id);
  }

  // A10
  @Post('password-reset')
  @HttpCode(202)
  requestPasswordReset(
    @Body(new ZodValidationPipe(PasswordResetRequestSchema))
    body: PasswordResetRequest,
  ): Promise<{ accepted: true }> {
    return this.auth.requestPasswordReset(body);
  }
}
