import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  MealPhotoListQuerySchema,
  type CreateMealPhotoResponse,
  type DeleteMealPhotoResponse,
  type MealPhotoListQuery,
  type MealPhotoListResponse,
  type SetMealPhotoAsDishCoverResponse,
} from '@eatzy/shared';
import { FamilyGuard } from '../common/guards/family.guard';
import { CurrentFamily } from '../common/decorators/current-family.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type {
  AuthenticatedUser,
  FamilyMembershipContext,
} from '../common/types/request-context';
import { MAX_UPLOAD_BYTES } from '../uploads/storage.service';
import { MealPhotosService } from './meal-photos.service';

interface UploadedMulterFile {
  buffer: Buffer;
  size: number;
  mimetype: string;
}

/**
 * v2.4 Wave B 餐桌实拍（O26–O29）。
 *
 * 全部路由仅要求家庭活跃成员（`FamilyGuard`）；「上传者或大厨」的细粒度权限
 * 在 `MealPhotosService` 内按片校验（E4024）。
 */
@Controller('families/:familyId/meal-photos')
export class MealPhotosController {
  constructor(private readonly mealPhotos: MealPhotosService) {}

  // O26 —— 上传实拍（multipart: file + mealDate/mealType/dishId?/caption?）
  @Post()
  @HttpCode(201)
  @UseGuards(FamilyGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_UPLOAD_BYTES },
    }),
  )
  create(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: UploadedMulterFile | undefined,
    @Body() body: Record<string, unknown>,
  ): Promise<CreateMealPhotoResponse> {
    return this.mealPhotos.create({
      familyId: ctx.familyId,
      userId: user.id,
      userName: user.nickname,
      rawFields: body ?? {},
      file,
    });
  }

  // O27 —— 按餐次 / 日期区间读取
  @Get()
  @UseGuards(FamilyGuard)
  list(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @Query(new ZodValidationPipe(MealPhotoListQuerySchema))
    query: MealPhotoListQuery,
  ): Promise<MealPhotoListResponse> {
    return this.mealPhotos.list({ familyId: ctx.familyId, query });
  }

  // O28 —— 删除（上传者或当前大厨）
  @Delete(':photoId')
  @UseGuards(FamilyGuard)
  remove(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('photoId') photoId: string,
  ): Promise<DeleteMealPhotoResponse> {
    return this.mealPhotos.remove({
      familyId: ctx.familyId,
      userId: user.id,
      photoId,
    });
  }

  // O29 —— 一键设为关联菜品封面（上传者或当前大厨）
  @Post(':photoId/dish-cover')
  @HttpCode(200)
  @UseGuards(FamilyGuard)
  setDishCover(
    @CurrentFamily() ctx: FamilyMembershipContext,
    @CurrentUser() user: AuthenticatedUser,
    @Param('photoId') photoId: string,
  ): Promise<SetMealPhotoAsDishCoverResponse> {
    return this.mealPhotos.setDishCover({
      familyId: ctx.familyId,
      userId: user.id,
      userName: user.nickname,
      photoId,
    });
  }
}
