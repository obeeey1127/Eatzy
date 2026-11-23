# Eatzy（易吃）项目状态总览

> **维护人**：Antigravity（🎖️ 指挥官）
> **最后更新**：2026-11-23

## 1. 当前阶段

- **当前状态**：`Phase 2 - MVP 全功能冲刺（Wave 3 后端 + 移动端双线完结中）`
- **当前进展**：
  - **Wave 1（已验收提交）**：`WP-P9` 合规页/素材（`f8b06c1`）+ `WP-0/WP-1` Monorepo 骨架与 `@eatzy/shared` 契约（`4ee3d27`）✅
  - **Wave 2（已验收提交）**：
    - `T-004` Claude（`WP-C1/C2/C3`）：15 表 Schema/SQL 迁移 + 多家庭隔离 Guard + 认证/SiwA/注销 + 家庭与最后大厨兜底（96 用例全绿，`06723d4`）✅
    - `T-005` Pi（`WP-P1/P2/P3`）：新中式 Design Token + 15 个通用组件与纯矢量 SVG + API/Mock 状态层 + 引导/登录/家庭页/动态 Tab（0 报错，`7301a71`）✅
  - **Wave 3（双线冲刺 MVP 全功能，零文件冲突）**：
    - **Claude（`apps/server/`）**：`T-006`（`WP-C4/C5/C6/C7`）菜品上传 + 并发点单状态机 + 食材合并算法 + WebSocket 实时层 🔄
    - **Pi（`apps/mobile/`）**：`T-007`（`WP-P4~P8`）全套业务子页（菜品详情/编辑、盲盒、买菜、大字号常亮厨房模式、复盘、保活指引、30 天注销）+ 真实 API/WS 双模式接线 🔄

---

## 2. 里程碑进度

| 阶段 | 内容 | 负责 Agent | 状态 | 产物 |
|---|---|---|---|---|
| Phase 0 | 需求勘察、环境摸底与边界对齐 | Antigravity | ✅ 已完成 | [docs/requirements.md](./requirements.md) |
| Phase 1 | 技术选型、页面 IA/原型、DB/API 规范、上架合规与路线图 | Claude（DeepSeek V4 Pro） | ✅ 已完成（指挥官初审修正 5 处细节后放行） | [01-architecture.md](./01-architecture.md) · [02-product-ux-spec.md](./02-product-ux-spec.md) · [03-database-and-api.md](./03-database-and-api.md) · [04-compliance-and-roadmap.md](./04-compliance-and-roadmap.md) |
| Phase 1.5 | 方案初审与用户通俗汇报、拍板确认 | Antigravity + 用户 | ✅ 已拍板 | 按全部 5 项推荐方案开工 + 复用现有 CF 托管域名（内测 ¥0） |
| Phase 2 | 仓库初始化、工程脚手架与 MVP 研发 | Antigravity + Claude + Pi（已停用 Codex） | 🔄 进行中（Wave 3 冲刺完结） | Wave 1 & Wave 2 全部提交；Wave 3 双线收官中 |
| Phase 3 | 架构与代码审查、部署脚本与整体验收 | Claude（审查）+ Antigravity（交叉验收） | ⏳ 待开始 | 评审报告 + 4G 腾讯云部署套件 + MVP 交付 |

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
| T-007 | Pi（并行主力 · DeepSeek V4.1 Flash） | `WP-P4~P8` 菜品详情/编辑、盲盒弹窗、买菜清单、大字号常亮厨房模式、复盘、保活指引、30 天注销 + 真接口/WS 双模式接线 | 🔄 进行中 | Wave 3 移动端全套业务页完结（仅写 `apps/mobile/`）；见 [T-007 Pi: 移动端全套MVP业务页完结 (WP-P4~P8 详情/盲盒/审批/买菜/厨房模式/菜品编辑/设置注销 + 真接口与WS接线)](t3-thread://v2/02a5e0b5-8d49-4e4d-a832-ad24a804ca3b/thread:delegated-task:command%3Amcp%3Af5707eff-eef9-4a9b-857d-dcf8cb5a9f89%3Adelegate-task%3Aeatzy-wave3-pi-p4-to-p8) |
| T-008 | Antigravity（指挥官） | `WP-C8` 4GB 腾讯云 + Tailscale + Cloudflare 灰云 8443/443 一键部署套件 | ✅ 已完成 | `deploy/` 下 Nginx 内测/正式配置、systemd 600M 护栏、Ubuntu 原生初始化与 Tailscale 一键发布脚本 + 傻瓜手册 |
