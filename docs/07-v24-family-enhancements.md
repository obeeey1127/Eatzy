# Eatzy v2.4 · 家庭生活化进阶与餐桌日记 — 技术方案

> 状态：待评审 / 可直接指导前后端并行落地  
> 范围：Wave A（6 项规则与提效）+ Wave B（出锅实拍与家庭美食相册）  
> 原则：一次架构统筹、两波交付；所有编号与现有代码零冲突；能复用绝不新建。

---

## 0. 现状核对（写方案前已逐文件确认）

| 契约项 | 仓库现状 | v2.4 规划 | 冲突检查 |
|---|---|---|---|
| 数据库迁移 | `0000_init` ~ `0009_member_region_tracking` | `0010`、`0011` | ✅ 无冲突 |
| 错误码 | 已用到 `E4017`（`MEAL_ATTENDANCE_AWAY_ONLY_DINING`） | `E4018` ~ `E4027` | ✅ 无冲突 |
| API 编号 | A1–A10、F1–F13、D1–D7、O1–O21、N1–N3、X1–X3 | A11、D8、O22–O29 | ✅ 无冲突 |
| 餐次锁 | `slotLock(familyId, mealDate, mealType)` → `pg_advisory_xact_lock(hashtext(fid), hashtext('date:type'))` | 全部餐次写入复用 | ✅ 不新增锁 |
| 就餐确认表 | `meal_attendances`，唯一键 `(family_id, meal_date, meal_type, user_id)` | 不改结构，只联查 | ✅ 零迁移 |
| 订单槽唯一 | `uq_order_slot_active (family_id, meal_date, meal_type) WHERE status <> 'CANCELLED'` | 外出取消后允许重新开单 | ✅ 语义兼容 |
| 图片管线 | `ImageProcessingService` + `LocalDiskStorageService`，三档 WebP、5MB、sharp 顺序处理 | Wave B 直接复用 | ✅ 不新增处理链路 |
| 时区 | `toShanghaiSnapshot()` 返回 `{ today, minutes }` | 今日推荐/外出截止全部复用 | ✅ |
| 菜品上限 | `computeHouseholdDishCap(members)`（shared 纯函数） | 增加可选 `guestCount` | ✅ 向后兼容 |
| 通知/WS | `NOTIFICATION_TYPES`、`WS_EVENTS` 均为集中常量 | 只追加，不改旧值 | ✅ |

---

## 1. 全局架构总览与分波边界

### 1.1 两波交付

| 波次 | 内容 | 依赖 | 交付特征 |
|---|---|---|---|
| **Wave A** | ① 本餐/全天外出 `DINE_OUT` ② 今日有客 `guestCount` ③ 今日推荐 ④ 家庭忌口档案 ⑤ 照这顿点 ⑥ 顺路带菜 + 离线打勾队列 | 仅现有 `meal_attendances` / `meal_orders` / `dishes` / `users` | 迁移 `0010`；无新图片存储 |
| **Wave B** | ⑦ 出锅实拍打卡 + 家庭餐桌日记相册 | Wave A 的餐次/记录页骨架 + 现有 `uploads` | 迁移 `0011`；复用 sharp/WebP |

### 1.2 核心架构决策（先拍板，避免实现期反复）

1. **外出状态与访客数共用一张轻量餐次计划表 `meal_slot_settings`**，唯一键 `(family_id, meal_date, meal_type)`。
   - 理由：两者都是「餐次级、大厨设置、按餐次读取」；O18、O1、记录页都按同一槽位键联查。拆两张表会带来双倍 upsert、双倍锁、双倍空行判断，且无法用一个 `slotLock` 保证「先取消订单再切外出」的原子性。
   - 并发：所有写操作在 `slotLock` 事务内 `UPSERT`，与 O2/O19/O20 串行；读操作无锁。
   - 零冗余：`dineOut=false` 时 `venueName/dineOutNote/setBy/setAt` 全部为 `NULL`；`guestCount` 独立保留，撤销外出后无需重填。
2. **今日推荐不建表、不定时任务**：`dishes.featured_date` 存上海日历日，读取时 `featured_date === todayShanghai` 才算今日推荐；跨 0 点自然失效。
3. **「照这顿点」纯客户端闭环**：现有 O1/O18/D1 + `dishMatchesMealType` + `dishLimit` 已足够，不新增后端接口，避免过度设计。
4. **离线打勾采用「本地乐观 + 幂等重放 + 最后写入胜出」**：队列按 `orderId:itemId` 合并，只保留最新目标值；终态错误丢弃，网络/5xx 保留重试。
5. **外出与订单状态严格互斥**：`dineOut=true` ⇒ 本餐不存在 `OPEN/LOCKED/APPROVED/COMPLETED` 订单；`APPROVED/COMPLETED` 永不允许切外出。
6. **忌口档案挂在 `users` 上，家庭内可见、注销即清空**；不做跨家庭下发。

### 1.3 模块依赖方向（避免循环依赖）

```
shared (schemas/enums/errors/routes/pure-functions)
   ↑                         ↑
server: MealSlotsModule ──→ OrdersModule (注入 OrdersService.cancelWithinTx)
        MealAttendanceService ──→ Repositories.mealSlotSettings（只读，不注入服务）
        MealPhotosModule ──→ UploadsModule
mobile: api-client/remote/mock/store ──→ shared 纯函数
```

- `MealSlotsService` 可注入 `OrdersService`（单向：餐次设置 → 订单取消）。
- `OrdersService` **不注入** `MealSlotsService`，只通过 `tx.mealSlotSettings` 读取设置，杜绝循环依赖。

---

## 2. 数据库迁移规划

### 2.1 `0010_v24_meal_slot_and_preferences.sql`（Wave A）

覆盖：忌口档案、今日推荐、餐次计划（外出 + 访客）、`diners_count` 上限扩容。

```sql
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
```

**索引与联查说明**

| 查询 | 走索引 |
|---|---|
| O18 单日三餐 | `uq_meal_slot_settings_slot`（点查）或 `idx_meal_slot_settings_family_date` |
| 记录页区间 | `idx_meal_slot_settings_family_date` + 部分索引 `idx_meal_slot_settings_dine_out` |
| 今日推荐置顶 | `idx_dishes_featured_date` |
| 忌口 | 随 `users` 主键读取，无需额外索引 |

**注销合规**

- `AccountPurgeService.purgeAccount()` 在匿名化 `users` 时追加：`dietary_avoid_tags = '[]'`、`dietary_note = NULL`。
- `meal_slot_settings.dine_out_set_by` 用 `ON DELETE SET NULL`；即使将来物理删除用户，也只丢失「谁标记的」，不泄露个人内容。
- 外出记录属于家庭日记，不随个人注销删除；但标记人身份被清空。

