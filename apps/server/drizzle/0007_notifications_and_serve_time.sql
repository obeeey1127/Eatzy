-- Eatzy · v2.0 多人就餐协同与站内通知中心
-- 对应 shared：NOTIFICATION_TYPES / NotificationSchema / ServeTimePlanSchema /
-- WS_EVENTS.NOTIFICATION_CREATED / WS_EVENTS.ORDER_ATTENDANCE_WITHDRAWN /
-- ERROR_CODES.E4012-E4015 / E6001。
-- 手写、幂等、单事务；可重复执行。
-- 执行：psql "$DATABASE_URL" -f drizzle/0007_notifications_and_serve_time.sql

BEGIN;

-- ① 个人期望开饭时间（与 RSVP 同生共死）
ALTER TABLE meal_attendances
  ADD COLUMN IF NOT EXISTS expected_serve_time varchar(5);

DO $$
BEGIN
  ALTER TABLE meal_attendances
    ADD CONSTRAINT meal_attendances_serve_time_fmt
    CHECK (
      expected_serve_time IS NULL
      OR expected_serve_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- ② 站内通知（按接收人落库；read_at IS NULL = 未读）
CREATE TABLE IF NOT EXISTS notifications (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id         uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  recipient_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type              varchar(48) NOT NULL,
  title             text NOT NULL,
  body              text NOT NULL,
  order_id          uuid REFERENCES meal_orders(id) ON DELETE SET NULL,
  meal_date         varchar(10),
  meal_type         varchar(16),
  payload           jsonb NOT NULL DEFAULT '{}'::jsonb,
  dedupe_key        text,
  read_at           timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_recipient_time
  ON notifications (recipient_user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_unread
  ON notifications (recipient_user_id)
  WHERE read_at IS NULL;

-- 幂等批处理（如 15 天自动好评扫描）用；普通事件不填
CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_dedupe
  ON notifications (recipient_user_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL;

COMMIT;
