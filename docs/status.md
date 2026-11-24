# Eatzy（易吃）项目状态总览

> **维护人**：Antigravity（🎖️ 指挥官）
> **最后更新**：2026-11-25

## 1. 当前阶段

- **当前状态**：`✅ v1.7 移动端交互与角色体验闭环（厨房交接移至更多 / 大厨空餐直接定菜 / 3步引导式点单向导 / 食客专属今日三餐滑动看板 + Claude 终审 1 P0 & 7 P1 全量闭环）全部验收放行`
- **交付成果总览**：
  - **架构与设计文档**：`docs/requirements.md`、`docs/01-architecture.md` ~ `docs/05-single-chef-handover-spec.md`、`docs/phase3-review.md`、`docs/retrospective-mvp.md` ✅
  - **共享契约（`@eatzy/shared`）**：20+ 组枚举、38 错误码（新增 `E4010` 同餐同菜重复评价拦截）、三档评价 `ReviewRating`（优/良/中）+ `AUTO_REVIEW_DAYS=15` + `MEAL_CUTOFF_TIMES`（10:30/14:30/21:30）+ 订单按日/区间查询契约 + 完结推送事件字段（**10/10 单测通过**）✅
  - **后端服务（`@eatzy/server`）**：16 表 Drizzle Schema + PG16 `0000_init.sql` ~ `0005_order_ratings_and_notifications.sql` 增量迁移（含 `uq_order_dish_author_rating` 唯一索引与三档评价约束）、15 天未评自动默认好评兜底、完结推送 `order.completed`、O1 默认仅查当天与区间筛选、餐次截止/已完结 `E4001` 拦截（**17 文件 / 318 单测全绿**）✅
  - **移动端 App（`@eatzy/mobile` · Expo SDK 58 / RN 0.88.1 / React 19.3）**：修复新建菜品空白文本节点崩溃、常备调料不计入剩余未买、买菜清单「发给家人买」去重、全局按钮文字防截断（超 2 项收进「更多 ⋯」）、做菜页 Flex 层级防遮挡 + 去除配料打勾与口碑卡、新增 `/orders/history` 餐次记录页、食客电商式三档必评 + 15 天默认好评提醒、完结推送 toast + 本地通知、订单默认仅查今天并支持按日查询、已结束餐次拦截、「我的菜库 / 家人的菜库」强分离、心愿菜做完后弹窗转入大厨菜库（**`tsc` 0 错 + `expo-doctor` 20/20 + Android / iOS / Web 三端真实打包通过**）✅
  - **合规静态页与运维部署**：零外链响应式《隐私政策》《用户协议》（`legal/`）、上架与保活文案（`assets/`）、4GB 腾讯云 + Tailscale + Cloudflare 灰云 8443/443 一键部署套件与 10 项上架前替换清单（`deploy/`）✅

---

## 2. 里程碑进度

