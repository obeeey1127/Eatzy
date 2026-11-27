import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

/**
 * Eatzy · PostgreSQL 16 schema
 *
 * 与 docs/03-database-and-api.md §2 DDL 严格等价。
 * 迁移 SQL 见 apps/server/drizzle/0000_init.sql（手写、可直接执行）。
 */

/** citext：大小写不敏感的文本列（应用层仍统一 trim + toLowerCase 双保险）。 */
const citext = customType<{ data: string; driverData: string }>({
  dataType() {
    return 'citext';
  },
});

const createdAt = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

// ============ 枚举 ============
export const userStatusEnum = pgEnum('user_status', ['active', 'deleted']);
export const memberRoleEnum = pgEnum('member_role', ['CHEF', 'DINER']);
export const memberStatusEnum = pgEnum('member_status', ['active', 'left']);
export const dishStatusEnum = pgEnum('dish_status', ['CAN_COOK', 'WANT_TO_TRY']);
export const dishCategoryEnum = pgEnum('dish_category', [
  'MEAT',
  'VEGETABLE',
  'SOUP',
  'STAPLE',
  'DESSERT',
  'OTHER',
]);
export const mealTypeEnum = pgEnum('meal_type', [
  'BREAKFAST',
  'LUNCH',
  'DINNER',
]);
export const orderStatusEnum = pgEnum('order_status', [
  'OPEN',
  'LOCKED',
  'APPROVED',
  'COMPLETED',
  'CANCELLED',
]);
export const itemStatusEnum = pgEnum('item_status', [
  'PENDING',
  'CONFIRMED',
  'REJECTED',
  'ADJUSTED',
]);
export const ingredientCategoryEnum = pgEnum('ingredient_cat', [
  'MAIN',
  'AUXILIARY',
  'SEASONING',
]);
export const pushProviderEnum = pgEnum('push_provider', [
  'APNS',
  'XIAOMI',
  'HUAWEI',
  'OPPO',
  'VIVO',
  'JPUSH',
]);
export const handoverDirectionEnum = pgEnum('handover_direction', [
  'CHEF_INVITE',
  'DINER_APPLY',
]);
export const handoverStatusEnum = pgEnum('handover_status', [
  'PENDING',
  'ACCEPTED',
  'REJECTED',
  'CANCELLED',
  'EXPIRED',
]);

// ============ 账号域 ============
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: citext('email').notNull().unique(),
    nickname: text('nickname').notNull().default('新朋友'),
    avatarUrl: text('avatar_url'),
    status: userStatusEnum('status').notNull().default('active'),
    deleteRequestedAt: timestamp('delete_requested_at', { withTimezone: true }),
    /**
     * v2.3 脱敏后的最近活跃城市名（如 '沈阳市'），**绝不**存储裸 IP。
     * null = 未采集（内网/回环/解析失败），按「同城」处理，避免误判异地。
     */
    lastRegion: text('last_region'),
    lastRegionUpdatedAt: timestamp('last_region_updated_at', {
      withTimezone: true,
    }),
    /** v2.4 常驻忌口标签（家庭内可见；注销时清空）。 */
    dietaryAvoidTags: jsonb('dietary_avoid_tags')
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** v2.4 常驻忌口自由备注（≤80 字；注销时清空）。 */
    dietaryNote: text('dietary_note'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('idx_users_last_region')
      .on(t.lastRegion)
      .where(sql`last_region IS NOT NULL`),
    check(
      'chk_users_dietary_tags_array',
      sql`jsonb_typeof(${t.dietaryAvoidTags}) = 'array' AND jsonb_array_length(${t.dietaryAvoidTags}) <= 12`,
    ),
    check(
      'chk_users_dietary_note_len',
      sql`${t.dietaryNote} IS NULL OR char_length(${t.dietaryNote}) BETWEEN 1 AND 80`,
    ),
  ],
);

export const credentials = pgTable('credentials', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  passwordHash: text('password_hash').notNull(),
  failedAttempts: integer('failed_attempts').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  updatedAt: updatedAt(),
});

export const externalIdentities = pgTable(
  'external_identities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    providerUserId: text('provider_user_id').notNull(),
    rawProfile: jsonb('raw_profile'),
    createdAt: createdAt(),
  },
  (t) => [
    unique('uq_extident_provider_user').on(t.provider, t.providerUserId),
    index('idx_extident_user').on(t.userId),
  ],
);

