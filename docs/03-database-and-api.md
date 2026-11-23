# 03 · 数据库设计与 RESTful API 规范

> **文档负责人**：Claude（🧠 架构师）
> **状态**：v1.0（待指挥官与用户确认；可直接指导 Codex 建表与写接口）
> **关联文档**：[01-architecture.md](01-architecture.md) · [02-product-ux-spec.md](02-product-ux-spec.md) · [04-compliance-and-roadmap.md](04-compliance-and-roadmap.md)
> **技术基线**：PostgreSQL 16 + Drizzle ORM（Schema 与本文 DDL 等价）

---

## 0. 全局约定

- 所有主键 `id uuid default gen_random_uuid()`；所有表含 `created_at` / `updated_at`（`timestamptz`，应用层统一写 UTC）。
- 命名：表蛇形复数（`dishes`），列蛇形；枚举为 PG 原生 `CREATE TYPE`（Drizzle 用 text + check 或 pgEnum）。
- **删除策略**：业务数据一律软删除（`deleted_at`）；仅日志/Token 物理删除。`users.status='deleted'` 走注销流程（§7.1）。
- 时间语义：`meal_date` 为家庭所在时区（MVP 固定 `Asia/Shanghai`）的日历日，存 `date` 类型；跨时区问题 V2 再议。
- 所有家庭内资源路由统一 `/v1/families/:familyId/...`，隔离校验见 §3。

---

## 1. ER 关系图

```mermaid
erDiagram
    users ||--o| credentials : "1:1 密码凭证"
    users ||--o{ external_identities : "1:N 第三方绑定"
    users ||--o{ refresh_tokens : "1:N 会话"
    users ||--o{ family_members : "N:M 家庭"
    families ||--o{ family_members : "成员"
    families ||--o{ invite_codes : "邀请码"
    families ||--o{ dishes : "菜品"
    dishes ||--o{ dish_ingredients : "配料行"
    dishes ||--o{ cooking_reviews : "复盘日志"
    families ||--o{ meal_orders : "餐次点单"
    meal_orders ||--o{ order_items : "点单明细"
    users ||--o{ order_items : "下单人"
    dishes ||--o{ order_items : "被点菜品"
    meal_orders ||--o{ shopping_list_items : "采购清单"
    users ||--o{ device_push_tokens : "推送设备"

    users {
        uuid id PK
        citext email UK
        text nickname
        user_status status
    }
    families {
        uuid id PK
        text name
        uuid created_by FK
    }
    family_members {
        uuid id PK
        uuid family_id FK
        uuid user_id FK
        member_role role
    }
    dishes {
        uuid id PK
        uuid family_id FK
        text name
        dish_status status
        int prep_time_minutes
        jsonb external_links
    }
    meal_orders {
        uuid id PK
        uuid family_id FK
        date meal_date
        meal_type meal_type
        order_status status
        int version
    }
    order_items {
        uuid id PK
        uuid order_id FK
        uuid requester_id FK
        uuid dish_id FK
        item_status status
    }
    shopping_list_items {
        uuid id PK
        uuid order_id FK
        text name_normalized
        text unit_group
        jsonb display_parts
    }
```

---

## 2. 表结构 DDL（PostgreSQL 16）

