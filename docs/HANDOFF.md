# Eatzy（易吃）跨工具交接文档（Orca 接续指南）

> **生成时间**：2026-11-28
>
> **当前分支**：`main`（基线 `1436f2d`，当前工作区含 **v3.0 Hallmark 全量视觉重塑 + 第一批工程收口** 未提交改动，待 `审核 bot` 独立终审 PASS 后执行本地 v3.0 里程碑提交）
>
> **适用对象**：在 **Orca** 中接手本仓库继续开发的 Agent（Claude / Pi 等）

---

## 1. 一句话现状

**Eatzy（易吃）** 是一个家庭内部点餐、智能买菜清单、厨房烹饪倒计时与个人私房菜库 Monorepo（`@eatzy/shared` + NestJS/Drizzle/PG16 `@eatzy/server` + Expo SDK 58/RN 0.88 `@eatzy/mobile`）。

截至当前 `main` 工作区：
- **MVP + v1.1 ~ v2.4（Wave A + Wave B）全部已开发、经 Claude 双轮只读 Code Review（0 P0 / 0 P1）并验收放行**；
- **v3.0 Hallmark 全量视觉重塑 + 第一批工程收口冲刺（P0-1~4 + P1-1 + P1-3）已落地并通过全栈验证**（待 `审核 bot` 独立终审 PASS 后提交）；
- **Phase 5（腾讯云 4GB 实机部署、真机联调与 APK 分发）**：按用户要求**暂未上线真机**，部署套件已就绪在 `deploy/`，随时可启动。

---

## 2. 接手必读文档（按优先级）

1. **团队协作章程**：`.agents/AGENTS.md`（⚠️ 注意：本仓规则文件位于 `.agents/AGENTS.md`，根目录下暂无 `AGENTS.md` / `CLAUDE.md`）
2. **v3.0 新中式设计系统规范**：`DESIGN.md`（根目录，定义 `#F4EFE4` 宣纸色板、端方印章几何、字号阶梯、图标与无 Emoji 规范）
3. **项目全量状态与历史追踪**：`docs/status.md`
4. **最新一期全栈技术方案（v2.4）**：`docs/07-v24-family-enhancements.md`
5. **历史核心设计文档**：
   - `docs/01-architecture.md`（总体架构与 4GB 部署约束）
   - `docs/02-product-ux-spec.md`（新中式设计规范与 IA）
   - `docs/03-database-and-api.md`（数据库与 REST/WS 契约）
   - `docs/04-compliance-and-roadmap.md`（合规、内测与路线图）
   - `docs/05-single-chef-handover-spec.md`（单厨师制与双向交接）
   - `docs/06-v20-dining-coordination-and-inbox.md`（多人开饭时间、改不回退菜事务与站内通知中心）

---

## 3. 不可违背的硬约束与避坑清单

1. **严禁启用 Codex**：按用户要求自 2026-11-23 起永久停用 Codex（易陷入死循环），任何任务不得派发给 Codex。
2. **严守 v3.0 Hallmark 设计系统红线（`DESIGN.md` & `src/theme/tokens.ts`）**：
   - 严禁在 `tokens.ts` 之外硬编码十六进制或 `rgba(...)` 色值；
   - 严禁在移动端 UI 或运行时 Toast/通知文案中使用 Unicode Emoji，图标一律使用 `lucide-react-native`；
   - 严禁在新代码中裸调 `Alert.alert`（Web 端为空实现），所有二次确认一律走 `apps/mobile/src/services/confirm.ts`（`confirmAction` / `confirmDestructive`）；本批 P0-3 已迁移全局 `HandoverBanner.tsx`，其余 6 个历史页面（`settings/account.tsx`、`settings/about.tsx`、`dish/edit.tsx`、`family/invite.tsx`、`family/members.tsx`、`kitchen/cook/[orderId].tsx`）的既有 `Alert.alert` 纳入第二批收口清单。
