-- Eatzy · v2.4 Wave B：出锅实拍 / 家庭餐桌日记
-- 手写、幂等、单事务；可重复执行。
-- 执行：psql "$DATABASE_URL" -f drizzle/0011_v24_meal_photos.sql

BEGIN;

CREATE TABLE IF NOT EXISTS meal_photos (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id    uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  meal_date    varchar(10) NOT NULL,
  meal_type    varchar(16) NOT NULL,
  dish_id      uuid REFERENCES dishes(id) ON DELETE SET NULL,
  uploader_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- 形如 familyId/202611/<sha256前16位>；三档文件名由服务端派生
  storage_key  text NOT NULL,
  caption      text,
  created_at   timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  ALTER TABLE meal_photos ADD CONSTRAINT chk_meal_photo_type
    CHECK (meal_type IN ('BREAKFAST', 'LUNCH', 'DINNER'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$
BEGIN
  ALTER TABLE meal_photos ADD CONSTRAINT chk_meal_photo_date_fmt
    CHECK (meal_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$
BEGIN
  ALTER TABLE meal_photos ADD CONSTRAINT chk_meal_photo_caption_len
    CHECK (caption IS NULL OR char_length(caption) BETWEEN 1 AND 120);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$
BEGIN
  ALTER TABLE meal_photos ADD CONSTRAINT chk_meal_photo_storage_key_len
    CHECK (char_length(storage_key) BETWEEN 1 AND 300);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 同槽位同一张图重复上传 → 幂等返回已有记录
CREATE UNIQUE INDEX IF NOT EXISTS uq_meal_photo_slot_image
  ON meal_photos (family_id, meal_date, meal_type, storage_key);

CREATE INDEX IF NOT EXISTS idx_meal_photos_slot
  ON meal_photos (family_id, meal_date, meal_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_meal_photos_range
  ON meal_photos (family_id, meal_date);

CREATE INDEX IF NOT EXISTS idx_meal_photos_uploader
  ON meal_photos (uploader_id);

CREATE INDEX IF NOT EXISTS idx_meal_photos_dish
  ON meal_photos (dish_id)
  WHERE dish_id IS NOT NULL;

COMMIT;