---

### 2.2 `0011_v24_meal_photos.sql`（Wave B）

> 表名用 `meal_photos` 而非 `meal_order_photos`：外出聚餐没有订单，照片必须按 `(family_id, meal_date, meal_type)` 归档；`dish_id` 只做可选关联，避免为外出场景制造空 `order_id`。

```sql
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
```

**孤儿文件与注销清理**

1. 删除照片：先删 DB 行；**仅当同一 `storage_key` 已无其他照片行引用时**，再删除 `_cover/_thumb/_original.webp` 三个文件（`StorageService.delete` 对 ENOENT 静默）。同一张图可被上传到不同餐次，文件是内容寻址共享的，不能盲删。
2. 若该照片正被用作 `dishes.cover_url`：删除时把对应菜品 `cover_url` 置 `NULL`，避免裂图。
3. 注销：`AccountPurgeService` 在匿名化前调用 `mealPhotos.deleteAllByUploader(userId)`，逐个删除文件；**同样先检查 `storage_key` 是否仍被其他照片引用**；若其中含菜品封面，同样清空封面。
4. 上传成功但 DB 写入失败：catch 中 best-effort 删除刚写入的三档文件。
5. 第 7 张触发 `E4022`：sharp 已写入的文件同样在 catch 中 best-effort 删除，避免孤儿。
6. 菜品软删除：`dish_id ON DELETE SET NULL` 不会触发（软删）；照片保留为家庭日记，UI 显示「原菜品已删除」。

---

## 3. `@eatzy/shared` 契约清单

### 3.1 常量 / 枚举

```ts
// enums.ts（追加）
export const DIETARY_AVOID_TAGS = [
  '不吃香菜', '不吃葱姜蒜', '海鲜过敏', '不吃辣', '少油少盐',
  '不吃内脏', '素食', '乳糖不耐', '花生过敏', '不吃鸡蛋',
  '不吃牛肉', '不吃羊肉',
] as const;
export const DietaryAvoidTagSchema = z.enum(DIETARY_AVOID_TAGS);
export type DietaryAvoidTag = z.infer<typeof DietaryAvoidTagSchema>;

export const MEAL_SLOT_LIMITS = {
  guestCountMax: 12,
  venueNameMax: 40,
  dineOutNoteMax: 80,
  dietaryTagsMax: 8,
  dietaryNoteMax: 80,
  featuredNoteMax: 30,
  mealPhotosPerSlot: 6,
  mealPhotoCaptionMax: 120,
} as const;
```

`NOTIFICATION_TYPES` 追加（只追加，不改旧值）：

```ts
'ORDER_DINE_OUT_SET',      // 本餐外出
'ORDER_DINE_OUT_REVOKED',  // 外出已撤销
```

`NOTIFICATION_TYPE_LABELS` 同步追加：`'本餐外出'`、`'外出已撤销'`。

### 3.2 错误码 `E4018` ~ `E4027`

| 常量 | 码 | HTTP | 文案 | 触发点 |
|---|---|---|---|---|
| `ORDER_SLOT_DINE_OUT` | E4018 | 409 | 本餐已外出聚餐，暂不可点菜或确认回家 | O2/O19/O20 |
| `MEAL_SLOT_SETTINGS_CLOSED` | E4019 | 409 | 该餐次已结束，或当前外出状态不允许这项修改 | O23/O24 |
| `MEAL_SLOT_DINE_OUT_CONFIRM_REQUIRED` | E4020 | 409 | 本餐已有进行中的点单，请确认取消后再标记外出 | O23/O24 |
| `MEAL_SLOT_DINE_OUT_BLOCKED` | E4021 | 409 | 本餐已开火或已完成，不能切换为外出聚餐 | O23/O24 |
| `MEAL_PHOTO_LIMIT_EXCEEDED` | E4022 | 409 | 每餐次最多 6 张实拍照片 | O26 |
| `MEAL_PHOTO_NOT_FOUND` | E4023 | 404 | 照片不存在或不属于本家庭 | O28/O29 |
| `MEAL_PHOTO_FORBIDDEN` | E4024 | 403 | 仅上传者或大厨可操作这张照片 | O28/O29 |
| `MEAL_PHOTO_SLOT_NOT_READY` | E4025 | 409 | 该餐次尚未开始或没有可记录的用餐 | O26 |
| `MEAL_SLOT_NOT_DINE_OUT` | E4026 | 409 | 本餐尚未标记外出，不能填写或补记外出地点/备注 | O23/O25 |
| `MEAL_PHOTO_DISH_INVALID` | E4027 | 400 | 照片关联的菜品不在本餐订单中 | O26/O29 |

`ERROR_MESSAGES`、`ERROR_HTTP_STATUS` 两个 `Record<ErrorCode, ...>` 必须同步补齐（TS 穷尽检查会强制）。

### 3.3 API 路由（新增，编号零冲突）

```ts
// api-routes.ts（追加）
auth: {
  // ...existing A1-A10
  dietary: `${API_PREFIX}/auth/me/dietary`,                    // A11
},

dishes: {
  // ...existing D1-D7
  featured: (fid: string, dishId: string) =>
    `${API_PREFIX}/families/${fid}/dishes/${dishId}/featured`, // D8
},

// 新增域：餐次计划与餐桌日记（O22-O29）
mealSlots: {
  settings: (fid: string) =>
    `${API_PREFIX}/families/${fid}/meal-slot-settings`,        // O22 GET / O23 PUT
  bulkDineOut: (fid: string) =>
    `${API_PREFIX}/families/${fid}/meal-slot-settings/bulk-dine-out`, // O24
  dineOutNote: (fid: string) =>
    `${API_PREFIX}/families/${fid}/meal-slot-settings/dine-out-note`, // O25
  photos: (fid: string) =>
    `${API_PREFIX}/families/${fid}/meal-photos`,               // O26 POST / O27 GET
  photo: (fid: string, photoId: string) =>
    `${API_PREFIX}/families/${fid}/meal-photos/${photoId}`,    // O28 DELETE
  photoDishCover: (fid: string, photoId: string) =>
    `${API_PREFIX}/families/${fid}/meal-photos/${photoId}/dish-cover`, // O29
},
```

