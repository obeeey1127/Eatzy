# v2.0 · 多人就餐协同与站内通知中心（技术方案）

> 角色：架构师 / 核心审查（Claude）
> 任务单：T-032
> 状态：**待指挥官派单 · 4 个关键决策点待用户拍板**
> 范围：`@eatzy/shared`（WP-S7）→ `@eatzy/server`（WP-B10）→ `@eatzy/mobile`（WP-M10）
> 本文只做设计与拆解，**不改代码、不执行 git 提交**。

---

## 0. 结论先行（TL;DR）

本轮 5 项需求不是 5 个孤立改动，而是同一件事的 5 个面：**一餐的「人、时间、菜、消息」需要一个统一的真相源**。现有系统里这四件事分别散落在：

- 人 → `meal_attendances`（但只有 DINING/NOT_DINING）
- 时间 → `meal_orders.expected_serve_time`（整单一份，谁都能覆盖）
- 菜 → `order_items`（与「是否回家」没有事务级联动）
- 消息 → 只有一次性 Toast + 无落库的 `PushDispatcher`（通知铃铛点进去只是 Toast）

因此本方案先做**领域收敛**，再做界面：

| 决策 | 推荐方案 | 一句话理由 |
|---|---|---|
| 个人期望开饭时间放哪 | `meal_attendances.expected_serve_time`（人 × 餐次 × 日期） | 与「是否回家」同生命周期，天然支持换餐/撤菜/重选，不会被追加点单覆盖 |
| 综合开饭时间 | 服务端由个人期望**计算**出「建议时间」，回写 `meal_orders.expected_serve_time` | 订单字段退化为**物化聚合值**，老客户端/老界面零改动可读 |
| 改「不回家」自动退菜 | 仅 `OPEN` 自动删除本人全部有效菜与未拒心愿；`LOCKED/APPROVED` **只改人数 + 通知大厨，不动菜** | 锁单/开火后锅里已经在做，不能因为一个人改主意把菜变没 |
| 退空后 | 0 有效菜且 0 有效心愿 → **自动取消订单** | 释放餐次唯一槽位，避免空单卡住锁单/开火 |
| 三餐内嵌完整拼单 | 抽出 `OrderFullCard`，三餐与详情页共用；`/order/[orderId]` **保留但降级**为通知/历史/深链直达页 | 一套渲染逻辑，杜绝「三餐看到一半、详情看到另一半」 |
| 菜单加购 | **单 Modal 内视图切换**（`MENU ↔ TASTE ↔ WISH ↔ BLINDBOX ↔ CHECKOUT`） | iOS 上两个 RN `<Modal>` 同时 present 必翻车（UIKit 限制），一个 Modal 内换视图零冲突 |
| 通知中心 | 按**接收人**落库 `notifications` + WS 发到**用户房间** | 未读数一条 SQL、天然不推给自己、已读/全部已读互不干扰 |

**四个需要拍板的点**见 §10，均附推荐默认值。

---

## 1. 现状盘点（以当前仓库为准）

### 1.1 已具备的能力

| 能力 | 现状位置 | 与本轮的关系 |
|---|---|---|
| 餐次 RSVP | `meal_attendances`（`0006`）、`MealAttendanceService`、`O18/O19` | 需求 1/3 的载体，需扩展列与事务边界 |
| RSVP 自动同步人数 | `MealAttendanceService.syncActiveOrderDiners` | 需求 3 可复用同一收尾路径 |
| 订单状态机 | `OPEN → LOCKED → APPROVED → COMPLETED / CANCELLED`，全部 CAS + `version` | 需求 3 的决策矩阵基线 |
| 个人撤回 PENDING 菜 | `OrdersService.removeItem`（O5） | 需求 3 的「单人批量撤回」原型 |
| 退空自动取消 | `removeItem` 已实现同款规则 | 需求 3 直接沿用同一语义 |
| 点菜前置门禁 | `E4011` + 前端 `canOrder` | 需求 3/4 的前端门禁基线 |
| 三餐卡片已相当完整 | 图文、点菜人、口味、微调、驳回列表、心愿、评价 | 需求 2 是「补齐 + 收口」，不是重写 |
| 四个独立 Modal | `DishAddSheet` / 心愿 `BottomSheet` / `BlindboxModal` / `OrderCheckoutWizard` | 需求 4 的最大坑源：它们互为兄弟 Modal，不能互相嵌套 |
| 通知铃铛 | `FamilyHeaderCapsule` → 目前只 `showToast` | 需求 5 的入口 |
| `unreadNotifications` | Store 里 5 处「动作完成后 +1」 | 需求 5 必须全部替换为真实通知记录，否则徽标与列表必然对不上 |

### 1.2 关键缺口

1. `meal_attendances` 没有「期望时间」列；`meal_orders.expected_serve_time` 是整单一份，**后提交者覆盖先提交者**，与「每人一个期望」需求直接冲突。
2. 改 `NOT_DINING` 与订单明细分属两个写路径，**没有事务边界**；当前只有前端把本地 `cart` 清空，已提交的菜原封不动留在订单里。
3. 三餐卡片底部仍有「看完整拼单」主按钮，且卡片缺：驳回理由、心愿回复正文、自己的 PENDING 撤回、完整心愿/人数名单、综合时间明细。
4. 大厨菜单是**页面内联长列表**，不往下滑根本不知道下面还有菜单；且四个 Modal 无法安全地由「菜单」再唤起「口味卡」。
5. 通知只有在线 Toast + 无接收人的 `PushDispatcher` 日志，**没有任何持久化**；`settings/notifications.tsx` 只是系统权限页，不是消息列表。

---

## 2. 领域模型与数据归属（先立地基）

### 2.1 一餐的四个真相源

```
餐次槽位 (family_id, meal_date, meal_type)
├── 人：meal_attendances            ← 每人一行（含大厨），status + expected_serve_time
├── 时间：由「人」聚合计算，物化到 meal_orders.expected_serve_time
├── 菜：meal_orders + order_items   ← 与「人」通过 requester_id 关联
└── 消息：notifications             ← 按 recipient_user_id 落库
```

**原则 1：人优先于单。** 「我几点想吃饭」「我回不回家」是人的属性，不是订单属性。订单可以被取消、重建、追加，但人的期望不应该跟着丢。
**原则 2：订单上的时间只是投影。** `meal_orders.expected_serve_time` 从此**只由服务端写**，是 `computeServeTimePlan()` 的物化结果；客户端不再把它当可编辑字段。
**原则 3：菜与人的联动必须同事务。** 「改不回家」是一个复合命令：写人 + 删菜 + 改心愿 + 重算时间 + 可能取消订单，一次提交或全部回滚。

### 2.2 新增/变更的数据结构

#### `meal_attendances`（扩列）

| 列 | 类型 | 说明 |
|---|---|---|
| `expected_serve_time` | `varchar(5) NULL` | `HH:mm`；`NOT_DINING` 时必须为 `NULL`；大厨也允许有行（`status='DINING'`） |

> 为什么不新建 `meal_expectations` 表：键完全相同（family + date + meal + user），拆表只会多一次 JOIN / 多一套一致性问题。RSVP 与期望时间天然同生共死。

#### `notifications`（新表）

见 §7.1。

### 2.3 共享契约新增（`@eatzy/shared`）

```ts
// enums.ts
export const NOTIFICATION_TYPES = [
  'ORDER_SUBMITTED',
  'ORDER_ITEM_DECIDED',
  'ORDER_LOCKED',
  'ORDER_APPROVED',
  'ORDER_COMPLETED',
  'ORDER_CANCELLED',
  'ORDER_WISH_REPLIED',
  'ORDER_REVIEW_ADDED',
  'ORDER_ATTENDANCE_WITHDRAWN',
  'ORDER_SERVE_TIME_UPDATED',
  'CHEF_HANDOVER_CHANGED',
  'FAMILY_MEMBER_CHANGED',
] as const;
export const NotificationTypeSchema = z.enum(NOTIFICATION_TYPES);
export type NotificationType = z.infer<typeof NotificationTypeSchema>;

/** 各餐次「合理期望时间」窗口；DINNER 允许跨午夜到次日 02:00 */
export const MEAL_SERVE_WINDOWS: Record<MealType, { start: string; end: string }> = {
  BREAKFAST: { start: '05:00', end: '10:30' },
  LUNCH:     { start: '10:30', end: '15:00' },
  DINNER:    { start: '16:00', end: '02:00' },
};
```

