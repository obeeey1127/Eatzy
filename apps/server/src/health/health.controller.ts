import { Controller, Get } from '@nestjs/common';
import type { AppVersionResponse, HealthzResponse } from '@eatzy/shared';

@Controller()
export class HealthController {
  @Get('healthz')
  getHealthz(): HealthzResponse {
    return {
      status: 'ok',
      service: 'eatzy-server',
      version: process.env.APP_LATEST_VERSION ?? '0.1.0',
      timestamp: new Date().toISOString(),
    };
  }

  @Get('version')
  getVersion(): AppVersionResponse {
    return {
      latestVersion: process.env.APP_LATEST_VERSION ?? '0.1.0',
      minSupportedVersion: process.env.APP_MIN_SUPPORTED_VERSION ?? '0.1.0',
      androidApkUrl: process.env.APP_ANDROID_APK_URL || null,
      releaseNotes: null,
    };
  }
}