| # | 方法 路径 | 鉴权 | 说明 |
|---|---|---|---|
| A11 | `PUT /v1/auth/me/dietary` | User | 设置本人忌口胶囊 + 备注 |
| D8 | `PUT /v1/families/:fid/dishes/:dishId/featured` | Chef | 设置/取消自己名下菜品的今日推荐 |
| O22 | `GET /v1/families/:fid/meal-slot-settings?date=&fromDate=&toDate=` | User | 读餐次计划（外出/访客） |
| O23 | `PUT /v1/families/:fid/meal-slot-settings` | Chef | 单餐次 upsert：外出开关 / 地点 / 备注 / 访客数 |
| O24 | `POST /v1/families/:fid/meal-slot-settings/bulk-dine-out` | Chef | 今日全天/选定餐次批量外出（部分成功） |
| O25 | `PATCH /v1/families/:fid/meal-slot-settings/dine-out-note` | User | 家庭成员补记外出备注 |
| O26 | `POST /v1/families/:fid/meal-photos` | User | multipart 上传实拍（≤6 张/餐次） |
| O27 | `GET /v1/families/:fid/meal-photos?mealDate=&mealType=&fromDate=&toDate=` | User | 按餐次/区间读照片 |
| O28 | `DELETE /v1/families/:fid/meal-photos/:photoId` | User | 上传者或大厨删除 |
| O29 | `POST /v1/families/:fid/meal-photos/:photoId/dish-cover` | User | 一键设为关联菜品封面 |

> 控制器注册顺序：`bulk-dine-out`、`dine-out-note` 必须放在任何 `:param` 路由之前，避免被参数路由吞掉。

### 3.4 Schema 新增 / 扩展

> 统一约定：所有可空文本字段先 `trim()`，空串一律归一为 `null`；Zod 负责长度/枚举，服务端负责空串归一。

#### `schemas/auth.ts`

```ts
export const UserProfileSchema = z.object({
  // ...existing
  dietaryAvoidTags: z.array(DietaryAvoidTagSchema).default([]),
  dietaryNote: z.string().nullable().default(null),
});

// A11
export const UpdateDietaryProfileRequestSchema = z.object({
  dietaryAvoidTags: z.array(DietaryAvoidTagSchema)
    .max(MEAL_SLOT_LIMITS.dietaryTagsMax)
    .default([]),
  dietaryNote: z.string().trim().max(MEAL_SLOT_LIMITS.dietaryNoteMax)
    .nullable().optional(),
});
export const DietaryProfileResponseSchema = z.object({ user: UserProfileSchema });
```

#### `schemas/family.ts`

```ts
export const FamilyMemberSchema = z.object({
  // ...existing
  dietaryAvoidTags: z.array(DietaryAvoidTagSchema).default([]),
  dietaryNote: z.string().nullable().default(null),
});
```

#### `schemas/order.ts`

```ts
// MealAttendanceEntrySchema 追加（家庭成员信息，家庭内可见）
dietaryAvoidTags: z.array(DietaryAvoidTagSchema).default([]),
dietaryNote: z.string().nullable().default(null),

// MealSlotAttendanceSchema 追加
dineOut: z.boolean().default(false),
venueName: z.string().nullable().default(null),
dineOutNote: z.string().nullable().default(null),
guestCount: z.number().int().min(0).max(12).default(0),
dietaryAlerts: DietaryAlertSummarySchema.default({ tags: [], notes: [], hasAlerts: false }),

// 人数上限随 0010 放宽
dinersCount: z.number().int().min(1).max(32).nullable().optional(), // MealOrderSchema
dinersCount: z.number().int().min(1).max(32).nullable().optional(), // CreateOrAppendOrderRequestSchema
```

> `diningCount` 语义升级为「确认回家成员数 + `guestCount`」，仍恒 `>= 1`；`dishLimit` 同样含访客数。

#### 新文件 `schemas/meal-slot.ts`

```ts
export const MealSlotSettingSchema = z.object({
  familyId: UuidSchema,
  mealDate: CalendarDateSchema,
  mealType: MealTypeSchema,
  dineOut: z.boolean(),
  venueName: z.string().nullable(),
  dineOutNote: z.string().nullable(),
  guestCount: z.number().int().min(0).max(12),
  dineOutSetBy: UuidSchema.nullable(),
  dineOutSetByName: z.string().nullable().optional(),
  dineOutSetAt: IsoDateTimeSchema.nullable(),
  updatedAt: IsoDateTimeSchema,
});

export const MealSlotSettingsQuerySchema = z.object({
  date: CalendarDateSchema.optional(),
  fromDate: CalendarDateSchema.optional(),
  toDate: CalendarDateSchema.optional(),
}).refine(
  (v) => v.date !== undefined || (v.fromDate !== undefined && v.toDate !== undefined),
  { message: '请提供 date 或 fromDate + toDate' },
);
export const MealSlotSettingsResponseSchema = z.object({
  settings: z.array(MealSlotSettingSchema),
});

export const UpdateMealSlotSettingRequestSchema = z.object({
  mealDate: CalendarDateSchema,
  mealType: MealTypeSchema,
  dineOut: z.boolean().optional(),
  venueName: z.string().trim().max(40).nullable().optional(),
  dineOutNote: z.string().trim().max(80).nullable().optional(),
  guestCount: z.number().int().min(0).max(12).optional(),
  confirmCancelExisting: z.boolean().optional().default(false),
}).superRefine((v, ctx) => {
  if (v.dineOut === undefined && v.guestCount === undefined
      && v.venueName === undefined && v.dineOutNote === undefined) {
    ctx.addIssue({ code: 'custom', message: '至少修改一项餐次设置' });
  }
});
export const UpdateMealSlotSettingResponseSchema = z.object({
  setting: MealSlotSettingSchema,
  cancelledOrderId: UuidSchema.nullable(),
});

export const BulkDineOutRequestSchema = z.object({
  mealDate: CalendarDateSchema,
  /** 省略 = 当天所有未结束餐次 */
  mealTypes: z.array(MealTypeSchema).min(1).max(3).optional(),
  venueName: z.string().trim().max(40).nullable().optional(),
  dineOutNote: z.string().trim().max(80).nullable().optional(),
  confirmCancelExisting: z.boolean().optional().default(false),
});
export const BulkDineOutResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    mealType: MealTypeSchema,
    setting: MealSlotSettingSchema,
    cancelledOrderId: UuidSchema.nullable(),
  }),
  z.object({
    ok: z.literal(false),
    mealType: MealTypeSchema,
    code: ErrorCodeSchema,
    message: z.string(),
  }),
]);
export const BulkDineOutResponseSchema = z.object({
  mealDate: CalendarDateSchema,
  results: z.array(BulkDineOutResultSchema),
});

export const UpdateDineOutNoteRequestSchema = z.object({
  mealDate: CalendarDateSchema,
  mealType: MealTypeSchema,
  dineOutNote: z.string().trim().max(80).nullable(),
});
export const UpdateDineOutNoteResponseSchema = z.object({
  setting: MealSlotSettingSchema,
});
```

#### 新文件 `schemas/meal-photo.ts`