```ts
// schemas/order.ts（增量，全部可选以兼容旧数据/旧 Mock）
export const MealAttendanceEntrySchema = z.object({
  // ...现有字段
  expectedServeTime: ServeTimeSchema.nullable().optional(),
});

export const ServeTimePlanSchema = z.object({
  suggestedServeTime: ServeTimeSchema.nullable(),
  earliest: ServeTimeSchema.nullable(),
  latest: ServeTimeSchema.nullable(),
  spreadMinutes: z.number().int().nonnegative().nullable(),
  alignment: z.enum(['NONE', 'SINGLE', 'ALIGNED', 'SPLIT']),
  lateArrivals: z.array(z.object({
    userId: UuidSchema,
    nickname: z.string(),
    expectedServeTime: ServeTimeSchema,
  })),
  participants: z.array(z.object({
    userId: UuidSchema,
    nickname: z.string(),
    role: MemberRoleSchema,
    expectedServeTime: ServeTimeSchema,
  })),
});

export const MealSlotAttendanceSchema = z.object({
  // ...现有字段
  suggestedServeTime: ServeTimeSchema.nullable().optional(),
  serveTimePlan: ServeTimePlanSchema.optional(),
});

export const MealOrderSchema = z.object({
  // ...现有字段（expectedServeTime 语义变为「综合建议时间」）
  serveTimePlan: ServeTimePlanSchema.nullable().optional(),
});
```

```ts
// schemas/notification.ts（新文件）
export const NotificationSchema = z.object({
  id: UuidSchema,
  familyId: UuidSchema,
  familyName: z.string().nullable().optional(),
  type: NotificationTypeSchema,
  title: z.string(),
  body: z.string(),
  orderId: UuidSchema.nullable(),
  mealDate: CalendarDateSchema.nullable(),
  mealType: MealTypeSchema.nullable(),
  payload: z.record(z.unknown()).default({}),
  readAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
});

export const NotificationListQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  unreadOnly: z.coerce.boolean().optional(),
  /** 可选：只查某个家庭；缺省跨家庭 */
  familyId: UuidSchema.optional(),
});

export const NotificationListResponseSchema = z.object({
  items: z.array(NotificationSchema),
  nextCursor: z.string().nullable(),
  unreadCount: z.number().int().nonnegative(),
});

export const MarkNotificationReadResponseSchema = z.object({
  id: UuidSchema,
  readAt: IsoDateTimeSchema,
  unreadCount: z.number().int().nonnegative(),
});

export const MarkAllNotificationsReadResponseSchema = z.object({
  updatedCount: z.number().int().nonnegative(),
  unreadCount: z.literal(0),
});
```

```ts
// schemas/ws.ts
WS_EVENTS.NOTIFICATION_CREATED = 'notification.created';
WS_EVENTS.ORDER_ATTENDANCE_WITHDRAWN = 'order.attendance.withdrawn';

WsNotificationCreatedPayloadSchema = z.object({
  familyId: UuidSchema,
  notification: NotificationSchema,   // 直接带完整对象，客户端 prepend 即可
  unreadCount: z.number().int().nonnegative(),
});
```

```ts
// errors.ts（新增）
ORDER_SERVE_TIME_OUT_OF_WINDOW: 'E4012', // 开饭时间不在本餐合理窗口
MEAL_ATTENDANCE_CLOSED: 'E4013',         // 餐次已收尾，不能再改回家状态
ORDER_ALREADY_COOKING: 'E4014',          // 已开火，不能再加菜
ORDER_SERVE_TIME_LOCKED: 'E4015',        // 已开火，开饭时间已锁定
NOTIFICATION_NOT_FOUND: 'E6001',         // 通知不存在或不属于你
```

> `E4014` 用于把「已开火」从当前统一返回的 `E4003“该餐次已锁定审批”` 中拆出来，给用户一句准确的话：**「大厨已经开火了，这道菜只能等下一餐再点」**。`LOCKED` 仍用 `E4003`。

```ts
// api-routes.ts
notifications: {
  list: `${API_PREFIX}/notifications`,
  read: (id: string) => `${API_PREFIX}/notifications/${id}/read`,
  readAll: `${API_PREFIX}/notifications/read-all`,
},
orders: {
  // ...
  serveTime: (fid: string) => `${API_PREFIX}/families/${fid}/meal-attendance/serve-time`,
},
```

---

## 3. 需求 1：多人期望开饭时间综合计算

### 3.1 数据归属（单一真相）

- **唯一写入点**：`meal_attendances.expected_serve_time`，键 `(family_id, meal_date, meal_type, user_id)`。
- 个人期望的三条写入路径：
  1. **点单向导第 2 步**（`O2` 的 `expectedServeTime`）：语义从「整单时间」改为「**我个人的期望时间**」。服务端在 `createOrAppend` 事务里 upsert 当前用户的 attendance 行（保留 `status`），然后重算订单聚合值。这样前端无需多打一次接口，并天然解决「同单多人谁覆盖谁」。
  2. **就餐面板的「改时间」**：新增 `O20 PUT /families/:fid/meal-attendance/serve-time`。
  3. **切换回家状态**：`NOT_DINING` 清空该列；从 `NOT_DINING` 切回 `DINING` 时该列保持 `NULL`（**必须重选时间**），与「重新点菜」语义一致。
- **订单字段**：`meal_orders.expected_serve_time = computeServeTimePlan(...).suggestedServeTime`，只读投影。老代码里的 `DiningMetaBar` 不需要改类型。
- **大厨也有期望**：允许写一条 `user_id=chef, status='DINING'` 的 attendance 行。现有 `countDiningMembers` 对 CHEF 本来就**不看记录、恒计 1 人**，`buildSlot` 对 CHEF 也恒置 DINING，因此多一行不会造成重复计数；只需在 `buildSlot` 里把该行的 `expectedServeTime` 读出来展示。
- **换餐次**：换餐即换行，旧餐次的期望留在旧餐次（历史），新餐次为空 → 必须重选。**不做跨餐次搬运**，与现有「换餐次清空待选」保持一致。

### 3.2 推荐算法：最晚期望 + 离群剔除 + 15 分钟上取整

```
输入：该餐次所有 status='DINING' 且 expected_serve_time 非空的成员（含大厨）
输出：ServeTimePlan
```

**步骤：**

1. **归一化到分钟数**（允许跨午夜）：晚餐 `00:00–02:00` 视为 `+1440`（例：`00:30 → 1470`）。
2. **0 人**：`suggestedServeTime = null`，`alignment = 'NONE'`。UI：「还没人定开饭时间」。订单聚合值同步置 `NULL`。
3. **1 人**：直接取其时间，**上取整到 15 分钟**（`18:07 → 18:15`），`alignment = 'SINGLE'`。
4. **≥2 人**：
   - 计算 `median`（大厨权重 2，其余 1；**仅用于离群判定**）。
   - 剔除 `期望 − median > 90 分钟` 的人，记为 `lateArrivals`（他们仍会看到「给你留一份」）。
   - **锚点 = 剩余人群中的最晚时间**。
   - 锚点上取整到 15 分钟，并钳制在本餐窗口内。
   - `spreadMinutes = 全部人的 max − min`；`spread ≤ 60 → ALIGNED`，否则 `SPLIT`。
   - **只有 2 人时不剔除**（样本太小，剔除等于无视一个人），锚点直接取 max；`spread > 60` 标 `SPLIT` 让大厨知情。
5. **为什么是「最晚」而不是均值**：吃饭是**就绪问题**，不是投票问题。均值会让一半人到家时菜已经凉；最晚保证所有人「至少不比期望更晚」。离群剔除则防止一个人 23:00 把全家绑架到 23:00。
6. **为什么上取整不是四舍五入**：向下取整意味着菜可能比某人的期望更早出锅，违背「不让人吃凉菜」的初衷。
7. **展示措辞**：所有 UI 一律叫「**综合建议开饭时间**」，而不是「开饭时间」——大厨仍是最终决策者，算法只做参谋。

**伪代码（放进 `@eatzy/shared/src/serve-time.ts`，前后端与 Mock 共用同一实现）：**

