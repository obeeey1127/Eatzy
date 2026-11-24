# 05 · v1.1 角色重构技术设计：单厨师制 + 双向交接 + 个人私房菜库

> **文档负责人**：Claude（🧠 架构师）
> **状态**：v1.0 设计稿（可直接指导施工；施工中如与本文冲突，先回报指挥官裁定，不得静默偏离）
> **适用基线**：MVP v1.0（`0cd8a00`，Expo SDK 58 / RN 0.88.1 / React 19.3 / PG16 + Drizzle）
> **关联文档**：[03-database-and-api.md](03-database-and-api.md) · [02-product-ux-spec.md](02-product-ux-spec.md) · [04-compliance-and-roadmap.md](04-compliance-and-roadmap.md)

---

## 0. 现状差异、术语与总原则

### 0.1 与 v1.0 的四处硬冲突（必须改）

| # | v1.0 现状 | v1.1 目标 | 涉及文件 |
|---|---|---|---|
| 1 | `family_members.role` 无约束，一个家庭可同时存在多个 `CHEF` | **有且仅有一位活跃 `CHEF`**（数据库层强制） | `db/schema.ts`、`0000_init.sql`、新迁移 |
| 2 | `F6 PATCH /members/:userId` 任意升降角色 | **废弃**：角色只能通过交接原子互换 | `family.service.ts`、`chef-continuity.service.ts` |
| 3 | `D2/D4/D5/D7` 挂 `ChefGuard`，只有大厨能维护菜品 | **全员**可维护**自己的**菜品，按 `dishes.created_by` 隔离 | `dishes.controller.ts`、`uploads.controller.ts` |
| 4 | 移动端 `activeViewMode` 本地开关决定 Tab 与页面权限 | **移除**，Tab 与落点严格由真实 `myRole` 驱动 | `(tabs)/_layout.tsx`、`useAppStore.ts`、`profile.tsx`、`kitchen.tsx` |

### 0.2 术语

| 术语 | 含义 |
|---|---|
| **当前厨师 / activeChef** | `family_members` 中该家庭唯一 `role='CHEF' AND status='active'` 的成员 |
| **食客 / diner** | 同家庭其余 `status='active'` 成员 |
| **交接申请 / handover** | `chef_handover_requests` 中的一行，`PENDING` 时表示一次待确认的角色互换 |
| `CHEF_INVITE` | 厨师 → 食客：「请你接班」 |
| `DINER_APPLY` | 食客 → 厨师：「让我来当」 |
| **私房菜库 / my dishes** | `dishes.created_by = 我` 且 `deleted_at IS NULL` 的菜品集合 |
| **当前菜单 / chef menu** | `dishes.created_by = activeChef` 且未删除 —— 食客点餐页唯一可见来源 |

### 0.3 五条不可违背的总原则（贯穿全文，施工与评审都以此为准）

1. **单厨师不变式**：任意时刻 `SELECT count(*) FROM family_members WHERE family_id=? AND role='CHEF' AND status='active'` ∈ {0, 1}；对**未休眠且仍有活跃成员**的家庭恒为 1。0 只允许出现在「家庭即将休眠」的瞬时态与休眠态。
2. **角色只经交接变更**：任何直接写 `role` 的路径（F6、F7 隐式、F8 隐式）都必须先收敛为交接或明确禁止。
3. **交接是原子的**：一次 `PENDING → ACCEPTED` 必须在一个数据库事务内同时完成「降级原厨师 + 升级新厨师 + 关闭申请」，且期间不允许新订单插入。
4. **菜品归属不可越权**：`created_by` 是菜品的唯一属主。读可以全家庭共享（大厨能看到家人菜库做参考），写只能属主本人。
5. **点餐只认当前厨师**：下单时后端**强制**校验每个 `dishId.created_by === activeChef`，前端过滤只是体验优化，不是安全边界。

---

## 1. 数据库变更与增量迁移（`apps/server/drizzle/0001_single_chef_handover.sql`）

### 1.1 迁移文件总体结构

迁移必须**单事务**执行，且**语句顺序不可调换**（第 1 步收敛脏数据是第 2 步建索引成功的前提）：

```
BEGIN;
  -- ① 单厨师脏数据收敛（先降级多余厨师，再补 0 厨师家庭）
  -- ② 建立单厨师部分唯一索引
  -- ③ 新枚举类型 handover_direction / handover_status
  -- ④ 新表 chef_handover_requests + 约束 + 索引
  -- ⑤ dishes 归属索引
  -- ⑥ meal_orders 增列（chef_user_id / 取消三件套）+ 回填
  -- ⑦ 历史 PENDING 语义清理（本项目 v1.0 无此表，可跳过，见 1.7）
COMMIT;
```

> **关于 `CREATE INDEX CONCURRENTLY`**：它不能在事务块内执行。本项目内测期单家庭数据量 < 10⁴ 行，直接用普通 `CREATE INDEX`（持有 `SHARE` 锁，毫秒级）。若未来上量，拆出 `0001a_*`（无事务的 `CONCURRENTLY` 建索引）+ `0001b_*`（其余变更）两个文件，由发布脚本顺序执行。

> **迁移的书写方式**：本项目 `0000_init.sql` 是**手写、可直接 psql 执行**的（`drizzle.config.ts` 的 `out: './drizzle'` 只用于 `drizzle-kit` 参考，未纳入 `meta/` 快照）。`0001` 沿用同一约定：手写、幂等（`IF NOT EXISTS` / `DO $$ … EXCEPTION WHEN duplicate_object`）、单事务。**不要**用 `drizzle-kit generate` 生成，它会与手写文件的分支历史对不上。

### 1.2 ① 单厨师脏数据收敛

历史库若一个家庭有多位 `CHEF`，直接建唯一索引会失败。收敛策略：**保留最早加入的那位厨师，其余降级为食客**；若某家庭反而 0 位厨师但有活跃成员，把最早加入的活跃成员升为厨师。

```sql
-- ①-a 多余厨师降级：每个家庭按 joined_at, id 排序，rn > 1 的 CHEF 全部降为 DINER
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
```

> 注意：`family_members` **没有** `updated_at` 列，收敛语句不要写 `updated_at = now()`（否则迁移报错）。

**收敛后自检**（迁移末尾加一条 `DO $$ ... RAISE EXCEPTION ... $$`，失败即回滚，避免带病上线）：

```sql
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
```

### 1.3 ② 单厨师部分唯一索引

```sql
CREATE UNIQUE INDEX IF NOT EXISTS uq_family_single_chef
  ON family_members (family_id)
  WHERE role = 'CHEF' AND status = 'active';
```

语义：**同一家庭至多一位活跃厨师**；成员 `left` 后不再占用该唯一槽位，重新加入时自然可被再次提升。

Drizzle 侧（`db/schema.ts` 的 `familyMembers` 表配置追加）：

```ts
uniqueIndex('uq_family_single_chef')
  .on(t.familyId)
  .where(sql`role = 'CHEF' AND status = 'active'`),
```

> ⚠️ **部分唯一索引无法声明为 `DEFERRABLE`**（只有表级 UNIQUE 约束可以，而表级约束无法带 `WHERE`）。因此**「先降级、后升级」的两条 UPDATE 顺序是硬约束**，不能靠延迟约束绕过；详见 §1.6 与 §3.1。

### 1.4 ③④ 交接申请表

```sql
-- 枚举
DO $$ BEGIN
  CREATE TYPE handover_direction AS ENUM ('CHEF_INVITE', 'DINER_APPLY');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE handover_status AS ENUM
    ('PENDING', 'ACCEPTED', 'REJECTED', 'CANCELLED', 'EXPIRED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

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
  -- 惰性过期（默认 24h，见 §3.1 决策 D-3）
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
```

字段语义约束（**应用层强制**，SQL 无法表达，因为需要 join 成员表）：

- `direction='CHEF_INVITE'` ⇒ `initiator_id` 当时是活跃 CHEF，`target_id` 当时是活跃 DINER；
- `direction='DINER_APPLY'` ⇒ `initiator_id` 当时是活跃 DINER，`target_id` 当时是活跃 CHEF；
- 两者都要求二人当前均为 `status='active'`。

> `ON DELETE CASCADE` 挂在 `users` 上：账号被**物理删除**（本项目只做匿名化，不会物理删）时清理；正常注销走 `forceLeave` + 主动 `CANCELLED`，见 §3.2。

### 1.5 ⑤ dishes 归属索引

```sql
-- 支撑两条核心查询：scope=MINE 与 scope=CHEF_MENU
CREATE INDEX IF NOT EXISTS idx_dishes_family_creator
  ON dishes (family_id, created_by)
  WHERE deleted_at IS NULL;
```

Drizzle：

```ts
index('idx_dishes_family_creator')
  .on(t.familyId, t.createdBy)
  .where(sql`deleted_at IS NULL`),
```

