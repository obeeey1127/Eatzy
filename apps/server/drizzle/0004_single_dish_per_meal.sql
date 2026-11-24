-- Eatzy · v1.4 一顿饭一道菜只点一次（E4009 / uq_order_active_dish）
-- 对应 packages/shared 中 `OrderItemInputSchema`（quantity 恒为 1、同单 dishId 不重复）。
-- 手写、幂等、单事务；语句顺序不可调换（① 收敛脏数据是 ② 建部分唯一索引的前提）。
-- 执行：psql "$DATABASE_URL" -f drizzle/0004_single_dish_per_meal.sql

BEGIN;

-- ============================================================================
-- ① 历史脏数据收敛：同一订单（同一顿饭）里重复点的同一道菜，
--    按 created_at ASC, id ASC 保留最早一条，删除其余重复行。
--    只统计非 REJECTED 明细（被驳回的菜允许再次下单，见设计）。
-- ============================================================================
WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY order_id, dish_id
           ORDER BY created_at ASC, id ASC
         ) AS rn
    FROM order_items
   WHERE status <> 'REJECTED'
)
DELETE FROM order_items oi
 USING ranked r
 WHERE oi.id = r.id
   AND r.rn > 1;

-- 收敛后自检：仍有同单同菜（非 REJECTED）重复 → 抛错回滚，避免带病上线。
DO $$
DECLARE bad int;
BEGIN
  SELECT count(*) INTO bad FROM (
    SELECT order_id, dish_id
      FROM order_items
     WHERE status <> 'REJECTED'
     GROUP BY order_id, dish_id
    HAVING count(*) > 1
  ) t;
  IF bad > 0 THEN
    RAISE EXCEPTION '单菜收敛失败：仍有 % 组同单同菜重复明细', bad;
  END IF;
END $$;

-- ============================================================================
-- ② 部分唯一索引：同一顿饭里「非 REJECTED」的同一道菜最多 1 条。
--    被撤回（DELETE）或被大厨 REJECT 后可重新点，故用部分索引而非普通唯一键。
--    CREATE INDEX IF NOT EXISTS 保证迁移可重复执行。
-- ============================================================================
CREATE UNIQUE INDEX IF NOT EXISTS uq_order_active_dish
  ON order_items (order_id, dish_id)
  WHERE status <> 'REJECTED';

COMMIT;
