import { Inject, Injectable } from '@nestjs/common';
import {
  CreateMealPhotoRequestSchema,
  ERROR_CODES,
  MEAL_SERVE_WINDOWS,
  MEAL_SLOT_LIMITS,
  type CreateMealPhotoRequest,
  type CreateMealPhotoResponse,
  type DeleteMealPhotoResponse,
  type MealPhoto,
  type MealPhotoListQuery,
  type MealPhotoListResponse,
  type MealType,
  type OrderStatus,
  type SetMealPhotoAsDishCoverResponse,
} from '@eatzy/shared';
import { AppException } from '../common/app-exception';
import { CLOCK, type Clock } from '../common/clock';
import { parseHhMm, toShanghaiSnapshot } from '../common/shanghai-time';
import {
  REPOSITORIES,
  type MealPhotoRecord,
  type Repositories,
} from '../db/repositories/ports';
import { RealtimeService } from '../realtime/realtime.service';
import {
  MAX_UPLOAD_BYTES,
  ImageProcessingService,
  STORAGE_SERVICE,
  type StorageService,
} from '../uploads/storage.service';
import {
  deleteMealPhotoFiles,
  mealPhotoUrls,
  storageKeyFromProcessed,
} from './meal-photo-storage';

export interface UploadMealPhotoFile {
  buffer: Buffer;
  size?: number;
}

/**
 * 实拍上传窗口（docs/07 §4.8）。
 *
 * - 本餐必须有非取消订单或已标记外出；
 * - 未来日期一律拒绝（不能提前拍）；
 * - 历史日期允许补传；
 * - 当天已完成出餐（COMPLETED）允许提前补传；
 * - 当天未到该餐次开火时刻 → 拒绝；
 * - 当天已开火：已 APPROVED 或外出进行中才允许。
 */
export function isMealPhotoWindowOpen(input: {
  mealDate: string;
  mealType: MealType;
  now: Date;
  orderStatus: OrderStatus | null;
  dineOut: boolean;
}): boolean {
  const { today, minutes } = toShanghaiSnapshot(input.now);
  const hasMeal =
    (input.orderStatus !== null && input.orderStatus !== 'CANCELLED') ||
    input.dineOut;
  if (!hasMeal || input.mealDate > today) return false;
  // 历史餐次可补传。
  if (input.mealDate < today) return true;
  // 提前完成出餐：允许当天补传。
  if (input.orderStatus === 'COMPLETED') return true;

  const start = parseHhMm(MEAL_SERVE_WINDOWS[input.mealType].start);
  if (Number.isNaN(start) || minutes < start) return false;
  return input.dineOut || input.orderStatus === 'APPROVED';
}

/** 把可空文本归一：trim 后空串 → null。 */
function normalizeText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * v2.4 Wave B 餐桌实拍（O26–O29）。
 *
 * - O26 上传：窗口 + 关联菜品校验 → 图片管线（内容寻址三档 WebP）→ `slotLock`
 *   事务内计数/幂等/插入；
 * - O27 读取：按餐次或日期区间；
 * - O28 删除：仅上传者或当前大厨；删行、清封面、引用归零才删物理文件；
 * - O29 设封面：仅上传者或当前大厨；要求照片关联菜品仍存在。
 */
@Injectable()
export class MealPhotosService {
  constructor(
    @Inject(REPOSITORIES) private readonly repos: Repositories,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly images: ImageProcessingService,
    @Inject(STORAGE_SERVICE) private readonly storage: StorageService,
    private readonly realtime: RealtimeService,
  ) {}

