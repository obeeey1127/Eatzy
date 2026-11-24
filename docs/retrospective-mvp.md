# Eatzy（易吃）MVP 多 Agent 协作复盘与经验沉淀

> **沉淀时间**：2026-11-24
> **复盘基线**：`main @ 8288d00`（Phase 0 ~ Phase 3 全流程闭环，192/192 单测 + 双端真实 Hermes 打包通过）
> **参与团队**：Antigravity（🎖️ 指挥官/闸门与集成）· Claude（🧠 架构师/后端核心/终审）· Pi（🧭 移动端与合规资产主力）· ~~Codex（已停用）~~

---

## 一、本次多 Agent 协作实绩回放

| 阶段 | 执行角色 | 关键产物 | 实测结果 |
|---|---|---|---|
| Phase 0 需求对齐 | Antigravity + 用户 | `docs/requirements.md` | 仅用 2 轮精准问答挖出关键约束（4G 腾讯云 + Tailscale + CF 域名），内测新增成本降至 **¥0** |
| Phase 1 架构与原型 | Claude（DeepSeek V4 Pro） | `docs/01~04-*.md` | 指挥官初审直接修正 5 处细节（部分唯一索引、心愿菜计数等），随后用大白话+交互原型获用户一键拍板 |
| Phase 2 Wave 1 闸门 | Pi（`WP-P9`）+ Antigravity（接棒 `WP-0/1`） | `legal/`、`assets/`、`packages/shared`、双端骨架 | Codex 死循环 50 分钟无产出后立即止损移出；指挥官接棒 10 分钟打通全仓依赖/编译/契约 |
| Phase 2 Wave 2–3 并行 | Claude（`apps/server/`）∥ Pi（`apps/mobile/`）∥ Antigravity（`deploy/`） | 15 表 + 42 路由 + WS + 33 页新中式 App + 部署套件 | 零合并冲突；单测 189/189，补齐 `hoisted` 与 `query-string` 后 Android/iOS 真实 Hermes 打包 0 错 |
| Phase 3 终审与修复 | Claude（只读 Review）→ Antigravity（集中修复） | `docs/phase3-review.md` + `8288d00` | 揪出 4 个 P0 与 9 个 P1（全在“接缝”而非语法），1 轮修净并新增回归测试至 **192/192 全绿** |

---

## 二、7 条可复用到下个项目的硬核经验

### 1. 契约先行（Contract-First）是跨 Agent 真并行的唯一前提
- **做法**：在写任何业务页面或接口前，先把 `packages/shared`（枚举、错误码、REST 路径、Zod 请求/响应 Schema、WS 事件 payload）固化并跑通编译与单测。
- **收益**：Claude 写后端、Pi 写移动端（含 Mock Transport）完全背靠背并行了两轮；终审逐条核对 42 条路由 + 10 个 WS 事件，**核心契约结构 0 错配**，仅 3 处小习惯差异在联调核对中快速修平。
- **反模式警戒**：如果未固化 shared 契约就直接双线开工，前端 mock 字段和后端 DTO 必然漂移，后期返工成本极高。

### 2. 「目录硬隔离 + 单一提交权」彻底消灭多 Agent 冲突
- **硬规则**：
  - 每次并行派单必须指定**互不重叠的目录写权限**（如 Claude 只写 `apps/server/`，Pi 只写 `apps/mobile/` 或 `legal/`+`assets/`，指挥官写 `deploy/` 与 `docs/status.md`）。
  - 子 Agent **禁止执行 `git commit`**、**禁止修改根 `package.json` / `pnpm-lock.yaml`**，由指挥官验收后按子目录精确 `git add <subdir>/` 分批提交。
- **收益**：全项目 9 次原子提交，**0 次 Git 冲突、0 次锁文件踩踏**。

### 3. 角色与模型适配：用对人 + 及时止损
- **实证分工最优解（三人阵型）**：
  - **Antigravity（指挥官）**：需求边界对齐、关键路径闸门（Monorepo 骨架 + `@eatzy/shared`）、跨端集成修缝、集中修复 Review 小项、维护 `docs/status.md` 与 Git 提交。
  - **Claude（架构师 + 高风险核心 + 终审）**：前期方案设计、后端高风险并发/安全模块（多家庭隔离 Guard、CAS 锁单状态机、中式单位合并引擎）、以及对非自己编写代码做冷酷的 Phase 3 终审。
  - **Pi（主力并行交付）**：前端全套 UI 组件与页面、静态合规页、矢量插画与结构化文案——产出又快又稳，还会主动跑 CDP 响应量测和脚本断言。
- **止损纪律**：发现某个 Agent 长时间卡死/无文件落地（如 Codex），立刻 `task_cancel` 止损、核查无脏文件、更新 `.agents/AGENTS.md` 固化人员调整，不再反复重试浪费时间。