3. **移动端单 Modal 规则（iOS UIKit 限制）**：
   - 严禁嵌套 `<Modal>` / `<BottomSheet>`；
   - 严禁在同一 React tick 关闭 Modal A 并打开 Modal B；
   - 多阶段弹窗必须使用**单个 `<BottomSheet>` 内的视图步骤机**（参考 `apps/mobile/src/components/MealOrderSheet.tsx` 与 `apps/mobile/app/kitchen/cook/[orderId].tsx` 的 `WISHES → DONE_PROMPT → PHOTO`）。
4. **严禁裸导入 `expo-notifications`**：
   - 必须通过 `apps/mobile/src/services/notifications-safe.ts` 访问；
   - 原因：未安装 `ExpoApplication` 原生模块时，Metro 的 `guardedLoadModule` 会直接抛出无法捕获的 RedBox，必须先经 `requireOptionalNativeModule` 探活全量原生模块。
5. **移动端触控热区 ≥ 44pt**：
   - 必须使用真实的 `minHeight: 44`（紧凑视觉元素采用「外层 `Pressable` `minHeight: 44` + 内层紧凑 `View`」），并保证父容器不通过 `overflow: 'hidden'` 裁切高度（React Native 会把 `hitSlop` 裁切在父容器边界内）。
6. **隐私与数据安全红线**：
   - 禁止任何形式持久化、打日志或向客户端回传裸 IP（`RegionService` 仅离线 `ip2region-ts` 解析城市名）；
   - 禁止打印成员忌口备注日志；
   - 账号注销/清理（purge）必须清空 `last_region`、`dietary_*`，并对 `meal_photos` 做引用计数物理文件删除与菜品封面清理。
7. **移动端验证避坑（不要直接跑 `pnpm verify:mobile`）**：
   - `pnpm verify:mobile` 内含 `npx expo install --check`，遇到上游 Expo 小版本更新会在交互式终端卡住；
   - 请改用下方的非交互式三端导出命令。

---

## 4. 近期版本交付快照（v2.3 ~ v3.0）

- **v2.3**（`ed36b82` / `adb85fd` / `656f2c2`）：
  - 当前食客本餐已点菜后不再展示「本餐回家吃饭吗」询问区（带 `myStatus !== 'NOT_DINING'` 守卫防 LOCKED 死锁）；
  - 记录页移除底部「今天」胶囊与弹窗「回到今天」；
  - 后端离线 IP 解析城市（`ip2region-ts@2.0.1` `newWithFileOnly` 约 4MB 内存 + 三层私网/CGNAT 防误杀 + `0009` 迁移），异地禁选「不回家」（`E4017`），连续 ≥ 7 天长期异地不计常住，常住人数决定点菜上限（`E4016`，团聚 +1，心愿菜不占名额）；
  - 我的菜库横向滚动新中式分类胶囊条重设计。
- **v2.3.1**（`22226e5` / `d38e093`）：
  - `MealOrderSheet` 点 `+` 直出口味卡，关闭子视图退回菜单保草稿；
  - 移除三餐卡片无意义 `⋯`；顶部「本餐 N 人回家」条去括号人名且支持点击内联展开完整名单；
  - 新增 `notifications-safe.ts` + 完结/离场清理计时器，根治多倒计时点击完成出餐时的 `ExpoApplication` 红屏。
- **v2.4 Wave A**（`784af07` / `99870af` / `6de6152`）：
  - 单餐次/全天外出聚餐（`O22–O25`、两阶段 `E4020` 确认取消未开火单、三餐隐藏点菜/RSVP、写入记录页支持餐后补记、撤销保留访客数）；
  - 大厨「今日有客 +N 人」临时调上限与人数同步；
  - 大厨「今日推荐 / 清冰箱」零定时任务按上海午夜自然失效并置顶（`D8`）；
  - 成员常驻忌口档案与厨房/做菜页聚合提示条（`A11`）；
  - 记录页「照这顿点」再来一顿（6 步过滤 + 自动打开菜单）；
  - 买菜清单「顺路带菜」与弱网离线打勾同步队列（AsyncStorage 持久化、互斥锁、0ms 首轮发送 + 指数退避、快照匹配出队、终态错误丢弃、WS 本地优先）。