> 现有 `idx_dishes_family` 已能覆盖「全家庭列表」，但**无法**高效支撑 `WHERE family_id=? AND created_by=?`，故新增。不删除旧索引（`idx_dishes_family` 是 `idx_dishes_family_creator` 的前缀，可在后续版本评估合并，本次不动）。

### 1.6 ⑥ meal_orders 增列与回填

```sql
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
```

**`chef_user_id` 允许为 `NULL` 的三种情形**（服务层必须容忍，不可当断言）：

1. 历史家庭在回填时恰好 0 位厨师（已被 ①-b 修复，理论不发生）；
2. 厨师账号注销后该用户行被匿名化（行仍存在，外键不失效，实际不为 NULL）；
3. 未来数据导入。

**语义**：`chef_user_id` 是「这单归属哪位厨师」的**快照**。它不等于 `locked_by`（`locked_by` 是锁单动作执行人）。在单厨师制下二者恒等，保留 `chef_user_id` 是为了：交接阻断判定、历史订单归因、以及未来「一单多厨」演进留口。

Drizzle（`mealOrders` 表追加）：

```ts
chefUserId: uuid('chef_user_id').references(() => users.id),
cancelledBy: uuid('cancelled_by').references(() => users.id),
cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
cancelReason: text('cancel_reason'),
```

**取消字段与既有 `uq_order_slot_active` 的兼容性**：该唯一索引谓词是 `status <> 'CANCELLED'`，取消后自动释放餐次槽位，因此「取消 → 重新建同餐次订单」无需任何额外处理，**也无需清空 `order_items`**（保留快照供历史查看；`O1` 列表按 `status` 渲染为「已取消」）。

### 1.7 ⑦ 历史 PENDING 语义清理

v1.0 无此表，正常升级路径下本步为空操作。若存在「灰度期间写入的 PENDING」，一律置为 `CANCELLED`（不 `EXPIRED`，避免与惰性过期逻辑混淆）：

```sql
UPDATE chef_handover_requests
   SET status = 'CANCELLED',
       responded_at = COALESCE(responded_at, now()),
       responded_by = COALESCE(responded_by, initiator_id),
       updated_at = now()
 WHERE status = 'PENDING' AND expires_at <= now();
```

### 1.8 迁移验收 SQL（施工者必须逐条跑通）

```sql
-- 1. 无多厨师家庭
SELECT family_id, count(*) FROM family_members
 WHERE role='CHEF' AND status='active' GROUP BY 1 HAVING count(*) > 1;   -- 期望 0 行
-- 2. 有活跃成员的家庭都有 1 位厨师
SELECT f.id FROM families f
 WHERE EXISTS (SELECT 1 FROM family_members m WHERE m.family_id=f.id AND m.status='active')
   AND NOT EXISTS (SELECT 1 FROM family_members m WHERE m.family_id=f.id AND m.role='CHEF' AND m.status='active');
-- 3. 每家庭至多 1 条 PENDING
SELECT family_id, count(*) FROM chef_handover_requests WHERE status='PENDING' GROUP BY 1 HAVING count(*)>1;
-- 4. 新索引存在
SELECT indexname FROM pg_indexes WHERE tablename IN ('family_members','chef_handover_requests','dishes','meal_orders')
   AND indexname IN ('uq_family_single_chef','uq_handover_pending','idx_dishes_family_creator','idx_orders_family_chef_status');
```

---

## 2. `@eatzy/shared` 共享契约增量清单

> 全部改动集中在 `packages/shared/src/`，**一次提交**，因为它同时是后端与移动端的编译边界。

### 2.1 新增枚举（`enums.ts`）

```ts
export const HANDOVER_DIRECTIONS = ['CHEF_INVITE', 'DINER_APPLY'] as const;
export const HandoverDirectionSchema = z.enum(HANDOVER_DIRECTIONS);
export type HandoverDirection = z.infer<typeof HandoverDirectionSchema>;

export const HANDOVER_STATUSES = [
  'PENDING', 'ACCEPTED', 'REJECTED', 'CANCELLED', 'EXPIRED',
] as const;
export const HandoverStatusSchema = z.enum(HANDOVER_STATUSES);
export type HandoverStatus = z.infer<typeof HandoverStatusSchema>;

/** D1 查询范围：当前厨师菜单 / 我的菜库 / 全家庭（只读参考） */
export const DISH_SCOPES = ['CHEF_MENU', 'MINE', 'ALL'] as const;
export const DishScopeSchema = z.enum(DISH_SCOPES);
export type DishScope = z.infer<typeof DishScopeSchema>;
```

标签常量（供移动端直接渲染，禁止页面里手写中文）：

```ts
export const HANDOVER_DIRECTION_LABELS: Record<HandoverDirection, string> = {
  CHEF_INVITE: '请 TA 接班',
  DINER_APPLY: '申请当大厨',
};
export const HANDOVER_STATUS_LABELS: Record<HandoverStatus, string> = {
  PENDING: '等待确认', ACCEPTED: '已交接', REJECTED: '已拒绝',
  CANCELLED: '已撤回', EXPIRED: '已过期',
};
export const DISH_SCOPE_LABELS: Record<DishScope, string> = {
  CHEF_MENU: '当前大厨的菜', MINE: '我的菜库', ALL: '全家菜库',
};
```

### 2.2 新增错误码（`errors.ts`）

> ⚠️ `packages/shared/src/__tests__/contracts.spec.ts` 断言 `Object.values(ERROR_CODES).length === 24`。新增后**必须同步改为 35**（24 + 11），否则共享包单测直接红。

| 常量 | 码 | HTTP | 中文提示 | 触发点 |
|---|---|---|---|---|
| `FAMILY_HANDOVER_PENDING` | E2007 | 409 | 已经有待处理的厨师交接，先处理完再发起 | 创建时已存在 PENDING（含 23505 兜底） |
| `FAMILY_HANDOVER_NOT_FOUND` | E2008 | 404 | 交接申请不存在或已被处理 | id 查不到 / 非本家庭 |
| `FAMILY_HANDOVER_NOT_ALLOWED` | E2009 | 403 | 你没有权限处理这条交接申请 | 非接收人点同意/拒绝，或非发起人撤回 |
| `FAMILY_HANDOVER_BLOCKED_BY_ORDER` | E2010 | 409 | 家里还有没做完的订单，先完成或取消再交接 | 存在 `OPEN/LOCKED/APPROVED` 订单 |
| `FAMILY_CHEF_STATE_CONFLICT` | E2011 | 409 | 厨师状态刚刚变了，刷新看看最新情况 | 交接事务内 CAS 失败（并发同意/被移除） |
| `FAMILY_HANDOVER_SELF` | E2012 | 400 | 不能和自己做厨师交接 | `initiatorId === targetId` |
| `FAMILY_ROLE_DIRECT_CHANGE_FORBIDDEN` | E2013 | 409 | 大厨身份只能通过「厨师交接」更换 | F6 任意调用；F7/F8 厨师离开未交接 |
| `FAMILY_HANDOVER_TARGET_UNAVAILABLE` | E2014 | 409 | 对方已不是这个家的成员，交接失效了 | 接收人/发起人已 `left` 或非 active |
| `DISH_NOT_OWNED` | E3003 | 403 | 只能修改自己菜库里的菜 | D4/D5 非属主 |
| `DISH_NOT_BY_CURRENT_CHEF` | E3004 | 409 | 这道菜不在当前大厨的菜单里，刷新后重选 | O2/O6 校验 `created_by !== activeChef` |
| `ORDER_CANCEL_NOT_ALLOWED` | E4007 | 409 | 当前状态的订单不能取消 | O15 对 `COMPLETED/CANCELLED` 取消 |

`ERROR_MESSAGES` 与 `ERROR_HTTP_STATUS` 必须逐条补齐（`Record<ErrorCode, …>` 会强制编译期发现遗漏）。

> **保留 E2004 但改语义**：`FAMILY_LAST_CHEF` 提示文案改为「你是这个家唯一的大厨，请先把大厨交给别人再离开」。它在 v1.1 只从 F7/F8 路径抛出（见 §3.2），F6 路径改抛 E2013。

### 2.3 新增 / 调整 REST 路由（`api-routes.ts`）