  // ============ O26 上传实拍 ============
  async create(input: {
    familyId: string;
    userId: string;
    userName: string;
    rawFields: Record<string, unknown>;
    file: UploadMealPhotoFile | undefined;
  }): Promise<CreateMealPhotoResponse> {
    const { familyId, userId, userName, file } = input;
    if (!file?.buffer) {
      throw new AppException(
        ERROR_CODES.VALIDATION_FAILED,
        '请选择要上传的照片',
        { field: 'file' },
      );
    }
    if (file.size !== undefined && file.size > MAX_UPLOAD_BYTES) {
      throw new AppException(ERROR_CODES.UPLOAD_FILE_TOO_LARGE);
    }

    const fields = this.parseCreateFields(input.rawFields);
    const now = this.clock.now();

    const setting = await this.repos.mealSlotSettings.findBySlot(
      familyId,
      fields.mealDate,
      fields.mealType,
    );
    const order = await this.repos.mealOrders.findActiveBySlot(
      familyId,
      fields.mealDate,
      fields.mealType,
    );
    const dineOut = setting?.dineOut === true;

    if (
      !isMealPhotoWindowOpen({
        mealDate: fields.mealDate,
        mealType: fields.mealType,
        now,
        orderStatus: order?.status ?? null,
        dineOut,
      })
    ) {
      throw new AppException(
        ERROR_CODES.MEAL_PHOTO_SLOT_NOT_READY,
        undefined,
        {
          mealDate: fields.mealDate,
          mealType: fields.mealType,
        },
      );
    }

    // 关联菜品：外出餐次不允许关联；有订单时必须属于该单非 REJECTED 明细。
    const dishId = fields.dishId ?? null;
    if (dishId !== null) {
      if (dineOut || !order) {
        throw new AppException(ERROR_CODES.MEAL_PHOTO_DISH_INVALID, undefined, {
          dishId,
        });
      }
      const items = await this.repos.orderItems.listForOrder(order.id);
      const allowed = new Set(
        items.filter((item) => item.status !== 'REJECTED').map((i) => i.dishId),
      );
      if (!allowed.has(dishId)) {
        throw new AppException(
          ERROR_CODES.MEAL_PHOTO_DISH_INVALID,
          undefined,
          { dishId },
        );
      }
    }

    // 图片处理在锁外（CPU/IO 重），失败时不会留下 DB 行。
    const processed = await this.images.process({
      familyId,
      buffer: file.buffer,
    });
    const storageKey = storageKeyFromProcessed(processed);

    let photo: MealPhotoRecord;
    try {
      const outcome = await this.repos.transaction(async (tx) => {
        await tx.mealOrders.slotLock(
          familyId,
          fields.mealDate,
          fields.mealType,
        );

        // 同槽位同图重复上传 → 幂等返回已有记录。
        const existing = await tx.mealPhotos.findBySlotAndStorageKey(
          familyId,
          fields.mealDate,
          fields.mealType,
          storageKey,
        );
        if (existing) return { photo: existing, created: false };

        const count = await tx.mealPhotos.countBySlot(
          familyId,
          fields.mealDate,
          fields.mealType,
        );
        if (count >= MEAL_SLOT_LIMITS.mealPhotosPerSlot) {
          throw new AppException(
            ERROR_CODES.MEAL_PHOTO_LIMIT_EXCEEDED,
            undefined,
            { limit: MEAL_SLOT_LIMITS.mealPhotosPerSlot },
          );
        }

        const created = await tx.mealPhotos.create({
          familyId,
          mealDate: fields.mealDate,
          mealType: fields.mealType,
          dishId,
          uploaderId: userId,
          storageKey,
          caption: fields.caption ?? null,
        });
        return { photo: created, created: true };
      });
      photo = outcome.photo;

      const dto = await this.toDto(
        familyId,
        photo,
        outcome.created ? userName : undefined,
      );
      if (outcome.created) {
        this.realtime.mealPhotoAdded(familyId, { photo: dto });
      }
      return { photo: dto };
    } catch (err) {
      // 第 7 张 / DB 写入失败：仅当该内容寻址文件已无任何照片行引用时清理，
      // 绝不误删其他餐次正在复用的文件。
      try {
        const refs = await this.repos.mealPhotos.countByStorageKey(storageKey);
        if (refs === 0) {
          await deleteMealPhotoFiles(this.storage, storageKey);
        }
      } catch {
        // best-effort：清理失败不掩盖原始业务错误。
      }
      throw err;
    }
  }