```sql
-- ============ 扩展 ============
CREATE EXTENSION IF NOT EXISTS citext;

-- ============ 枚举 ============
CREATE TYPE user_status   AS ENUM ('active', 'deleted');           -- deleted = 已注销(宽限期后)
CREATE TYPE member_role   AS ENUM ('CHEF', 'DINER');
CREATE TYPE member_status AS ENUM ('active', 'left');
CREATE TYPE dish_status   AS ENUM ('CAN_COOK', 'WANT_TO_TRY');     -- V2 预留 'PROMOTED' 迁移位
CREATE TYPE dish_category AS ENUM ('MEAT', 'VEGETABLE', 'SOUP', 'STAPLE', 'DESSERT', 'OTHER');
CREATE TYPE meal_type     AS ENUM ('BREAKFAST', 'LUNCH', 'DINNER');
CREATE TYPE order_status  AS ENUM ('OPEN','LOCKED','APPROVED','COMPLETED','CANCELLED');
CREATE TYPE item_status   AS ENUM ('PENDING','CONFIRMED','REJECTED','ADJUSTED');
CREATE TYPE ingredient_cat AS ENUM ('MAIN','AUXILIARY','SEASONING');
CREATE TYPE push_provider  AS ENUM ('APNS','XIAOMI','HUAWEI','OPPO','VIVO','JPUSH');

-- ============ 账号域 ============
CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         citext UNIQUE NOT NULL,
  nickname      text NOT NULL DEFAULT '新朋友',
  avatar_url    text,
  status        user_status NOT NULL DEFAULT 'active',
  delete_requested_at timestamptz,          -- 注销申请时间(30天冷静期)
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE credentials (            -- 1:1 密码凭证(与 users 分离, 便于第三方登录用户无此行)
  user_id       uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  password_hash text NOT NULL,        -- Argon2id
  failed_attempts int NOT NULL DEFAULT 0,
  locked_until  timestamptz,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE external_identities (    -- 第三方登录绑定(SiwA / 未来微信/手机号)
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider          text NOT NULL,              -- 'apple' | 'wechat' | 'phone'
  provider_user_id  text NOT NULL,              -- Apple: sub
  raw_profile       jsonb,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_user_id)
);
CREATE INDEX idx_extident_user ON external_identities(user_id);

CREATE TABLE refresh_tokens (         -- 可吊销会话
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  text NOT NULL,                  -- sha256(refresh token)
  device_name text,
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (token_hash)
);

-- ============ 家庭域 ============
CREATE TABLE families (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 30),
  created_by  uuid NOT NULL REFERENCES users(id),
  deleted_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE family_members (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id  uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       member_role NOT NULL DEFAULT 'DINER',
  status     member_status NOT NULL DEFAULT 'active',
  joined_at  timestamptz NOT NULL DEFAULT now(),
  left_at    timestamptz,
  UNIQUE (family_id, user_id)
);
CREATE INDEX idx_members_user ON family_members(user_id) WHERE status = 'active';
CREATE INDEX idx_members_family ON family_members(family_id) WHERE status = 'active';

CREATE TABLE invite_codes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id  uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  code       varchar(8) UNIQUE NOT NULL,      -- 大写字母+数字, 去混淆字符集
  created_by uuid NOT NULL REFERENCES users(id),
  expires_at timestamptz NOT NULL,            -- 默认 30 天
  max_uses   int NOT NULL DEFAULT 20,
  used_count int NOT NULL DEFAULT 0,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_invite_family ON invite_codes(family_id);

-- ============ 菜品域 ============
CREATE TABLE dishes (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id         uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  name              text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 50),
  cover_url         text,
  category          dish_category NOT NULL DEFAULT 'OTHER',
  status            dish_status NOT NULL DEFAULT 'CAN_COOK',
  prep_time_minutes int CHECK (prep_time_minutes IS NULL OR prep_time_minutes BETWEEN 1 AND 600),
  my_notes          text,                       -- 历史心得摘要(可由复盘自动追加)
  external_links    jsonb NOT NULL DEFAULT '[]',-- [{platform:'BILIBILI'|'XIAOHONGSHU'|'XIACHUFANG'|'DOUYIN'|'OTHER', title, url}]
  source_type       text NOT NULL DEFAULT 'MANUAL',  -- V2: 'AI_PARSE'
  success_cook_count int NOT NULL DEFAULT 0,    -- V2 转正计数, MVP 就开始累计
  created_by        uuid NOT NULL REFERENCES users(id),
  deleted_at        timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_dishes_family ON dishes(family_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_dishes_family_status ON dishes(family_id, status) WHERE deleted_at IS NULL;
CREATE INDEX idx_dishes_family_cat ON dishes(family_id, category) WHERE deleted_at IS NULL;

CREATE TABLE dish_ingredients (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dish_id          uuid NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
  name_normalized  text NOT NULL,              -- 归一化名(§6.1), 冗余存一份, 合并时的分组键
  display_name     text NOT NULL,              -- 用户原文(如"猪肋排")
  amount           numeric(10,3),              -- 可空: 「适量」类为 NULL
  unit             text,                       -- 可空; 规范单位(§6.1), 如 'g','个','勺','适量'
  unit_group       text,                       -- 计算列语义: 'WEIGHT'|'VOLUME'|'COUNT'|'FUZZY'|'OTHER'
  category         ingredient_cat NOT NULL DEFAULT 'MAIN',
  is_pantry_staple boolean NOT NULL DEFAULT false,
  sort_order       int NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_dish_ing_dish ON dish_ingredients(dish_id);
CREATE INDEX idx_dish_ing_name ON dish_ingredients(name_normalized);

-- ============ 点单域 ============
CREATE TABLE meal_orders (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id   uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  meal_date   date NOT NULL,                  -- 餐次日(Asia/Shanghai 日历日)
  meal_type   meal_type NOT NULL,
  status      order_status NOT NULL DEFAULT 'OPEN',
  note        text,                           -- 给大厨捎句话
  locked_by   uuid REFERENCES users(id),
  locked_at   timestamptz,
  approved_at timestamptz,
  completed_at timestamptz,
  version     int NOT NULL DEFAULT 0,         -- 乐观锁计数
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
-- 同一家庭同一餐次最多一张"活跃"订单(取消的除外，使用部分唯一索引)
CREATE UNIQUE INDEX uq_order_slot_active ON meal_orders(family_id, meal_date, meal_type) WHERE status <> 'CANCELLED';
CREATE INDEX idx_orders_family_date ON meal_orders(family_id, meal_date DESC);

CREATE TABLE order_items (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id      uuid NOT NULL REFERENCES meal_orders(id) ON DELETE CASCADE,
  family_id     uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,  -- 冗余, 隔离查询免join
  requester_id  uuid NOT NULL REFERENCES users(id),
  dish_id       uuid NOT NULL REFERENCES dishes(id),
  dish_name     text NOT NULL,                -- 快照, 菜品后续改名不影响历史
  quantity      int NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 20),
  remark        text,
  status        item_status NOT NULL DEFAULT 'PENDING',
  reject_reason text,
  adjustment    jsonb,                        -- 微调留痕: {new_quantity, new_remark, edited_by, reason}
  decided_by    uuid REFERENCES users(id),
  decided_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_items_order ON order_items(order_id);
CREATE INDEX idx_items_requester ON order_items(requester_id, created_at DESC);

-- ============ 采购域 ============
CREATE TABLE shopping_list_items (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id        uuid NOT NULL REFERENCES meal_orders(id) ON DELETE CASCADE,
  family_id       uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  name_normalized text NOT NULL,
  display_text    text NOT NULL,              -- 渲染文本, 如 "2 个 + 150 g" / "600 g"
  display_parts   jsonb NOT NULL DEFAULT '[]',-- 结构化拆分片段, 如 [{"text":"2 个"},{"text":"150 g"}]
  total_amount    numeric(12,3),              -- 可换算时有值(g/ml)
  unit            text,                       -- 合并后代表单位
  unit_group      text NOT NULL,
  category        ingredient_cat NOT NULL,
  is_pantry_staple boolean NOT NULL DEFAULT false,
  is_manual       boolean NOT NULL DEFAULT false,  -- 手动增补项
  sources         jsonb NOT NULL DEFAULT '[]',     -- [{dish_name, amount, unit}] 合并溯源
  is_bought       boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_shop_order ON shopping_list_items(order_id, category);

-- ============ 复盘域 ============
CREATE TABLE cooking_reviews (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id  uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  dish_id    uuid NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
  order_id   uuid REFERENCES meal_orders(id),  -- 可空: 非点单场景随手记
  author_id  uuid NOT NULL REFERENCES users(id),
  content    text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_reviews_dish ON cooking_reviews(dish_id, created_at DESC);

-- ============ 设备域 ============
CREATE TABLE device_push_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id  text NOT NULL,                    -- 客户端生成的稳定 UUID
  provider   push_provider NOT NULL,           -- MVP: iOS=APNS, Android 暂无离线通道则不入表
  token      text NOT NULL,
  platform   text NOT NULL,                    -- 'ios'|'android'
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, device_id)
);
```