```ts
export const API_ROUTES = {
  // …既有保持不变…

  families: {
    // …既有…
    // F6 保留路由常量（前端需能编译），后端固定抛 E2013
    member: (fid, userId) => `${API_PREFIX}/families/${fid}/members/${userId}`,
  },

  // F9-F13 厨师交接（新增）
  handovers: {
    list:   (fid) => `${API_PREFIX}/families/${fid}/chef-handovers`,
    create: (fid) => `${API_PREFIX}/families/${fid}/chef-handovers`,
    detail: (fid, hid) => `${API_PREFIX}/families/${fid}/chef-handovers/${hid}`,
    accept: (fid, hid) => `${API_PREFIX}/families/${fid}/chef-handovers/${hid}/accept`,
    reject: (fid, hid) => `${API_PREFIX}/families/${fid}/chef-handovers/${hid}/reject`,
    cancel: (fid, hid) => `${API_PREFIX}/families/${fid}/chef-handovers/${hid}/cancel`,
  },

  orders: {
    // …既有 O1-O14…
    cancel: (fid, oid) => `${API_PREFIX}/families/${fid}/orders/${oid}/cancel`, // O15
  },
} as const;
```

**接口总表（增量 + 变更）**

| # | 方法 路径 | 鉴权 | 说明 |
|---|---|---|---|
| F6 | `PATCH /families/:fid/members/:userId` | — | **废弃**：一律 `E2013`（保留路由避免旧客户端 404，便于统一提示） |
| F9 | `GET /families/:fid/chef-handovers?status=` | User（成员） | 交接列表，默认 `status=PENDING`；返回至多 1 条 PENDING + 最近 N 条历史 |
| F10 | `POST /families/:fid/chef-handovers` | User（成员） | 发起交接，body `{targetUserId, direction, message?}` |
| F11 | `POST /families/:fid/chef-handovers/:hid/accept` | User（**接收人**） | 同意 → 原子互换；`200` 返回最新成员列表 + 订单未受影响确认 |
| F12 | `POST /families/:fid/chef-handovers/:hid/reject` | User（**接收人**） | 拒绝，body `{reason?}`；`200` |
| F13 | `POST /families/:fid/chef-handovers/:hid/cancel` | User（**发起人**） | 撤回；`200` |
| D1 | `GET /families/:fid/dishes?scope=&category=&status=&q=&page=` | User | 新增 `scope`，默认 `CHEF_MENU` |
| D2 | `POST /families/:fid/dishes` | **User（全员）** | 写 `created_by = 当前用户` |
| D4/D5 | `PATCH/DELETE /families/:fid/dishes/:dishId` | **User（全员）** | 属主校验：非 `created_by` → `E3003` |
| D6 | `GET /families/:fid/dishes/:dishId/reviews` | **User（全员）** | 家人也能看复盘 |
| D7 | `POST /families/:fid/uploads` | **User（全员）** | 为「自己的菜」传图 |
| O2 | `POST /families/:fid/orders` | User | 新增校验：所有 `dishId.created_by === activeChef`，否则 `E3004`；**大厨加菜复用此接口** |
| O15 | `POST /families/:fid/orders/:orderId/cancel` | Chef | 取消 `OPEN/LOCKED/APPROVED` 订单，body `{reason?}` |

**「大厨加菜」的清晰约定（不新增接口）**：大厨在厨房页选择**自己菜库里**的菜 → 直接调用 `O2`，`requesterId = 大厨本人`。理由：大厨也是家庭成员，其菜品 `created_by === activeChef` 天然通过归属校验；明细落库后由大厨在厨房页 `O6` 自行确认。**唯一例外**：若该餐次订单已被 `LOCKED/APPROVED`，`O2` 按既有规则返回 `E4003`，此时大厨需先 `O9` 解锁——这符合既有状态机，无需特判。

### 2.4 Zod Schema 增量

```ts
// schemas/family.ts
export const FamilySchema = z.object({
  // …既有字段…
  /** 当前唯一活跃厨师；家庭休眠或数据异常时为 null */
  currentChefUserId: UuidSchema.nullable().optional(),
  currentChefNickname: z.string().nullable().optional(),
});

// schemas/auth.ts —— 冷启动即可拿到厨师信息，避免多打一次 F5
export const AuthFamilySummarySchema = z.object({
  // …既有字段…
  currentChefUserId: UuidSchema.nullable().optional(),
  currentChefNickname: z.string().nullable().optional(),
});

// schemas/dish.ts
export const DishSummarySchema = z.object({
  // …既有…
  createdBy: UuidSchema,                       // v1.0 已有
  ownerNickname: z.string().nullable().optional(), // 新增：属主昵称
});
export const DishListQuerySchema = z.object({
  scope: DishScopeSchema.default('CHEF_MENU'),   // 新增
  category: DishCategorySchema.optional(),
  status: DishStatusSchema.optional(),
  q: z.string().trim().max(50).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

// schemas/order.ts
export const MealOrderSchema = z.object({
  // …既有…
  chefUserId: UuidSchema.nullable().optional(),   // 新增：本单归属厨师快照
  chefNickname: z.string().nullable().optional(),
  cancelledBy: UuidSchema.nullable().optional(),
  cancelledAt: IsoDateTimeSchema.nullable().optional(),
  cancelReason: z.string().nullable().optional(),
});
export const CancelOrderRequestSchema = z.object({
  reason: z.string().trim().max(200).optional(),
});
```

**交接 Schema（新文件 `schemas/handover.ts`，并在 `index.ts` 导出）**

```ts
export const ChefHandoverRequestSchema = z.object({
  id: UuidSchema,
  familyId: UuidSchema,
  direction: HandoverDirectionSchema,
  status: HandoverStatusSchema,
  initiatorId: UuidSchema,
  initiatorNickname: z.string(),
  targetId: UuidSchema,
  targetNickname: z.string(),
  message: z.string().nullable(),
  respondedBy: UuidSchema.nullable(),
  respondedAt: IsoDateTimeSchema.nullable(),
  expiresAt: IsoDateTimeSchema,
  createdAt: IsoDateTimeSchema,
});
export type ChefHandoverRequest = z.infer<typeof ChefHandoverRequestSchema>;

export const ChefHandoverListResponseSchema = z.object({
  pending: ChefHandoverRequestSchema.nullable(),
  history: z.array(ChefHandoverRequestSchema),
});

export const CreateChefHandoverRequestSchema = z.object({
  targetUserId: UuidSchema,
  direction: HandoverDirectionSchema,
  message: z.string().trim().max(200).optional(),
}).refine((v) => true); // 语义校验（角色/方向匹配）在服务层，需查库

export const AcceptHandoverResponseSchema = z.object({
  request: ChefHandoverRequestSchema,
  members: z.array(FamilyMemberSchema),
  /** 互换后的厨师 userId，便于客户端立刻重定向 Tab */
  currentChefUserId: UuidSchema,
});

export const RejectHandoverRequestSchema = z.object({
  reason: z.string().trim().max(200).optional(),
});
```

### 2.5 WebSocket 事件增量（`schemas/ws.ts`）

```ts
export const WS_EVENTS = {
  // …既有…
  CHEF_HANDOVER_CHANGED: 'chef.handover.changed',
  ORDER_CANCELLED: 'order.cancelled',
} as const;

export const WsChefHandoverChangedPayloadSchema = z.object({
  familyId: UuidSchema,
  requestId: UuidSchema,
  direction: HandoverDirectionSchema,
  status: HandoverStatusSchema,          // PENDING / ACCEPTED / REJECTED / CANCELLED / EXPIRED
  initiatorId: UuidSchema,
  initiatorName: z.string(),
  targetId: UuidSchema,
  targetName: z.string(),
  /** ACCEPTED 时为互换后的新厨师；其余为当前厨师 */
  currentChefUserId: UuidSchema.nullable(),
});

export const WsOrderCancelledPayloadSchema = z.object({
  familyId: UuidSchema,
  orderId: UuidSchema,
  byName: z.string(),
  reason: z.string().nullable(),
});
```

> 移动端 `src/services/realtime.ts` 的 `REALTIME_EVENTS` 数组**必须同步追加**这两个事件，否则 socket 收到了也不会派发给 store。

---

## 3. 后端服务与并发状态机

### 3.1 `ChefHandoverService`（新建 `apps/server/src/family/chef-handover.service.ts`）

#### 3.1.1 状态机

```
                    ┌───────────── cancel（发起人）──────────────┐
                    │                                          ▼
 create ──► PENDING ──accept（接收人）──► ACCEPTED      CANCELLED
                    ├──reject（接收人）──► REJECTED
                    └──expires_at 到期 ──► EXPIRED（惰性判定）
```

- 终态不可再迁移；任何非 `PENDING` 上的 accept/reject/cancel 一律 `E2008`（不泄露「已处理」的具体终态）。
- **无定时任务**：`EXPIRED` 由每次读/写前的惰性判定产生（见决策 D-3）。

#### 3.1.2 权限矩阵