  // ============ O27 按餐次 / 区间读取 ============
  async list(input: {
    familyId: string;
    query: MealPhotoListQuery;
  }): Promise<MealPhotoListResponse> {
    const { familyId, query } = input;
    const rows =
      query.mealDate !== undefined
        ? await this.repos.mealPhotos.listBySlot(
            familyId,
            query.mealDate,
            query.mealType,
          )
        : await this.repos.mealPhotos.listByRange(
            familyId,
            query.fromDate as string,
            query.toDate as string,
            query.mealType,
          );
    return { photos: await this.buildDtos(familyId, rows) };
  }

  // ============ O28 删除 ============
  async remove(input: {
    familyId: string;
    userId: string;
    photoId: string;
  }): Promise<DeleteMealPhotoResponse> {
    const { familyId, userId, photoId } = input;
    const photo = await this.repos.transaction(async (tx) => {
      const found = await tx.mealPhotos.findById(familyId, photoId);
      if (!found) {
        throw new AppException(ERROR_CODES.MEAL_PHOTO_NOT_FOUND);
      }
      await this.assertCanManage(tx, familyId, userId, found);

      const deleted = await tx.mealPhotos.deleteById(familyId, photoId);
      if (!deleted) {
        throw new AppException(ERROR_CODES.MEAL_PHOTO_NOT_FOUND);
      }

      // 防裂图：该照片封面若正被某道菜使用，立即清空。
      const { coverUrl } = mealPhotoUrls(this.storage, deleted.storageKey);
      await tx.dishes.clearCoverByUrl(familyId, coverUrl);
      return deleted;
    });

    // 内容寻址文件可被多个餐次复用：引用归零才删三档物理文件。
    const refs = await this.repos.mealPhotos.countByStorageKey(
      photo.storageKey,
    );
    if (refs === 0) {
      await deleteMealPhotoFiles(this.storage, photo.storageKey);
    }

    this.realtime.mealPhotoDeleted(familyId, {
      photoId: photo.id,
      mealDate: photo.mealDate,
      mealType: photo.mealType,
    });
    return { deleted: true };
  }

  // ============ O29 一键设为关联菜品封面 ============
  async setDishCover(input: {
    familyId: string;
    userId: string;
    userName: string;
    photoId: string;
  }): Promise<SetMealPhotoAsDishCoverResponse> {
    const { familyId, userId, userName, photoId } = input;

    const result = await this.repos.transaction(async (tx) => {
      const photo = await tx.mealPhotos.findById(familyId, photoId);
      if (!photo) {
        throw new AppException(ERROR_CODES.MEAL_PHOTO_NOT_FOUND);
      }
      await this.assertCanManage(tx, familyId, userId, photo);

      if (!photo.dishId) {
        throw new AppException(
          ERROR_CODES.MEAL_PHOTO_DISH_INVALID,
          undefined,
          { photoId },
        );
      }
      const dish = await tx.dishes.findByIdInFamily(familyId, photo.dishId);
      if (!dish) {
        throw new AppException(
          ERROR_CODES.MEAL_PHOTO_DISH_INVALID,
          undefined,
          { photoId, dishId: photo.dishId },
        );
      }

      const { coverUrl } = mealPhotoUrls(this.storage, photo.storageKey);
      const updated = await tx.dishes.update(familyId, dish.id, { coverUrl });
      if (!updated) {
        throw new AppException(
          ERROR_CODES.MEAL_PHOTO_DISH_INVALID,
          undefined,
          { photoId, dishId: photo.dishId },
        );
      }
      return { dishId: dish.id, coverUrl, dishName: dish.name };
    });

    this.realtime.dishUpdated(familyId, {
      dishId: result.dishId,
      name: result.dishName,
      byName: userName,
    });
    return { dishId: result.dishId, coverUrl: result.coverUrl };
  }