### 4. 「单测全绿 ≠ 上线能跑」：终审必须专盯四类“接缝”
Phase 2 结束时 189 条单测全绿、双端打包全通，但 Claude 的 Phase 3 终审依然挖出了 4 个上线必炸的 P0 和 9 个 P1——**它们全部不在单个模块内部，而在模块之间的接缝处**：
1. **配置接缝**：代码读 `UPLOAD_PUBLIC_BASE_URL`，文档写 `PUBLIC_BASE_URL` 且缺 `/uploads` 后缀 → 真机裂图 + 头像 400。
2. **生命周期接缝**：写了 `AccountPurgeService.purgeDueAccounts()` 且单测全过，但生产进程和 cron 没人调用它。
3. **运维权限接缝**：`setup` 用 `root` 建 `/opt/eatzy`、`server.env` 设为 `600 eatzy:eatzy`，但 `deploy` 脚本以 `ubuntu` 执行 `rsync` 与 `source` → 首次部署必死锁。
4. **合规/角色接缝**：食客改头像误复用大厨专属上传口（403）；Apple-only 用户被前端必填密码框卡死注销；隐私政策文字承诺（「备份加密/7天」「账号无法再登录」「菜品照片随注销删除」）与代码/脚本实现不一致。
- **沉淀为 Checklist**：以后每个项目的 Phase 3 Review，必查 **① 环境变量表 vs 代码读取点 ② 定时/批处理调度接线 ③ 部署脚本执行用户 vs 文件属主/sudoers ④ 隐私政策/文案承诺 vs 代码真实行为**。

### 5. 移动端验收不能只信 `tsc`，必须跑「`expo-doctor` + 三端全量打包」硬门禁
- **坑点 1（SDK 52 初版）**：`apps/mobile` 的 `tsc --noEmit` 一路 0 报错，但跑 `npx expo export --platform android` 时暴露 pnpm v11 `nodeLinker: hoisted` 与 `query-string` 缺失。
- **坑点 2（SDK 58 升级两次翻车复盘）**：
  1. **只改 `package.json` 没跑 `expo-doctor`**：pnpm 锁文件沿用了旧版 `@expo/metro-runtime@4.0.1`（及自动装偏 `react-dom@16.6.0`、`reanimated@4.8.0`、`worklets@0.14.0`），静态打包通过但真机运行时因 RN 0.88 `getDevServer` 改 ESM 报 `object is not a function`；
  2. **只测了 Android + iOS 漏测 Web**：`expo start` 默认同时暴露 Web（`localhost:8081`），未装 `react-native-web` 导致打开网页或按 `w` 立刻报 `Unable to resolve "react-native-web/dist/index"`。
- **沉淀铁律（已固化为根目录 `pnpm verify:mobile`）**：以后任何移动端依赖变更或版本交付，**必须全量跑通 `pnpm verify:mobile`** = `tsc` + `npx expo install --check`（0 过期）+ `npx expo-doctor`（20/20 全绿）+ `npx expo export --platform all`（Android + iOS + Web 三端同过），缺一不可。

### 6. 断点续传友好：一切状态落盘到 `docs/status.md` + 原子提交
- 本次开发历经多次网络断开、模型限流（Opus 5.5）与服务端重启，之所以每次都能 10 秒无缝接着干、完全不丢进度，靠的是两条铁律：
  1. 每次模型不可用/限流时绝不静默乱切，透明汇报并记录决策；
  2. 每完成一个小波次立刻把验证结果、提交哈希与任务链接写进 `docs/status.md` 并做一次干净 Git commit。

### 7. 需求对齐“只问改架构的题” + 大白话交付关口
- 不问无关紧要的细节，只问决定技术路线的硬约束（用户规模、国内无梯子直连、已有硬件、分发渠道、成本预期），因此提前发现了用户的「4GB 腾讯云 + Tailscale + Cloudflare 域名」，直接避免引入国内直连卡顿的海外 BaaS 与多余云费用。
- 方案评审关口用「大白话结论 + 交互式原型预览 + 明确推荐默认值的 5 项拍板表」呈现，极大降低决策心智负担。

---

## 三、下一步建议模板（面向 Eatzy 上线与后续 V2）

1. **当前所处位置**：代码、单测、双端打包、合规页与部署脚本**全部已在本地仓库就绪**，**尚未实际部署到腾讯云 4GB 服务器**。
2. **上线推荐顺序**：
   - 先本机 `pnpm dev:mobile` 用手机 Expo Go（Mock 模式）花 3 分钟走一遍界面体验，确认交互顺手；
   - 再执行腾讯云 4GB 首次初始化 + Cloudflare 灰云 8443 证书 + Tailscale 一键发布；
   - 跑通真实联调（重点过 `docs/phase3-review.md` §8 的 7 条真机复验）→ 云端打安卓 APK 发家人试用；
   - 家人用顺手后，启动 V2（AI 菜谱解析、常备调料库、投票与转正）及国区 App Store 正式上架（按 `deploy/README.md` §4 的 10 项替换清单逐项打勾）。
