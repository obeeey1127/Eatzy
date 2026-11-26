import {
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  NotificationListQuerySchema,
  UuidSchema,
  type MarkAllNotificationsReadResponse,
  type MarkNotificationReadResponse,
  type NotificationListQuery,
  type NotificationListResponse,
} from '@eatzy/shared';
import { NotificationsService } from './notifications.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthenticatedUser } from '../common/types/request-context';

/**
 * v2.0 站内通知中心 N1-N3（跨家庭按当前用户，绝无 familyId 路径参数）。
 *
 * 路径与 `API_ROUTES.notifications` 完全一致（全局前缀 `v1` 由 main.ts 注入）。
 */
@Controller('notifications')
@UseGuards(JwtAuthGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  // N1
  @Get()
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(NotificationListQuerySchema))
    query: NotificationListQuery,
  ): Promise<NotificationListResponse> {
    return this.notifications.list(user.id, query);
  }

  // N3 —— 需在 N2 之前无冲突（方法不同），静态段 read-all
  @Post('read-all')
  @HttpCode(200)
  markAllRead(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<MarkAllNotificationsReadResponse> {
    return this.notifications.markAllRead(user.id);
  }

  // N2
  @Patch(':id/read')
  markRead(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(UuidSchema)) id: string,
  ): Promise<MarkNotificationReadResponse> {
    return this.notifications.markRead(user.id, id);
  }
}