---

## 3. 多家庭隔离规则（强制收口）

1. **路由层**：所有家庭内资源挂 `/v1/families/:familyId/...` 前缀；`familyId` 一律来自 URL，**永远不接受请求体里的 family_id 作为隔离依据**。
2. **Guard 层（NestJS `FamilyGuard`）**：进入 Controller 前校验 `family_members` 中存在 `(familyId, 当前userId, status='active')`，否则 `E2001`。校验结果（membership）注入请求上下文复用。
3. **Service/查询层**：家庭内数据的每条查询/更新 SQL 必须携带 `family_id = :familyId` 条件（Drizzle 的 repository 方法签名强制传入 familyId）。`order_items`、`shopping_list_items` 冗余 `family_id` 就是为了让子资源查询不必 JOIN 父表也能带隔离条件。
4. **响应层**：任何接口不得返回其他家庭的行；列表接口以 family_id 为唯一数据源。
5. **可选加固（上线开放注册时启用）**：PG Row-Level Security，`ALTER TABLE dishes ENABLE ROW LEVEL SECURITY` + policy `USING (family_id = current_family())`；MVP 先靠 Guard+Review 把关，RLS 作为 M2 开放注册前的加固项。
6. **Codex 实现要求**：Guard 与 repository 的 familyId 参数**必须写死在公共基类**，code review 以「能否构造出跨家庭读写」为第一审查项。