export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    deviceName: text('device_name'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('idx_refresh_user').on(t.userId)],
);

// ============ 家庭域 ============
export const families = pgTable(
  'families',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'families_name_length',
      sql`char_length(${t.name}) BETWEEN 1 AND 30`,
    ),
  ],
);

export const familyMembers = pgTable(
  'family_members',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    familyId: uuid('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: memberRoleEnum('role').notNull().default('DINER'),
    status: memberStatusEnum('status').notNull().default('active'),
    joinedAt: timestamp('joined_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    leftAt: timestamp('left_at', { withTimezone: true }),
    /**
     * v2.3 连续与本家庭大厨异地的起始时间；null = 同城或尚未采集到城市。
     * 由 `RegionService.syncFamilyAwaySince` 在大厨交接/成员加入/地区变化时重算。
     */
    awaySince: timestamp('away_since', { withTimezone: true }),
  },
  (t) => [
    unique('uq_family_member').on(t.familyId, t.userId),
    // 单厨师不变式：同一家庭至多一位活跃厨师（成员 left 后不再占用槽位）
    uniqueIndex('uq_family_single_chef')
      .on(t.familyId)
      .where(sql`role = 'CHEF' AND status = 'active'`),
    index('idx_members_user')
      .on(t.userId)
      .where(sql`status = 'active'`),
    index('idx_members_family')
      .on(t.familyId)
      .where(sql`status = 'active'`),
    index('idx_members_away_since')
      .on(t.familyId)
      .where(sql`away_since IS NOT NULL AND status = 'active'`),
  ],
);

/** 厨师交接申请（F9-F13）。每个家庭同一时刻至多一条 PENDING。 */
export const chefHandoverRequests = pgTable(
  'chef_handover_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    familyId: uuid('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    initiatorId: uuid('initiator_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    targetId: uuid('target_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    direction: handoverDirectionEnum('direction').notNull(),
    status: handoverStatusEnum('status').notNull().default('PENDING'),
    message: text('message'),
    respondedBy: uuid('responded_by').references(() => users.id),
    respondedAt: timestamp('responded_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true })
      .notNull()
      .default(sql`now() + interval '24 hours'`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('chk_handover_not_self', sql`${t.initiatorId} <> ${t.targetId}`),
    check(
      'chk_handover_message_length',
      sql`${t.message} IS NULL OR char_length(${t.message}) BETWEEN 1 AND 200`,
    ),
    check(
      'chk_handover_terminal_shape',
      sql`(${t.status} = 'PENDING' AND ${t.respondedAt} IS NULL)
        OR (${t.status} <> 'PENDING' AND ${t.respondedAt} IS NOT NULL)`,
    ),
    // 并发双发起兜底
    uniqueIndex('uq_handover_pending')
      .on(t.familyId)
      .where(sql`status = 'PENDING'`),
    index('idx_handover_family_created').on(t.familyId, t.createdAt.desc()),
    index('idx_handover_target_pending')
      .on(t.targetId)
      .where(sql`status = 'PENDING'`),
    index('idx_handover_initiator_pending')
      .on(t.initiatorId)
      .where(sql`status = 'PENDING'`),
  ],
);

/**
 * v1.8 餐次就餐确认（是否回家吃饭，O18/O19）。
 *
 * 每位活跃成员每个家庭每餐次至多一条记录；大厨不落库（恒视为 DINING），
 * 因此这里只保存食客的显式表态。
 */
export const mealAttendances = pgTable(
  'meal_attendances',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    familyId: uuid('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    mealDate: varchar('meal_date', { length: 10 }).notNull(),
    mealType: varchar('meal_type', { length: 16 }).notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: varchar('status', { length: 16 }).notNull(),
    /** v2.0 个人期望开饭时间 HH:mm；NOT_DINING 时必须为 NULL。 */
    expectedServeTime: varchar('expected_serve_time', { length: 5 }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      'meal_attendances_status_check',
      sql`${t.status} IN ('DINING', 'NOT_DINING')`,
    ),
    check(
      'meal_attendances_serve_time_fmt',
      sql`${t.expectedServeTime} IS NULL OR ${t.expectedServeTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
    uniqueIndex('uq_meal_attendance_slot_user').on(
      t.familyId,
      t.mealDate,
      t.mealType,
      t.userId,
    ),
    index('idx_meal_attendance_family_date').on(t.familyId, t.mealDate),
  ],
);

/**
 * v2.4 餐次计划：外出聚餐 + 今日有客（同一槽位一行）。
 *
 * 唯一键 `(family_id, meal_date, meal_type)`；撤销外出时 `venue_name/dine_out_note/
 * dine_out_set_by/dine_out_set_at` 必须全部为 NULL（CHECK 兜底），`guest_count` 独立保留。
 */
export const mealSlotSettings = pgTable(
  'meal_slot_settings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    familyId: uuid('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    mealDate: varchar('meal_date', { length: 10 }).notNull(),
    mealType: varchar('meal_type', { length: 16 }).notNull(),
    dineOut: boolean('dine_out').notNull().default(false),
    venueName: text('venue_name'),
    dineOutNote: text('dine_out_note'),
    guestCount: integer('guest_count').notNull().default(0),
    dineOutSetBy: uuid('dine_out_set_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    dineOutSetAt: timestamp('dine_out_set_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'chk_meal_slot_type',
      sql`${t.mealType} IN ('BREAKFAST', 'LUNCH', 'DINNER')`,
    ),
    check(
      'chk_meal_slot_date_fmt',
      sql`${t.mealDate} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`,
    ),
    check(
      'chk_meal_slot_guest_range',
      sql`${t.guestCount} BETWEEN 0 AND 12`,
    ),
    check(
      'chk_meal_slot_venue_len',
      sql`${t.venueName} IS NULL OR char_length(${t.venueName}) BETWEEN 1 AND 40`,
    ),
    check(
      'chk_meal_slot_note_len',
      sql`${t.dineOutNote} IS NULL OR char_length(${t.dineOutNote}) BETWEEN 1 AND 80`,
    ),
    check(
      'chk_meal_slot_dine_out_shape',
      sql`(${t.dineOut} = false
        AND ${t.venueName} IS NULL
        AND ${t.dineOutNote} IS NULL
        AND ${t.dineOutSetBy} IS NULL
        AND ${t.dineOutSetAt} IS NULL)
        OR ${t.dineOut} = true`,
    ),
    uniqueIndex('uq_meal_slot_settings_slot').on(
      t.familyId,
      t.mealDate,
      t.mealType,
    ),
    index('idx_meal_slot_settings_family_date').on(t.familyId, t.mealDate),
    index('idx_meal_slot_settings_dine_out')
      .on(t.familyId, t.mealDate)
      .where(sql`dine_out`),
  ],
);

/**
 * v2.0 站内通知中心（按接收人落库）。
 *
 * read_at IS NULL = 未读；`type` 由 Zod 在应用层校验（不加 DB CHECK，避免每次
 * 新增类型都要迁移）。
 */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    familyId: uuid('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    recipientUserId: uuid('recipient_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: varchar('type', { length: 48 }).notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    orderId: uuid('order_id').references(() => mealOrders.id, {
      onDelete: 'set null',
    }),
    mealDate: varchar('meal_date', { length: 10 }),
    mealType: varchar('meal_type', { length: 16 }),
    payload: jsonb('payload').notNull().default(sql`'{}'::jsonb`),
    dedupeKey: text('dedupe_key'),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('idx_notifications_recipient_time').on(
      t.recipientUserId,
      t.createdAt.desc(),
      t.id.desc(),
    ),
    index('idx_notifications_unread')
      .on(t.recipientUserId)
      .where(sql`read_at IS NULL`),
    uniqueIndex('uq_notifications_dedupe')
      .on(t.recipientUserId, t.dedupeKey)
      .where(sql`dedupe_key IS NOT NULL`),
  ],
);

export const inviteCodes = pgTable(
  'invite_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    familyId: uuid('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 8 }).notNull().unique(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    maxUses: integer('max_uses').notNull().default(20),
    usedCount: integer('used_count').notNull().default(0),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('idx_invite_family').on(t.familyId)],
);

// ============ 菜品域 ============
export const dishes = pgTable(
  'dishes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    familyId: uuid('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    coverUrl: text('cover_url'),
    category: dishCategoryEnum('category').notNull().default('OTHER'),
    status: dishStatusEnum('status').notNull().default('CAN_COOK'),
    prepTimeMinutes: integer('prep_time_minutes'),
    myNotes: text('my_notes'),
    /** v2.2 适用餐次；缺失/空数组由应用层归一化为 ['LUNCH','DINNER']。 */
    mealTypes: jsonb('meal_types')
      .notNull()
      .default(sql`'["LUNCH","DINNER"]'::jsonb`),
    externalLinks: jsonb('external_links').notNull().default(sql`'[]'::jsonb`),
    sourceType: text('source_type').notNull().default('MANUAL'),
    successCookCount: integer('success_cook_count').notNull().default(0),
    /** v2.4 今日推荐 / 清冰箱的上海日历日（YYYY-MM-DD）；读时与 today 比较，跨 0 点自然失效。 */
    featuredDate: varchar('featured_date', { length: 10 }),
    /** v2.4 今日推荐理由小字（≤30 字）。 */
    featuredNote: text('featured_note'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('dishes_name_length', sql`char_length(${t.name}) BETWEEN 1 AND 50`),
    check(
      'dishes_prep_time_range',
      sql`${t.prepTimeMinutes} IS NULL OR ${t.prepTimeMinutes} BETWEEN 1 AND 600`,
    ),
    // v2.2：适用餐次必须是非空 JSON 数组（与 drizzle/0008 迁移一致）。
    check(
      'chk_dishes_meal_types_nonempty',
      sql`jsonb_typeof(${t.mealTypes}) = 'array' AND jsonb_array_length(${t.mealTypes}) >= 1`,
    ),
    check(
      'chk_dishes_featured_date_fmt',
      sql`${t.featuredDate} IS NULL OR ${t.featuredDate} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`,
    ),
    check(
      'chk_dishes_featured_note_len',
      sql`${t.featuredNote} IS NULL OR char_length(${t.featuredNote}) BETWEEN 1 AND 30`,
    ),
    check(
      'chk_dishes_featured_shape',
      sql`(${t.featuredDate} IS NULL AND ${t.featuredNote} IS NULL)
        OR ${t.featuredDate} IS NOT NULL`,
    ),
    index('idx_dishes_family')
      .on(t.familyId)
      .where(sql`deleted_at IS NULL`),
    index('idx_dishes_family_status')
      .on(t.familyId, t.status)
      .where(sql`deleted_at IS NULL`),
    index('idx_dishes_family_cat')
      .on(t.familyId, t.category)
      .where(sql`deleted_at IS NULL`),
    // 支撑 scope=MINE / scope=CHEF_MENU
    index('idx_dishes_family_creator')
      .on(t.familyId, t.createdBy)
      .where(sql`deleted_at IS NULL`),
    index('idx_dishes_featured_date')
      .on(t.familyId, t.featuredDate)
      .where(sql`featured_date IS NOT NULL AND deleted_at IS NULL`),
  ],
);

export const dishIngredients = pgTable(
  'dish_ingredients',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    dishId: uuid('dish_id')
      .notNull()
      .references(() => dishes.id, { onDelete: 'cascade' }),
    nameNormalized: text('name_normalized').notNull(),
    displayName: text('display_name').notNull(),
    amount: numeric('amount', { precision: 10, scale: 3 }),
    unit: text('unit'),
    unitGroup: text('unit_group'),
    category: ingredientCategoryEnum('category').notNull().default('MAIN'),
    isPantryStaple: boolean('is_pantry_staple').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    index('idx_dish_ing_dish').on(t.dishId),
    index('idx_dish_ing_name').on(t.nameNormalized),
  ],
);

// ============ 餐桌日记域（v2.4 Wave B） ============
/**
 * 出锅实拍 / 家庭餐桌日记。
 *
 * 按 `(family_id, meal_date, meal_type)` 归档：外出聚餐没有订单，照片也必须能记录；
 * `dish_id` 仅做可选关联（`ON DELETE SET NULL`），绝不制造空 `order_id`。
 * `storage_key` 形如 `familyId/202611/<sha256前16位>`，三档文件名由服务端派生。
 */
export const mealPhotos = pgTable(
  'meal_photos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    familyId: uuid('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    mealDate: varchar('meal_date', { length: 10 }).notNull(),
    mealType: varchar('meal_type', { length: 16 }).notNull(),
    dishId: uuid('dish_id').references(() => dishes.id, {
      onDelete: 'set null',
    }),
    uploaderId: uuid('uploader_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    storageKey: text('storage_key').notNull(),
    caption: text('caption'),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'chk_meal_photo_type',
      sql`${t.mealType} IN ('BREAKFAST', 'LUNCH', 'DINNER')`,
    ),
    check(
      'chk_meal_photo_date_fmt',
      sql`${t.mealDate} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`,
    ),
    check(
      'chk_meal_photo_caption_len',
      sql`${t.caption} IS NULL OR char_length(${t.caption}) BETWEEN 1 AND 120`,
    ),
    check(
      'chk_meal_photo_storage_key_len',
      sql`char_length(${t.storageKey}) BETWEEN 1 AND 300`,
    ),
    uniqueIndex('uq_meal_photo_slot_image').on(
      t.familyId,
      t.mealDate,
      t.mealType,
      t.storageKey,
    ),
    index('idx_meal_photos_slot').on(
      t.familyId,
      t.mealDate,
      t.mealType,
      t.createdAt.desc(),
    ),
    index('idx_meal_photos_range').on(t.familyId, t.mealDate),
    index('idx_meal_photos_uploader').on(t.uploaderId),
    index('idx_meal_photos_dish')
      .on(t.dishId)
      .where(sql`dish_id IS NOT NULL`),
  ],
);

// ============ 点单域 ============
export const mealOrders = pgTable(
  'meal_orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    familyId: uuid('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    mealDate: date('meal_date').notNull(),
    mealType: mealTypeEnum('meal_type').notNull(),
    status: orderStatusEnum('status').notNull().default('OPEN'),
    note: text('note'),
    /** 用餐元数据（v1.2）：就餐人数，NULL 表示未填写。 */
    dinersCount: integer('diners_count'),
    /** 期望开饭时间 HH:mm，NULL 表示未填写。 */
    expectedServeTime: varchar('expected_serve_time', { length: 16 }),
    /** 口味/忌口标签（去重保序）。 */
    tasteTags: jsonb('taste_tags').notNull().default(sql`'[]'::jsonb`),
    /** 临时心愿菜（OrderWish[]），单餐上限 20 条。 */
    wishRequests: jsonb('wish_requests').notNull().default(sql`'[]'::jsonb`),
    /** 本单归属厨师快照（不等于 locked_by；单厨师制下恒等）。 */
    chefUserId: uuid('chef_user_id').references(() => users.id),
    lockedBy: uuid('locked_by').references(() => users.id),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references(() => users.id),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),
    version: integer('version').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'meal_orders_diners_count_range',
      sql`${t.dinersCount} IS NULL OR (${t.dinersCount} BETWEEN 1 AND 32)`,
    ),
    // 同一家庭同一餐次最多一张「活跃」订单（CANCELLED 除外）
    uniqueIndex('uq_order_slot_active')
      .on(t.familyId, t.mealDate, t.mealType)
      .where(sql`status <> 'CANCELLED'`),
    index('idx_orders_family_date').on(
      t.familyId,
      t.mealDate.desc(),
    ),
    // 交接阻断与「我的厨房」查询
    index('idx_orders_family_chef_status').on(
      t.familyId,
      t.chefUserId,
      t.status,
    ),
  ],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => mealOrders.id, { onDelete: 'cascade' }),
    familyId: uuid('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    requesterId: uuid('requester_id')
      .notNull()
      .references(() => users.id),
    dishId: uuid('dish_id')
      .notNull()
      .references(() => dishes.id),
    dishName: text('dish_name').notNull(),
    quantity: integer('quantity').notNull().default(1),
    remark: text('remark'),
    status: itemStatusEnum('status').notNull().default('PENDING'),
    rejectReason: text('reject_reason'),
    adjustment: jsonb('adjustment'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('order_items_quantity_range', sql`${t.quantity} BETWEEN 1 AND 20`),
    // v1.4：一顿饭里同一道菜（非 REJECTED）最多 1 条 —— 数据库级防并发撞菜。
    // 被撤回（DELETE）或被大厨 REJECT 后可重新点，故用部分索引。
    uniqueIndex('uq_order_active_dish')
      .on(t.orderId, t.dishId)
      .where(sql`status <> 'REJECTED'`),
    index('idx_items_order').on(t.orderId),
    index('idx_items_requester').on(t.requesterId, t.createdAt.desc()),
  ],
);

// ============ 采购域 ============
export const shoppingListItems = pgTable(
  'shopping_list_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => mealOrders.id, { onDelete: 'cascade' }),
    familyId: uuid('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    nameNormalized: text('name_normalized').notNull(),
    displayText: text('display_text').notNull(),
    displayParts: jsonb('display_parts').notNull().default(sql`'[]'::jsonb`),
    totalAmount: numeric('total_amount', { precision: 12, scale: 3 }),
    unit: text('unit'),
    unitGroup: text('unit_group').notNull(),
    category: ingredientCategoryEnum('category').notNull(),
    isPantryStaple: boolean('is_pantry_staple').notNull().default(false),
    isManual: boolean('is_manual').notNull().default(false),
    sources: jsonb('sources').notNull().default(sql`'[]'::jsonb`),
    isBought: boolean('is_bought').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('idx_shop_order').on(t.orderId, t.category)],
);

// ============ 复盘域 ============
export const cookingReviews = pgTable(
  'cooking_reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    familyId: uuid('family_id')
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    dishId: uuid('dish_id')
      .notNull()
      .references(() => dishes.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id').references(() => mealOrders.id),
    authorId: uuid('author_id')
      .notNull()
      .references(() => users.id),
    /** v1.3：食客夸菜（LIKE）/ 口味复盘（NOTE）。 */
    reaction: varchar('reaction', { length: 16 }).notNull().default('NOTE'),
    /** v1.3：快捷反馈标签（去重保序，最多 6 个）。 */
    quickTags: jsonb('quick_tags').notNull().default(sql`'[]'::jsonb`),
    content: text('content').notNull(),
    /**
     * v1.5：食客三档餐品评价（优 / 良 / 中）。
     * NULL = 大厨私房复盘笔记（未打分），不参与 `ratingSummary` 聚合。
     */
    rating: varchar('rating', { length: 16 }),
    /** v1.5：15 天未评价由系统补写的默认好评标记。 */
    isAutoDefault: boolean('is_auto_default').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'cooking_reviews_content_length',
      sql`char_length(${t.content}) BETWEEN 1 AND 2000`,
    ),
    check(
      'cooking_reviews_reaction_check',
      sql`${t.reaction} IN ('LIKE', 'NOTE')`,
    ),
    check(
      'cooking_reviews_rating_check',
      sql`${t.rating} IS NULL OR ${t.rating} IN ('EXCELLENT', 'GOOD', 'AVERAGE')`,
    ),
    index('idx_reviews_dish').on(t.dishId, t.createdAt.desc()),
    // v1.5：同一订单同一道菜同一食客的三档评价只能提交一次。
    // rating IS NULL 的大厨复盘笔记不受约束（可多次复盘），故用部分索引。
    uniqueIndex('uq_order_dish_author_rating')
      .on(t.orderId, t.dishId, t.authorId)
      .where(sql`rating IS NOT NULL`),
  ],
);

// ============ 设备域 ============
export const devicePushTokens = pgTable(
  'device_push_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    deviceId: text('device_id').notNull(),
    provider: pushProviderEnum('provider').notNull(),
    token: text('token').notNull(),
    platform: text('platform').notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('uq_push_user_device').on(t.userId, t.deviceId)],
);

// ============ 合规审计域 ============
/** 注销审计：只记录时间/动作/原因码，不记录任何内容（§7.1）。 */
export const deleteAuditLogs = pgTable(
  'delete_audit_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull(),
    action: text('action').notNull(),
    reasonCode: text('reason_code'),
    metadata: jsonb('metadata').notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index('idx_delete_audit_user').on(t.userId)],
);

// ============ 行类型导出（repository 层复用） ============
export type UserRow = typeof users.$inferSelect;
export type CredentialRow = typeof credentials.$inferSelect;
export type ExternalIdentityRow = typeof externalIdentities.$inferSelect;
export type RefreshTokenRow = typeof refreshTokens.$inferSelect;
export type FamilyRow = typeof families.$inferSelect;
export type FamilyMemberRow = typeof familyMembers.$inferSelect;
export type MealAttendanceRow = typeof mealAttendances.$inferSelect;
export type MealSlotSettingRow = typeof mealSlotSettings.$inferSelect;
export type NotificationRow = typeof notifications.$inferSelect;
export type InviteCodeRow = typeof inviteCodes.$inferSelect;
export type DishRow = typeof dishes.$inferSelect;
export type MealPhotoRow = typeof mealPhotos.$inferSelect;
export type MealOrderRow = typeof mealOrders.$inferSelect;
export type ChefHandoverRequestRow = typeof chefHandoverRequests.$inferSelect;
export type DeleteAuditLogRow = typeof deleteAuditLogs.$inferSelect;