| 阶段 | 内容 | 负责 Agent | 状态 | 产物 |
|---|---|---|---|---|
| Phase 0 | 需求勘察、环境摸底与边界对齐 | Antigravity | ✅ 已完成 | [docs/requirements.md](./requirements.md) |
| Phase 1 | 技术选型、页面 IA/原型、DB/API 规范、上架合规与路线图 | Claude（DeepSeek V4 Pro） | ✅ 已完成 | [01-architecture.md](./01-architecture.md) · [02-product-ux-spec.md](./02-product-ux-spec.md) · [03-database-and-api.md](./03-database-and-api.md) · [04-compliance-and-roadmap.md](./04-compliance-and-roadmap.md) |
| Phase 1.5 | 方案初审与用户通俗汇报、拍板确认 | Antigravity + 用户 | ✅ 已拍板 | 5 项推荐方案 + 复用现有 CF 托管域名（内测 ¥0） |
| Phase 2 | 仓库初始化、工程脚手架与 MVP 研发 | Antigravity + Claude + Pi（已停用 Codex） | ✅ 已完成 | 189 单测 + Android/iOS 双端 Hermes 打包 + 4G 部署套件 |
| Phase 3 | 架构师终审、P0/P1 修复与最终验收放行 | Claude（终审）+ Antigravity（修复与放行） | ✅ **已验收放行** | [phase3-review.md](./phase3-review.md) + 4 P0 & 9 P1 全部闭环（**192/192 单测全绿**） |
| Phase 4 | 多 Agent 协作复盘与经验沉淀 | Antigravity | ✅ 已完成 | [retrospective-mvp.md](./retrospective-mvp.md) |
| v1.1-角色重构 | 单厨师制 + 双向交接 + 个人私房菜库 + 严格视角隔离 | Antigravity + Claude + Pi | ✅ **已验收放行** | [05-single-chef-handover-spec.md](./05-single-chef-handover-spec.md) + `@eatzy/shared`（`302e8c5`）+ 后端 252 单测（`2ac9a69`）+ 移动端全套 UI 与 Mock 单机体验全绿（`a73d045`、`c383031` 补齐三端门禁） |
| v1.2-点餐升级 | 模块 2：紧凑点餐首屏 + 家人已点防撞菜 + 几菜一汤盲盒 + 用餐人数/开饭时间/口味标签 + 临时心愿菜 | Antigravity + Claude + Pi | ✅ **已验收放行** | `@eatzy/shared`（`50a839c`，7/7）+ `@eatzy/server`（`391470d`，270/270）+ `@eatzy/mobile`（三端打包全绿） |
| v1.3-厨房与反馈升级 | 模块 3：一键同意开火（O17）+ 买菜清单复制发微信与常备调料切换 + 常亮厨房多路倒计时与出锅进度 + 食客夸菜反馈 | Antigravity + Claude + Pi | ✅ **已验收放行** | `@eatzy/shared`（`8e05a85`，8/8）+ `@eatzy/server`（`ca7d272`，301/301）+ `@eatzy/mobile`（`fa2329e`，三端打包全绿） |
| v1.4-防重与厨房聚焦 | 点餐同餐每菜限选一次（E4009）+ 早中晚餐全链路适配 + 厨房聚焦最近一餐去冗余 + 取消按钮入卡 | Antigravity + Claude + Pi | ✅ **已验收放行** | `@eatzy/shared`（`5478806`，9/9）+ `@eatzy/server`（0004 迁移 + 313/313）+ `@eatzy/mobile`（`expo-doctor` 20/20 + Android / iOS / Web 三端打包全绿） |
| v1.5-13项实测修复与体验升级 | 修复新建菜品崩溃 + 常备调料不计未买 + 买菜分享去重 + 按钮全显 + 做菜页防遮挡/去打勾/去口碑 + 餐次记录 + 三档必评与15天默认好评 + 完结推送 + 按日查单 + 餐次截止拦截 + 我的/家人菜库分离 + 心愿菜做完转大厨菜库 | Antigravity + Claude + Pi（后半段指挥官接棒闭环） | ✅ **已验收放行** | `@eatzy/shared`（`5a12e88`，10/10）+ `@eatzy/server`（`e65684d`，0005 迁移 + 318/318）+ `@eatzy/mobile`（`5794695`，`expo-doctor` 20/20 + 三端打包全绿） |
| v1.6-交互滑动与动效精修 | 大胶囊跟手滑块 + 左右滑动切换卡片（厨房早中晚 / 菜库我的与家人 / 烹饪模式切菜）+ 日历单日/区间查询（去昨天）+ 菜库纯详情页去待选 + 点「+」抛物线飞入购物车与弹窗过渡动效 + 底部 TabBar 零点击动画 | Antigravity | ✅ **已验收放行** | `@eatzy/mobile`（`032af34`，`SegmentedCapsule` + `DateRangeFilterBar` + 三端门禁全绿） |
| v1.7-厨房/点单/三餐看板升级 | 厨房交接移至「更多 ⋯」释放首屏 + 大厨空餐次直接定菜建单 + 食客 3 步引导式提交点单向导 + 食客专属「今日三餐」左右滑动看板 + Claude 审查 1 P0 & 7 P1 全量闭环 | Antigravity + Pi + Claude | ✅ **已验收放行** | `@eatzy/mobile`（`OrderCheckoutWizard` + `kitchen.tsx` / `diner.tsx` / `orders.tsx` + `SegmentedCapsule` Web/原生防抖同步，三端门禁 `tsc` / `expo-doctor` 20/20 / Web·iOS·Android 打包全绿） |
| Phase 5 | 腾讯云 4G 实机部署、真机联调与 APK 分发 | 用户 + Antigravity | ⏳ 待启动 | 尚未部署至服务器，待本轮体验优化完成后部署 |