---

## 4. 点单状态机

### 4.1 餐次订单 `meal_orders.status`

```mermaid
stateDiagram-v2
    [*] --> OPEN : 第一个食客提交点单(或直接创建)
    OPEN --> OPEN : 其他食客追加拼单 / 修改自己明细
    OPEN --> LOCKED : 大厨锁单(全部明细已决策, CAS)
    OPEN --> CANCELLED : 全部明细撤回(仅当无任何明细)
    LOCKED --> APPROVED : 确认开火
    LOCKED --> OPEN : 解锁(允许再改, 记录操作者)
    APPROVED --> COMPLETED : 大厨点击「本餐完成」
    COMPLETED --> [*]
    CANCELLED --> [*]
```

| 迁移 | 触发者 | 前置条件 | 副作用 |
|---|---|---|---|
| `OPEN→LOCKED` | CHEF | 所有 `order_items` 均非 `PENDING` | WS 广播 + 生成/刷新采购清单 |
| `LOCKED→APPROVED` | CHEF | — | **生成买菜清单快照**（§6），APNs/WS 通知所有下单人「已开火」 |
| `LOCKED→OPEN` | CHEF | 另一大厨需要补审 | version+1，记录锁历史 |
| `APPROVED→COMPLETED` | CHEF | — | 各已确认/微调菜品 `dishes.success_cook_count += 1`（含 `WANT_TO_TRY` 心愿菜，供 V2 转正拿手菜使用） |

### 4.2 点单明细 `order_items.status`

- `PENDING → CONFIRMED`（同意）/ `PENDING → REJECTED`（驳回，理由必填）/ `PENDING → ADJUSTED`（微调，`adjustment` 留痕；**默认视为食客同意**，食客可在自己的订单页看到调整明细并留言）。
- 仅 `meal_orders.status='OPEN'` 时食客可增删改自己的明细；`LOCKED/APPROVED` 后明细只读。

---

## 5. 并发点单 / 拼单 / 锁单：冲突处理设计

### 5.1 并发追加拼单（多食客同时提交）

- 追加明细是**纯 INSERT**（幂等风险低），不与他人的行竞争；PG 天然支持并发插入。
- 订单槽位并发：两个食客同时首创同一餐次订单 → `UNIQUE (family_id, meal_date, meal_type)` 兜底，败者捕获 `23505` 后转为「取已有订单继续追加明细」（单事务内 upsert 语义）。
- 食客修改**自己的**明细：`UPDATE ... WHERE id=? AND requester_id=me AND status='PENDING'`，行数=0 即状态已变，返回 `E4003 该订单已锁定`。

### 5.2 大厨审批的并发（多 Chef 同时审批 / 同一 Chef 双端）

- **明细决策**：`UPDATE order_items SET status=?, decided_by=? WHERE id=? AND status='PENDING'` —— CAS 语义，天然防止同一明细被两个 Chef 同时给出两种决策（后到者更新 0 行 → 返回该明细已被处理）。
- **锁单（OPEN→LOCKED）**：
  ```sql
  UPDATE meal_orders SET status='LOCKED', locked_by=?, locked_at=now(), version=version+1
  WHERE id=? AND status='OPEN';
  -- 影响行数=0 → 返回 E4004(状态已被他人变更), 客户端拉取最新状态
  ```
  事务内二次校验「无 PENDING 明细」（防另一端刚插入新明细）。
- **开火（LOCKED→APPROVED）**：同样 CAS；事务内**串行生成采购清单**（`SELECT ... FOR UPDATE` 于该 order 行，防止与「LOCKED→OPEN 再拼单」竞态）。
- **食客侧体验**：食客在 `LOCKED` 后追加 → 前端即时提示「大厨正在审批，已帮你转成下餐次草稿」或直接拒绝（MVP：直接拒绝 + E4003）。
- 原则：**所有状态迁移都是「带前态条件的 UPDATE + 影响行数检查」**，不依赖前端时序，不使用应用层分布式锁。

---

