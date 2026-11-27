-- Eatzy · v2.4 Wave A：餐次外出/访客、今日推荐、家庭忌口档案
-- 手写、幂等、单事务；可重复执行。
-- 执行：psql "$DATABASE_URL" -f drizzle/0010_v24_meal_slot_and_preferences.sql

BEGIN;

-- ① 家庭成员常驻忌口 / 偏好（仅家庭内可见；注销时清空）
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS dietary_avoid_tags jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS dietary_note text;

DO $$
BEGIN
  ALTER TABLE users ADD CONSTRAINT chk_users_dietary_tags_array
    CHECK (
      jsonb_typeof(dietary_avoid_tags) = 'array'
      AND jsonb_array_length(dietary_avoid_tags) <= 12
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$
BEGIN
  ALTER TABLE users ADD CONSTRAINT chk_users_dietary_note_len
    CHECK (dietary_note IS NULL OR char_length(dietary_note) BETWEEN 1 AND 80);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ② 大厨「今日推荐 / 清冰箱」（按上海日历日，读时判定，不建定时任务）
ALTER TABLE dishes ADD COLUMN IF NOT EXISTS featured_date varchar(10);
ALTER TABLE dishes ADD COLUMN IF NOT EXISTS featured_note text;

DO $$
BEGIN
  ALTER TABLE dishes ADD CONSTRAINT chk_dishes_featured_date_fmt
    CHECK (featured_date IS NULL OR featured_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$
BEGIN
  ALTER TABLE dishes ADD CONSTRAINT chk_dishes_featured_note_len
    CHECK (featured_note IS NULL OR char_length(featured_note) BETWEEN 1 AND 30);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$
BEGIN
  ALTER TABLE dishes ADD CONSTRAINT chk_dishes_featured_shape
    CHECK (
      (featured_date IS NULL AND featured_note IS NULL)
      OR featured_date IS NOT NULL
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS idx_dishes_featured_date
  ON dishes (family_id, featured_date)
  WHERE featured_date IS NOT NULL AND deleted_at IS NULL;

-- ③ 餐次计划：外出聚餐 + 今日有客（同一槽位一行）
CREATE TABLE IF NOT EXISTS meal_slot_settings (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id        uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  meal_date        varchar(10) NOT NULL,
  meal_type        varchar(16) NOT NULL,
  dine_out         boolean NOT NULL DEFAULT false,
  venue_name       text,
  dine_out_note    text,
  guest_count      integer NOT NULL DEFAULT 0,
  dine_out_set_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  dine_out_set_at  timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  ALTER TABLE meal_slot_settings ADD CONSTRAINT chk_meal_slot_type
    CHECK (meal_type IN ('BREAKFAST', 'LUNCH', 'DINNER'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$
BEGIN
  ALTER TABLE meal_slot_settings ADD CONSTRAINT chk_meal_slot_date_fmt
    CHECK (meal_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$
BEGIN
  ALTER TABLE meal_slot_settings ADD CONSTRAINT chk_meal_slot_guest_range
    CHECK (guest_count BETWEEN 0 AND 12);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$
BEGIN
  ALTER TABLE meal_slot_settings ADD CONSTRAINT chk_meal_slot_venue_len
    CHECK (venue_name IS NULL OR char_length(venue_name) BETWEEN 1 AND 40);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$
BEGIN
  ALTER TABLE meal_slot_settings ADD CONSTRAINT chk_meal_slot_note_len
    CHECK (dine_out_note IS NULL OR char_length(dine_out_note) BETWEEN 1 AND 80);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 撤销外出必须把外出字段全部清空；开启外出时 venue/note 可空（只标记「外出」）
DO $$
BEGIN
  ALTER TABLE meal_slot_settings ADD CONSTRAINT chk_meal_slot_dine_out_shape
    CHECK (
      (dine_out = false
        AND venue_name IS NULL
        AND dine_out_note IS NULL
        AND dine_out_set_by IS NULL
        AND dine_out_set_at IS NULL)
      OR dine_out = true
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_meal_slot_settings_slot
  ON meal_slot_settings (family_id, meal_date, meal_type);

CREATE INDEX IF NOT EXISTS idx_meal_slot_settings_family_date
  ON meal_slot_settings (family_id, meal_date);

-- 记录页只关心「确实外出」的槽位
CREATE INDEX IF NOT EXISTS idx_meal_slot_settings_dine_out
  ON meal_slot_settings (family_id, meal_date)
  WHERE dine_out;

-- ④ 12 位访客 + 20 位家庭成员 → diners_count 上限由 20 放宽到 32
ALTER TABLE meal_orders DROP CONSTRAINT IF EXISTS meal_orders_diners_count_range;
DO $$
BEGIN
  ALTER TABLE meal_orders ADD CONSTRAINT meal_orders_diners_count_range
    CHECK (diners_count IS NULL OR diners_count BETWEEN 1 AND 32);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

COMMIT;