```ts
export const MealPhotoSchema = z.object({
  id: UuidSchema,
  familyId: UuidSchema,
  mealDate: CalendarDateSchema,
  mealType: MealTypeSchema,
  dishId: UuidSchema.nullable(),
  dishName: z.string().nullable().optional(),
  uploaderId: UuidSchema,
  uploaderNickname: z.string(),
  caption: z.string().nullable(),
  // 与 UploadImageResponseSchema 一致：允许生产 https 与开发 /uploads 相对路径
  coverUrl: z.string().min(1),
  thumbUrl: z.string().min(1),
  originalUrl: z.string().min(1),
  createdAt: IsoDateTimeSchema,
});

export const CreateMealPhotoRequestSchema = z.object({
  mealDate: CalendarDateSchema,
  mealType: MealTypeSchema,
  dishId: UuidSchema.nullable().optional(),
  caption: z.string().trim().max(120).nullable().optional(),
});
export const CreateMealPhotoResponseSchema = z.object({ photo: MealPhotoSchema });
export const MealPhotoListQuerySchema = z.object({
  mealDate: CalendarDateSchema.optional(),
  mealType: MealTypeSchema.optional(),
  fromDate: CalendarDateSchema.optional(),
  toDate: CalendarDateSchema.optional(),
}).refine(
  (v) => v.mealDate !== undefined || (v.fromDate !== undefined && v.toDate !== undefined),
  { message: '请提供 mealDate 或 fromDate + toDate' },
);
export const MealPhotoListResponseSchema = z.object({ photos: z.array(MealPhotoSchema) });
export const DeleteMealPhotoResponseSchema = z.object({ deleted: z.literal(true) });
export const SetMealPhotoAsDishCoverResponseSchema = z.object({
  dishId: UuidSchema,
  coverUrl: z.string().min(1),
});
```

#### `schemas/dish.ts`

```ts
export const DishSummarySchema = z.object({
  // ...existing
  featuredDate: CalendarDateSchema.nullable().optional(),
  featuredToday: z.boolean().default(false),
  featuredNote: z.string().nullable().optional(),
});

export const SetDishFeaturedRequestSchema = z.object({
  featured: z.boolean(),
  featuredNote: z.string().trim().max(30).nullable().optional(),
});
export const SetDishFeaturedResponseSchema = z.object({ dish: DishSummarySchema });
```

#### `schemas/ws.ts`

```ts
export const WS_EVENTS = {
  // ...existing（只追加）
  MEAL_SLOT_SETTINGS_UPDATED: 'meal.slot.settings.updated',
  MEAL_PHOTO_ADDED: 'meal.photo.added',
  MEAL_PHOTO_DELETED: 'meal.photo.deleted',
} as const;

export const WsMealSlotSettingsUpdatedPayloadSchema = z.object({
  familyId: UuidSchema,
  mealDate: CalendarDateSchema,
  mealType: MealTypeSchema,
  dineOut: z.boolean(),
  venueName: z.string().nullable(),
  dineOutNote: z.string().nullable(),
  guestCount: z.number().int().min(0).max(12),
  /** O25 补记备注等场景可省略；O23 外出/访客变更时必带 */
  diningCount: z.number().int().min(1).optional(),
  dishLimit: z.number().int().min(1).optional(),
  byName: z.string(),
  cancelledOrderId: UuidSchema.nullable().optional(),
});

export const WsMealPhotoAddedPayloadSchema = z.object({
  familyId: UuidSchema,
  photo: MealPhotoSchema,
});
export const WsMealPhotoDeletedPayloadSchema = z.object({
  familyId: UuidSchema,
  photoId: UuidSchema,
  mealDate: CalendarDateSchema,
  mealType: MealTypeSchema,
});
```

> 今日推荐复用现有 `DISH_UPDATED` 事件，不新增事件；移动端收到后刷新菜库/菜单即可。

### 3.5 纯函数（shared，前后端 / Mock 单源）

```ts
// region-dish-cap.ts —— 向后兼容：第二参数可选
export interface HouseholdDishCap {
  residentCount: number;
  returningAwayCount: number;
  guestCount: number;
  dishLimit: number;
}
export function computeHouseholdDishCap(
  members: readonly DishCapMemberInput[],
  options?: { guestCount?: number },
): HouseholdDishCap;
// dishLimit = max(1, residentCount + returningAwayCount + max(0, guestCount))

// dish-cap.ts（server 复用）
export function computeDishCapForSlot(input: {
  members; records; nowMs; vouchAsDining?; guestCount?: number;
}): { cap: HouseholdDishCap; away: Map<string, MemberAwayStatus> };

// meal-attendance.service.ts（server）
export function countDiningMembers(
  members: MemberWithUser[],
  records: MealAttendanceRecord[],
  guestCount?: number,
): number; // max(1, 成员 DINING 数 + guestCount)

// 新文件 meal-slot.ts
export function mealSlotKey(mealDate: string, mealType: MealType): string;
export function isFeaturedToday(
  featuredDate: string | null | undefined,
  todayShanghai: string,
): boolean;
export function resolveNextOpenMealSlot(input: {
  today: string;            // 上海日历日
  minutes: number;          // 上海当日分钟数
  /** true = 该槽位不可作为目标（外出 / 已开火 / 已完成 / 已锁单） */
  isUnavailable?: (date: string, type: MealType) => boolean;
}): { mealDate: string; mealType: MealType };

// 新文件 dietary.ts
export interface DietaryAlertMemberInput {
  status: AttendanceDisplayStatus; // 仅 DINING 参与汇总
  dietaryAvoidTags?: readonly string[];
  dietaryNote?: string | null;
}
export interface DietaryAlertSummary {
  tags: string[];   // 按 DIETARY_AVOID_TAGS 固定顺序去重
  notes: string[];  // 去重、trim、剔除空串
  hasAlerts: boolean;
}
export function aggregateDietaryAlerts(
  members: readonly DietaryAlertMemberInput[],
): DietaryAlertSummary;

// 新文件 errand.ts
export function formatErrandCarryText(
  items: readonly { name: string; displayText?: string | null }[],
  options?: { maxItems?: number; prefix?: string },
): string;
// 默认：'回家顺路带一下：大葱 1 根、嫩豆腐 1 盒'
// 空列表 → ''；超过 maxItems（默认 10）→ 前 10 项 + ' 等 N 样'

// 新文件 shopping-sync.ts
export interface ShoppingSyncOp {
  familyId: string;
  orderId: string;
  itemId: string;
  isBought: boolean;
  updatedAt: number;
}
export function enqueueShoppingSync(
  queue: readonly ShoppingSyncOp[],
  op: ShoppingSyncOp,
): ShoppingSyncOp[]; // 按 orderId:itemId 去重，保留 updatedAt 最新
export function isTerminalShoppingSyncError(code: string): boolean;
// true: E2002/E3001/E4001/E4004/E4007/E4013/E4018/E6001 及 HTTP 404
// false: 网络错误、E1002、E1003、401（需刷新登录态）
```

