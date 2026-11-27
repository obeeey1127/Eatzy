-- Eatzy · v2.2 菜品适用餐次（DEFAULT_DISH_MEAL_TYPES / normalizeDishMealTypes /
-- dishMatchesMealType / DishMealTypesSchema / DishSummarySchema.mealTypes /
-- DishListQuerySchema.mealType / CreateDishRequestSchema.mealTypes）。
-- 存量菜品历史上没有餐次概念，统一回填午/晚餐，与 shared 默认值口径一致。
-- 手写、幂等、单事务；可重复执行。
-- 执行：psql "$DATABASE_URL" -f drizzle/0008_dish_meal_types.sql

BEGIN;

-- ① 新增适用餐次列（历史行由 DEFAULT 一次性补齐为 ["LUNCH","DINNER"]）。
ALTER TABLE dishes
  ADD COLUMN IF NOT EXISTS meal_types jsonb NOT NULL
  DEFAULT '["LUNCH","DINNER"]'::jsonb;

-- ② 至少包含一个餐次，且必须是 JSON 数组（可重入：约束已存在时忽略 duplicate_object）。
DO $$
BEGIN
  ALTER TABLE dishes
    ADD CONSTRAINT chk_dishes_meal_types_nonempty
    CHECK (
      jsonb_typeof(meal_types) = 'array'
      AND jsonb_array_length(meal_types) >= 1
    );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

COMMIT;
