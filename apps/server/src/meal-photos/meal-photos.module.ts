import { Module } from '@nestjs/common';
import { MealPhotosController } from './meal-photos.controller';
import { MealPhotosService } from './meal-photos.service';
import { UploadsModule } from '../uploads/uploads.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { FamilyGuard } from '../common/guards/family.guard';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { TokenService } from '../auth/token.service';

/**
 * v2.4 Wave B 餐桌实拍模块（O26–O29）。
 *
 * 复用 `UploadsModule` 的图片管线与存储端口；仅依赖 `RealtimeModule` 广播，
 * 不反向依赖订单/餐次设置模块（读取只走仓储，避免循环依赖）。
 */
@Module({
  imports: [UploadsModule, RealtimeModule],
  controllers: [MealPhotosController],
  providers: [MealPhotosService, JwtAuthGuard, FamilyGuard, TokenService],
  exports: [MealPhotosService],
})
export class MealPhotosModule {}