### 3.6 关键接口示例

**O23 标记外出（有 OPEN 订单且已确认取消）**

```json
// PUT /v1/families/:fid/meal-slot-settings
{
  "mealDate": "2026-11-27",
  "mealType": "DINNER",
  "dineOut": true,
  "venueName": "海底捞",
  "dineOutNote": "给妈妈过生日",
  "confirmCancelExisting": true
}
// 200
{
  "setting": {
    "familyId": "9f...", "mealDate": "2026-11-27", "mealType": "DINNER",
    "dineOut": true, "venueName": "海底捞", "dineOutNote": "给妈妈过生日",
    "guestCount": 0, "dineOutSetBy": "u1...", "dineOutSetByName": "爸爸",
    "dineOutSetAt": "2026-11-27T09:00:00+08:00",
    "updatedAt": "2026-11-27T09:00:00+08:00"
  },
  "cancelledOrderId": "7b..."
}
// 409（未确认）
{ "code": "E4020", "message": "本餐已有进行中的点单，请确认取消后再标记外出" }
// 409（已开火）
{ "code": "E4021", "message": "本餐已开火或已完成，不能切换为外出聚餐" }
```

**O24 批量外出（部分成功）**

```json
// POST /v1/families/:fid/meal-slot-settings/bulk-dine-out
{ "mealDate": "2026-11-27", "confirmCancelExisting": false }
// 200
{
  "mealDate": "2026-11-27",
  "results": [
    { "ok": true, "mealType": "BREAKFAST", "setting": { "...": "..." }, "cancelledOrderId": null },
    { "ok": false, "mealType": "LUNCH", "code": "E4020", "message": "本餐已有进行中的点单，请确认取消后再标记外出" },
    { "ok": true, "mealType": "DINNER", "setting": { "...": "..." }, "cancelledOrderId": null }
  ]
}
```

**O26 上传实拍**

```
POST /v1/families/:fid/meal-photos
Content-Type: multipart/form-data
fields: file, mealDate=2026-11-27, mealType=DINNER, dishId=<optional>, caption=今晚的红烧肉
→ 201 { photo: MealPhoto }
```

---

## 4. 核心状态机与并发边界

### 4.1 外出聚餐 vs 订单状态矩阵

| 订单现状 | 开启外出 `dineOut=true` | 撤销外出 `dineOut=false` | 说明 |
|---|---|---|---|
| 无订单 / 仅 `CANCELLED` | ✅ 直接成功 | ✅ 幂等成功 | 不触发取消 |
| `OPEN` | ⚠️ 需 `confirmCancelExisting=true`；否则 `E4020` | ✅ 成功（本无外出） | 确认后同事务取消订单 |
| `LOCKED` | ⚠️ 同上 | ✅ 成功 | 锁单也可取消 |
| `APPROVED` | ❌ `E4021` | ✅ 成功 | 已开火严禁切外出 |
| `COMPLETED` | ❌ `E4021` | ✅ 成功 | 已完结严禁切外出 |

**不变量**：`dineOut=true` ⇒ 本餐不存在 `OPEN/LOCKED/APPROVED/COMPLETED` 订单。

**开启外出事务（`MealSlotsService.setDineOut`）**

```
BEGIN
  slotLock(familyId, mealDate, mealType)
  ├─ 重读成员身份（必须 CHEF）           → E2002
  ├─ 读 active order
  │    └─ APPROVED/COMPLETED             → E4021
  ├─ isMealSlotEnded(...)                → E4019
  ├─ OPEN/LOCKED && !confirm             → E4020
  ├─ OPEN/LOCKED && confirm              → cancelWithinTx(order, reason='DINE_OUT')
  ├─ UPSERT meal_slot_settings(dine_out=true, venue, note, set_by, set_at)
  ├─ 写通知 ORDER_DINE_OUT_SET（除操作者外全体活跃成员，dedupeKey 幂等）
COMMIT
→ 广播 ORDER_CANCELLED（如有）+ MEAL_SLOT_SETTINGS_UPDATED + 通知
```

- `cancelWithinTx` 从现有 `OrdersService.cancel` 抽出，复用状态 CAS、通知、审计，避免复制逻辑。
- 取消后订单保留 `CANCELLED`，不物理删除；采购清单/评价随单保留可查。
- 撤销外出 **不恢复** 已取消订单；该餐恢复可点菜，家人可重新 O2 开新单（唯一索引已允许）。

**撤销外出**

```
slotLock → 重读 CHEF → isMealSlotEnded? → E4019
→ UPSERT dine_out=false，强制清空 venue/note/setBy/setAt（DB CHECK 兜底）
→ 通知 ORDER_DINE_OUT_REVOKED + WS
```

- `guestCount` 不清空，撤销后继续生效。
- 餐次结束后不允许撤销（历史记录保留外出）。

**O23 字段语义（避免歧义）**

- `dineOut=true`：允许同时带 `venueName/dineOutNote`；未带则保留原值（首次为空）。
- `dineOut=false`：强制清空 `venueName/dineOutNote/setBy/setAt`，请求里即使带了也忽略；`guestCount` 可同时更新。
- `dineOut` 缺省且当前 `dineOut=true`：允许单独更新 `venueName/dineOutNote`。
- `dineOut` 缺省且当前 `dineOut=false`：只允许改 `guestCount`；带 `venueName/dineOutNote` → `E4026`。
- `guestCount` 与 `dineOut=true` 同时提交：允许一次性「标记外出 + 记录来客数」。

**O25 补记备注语义**

- 任意活跃家庭成员可调用；只改 `dine_out_note`，不碰 `dineOut/guestCount/venueName`。
- 要求当前 `dineOut=true`，否则 `E4026`。
- **允许餐次结束后补记**（这正是「补记」的意义）；不受 `E4019` 限制。
- 传 `null` 表示清空备注；广播 `MEAL_SLOT_SETTINGS_UPDATED`，不发站内通知。

**点菜/回家门禁**

- O2 在事务内 `slotLock` 后读设置：`dineOut=true` → `E4018`（在 `assertDishCap` 之前）。
- O19/O20 同样返回 `E4018`，避免陈旧客户端写入无意义考勤。
- O7/O8/O17 防御性检查：若设置 `dineOut=true` 且存在订单（理论上不可能），返回 `E4018`，不静默继续。

### 4.2 今日有客 `guestCount`