| 动作 | 谁能做 | 前置校验（顺序即执行顺序） |
|---|---|---|
| `create` | 任一活跃成员 | ① 家庭成员（Guard）→ ② `initiatorId ≠ targetId`（E2012）→ ③ 按 direction 校验双方角色（E2009）→ ④ 双方均 `status='active'`（E2014）→ ⑤ 无未完结订单（E2010）→ ⑥ 无 PENDING（先查后插，23505 兜底 → E2007） |
| `accept` | **接收人** | ① 是接收人（E2009）→ ② 申请 `PENDING` 且未过期（E2008）→ ③ 双方仍 active（E2014）→ ④ 角色仍与 direction 匹配（E2011）→ ⑤ 无未完结订单（E2010）→ ⑥ 原子互换 |
| `reject` | **接收人** | ① 是接收人（E2009）→ ② `PENDING`（E2008）→ ③ CAS 置 `REJECTED` |
| `cancel` | **发起人** | ① 是发起人（E2009）→ ② `PENDING`（E2008）→ ③ CAS 置 `CANCELLED` |
| `list` | 任一活跃成员 | 成员可看全部（家庭内无隐私诉求） |

**关键**：`E2009` 与 `E2008` 的判定顺序必须是「先判权限、后判存在」，否则可被用来枚举 `hid` 是否存在。

#### 3.1.3 accept 的原子事务（本设计的核心，逐行照抄）

```ts
async accept(input: { familyId: string; requestId: string; actorId: string }): Promise<AcceptResult> {
  return this.repos.transaction(async (tx) => {
    // 1) 家庭级互斥锁：把「同一家庭的交接」串行化
    const locked = await tx.families.lockForUpdate(input.familyId);
    if (!locked) throw new AppException(ERROR_CODES.FAMILY_NOT_MEMBER);

    // 2) 读申请并加行锁
    const req = await tx.chefHandovers.findByIdForUpdate(input.familyId, input.requestId);
    if (!req || req.status !== 'PENDING') throw new AppException(ERROR_CODES.FAMILY_HANDOVER_NOT_FOUND);
    if (req.expiresAt <= this.clock.now()) {
      await tx.chefHandovers.transition(req.id, 'PENDING', 'EXPIRED', input.actorId);
      throw new AppException(ERROR_CODES.FAMILY_HANDOVER_NOT_FOUND, '这条交接已经过期了');
    }

    // 3) 权限：只有接收人能同意
    if (req.targetId !== input.actorId) throw new AppException(ERROR_CODES.FAMILY_HANDOVER_NOT_ALLOWED);

    // 4) 双方仍是活跃成员
    const [initiator, target] = await Promise.all([
      tx.familyMembers.findMembership(input.familyId, req.initiatorId),
      tx.familyMembers.findMembership(input.familyId, req.targetId),
    ]);
    if (!initiator || initiator.status !== 'active' || !target || target.status !== 'active') {
      throw new AppException(ERROR_CODES.FAMILY_HANDOVER_TARGET_UNAVAILABLE);
    }

    // 5) 角色仍与方向匹配（防止期间被 F7 移除/重加入改变角色）
    const oldChefId = req.direction === 'CHEF_INVITE' ? req.initiatorId : req.targetId;
    const newChefId = req.direction === 'CHEF_INVITE' ? req.targetId : req.initiatorId;
    const oldChef = await tx.familyMembers.findMembership(input.familyId, oldChefId);
    const newChef = await tx.familyMembers.findMembership(input.familyId, newChefId);
    if (oldChef?.role !== 'CHEF' || newChef?.role !== 'DINER') {
      throw new AppException(ERROR_CODES.FAMILY_CHEF_STATE_CONFLICT);
    }

    // 6) 进行中订单阻断（在锁内复查，覆盖「创建时无单、之后有人下单」）
    const blocking = await tx.mealOrders.countUnfinished(input.familyId); // status IN (OPEN,LOCKED,APPROVED)
    if (blocking > 0) {
      throw new AppException(ERROR_CODES.FAMILY_HANDOVER_BLOCKED_BY_ORDER, undefined, { blockingOrders: blocking });
    }

    // 7) ⚠️ 顺序铁律：先降级，再升级（否则撞 uq_family_single_chef）
    const demoted = await tx.familyMembers.demoteChef(input.familyId, oldChefId);
    if (!demoted) throw new AppException(ERROR_CODES.FAMILY_CHEF_STATE_CONFLICT);
    const promoted = await tx.familyMembers.promoteToChef(input.familyId, newChefId);
    if (!promoted) throw new AppException(ERROR_CODES.FAMILY_CHEF_STATE_CONFLICT);

    // 8) 关闭申请（CAS，防双端同时点同意）
    const closed = await tx.chefHandovers.transition(req.id, 'PENDING', 'ACCEPTED', input.actorId);
    if (!closed) throw new AppException(ERROR_CODES.FAMILY_CHEF_STATE_CONFLICT);

    const members = await tx.familyMembers.listActive(input.familyId);
    return { request: closed, members, currentChefUserId: newChefId };
  });
  // ⚠️ WS 广播与推送在事务提交之后、方法返回之前执行，绝不能在事务内 emit
}
```

仓库层新增方法（`ports.ts` 的 `FamilyMemberRepository` / `MealOrderRepository` / 新 `ChefHandoverRepository`）：

```ts
// FamilyMemberRepository
/** 仅当目标是活跃 CHEF 时降级；返回是否命中（影响行数 > 0）。 */
demoteChef(familyId: string, userId: string): Promise<boolean>;
/** 仅当目标是活跃 DINER 时升级；返回是否命中。 */
promoteToChef(familyId: string, userId: string): Promise<boolean>;
findActiveChef(familyId: string): Promise<MemberWithUser | null>;

// MealOrderRepository
/** status IN ('OPEN','LOCKED','APPROVED') 的数量。 */
countUnfinished(familyId: string): Promise<number>;

// FamilyRepository
/** SELECT id FROM families WHERE id=$1 FOR UPDATE（家庭级互斥锁）。 */
lockForUpdate(familyId: string): Promise<{ id: string } | null>;

// ChefHandoverRepository（新增）
findByIdForUpdate(familyId: string, id: string): Promise<HandoverRecord | null>;
findPending(familyId: string): Promise<HandoverRecord | null>;
list(familyId: string, opts: { status?: HandoverStatus; limit: number }): Promise<HandoverRecord[]>;
create(input: {...}): Promise<HandoverRecord>;
/** CAS：仅当 status = from 时迁移。返回迁移后的行或 null。 */
transition(id: string, from: HandoverStatus, to: HandoverStatus, actorId: string): Promise<HandoverRecord | null>;
/** 取消某用户参与的、某家庭的所有 PENDING（成员离开/注销时调用）。 */
cancelPendingForUser(familyId: string, userId: string, at: Date): Promise<number>;
```

`demoteChef` / `promoteToChef` 的 SQL（**必须带 `role` 与 `status` 双重条件**，这就是 CAS）：

```sql
-- demoteChef
UPDATE family_members SET role = 'DINER'
 WHERE family_id = $1 AND user_id = $2 AND role = 'CHEF' AND status = 'active';

-- promoteToChef
UPDATE family_members SET role = 'CHEF'
 WHERE family_id = $1 AND user_id = $2 AND role = 'DINER' AND status = 'active';
```

#### 3.1.4 并发竞态防护（三层）

| 层 | 机制 | 覆盖的竞态 |
|---|---|---|
| L1 | `families` 行 `FOR UPDATE` | 同一家庭两个交接请求/两个 accept 串行 |
| L2 | `uq_handover_pending` 部分唯一索引 | 两成员同时 `create` → 后者 23505 → `E2007` |
| L3 | `transition()` 的 `WHERE status='PENDING'` CAS + `demote/promote` 的角色 CAS | 双端同时点同意 / 交接同时被撤回 |

**订单插入与交接的竞态**（详见 §5 第 4 条）：`O2` 在**事务内**对「当前厨师成员行」加 `FOR SHARE`，与交接事务的 `UPDATE family_members`（行级排他锁）互斥。

```ts
// OrdersService.createOrAppend 事务开头（注意：谓词必须带 role/status）
const chef = await tx.familyMembers.lockActiveChefForShare(familyId);
// SELECT m.*, u.nickname FROM family_members m JOIN users u …
//  WHERE m.family_id=$1 AND m.role='CHEF' AND m.status='active' FOR SHARE OF m
if (!chef) throw new AppException(ERROR_CODES.FAMILY_CHEF_STATE_CONFLICT);
```

**为什么谓词必须带 `role='CHEF'`**：若只按 `user_id` 加锁，会出现这个穿透——O2 在事务外读到「王建国是厨师」→ 交接事务先提交（王建国已降级）→ O2 再进事务加锁，锁到一个已降级但仍存在的行，于是拿旧厨师快照下单成功。带上 `role='CHEF'` 谓词后，此时查询命中 0 行 → `E2011`，用户刷新后重选。