```ts
export function computeServeTimePlan(
  mealType: MealType,
  entries: { userId; nickname; role; expectedServeTime }[],
): ServeTimePlan {
  const win = MEAL_SERVE_WINDOWS[mealType];
  const pts = entries
    .map((e) => ({ ...e, minutes: toLogicalMinutes(e.expectedServeTime, win) }))
    .sort((a, b) => a.minutes - b.minutes);

  if (pts.length === 0) return emptyPlan();
  if (pts.length === 1) return onePlan(pts[0], win);

  const median = weightedMedian(pts, (e) => (e.role === 'CHEF' ? 2 : 1));
  const kept = pts.length >= 3
    ? pts.filter((p) => p.minutes - median <= 90)
    : pts;
  const lateArrivals = pts.filter((p) => !kept.includes(p));
  const anchor = kept.length > 0 ? kept[kept.length - 1].minutes : pts[pts.length - 1].minutes;
  const suggested = clamp(ceilToStep(anchor, 15), win);
  // ...
}
```

**边界表：**

| 场景 | 结果 |
|---|---|
| 没人选时间 | `null`，UI 显示「还没人定，问一句吧」 |
| 只有 1 人 | 该人时间上取整 15 分 |
| `18:00 / 18:30 / 19:00` | `19:00`，ALIGNED（spread 60） |
| `18:00 / 18:15 / 21:00` | `18:15`，SPLIT，`lateArrivals=[21:00]`，提示「给 TA 留一份」 |
| 只有 2 人 `18:00 / 21:00` | `21:00`，SPLIT（不剔除），大厨看到警告 |
| 晚餐 `23:50 / 00:10` | `00:10`（跨午夜归一化） |
| 输入 `15:00` 作为晚餐期望 | 写入时 `E4012`；不进入计算 |
| 所有人改不回家 | `null`，订单聚合值清空 |

### 3.3 重算时机（必须穷举）

| 触发 | 是否重算订单聚合值 |
|---|---|
| `O19` 改 DINING / NOT_DINING | 是；`APPROVED` 时**冻结**（见 §5.1） |
| `O20` 改个人期望 | 是；`APPROVED` 时拒绝（`E4015`：已开火，开饭时间已锁定） |
| `O2` 新建/追加点单（携带个人期望） | 是 |
| 自动退菜后（`NOT_DINING`） | 是（若订单未取消且未开火） |
| 大厨锁单 | 不重算 |
| 大厨开火 | **冻结**，此后任何期望变更只影响下一餐 |
| 餐次结束（`COMPLETED`/过截止） | 拒绝写入（`E4013`） |

### 3.4 一致性

- `O2`、`O19`、`O20` 都走**餐次级 advisory lock**（§5.3），保证「写人 → 聚合 → 写单」串行。
- 读取侧：`meals` 列表与订单详情都由服务端在 `buildDetail` / `list` 中一次性带上 `serveTimePlan`（按日期批量查 attendance，避免 N+1；同日三餐最多 1 次查询）。
- 老数据：迁移不强行回填；首次发生「人/时间」写入时自然覆盖。未发生写入前，`order.expectedServeTime` 继续按旧值展示（兼容），但 `serveTimePlan` 缺省 → UI 只显示单个时间，不显示明细。

### 3.5 展示

- **食客三餐卡片**：`⏰ 建议 19:00 开饭 · 3 人已定` + 展开后一行一人：`我 19:00 · 小明 18:30 · 老婆 18:00`。
- **大厨厨房卡片**：`⏰ 建议 19:00 · 小明 21:00 晚到（留一份）`；点开显示明细与「差异较大」的温和提醒。
- **就餐面板**：`🏠 回家吃 · 3 人` 后面跟一枚 `⏰ 19:00` 小胶囊，点击 → `O20` 编辑自己的时间。
- **点单向导第 2 步**：快捷时间胶囊保留，语义改为「**我希望**几点开饭」；副文案：「大厨会综合大家的期望，给出建议开饭时间」。

---

## 4. 需求 2：三餐卡片内嵌完整拼单

### 4.1 内容矩阵：现在缺什么

| 信息 | 当前三餐卡 | 当前 `/order/[orderId]` | v2.0 三餐卡 |
|---|---|---|---|
| 掌勺 / 状态 / 进度语 | ✅ | ✅ 四步进度条 | ✅ 一行进度语 + 状态标签；进度条收进详情 |
| 建议开饭时间 | 单值 | 单值 | ✅ **综合值 + 每人明细** |
| 就餐人数 / 名单 | 面板里有名单 | 仅人数 | ✅ 面板名单保留 |
| 菜品图文 / 点菜人 | ✅ | ✅（按人分组） | ✅ 扁平列表 + 「我点的」置顶 |
| 口味备注 | ✅ | ✅ | ✅ |
| 大厨微调说明 | ✅ | ✅ | ✅ |
| **驳回理由** | ❌ 只列菜名 | ✅ | ✅ 行内展示理由 |
| **撤回/改自己的 PENDING** | ❌ | ✅ | ✅ 行内微型文字按钮（带确认） |
| 心愿菜 | ✅ 只有状态 | ✅ 状态 + 回复正文 | ✅ 状态 + 回复正文 |
| 捎给大厨的话 | ✅ | ✅ | ✅ |
| 完结后评菜 | ✅ | ✅ | ✅ 保持 |
| 大厨取消 / 一键开火 | ❌（在厨房） | ✅ | 详情页保留；三餐卡给大厨一个「去厨房处理」 |
| 历史 15 天默认好评提示 | ✅ | ✅ | ✅ |

### 4.2 信息架构（线框）

```
┌──────────────────────────────────────────────┐
│ 👤 老婆掌勺 · 今晚      [🔥 已开火]           │  ← 合并掌勺/进度/状态
│ 🏠 回家吃 3 人（我、小明、老婆）  ⏰ 建议 19:00│
│    [我 19:00] [小明 18:30] [老婆 18:00]       │  ← 可横向滚动的小胶囊
├──────────────────────────────────────────────┤
│ 本餐菜单 · 4 道                    [展开全部] │
│ ┌──┐ 红烧排骨            [我点的] [已同意]   │
│ │图│ 口味：少辣                              │
│ └──┘                            [改口味][撤回]│  ← 仅自己的 PENDING
│ ┌──┐ 清炒时蔬            [小明点] [已微调]   │
│ └──┘ 大厨微调：口味备注更新了 · 少油           │
│ ┌──┐ 糖醋里脊            [老婆点] [已驳回]   │
│ └──┘ 大厨说：今天里脊卖完了                    │  ← 新增
├──────────────────────────────────────────────┤
│ ✨ 心愿：玉米排骨汤 · 大厨记下了                │
│        「明天给你炖」                          │  ← 新增回复正文
│ 捎给大厨的话：今天想早点吃                     │
├──────────────────────────────────────────────┤
│ 🌟 还有 2 道菜待评价 · 剩 13 天默认好评        │
│ [优][良][中] ...（每道菜一行评分条）           │
└──────────────────────────────────────────────┘
              （卡片外，页面吸底）
        [ 🍽️ 挑菜点单 ] 或 [购物车 3 道 · 去提交]
```

**紧凑策略（避免臃肿）：**
- 菜品默认显示前 3 道，`展开全部 N 道` 在卡内展开（**不跳页**）。折叠只影响「看见多少」，不影响「能不能操作」。
- 口味标签最多一行，超出省略；点击行 → 打开单 Modal 的 `TASTE` 视图（编辑模式）。
- 自己的 PENDING 行才出现两个微型文字按钮；其余行没有按钮。
- 驳回菜默认折叠为一行「大厨这次没做：糖醋里脊（里脊卖完了）」；点开看全部驳回行。
- 卡片不再有「看完整拼单」主按钮，改为右上角一个 `⋯`（只有大厨：取消这单 / 去厨房）。

### 4.3 路由策略：`/order/[orderId]` 保留但降级

**结论：保留，不删除。** 它是以下场景的唯一落点：

1. **通知点击**（服务端只存 `order_id`，客户端映射到该路由）；
2. **历史记录 Tab**（跨日期，三餐页只看今明两天）；
3. **推送深链 / 分享 / 冷启动直达**；
4. **大厨厨房的「查看详情」**（大厨需要进度条、购物清单入口、取消/开火）。

改动方式：
- 抽出 `<OrderFullCard>`（`apps/mobile/src/components/order/OrderFullCard.tsx`），三餐卡与详情页**共用**；详情页额外保留四步进度条、大厨操作区、购物清单入口。
- 删除三餐卡里的「看完整拼单」按钮。若产品后续想保留一个入口，只保留右上角 `⋯ → 详情` 的弱入口。
- **验收硬指标**：三餐卡里能完成食客的所有日常操作，不需要进入详情页。

