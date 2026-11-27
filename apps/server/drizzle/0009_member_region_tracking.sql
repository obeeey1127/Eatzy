-- Eatzy · v2.3 家庭异地跟踪（城市脱敏解析 / 长期异地判定 / 菜品道数上限）。
--
-- 隐私底线：这里**只**落库脱敏后的城市级字符串（如 '沈阳市'），
-- 绝不存储裸 IP，也不存储解析所需的原始报文。IP 仅在内存在线解析后即丢弃。
--
-- 语义：
--   users.last_region             最近一次解析出的城市名（null = 未采集）
--   users.last_region_updated_at  上次写入时间（节流：同城 1 小时内不重复写库）
--   family_members.away_since     与本家庭大厨连续的异地起始时间（null = 同城/未采集）
--
-- 手写、幂等、单事务；可重复执行。
-- 执行：psql "$DATABASE_URL" -f drizzle/0009_member_region_tracking.sql

BEGIN;

-- ① 账号级最近活跃城市（城市名，非 IP）
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_region text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_region_updated_at timestamptz;

-- ② 家庭成员级连续异地起始时间
ALTER TABLE family_members ADD COLUMN IF NOT EXISTS away_since timestamptz;

-- ③ 便于按城市做运营统计/排障（不涉及个人定位精度）
CREATE INDEX IF NOT EXISTS idx_users_last_region
  ON users (last_region)
  WHERE last_region IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_members_away_since
  ON family_members (family_id)
  WHERE away_since IS NOT NULL AND status = 'active';

COMMIT;