## 6. 食材归一化与智能单位合并算法

### 6.1 名称归一化（`name_normalized` 生成规则，保存时计算）

```
原文 → 去首尾空白 → 去量词后缀(如"排骨500g"拆为名+量) → 全角转半角 → 英文小写 → NFKC → 去括号备注(保留到 display) → 归一化名
别名表(可配置, MVP 内置 ~50 条常见项): 番茄↔西红柿, 土豆↔马铃薯, 生粉↔淀粉, 鸡蛋↔蛋 ...
```
- MVP 用**精确匹配 + 别名表**即可（家庭规模，建菜时配料行下拉建议复用历史 `name_normalized`，从源头保证一致性）。
- V2 AI 解析与模糊匹配（` similarity`/pg_trgm）在此结构上增强，不改表。

### 6.2 单位分类（`unit_group`）

| unit_group | 单位 | 换算基准 |
|---|---|---|
| `WEIGHT` | `g`(基准) `kg`(×1000) `斤`(×500) `两`(×50) | 可互算，合并基准 = g |
| `VOLUME` | `ml`(基准) `L`(×1000) | 可互算，合并基准 = ml |
| `COUNT` | 个 只 根 条 支 颗 瓣 片 把 束 瓶 包 盒 袋 块 | **不跨类换算**；同类同字面单位才累加 |
| `SPOON` | 勺 半勺 | 同组累加（勺≈15ml 仅展示用，不并入 VOLUME） |
| `FUZZY` | 适量 少许 半碗 一把(手抓) | 数量缺失，一律合并为一条 |
| `OTHER` | 其他自由文本单位 | 同字面才累加 |

### 6.3 合并算法（伪代码，服务端 `IngredientMergeService`）

```text
输入: 该餐次全部 CONFIRMED/ADJUSTED 明细对应菜品的 ingredient 行
输出: shopping_list_items 草稿

1. 分组: group by (name_normalized, category)   # 类别不一致时以 MAIN 优先
2. 对每组内各行:
   a. FUZZY 行(unit is null 或 group=FUZZY) → 收集进 fuzzy_bucket
   b. 可换算组(WEIGHT/VOLUME): total = Σ amount × to_base(unit)
        → 一条: display = format_amount(total, base_unit)  # ≥1000g 显示 "1.2kg"
   c. 不可换算组(COUNT/SPOON/OTHER): 按 unit 字面二次分组累加
        → 每个字面单位一条; display = "3 个"
3. 输出策略:
   - 每组最终条目数 == 1 → 直接生成
   - 条目数 > 1 (如 "2 个 + 150 g") → 生成一条记录:
       display_parts = [{text:"2 个"},{text:"150 g"}]
       display_text  = "2 个 + 150 g", total_amount=NULL
       sources       = 各来源[{dish_name, amount, unit}]
   - fuzzy_bucket 非空 → 追加一条 FUZZY 行: display_text="适量", sources 列出全部来源菜品
4. is_pantry_staple=true 的行照常合并, 但输出到「家里已有」折叠区, 不进主清单
5. 保留 is_manual 手动增补项不受重新生成影响(重新生成时 upsert by (order_id,name_normalized,unit_group,category), 手动项跳过)
```

**边界示例**

| 来源 | 输出 |
|---|---|
| 排骨 500g + 排骨 0.2斤 | 排骨 600 g |
| 鸡蛋 2个 + 鸡蛋 100g | 鸡蛋 **2 个 + 100 g**（不可换算，双条目展示） |
| 盐 适量(×3 道菜) | 盐 适量（来源：A/B/C） |
| 香菜 1把 + 香菜 50g | 香菜 **1 把 + 50 g** |
| 生抽 2勺 + 生抽 1勺 | 生抽 3 勺 |
| 番茄(西红柿) 2个 + 西红柿 1个 | 番茄 3 个（别名归一后合并） |

---

## 7. 合规兜底设计：账号注销 & 最后一位大厨

### 7.1 账号注销（App Store 合规，全异步两阶段）