### 4.4 性能

- 列表接口已批量补 `dishCoverUrl`；`serveTimePlan` 按日期批量查 attendance（1 次/日期）。
- 折叠展开是本地状态，不触发请求。
- 评价条只在 `COMPLETED` 渲染，沿用现有 `DishFeedbackBar`。

---

## 5. 需求 3：改「不回家」的自动退菜状态机

### 5.1 决策矩阵（拍板点之一，推荐值已给）

| 订单状态 | 允许切 NOT_DINING？ | 自动退菜？ | 心愿菜 | 期望时间 | 人数 | 通知 |
|---|---|---|---|---|---|---|
| **无单** | ✅ | 无 | 无 | 清空 | — | 仅 WS 餐次事件 |
| **OPEN** | ✅ | ✅ 删除本人所有 `PENDING/CONFIRMED/ADJUSTED`；`REJECTED` 保留 | 删除本人 `PENDING/ACCEPTED`；`DECLINED` 保留 | 清空并重算 | 同步 | 大厨收到「XX 不回家，撤了 N 道菜」 |
| **OPEN 且退空** | ✅ | ✅ | ✅ | 清空 | 同步 | 大厨收到「这一单空了，已自动取消」；其他家人收到取消 |
| **LOCKED** | ✅（推荐） | ❌ **不动菜** | ❌ 不动 | 清空并重算（尚未生成采购清单） | 同步 | 大厨收到「XX 不回家，菜仍在锁单里，请自行决定是否解锁调整」 |
| **APPROVED** | ✅（推荐） | ❌ **不动菜** | ❌ 不动 | **冻结**（不改聚合值） | 同步 | 大厨收到「XX 不回家，已开火，菜会照做；人数已更新」 |
| **COMPLETED / CANCELLED** | ❌ `E4013` | — | — | — | — | — |
| **餐次已过截止（21:30 等）** | ❌ `E4013` | — | — | — | — | — |

**为什么 LOCKED/APPROVED 不删菜：**
- `LOCKED` = 大厨已逐项审完并开始备菜/列采购；`APPROVED` = 火已开、采购清单已生成。此时删菜会让「大厨锅里炒一半，菜没了」，并可能把 `countActive` 打到 0，导致 `approve` 的 `E4006` 或购物清单与实际不符。
- 正确做法：**人的状态照实更新，菜的处置权交还大厨**。大厨可在 `LOCKED` 解锁 → 驳回该人的菜，再重新锁单/开火；`APPROVED` 就只能留一份或自行处理。
- 这就是「以人为中心、但不越过厨房边界」的折中。

**为什么退空要自动取消（推荐）：**
- `uq_order_slot_active` 的谓词是 `status <> 'CANCELLED'`。空 `OPEN` 单会**占住餐次槽位**，别的家人无法新建单，大厨也无法锁单（零明细锁单无意义）或开火（`E4006`）。
- 现有 O5 在撤回最后一道菜且无有效心愿时已经这么做，保持一致。

**为什么 OPEN 下连 `CONFIRMED` 也删：**
- `CONFIRMED` 只代表大厨点头，**不代表已经下锅**（下锅的边界是 `APPROVED`）。人都不回来吃了，保留菜只会造成多做浪费。

**物理删除 vs 墓碑状态：**
- 本轮选择**物理删除**，与 O5 一致，且不会占用 `uq_order_active_dish` 的唯一槽位（否则该用户改回 DINING 后无法重新点同一道菜）。
- 代价：历史里看不到「曾经点过又撤掉」的行。补偿：通知与 `ORDER_ATTENDANCE_WITHDRAWN` 事件里带完整菜名，且前端 Toast 明确。若下轮需要审计，再加 `order_activity_log`，不改本次状态机。

### 5.2 事务设计（核心）

```
O19 setAttendance(status=NOT_DINING)
│
├─ 0. 事务外：读 membership、判断 chef → 大厨不允许降级（幂等返回 DINING）
├─ 1. BEGIN
├─ 2. slotLock(familyId, mealDate, mealType)          // pg_advisory_xact_lock
├─ 3. 事务内重读 membership / 餐次是否已结束 → E4013
├─ 4. UPSERT attendance(status=NOT_DINING, expected_serve_time=NULL)
├─ 5. order = findActiveBySlot(familyId, mealDate, mealType)
├─ 6. if (!order || order.status ∉ {OPEN, LOCKED, APPROVED}) → 跳到 10
├─ 7. if (order.status === 'OPEN'):
│     a. rows = deleteActiveItemsByRequester(order.id, userId)   // 返回菜名
│     b. wishes = order.wishRequests.filter(w =>
│          w.requesterId !== userId || w.status === 'DECLINED')
│     c. plan = recomputePlan(tx, slot)
│     d. activeCount = countNonRejected(order.id)
│        activeWishes = wishes.filter(w => w.status !== 'DECLINED').length
│     e. if (activeCount === 0 && activeWishes === 0):
│          CAS OPEN→CANCELLED(version, reason='点菜的人都不回家吃了，这一单自动取消')
│          cancelled = true
│        else:
│          updateMetadataAndWishes({ wishRequests: wishes,
│                                    dinersCount, expectedServeTime: plan.suggested })
├─ 8. if (order.status === 'LOCKED'):
│     a. 不动菜/心愿
│     b. plan = recomputePlan(tx, slot)
│     c. updateMetadataAndWishes({ dinersCount, expectedServeTime: plan.suggested })
├─ 9. if (order.status === 'APPROVED'):
│     a. 不动菜/心愿/时间
│     b. update dinersCount only
├─ 10. COMMIT
├─ 11. 事务提交后（顺序固定）：
│     a. realtime.mealAttendanceUpdated(...)           // 既有事件
│     b. realtime.orderAttendanceWithdrawn(...)        // 新事件（含菜名/是否取消/新时间）
│     c. if cancelled → realtime.orderCancelled(...)   // 复用既有事件
│     d. notifications.record + emit（见 §7.3）
│     e. push.fire（大厨）
└─ 12. 返回 { slot, impact }
```

**响应体（新增，前端 Toast 直接用）：**

```ts
SetMealAttendanceResponseSchema = z.object({
  slot: MealSlotAttendanceSchema,
  impact: z.object({
    orderId: UuidSchema.nullable(),
    orderStatus: OrderStatusSchema.nullable(),
    withdrawnItemCount: z.number().int().nonnegative(),
    withdrawnItemNames: z.array(z.string()),
    withdrawnWishCount: z.number().int().nonnegative(),
    orderCancelled: z.boolean(),
    dishesKept: z.boolean(),          // LOCKED/APPROVED → true
    suggestedServeTime: ServeTimeSchema.nullable(),
  }).optional(),
});
```

### 5.3 并发：餐次级 advisory lock

现有写路径各自为政：
- `O2` 在事务内只锁「当前大厨」(`FOR SHARE`)；
- `O19` 改 attendance 不碰订单；
- 两者并发会出现：**O2 在事务外校验 DINING 通过 → O19 把用户改成 NOT_DINING 并删完菜 → O2 才把菜插进去**，产生「不回家的人又多了菜」的孤儿。

**方案：餐次级串行化，而不是行级锁。**
- `SELECT pg_advisory_xact_lock(hashtext($familyId), hashtext($mealDate||':'||$mealType))`
- 在 `O2`（新建与追加）、`O19`、`O20` 的**事务最开始**获取。
- 锁粒度 = 一个家庭的一餐，家庭规模 <10 人，争用可忽略；无死锁风险（只拿一把锁，且在其它行锁之前）。
- 为什么不用 `SELECT ... FOR UPDATE` 锁订单行：无单时没有行可锁，`O2` 的「新建」路径根本覆盖不到。
- In-memory repository 用一个 `Map<slotKey, Promise>` 串行队列模拟；单测可验证。

### 5.4 前端交互与购物车

1. **二次确认（强烈建议本轮，见 §8-1）**：
   - 该用户在本餐有已提交菜 → 弹确认，列出菜名：
     - `OPEN`：「改为不回家吃？会从这一单撤掉你的 3 道菜（红烧排骨、…），大厨会收到通知。」
     - `LOCKED`：「大厨已锁单备菜。改为不回家吃后，你的 3 道菜会保留，只更新人数并通知大厨。」
     - `APPROVED`：「大厨已经开火了。你的菜会照做，只更新人数并通知大厨。」
   - 使用 `Alert.alert`（破坏性按钮 `destructive`），不新增 Modal，避开嵌套问题。