- 仅大厨；`0..12`；已结束、订单已 `COMPLETED` 或 `dineOut=true` 的餐次不可改（`E4019`）。
- 写入与读取均走 `slotLock` + `meal_slot_settings` upsert。
- **人数同步**：
  - `diningCount = countDiningMembers(members, records) + guestCount`；
  - 活跃订单 `OPEN/LOCKED/APPROVED` 的 `diners_count` 同步为上述值；
  - `COMPLETED/CANCELLED` 不改写，保留历史快照。
- **菜品上限**：
  - O2 事务内 `computeDishCapForSlot({ ..., guestCount })`；
  - `dishLimit = max(1, residentCount + returningAwayCount + guestCount)`；
  - O18 下发同一 `dishLimit`，前端/Mock 共用 shared 纯函数。
- **减少访客数**：不回滚已点菜品；仅后续加菜受新上限约束。UI 提示「本餐已点 X 道，当前上限 Y 道」。
- 访客数变化只发 `MEAL_SLOT_SETTINGS_UPDATED`（含 `diningCount/dishLimit`），不发站内通知，避免噪音。

### 4.3 「今日全天外出」批量策略：部分成功，非原子

- 默认目标 = 当天所有 **未结束** 餐次；也支持客户端显式传 `mealTypes`。
- 逐个餐次独立事务 + 独立 `slotLock`，返回逐项结果。
- 理由：早餐已开火不应阻止午/晚餐标记外出；整批回滚会让用户反复操作。
- 客户端两阶段交互：
  1. 先以 `confirmCancelExisting=false` 调用；
  2. 若结果含 `E4020`，弹出「午餐/晚餐有进行中的点单，取消并继续？」；
  3. 仅对失败餐次以 `confirmCancelExisting=true` 重试。
- 已结束餐次直接返回 `E4019`，不参与批量默认目标。
- 幂等：已 `dineOut=true` 的餐次返回当前 setting，不重复取消/通知（通知 `dedupeKey` 兜底）。
- 通知降噪：批量成功时合并为 **一条** `ORDER_DINE_OUT_SET`（`dedupeKey = dine_out_set:{fid}:{date}:{成功餐次排序后 join(',')}`，正文列出成功餐次），WS 仍按餐次逐条广播；单餐次 O23 使用 `dine_out_set:{fid}:{date}:{type}`。

### 4.4 今日推荐：上海时区 0 点自然失效

- 写入：`featured_date = toShanghaiSnapshot(now).today`；`featured_note` trim 后 ≤30。
- 读取：`featuredToday = isFeaturedToday(row.featuredDate, todayShanghai)`。
- **无定时任务**：跨 0 点后查询自然为 false；旧日期数据留在列中，下次设置时覆盖，不清理也不影响查询。
- 排序（D1）：
  ```sql
  ORDER BY
    CASE WHEN featured_date = :todayShanghai THEN 0 ELSE 1 END,
    <现有排序>
  ```
- 权限：仅 `role === CHEF` 且 `dish.createdBy === userId` 且 `deleted_at IS NULL`；否则 `E2002/E3003/E3001`。
- 取消推荐：`featured_date = NULL, featured_note = NULL`（DB CHECK 保证成对）。
- 大厨交接后，旧大厨的菜不在新大厨 `CHEF_MENU` 中，推荐不会跨厨师泄漏。

### 4.5 忌口自动汇总

- 数据源：O18 本餐 `members` 中 `status === 'DINING'` 的成员（大厨恒 DINING，计入）。
- `aggregateDietaryAlerts`：
  - tags 按 `DIETARY_AVOID_TAGS` 固定顺序去重；
  - notes `trim`、去空、去重；
  - 无任何内容 → `{ tags: [], notes: [], hasAlerts: false }`。
- 服务端在 O18 直接下发 `dietaryAlerts`；移动端 Mock 用同一纯函数本地计算。
- UI 零噪点：`hasAlerts === false` 时不渲染任何行/占位。
- 可见性：仅本家庭成员；`FamilyMember`/`MealAttendanceEntry` 下发，跨家庭接口不下发。
- 合规：忌口属于健康相关偏好，服务端日志/埋点不打印具体内容；注销即清空。
- 注销：`users.anonymize` 清空 `dietary_avoid_tags/dietary_note`。

### 4.6 「照这顿点」纯客户端规则

1. 入口：记录页已完成订单卡片「照这顿点」。
2. 目标餐次：`resolveNextOpenMealSlot({ today, minutes, isUnavailable })`；
   - `isUnavailable` 视为不可选：`dineOut=true`、订单 `APPROVED/COMPLETED`、订单 `LOCKED`（不可追加）；
   - 跳过已结束与不可用餐次；当天全部不可用 → 明天早餐；
   - 在 `ReorderSheet` 内允许用户改选目标餐次，但只列出可用槽位。
3. 过滤顺序：
   - 只取源订单中 `status !== 'REJECTED'` 的明细（被驳回的菜不带入）；
   - 菜品不存在/已软删 → 跳过（`已下架`）；
   - `dish.createdBy !== 当前大厨` → 跳过（`不属于当前大厨`）；
   - `!dishMatchesMealType(dish.mealTypes, targetMealType)` → 跳过（`非本餐菜`）；
   - 目标餐次已有非 `REJECTED` 明细包含该菜 → 跳过（`家人已点`）；
   - 源订单内重复（理论上不会）→ 去重。
4. 截断：`remaining = max(0, dishLimit - existingNonRejectedCount)`；只带入前 `remaining` 道。
5. 结果：写入 `orderDraft`（store），跳转三餐页并打开 `MealOrderSheet` 预选；用户确认后走 O2。
6. Toast 汇报：
   - `已带入 2 道，1 道非早餐菜已跳过，1 道家人已点已跳过`
   - `本餐已点满 5 道，先调整一下再带菜吧`
7. 不复制心愿菜、不复制口味备注（避免误提交）；如需可后续迭代。
8. 不新增后端接口；Mock 使用同一过滤函数与 store 流程。

### 4.7 顺路带菜 + 离线打勾队列

**顺路带菜文案**

- 入口：买菜清单多选未买条目 → 底部「复制顺路带菜」；单条条目也提供快捷复制。
- `formatErrandCarryText` 输出示例：`回家顺路带一下：大葱 1 根、嫩豆腐 1 盒`。
- 规则：去重、最多 10 项、超出追加 ` 等 N 样`、空列表返回 `''`（按钮禁用）。
- 仅复制文本，不调用后端。

**离线/弱网队列**

- 存储键：`eatzy.shoppingSyncQueue.v1`（AsyncStorage），元素：
  ```ts
  { familyId, orderId, itemId, isBought, updatedAt, attempts }
  ```
- 入队：大厨勾选/取消时 **先本地乐观更新**，再 `enqueueShoppingSync`（按 `orderId:itemId` 合并，保留最新 `isBought`）。
- 触发重放：
  1. 网络恢复（NetInfo / 下一次任意 API 成功）；
  2. App 从后台切回前台（`AppState === 'active'`）；
  3. 进入买菜清单页；
  4. 手动下拉刷新。
