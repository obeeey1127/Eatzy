-- Eatzy · v1.5 电商式餐品三档评价（优/良/中）与 15 天自动默认好评
-- 对应 packages/shared 中 `REVIEW_RATINGS` / `AUTO_REVIEW_DAYS` / `ERROR_CODES.ORDER_ITEM_ALREADY_RATED`（E4010）。
-- 手写、幂等、单事务；语句顺序不可调换（① 收敛脏数据是 ② 建部分唯一索引的前提）。
-- 执行：psql "$DATABASE_URL" -f drizzle/0005_order_ratings_and_notifications.sql

BEGIN;

-- =====================================================================
-- ① cooking_reviews 增列：
--    rating         食客三档餐品评价（大厨私房复盘笔记为 NULL）
--    is_auto_default 15 天未评价时系统自动补写的默认好评标记
-- =====================================================================
ALTER TABLE cooking_reviews
  ADD COLUMN IF NOT EXISTS rating          varchar(16),
  ADD COLUMN IF NOT EXISTS is_auto_default boolean NOT NULL DEFAULT false;

-- ② 三档取值约束（可重入：约束已存在时忽略 duplicate_object）
DO $$
BEGIN
  ALTER TABLE cooking_reviews
    ADD CONSTRAINT cooking_reviews_rating_check
    CHECK (rating IS NULL OR rating IN ('EXCELLENT', 'GOOD', 'AVERAGE'));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- =====================================================================
-- ③ 历史脏数据收敛：同一订单同一道菜同一食客最多一条「三档评价」。
--    保留 created_at ASC, id ASC 的最早一条，其余删除（仅统计 rating <> NULL）。
-- =====================================================================
WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY order_id, dish_id, author_id
           ORDER BY created_at ASC, id ASC
         ) AS rn
    FROM cooking_reviews
   WHERE rating IS NOT NULL
)
DELETE FROM cooking_reviews cr
 USING ranked r
 WHERE cr.id = r.id
   AND r.rn > 1;

-- 收敛后自检：仍有重复 → 抛错回滚，避免带病上线。
DO $$
DECLARE bad int;
BEGIN
  SELECT count(*) INTO bad FROM (
    SELECT order_id, dish_id, author_id
      FROM cooking_reviews
     WHERE rating IS NOT NULL
     GROUP BY order_id, dish_id, author_id
    HAVING count(*) > 1
  ) t;
  IF bad > 0 THEN
    RAISE EXCEPTION '评价收敛失败：仍有 % 组同单同菜同作者重复三档评价', bad;
  END IF;
END $$;

-- =====================================================================
-- ④ 部分唯一索引：同一订单 + 同一道菜 + 同一食客，三档评价只能提交一次。
--    rating IS NULL 的大厨复盘笔记不受约束（可多次复盘）。
--    CREATE INDEX IF NOT EXISTS 保证迁移可重复执行。
-- =====================================================================
CREATE UNIQUE INDEX IF NOT EXISTS uq_order_dish_author_rating
  ON cooking_reviews (order_id, dish_id, author_id)
  WHERE rating IS NOT NULL;

COMMIT;