- **v2.4 Wave B**（`18d394c` / `ef0147a`）：
  - 出锅实拍打卡与家庭餐桌日记相册（`O26–O29`、`0011_v24_meal_photos.sql`、sharp/WebP 内容寻址存储、单餐 6 张上限、幂等上传、一键设为菜品封面、防裂图占位、注销孤儿清理）；
  - `cook/[orderId].tsx` 单 `BottomSheet` 步骤机、`history.tsx` & `kitchen.tsx` 实拍条与相册浮层、`postMultipart` 401 刷新 + 30s 超时、Mock 完整闭环。
- **v3.0 Hallmark 全量重塑 + 第一批工程收口**（待 `审核 bot` 终审 PASS 后提交，基线 `1436f2d`）：
  - 新中式「宣纸餐账」全量视觉升级（`DESIGN.md` + `tokens.ts` `#F4EFE4` 宣纸底色/`#FBF8F1` 卡片/`#EAE2D2` 凹槽/`#B53824` 朱砂红，全部 27 条路由与 38+ 组件统一重构；`kitchen.tsx`「餐次计划」收进 `headerRight`、`MealAttendancePanel` 与 `ServeTimePlanBar` 融合为共享凹槽简报）；
  - 第一批收口冲刺：`OfflineBanner` 接入安全区与 `WifiOff` 图标、`HandoverBanner` 迁移至跨端 `confirmAction` 并补防重入锁、根布局 `app/_layout.tsx` 导出独立 `ErrorBoundary`、`api-client.ts` JSON 请求增加默认 15s `AbortController` 超时、`ToastHost` 上移至顶部安全区下方悬浮并清零全部运行时 Emoji、交互控件补齐真实 `minHeight: 44` 热区、`app.json` 原生背景色对齐 `#F4EFE4`。

---

## 5. 目录结构与验证基线

### 仓库结构
- `packages/shared/`：`@eatzy/shared`（枚举、错误码、路由常量、WS 事件、纯规则计算）
- `apps/server/`：`@eatzy/server`（NestJS + Drizzle + PG16 迁移 `drizzle/0000`~`0011`，内存与 PG 双仓储）
- `apps/mobile/`：`@eatzy/mobile`（Expo Router + Zustand + Mock/真接口双模式）
- `legal/`：零外链响应式《隐私政策》《用户协议》
- `deploy/`：4GB 腾讯云 + Tailscale + Cloudflare 灰云 8443/443 一键部署套件

### 验证命令与当前绿灯基线

```bash
# 1. 共享契约（当前基线：2 文件 / 22 测试全绿）
pnpm --filter @eatzy/shared test && pnpm --filter @eatzy/shared typecheck

# 2. 后端服务（当前基线：23 文件 / 439 测试全绿）
pnpm --filter @eatzy/server test && pnpm --filter @eatzy/server typecheck && pnpm --filter @eatzy/server build

# 3. 移动端（避开交互式 expo install --check，当前基线：tsc 0 错 + Web/Android/iOS 三端导出通过）
git diff --check \
  && pnpm --filter @eatzy/mobile typecheck \
  && (cd apps/mobile && npx expo export --platform all --output-dir /tmp/eatzy-verify-all) \
  && rm -rf /tmp/eatzy-verify-all
```

---

## 6. 后续可选推进方向

1. **本地继续体验与打磨**：启动移动端（`pnpm --filter @eatzy/mobile start`）或后端本地联调，按实测反馈迭代 v2.4.1 / v2.5。
2. **启动 Phase 5 实机部署**：当用户决定上线真机时，按 `deploy/` 手册部署到 4GB 腾讯云 Ubuntu + PG16（跑完 `0000`~`0011` 迁移）并做真机冒烟与安卓内测 APK 构建。

---

## 7. 深度溯源（可选）

若需查阅切换到 Orca 之前在 T3 Code 中的完整讨论与委派历史，本机原始记录位于：
`/Users/obeeey/.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/9b494273-606d-4cd3-822e-43d9b4f5354e/.system_generated/logs/transcript.jsonl`