---

## 3. 关键决策记录（已确认）

1. **发布与用户规模**：个人开发者起步，先家庭内部使用（< 10 人），后续开放通用多家庭使用。
2. **双端分发策略**：一套代码兼容 iOS + Android；内测期先安卓 APK + 自家 Wi-Fi 免费 Expo Go 验证（¥0），满意后再购 $99/年 Apple 开发者账号推 TestFlight / App Store。
3. **部署与网络约束**：中国大陆无梯子直连；充分利用用户现有的 **腾讯云 4GB 内存服务器**（Tailscale 私网运维 + 公网仅暴露 HTTPS）；复用现有 **Cloudflare 托管域名**，内测期走 **灰云直连 + 8443 + CF DNS-01 免费证书**（¥0），正式上架国区前再办个人 ICP + App 备案切回 443。
4. **登录与成本策略**：MVP 采用 **邮箱/账号密码（注册即用，上架前再补验证码）+ Sign in with Apple**，预留手机号/微信扩展；菜品支持实拍随手传自动转 WebP。
5. **安卓离线提醒预期**：已确认内测期接受「前台 WebSocket 毫秒级提醒 + 后台定时轮询 + 自启动指引」，正式上架后再接厂商推送。
6. **团队人员调整（2026-11-23）**：按用户要求永久停止 **Codex** 参与本项目（因易陷入死循环），团队调整为 **Antigravity + Claude + Pi** 三人协作，已同步更新 `.agents/AGENTS.md`。

---

## 4. 任务派发追踪