- 重放：串行按 `updatedAt` 升序调用 O12；成功即出队。
- 错误收敛：
  - 终态（`isTerminalShoppingSyncError`）→ 丢弃该条 + 刷新 O11，防死循环；
  - 网络/5xx/429 → 保留，指数退避（1s/2s/4s，上限 60s），不阻塞 UI；
  - 401 → 暂停队列，刷新登录态后继续；
  - 403 `E2002`（已不是大厨）→ 清空队列并提示。
- 冲突：同一 `itemId` 以最后一次本地意图为准；服务端返回后以响应覆盖本地。
- WS `shopping.item.bought`：若本地队列存在同 `itemId` 待同步项，忽略该 WS 值（本地意图优先）；否则正常更新。
- 队列上限 500 条（按条目去重后天然受限）；切换家庭/退出登录时按 `familyId` 清理。
- Mock：同样入队；重放直接更新内存/持久化 store，不依赖网络。

### 4.8 实拍照片权限、上限与窗口

- **可见/可传**：仅本家庭活跃成员；列表按家庭隔离。
- **上传窗口**（`isMealPhotoWindowOpen`）：
  ```ts
  const hasMeal = (order && order.status !== 'CANCELLED') || setting.dineOut;
  if (!hasMeal || mealDate > today) return false;
  if (mealDate < today) return true;                 // 历史餐次可补传
  if (order?.status === 'COMPLETED') return true;    // 提前完成出餐
  if (minutes < MEAL_SERVE_WINDOWS[mealType].start) return false;
  return setting.dineOut || order?.status === 'APPROVED'; // 今天：已开火或外出进行中
  ```
- **上限 6 张/餐次**：事务内 `slotLock` 后 `countBySlot`；`>=6` → `E4022`。
- **幂等**：同一 `storage_key` 重复上传返回已有记录（唯一索引兜底）。
- **关联菜品**：`dishId` 可选；有订单时必须属于该单非 `REJECTED` 明细，否则 `E4027`；外出餐次必须为 `null`。
- **删除**：仅上传者或当前大厨；`E4024`。删行；仅当 `storage_key` 无其他照片引用时删三档文件；若为菜品封面则清空封面。
- **设为封面**：O29，上传者或大厨；要求 `photo.dishId` 非空且菜品未删除；更新 `dishes.cover_url` 并广播 `DISH_UPDATED`。
- **账号注销**：删除该用户全部照片与文件；清空其照片作为封面的菜品封面。
- **Mock**：本地 URI 存入 store，限制 6 张；删除/设封面直接改本地状态；不经过 sharp。

### 4.9 并发锁一览

| 操作 | 锁 | 事务边界 |
|---|---|---|
| O2/O19/O20 | `slotLock(fid, date, type)` | 现有 |
| O23 单餐次设置 / 外出取消 | 同上 | 单事务 |
| O24 批量外出 | 每餐次各自 `slotLock` | 每餐次独立事务 |
| O25 补记备注 | 同上 | 单事务 |
| O26 上传照片（计数+插入） | 同上 | 单事务 |
| O28 删除 / O29 设封面 | 不需要 `slotLock`；行级更新 + 权限校验 | 单事务 |
| D8 今日推荐 | 无需槽位锁；`UPDATE dishes ... WHERE id/family/created_by` | 单语句 |

---

## 5. 移动端页面与交互落点 + Mock 闭环

### 5.1 页面落点

| 页面 | 新增/调整 | 关键交互 |
|---|---|---|
| `app/(tabs)/kitchen.tsx` | 餐次卡片操作区新增「今日有客 +N」「本餐外出」；顶部忌口提醒 | 打开 `MealSlotSettingsSheet`；外出冲突二次确认；成功后卡片显示 `🍜 本餐外出 · 海底捞` / `+2 位客人` |
| `app/(tabs)/orders.tsx`（三餐） | 外出卡片替换点菜/RSVP 区；今日推荐置顶标签 | `dineOut=true` 时隐藏「回家吃饭吗」与点菜按钮；推荐菜带「今日推荐」小标签 + 备注 |
| `app/(tabs)/history.tsx`（记录） | 合并外出记录、照片缩略图、「照这顿点」、补传照片 | 日期筛选同时拉 O1/O22/O27；外出卡显示地点/备注；照片全屏查看；补记备注 |
| `app/(tabs)/profile.tsx`（我的） | 忌口胶囊 + 自由备注 | 多选胶囊（≤8）+ 备注（≤80）；保存 A11 |
| `app/(tabs)/dishes.tsx`（菜库） | 大厨自己菜品「今日推荐」开关 + 备注 | 仅 `createdBy === me` 且 `role === CHEF` 显示；保存 D8 |
| 常亮做菜页 | 顶部忌口提醒条 | 使用 O18 `dietaryAlerts`；无内容不渲染 |
| 买菜清单 | 多选「顺路带菜」+ 同步状态 | 复制文案；右上角小字「待同步 N」；不阻塞勾选 |

### 5.2 交互约束

- **单 Modal 原则**：`MealSlotSettingsSheet`、`DietaryProfileSheet`、`FeaturedNoteSheet`、`MealPhotoSheet`、`ReorderSheet`、`ErrandCarrySheet` 全部复用现有 `BottomSheet`，同一时刻只开一个；禁止嵌套 Modal。
- **热区 ≥44pt**：胶囊、加减号、照片删除、推荐开关均满足。
- **零冗余**：无忌口不占行；无客人不显示 `+0`；未外出不显示外出卡；今日无推荐不显示标签。
- **失败可恢复**：外出取消订单后 Toast 明确「已取消原订单」；撤销外出提示「本餐已恢复可点菜，原订单不会自动恢复」。
- **离线**：买菜清单勾选立即生效；同步失败仅显示小徽标，不弹错误、不回滚。

### 5.3 Mock 模式闭环

| 能力 | Mock 实现 |
|---|---|
| 餐次设置 | `mock-data` 增加 `mealSlotSettings: Map<familyId, Map<'date:type', MealSlotSetting>>` |
| 外出取消订单 | 直接改本地订单状态为 `CANCELLED`，写入历史 |
| 访客数 | 设置后重算 `diningCount/dishLimit`（shared 纯函数） |
| 今日推荐 | 菜品 `featuredDate/featuredNote` 本地字段；读取时按上海日期判定 |
| 忌口 | 用户对象增加 `dietaryAvoidTags/dietaryNote`；O18 Mock 用 `aggregateDietaryAlerts` |
| 照这顿点 | 复用 `resolveNextOpenMealSlot` + 过滤函数，写入 `orderDraft` |
| 顺路带菜 | `formatErrandCarryText` 本地生成 + Clipboard |
| 离线队列 | AsyncStorage 持久化；Mock 重放直接更新本地 store |
| 照片 | `expo-image-picker` 取本地 URI；内存/持久化数组；≤6 张；删除/设封面本地生效 |
| 持久化 | `pickPersisted` 增加 settings/photos/dietary/queue；Mock 重启后可恢复 |
| WS | Mock 直接调用 store reducer；不强制模拟 socket |