```
用户在 P40-5 发起 → 密码二次验证 → 展示影响清单(家庭数据去向) → 确认
  → users.status 仍 'active', delete_requested_at=now(), 立即: 全设备 refresh_tokens 吊销 + 无法登录
  → 30 天冷静期内可登录"撤回注销"
  → 冷静期后定时任务执行:
      · users: email 置为 deleted+<uuid>@invalid, nickname→"已注销用户", avatar 清空, credentials 删除
      · external_identities / refresh_tokens / device_push_tokens 物理删除
      · family_members: 逐家庭执行「退出家庭流程」(§7.2, 含大厨兜底)
      · 其 order_items/requester 保留(快照名字改为"已注销用户"), 采购/订单历史不塌方
      · dishes/cooking_reviews created_by 保留 uuid 但响应层渲染"已注销用户"
      · 匿名化记录写入 delete_audit_log(时间/原因码, 不含内容)
```

### 7.2 家庭最后一位大厨兜底

规则（在「降级角色 / 退出家庭 / 注销账号」三个入口统一执行 `ChefContinuityGuard`）：

1. **操作前检查**：执行后家庭内 `role='CHEF' AND status='active'` 的成员数是否 ≥1。
2. **若将归零**：
   - 家庭还有其他 active 成员 → **拒绝该操作**，返回 `E2004`，并附建议列表「请先将以下成员升级为大厨：…」（前端一键升级后再重试）。
   - 家庭已无其他 active 成员 → 允许操作，家庭进入 `deleted_at` 标记的休眠态（数据保留 90 天供撤销），提示文案「家庭已空置，90 天后自动清理」。
3. **家庭创建者（owner）注销/退出**：自动按「最早的活跃大厨 → 最早的活跃成员」顺序转移，无需手动（转移结果通知全员）。
4. **创建者不可被降级为食客**（除非先有另一位大厨存在），防止误操作锁死家庭。

---

## 8. API 全局规范

### 8.1 基本约定

- Base URL：`https://api.<域名>:8443/v1`（内测）/ `:443`（正式）。
- 鉴权：`Authorization: Bearer <access_token>`（15min）；刷新走 `POST /auth/refresh`（旋转 + 复用检测：旧 token 已吊销仍被使用 → 吊销该用户全部会话并要求重登）。
- 成功响应直接返回业务 JSON；错误统一信封：

```json
{ "code": "E4004", "message": "该点单已被其他大厨锁定", "details": { "lockedBy": "老婆" } }
```

### 8.2 统一错误码表

| 段 | 含义 | 具体码 |
|---|---|---|
| `E000x` | 认证 | `E0001` 邮箱或密码错误 · `E0002` 未登录/Token 过期 · `E0003` Refresh 无效(已复用) · `E0004` 账号已注销 |
| `E100x` | 校验 | `E1001` 参数缺失/格式错 · `E1002` 服务端内部错误 · `E1003` 限流 |
| `E200x` | 家庭 | `E2001` 非该家庭成员 · `E2002` 无权限(需 CHEF) · `E2003` 邀请码无效/过期/满员 · `E2004` 最后一位大厨不可退出/降级 · `E2005` 已在该家庭 · `E2006` 家庭已休眠 |
| `E300x` | 菜品 | `E3001` 菜品不存在 · `E3002` 配料格式错误 |
| `E400x` | 点单 | `E4001` 餐次已有历史单不可重开 · `E4002` 明细已被审批处理 · `E4003` 订单已锁定不可改 · `E4004` 状态已被他人变更(请刷新) · `E4005` 驳回理由必填 · `E4006` 无可确认明细 |
| `E500x` | 文件/推送 | `E5001` 文件超限(>5MB) · `E5002` 格式不支持 · `E5003` 推送 Token 注册失败 |

HTTP 状态码照常（400/401/403/404/409/429/500），`code` 用于客户端精确分支。

---

## 9. RESTful API 清单

> 「鉴权」列：`Pub`=公开，`User`=登录即可，`Chef`=该家庭 CHEF 角色。所有 `/families/:familyId/...` 默认叠加 `FamilyGuard`（§3）。

### 9.1 认证与账号

| # | 方法 路径 | 鉴权 | 说明 |
|---|---|---|---|
| A1 | `POST /auth/register` | Pub | 邮箱+密码注册（邮箱暂不发验证码也可用，但注册后引导验证） |
| A2 | `POST /auth/login` | Pub | 邮箱密码登录 |
| A3 | `POST /auth/login/apple` | Pub | SiwA：identityToken 服务端验签换自家会话 |
| A4 | `POST /auth/refresh` | Pub | 刷新 access（旋转 refresh） |
| A5 | `POST /auth/logout` | User | 吊销当前设备 refresh |
| A6 | `GET /auth/me` | User | 本人信息 + 家庭列表(含各家庭角色) |
| A7 | `PATCH /auth/me` | User | 改昵称/头像 |
| A8 | `POST /auth/me/delete-request` | User | **发起注销**（§7.1） |
| A9 | `POST /auth/me/cancel-delete` | User | 冷静期内撤回 |
| A10 | `POST /auth/password-reset` | Pub | 忘记密码（发邮件） |