**由此得到的硬约束**：`O2` 的**菜品归属校验也必须在同一事务内、用锁到的 `chef.userId` 重做一遍**（事务外那次校验只用于尽早给出 `E3004` 的友好错误，不能作为安全边界）。

#### 3.1.5 关键设计决策（评审时请重点确认）

| 编号 | 决策 | 理由 |
|---|---|---|
| **D-1** | 交接期间**不**冻结点餐（食客可继续在无未完结订单时下单） | 冻结需要额外的 `family.status` 字段与恢复逻辑，收益极低；用 `E2010` 的「先清空订单」约束已足够 |
| **D-2** | 存在 `OPEN/LOCKED/APPROVED` 订单时**同时**禁止发起与同意 | 与用户确认的规则一致；避免「申请挂着、订单做完、再同意」期间角色错配导致审批人不对 |
| **D-3** | 交接申请 **24h 惰性过期**，无定时任务 | 防止「被点名的人不响应」导致家庭永久无法发起新交接（唯一索引只允许 1 条 PENDING）。惰性判定点：`list` / `accept` / `reject` / `cancel` / `create` 前 |
| **D-4** | `COMPLETED` / `CANCELLED` 订单**不**阻断交接 | 已终结的单不涉及审批人 |
| **D-5** | 交接成功后**不**迁移历史订单的 `chef_user_id` | 历史归因应保持真实；新订单自然写入新厨师 |
| **D-6** | 交接成功后**不**自动清空任何人的购物车 | 购物车是客户端本地状态；服务端用 `E3004` 兜底，客户端收到 `chef.handover.changed` 后自行裁剪（§4.4） |

### 3.2 `ChefContinuityService` 改造

| 方法 | v1.0 | v1.1 |
|---|---|---|
| `changeRole`（F6） | 允许升降，降级时 `E2004` 兜底 | **整体废弃**：任何调用直接 `E2013`，`details: { handoverRequired: true }`。保留方法签名以缩小改动面 |
| `removeMember`（F7） | 最后厨师不可移除 | 目标若是**当前唯一厨师**且家庭还有其他活跃成员 → `E2004`（文案改为「请先把大厨交给别人」）；目标若是食客 → 允许；移除前 `cancelPendingForUser(familyId, targetUserId)` |
| `leaveFamily`（F8） | 最后厨师不可退出 | 同上：唯一厨师且还有其他成员 → `E2004`；最后一位成员（含唯一厨师）→ 允许，家庭休眠。退出前 `cancelPendingForUser` |
| `forceLeave`（注销） | 自动提升最早成员为厨师 | 保持自动提升语义（注销不可被阻塞），并：① 提升前若存在 PENDING 交接且接收人是被提升者，直接 `CANCELLED`；② 退出后 `cancelPendingForUser`；③ **新厨师提升必须走 `promoteToChef`（带角色 CAS）**，且因为此刻原厨师仍是 CHEF，必须先 `demoteChef` 再 `promoteToChef`（顺序同 §3.1.3） |

`forceLeave` 的调整顺序（原实现是「直接 setRole 提升」，在唯一索引下会冲突）：

```ts
// 原：先 setRole(successor, 'CHEF') 再 finalizeDeparture
// 新：必须先降级再升级
if (membership.role === 'CHEF' && others.length > 0) {
  const successor = others[0];
  await tx.familyMembers.demoteChef(input.familyId, input.userId);   // 先降
  await tx.familyMembers.promoteToChef(input.familyId, successor.membership.userId); // 后升
}
await tx.chefHandovers.cancelPendingForUser(input.familyId, input.userId, this.clock.now());
await this.finalizeDeparture(tx, input.familyId, input.userId, assessment);
```

> **这是本次改造最容易翻车的点**：v1.0 的 `forceLeave` 与 `finalizeDeparture` 都假定「可以同时有两位厨师」，直接 `setRole` 提升会立刻撞 `uq_family_single_chef`。`chef-continuity.service.spec.ts` 的 `forceLeave` 用例必须补一条断言：`family_members` 中活跃 CHEF 数量恒为 1。

### 3.3 `DishesService` & `UploadsController` 权限改造

**Controller 层**：`D2/D4/D5/D6` 的 `@UseGuards(ChefGuard)` 全部改为 `@UseGuards(FamilyGuard)`；`UploadsController` 同理。

**Service 层新增属主校验**（`update` / `remove` 的开头）：

```ts
private assertOwner(dish: DishRecord, userId: string): void {
  if (dish.createdBy !== userId) {
    throw new AppException(ERROR_CODES.DISH_NOT_OWNED, undefined, {
      dishId: dish.id,
      ownerId: dish.createdBy,
    });
  }
}
```

`list` 的 scope 解析（`DishesService.list` 新增 `viewerId` 与 `activeChefId` 参数）：

```ts
async list(input: {
  familyId: string; viewerId: string; activeChefId: string | null; query: DishListQuery;
}): Promise<DishListResponse> {
  const ownerFilter =
    input.query.scope === 'MINE'      ? input.viewerId
  : input.query.scope === 'CHEF_MENU' ? input.activeChefId
  : null; // ALL → 不过滤
  // CHEF_MENU 且家庭无活跃厨师（休眠态）→ 直接返回空列表，不要退化成 ALL
  if (input.query.scope === 'CHEF_MENU' && !ownerFilter) {
    return { items: [], page: input.query.page, pageSize: input.query.pageSize, total: 0 };
  }
  const { rows, total } = await this.repos.dishes.list(input.familyId, {
    ...input.query, createdBy: ownerFilter ?? undefined,
  });
  ...
}
```

`DishListFilters` 增加 `createdBy?: string`；`DishRepository.list` 在 SQL 里追加 `eq(dishes.createdBy, filters.createdBy)`。

**`ownerNickname` 的填充**：`DishRepository.listAuthorNames(familyId)` 已存在（返回 `Map<userId, nickname>`），`toSummary` 时传入该 map 即可，**不要**逐条 `users.findById`（N+1）。

**上传归属**：`UploadsController` 只做「存图」，图片与菜品的绑定发生在 `D2/D4` 的 `coverUrl` 字段。因此上传本身**不需要**属主校验，只需 `FamilyGuard`。但要在路由注释里写清：**任何成员上传的图都可以被任意成员的菜品引用**——这是可接受的（家庭内共享图片资产），若未来需要防滥用，再加 `uploads.created_by` 表。

### 3.4 `OrdersService` 改造

#### 3.4.1 O2 提交/追加：菜品归属校验

```ts
// 事务外先做快照与归属校验（一次查询拿厨师，避免 N 次）
const activeChef = await this.repos.familyMembers.findActiveChef(familyId);
if (!activeChef) throw new AppException(ERROR_CODES.FAMILY_CHEF_STATE_CONFLICT);

for (const item of body.items) {
  const dish = await this.repos.dishes.findByIdInFamily(familyId, item.dishId);
  if (!dish) throw new AppException(ERROR_CODES.DISH_NOT_FOUND);
  if (dish.createdBy !== activeChef.membership.userId) {
    throw new AppException(ERROR_CODES.DISH_NOT_BY_CURRENT_CHEF, undefined, {
      dishId: dish.id, dishName: dish.name, currentChefUserId: activeChef.membership.userId,
    });
  }
  snapshots.push({ dishId: dish.id, dishName: dish.name, ... });
}
```

追加到既有订单时**额外**校验订单归属：

```ts
if (existing.chefUserId && existing.chefUserId !== activeChef.membership.userId) {
  // 理论上被 §3.1.3 第 6 步阻断（未完结订单存在时无法交接），这里是纵深防御
  throw new AppException(ERROR_CODES.DISH_NOT_BY_CURRENT_CHEF, '这单是上一位大厨的，先请他做完或取消');
}
```

新建订单时写入 `chefUserId: activeChef.membership.userId`。

#### 3.4.2 事务内加 `FOR SHARE`（见 §3.1.4）

#### 3.4.3 O15 取消订单

```ts
async cancel(input: { familyId: string; orderId: string; chefId: string; chefName: string; reason?: string }) {
  const order = await this.requireOrder(input.familyId, input.orderId);
  if (order.status !== 'OPEN' && order.status !== 'LOCKED' && order.status !== 'APPROVED') {
    throw new AppException(ERROR_CODES.ORDER_CANCEL_NOT_ALLOWED, undefined, { status: order.status });
  }
  const now = this.clock.now();
  const cancelled = await this.repos.mealOrders.transition(input.familyId, input.orderId, {
    from: order.status, to: 'CANCELLED', version: order.version,
    cancelledBy: input.chefId, cancelledAt: now, cancelReason: input.reason?.trim() || null,
  });
  if (!cancelled) throw new AppException(ERROR_CODES.ORDER_STATE_CONFLICT);
  // 采购清单保留（历史可查），不做物理删除
  this.realtime.orderCancelled(...); this.push.fire(...);
  return this.toMealOrderDto(await this.buildDetail(input.familyId, cancelled));
}
```