---

## 6. 工作包拆解建议

### 6.1 Wave A

#### A-shared（先合入，约 0.5 天）

- `enums.ts`：忌口标签、`MEAL_SLOT_LIMITS`、通知类型 + 标签。
- `errors.ts`：E4018–E4027 + messages + http status。
- `api-routes.ts`：A11、D8、`mealSlots` 域 O22–O29。
- `schemas/auth.ts` / `family.ts` / `order.ts` / `dish.ts` / 新增 `meal-slot.ts`。
- 纯函数：`computeHouseholdDishCap` 扩展、`isFeaturedToday`、`resolveNextOpenMealSlot`、`aggregateDietaryAlerts`、`formatErrandCarryText`、`enqueueShoppingSync`、`isTerminalShoppingSyncError`。
- 单测：纯函数边界（guest 0/12、跨 0 点、空忌口、队列去重、文案截断）。
- 兼容注意：`computeHouseholdDishCap` 返回值新增 `guestCount`，现有 shared/server 中做整对象 `toEqual` 的用例需同步更新断言（仅新增字段，语义不变）。

#### A-server（Claude，约 2–3 天）

1. `0010` 迁移 + `schema.ts` 新表/新列 + 类型导出。
2. `ports.ts` 新增 `MealSlotSettingsRepository`；`drizzle-repositories.ts` / `in-memory-repositories.ts` 实现。
3. `MealSlotsModule`：controller（O22–O25）+ service；注入 `OrdersService.cancelWithinTx`。
4. `OrdersService`：O2 门禁 `E4018`、`assertDishCap` 加 `guestCount`、`dinersCount` 同步、`cancelWithinTx` 抽取。
5. `MealAttendanceService`：O18 联查设置、`diningCount/dishLimit/dietaryAlerts`、O19/O20 `E4018`。
6. `DishesService`：D8 + D1 推荐置顶排序 + `featuredToday` DTO。
7. `AuthService`：A11 + `toUserProfile` 忌口字段；`FamilyService`/成员 DTO 下发忌口。
8. 通知 + WS：新类型、`MEAL_SLOT_SETTINGS_UPDATED`、取消订单广播。
9. `AccountPurgeService`：清空忌口。
10. 单测：状态矩阵、批量部分成功、访客上限、推荐过期、忌口汇总、注销清理。

#### A-mobile（Pi，约 3–4 天）

1. API client / remote / mock-transport：A11、D8、O22–O25。
2. `MealSlotSettingsSheet`（外出 + 访客 + 全天快捷 + 冲突确认）。
3. 厨房卡片：外出/客人状态、忌口提醒条。
4. 三餐页：外出卡片、隐藏点菜/RSVP、今日推荐置顶标签。
5. 我的页：忌口胶囊 + 备注。
6. 菜库：今日推荐开关 + 备注。
7. 记录页：外出记录卡、补记备注。
8. 照这顿点：目标餐次选择 + 过滤 + Toast + 预选草稿。
9. 买菜清单：顺路带菜多选 + 复制；离线队列 + 同步徽标。
10. Mock 全链路 + 持久化 + 三端打包。

### 6.2 Wave B

#### B-shared（约 0.5 天）

- `schemas/meal-photo.ts`、`ws.ts` 照片事件、`api-routes.ts` O26–O29。
- 单测：照片 DTO、查询参数 refine。

#### B-server（Claude，约 1.5–2 天）

1. `0011` 迁移 + `meal_photos` schema/类型。
2. `MealPhotosRepository`（ports/drizzle/in-memory）。
3. `MealPhotosModule`：O26–O29；复用 `ImageProcessingService`、`StorageService`。
4. 上传窗口、6 张上限（`slotLock`）、幂等、关联菜品校验。
5. 删除/设封面/清空封面；WS 广播。
6. `AccountPurgeService`：删除用户照片 + 文件 + 封面清理。
7. 单测：上限并发、权限、幂等、注销孤儿清理。

#### B-mobile（Pi，约 2 天）

1. `MealPhotoSheet`：拍照/相册、配文、关联菜品、上传进度。
2. 记录页：照片缩略图、全屏查看、删除、设为封面、补传。
3. 完成出餐后「随手拍一张」入口。
4. Mock：本地 URI、6 张限制、删除/封面本地闭环。
5. 三端打包 + 弱网/大图验证。

### 6.3 验收清单

- [ ] `pnpm -w tsc --noEmit` 0 错；shared/server 单测全绿。
- [ ] 迁移 `0010`/`0011` 可重复执行；`psql` 二次执行无报错。
- [ ] 外出矩阵 6 种状态全部覆盖；`APPROVED/COMPLETED` 返回 `E4021`。
- [ ] 批量外出部分成功；前端两阶段确认可用。
- [ ] `guestCount=12` 时 `dishLimit`、`dinersCount`、O18 三者一致。
- [ ] 今日推荐跨 0 点自动消失（用 FakeClock 验证）。
- [ ] 无忌口家庭不出现任何提醒占位。
- [ ] 离线勾选 20 条后断网/恢复，最终服务端与本地一致；已删条目自动丢弃。
- [ ] 照片第 7 张返回 `E4022`；非上传者/非大厨删除返回 `E4024`。
- [ ] 注销账号后忌口为空、照片与文件删除、菜品封面不裂图。
- [ ] `expo-doctor` 20/20；Android / iOS / Web 三端打包通过。

### 6.4 已知取舍（评审时确认）

1. **批量外出非原子**：优先保证可用性；若要求全有或全无，需改为单事务并接受「一餐已开火则全天无法标记」。
2. **减少访客数不自动退菜**：避免误删家人已点菜；由大厨手动处理。
3. **今日推荐分页边界**：置顶排序在 SQL 内完成；若单页装不下全部推荐，跨页顺序不保证。家庭菜单通常 <20 道，可接受。
4. **照片封面删除即清空**：不自动回退到上一张，避免隐式状态；大厨可重新设封面。
5. **忌口标签为固定词表**：自定义需求走自由备注，降低脏数据与展示成本。

---

*本文档只定义 v2.4 契约与落点；实现时若与现有代码冲突，以本文档的编号/表结构为准并先回报指挥官裁定，不得静默偏离。*