2. **本地购物车**：确认成功后，若 `cartMealDate/Type` 命中该餐次，`clearCart()` 并 Toast「这一顿不回家吃，待选的菜已经清空」（现有逻辑保留）。
3. **结果 Toast**（用服务端 `impact`，不要用本地估算）：
   - `OPEN` 有撤菜：`已标记不回家：撤掉 3 道菜、1 条心愿，已通知大厨`。
   - 退空：`已标记不回家：这一单没人点了，已自动取消`。
   - `LOCKED`：`已标记不回家：菜已锁单会保留，已通知大厨调整`。
   - `APPROVED`：`已标记不回家：大厨已开火，菜会照做；人数已更新`。
4. **改回 DINING**：
   - `OPEN`：允许；Toast「已恢复回家吃饭。之前的菜已撤掉，重新点几道吧」，并自动打开菜单浮层（§6.3）。
   - `LOCKED`：允许；Toast「欢迎回来！这餐已锁单，不能再加菜，大厨会按现有菜量准备」。
   - `APPROVED`：允许；Toast「欢迎回来！**已开火，不能再加菜**，大厨会按现有菜量准备」。
   - 服务端 `O2` 同步：`LOCKED → E4003`，`APPROVED → E4014`（新）。
5. **前端门禁**：`canOrder` 继续要求 `myStatus === 'DINING' && !slotEnded && (order===null || order.status==='OPEN')`。`APPROVED` 时即使 DINING 也不出现点菜 CTA，底部只显示「大厨已开火」。

### 5.5 服务端其他改动

- `OrderItemRepository` 新增：
  - `deleteActiveByRequester(orderId, requesterId): Promise<{ id; dishName }[]>`（`status <> 'REJECTED'`，单条 SQL `DELETE ... RETURNING`）。
- `MealAttendanceRepository` 新增 `updateExpectedServeTime(...)`；`upsert` 增加 `expectedServeTime` 入参（显式区分「不传」= 保留，与「传 null」= 清空）。
- `OrdersService.assertSlotStillOpen` 增加「已开火」分支：`appendToOrder` 在 `status === 'APPROVED'` 时抛 `E4014`，文案与前端一致。
- `OrdersService.createOrAppend`：`expectedServeTime` 不再写订单，而是写当前用户的 attendance 行；事务内重算聚合值。

---

## 6. 需求 4：下方弹出「大厨今日菜单」加购浮层

### 6.1 先拆雷：iOS 嵌套 Modal

当前三餐页**同时挂了 4 个兄弟 Modal**：

| 组件 | 容器 |
|---|---|
| `DishAddSheet` | `BottomSheet` → `Modal` |
| 心愿菜输入 | `BottomSheet` → `Modal` |
| `BlindboxModal` | `Modal` |
| `OrderCheckoutWizard` | `Modal` |

如果新做「菜单 BottomSheet」，再在它里面点 `＋` 打开 `DishAddSheet`，就是 **Modal 套 Modal**。RN iOS 上 UIKit 不允许同一个 presenting VC 同时 present 两个 VC，表现为：第二个 Modal 不出现、或出现后第一个卡死无法关闭、或关闭第二个后第一个也消失。**这不是概率问题，是必现的架构错误。**

### 6.2 方案：单 Modal + 视图状态机（零嵌套）

新增 `MealOrderSheet`（名字可再定），**整页只挂一个 `BottomSheet`**，内部用 `view` 状态切换：

```
                 ┌───────────────┐
                 │     MENU      │  ← 大厨菜单：分类 + 菜品网格 + 已选条
                 └───┬───┬───┬───┘
       点＋/点已选   │   │   │  点 ✨ 许愿     点 🎲 盲盒      点「去提交」
                     ▼   │   │        ▼              ▼            ▼
                 ┌──────┐│   │   ┌────────┐    ┌──────────┐  ┌──────────┐
                 │TASTE ││   │   │  WISH  │    │ BLINDBOX │  │ CHECKOUT │
                 └──┬───┘│   │   └───┬────┘    └────┬─────┘  └────┬─────┘
                    │    │   │       │              │             │
                    └────┴───┴───────┴──────────────┴─────────────┘
                              返回 / 关闭 → MENU
```

- `view: 'MENU' | 'TASTE' | 'WISH' | 'BLINDBOX' | 'CHECKOUT'`
- `TASTE` 复用一个抽出的 `<DishTasteContent>`（从现有 `DishAddSheet` 内抽出内容体），**不再渲染第二个 `BottomSheet`**。
- `WISH` 复用现有心愿表单内容体。
- `BLINDBOX` 复用 `BlindboxModal` 的内容体（抽出 `BlindboxContent`）。
- `CHECKOUT` 复用 `OrderCheckoutWizard` 的三步内容（抽出 `OrderCheckoutSteps`），**不再是 Modal**。
- 现有的 `DishAddSheet` / `BlindboxModal` / `OrderCheckoutWizard` 保留为独立组件，供厨房页等其它场景使用；**只有三餐页走统一 Sheet**，且改造后三餐页不再挂载这四个独立 Modal。
- 一条硬规则写进代码注释与 Review Checklist：**任何 `BottomSheet`/`Modal` 不得在另一个 `BottomSheet` 的 children 中渲染。**

### 6.3 入口与衔接

**入口（全部汇聚到同一个 Sheet）：**
1. **吸底 CTA**：`TabScaffold.footer`。
   - 已 DINING、可点菜、购物车为空 → `🍽️ 挑菜点单`（主按钮，全宽）。
   - 购物车有菜 → 现有 `FloatingCartBar`（`3 道待提交 · 去提交`），点击直接进 `CHECKOUT`。
   - 未 DINING / 已截单 / 已锁单开火 → 不显示点菜 CTA，显示一行状态文案。
2. **确认 DINING 后自动弹出**（需求 4 的字面诉求）：仅当「本次操作把状态从 非DINING 改为 DINING」且 `canOrder` 时，自动 `openSheet('MENU')`。每个餐次每次 App 会话最多自动弹一次，避免反复改状态时骚扰。
3. **卡片右上角 `⋯`**：不放大厨菜单入口（菜单只从吸底 CTA 进，保证「不再堆在页面里」）。

**流程衔接：**
- `MENU` 里点 `＋` → `TASTE`（ADD）→ 确认 → 回 `MENU`，购物车条数字 +1，飞入动效保留（坐标由被点的卡片提供）。
- 点已选行 → `TASTE`（EDIT）→ 保存/移出 → 回 `MENU`。
- `WISH` 的「加入待选」→ 回 `MENU`；「直接发给大厨」→ 提交并发车（保持现有语义）。
- `BLINDBOX` 应用 → 回 `MENU`，菜自动进待选。
- `CHECKOUT` 三步 → 提交成功 → 关闭 Sheet → `router.push('/order/result')`。
- 关闭 Sheet 不清空草稿（草稿本来就在 store，跨会话持久化）；换餐次仍按现有规则清空并 Toast。
- 返回手势/遮罩点击关闭整个 Sheet；`CHECKOUT` 中途关闭保留草稿。

### 6.4 尺寸与键盘

- `MENU` 需要较高：`maxHeightRatio = 0.92`；`TASTE` 内容短，Sheet 由内容撑开（`scrollable` 沿用）。
- 不要在视图切换时做高度动画，避免 `BottomSheet` 的 `maxHeight` 与内容高度抖动；只做内容淡入/横移。
- 键盘：沿用 `BottomSheet` 现有 `KeyboardAvoidingView` + iOS `automaticallyAdjustKeyboardInsets`；`WISH` 与 `TASTE` 的自由备注是唯二输入区。
- 上市前用 iPhone SE 667pt 验证：`MENU` 网格 + 底部购物车条不遮挡最后一行菜。

### 6.5 为什么比「两个顺序 Modal」更好

「先关菜单 Modal，再开口味 Modal」虽然也能避开嵌套，但会出现：闪一下、返回后菜单滚动位置丢失、动画不连贯、用户以为点错了。单 Modal 视图机是唯一同时满足「零嵌套 + 顺滑 + 状态不丢」的方案。

---

## 7. 需求 5：站内通知中心（全栈）

### 7.1 数据模型：按接收人落库（推荐）

```sql
CREATE TABLE notifications (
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
```

**为什么不是「家庭广播 + 已读表」：**