| 任务单 | 负责 Agent | 目标 | 状态 | 备注 |
|---|---|---|---|---|
| T-001 | Claude（架构师 · Opus 5.5） | 产出 `docs/01-architecture.md` ~ `docs/04-compliance-and-roadmap.md` | ❌ 限流失败 | `Claude API rate limit`（Usage limit reached）；见 [T-001 Eatzy 阶段一：架构选型、原型、DB/API与合规方案](t3-thread://v2/02a5e0b5-8d49-4e4d-a832-ad24a804ca3b/thread:delegated-task:command%3Amcp%3A7078d537-628a-40e6-b8b4-0788beb8b139%3Adelegate-task%3Aeatzy-phase1-claude-arch-v1) |
| T-001B | Claude（架构师 · DeepSeek V4 Pro） | 产出 `docs/01-architecture.md` ~ `docs/04-compliance-and-roadmap.md` | ✅ 已完成 | 4 份文档全部落盘并通过指挥官初审（已修补部分唯一索引、心愿菜计数、上传方法等 5 处细节）；见 [T-001B Eatzy 阶段一：架构选型、原型、DB/API与合规方案](t3-thread://v2/02a5e0b5-8d49-4e4d-a832-ad24a804ca3b/thread:delegated-task:command%3Amcp%3A7078d537-628a-40e6-b8b4-0788beb8b139%3Adelegate-task%3Aeatzy-phase1-claude-arch-v2) |
| T-002 | ~~Codex~~ | `WP-0` Monorepo 骨架 + `WP-1` `@eatzy/shared` 全栈共享契约 | 🚫 已取消 | 已应用户要求取消任务并永久停用 Codex，工作区无脏文件残留；见 [T-002 Codex: WP-0 Monorepo 骨架 + WP-1 共享契约 (@eatzy/shared)](t3-thread://v2/02a5e0b5-8d49-4e4d-a832-ad24a804ca3b/thread:delegated-task:command%3Amcp%3A814e22b3-065c-469e-94c1-3a12ff46d8ab%3Adelegate-task%3Aeatzy-wave1-codex-wp0-wp1) |
| T-003 | Pi（并行调度 · DeepSeek V4.1 Flash） | `WP-P9` 隐私政策/用户协议静态页 + 新中式 SVG 插画 + 上架/自启动指引文案 | ✅ 已验收 | `legal/`（2 页零外链响应式合规页）+ `assets/illustrations/`（5 张纯矢量新中式 SVG）+ `assets/store-copy.json` + `assets/android-autostart-guides.json` 验证通过（`f8b06c1`）；见 [T-003 Pi: WP-P9 合规静态页与新中式视觉素材集](t3-thread://v2/02a5e0b5-8d49-4e4d-a832-ad24a804ca3b/thread:delegated-task:command%3Amcp%3A814e22b3-065c-469e-94c1-3a12ff46d8ab%3Adelegate-task%3Aeatzy-wave1-pi-wp-p9) |
| T-002B | Antigravity（指挥官接棒） | `WP-0` Monorepo 骨架 + `WP-1` `@eatzy/shared` 全栈共享契约 | ✅ 已验收 | `pnpm install`/`build`/`typecheck`/`test`（6/6）全部 0 错通过，已提交 `4ee3d27` |
| T-004 | Claude（核心攻坚 · DeepSeek V4.1 Flash） | `WP-C1/C2/C3` 15 表 Schema/SQL 迁移 + 多家庭隔离 Guard + 认证/SiwA/注销 + 家庭邀请码/最后大厨兜底 | ✅ 已验收 | `nest build` / `tsc` / 9 文件 96 用例全绿，已提交；见 [T-004 Claude: 后端核心基座 (WP-C1/C2/C3 DB+隔离Guard+认证注销+家庭管理)](t3-thread://v2/02a5e0b5-8d49-4e4d-a832-ad24a804ca3b/thread:delegated-task:command%3Amcp%3Af5707eff-eef9-4a9b-857d-dcf8cb5a9f89%3Adelegate-task%3Aeatzy-wave2-claude-c1-c2-c3) |
| T-005 | Pi（并行主力 · DeepSeek V4.1 Flash） | `WP-P1/P2/P3` 新中式 Design Token + 组件库 + API/Mock 状态层 + P00/P01/P02 页面 + 动态 Tab 骨架 | ✅ 已验收 | `tsc --noEmit` 与 `--noUnusedLocals/Parameters` 均 0 报错，契约/合并/store 全流程自测通过，已提交；见 [T-005 Pi: 移动端基础与首批页面 (WP-P1/P2/P3 Token+组件库+状态层+引导登录家庭页)](t3-thread://v2/02a5e0b5-8d49-4e4d-a832-ad24a804ca3b/thread:delegated-task:command%3Amcp%3Af5707eff-eef9-4a9b-857d-dcf8cb5a9f89%3Adelegate-task%3Aeatzy-wave2-pi-p1-p2-p3) |
| T-006 | Claude（核心攻坚 · DeepSeek V4.1 Flash） | `WP-C4/C5/C6/C7` 菜品库与 sharp/WebP 上传 + 并发点单状态机 + 食材智能合并算法 + WebSocket 实时层与推送注册 | ✅ 已验收 | `nest build` / `tsc` / **15 文件 184 用例全绿**，`FamilyGuard` 安全顺序已加固，已提交；见 [T-006 Claude: 后端业务引擎完结 (WP-C4菜品上传 + WP-C5并发点单状态机 + WP-C6食材合并算法 + WP-C...](t3-thread://v2/02a5e0b5-8d49-4e4d-a832-ad24a804ca3b/thread:delegated-task:command%3Amcp%3Af5707eff-eef9-4a9b-857d-dcf8cb5a9f89%3Adelegate-task%3Aeatzy-wave3-claude-c4-c5-c6-c7) |
| T-007 | Pi（并行主力 · DeepSeek V4.1 Flash） | `WP-P4~P8` 菜品详情/编辑、盲盒弹窗、买菜清单、大字号常亮厨房模式、复盘、保活指引、30 天注销 + 真接口/WS 双模式接线 | ✅ 已验收 | `tsc` 0 错 + 补齐跨端契约/hoisted/query-string 后 **Android（1281 模块）& iOS（1282 模块）双端真实 Hermes 打包通过**，已提交 `9426320`；见 [T-007 Pi: 移动端全套MVP业务页完结 (WP-P4~P8 详情/盲盒/审批/买菜/厨房模式/菜品编辑/设置注销 + 真接口与WS接线)](t3-thread://v2/02a5e0b5-8d49-4e4d-a832-ad24a804ca3b/thread:delegated-task:command%3Amcp%3Af5707eff-eef9-4a9b-857d-dcf8cb5a9f89%3Adelegate-task%3Aeatzy-wave3-pi-p4-to-p8) |
| T-008 | Antigravity（指挥官） | `WP-C8` 4GB 腾讯云 + Tailscale + Cloudflare 灰云 8443/443 一键部署套件 | ✅ 已完成 | `deploy/` 下 Nginx 内测/正式配置、systemd 600M 护栏、Ubuntu 原生初始化与 Tailscale 一键发布脚本 + 傻瓜手册（`3ff057d`） |
| T-009 | Claude（架构师 · 终审把关） | Phase 3 终审 Code Review（移动端跨端契约、部署脚本安全性、合规静态页） | ✅ 已完成 | 产出 [phase3-review.md](./phase3-review.md)（4 P0 + 9 P1 + 跨端 42 路由/10 WS 事件全对齐确认）；指挥官已全部修复并复验通过（192/192 测试 + 双端打包全绿）；见 [T-009 Claude: Phase 3 终审 Code Review（移动端+部署套件+合规页交叉审查）](t3-thread://v2/02a5e0b5-8d49-4e4d-a832-ad24a804ca3b/thread:delegated-task:command%3Amcp%3Ad044237d-e368-4dad-aaef-8c32f0a1a330%3Adelegate-task%3Aeatzy-phase3-claude-review) |
| T-010 | Claude（架构师 · DeepSeek V4.1 Flash） | v1.1 单厨师制 + 双向交接 + 私房菜库技术设计文档 | ✅ 已验收 | 产出 [05-single-chef-handover-spec.md](./05-single-chef-handover-spec.md)（1162 行，含迁移/状态机/17 条边界），指挥官已完成 WP-S1 `@eatzy/shared`（`302e8c5`）；见 [T-010 Claude: v1.1 单厨师制与双向交接技术方案设计 (docs/05)](t3-thread://v2/02a5e0b5-8d49-4e4d-a832-ad24a804ca3b/thread:delegated-task:command%3Amcp%3A1cd23fa5-b5d4-40c3-8c49-ec0b6216e1cc%3Adelegate-task%3Aeatzy-v11-claude-arch-single-chef) |
| T-011 | Claude（核心攻坚 · DeepSeek V4.1 Flash） | v1.1 后端实现（WP-B1~B4：0001 迁移/交接状态机/私房菜库权限/取消订单） | ✅ 已验收 | `nest build` / `tsc` 0 错，**17 文件 252 单测全绿**；指挥官复核补齐 `DINER_APPLY` 推送文案与 `deploy-via-tailscale.sh` 多迁移循环（`2ac9a69`）；见 [T-011 Claude: v1.1 后端实现 (WP-B1~B4 迁移/单厨师交接状态机/私房菜库权限/取消订单+全量单测)](t3-thread://v2/02a5e0b5-8d49-4e4d-a832-ad24a804ca3b/thread:delegated-task:command%3Amcp%3A1cd23fa5-b5d4-40c3-8c49-ec0b6216e1cc%3Adelegate-task%3Aeatzy-v11-claude-backend-b1-to-b4) |
| T-012 | Pi（移动端主力 · DeepSeek V4.1 Flash） | v1.1 移动端实现（WP-M1~M3：严格角色 Tab/双向交接 UI/私房菜库/大厨加菜取消单/Mock 单机体验） | ✅ 已验收 | `activeViewMode` 归零、`tsc` 0 错、Android & iOS 双端真实 Hermes 打包 + 实时 Metro 开发包均通过；指挥官复核补齐 `DINER_APPLY` 跳转、安全区顶边距与旁观者文案；见 [T-012 Pi: v1.1 移动端实现 (WP-M1~M3 严格角色Tab/双向交接UI/私房菜库/大厨加菜取消单/Mock单机体验)](t3-thread://v2/02a5e0b5-8d49-4e4d-a832-ad24a804ca3b/thread:delegated-task:command%3Amcp%3A1cd23fa5-b5d4-40c3-8c49-ec0b6216e1cc%3Adelegate-task%3Aeatzy-v11-pi-mobile-m1-to-m3) |
| T-013 | Claude（核心攻坚 · DeepSeek V4.1 Flash） | v1.2 后端实现（0002 迁移/用餐人数时间口味并集/纯心愿菜订单/O16 大厨回复心愿菜） | ✅ 已验收 | `nest build` / `tsc` 0 错，**17 文件 270 单测全绿**；指挥官复核加固撤回最后菜品保留心愿菜与心愿菜开火边界（`391470d`）；见 [T-013 Claude: v1.2 后端实现 (0002迁移/用餐人数时间口味合并/临时心愿菜与O16回复+单测)](t3-thread://v2/02a5e0b5-8d49-4e4d-a832-ad24a804ca3b/thread:delegated-task:command%3Amcp%3A1cd23fa5-b5d4-40c3-8c49-ec0b6216e1cc%3Adelegate-task%3Aeatzy-v12-claude-backend-ordering-enhancements) |
| T-014 | Pi（移动端主力 · DeepSeek V4.1 Flash） | v1.2 移动端实现（紧凑首屏/家人已点防撞菜/几菜一汤盲盒/用餐信息与心愿菜闭环） | ✅ 已验收 | 补齐纯心愿单展示、接单锁单开火及 `AnySchema` 类型修复后，`tsc` / `expo-doctor` 20/20 / Android & iOS & Web 三端真实打包全绿；见 [T-014 Pi: v1.2 移动端实现 (紧凑点餐首屏/家人已点防撞菜/几菜一汤盲盒/用餐信息与心愿菜)](t3-thread://v2/02a5e0b5-8d49-4e4d-a832-ad24a804ca3b/thread:delegated-task:command%3Amcp%3A1cd23fa5-b5d4-40c3-8c49-ec0b6216e1cc%3Adelegate-task%3Aeatzy-v12-pi-mobile-ordering-enhancements) |
| T-015 | Claude（核心攻坚 · DeepSeek V4.1 Flash） | v1.3 后端实现（0003 迁移/O17 一键开火/O12 常备调料切换/O14 食客夸菜与快捷标签） | ✅ 已验收 | `nest build` / `tsc` 0 错，**17 文件 301 单测全绿**；核验 `shoppingListSummary` 统计口径、纯心愿单 CAS 回滚及 `myNotes` 隔离；见 [T-015 Claude: v1.3 后端实现 (0003迁移/O17一键同意开火/O12常备调料切换/O14食客夸菜反馈+单测)](t3-thread://v2/02a5e0b5-8d49-4e4d-a832-ad24a804ca3b/thread:delegated-task:command%3Amcp%3A1cd23fa5-b5d4-40c3-8c49-ec0b6216e1cc%3Adelegate-task%3Aeatzy-v13-claude-backend-kitchen-and-feedback) |
| T-016 | Pi（移动端主力 · DeepSeek V4.1 Flash） | v1.3 移动端实现（一键开火/清单发微信与常备切换/厨房多路倒计时/食客夸菜反馈） | ✅ 已验收 | Mock 全契约自测与 `tsc` / `expo-doctor` 20/20 / Android & iOS & Web 三端真实打包全绿；指挥官复核对齐 Mock `O12/O17/O14` 边界；见 [T-016 Pi: v1.3 移动端实现 (一键接单开火/买菜清单复制发微信与常备切换/厨房倒计时与出锅进度/食客夸菜反馈)](t3-thread://v2/02a5e0b5-8d49-4e4d-a832-ad24a804ca3b/thread:delegated-task:command%3Amcp%3A1cd23fa5-b5d4-40c3-8c49-ec0b6216e1cc%3Adelegate-task%3Aeatzy-v13-pi-mobile-kitchen-and-feedback) |
| T-017 | Claude（核心攻坚 · DeepSeek V4.1 Flash） | v1.4 后端实现（0004 同餐单菜部分唯一索引/E4009 防撞菜/早中晚餐推送修复） | ✅ 已验收 | `nest build` / `tsc` 0 错，**17 文件 313 单测全绿**；拆分 `isUniqueSlotConflict` 与 `isUniqueOrderDishConflict` 防止并发撞菜误走槽位回退；见 [T-017 Claude: v1.4 后端实现 (0004同餐菜品唯一约束/E4009防重/早中晚餐文案对齐+单测)](t3-thread://v2/02a5e0b5-8d49-4e4d-a832-ad24a804ca3b/thread:delegated-task:command%3Amcp%3A1b740151-b1d1-4676-ac11-0dbc826f8700%3Adelegate-task%3Aeatzy-v14-claude-backend-single-dish-per-meal) |
| T-018 | Pi（移动端主力 · DeepSeek V4.1 Flash） | v1.4 移动端实现（同餐每菜限选一次/早中晚餐适配/厨房聚焦最近一餐去冗余/取消按钮入卡） | ✅ 已验收 | 已完成全部 9 处改动及三端门禁（末尾上游队列超时未影响产出）；指挥官交叉复核统一详情页开火按钮文案与 `setCartQuantity` 封顶 1；见 [T-018 Pi: v1.4 移动端实现 (同餐每菜限选一次/早中晚餐适配/厨房聚焦最近一餐去冗余/取消按钮入卡)](t3-thread://v2/02a5e0b5-8d49-4e4d-a832-ad24a804ca3b/thread:delegated-task:command%3Amcp%3A1b740151-b1d1-4676-ac11-0dbc826f8700%3Adelegate-task%3Aeatzy-v14-pi-mobile-meal-ux-and-kitchen-focus) |
| T-019 | Claude（核心攻坚 · 上游额度耗尽由指挥官接棒） | v1.5 后端实现（0005 三档评价与 15 天默认好评/完结推送/按日查询/餐次截止拦截+单测） | ✅ 已验收 | 上游 Provider 429 额度耗尽后由指挥官补全 `dishes.service.ts`/`orders.service.ts` 收尾与 5 组新单测，**17 文件 318 单测全绿**；见 [T-019 Claude: v1.5 后端实现 (0005三档评价与15天默认好评/完结推送/按日查询/餐次截止拦截+单测)](t3-thread://v2/02a5e0b5-8d49-4e4d-a832-ad24a804ca3b/thread:delegated-task:command%3Amcp%3A1b740151-b1d1-4676-ac11-0dbc826f8700%3Adelegate-task%3Aeatzy-v15-claude-backend-ratings-cutoff-query-push) |
| T-020 | Pi（移动端主力 · 上游额度耗尽由指挥官接棒） | v1.5 移动端实现（13 项实测反馈与新建菜品崩溃全量修复+三端门禁） | ✅ 已验收 | Pi 完成数据与状态层后遇 429 额度耗尽，指挥官接棒补齐 `loadOrdersByDateRange` 及全部 13 项 UI/路由改造并跑通全栈与三端门禁；见 [T-020 Pi: v1.5 移动端实现 (13项实测反馈与新建菜品崩溃全量修复+三端门禁)](t3-thread://v2/02a5e0b5-8d49-4e4d-a832-ad24a804ca3b/thread:delegated-task:command%3Amcp%3A1b740151-b1d1-4676-ac11-0dbc826f8700%3Adelegate-task%3Aeatzy-v15-pi-mobile-13-ux-and-bugfixes) |
| T-021 | Pi（移动端主力 · DeepSeek V4.1 Flash） | v1.7 移动端交互升级（厨房交接移位/大厨空餐直接定菜/3 步引导式点单向导/食客今日三餐滑动看板 + 审查 P0/P1 返工） | ✅ 已验收 | 首轮落地与按 Claude 审查返工修复 1 P0 + 7 P1 全部闭环，`pnpm verify:mobile` 三端打包 `EXIT=0`；见 [T-021 Pi: v1.7 移动端交互升级 (厨房交接移位/大厨空餐直接定菜/逐步引导式点单向导/食客今日三餐滑动看板)](t3-thread://v2/02a5e0b5-8d49-4e4d-a832-ad24a804ca3b/thread:delegated-task:command%3Amcp%3Ad238b308-4877-4090-9506-1fb586822929%3Adelegate-task%3Aeatzy-v17-pi-mobile-kitchen-diner-wizard-and-board) |
| T-022 | Claude（架构师 · 终审把关） | v1.6 + v1.7 移动端交互与手势架构 Code Review | ✅ 已闭环 | 精准揪出 Web 滑动未提交 P0-1 及 7 项 P1（胶囊动画抵消、草稿重置/清空、Web Tab `href`、截单引导、Android 键盘、心愿防重），均已打回 Pi 修复并复验通过；见 [T-022 Claude: v1.6 + v1.7 移动端交互与手势架构 Code Review 把关](t3-thread://v2/02a5e0b5-8d49-4e4d-a832-ad24a804ca3b/thread:delegated-task:command%3Amcp%3Ad238b308-4877-4090-9506-1fb586822929%3Adelegate-task%3Aeatzy-v16-v17-claude-code-review) |
