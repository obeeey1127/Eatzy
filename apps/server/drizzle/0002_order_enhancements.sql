-- Eatzy · v1.2 点单增强：用餐元数据 + 临时心愿菜（O16 大厨回复）
-- 对应 docs 中 v1.2 模块 2 契约（packages/shared/src/schemas/order.ts）。
-- 手写、幂等、单事务，可重复执行。
-- 执行：psql "$DATABASE_URL" -f drizzle/0002_order_enhancements.sql

BEGIN;

-- ============================================================
-- ① meal_orders 增列（用餐元数据 + 心愿菜）
-- ============================================================
ALTER TABLE meal_orders
  ADD COLUMN IF NOT EXISTS diners_count        integer,
  ADD COLUMN IF NOT EXISTS expected_serve_time varchar(16),
  ADD COLUMN IF NOT EXISTS taste_tags          jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS wish_requests       jsonb NOT NULL DEFAULT '[]'::jsonb;

-- ② 人数区间约束（可重入：约束已存在时忽略 duplicate_object）
DO $$
BEGIN
  ALTER TABLE meal_orders
    ADD CONSTRAINT meal_orders_diners_count_range
    CHECK (diners_count IS NULL OR (diners_count BETWEEN 1 AND 20));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

COMMIT;
