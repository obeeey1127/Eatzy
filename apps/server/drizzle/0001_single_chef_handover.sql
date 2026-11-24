-- Eatzy · v1.1 单厨师制 + 双向厨师交接 + 个人私房菜库
-- 对应 docs/05-single-chef-handover-spec.md §1。
-- 手写、幂等、单事务；语句顺序不可调换（① 收敛脏数据是 ② 建唯一索引的前提）。
-- 执行：psql "$DATABASE_URL" -f drizzle/0001_single_chef_handover.sql

BEGIN;

-- ============================================================
-- ① 单厨师脏数据收敛
-- ============================================================

-- ①-a 多余厨师降级：每个家庭按 joined_at, id 排序，rn > 1 的活跃 CHEF 全部降为 DINER
WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY family_id
           ORDER BY joined_at ASC, id ASC
         ) AS rn
  FROM family_members
  WHERE role = 'CHEF' AND status = 'active'
)
UPDATE family_members fm
   SET role = 'DINER'
  FROM ranked r
 WHERE fm.id = r.id
   AND r.rn > 1;

-- ①-b 0 厨师但仍有活跃成员的家庭：把最早加入的活跃成员升为 CHEF
WITH orphan_families AS (
  SELECT f.id AS family_id
    FROM families f
   WHERE EXISTS (
           SELECT 1 FROM family_members m
            WHERE m.family_id = f.id AND m.status = 'active'
         )
     AND NOT EXISTS (
           SELECT 1 FROM family_members m
            WHERE m.family_id = f.id
              AND m.role = 'CHEF' AND m.status = 'active'
         )
),
pick AS (
  SELECT DISTINCT ON (m.family_id) m.family_id, m.id
    FROM family_members m
    JOIN orphan_families o ON o.family_id = m.family_id
   WHERE m.status = 'active'
   ORDER BY m.family_id, m.joined_at ASC, m.id ASC
)
UPDATE family_members fm
   SET role = 'CHEF'
  FROM pick
 WHERE fm.id = pick.id;

-- 收敛后自检：仍有家庭存在多位活跃厨师 → 抛错回滚，避免带病上线
DO $$
DECLARE bad int;
BEGIN
  SELECT count(*) INTO bad FROM (
    SELECT family_id
      FROM family_members
     WHERE role = 'CHEF' AND status = 'active'
     GROUP BY family_id
    HAVING count(*) > 1
  ) t;
  IF bad > 0 THEN
    RAISE EXCEPTION '单厨师收敛失败：仍有 % 个家庭存在多位活跃厨师', bad;
  END IF;
END $$;

-- ============================================================
-- ② 单厨师部分唯一索引
-- ============================================================
-- 注意：部分唯一索引无法声明为 DEFERRABLE，因此「先降级、后升级」的
-- 两条 UPDATE 顺序是硬约束（见 0001 §1.3 与交接服务 accept 事务）。
CREATE UNIQUE INDEX IF NOT EXISTS uq_family_single_chef
  ON family_members (family_id)
  WHERE role = 'CHEF' AND status = 'active';

-- ============================================================
-- ③ 交接枚举
-- ============================================================
DO $$ BEGIN
  CREATE TYPE handover_direction AS ENUM ('CHEF_INVITE', 'DINER_APPLY');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE handover_status AS ENUM
    ('PENDING', 'ACCEPTED', 'REJECTED', 'CANCELLED', 'EXPIRED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ============================================================
-- ④ 交接申请表 + 约束 + 索引
-- ============================================================
CREATE TABLE IF NOT EXISTS chef_handover_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id     uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  -- 发起人：CHEF_INVITE 时为当前厨师；DINER_APPLY 时为申请食客
  initiator_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- 接收人：CHEF_INVITE 时为被点名的食客；DINER_APPLY 时为当前厨师
  target_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  direction     handover_direction NOT NULL,
  status        handover_status NOT NULL DEFAULT 'PENDING',
  message       text,
  -- 应答痕迹
  responded_by  uuid REFERENCES users(id),
  responded_at  timestamptz,
  -- 惰性过期（默认 24h）
  expires_at    timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT chk_handover_not_self CHECK (initiator_id <> target_id),
  CONSTRAINT chk_handover_message_length
    CHECK (message IS NULL OR char_length(message) BETWEEN 1 AND 200),
  -- 终态必须留下应答时间；PENDING 必须没有应答痕迹
  CONSTRAINT chk_handover_terminal_shape CHECK (
    (status = 'PENDING' AND responded_at IS NULL)
    OR (status <> 'PENDING' AND responded_at IS NOT NULL)
  )
);

-- 每个家庭同一时刻至多 1 条 PENDING（并发双发起由该索引兜底）
CREATE UNIQUE INDEX IF NOT EXISTS uq_handover_pending
  ON chef_handover_requests (family_id)
  WHERE status = 'PENDING';

-- 家庭内历史列表（成员页「交接记录」）
CREATE INDEX IF NOT EXISTS idx_handover_family_created
  ON chef_handover_requests (family_id, created_at DESC);

-- 「我需要处理的申请」快捷查询
CREATE INDEX IF NOT EXISTS idx_handover_target_pending
  ON chef_handover_requests (target_id)
  WHERE status = 'PENDING';

CREATE INDEX IF NOT EXISTS idx_handover_initiator_pending
  ON chef_handover_requests (initiator_id)
  WHERE status = 'PENDING';

-- ============================================================
-- ⑤ dishes 归属索引（支撑 scope=MINE / scope=CHEF_MENU）
-- ============================================================
CREATE INDEX IF NOT EXISTS idx_dishes_family_creator
  ON dishes (family_id, created_by)
  WHERE deleted_at IS NULL;

-- ============================================================
-- ⑥ meal_orders 增列 + 回填
-- ============================================================
ALTER TABLE meal_orders
  ADD COLUMN IF NOT EXISTS chef_user_id  uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS cancelled_by  uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS cancelled_at  timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_reason text;

-- 回填历史单：优先用锁单人（v1.0 里锁单的一定是当时的大厨），否则取家庭当前唯一厨师
UPDATE meal_orders o
   SET chef_user_id = COALESCE(
         o.locked_by,
         (SELECT m.user_id
            FROM family_members m
           WHERE m.family_id = o.family_id
             AND m.role = 'CHEF' AND m.status = 'active'
           LIMIT 1)
       )
 WHERE o.chef_user_id IS NULL;

-- 交接阻断与「我的厨房」查询
CREATE INDEX IF NOT EXISTS idx_orders_family_chef_status
  ON meal_orders (family_id, chef_user_id, status);

-- ============================================================
-- ⑦ 历史 PENDING 语义清理（v1.0 无此表，正常升级路径为空操作）
-- ============================================================
UPDATE chef_handover_requests
   SET status = 'CANCELLED',
       responded_at = COALESCE(responded_at, now()),
       responded_by = COALESCE(responded_by, initiator_id),
       updated_at = now()
 WHERE status = 'PENDING' AND expires_at <= now();

COMMIT;