| 维度 | 按接收人落库（推荐） | 广播 + 已读表 |
|---|---|---|
| 未读数 | 1 条 `COUNT(*) WHERE recipient=me AND read_at IS NULL` | `broadcast LEFT JOIN reads`，多一次 JOIN |
| 不推给自己 | 写入时直接不生成该人的行 | 读取时还要过滤 |
| 全部已读 | 1 条 `UPDATE ... WHERE recipient=me` | 要给广播表 × 每人生成 N 条 read 记录 |
| 删除/注销 | `ON DELETE CASCADE` 干净 | 孤儿 read 行 |
| 体积 | 家庭 ≤10 人，事件 ×N 行，可忽略 | 略小，但复杂度高得多 |
| 新增成员 | 不会看到入群前的历史通知（符合直觉） | 会看到（需要额外过滤） |

**索引：**

```sql
CREATE INDEX idx_notifications_recipient_time
  ON notifications (recipient_user_id, created_at DESC, id DESC);

CREATE INDEX idx_notifications_unread
  ON notifications (recipient_user_id) WHERE read_at IS NULL;

-- 幂等批处理（如 15 天自动好评扫描）用；普通事件不填
CREATE UNIQUE INDEX uq_notifications_dedupe
  ON notifications (recipient_user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
```

**保留期**：`created_at < now() - interval '180 days'` 的由下轮定时任务清理；本轮只建索引与列，不实现清理。`type` 不加 DB CHECK（枚举会持续增长，避免每次新增类型都要迁移），由 Zod 在应用层校验。

### 7.2 事件枚举与触发点

| type | 触发点 | 接收人 | 是否排除操作者 | 跳转 |
|---|---|---|---|---|
| `ORDER_SUBMITTED` | `O2` 提交/追加 | 当前大厨 | 是 | 订单详情 |
| `ORDER_ITEM_DECIDED` | `O6` 决策 | 该明细的 `requester_id` | 是 | 订单详情 |
| `ORDER_LOCKED` | `O7` 锁单 | 全部活跃成员 | 是 | 订单详情 |
| `ORDER_APPROVED` | `O8` / `O17` 开火 | 全部活跃成员 | 是 | 订单详情 |
| `ORDER_COMPLETED` | `O10` 完成 | 全部活跃成员 | 是 | 订单详情（去评价） |
| `ORDER_CANCELLED` | `O15` 大厨取消 / 自动取消 | 全部活跃成员 | 是 | 订单详情 → 兜底餐次页 |
| `ORDER_WISH_REPLIED` | `O16` 回复心愿 | 该心愿的 `requesterId` | 是 | 订单详情 |
| `ORDER_REVIEW_ADDED` | `O14` 食客评价 | 当前大厨 | 是 | 订单详情 |
| `CHEF_HANDOVER_CHANGED` | 交接状态变化 | 发起人与接收人 | 是 | 家人页 |
| `FAMILY_MEMBER_CHANGED` | 加入/离开/角色变化 | 全部活跃成员 | 是 | 家人页 |
| **`ORDER_ATTENDANCE_WITHDRAWN`** | `O19` NOT_DINING 且发生撤菜 | 当前大厨 | 是 | 订单详情 |
| **`ORDER_SERVE_TIME_UPDATED`** | 聚合建议时间**发生变化**时 | 当前大厨（食客改）或全部食客（大厨改） | 是 | 订单详情 |

**噪声控制（必须做）：**
- `DINING` 的普通切换**不落通知**，只保留现有 WS Toast。
- `ORDER_SERVE_TIME_UPDATED` 只在 `suggestedServeTime` 变化（或 `lateArrivals` 名单变化）时落库；同一订单 10 分钟内的多条同类型通知可以合并（本轮先不做合并，靠「值不变不写」即可压下大部分）。
- `ORDER_ATTENDANCE_WITHDRAWN` 只在 `withdrawnItemCount + withdrawnWishCount > 0` 或 `orderCancelled` 时落库。

### 7.3 写入、广播与推送的集成

**写入时机：与业务同一事务。** 通知是「业务已发生」的证据，不能业务成功、通知丢失。统一入口：

```ts
// NotificationsService
record(tx: Repositories, rows: NewNotification[]): Promise<NotificationRecord[]>
// 事务内只写库，不 emit、不 push
```

**广播时机：事务提交后。** 复用现有 `OrdersService` 的「事务返回 → realtime → push」节奏：

```ts
broadcast(rows: NotificationRecord[]): void {
  for (const row of rows) {
    const unreadCount = await this.repos.notifications.countUnread(row.recipientUserId);
    this.realtime.emitToUser(row.recipientUserId, WS_EVENTS.NOTIFICATION_CREATED, {
      familyId: row.familyId,
      notification: toDto(row),
      unreadCount,
    });
    this.push.fire({ event: 'notification.created', recipientUserIds: [row.recipientUserId], ... });
  }
}
```

**WS 必须发到「用户房间」，不能发家庭房间。** 当前 Gateway 只让 socket join `family:{fid}`，若把通知广播到家庭房间，**全家人都会收到别人的通知内容**（隐私事故）。改动：
- `RealtimeGateway.handleAuth`：`await socket.join('user:' + user.id)`。
- `RealtimeService`：新增 `userRoom(userId)` 与通用 `emitToUser(userId, event, payload)`。
- 现有家庭事件保持不动。

**推送（APNs 预留）：**
- `PushMessage` 增加 `recipientUserIds: string[]`；`NoopLoggingPushDispatcher` 只日志（现状），未来按 `device_push_tokens` 逐个用户发。
- 推送开关仍以 `settings/notifications.tsx` 的本地权限为准；服务端本轮不建偏好表（下轮）。

### 7.4 REST API 契约

| # | 方法 路径 | 鉴权 | 说明 |
|---|---|---|---|
| **N1** | `GET /v1/notifications?cursor=&limit=&unreadOnly=&familyId=` | User | 按接收人倒序分页；响应含 `unreadCount` |
| **N2** | `PATCH /v1/notifications/:id/read` | User | 单条已读，幂等；响应含最新 `unreadCount` |
| **N3** | `POST /v1/notifications/read-all` | User | 全部已读；响应 `updatedCount` 与 `unreadCount: 0` |

- **不带 `familyId` 路径参数**：通知是跨家庭的人生资产；铃铛在家庭胶囊上，但列表默认展示全部家庭，行内显示 `familyName`。可选 `?familyId=` 过滤。
- **分页用游标**：`created_at DESC, id DESC`，游标 = base64(`createdAt|id`)。避免 offset 在实时插入时跳条。
- **不返回 `recipient_user_id`**：当前用户就是接收人，DTO 不需要暴露。
- **N2 归属校验**：`UPDATE ... WHERE id=$1 AND recipient_user_id=$me RETURNING`；0 行 → `E6001`（404），**不给他人通知存在性探测**。
- **N3 作用域**：只更新 `recipient_user_id=me AND read_at IS NULL`，绝不做全表。

**N1 响应示例：**

```json
{
  "items": [
    {
      "id": "…",
      "familyId": "…",
      "familyName": "我家",
      "type": "ORDER_APPROVED",
      "title": "大厨已开火",
      "body": "2026-11-26 晚餐已确认，等开饭吧",
      "orderId": "…",
      "mealDate": "2026-11-26",
      "mealType": "DINNER",
      "payload": {},
      "readAt": null,
      "createdAt": "2026-11-26T10:21:00.000Z"
    }
  ],
  "nextCursor": "MjAyNi0xMS0yNlQxMDoyMTowMC4wMDBafGFiYw==",
  "unreadCount": 3
}
```

### 7.5 移动端页面与跳转

**路由**：`apps/mobile/app/notifications/index.tsx`，在 `_layout.tsx` 注册 `<Stack.Screen name="notifications/index" />`。

**页面结构：**

```
StackScaffold title="通知" headerRight=[全部已读]
├─ 未读摘要条：3 条未读
├─ 时间分组：今天 / 昨天 / 更早
│   ┌──────────────────────────────────────┐
│   │ ● 大厨已开火                 10:21    │
│   │   2026-11-26 晚餐已确认，等开饭吧      │
│   │   我家                                │
│   └──────────────────────────────────────┘
│   ┌──────────────────────────────────────┐
│   │   小明撤掉 3 道菜             09:40    │  ← 已读（无圆点）
│   └──────────────────────────────────────┘
├─ 空态：EmptyState（还没有消息）
└─ 底部：推送权限与保活设置 →
```

