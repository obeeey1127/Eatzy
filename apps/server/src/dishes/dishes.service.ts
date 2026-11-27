import { Inject, Injectable } from '@nestjs/common';
import {
  ERROR_CODES,
  isFeaturedToday,
  normalizeDishMealTypes,
  type CreateDishRequest,
  type CookingReviewItem,
  type DishDetail,
  type DishIngredient,
  type DishListQuery,
  type DishListResponse,
  type DishRatingSummary,
  type DishReviewsResponse,
  type DishSummary,
  type ReviewRating,
  type SetDishFeaturedRequest,
  type SetDishFeaturedResponse,
  type UpdateDishRequest,
} from '@eatzy/shared';
import { AppException } from '../common/app-exception';
import { CLOCK, type Clock } from '../common/clock';
import { toShanghaiSnapshot } from '../common/shanghai-time';
import {
  REPOSITORIES,
  type CookingReviewWithAuthor,
  type DishIngredientRecord,
  type DishRecord,
  type Repositories,
} from '../db/repositories/ports';
import { IngredientMergeService } from '../ingredients/ingredient-merge.service';
import { RealtimeService } from '../realtime/realtime.service';
import type { ExternalLink } from '@eatzy/shared';

const RECENT_REVIEW_LIMIT = 5;

@Injectable()
export class DishesService {
  constructor(
    @Inject(REPOSITORIES) private readonly repos: Repositories,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly merge: IngredientMergeService,
    private readonly realtime: RealtimeService,
  ) {}

