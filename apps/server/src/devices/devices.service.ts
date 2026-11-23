import { Inject, Injectable } from '@nestjs/common';
import type {
  RegisterPushTokenRequest,
  RegisterPushTokenResponse,
} from '@eatzy/shared';
import { REPOSITORIES, type Repositories } from '../db/repositories/ports';

/**
 * X1 推送设备注册：按 `(userId, deviceId)` upsert。
 *
 * MVP 仅 iOS/APNs 有真实离线通道；Android 也允许登记（预留厂商通道），
 * 客户端据 provider 自行决定是否依赖。
 */
@Injectable()
export class DevicesService {
  constructor(@Inject(REPOSITORIES) private readonly repos: Repositories) {}

  async registerPushToken(input: {
    userId: string;
    body: RegisterPushTokenRequest;
  }): Promise<RegisterPushTokenResponse> {
    const record = await this.repos.devicePushTokens.upsert({
      userId: input.userId,
      deviceId: input.body.deviceId,
      provider: input.body.provider,
      token: input.body.token,
      platform: input.body.platform,
    });
    return {
      registered: true,
      updatedAt: record.updatedAt.toISOString(),
    };
  }
}
