-- Eatzy · PostgreSQL 16 初始化迁移
-- 与 docs/03-database-and-api.md §2 DDL 等价，外加合规审计表 delete_audit_logs。
-- 执行：psql "$DATABASE_URL" -f drizzle/0000_init.sql

BEGIN;

-- ============ 扩展 ============
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pgcrypto; -- gen_random_uuid()（PG13+ 内置，此处兜底）

-- ============ 枚举 ============
DO $$ BEGIN
  CREATE TYPE user_status AS ENUM ('active', 'deleted');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE member_role AS ENUM ('CHEF', 'DINER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE member_status AS ENUM ('active', 'left');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE dish_status AS ENUM ('CAN_COOK', 'WANT_TO_TRY');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE dish_category AS ENUM ('MEAT', 'VEGETABLE', 'SOUP', 'STAPLE', 'DESSERT', 'OTHER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE meal_type AS ENUM ('BREAKFAST', 'LUNCH', 'DINNER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE order_status AS ENUM ('OPEN', 'LOCKED', 'APPROVED', 'COMPLETED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE item_status AS ENUM ('PENDING', 'CONFIRMED', 'REJECTED', 'ADJUSTED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE ingredient_cat AS ENUM ('MAIN', 'AUXILIARY', 'SEASONING');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE push_provider AS ENUM ('APNS', 'XIAOMI', 'HUAWEI', 'OPPO', 'VIVO', 'JPUSH');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ============ 账号域 ============
CREATE TABLE IF NOT EXISTS users (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email               citext UNIQUE NOT NULL,
  nickname            text NOT NULL DEFAULT '新朋友',
  avatar_url          text,
  status              user_status NOT NULL DEFAULT 'active',
  delete_requested_at timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS credentials (
  user_id         uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  password_hash   text NOT NULL,
  failed_attempts int NOT NULL DEFAULT 0,
  locked_until    timestamptz,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS external_identities (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider         text NOT NULL,
  provider_user_id text NOT NULL,
  raw_profile      jsonb,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_extident_provider_user UNIQUE (provider, provider_user_id)
);
CREATE INDEX IF NOT EXISTS idx_extident_user ON external_identities(user_id);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  text NOT NULL,
  device_name text,
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_refresh_token_hash UNIQUE (token_hash)
);
CREATE INDEX IF NOT EXISTS idx_refresh_user ON refresh_tokens(user_id);

-- ============ 家庭域 ============
CREATE TABLE IF NOT EXISTS families (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 30),
  created_by uuid NOT NULL REFERENCES users(id),
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS family_members (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role      member_role NOT NULL DEFAULT 'DINER',
  status    member_status NOT NULL DEFAULT 'active',
  joined_at timestamptz NOT NULL DEFAULT now(),
  left_at   timestamptz,
  CONSTRAINT uq_family_member UNIQUE (family_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_members_user ON family_members(user_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_members_family ON family_members(family_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS invite_codes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id  uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  code       varchar(8) UNIQUE NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  expires_at timestamptz NOT NULL,
  max_uses   int NOT NULL DEFAULT 20,
  used_count int NOT NULL DEFAULT 0,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_invite_family ON invite_codes(family_id);

-- ============ 菜品域 ============
CREATE TABLE IF NOT EXISTS dishes (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id          uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  name               text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 50),
  cover_url          text,
  category           dish_category NOT NULL DEFAULT 'OTHER',
  status             dish_status NOT NULL DEFAULT 'CAN_COOK',
  prep_time_minutes  int CHECK (prep_time_minutes IS NULL OR prep_time_minutes BETWEEN 1 AND 600),
  my_notes           text,
  external_links     jsonb NOT NULL DEFAULT '[]',
  source_type        text NOT NULL DEFAULT 'MANUAL',
  success_cook_count int NOT NULL DEFAULT 0,
  created_by         uuid NOT NULL REFERENCES users(id),
  deleted_at         timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_dishes_family ON dishes(family_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_dishes_family_status ON dishes(family_id, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_dishes_family_cat ON dishes(family_id, category) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS dish_ingredients (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dish_id          uuid NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
  name_normalized  text NOT NULL,
  display_name     text NOT NULL,
  amount           numeric(10,3),
  unit             text,
  unit_group       text,
  category         ingredient_cat NOT NULL DEFAULT 'MAIN',
  is_pantry_staple boolean NOT NULL DEFAULT false,
  sort_order       int NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_dish_ing_dish ON dish_ingredients(dish_id);
CREATE INDEX IF NOT EXISTS idx_dish_ing_name ON dish_ingredients(name_normalized);

-- ============ 点单域 ============
CREATE TABLE IF NOT EXISTS meal_orders (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id    uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  meal_date    date NOT NULL,
  meal_type    meal_type NOT NULL,
  status       order_status NOT NULL DEFAULT 'OPEN',
  note         text,
  locked_by    uuid REFERENCES users(id),
  locked_at    timestamptz,
  approved_at  timestamptz,
  completed_at timestamptz,
  version      int NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
-- 同一家庭同一餐次最多一张「活跃」订单（取消的除外）
CREATE UNIQUE INDEX IF NOT EXISTS uq_order_slot_active
  ON meal_orders(family_id, meal_date, meal_type)
  WHERE status <> 'CANCELLED';
CREATE INDEX IF NOT EXISTS idx_orders_family_date ON meal_orders(family_id, meal_date DESC);

CREATE TABLE IF NOT EXISTS order_items (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id      uuid NOT NULL REFERENCES meal_orders(id) ON DELETE CASCADE,
  family_id     uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  requester_id  uuid NOT NULL REFERENCES users(id),
  dish_id       uuid NOT NULL REFERENCES dishes(id),
  dish_name     text NOT NULL,
  quantity      int NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 20),
  remark        text,
  status        item_status NOT NULL DEFAULT 'PENDING',
  reject_reason text,
  adjustment    jsonb,
  decided_by    uuid REFERENCES users(id),
  decided_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_items_requester ON order_items(requester_id, created_at DESC);

-- ============ 采购域 ============
CREATE TABLE IF NOT EXISTS shopping_list_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id         uuid NOT NULL REFERENCES meal_orders(id) ON DELETE CASCADE,
  family_id        uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  name_normalized  text NOT NULL,
  display_text     text NOT NULL,
  display_parts    jsonb NOT NULL DEFAULT '[]',
  total_amount     numeric(12,3),
  unit             text,
  unit_group       text NOT NULL,
  category         ingredient_cat NOT NULL,
  is_pantry_staple boolean NOT NULL DEFAULT false,
  is_manual        boolean NOT NULL DEFAULT false,
  sources          jsonb NOT NULL DEFAULT '[]',
  is_bought        boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_shop_order ON shopping_list_items(order_id, category);

-- ============ 复盘域 ============
CREATE TABLE IF NOT EXISTS cooking_reviews (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id  uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  dish_id    uuid NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
  order_id   uuid REFERENCES meal_orders(id),
  author_id  uuid NOT NULL REFERENCES users(id),
  content    text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_reviews_dish ON cooking_reviews(dish_id, created_at DESC);

-- ============ 设备域 ============
CREATE TABLE IF NOT EXISTS device_push_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id  text NOT NULL,
  provider   push_provider NOT NULL,
  token      text NOT NULL,
  platform   text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_push_user_device UNIQUE (user_id, device_id)
);

-- ============ 合规审计域 ============
-- 只记录时间/动作/原因码，不记录任何用户内容（§7.1）
CREATE TABLE IF NOT EXISTS delete_audit_logs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL,
  action      text NOT NULL,
  reason_code text,
  metadata    jsonb NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_delete_audit_user ON delete_audit_logs(user_id);

COMMIT;