`MealOrderRepository.transition` 的 `input` 增加 `cancelledBy/cancelledAt/cancelReason`，SQL 里对应写列；`from` 用「读到的当前状态」而非硬编码 `OPEN`，以支持三种前态。

#### 3.4.4 既有接口的厨师归属加固（推荐，非必须）

`O6/O7/O8/O9/O10` 在 `requireOrder` 之后追加：

```ts
if (order.chefUserId && order.chefUserId !== input.chefId) {
  throw new AppException(ERROR_CODES.FAMILY_CHEF_STATE_CONFLICT);
}
```

正常情况下**永不触发**（有未完结订单时无法交接），但能挡住「历史脏数据 + 并发窗口」的组合，属于纵深防御。评审若认为冗余可省略，但**不要**省略 O2 的归属校验——那是用户明确要求的安全边界。

---

## 4. 移动端（`@eatzy/mobile`）架构与交互改造

### 4.1 移除 `activeViewMode`，改为真实角色驱动

**store 变更（`src/store/useAppStore.ts`）**

| 动作 | 说明 |
|---|---|
| 删除 `AppState.activeViewMode`、`PersistedSession.activeViewMode` | — |
| 删除 `setViewMode` / `toggleViewMode` 两个 action | — |
| 删除 `CHEF_ROLE` / `DINER_ROLE` 常量与所有 `activeViewMode: …` 赋值（共 14 处） | 见 §4.1.1 清单 |
| 删除 `selectCanSwitchRole`（`useAppStore.ts:2658`） | 切视角入口已不存在 |
| 复用既有 `selectMyMember` / `selectMyRole`（`useAppStore.ts:2646/2653`） | 无需重写，只把页面里的 `activeViewMode` 换成它 |
| 新增选择器 | 见下 |

```ts
// 已存在，勿重复定义：
//   selectActiveMembers(state) / selectMyMember(state) / selectMyRole(state)
/** 当前家庭唯一活跃厨师（成员对象） */
export function selectCurrentChef(state: AppState): FamilyMember | null {
  return selectActiveMembers(state).find((m) => m.role === 'CHEF') ?? null;
}
/** 当前厨师名下的菜品（点餐页唯一数据源） */
export function selectChefMenu(state: AppState): DishSummary[] {
  const chef = selectCurrentChef(state);
  if (!chef) return EMPTY_DISHES;
  return selectActiveDishes(state).filter((d) => d.createdBy === chef.userId);
}
/** 我的菜库 */
export function selectMyDishes(state: AppState): DishSummary[] {
  const userId = state.user?.id;
  if (!userId) return EMPTY_DISHES;
  return selectActiveDishes(state).filter((d) => d.createdBy === userId);
}
/** 我需要处理的交接（我是接收人） */
export function selectMyPendingHandover(state: AppState): ChefHandoverRequest | null { … }
/** 家庭当前 PENDING 交接（无论我是哪一方） */
export function selectFamilyPendingHandover(state: AppState): ChefHandoverRequest | null { … }
```

**持久化兼容**：`PersistedSession` 去掉 `activeViewMode` 后，旧 JSON 里多出的字段会被 `JSON.parse` 原样带出但类型不匹配——`hydrate` 处做一次显式白名单拷贝（只取已知字段），避免旧安装包升级后状态错乱。**不要**直接 `{...parsed}` 展开。

**4.1.1 `activeViewMode` 引用清单（施工时逐一删除，`grep -rn activeViewMode apps/mobile` 必须归零）**

```
app/(tabs)/_layout.tsx:23,42
app/(tabs)/dishes.tsx:34,75
app/(tabs)/kitchen.tsx:45,46,78,86
app/(tabs)/profile.tsx:31,32,101,104,109,112
app/dish/[dishId].tsx:66,86
src/store/useAppStore.ts: 204,226,278,464,513,574,606,668,696,710,742,763,798,830,868,987,1023,1068,1120,1144,1154,1157,1160,1165
```

### 4.2 Tab 与冷启动落点

`app/(tabs)/_layout.tsx`：

```tsx
const myRole = useAppStore(selectMyRole);
const isChef = myRole === 'CHEF';

// 厨师：厨房 / 菜库 / 我的        （点餐、订单 隐藏）
// 食客：点餐 / 订单 / 我的菜库 / 我的（厨房 隐藏）
<Tabs.Screen name="kitchen" options={{ title: '厨房', href: isChef ? undefined : null, … }} />
<Tabs.Screen name="diner"   options={{ title: '点餐', href: isChef ? null : undefined, … }} />
<Tabs.Screen name="orders"  options={{ title: '订单', href: isChef ? null : undefined, … }} />
<Tabs.Screen name="dishes"  options={{ title: isChef ? '菜库' : '我的菜库', … }} />
<Tabs.Screen name="profile" options={{ title: '我的', … }} />
```

> **顺序问题**：expo-router 的 Tab 顺序由 `<Tabs.Screen>` 声明顺序决定。厨师端要呈现「厨房 / 菜库 / 我的」，食客端要呈现「点餐 / 订单 / 我的菜库 / 我的」。用一个 `<Tabs>` 无法同时满足两种顺序。**方案**：按 `isChef` 分支渲染两套 `<Tabs.Screen>` 序列（同一个 `<Tabs>` 组件，条件插入），这是 expo-router 支持的写法；不要用两个 `<Tabs>` 嵌套。

`app/index.tsx` 冷启动落点：

```tsx
// 已登录 + 已选家庭
router.replace(myRole === 'CHEF' ? '/(tabs)/kitchen' : '/(tabs)/diner');
```

`myRole` 为 `null`（家庭成员数据未就绪）时保持 loading，**不要**默认跳 `diner`（会造成厨师闪一下食客界面）。

### 4.3 页面改造清单

| 页面 | 改造要点 |
|---|---|
| `app/(tabs)/diner.tsx`（食客点餐） | ① 数据源 `selectActiveDishes` → `selectChefMenu`；② 顶部新增**今日掌勺人卡片**（头像 + 昵称 + 拿手菜数量 + 「TA 的菜」标签）；③ 无厨师（休眠/异常）→ `EmptyState`「家里还没有掌勺的大厨」；④ 菜品卡片显示属主时按 `ownerNickname`（在厨师菜单下恒为同一人，可不显示） |
| `app/(tabs)/dishes.tsx`（我的菜库 / 菜库） | ① 数据源 → `selectMyDishes`（大厨食客一致：都只看自己的）；② 标题按角色：厨师「菜库」/ 食客「我的菜库」；③ 新建按钮对**所有角色**可见（去掉 `isChef` 判断）；④ 卡片右上角操作区只在自己菜品上出现「编辑/删除」（属主恒为自己，实际恒出现）；⑤ 新增「＋ 从全家菜库参考」入口（`scope=ALL` 只读浏览，仅大厨可见）——可选，MVP 可不做 |
| `app/(tabs)/kitchen.tsx`（厨房） | ① 删除 `activeViewMode !== 'CHEF'` 的守卫分支（路由已由 Tab 隐藏，深链进来由 `_layout` 重定向）；② 新增**「＋ 大厨加菜」**入口：打开自己的菜库选择器 → 选菜 → 直接 `submitOrder`（复用 O2）；③ 每个订单卡片新增**「取消这单」**（O15，二次确认 + 可选理由）；④ 存在未完结订单时，交接入口置灰并提示「先把这几单做完」 |
| `app/family/members.tsx`（成员页） | ① **删除** 角色升降的 `confirmRoleChange`；② 厨师看到每位食客行右侧「请 TA 接班」；③ 食客看到厨师行右侧「申请当大厨」；④ 已有 PENDING 时，入口变为「等待 XX 确认 / 撤回」，并显示倒计时或「24 小时内有效」；⑤ 交接成功后整页刷新（成员角色已变） |
| `app/(tabs)/profile.tsx` | 删除「当前是大厨/食客 + 切换」卡片，改为只读标签：`{myRole === 'CHEF' ? '本家大厨' : '食客'}`；新增「厨师交接」行 → 跳成员页 |
| `app/dish/[dishId].tsx` | `isChef` 判断改为 `dish.createdBy === user.id`（编辑/删除按钮） |
| **全局横幅**（新增 `src/components/HandoverBanner.tsx`，挂在 `app/_layout.tsx` 的 Tabs 之上） | 当 `selectMyPendingHandover` 非空时，顶部吸顶横幅：「王建国 请你接班当大厨」+「同意 / 拒绝」双按钮；点击同意 → 调 F11 → 成功后 Tab 自动切换（`myRole` 变化触发 `_layout` 重渲染） |

### 4.4 交接后的客户端一致性处理

`applyRealtimeEvent` 新增分支：

