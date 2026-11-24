-- Eatzy · v1.3 厨房与食客反馈：复盘反应（赞/笔记）+ 快捷反馈标签
-- 对应 docs 中 v1.3 模块 3 契约（packages/shared/src/schemas/dish.ts）。
-- 手写、幂等、单事务，可重复执行。
-- 执行：psql "$DATABASE_URL" -f drizzle/0003_kitchen_and_feedback.sql

BEGIN;

-- =====================================================================
-- ① cooking_reviews 增列（reaction = LIKE / NOTE，quick_tags = 快捷标签）
-- =====================================================================
ALTER TABLE cooking_reviews
  ADD COLUMN IF NOT EXISTS reaction   varchar(16) NOT NULL DEFAULT 'NOTE',
  ADD COLUMN IF NOT EXISTS quick_tags jsonb       NOT NULL DEFAULT '[]'::jsonb;

-- ② reaction 取值约束（可重入：约束已存在时忽略 duplicate_object）
DO $$
BEGIN
  ALTER TABLE cooking_reviews
    ADD CONSTRAINT cooking_reviews_reaction_check
    CHECK (reaction IN ('LIKE', 'NOTE'));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

COMMIT;