  /** 仅上传者或当前大厨可删除 / 设封面（E4024）。 */
  private async assertCanManage(
    tx: Repositories,
    familyId: string,
    userId: string,
    photo: MealPhotoRecord,
  ): Promise<void> {
    if (photo.uploaderId === userId) return;
    const chef = await tx.familyMembers.findActiveChef(familyId);
    if (chef?.membership.userId === userId) return;
    throw new AppException(ERROR_CODES.MEAL_PHOTO_FORBIDDEN, undefined, {
      photoId: photo.id,
    });
  }

  private parseCreateFields(
    raw: Record<string, unknown>,
  ): CreateMealPhotoRequest {
    const mealDate =
      typeof raw.mealDate === 'string' ? raw.mealDate.trim() : raw.mealDate;
    const mealType =
      typeof raw.mealType === 'string' ? raw.mealType.trim() : raw.mealType;

    let dishId: unknown = raw.dishId;
    if (dishId === undefined || dishId === null || dishId === '') {
      dishId = null;
    } else if (dishId === 'null') {
      dishId = null;
    }

    const caption = normalizeText(raw.caption);

    const parsed = CreateMealPhotoRequestSchema.safeParse({
      mealDate,
      mealType,
      dishId,
      caption,
    });
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
        code: issue.code,
      }));
      throw new AppException(
        ERROR_CODES.VALIDATION_FAILED,
        issues[0]?.message ?? '请求参数有误',
        { issues },
      );
    }
    return parsed.data;
  }

  private async toDto(
    familyId: string,
    photo: MealPhotoRecord,
    uploaderNickname?: string,
  ): Promise<MealPhoto> {
    const dtos = await this.buildDtos(familyId, [photo], uploaderNickname);
    return dtos[0]!;
  }

  /** 批量填充 uploaderNickname / dishName，防 N+1。 */
  private async buildDtos(
    familyId: string,
    photos: MealPhotoRecord[],
    uploaderNicknameOverride?: string,
  ): Promise<MealPhoto[]> {
    if (photos.length === 0) return [];

    const uploaderIds = [...new Set(photos.map((p) => p.uploaderId))];
    const dishIds = [
      ...new Set(
        photos
          .map((p) => p.dishId)
          .filter((id): id is string => id !== null),
      ),
    ];

    const [users, dishRows] = await Promise.all([
      Promise.all(uploaderIds.map((id) => this.repos.users.findById(id))),
      dishIds.length > 0
        ? this.repos.dishes.findByIdsInFamily(familyId, dishIds)
        : Promise.resolve([]),
    ]);

    const nicknameById = new Map<string, string>();
    for (const user of users) {
      if (user) {
        nicknameById.set(
          user.id,
          user.status === 'active' ? user.nickname : '已注销用户',
        );
      }
    }
    const dishNameById = new Map<string, string>();
    for (const dish of dishRows) {
      dishNameById.set(dish.id, dish.name);
    }

    return photos.map((photo) => {
      const urls = mealPhotoUrls(this.storage, photo.storageKey);
      const nickname =
        uploaderNicknameOverride ??
        nicknameById.get(photo.uploaderId) ??
        '已注销用户';
      return {
        id: photo.id,
        familyId: photo.familyId,
        mealDate: photo.mealDate,
        mealType: photo.mealType,
        dishId: photo.dishId,
        dishName: photo.dishId
          ? (dishNameById.get(photo.dishId) ?? null)
          : null,
        uploaderId: photo.uploaderId,
        uploaderNickname: nickname,
        caption: photo.caption,
        coverUrl: urls.coverUrl,
        thumbUrl: urls.thumbUrl,
        originalUrl: urls.originalUrl,
        createdAt: photo.createdAt.toISOString(),
      };
    });
  }
}