```ts
case WS_EVENTS.CHEF_HANDOVER_CHANGED: {
  const p = WsChefHandoverChangedPayloadSchema.parse(payload);
  if (p.status === 'ACCEPTED' || p.status === 'CANCELLED' || p.status === 'EXPIRED') {
    // 1) 裁剪购物车：只保留仍属于当前厨师的菜
    const chefMenuIds = new Set(selectChefMenu(get()).map((d) => d.id));
    set((s) => ({ cart: s.cart.filter((line) => chefMenuIds.has(line.dishId)) }));
    // 2) 提示
    if (p.status === 'ACCEPTED') get().showToast(`现在由 ${p.targetName} 掌勺`, 'info');
  }
  void get().refreshWorkspace();   // 成员角色 / 家庭 currentChef 一并拉平
  break;
}
case WS_EVENTS.ORDER_CANCELLED: {
  void get().refreshWorkspace();
  break;
}
```

> **裁剪时机**：必须放在 `refreshWorkspace()` **之前**用旧菜单裁剪，否则新菜单尚未落地会误删全部购物车。正确写法是先裁剪再刷新（如上），刷新后 `selectChefMenu` 已是新厨师菜单，购物车不会「复活」旧菜。

### 4.5 Mock 单机体验设计

目标：**一部手机完整走通「三人各自私房菜库 → 发起交接 → 模拟对方同意/拒绝 → 视角切换」**。

**a) 数据改造（`src/services/mock-data.ts`）**

- 3 位成员：王建国（CHEF）、李慧（DINER）、王小宝（DINER）——已存在。
- 8 道演示菜按属主重新分配，让每人都有私房菜：

| 属主 | 菜品（与 `mock-data.ts` 现有 8 道一一对应） |
|---|---|
| 王建国 | 红烧排骨、清蒸鲈鱼、可乐鸡翅 |
| 李慧 | 番茄炒蛋、番茄蛋花汤、蒜蓉西兰花 |
| 王小宝 | 干煸四季豆、糖醋里脊 |

  实现：把 `createMockDishDetails()` 里硬编码的 `createdBy: CHEF_ID` 改为按 `DISH_IDS` 映射表取属主；`DishSummary` 增加 `ownerNickname`。
- `createMockMembers()` 保持三人，`role` 只有 `CHEF_ID` 为 `CHEF`。

**b) 演示成员切换（仅 Mock 模式可用）**

```ts
// useAppStore 新增
demoUserId: string | null;
switchDemoMember: (userId: string) => Promise<AuthResult>;
```

`switchDemoMember` 只在 `isMockMode()` 为真时生效：改写 `user`（用该成员的昵称/头像构造 `UserProfile`）+ `activeFamilyId` 不变 → `myRole` 选择器自动返回该成员角色 → Tab 与页面**无需任何特判**即切换。真实模式下该方法直接返回 `{ ok:false, message:'仅演示模式可切换' }`。

入口：`app/(tabs)/profile.tsx` 底部在 Mock 模式下显示「演示：切换成员视角」的三选一。

**c) Mock 交接（`src/services/mock-transport.ts` + store）**

- `mock-transport` 增加 `F9-F13` 路由的**最小可用实现**：维护一个模块级 `pendingHandover` 变量（注意：`createMockTransport` 每次调用都会重建，需把该状态提到模块作用域，否则 store 重建 transport 后丢失）。
- store 增加 `chefHandoversByFamily: Record<string, ChefHandoverRequest[]>` 与 action `createHandover` / `acceptHandover` / `rejectHandover` / `cancelHandover`，Mock 分支内直接改本地状态（与 `updateMemberRole` 的现有写法一致：`realMode()` 走 `remote.ts`，否则本地改）。
- **同意时的本地原子互换**（严格对应 §3.1.3 的顺序，否则 Mock 与真机行为不一致）：

```ts
// 先降级再升级
members = members.map((m) =>
  m.userId === oldChefId ? { ...m, role: 'DINER' } : m
).map((m) => (m.userId === newChefId ? { ...m, role: 'CHEF' } : m));
```

- **Mock 的「模拟对方同意」**：切换演示成员到接收人 → 横幅出现 → 点同意。这就是「单机双向体验」的完整闭环，不需要额外的伪造按钮。若产品希望更方便，可在成员页 PENDING 卡片上加一个仅 Mock 可见的「以对方身份同意」快捷按钮（调用 `switchDemoMember` + `acceptHandover`），但**必须**用 `isMockMode()` 包裹。

---

## 5. 风险与边界检查清单（施工与验收逐条核对）

| # | 场景 | 风险 | 处理方案 |
|---|---|---|---|
| **1** | 交接瞬间，食客购物车里还留着前厨师的菜 | 提交时 `E3004`，用户困惑「明明能选」 | 后端强校验（安全边界）+ 客户端收 `chef.handover.changed` 后立即裁剪购物车并 toast（§4.4）；点餐页进入时也按 `selectChefMenu` 重新过滤一次 |
| **2** | 家庭只有厨师一人（无其他活跃成员） | 无处可交接，UI 显示无效入口 | 成员页/厨房页：`activeMembers.length < 2` 时不渲染交接入口，改为说明「家里只有你一个人，邀请家人后才能交接」；此时厨师退出 = 家庭休眠（允许，不抛 E2004） |
| **3** | 成员被移除 / 主动退出 / 注销时存在待处理交接 | 悬挂 PENDING 永久占住唯一槽位，全家 24h 内无法再发起 | `removeMember` / `leaveFamily` / `forceLeave` 在同一事务内调用 `cancelPendingForUser(familyId, userId)`；接受方为离开者时同样取消 |
| **4** | 并发：交接 accept 与新订单 O2 提交同时发生 | accept 校验「无未完结订单」通过后，O2 插入新单 → 交接完成时已有归属旧厨师的在途订单 | accept 事务持 `families FOR UPDATE`；O2 事务持「当前厨师成员行 `FOR SHARE`」；二者互斥。另加 O2 的 `existing.chefUserId !== activeChef` 纵深校验 |
| **5** | 双方同时点「同意」（双端/双击） | 二次互换导致角色错乱 | `transition(id,'PENDING','ACCEPTED')` CAS：第二次影响 0 行 → `E2011`；UI 侧按钮点击后立即置 disabled |
| **6** | 两位成员同时发起交接 | 两条 PENDING 并存 | `uq_handover_pending` 部分唯一索引 → 23505 → `E2007`；服务层先查后插只为给友好错误，不依赖它保证正确性 |
| **7** | 被点名的人 24h 不响应 | 家庭被一条僵尸 PENDING 锁死 | 惰性过期（D-3）：任何交接读写前先 `UPDATE … SET status='EXPIRED' WHERE status='PENDING' AND expires_at<=now()`；发起人也可主动撤回 |
| **8** | 交接后新厨师名下**一道菜都没有** | 食客点餐页空白，以为出 bug | 点餐页空态文案明确：「李慧 还没添加自己的菜，去提醒 TA 吧」；交接同意前，前端在确认弹窗里提示「对方菜库有 N 道菜」，N=0 时给出黄色警示 |
| **9** | 食客删除自己的菜，而该菜已在 `OPEN` 订单里 | 大厨开火时找不到配料 | 菜品是**软删除**，`dish_ingredients` 不级联删除（`ON DELETE CASCADE` 只对物理删生效），`buildMergeRows` 用 `listForDish(item.dishId)` 仍能取到配料 → 开火正常。需在 `D5` 加提示：「这道菜在 XX 的订单里，删除后不影响已下的单」 |
| **10** | 历史订单 `chef_user_id` 为 NULL | 若把它当断言会在 `order.chefUserId !== chefId` 处误伤 | 所有归属校验统一写法 `if (order.chefUserId && order.chefUserId !== actorId)`；NULL 视为「未知，放行」 |
| **11** | 迁移时历史库有多位厨师 | 建唯一索引直接失败，迁移回滚 | §1.2 的收敛 SQL 必须**在**建索引之前，且末尾带 `DO $$ RAISE EXCEPTION` 自检 |
| **12** | 厨师注销（`forceLeave`）时直接 `setRole` 提升继任者 | 撞 `uq_family_single_chef`，注销流程报错 | 必须先 `demoteChef` 再 `promoteToChef`（§3.2）；`forceLeave` 单测补「活跃厨师数恒为 1」断言 |
| **13** | 大厨想给自己加菜，但该餐次订单已 `LOCKED` | `O2` 返回 `E4003`，大厨困惑 | 厨房页「大厨加菜」按钮在订单 `status !== 'OPEN'` 时隐藏或置灰，并提示「先解锁这单」 |
| **14** | 深链直接访问 `/(tabs)/diner` 但当前是厨师 | 看到不该看到的点餐页，甚至误下单 | `_layout` 里按 `isChef` 设 `href: null` 只隐藏 Tab，不阻止深链。需在 `diner.tsx` 顶部加守卫：`if (myRole === 'CHEF') return <Redirect href="/(tabs)/kitchen" />`；`kitchen.tsx` 对称处理 |
| **15** | 交接成功瞬间，旧厨师正在 `O6` 审批页面 | 审批请求落到已不是厨师的人身上 | `ChefGuard` 每次都从 DB 读 `role`，交接后旧厨师的下一次请求即 `E2002`；前端把 `E2002` 映射为「你已不是大厨，正在返回厨房」并刷新 |
| **16** | `contracts.spec.ts` 硬断言错误码数量 24 | 新增 11 个码后共享包单测红 | 同步改为 35，并把新增码加入「message + http status 非空」的遍历断言（已有逻辑自动覆盖） |
| **17** | 旧客户端（v1.0 安装包）调用 F6 | 收到 `E2013`，行为不明 | `E2013` 的 message 必须自解释（「大厨身份只能通过厨师交接更换」）；旧包无交接 UI，最坏情况是用户升级 App |