- **点击行为**：先**乐观**标记已读（本地 `readAt=now`、`unreadCount-1`），再 `N2`；失败回滚并 Toast。然后按 §7.2 的跳转规则 `router.push`。
- **全部已读**：`N3`；按钮置灰 + Toast；本地全部 `readAt=now`、徽标归零。
- **下拉刷新**：重拉 N1 第一页；「加载更多」用 `nextCursor`。
- **徽标**：`FamilyHeaderCapsule.unreadCount` 改为 `notificationsUnread`；`>99` 显示 `99+`。点击 → `router.push('/notifications')`，**删掉现有的 `showToast`**。
- **旧徽标迁移**：`selectPendingApprovalCount` 不再用于铃铛。大厨的「还有 N 道菜等你点头」放进厨房看板的一枚提示胶囊（避免「通知未读」与「待审批数」两套数字打架）。
- **跨家庭**：行内显示家庭名；`switchFamily` 不改变通知列表（通知是人的）。

### 7.6 Mock 单机模式完整闭环

- `mock-transport` 的 `MockWorkspace` 增加 `notifications: NotificationRecord[]`，种子 3~4 条（1 条未读、1 条已读、1 条跨家庭），时间相对 `now`。
- 实现 `N1/N2/N3` 三个路由；`api-client` 的 `request` 已支持任意 method/schema。
- **关键清理**：删除 store 里 5 处「动作后手动 `unreadNotifications + 1`」（约 2791/2840/3190/3502/4409 行附近），改成一个统一 helper：
  - Mock：动作完成后 `void get().refreshNotifications()`（本地同步，代价为 0）；
  - 真机：由 `WS_EVENTS.NOTIFICATION_CREATED` 增补，页面聚焦时重拉。
- 不这样做，徽标会「通知列表 3 条、徽标 7」。
- Mock 里同样走共享的 `computeServeTimePlan` 与「NOT_DINING 自动退菜」逻辑，保证单机体验与真后端逐字一致。

### 7.7 安全与保留

- 所有查询强制 `recipient_user_id = auth.userId`，**不接受任何 userId 入参**。
- 通知正文含菜名/家庭名，属家庭内隐私；不再向家庭房间广播。
- 账号注销 `ON DELETE CASCADE` 清空；家庭删除同样级联。
- 180 天保留期（下轮定时任务）。
- 限流：N1 分页限 50；N2/N3 无额外限流（写自有行）。

---

## 8. 架构师主动补充的 6 条改进意见

> 按「强烈建议纳入本轮 / 建议下轮跟进」分类，均给出理由。

### 8-1【强烈建议本轮】改「不回家」前必须二次确认，尤其是已锁单/已开火
- **问题**：`MealAttendancePanel` 的「这顿不回」是 28pt 小胶囊，误触成本却很高——OPEN 下会一次删掉多道菜，且没有撤销。
- **方案**：仅在「本餐有我方已提交菜」或「订单非 OPEN」时弹 `Alert`，列出将发生的事（删几道 / 保留 / 通知大厨）。无已提交菜时保持一键切换，不增加摩擦。
- **收益**：把最不可逆的动作挡在确认层；误触率显著下降。

### 8-2【强烈建议本轮】大厨端也看「每人期望明细」，并把铃铛归位
- **问题**：大厨是综合时间的**主要消费者**，但当前厨房卡只显示一个 `expectedServeTime`；同时铃铛若直接换成「通知未读」，大厨会丢掉「N 道待审批」的全局感。
- **方案**：厨房卡片增加 `ServeTimePlanBar`（建议时间 + 晚到名单）；「待审批 N 道」做成厨房看板内独立提示，不占铃铛徽标。
- **收益**：两个数字各归其位，避免「红点 5 个，点进去只有 2 条消息」的信任损耗。

### 8-3【强烈建议本轮】「已开火不能再加菜」要前后端同句
- **问题**：当前 `LOCKED` 与 `APPROVED` 共用 `E4003`，文案是「已锁定审批，暂不可修改点单」，用户改回 DINING 后仍可能去点菜，撞一句不准确的话。
- **方案**：新增 `E4014 ORDER_ALREADY_COOKING`（「大厨已经开火了，这道菜只能等下一餐再点」）；前端 `canOrder` 与向导禁用文案同步换成这句；`O2` 对 `APPROVED` 返回 `E4014`。
- **收益**：状态机语义清晰，客服/用户不再把「锁单」与「开火」混为一谈。

### 8-4【强烈建议本轮】通知写入与业务同事务，广播必须走用户房间
- **问题**：若先提交业务再写通知，任何一步失败都会出现「菜做好了但没通知」；若把通知广播到 `family:{fid}`，会泄露给全家的不是自己的消息。
- **方案**：`record(tx, rows)` 与业务同事务；`emitToUser` + `user:{id}` 房间；事务后广播。
- **收益**：通知是事实，不是尽力而为；隐私边界与家庭房间解耦。

### 8-5【建议下轮跟进】通知合并、免打扰与保留期
- 同一订单 10 分钟内的 `ORDER_SERVE_TIME_UPDATED` 合并为一条（更新最近一条未读的 body，而不是新增）。
- 免打扰时段（22:30–07:00 只入库、不弹系统通知）。
- 180 天清理任务。
- **理由**：本轮先把「有没有、准不准」做对，再做「吵不吵」。

### 8-6【建议下轮跟进】「分批出菜」与「给晚到的人留一份」的产品化
- 当 `alignment = 'SPLIT'` 且 `lateArrivals` 非空时，大厨端可以一键生成「先出一批」的备注，或在订单里标记「留一份」。
- **理由**：算法只能给建议，真正减少矛盾的是厨房的处置动作；本轮先把 `lateArrivals` 数据与提示做出来，下轮再做动作。

> 另有两项工程侧建议（不占用户决策）：**抽出 `OrderFullCard` 统一三餐/详情**、**餐次级 advisory lock 串行化 O2/O19/O20**。已分别写入 §4.3 与 §5.3。

---

## 9. 工作包拆解与验收标准

### 9.1 WP-S7 · `@eatzy/shared`（先行，其余两包依赖）

**交付：**
1. `serve-time.ts`：`computeServeTimePlan`、`toLogicalMinutes`、`isServeTimeWithinMealWindow`、`ceilToStep`（纯函数，无 IO）。
2. `enums.ts`：`NOTIFICATION_TYPES` + `NotificationTypeSchema` / `NotificationType`、`MEAL_SERVE_WINDOWS`、`NOTIFICATION_TYPE_LABELS`（中文标题/图标映射）。
3. `schemas/order.ts`：`MealAttendanceEntry.expectedServeTime`、`ServeTimePlanSchema`、`MealSlotAttendance.suggestedServeTime/serveTimePlan`、`MealOrder.serveTimePlan`、`SetMealAttendanceResponse.impact`。
4. `schemas/notification.ts` 全套 + `schemas/ws.ts` 新事件与 payload。
5. `errors.ts` E4012/E4013/E4014/E4015/E6001 + 文案 + HTTP 映射。
6. `api-routes.ts` 的 `notifications` 与 `serveTime`。

**验收：**
- `pnpm --filter @eatzy/shared test`：算法边界表（§3.2）逐条断言；跨午夜；0/1/2/≥3 人；离群；15 分取整；窗口外。
- Zod schema 对旧数据（缺新字段）解析不报错。
- 所有新增导出从 `index.ts` 可达。

### 9.2 WP-B10 · `apps/server`

**交付：**
1. 迁移 `apps/server/drizzle/0007_notifications_and_serve_time.sql`（幂等、单事务，见 §11.1）。
2. Drizzle schema：`mealAttendances.expectedServeTime`、`notifications` 表与索引。
3. Repository：
   - `MealAttendanceRepository.upsert` 支持 `expectedServeTime`；新增 `updateExpectedServeTime`。
   - `OrderItemRepository.deleteActiveByRequester`。
   - `MealOrderRepository` / 事务端口新增 `slotLock(familyId, mealDate, mealType)`。
   - 新 `NotificationRepository`（createMany/list/countUnread/markRead/markAllRead）。
   - in-memory 实现同步补齐（测试用）。