  // ============ D1 列表 ============
  async list(input: {
    familyId: string;
    viewerId: string;
    query: DishListQuery;
  }): Promise<DishListResponse> {
    const { familyId, viewerId, query } = input;

    // 解析 scope → 属主过滤
    let ownerFilter: string | null;
    if (query.scope === 'MINE') {
      ownerFilter = viewerId;
    } else if (query.scope === 'CHEF_MENU') {
      const chef = await this.repos.familyMembers.findActiveChef(familyId);
      ownerFilter = chef?.membership.userId ?? null;
      // 无活跃厨师（休眠/异常）→ 空列表，绝不退化成 ALL
      if (!ownerFilter) {
        return {
          items: [],
          page: query.page,
          pageSize: query.pageSize,
          total: 0,
        };
      }
    } else {
      ownerFilter = null; // ALL
    }

    const todayShanghai = toShanghaiSnapshot(this.clock.now()).today;
    const { rows, total } = await this.repos.dishes.list(familyId, {
      ...(ownerFilter !== null ? { createdBy: ownerFilter } : {}),
      ...(query.category !== undefined ? { category: query.category } : {}),
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.mealType !== undefined ? { mealType: query.mealType } : {}),
      ...(query.q !== undefined ? { q: query.q } : {}),
      featuredToday: todayShanghai,
      page: query.page,
      pageSize: query.pageSize,
    });
    const dishIds = rows.map((d) => d.id);
    // 批量拿属主昵称、点赞数、三档评价分布（防 N+1）
    const [authorNames, likeCounts, ratingMaps] = await Promise.all([
      this.repos.dishes.listAuthorNames(familyId),
      this.repos.cookingReviews.countLikesByDishIds(familyId, dishIds),
      this.repos.cookingReviews.countRatingsByDishIds(familyId, dishIds),
    ]);
    return {
      items: rows.map((d) =>
        this.toSummary(
          d,
          authorNames,
          likeCounts.get(d.id) ?? 0,
          toRatingSummary(ratingMaps.get(d.id)),
        ),
      ),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  // ============ D2 新建 ============
  async create(input: {
    familyId: string;
    userId: string;
    userName: string;
    body: CreateDishRequest;
  }): Promise<DishDetail> {
    const ingredientRows = this.normalizeIngredients(input.body.ingredients);

    const dish = await this.repos.transaction(async (tx) => {
      const created = await tx.dishes.create({
        familyId: input.familyId,
        name: input.body.name,
        coverUrl: input.body.coverUrl ?? null,
        category: input.body.category,
        status: input.body.status,
        prepTimeMinutes: input.body.prepTimeMinutes ?? null,
        myNotes: input.body.myNotes ?? null,
        mealTypes: normalizeDishMealTypes(input.body.mealTypes),
        externalLinks: input.body.externalLinks ?? [],
        createdBy: input.userId,
      });
      if (ingredientRows.length > 0) {
        await tx.dishIngredients.replaceForDish(created.id, ingredientRows);
      }
      return created;
    });

    this.realtime.dishCreated(input.familyId, {
      dishId: dish.id,
      name: dish.name,
      byName: input.userName,
    });

    return this.detail(input.familyId, dish.id);
  }

  // ============ D3 详情 ============
  async detail(familyId: string, dishId: string): Promise<DishDetail> {
    const dish = await this.requireDish(familyId, dishId);
    const [ingredients, reviews, authorNames, likeCounts, ratingMaps] =
      await Promise.all([
        this.repos.dishIngredients.listForDish(dishId),
        this.repos.cookingReviews.listForDish(
          familyId,
          dishId,
          RECENT_REVIEW_LIMIT,
        ),
        this.repos.dishes.listAuthorNames(familyId),
        this.repos.cookingReviews.countLikesByDishIds(familyId, [dishId]),
        this.repos.cookingReviews.countRatingsByDishIds(familyId, [dishId]),
      ]);
    return {
      ...this.toSummary(
        dish,
        authorNames,
        likeCounts.get(dishId) ?? 0,
        toRatingSummary(ratingMaps.get(dishId)),
      ),
      ingredients: ingredients.map(toIngredientDto),
      recentReviews: reviews.map((r) => this.toReviewDto(r)),
    };
  }

  // ============ D4 编辑 ============
  async update(input: {
    familyId: string;
    userId: string;
    userName: string;
    dishId: string;
    body: UpdateDishRequest;
  }): Promise<DishDetail> {
    const existing = await this.requireDish(input.familyId, input.dishId);
    this.assertOwner(existing, input.userId);

    const ingredientRows =
      input.body.ingredients !== undefined
        ? this.normalizeIngredients(input.body.ingredients)
        : null;

    await this.repos.transaction(async (tx) => {
      const updated = await tx.dishes.update(input.familyId, input.dishId, {
        ...(input.body.name !== undefined ? { name: input.body.name } : {}),
        ...(input.body.coverUrl !== undefined
          ? { coverUrl: input.body.coverUrl }
          : {}),
        ...(input.body.category !== undefined
          ? { category: input.body.category }
          : {}),
        ...(input.body.status !== undefined
          ? { status: input.body.status }
          : {}),
        ...(input.body.prepTimeMinutes !== undefined
          ? { prepTimeMinutes: input.body.prepTimeMinutes }
          : {}),
        ...(input.body.myNotes !== undefined
          ? { myNotes: input.body.myNotes }
          : {}),
        ...(input.body.mealTypes !== undefined
          ? { mealTypes: normalizeDishMealTypes(input.body.mealTypes) }
          : {}),
        ...(input.body.externalLinks !== undefined
          ? { externalLinks: input.body.externalLinks }
          : {}),
      });
      if (!updated) throw new AppException(ERROR_CODES.DISH_NOT_FOUND);
      if (ingredientRows !== null) {
        await tx.dishIngredients.replaceForDish(input.dishId, ingredientRows);
      }
    });

    const detail = await this.detail(input.familyId, input.dishId);
    this.realtime.dishUpdated(input.familyId, {
      dishId: detail.id,
      name: detail.name,
      byName: input.userName,
    });
    return detail;
  }

  // ============ D5 软删除 ============
  async remove(input: {
    familyId: string;
    userId: string;
    dishId: string;
  }): Promise<{ deleted: true }> {
    const existing = await this.requireDish(input.familyId, input.dishId);
    this.assertOwner(existing, input.userId);
    const ok = await this.repos.dishes.softDelete(
      input.familyId,
      input.dishId,
      this.clock.now(),
    );
    if (!ok) throw new AppException(ERROR_CODES.DISH_NOT_FOUND);
    return { deleted: true };
  }

  // ============ D6 复盘时间线 ============
  async reviews(familyId: string, dishId: string): Promise<DishReviewsResponse> {
    await this.requireDish(familyId, dishId);
    const rows = await this.repos.cookingReviews.listForDish(familyId, dishId);
    return { reviews: rows.map((r) => this.toReviewDto(r)) };
  }

  // ============ D8 今日推荐 / 清冰箱 ============
  async setFeatured(input: {
    familyId: string;
    userId: string;
    userName: string;
    dishId: string;
    body: SetDishFeaturedRequest;
  }): Promise<SetDishFeaturedResponse> {
    const existing = await this.requireDish(input.familyId, input.dishId);
    this.assertOwner(existing, input.userId);

    // 读时判定：写上海日历日，跨 0 点自然失效；取消则成对清空。
    const todayShanghai = toShanghaiSnapshot(this.clock.now()).today;
    const featuredNote = input.body.featured
      ? normalizeFeaturedNote(input.body.featuredNote)
      : null;

    const updated = await this.repos.dishes.setFeatured(
      input.familyId,
      input.dishId,
      {
        featuredDate: input.body.featured ? todayShanghai : null,
        featuredNote,
      },
    );
    if (!updated) throw new AppException(ERROR_CODES.DISH_NOT_FOUND);

    // 复用 DISH_UPDATED，移动端收到后刷新菜库/菜单即可。
    this.realtime.dishUpdated(input.familyId, {
      dishId: updated.id,
      name: updated.name,
      byName: input.userName,
      featuredToday: input.body.featured,
    });
    return { dish: this.toSummary(updated) };
  }

  // ============ 内部 ============
  async requireDish(familyId: string, dishId: string): Promise<DishRecord> {
    const dish = await this.repos.dishes.findByIdInFamily(familyId, dishId);
    if (!dish) throw new AppException(ERROR_CODES.DISH_NOT_FOUND);
    return dish;
  }

  /** 菜品归属不可越权：只有 created_by 本人能改/删。 */
  private assertOwner(dish: DishRecord, userId: string): void {
    if (dish.createdBy !== userId) {
      throw new AppException(ERROR_CODES.DISH_NOT_OWNED, undefined, {
        dishId: dish.id,
        ownerId: dish.createdBy,
      });
    }
  }

  private normalizeIngredients(
    inputs: CreateDishRequest['ingredients'],
  ): Omit<DishIngredientRecord, 'id' | 'dishId' | 'createdAt'>[] {
    return inputs.map((input, index) => {
      const normalized = this.merge.normalizeIngredient({
        displayName: input.displayName,
        amount: input.amount ?? null,
        unit: input.unit ?? null,
      });
      if (normalized.nameNormalized.length === 0) {
        throw new AppException(
          ERROR_CODES.DISH_INGREDIENT_INVALID,
          '配料名不能为空',
          { index },
        );
      }
      return {
        nameNormalized: normalized.nameNormalized,
        displayName: normalized.displayName,
        amount: normalized.amount,
        unit: normalized.unit,
        unitGroup: normalized.unitGroup,
        category: input.category,
        isPantryStaple: input.isPantryStaple,
        sortOrder: input.sortOrder ?? index,
      };
    });
  }

  private toSummary(
    dish: DishRecord,
    authorNames?: Map<string, string>,
    likeCount = 0,
    ratingSummary?: DishRatingSummary,
  ): DishSummary {
    const todayShanghai = toShanghaiSnapshot(this.clock.now()).today;
    return {
      id: dish.id,
      familyId: dish.familyId,
      name: dish.name,
      coverUrl: dish.coverUrl,
      category: dish.category,
      status: dish.status,
      prepTimeMinutes: dish.prepTimeMinutes,
      myNotes: dish.myNotes,
      mealTypes: normalizeDishMealTypes(dish.mealTypes),
      externalLinks: (dish.externalLinks as ExternalLink[] | null) ?? [],
      sourceType: dish.sourceType as DishSummary['sourceType'],
      successCookCount: dish.successCookCount,
      likeCount,
      ...(ratingSummary ? { ratingSummary } : {}),
      createdBy: dish.createdBy,
      ...(authorNames
        ? { ownerNickname: authorNames.get(dish.createdBy) ?? null }
        : {}),
      featuredDate: dish.featuredDate,
      featuredToday: isFeaturedToday(dish.featuredDate, todayShanghai),
      featuredNote: dish.featuredNote,
      createdAt: dish.createdAt.toISOString(),
      updatedAt: dish.updatedAt.toISOString(),
    };
  }

  private toReviewDto(row: CookingReviewWithAuthor): CookingReviewItem {
    return {
      id: row.review.id,
      dishId: row.review.dishId,
      orderId: row.review.orderId,
      authorId: row.review.authorId,
      authorName: row.authorName ?? '已注销用户',
      ...(row.authorRole ? { authorRole: row.authorRole } : {}),
      reaction: row.review.reaction,
      ...(row.review.rating !== null ? { rating: row.review.rating } : {}),
      quickTags: row.review.quickTags,
      content: row.review.content,
      isAutoDefault: row.review.isAutoDefault,
      createdAt: row.review.createdAt.toISOString(),
    };
  }
}

/** 推荐小字：trim 后空串归一为 null（Zod 已限制长度）。 */
function normalizeFeaturedNote(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function toRatingSummary(  counts: Map<ReviewRating, number> | undefined,
): DishRatingSummary | undefined {
  if (!counts || counts.size === 0) return undefined;
  const EXCELLENT = counts.get('EXCELLENT') ?? 0;
  const GOOD = counts.get('GOOD') ?? 0;
  const AVERAGE = counts.get('AVERAGE') ?? 0;
  if (EXCELLENT + GOOD + AVERAGE === 0) return undefined;
  return {
    EXCELLENT,
    GOOD,
    AVERAGE,
  };
}

export function toIngredientDto(row: DishIngredientRecord): DishIngredient {
  return {
    id: row.id,
    dishId: row.dishId,
    nameNormalized: row.nameNormalized,
    displayName: row.displayName,
    amount: row.amount === null ? null : Number.parseFloat(row.amount),
    unit: row.unit,
    unitGroup: (row.unitGroup as DishIngredient['unitGroup']) ?? null,
    category: row.category,
    isPantryStaple: row.isPantryStaple,
    sortOrder: row.sortOrder,
  };
}