---

## 6. 工作包拆解建议

> 派发顺序：**WP-S1 先行**（它是后端与移动端的编译边界）→ 后端 4 包与移动端 3 包可并行 → WP-I1 联调收口。

### WP-S1 · `@eatzy/shared` 契约（阻塞项，必须先合）

**文件**：`enums.ts`、`errors.ts`、`api-routes.ts`、`schemas/handover.ts`（新）、`schemas/family.ts`、`schemas/auth.ts`、`schemas/dish.ts`、`schemas/order.ts`、`schemas/ws.ts`、`index.ts`、`__tests__/contracts.spec.ts`

**验收**：
- [ ] `pnpm --filter @eatzy/shared build && test` 全绿（错误码数量断言改为 35）
- [ ] 新增 11 个错误码均有 message 与 httpStatus
- [ ] `API_ROUTES.handovers.*`、`API_ROUTES.orders.cancel` 可用
- [ ] `ChefHandoverRequestSchema` 能被一份手写样例 parse 通过

### WP-B1 · 数据库迁移与仓库层

**文件**：`apps/server/drizzle/0001_single_chef_handover.sql`（新）、`db/schema.ts`、`db/repositories/ports.ts`、`db/repositories/drizzle-repositories.ts`、`db/repositories/in-memory-repositories.ts`

**验收**：
- [ ] 迁移在「干净库」与「含多厨师脏数据的库」两种场景下均成功
- [ ] §1.8 四条验收 SQL 全部返回预期
- [ ] 新增仓库方法在 Drizzle 与 InMemory 两套实现里**行为一致**（含 `demoteChef`/`promoteToChef` 返回 boolean 的 CAS 语义）
- [ ] `nest build` 0 错

### WP-B2 · `ChefHandoverService` + 控制器（**高风险核心，建议 Claude 自持**）

**文件**：`family/chef-handover.service.ts`（新）、`family/chef-handover.controller.ts`（新）、`family/family.module.ts`、`realtime/realtime.service.ts`、`realtime/push-dispatcher.service.ts`

**验收**：
- [ ] 权限矩阵 5 个动作 × 正反例共 ≥ 15 条单测
- [ ] 并发用例：① 双端同时 accept 只有一方成功；② 同时 create 只落一条；③ accept 与 O2 并发时无「交接完成但存在旧厨师在途订单」
- [ ] `E2009` 先于 `E2008` 判定（用例：非接收人用一个不存在的 id → 必须拿到 E2009）
- [ ] WS `chef.handover.changed` 在 5 种终态/待定态都能发出
- [ ] 事务内**没有**任何 `realtime.emit`（用 grep 断言）

### WP-B3 · 菜品 / 上传 / 订单权限改造

**文件**：`dishes/dishes.controller.ts`、`dishes/dishes.service.ts`、`uploads/uploads.controller.ts`、`orders/orders.controller.ts`、`orders/orders.service.ts`

**验收**：
- [ ] 食客可建/改/删**自己的**菜；改删他人菜 → `E3003`
- [ ] `D1?scope=` 三种取值均正确；`CHEF_MENU` 在无厨师家庭返回空数组而非全量
- [ ] `O2` 混入一道非当前厨师的菜 → `E3004` 且 `details.dishId` 正确
- [ ] `O15` 对 `OPEN/LOCKED/APPROVED` 可取消、对 `COMPLETED/CANCELLED` 返回 `E4007`；取消后同餐次可重新下单
- [ ] 大厨用自己菜库的菜走 `O2` 加菜成功

### WP-B4 · `ChefContinuityService` 收敛

**文件**：`family/chef-continuity.service.ts`、`family/chef-continuity.service.spec.ts`、`auth/account-purge.service.ts`（如需调整）

**验收**：
- [ ] F6 任意调用 → `E2013`
- [ ] 唯一厨师 F7/F8 且有其他成员 → `E2004`（新文案）；最后一位成员离开 → 家庭休眠
- [ ] `forceLeave` 后活跃 CHEF 数恒为 1（新增断言）
- [ ] 离开者的 PENDING 交接被取消

### WP-M1 · 移动端状态层与路由骨架

**文件**：`src/store/useAppStore.ts`、`app/(tabs)/_layout.tsx`、`app/index.tsx`、`src/services/api-client.ts`（新增交接端点函数）、`src/services/remote.ts`、`src/services/realtime.ts`

**验收**：
- [ ] `grep -rn activeViewMode apps/mobile` 归零
- [ ] 厨师/食客两套 Tab 顺序正确，冷启动落点正确
- [ ] 旧持久化 JSON 升级后不崩（白名单拷贝）
- [ ] `REALTIME_EVENTS` 含新增两个事件

### WP-M2 · 页面改造

**文件**：`app/(tabs)/diner.tsx`、`dishes.tsx`、`kitchen.tsx`、`orders.tsx`、`profile.tsx`、`app/family/members.tsx`、`app/dish/[dishId].tsx`、`src/components/HandoverBanner.tsx`（新）、`app/_layout.tsx`

**验收**：
- [ ] 点餐页只显示当前厨师菜 + 掌勺人卡片；空态文案正确
- [ ] 我的菜库对两种角色都可用，新建/编辑/删除正常
- [ ] 厨房页可大厨加菜、可取消未完结订单
- [ ] 成员页双向交接入口 + PENDING 态（等待/撤回）
- [ ] 全局横幅可同意/拒绝，成功后 Tab 自动切换
- [ ] 深链守卫：厨师进 `diner` 被重定向，食客进 `kitchen` 被重定向

### WP-M3 · Mock 单机体验

**文件**：`src/services/mock-data.ts`、`src/services/mock-transport.ts`、`src/store/useAppStore.ts`

**验收**：
- [ ] 三人各自 ≥ 2 道私房菜；切换演示成员后点餐页菜品随厨师变化
- [ ] 单机完成：王建国 →「请李慧接班」→ 切到李慧 → 横幅出现 → 同意 → 王建国变食客、李慧变厨师，Tab 互换
- [ ] 拒绝与撤回路径同样可走通
- [ ] 有未完结订单时发起/同意被拦截并给出正确文案
- [ ] `EXPO_PUBLIC_USE_MOCK=false` 时演示切换入口完全不可见

### WP-I1 · 联调与验收

- [ ] 真机（Android + iOS）走通 §5 全部 17 条边界
- [ ] `pnpm typecheck && pnpm test` 全绿（预计 ≥ 210 用例）
- [ ] Android / iOS Metro 打包均通过
- [ ] 迁移脚本在部署环境（腾讯云 PG16）演练一次

---

## 附录 A · 施工顺序检查表（防漏项）

1. WP-S1 合入 → 所有包恢复编译
2. 写迁移 → 本地库跑通 §1.8 → 仓库层方法补齐（两套实现）
3. 交接服务 + 控制器 + 单测 → 后端首次 `nest build`
4. 菜品/订单权限改造 → 全量后端单测
5. continuity 收敛 → 回归 F7/F8/注销
6. 移动端状态层 → Tab/落点 → 页面 → Mock
7. 联调 §5 清单 → 打包 → 交指挥官验收

## 附录 B · 明确**不在**本次范围

- 多厨师并行（「一餐多厨」）——本设计只保证单厨师，`chef_user_id` 为未来留口
- 交接申请的系统推送（`PushDispatcherService` 只在 WS 广播后附带一次 `fire`，不新增推送模板）
- 历史订单的厨师归属纠错工具
- 菜品在家庭间的迁移/复制
- `uploads` 的属主追踪

---

*本文档由 Claude（🧠 架构师）产出，供指挥官拆解工作包与施工者照做。施工中若发现设计与代码现实冲突（例如某仓库方法签名无法实现），先回报指挥官裁定，不得静默偏离。*
