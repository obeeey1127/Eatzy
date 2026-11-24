-- Eatzy · v1.8 餐次「是否回家吃饭」就餐确认（O18 / O19）
-- 对应 packages/shared：ATTENDANCE_STATUSES / MealAttendanceListResponseSchema /
-- SetMealAttendanceRequestSchema / WS_EVENTS.MEAL_ATTENDANCE_UPDATED /
-- ERROR_CODES.ORDER_DINER_NOT_ATTENDING（E4011）。
-- 手写、幂等、单事务；可重复执行。
-- 执行：psql "$DATABASE_URL" -f drizzle/0006_meal_attendance.sql

BEGIN;

CREATE TABLE IF NOT EXISTS meal_attendances (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id  uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  meal_date  varchar(10) NOT NULL,
  meal_type  varchar(16) NOT NULL,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status     varchar(16) NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 状态取值约束（可重入：约束已存在时忽略 duplicate_object）
DO $$
BEGIN
  ALTER TABLE meal_attendances
    ADD CONSTRAINT meal_attendances_status_check
    CHECK (status IN ('DINING', 'NOT_DINING'));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 同一家庭同一餐次同一成员只有一条记录（UPSERT 的冲突目标）。
CREATE UNIQUE INDEX IF NOT EXISTS uq_meal_attendance_slot_user
  ON meal_attendances (family_id, meal_date, meal_type, user_id);

-- 按家庭 + 日期批量读取（三餐看板）。
CREATE INDEX IF NOT EXISTS idx_meal_attendance_family_date
  ON meal_attendances (family_id, meal_date);

COMMIT;