### 9.2 家庭

| # | 方法 路径 | 鉴权 | 说明 |
|---|---|---|---|
| F1 | `POST /families` | User | 创建家庭（创建者→CHEF） |
| F2 | `GET /families` | User | 我的家庭列表（含角色） |
| F3 | `POST /families/join` | User | 按 8 位邀请码加入（DINER） |
| F4 | `POST /families/:fid/invite-codes` | Chef | 生成/重置邀请码（30 天） |
| F5 | `GET /families/:fid/members` | User | 成员列表（含角色/状态） |
| F6 | `PATCH /families/:fid/members/:userId` | Chef | 升降角色（§7.2 兜底校验） |
| F7 | `DELETE /families/:fid/members/:userId` | Chef | 移除成员（§7.2） |
| F8 | `POST /families/:fid/leave` | User | 退出家庭（§7.2 兜底；最后大厨→E2004） |

### 9.3 菜品

| # | 方法 路径 | 鉴权 | 说明 |
|---|---|---|---|
| D1 | `GET /families/:fid/dishes?category=&status=&q=&page=` | User | 菜库列表（食客点餐页同接口） |
| D2 | `POST /families/:fid/dishes` | Chef | 新建菜品（含配料行数组） |
| D3 | `GET /families/:fid/dishes/:dishId` | User | 详情（配料+最近复盘 5 条+外链） |
| D4 | `PATCH /families/:fid/dishes/:dishId` | Chef | 编辑 |
| D5 | `DELETE /families/:fid/dishes/:dishId` | Chef | 软删除（被点过的菜保留快照） |
| D6 | `GET /families/:fid/dishes/:dishId/reviews` | Chef | 复盘时间线 |
| D7 | `POST /families/:fid/uploads` | Chef | 图片上传（multipart→WebP 三尺寸，返回 urls） |

### 9.4 点单与审批

| # | 方法 路径 | 鉴权 | 说明 |
|---|---|---|---|
| O1 | `GET /families/:fid/orders?date=&mealType=` | User | 查某餐次订单（含明细） |
| O2 | `POST /families/:fid/orders` | User | **提交/追加点单**（upsert 语义，见 5.1） |
| O3 | `GET /families/:fid/orders/:orderId` | User | 订单详情（明细按人分组） |
| O4 | `PATCH /families/:fid/orders/:orderId/items/:itemId` | User | 本人修改自己 PENDING 明细 |
| O5 | `DELETE /families/:fid/orders/:orderId/items/:itemId` | User | 本人撤回 PENDING 明细 |
| O6 | `POST /families/:fid/orders/:orderId/items/:itemId/decision` | Chef | 单项决策 `{action:'CONFIRM'|'REJECT'|'ADJUST', reason?, adjustment?}` |
| O7 | `POST /families/:fid/orders/:orderId/lock` | Chef | 锁单（CAS，5.2） |
| O8 | `POST /families/:fid/orders/:orderId/approve` | Chef | 确认开火（生成采购清单） |
| O9 | `POST /families/:fid/orders/:orderId/unlock` | Chef | 解锁重审 |
| O10 | `POST /families/:fid/orders/:orderId/complete` | Chef | 本餐完成 |
| O11 | `GET /families/:fid/orders/:orderId/shopping-list` | User | 采购清单（主料/辅料/佐料分组） |
| O12 | `PATCH /families/:fid/orders/:orderId/shopping-list/items/:itemId` | Chef | 勾选已买/取消 |
| O13 | `POST /families/:fid/orders/:orderId/shopping-list/items` | Chef | 手动增补 |
| O14 | `POST /families/:fid/orders/:orderId/reviews` | Chef | 写烹饪复盘 |

### 9.5 设备与其他

| # | 方法 路径 | 鉴权 | 说明 |
|---|---|---|---|
| X1 | `POST /devices/push-token` | User | 注册推送 Token（provider 区分 APNs/厂商） |
| X2 | `GET /healthz` | Pub | 健康检查（Nginx/监控用） |

### 9.6 关键接口 JSON 示例

**O2 提交点单**