4. `MealAttendanceService`：`O19` 扩展自动退菜事务（§5.2）、`O20` 新接口、重算与冻结规则、`impact` 返回。
5. `OrdersService`：`O2` 个人期望语义、重算聚合、`APPROVED → E4014`；`list/detail` 批量补 `serveTimePlan`。
6. `NotificationsService` + `NotificationsController`（N1/N2/N3）+ 用户房间 `emitToUser` + `PushMessage.recipientUserIds`。
7. 各业务点接入通知写入（§7.2 全表）。

**验收：**
- 迁移连跑两次无报错；`0000 → 0007` 全链路可重放。
- `pnpm --filter @eatzy/server test` 全绿，新增至少覆盖：
  - NOT_DINING × {无单, OPEN, LOCKED, APPROVED, COMPLETED} × {有菜, 无菜, 纯心愿, 退空}；
  - 并发 O2 vs O19（advisory lock 串行，最终无孤儿菜）；
  - 通知：不推给自己、每类接收人正确、N1 只能读自己的、N2 幂等、N3 只清自己的；
  - `serveTimePlan` 在 `OPEN/LOCKED` 重算、`APPROVED` 冻结。
- `nest build` / `tsc` 0 错。

### 9.3 WP-M10 · `apps/mobile`

**交付：**
1. Store：
   - `notifications` 列表 + `notificationsUnread` + `loadNotifications/markNotificationRead/markAllNotificationsRead`；
   - 删除 5 处手动 `unreadNotifications + 1`，接入 WS `NOTIFICATION_CREATED`；
   - `setMealAttendance` 返回并消费 `impact`；改回 DINING 的文案分支；
   - `setMyServeTime`（Mock 走共享算法）。
2. 组件：
   - `OrderFullCard`（三餐/详情共用）+ `ServeTimePlanBar` + `ServeTimeChips`；
   - `MealOrderSheet`（单 Modal 视图机）+ 抽出的 `DishTasteContent` / `WishContent` / `BlindboxContent` / `OrderCheckoutSteps`；
   - `MealAttendancePanel` 增加「⏰ 改时间」入口与只读溢价。
3. 页面：
   - `app/notifications/index.tsx`；`_layout.tsx` 注册；
   - `TabScaffold` 铃铛改为跳转 + 通知未读徽标；
   - 三餐页删除内联菜单、删除「看完整拼单」、接入吸底 CTA / 自动弹出；
   - 详情页改为 `<OrderFullCard>` + 进度条 + 大厨操作区；
   - 厨房卡增加 `ServeTimePlanBar`。
4. Mock：`mock-transport` N1/N2/N3 + 通知种子 + 自动退菜镜像 + 共享算法。

**验收：**
- `pnpm --filter @eatzy/mobile exec tsc --noEmit` 0 错；`expo-doctor` 20/20；Android / iOS / Web 三端打包全绿。
- 手动场景（必须逐条走）：
  1. 三人各选 18:00 / 18:30 / 21:00 → 建议 18:15，大厨看到晚到；
  2. OPEN 下我点 3 道 → 改不回家 → 二次确认 → 菜消失、Toast 数量准确、大厨收到通知、购物车清空；
  3. 只剩我一人 → 改不回家 → 订单自动取消、餐次可重新开单；
  4. LOCKED / APPROVED 下改不回家 → 菜保留、人数更新、大厨收到通知；改回 DINING → 提示不能加菜；
  5. 确认 DINING → 菜单 Sheet 自动弹出；Sheet 内点＋→口味→加入→去提交→三步向导→提交成功，**全程无第二个 Modal**（iOS 真机 + Android + Web）；
  6. 铃铛未读数 = 列表未读数；点开一条 → 已读 + 跳订单详情；全部已读归零；
  7. 通知页跨家庭显示家庭名，Mock 模式与真接口行为一致。

### 9.4 依赖与顺序

```
WP-S7（契约 + 算法 + 单测）
   ├─→ WP-B10（迁移 + 服务 + 单测 + 通知）
   └─→ WP-M10（Mock 可先行；真接口接线待 B10）
WP-M10 内部顺序：Store/契约 → 通知页 → 单 Sheet → OrderFullCard → 餐次联动 → 收口
```

---

## 10. 需要用户拍板的 4 个关键决策点

### 决策 1：综合开饭时间算法
- **A（推荐）**：`最晚期望 + 90 分钟离群剔除 + 15 分上取整`；≥3 人才剔除，2 人直接取最晚；UI 叫「建议」。
- B：纯最晚，不剔除（一个人 23:00 会绑架全家）。
- C：加权中位数 / 均值（会让一半人吃凉菜）。
- **推荐理由**：保证「没人比期望更晚」，同时防止极端值；规则可解释、可测试。

### 决策 2：`LOCKED/APPROVED` 下改「不回家」是否自动退菜
- **A（推荐）**：**不自动退菜**，只改人数 + 通知大厨，处置权交还大厨（LOCKED 可解锁后驳回；APPROVED 只能留份）。
- B：`LOCKED` 也自动删、`APPROVED` 不删（会让锁单语义失效，且大厨已开始备菜）。
- C：一律禁止在 LOCKED/APPROVED 改「不回家」（不现实：人确实可能临时回不来）。
- **推荐理由**：锅里的菜不能被一个状态切换变没；但人必须能如实表达。

### 决策 3：自动退菜后退空，订单怎么办
- **A（推荐）**：0 有效菜且 0 有效心愿 → **自动取消**，释放餐次唯一槽位。
- B：保留空 `OPEN` 单，等别人再点。
- **推荐理由**：与现有 O5 行为一致；空单会卡住锁单/开火与他人开单。

### 决策 4：通知中心的落库与范围
- **A（推荐）**：**按接收人落库** + **WS 用户房间** + **跨家庭统一列表（行内显示家庭名）**。
- B：家庭广播表 + 已读表（JOIN 多、全部已读重）。
- C：只做当前家庭的通知列表（多家庭用户会漏消息）。
- **推荐理由**：未读数一条 SQL、不推给自己、隐私边界清晰；家庭规模下体积可忽略。

> 拍板后即可派单。若全部接受推荐值，指挥官可直接按 §9 的 WP 顺序开工。

---

## 11. 风险登记与回滚

| # | 风险 | 影响 | 缓解 |
|---|---|---|---|
| R1 | `O2.expectedServeTime` 语义从「整单」变「个人」 | 旧客户端追加时以为是改整单 | 字段仍在、仍可选；新客户端 UI 改叫「我的期望」；服务端只写当前用户行。旧版功能不报错，只是行为更符合直觉 |
| R2 | 迁移在已有数据上执行 | 加列/建表失败 | 全部 `IF NOT EXISTS` + `DO` 块；发布前在影子库连跑两次 |
| R3 | 嵌套 Modal 回归 | iOS 卡死 | 代码 Review 硬规则 + 三餐页只保留一个 Sheet；四端打包验收 |
| R4 | advisory lock 死锁 | 点单/RSVP 卡住 | 只拿一把餐次锁，且在其它行锁之前；事务短 |
| R5 | 通知重复 / 徽标对不上 | 信任损耗 | 删除 5 处手动 +1；WS 只信 `unreadCount`；N1 聚焦重拉 |
| R6 | 通知发错房间 | 隐私泄露 | `emitToUser` 单元测试：B 的 socket 收不到 A 的通知 |
| R7 | `APPROVED` 冻结与用户预期不符 | 用户觉得「我改了怎么没变」 | 文案明确「已开火，时间已锁定」；`E4015` |
| R8 | 大厨 attendance 行影响既有计数 | 人数多算 | `countDiningMembers` 与 `buildSlot` 已对 CHEF 特判；补单测锁定 |

**回滚策略：**
- 代码回滚不影响新表/新列（旧代码不读即无副作用）；`0007` 不回滚，仅停用新入口。
- 通知通道可单独关闭（`NotificationsService.record` 后的 emit/push 可开关），不影响业务写入。

---

## 12. 附录：迁移 SQL 草案（`0007_notifications_and_serve_time.sql`）

```sql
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

CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_dedupe
  ON notifications (recipient_user_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL;

COMMIT;
```

---

## 13. 交接给指挥官（一句话）

> 方案已落盘。建议指挥官先用 §10 的 4 个决策点请用户拍板（推荐值可直接采纳），随后按 `WP-S7 → WP-B10 → WP-M10` 派单；**Claude 建议亲自攻坚 WP-B10 的「O19 自动退菜事务 + advisory lock + 通知用户房间」**，这三处是本轮唯一会翻车的地方；界面与 Mock 由 Pi 并行推进，完成后交 Claude 做交叉 Review。