```json
// POST /v1/families/9f.../orders
// Request
{
  "mealDate": "2026-11-23",
  "mealType": "DINNER",
  "note": "我7点到家, 早点开火",
  "items": [
    { "dishId": "c3...", "quantity": 1, "remark": "少辣" },
    { "dishId": "a1...", "quantity": 2, "remark": "不要香菜" }
  ]
}
// Response 200 (新建或追加同餐次订单)
{
  "orderId": "7b...",
  "status": "OPEN",
  "appendedToExisting": false,
  "items": [
    { "itemId": "e1...", "dishId": "c3...", "dishName": "红烧排骨",
      "quantity": 1, "remark": "少辣", "status": "PENDING" }
  ]
}
```

**O6 明细决策（驳回）**

```json
// POST .../orders/7b.../items/e1.../decision
// Request (Chef)
{ "action": "REJECT", "reason": "今天排骨没了, 换个糖醋里脊?" }
// Response 200
{ "itemId": "e1...", "status": "REJECTED", "rejectReason": "今天排骨没了, 换个糖醋里脊?" }
// 冲突时 409:
{ "code": "E4002", "message": "该菜品已被处理", "details": { "currentStatus": "CONFIRMED" } }
```

**O8 确认开火**

```json
// Response 200
{
  "orderId": "7b...", "status": "APPROVED", "approvedAt": "2026-11-23T10:00:00Z",
  "shoppingListSummary": { "MAIN": 5, "AUXILIARY": 3, "SEASONING": 2 }
}
// 冲突时 409: { "code": "E4004", "message": "该点单已被其他大厨锁定" }
```

**O11 采购清单（含合并展示）**

```json
{
  "orderId": "7b...",
  "groups": [
    { "category": "MAIN", "items": [
      { "itemId": "s1", "name": "猪排骨", "displayText": "600 g", "totalAmount": 600, "unit": "g",
        "isBought": false, "sources": [{"dishName":"红烧排骨","amount":500,"unit":"g"},
                                        {"dishName":"糖醋排骨","amount":100,"unit":"g"}] },
      { "itemId": "s2", "name": "鸡蛋", "displayText": "2 个 + 150 g", "totalAmount": null,
        "isBought": true, "sources": [{"dishName":"番茄炒蛋","amount":2,"unit":"个"},
                                       {"dishName":"紫菜蛋花汤","amount":150,"unit":"g"}] }
    ]},
    { "category": "SEASONING", "items": [
      { "itemId": "s9", "name": "生抽", "displayText": "3 勺", "isPantryStaple": true, "inPantrySection": true }
    ]}
  ]
}
```

---

## 10. 实时事件推送协议（WebSocket）

- 端点：`wss://api.<域名>:8443/ws`（Nginx 升级转发，同一 NestJS 进程 socket.io）。
- 握手：连接后首条消息 `{"type":"AUTH","token":"<access_token>"}`，5s 内未通过即断开；通过后服务端自动 join 该用户所有 active 家庭的房间 `family:{fid}`。
- 心跳：socket.io ping/pong 默认；客户端断线重连后调用 REST「按 updatedAt 拉取」补齐（不追求 MQ 级投递）。

| 事件（服务端→房间） | payload | 客户端行为 |
|---|---|---|
| `order.submitted` | `{orderId, mealDate, mealType, requesterName, count}` | 大厨看板红点+1、播提示音 |
| `order.item.decided` | `{orderId, itemId, status, byChefName}` | 食客订单页状态刷新 |
| `order.locked` / `order.unlocked` | `{orderId, byName}` | 双端状态条 |
| `order.approved` | `{orderId, mealDate, mealType}` | 食客「已开火」通知；生成清单提示 |
| `order.completed` | `{orderId}` | 归档刷新 |
| `shopping.item.bought` | `{orderId, itemId, isBought}` | 清单多端勾选同步 |
| `dish.created` / `dish.updated` | `{dishId, name, byName}` | 菜库/点餐页刷新 |
| `family.member.changed` | `{type:'join'|'role'|'leave', userName}` | 成员列表刷新 |

Android 离线补偿（无 WS 时）：登录后 `POST /devices/push-token` 仅 iOS 生效；Android 端 `WorkManager` 15min 轮询 `GET /families/:fid/orders?date=today`（仅大厨端、仅后台、可开关），发现新 `OPEN` 订单发本地通知——局限已在 01 文档 §7.2 诚实说明。

---

*本文档由 Claude（🧠 架构师）产出。Codex 建表/写接口时如与本文冲突，先回报指挥官裁定，不得静默偏离。*
