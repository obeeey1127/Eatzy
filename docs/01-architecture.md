# 01 · 技术架构选型与部署方案

> **文档负责人**：Claude（🧠 架构师）
> **状态**：v1.0（待指挥官与用户确认）
> **输入**：[requirements.md](requirements.md)（需求基线 v1.0）、[需求.md](../需求.md)、品牌 logo 实物图
> **关联文档**：[02-product-ux-spec.md](02-product-ux-spec.md) · [03-database-and-api.md](03-database-and-api.md) · [04-compliance-and-roadmap.md](04-compliance-and-roadmap.md)

---

## 0. 结论速览（TL;DR）

| 决策项 | **定型结论** | 一句话理由 |
|---|---|---|
| 客户端 | **React Native + Expo（TypeScript）** | 唯一能让「无 Xcode / 无 Flutter / 无 CocoaPods 的 Mac」零本地环境完成 iOS+Android 双端开发与云打包的方案 |
| 后端 | **Node.js 22 LTS + NestJS** | 约定式框架，多 Agent 协作下结构清晰、-family 隔离可集中在 Guard 层强制执行；与客户端同语言，类型可共享 |
| ORM / 数据库 | **Drizzle ORM + PostgreSQL 16**（本机 brew 原生安装，服务器 apt 原生安装，**不用 Docker**） | 轻量、类型安全；PG 单机足以支撑家庭→大众规模；避开本机无 Docker 的约束 |
| 图片 | 客户端选图压缩 + 服务端 **sharp** 转 WebP，落服务器磁盘，Nginx 直出 | 零新增费用，延迟极低；预留迁移腾讯云 COS 的接口 |
| HTTPS | **Nginx + Let's Encrypt 证书**，内测期走 **8443 端口 + DNS-01 签证书**（绕开未备案域名 80/443 封锁），正式期迁 443 | 大陆服务器未备案域名会被运营商/云厂商拦截 80/443，这是国内自托管最容易被忽略的坑 |
| 实时通信 | **WebSocket（socket.io），与 API 同进程** | 免费零依赖，食客点单/大厨审批实时可见 |
| 离线推送 | iOS：**APNs 直连**（国内直连稳定）；Android：应用内 WS + WorkManager 轮询的**免费分层方案**，诚实说明局限，预留厂商通道升级路径 | 无 GMS 的 APK 无法用 FCM；国内免费离线推送没有完美解，方案必须诚实分层 |
| 认证 | **邮箱+密码（Argon2id）+ Sign in with Apple**，JWT 双 Token；预留手机号/微信扩展位 | 零短信成本，满足 iOS 4.8 条款 |
| 运维通道 | **Tailscale 隧道 = 唯一运维入口**（SSH / pg / 日志），公网仅暴露 HTTPS | 公网 0 运维端口，防火墙白名单极简 |
| Monorepo | **pnpm workspace**：`apps/server` + `apps/mobile` + `packages/shared` | 恰好复用本机已有的 Node v25 / pnpm 11.6，类型跨端共享 |

> 💡 **总成本**：内测期新增成本 **¥0 ~ ¥770/年**（唯一可能花钱的是 iOS 真机分发所需的 Apple Developer 账号 $99/年），详见 §12。

---

## 1. 跨平台客户端选型：React Native/Expo vs Flutter vs uni-app

### 1.1 三方对比（结合本项目硬约束打分）

| 维度 | **React Native + Expo** | Flutter | uni-app |
|---|---|---|---|
| 本机开发环境要求 | ✅ **只需 Node + pnpm**（已具备）；模拟器/原生编译全部走云（EAS Build） | ❌ 本地开发需装 Flutter SDK + Android Studio；iOS 编译需 Xcode + CocoaPods —— 本机全都没有 | ⚠️ 依赖 HBuilderX（GUI 工具），CLI 生态弱，与本机 pnpm/CLI 工作流割裂 |
| 双端一套代码 | ✅ 是 | ✅ 是 | ✅ 是 |
| 真机快速联调 | ✅ **Expo Go App 扫码即跑**，无需任何构建（家庭 Wi-Fi 局域网模式，国内直连可用） | ⚠️ 需先构建 debug 包 | ⚠️ 需 HBuilderX 基座 |
| iOS 云打包 | ✅ **EAS Build**（官方、免费档可用、自动管理证书） | ⚠️ Codemagic 可云打包，但生态与文档不如 EAS 顺 | ⚠️ 仅离线打包或第三方云打包，流程繁琐 |
| 中国大陆网络友好度 | ⚠️ npm 源需切国内镜像（一次性配置，见 §9.4）；EAS 服务器在海外但仅需构建时上传代码包（小流量，直连可用） | ⚠️ pub.dev 需镜像；同样存在 | ✅ 国内生态最好，但收益有限 |
| AI Agent（Codex）编码友好度 | ✅ TS 全栈，类型贯通前后端，RN/Expo 文档与训练语料极丰富 | ✅ Dart 生态也不错，但与后端语言割裂 | ❌ Vue2 风格 + 条件编译代码，Agent 生成质量与可维护性最差 |
| 未来上架华为/小米等商店 | ✅ APK 通用，无障碍 | ✅ 无障碍 | ✅ 无障碍 |
| 动效/外卖式体验（加购飞入、盲盒翻牌） | ✅ Reanimated 足够 | ✅ 最强（自绘引擎） | ⚠️ 一般 |
| 风险 | Expo 免费档构建次数有限（见 §9.3）；需锁定 Expo SDK 版本 | 团队单人多一门语言成本；热更新生态国内受限 | 长期演进与 App Store 审核合规风险更高 |

### 1.2 定型结论

**定型：React Native + Expo（managed workflow）+ TypeScript。**

决定性理由（按权重排序）：

1. **本机零环境约束是硬约束**：用户 Mac 无 Xcode / Flutter / CocoaPods / Docker。Flutter 的日常开发（热重载、调试）离不开本地 SDK，uni-app 离不开 HBuilderX；只有 Expo 能「本机只写 JS/TS，一切原生构建上云」。
2. **真机联调零构建**：Expo Go 扫二维码即可在家人手机上跑最新代码（局域网模式国内直连秒连），迭代速度对「一人 + 多 Agent」团队至关重要。
3. **前后端同语言**：NestJS(Node/TS) + RN(TS)，`packages/shared` 共享类型与校验 Schema（zod），Codex 一个人（一个 Agent）可以吃下全栈，类型错误在编译期暴露。
4. **EAS Build 解决 iOS 打包**：证书、描述文件、Provisioning 全部云端托管，Mac 上不需要装任何 Apple 工具链。

> ⚠️ **注意**：Node v25.8 是奇数非 LTS 版本，日常开发可用，但项目应以 `.nvmrc` 锁定 **Node 22 LTS**（与 EAS 构建镜像对齐），用 `nvm` 或 `volta` 管理，避免「本机能跑、云端构建版本漂移」。

---

## 2. 整体架构图

```
                中国大陆公网（家庭宽带/手机流量直连）
                            │
                    HTTPS :443(正式) / :8443(内测)
                            │
              ┌─────────────▼──────────────┐
              │   腾讯云 4GB 服务器（广州/上海等大陆区域）  │
              │                             │
              │  ┌───────────────────────┐  │
              │  │ Nginx（反向代理）        │  │ ← TLS 终结、静态图片直出、WS 升级
              │  │  - HTTPS 证书           │  │
              │  │  - /uploads 静态图片     │  │
              │  └──────────┬────────────┘  │
              │             │ 127.0.0.1     │
              │  ┌──────────▼────────────┐  │
              │  │ NestJS API（单进程）     │  │ ← REST + WebSocket + sharp 图片处理
              │  │  :3000 仅监听本机        │  │
              │  └───────┬───────────┬───┘  │
              │          │           │      │
              │  ┌───────▼──────┐ ┌──▼────┐ │
              │  │ PostgreSQL16 │ │/data/  │ │ ← 图片文件落盘
              │  │ 仅监听本机      │ │uploads │ │
              │  └──────────────┘ └────────┘ │
              │                             │
              │  Tailscale 网卡（ops 专用） ←─┼── 运维通道：SSH / psql / 日志 / 部署
              └───────────────┬─────────────┘
                              │ 100.x.x.x（Tailscale 内网）
              ┌───────────────▼─────────────┐
              │  Mac 开发机（Tailscale 已组网） │
              │  Node 22 / pnpm / VSCode      │
              └─────────────────────────────┘
              
  外部依赖（全部国内直连可用）：
  · APNs（Apple 官方推送，大陆直连稳定）      · Let's Encrypt（DNS-01 验证，无需入站端口）
  · Expo EAS Build（仅构建时上传代码包）      · npm 镜像 registry.npmmirror.com
```

**两条通道严格隔离**：

| 通道 | 载体 | 开放端口 | 用途 |
|---|---|---|---|
| **公网服务通道** | Nginx HTTPS | 仅 `443`（正式）/ `8443`（内测） | App 的 API / 图片 / WebSocket |
| **运维通道** | Tailscale 内网 | 对公网 0 端口 | SSH 部署、psql 查库、日志排查、监控 |

防火墙（腾讯云安全组 + ufw）策略：公网仅放行 HTTPS 端口；SSH **不对公网开放**（只经 Tailscale 网卡访问），PostgreSQL 5432 只监听 `127.0.0.1`，从物理上杜绝公网扫库。

---

## 3. 4GB 内存预算表（腾讯云单机）

| 组件 | 预算 | 说明 |
|---|---|---|
| OS（Ubuntu 22.04/24.04 LTS）+ 腾讯云监控 Agent | ~400 MB | 系统基线 |
| Tailscaled | ~30 MB | 运维通道 |
| Nginx | ~30 MB | 静态反向代理，极轻 |
| **PostgreSQL 16**（`shared_buffers=256MB`，`effective_cache_size=1GB`） | ~500 MB | 十个家庭、几十万行数据的量级远未到瓶颈 |
| **NestJS 单进程**（REST + socket.io WS + sharp 图片处理 + 定时任务） | ~350 MB | 单进程架构，避免多服务常驻；sharp 流式处理不缓存大图 |
| 系统 Page Cache / 突发余量 | ~2.6 GB | 文件缓存加速图片读取；构建/备份时的突发占用 |
| **Swap 2GB**（必须配置） | 2 GB（磁盘） | 兜底防 OOM；`vm.swappiness=10` |
| **合计（常驻）** | **~1.3 GB / 4 GB** | 余量健康，支撑「几十个家庭、数百用户」毫无压力；到「数万日活」再谈拆分 |

> 部署形态：**不引入 Docker**。所有组件 apt/brew 原生安装 + systemd 托管，省掉 Docker 常驻 ~200MB 与运维复杂度，也规避国内拉取镜像的网络问题。（用户本机也没有 Docker，开发/生产形态保持一致。）

---

## 4. 后端选型细节

### 4.1 语言与框架：Node.js 22 LTS + NestJS

- **为什么 Node/TS**：与客户端同语言；`packages/shared` 的 zod Schema 同时做 API 入参校验和 RN 端表单校验，前后端契约一处定义。
- **为什么 NestJS 而不是裸 Express/Fastify**：
  - 多 Agent 协作最怕「结构失控」。NestJS 的 Module/Controller/Service/Guard 是强约定，Codex 产出的代码结构可预期，Claude 审查时有固定落点。
  - **多家庭隔离在架构上强制收口**：自定义 `FamilyGuard` 从 JWT 解出当前 family，所有家庭内资源路由统一挂 `/families/:familyId/...` 前缀，Guard 校验 `membership(familyId, userId)`，Service 层禁越权查询——隔离规则一处实现，全局生效（详见 03 文档 §3）。
- 内存占用 ~350MB（含 WS 与 sharp），4GB 预算内（§3）。

### 4.2 ORM 与数据库：Drizzle + PostgreSQL 16

- **Drizzle 而非 Prisma**：无独立 query engine 二进制（内存更省、冷启动快）、纯 TS、迁移文件即 SQL，Agent 可读可审。
- **PostgreSQL 而非 SQLite/MySQL**：
  - SQLite 单写者锁在「多食客并发点单 + 大厨审批」场景下需要额外应用层串行化，PG 的 MVCC + 行级锁 + `SELECT ... FOR UPDATE` 天然适配 03 文档的状态机设计；
  - JSONB 存 `external_links`、`notice` 等半结构化数据；
  - 本机 `brew install postgresql@16`、服务器 `apt install postgresql-16`，均无需 Docker。

### 4.3 Monorepo 结构

```
eatzy/
├─ apps/
│  ├─ server/        # NestJS API + WS + 定时任务
│  └─ mobile/        # Expo React Native (expo-router)
├─ packages/
│  └─ shared/        # zod schema + TS 类型 + API 契约 + 常量/错误码
├─ docs/
├─ .nvmrc            # 22
└─ pnpm-workspace.yaml
```

`expo-router`（文件式路由）直接映射 02 文档的 IA 页面清单，Agent 按页面编号建文件即可。

---

## 5. 图片存储与压缩策略

| 环节 | 方案 |
|---|---|
| 上传 | 客户端 `expo-image-picker` 选图 → `expo-image-manipulator` 先压一版（长边 ≤1600px, JPEG q70）→ `POST /v1/families/:fid/uploads`（multipart，≤5MB 上限） |
| 服务端处理 | **sharp** 统一转 **WebP**：封面 800px（~80-150KB）、菜品列表缩略 320px（~20-40KB）、原图保留 1600px；文件名 = 内容 sha256 前 16 位，天然去重 |
| 存储 | `/data/eatzy/uploads/{familyId}/{yyyyMM}/{hash}.webp`，按家庭分目录（隔离清晰，注销家庭时整目录删除） |
| 分发 | Nginx 直接 `alias` 静态目录，`Cache-Control: public, max-age=31536000, immutable`（文件名含哈希可永久缓存）；**图片流量不经过 Node**，4G 服务器带宽全部留给 API |
| 容量估算 | 家庭场景：500 菜 × 3 尺寸 ≈ 60 万 KB 级别 → 1-2 GB/年，40GB 系统盘完全够用 |
| 演进预留 | StorageService 抽象接口，未来可无缝切腾讯云 COS（当前 ¥0，未来若图片成为带宽瓶颈再迁） |

---

## 6. HTTPS / 域名 / 备案：国内自托管的现实解法

这是国内大陆服务器自托管**最容易翻车**的一点，必须显式设计：

1. **大陆服务器 + 未备案域名 = 80/443 会被拦截**。腾讯云会对未备案域名的 80/443 HTTP(S) 访问进行阻断拦截。
2. **解法（内测期，¥0 — 已确认复用用户现有 Cloudflare 托管域名）**：
   - 直接复用用户已有且托管在 Cloudflare 的域名，DNS 记录开 **灰云直连（DNS Only）** 指向腾讯云 4G 服务器公网 IP（**勿开橙云代理**，避免免费海外节点导致国内晚高峰卡顿）；
   - Let's Encrypt 证书用 **Cloudflare DNS-01 验证**（acme.sh + Cloudflare API Token），**不需要开放 80 端口**即可自动签发/续期；
   - Nginx 监听 **8443** 端口提供 HTTPS（非 80/443 不触发备案拦截），App 全部请求走 `https://api.<域名>:8443`。
3. **解法（正式期 / 上架国区 App Store）**：
   - 若现有域名注册在国内有工信部资质的注册商（仅 DNS 托管在 CF），直接提交个人 **ICP 备案**（免费、约 2-4 周）+ 后续 **App 备案**；
   - 若现有域名注册在 Cloudflare Registrar 等海外注册商，则正式上架国区前转入国内注册商或花 ¥10-30 另购备案专用域名（客户端与服务端改一行环境变量即可无缝切回 443）。
4. **时间线建议**：域名购买当天即启动 ICP 备案（个人备案），与家庭内测并行；TestFlight 外部测试 / 正式上架前确保 443 + 备案号就绪（App 备案需依赖已备案域名，见 04 文档）。

---

## 7. 实时通信与消息推送（分层方案）

### 7.1 分层总览

| 层 | 通道 | 适用状态 | 成本 | 可靠性 |
|---|---|---|---|---|
| **L1 实时层** | WebSocket（socket.io，与 API 同进程） | App 在前台/在线 | ¥0 | ★★★★★ 毫秒级 |
| **L2 iOS 离线推送** | **APNs 直连**（expo-notifications + EAS 托管证书） | App 退后台/被杀 | ¥0（需 Apple 开发者账号） | ★★★★★ 国内直连 APNs 长期稳定 |
| **L3 Android 后台补偿** | WorkManager 定期轮询（≥15min 间隔）+ 前台服务可选 | App 退后台 | ¥0 | ★★☆☆☆ 诚实方案，见局限说明 |
| **L4 未来升级** | 国内厂商通道（华为/小米/OPPO/vivo Push）或聚合 SDK（个推/极光免费档） | Android 全状态 | 免费档 ¥0，需实名/资质 | ★★★★☆ |

### 7.2 Android 离线推送的诚实说明（必须让用户知晓）

- 直发 APK **没有 GMS/FCM**，且华为新机根本没有 GMS——FCM 路线在大陆不可行，这是客观限制，不是选型失误。
- 免费方案的现实极限：
  - **WorkManager 轮询**受国内厂商「省电杀后台」策略影响：MIUI/HarmonyOS 会延迟甚至冻结后台任务，通知可能迟到几十分钟。
  - 缓解：引导用户「允许自启动 + 锁定后台」（首次启动引导页给分厂商设置路径）；家庭场景下大厨做饭时段 App 天然在前台，L1 实时层覆盖了最高频场景。
  - WorkManager 最小周期 15 分钟（系统限制），可对「有待审批订单」的家在大厨端额外做可选的前台常驻服务（用户手动开启，牺牲一点电量换取即时性）。
- **升级路径**：M2 上架期接厂商推送（华为 AGC / 小米 / OPPO / vivo 各自免费但需企业实名或上架其商店后申请），或聚合 SDK（极光/个推个人实名可用、免费档够用）。数据层已预留 `device_push_token` 表（provider 区分 apns/厂商），无需改表。

### 7.3 事件设计

WS 连接后按 `family:{familyId}` 房间订阅，服务端只向该房间广播（Token 校验 + 家庭成员资格校验）。事件类型见 03 文档 §10。断线重连用 socket.io 自带指数退避；重连后以「最后事件时间戳」做一次 REST 拉平，不追求消息队列级可靠投递（家庭场景足够）。

---

## 8. 认证与账号安全

- **邮箱+密码**：用户密码使用 **Argon2id** 哈希存储（登录失败限速）；邮箱验证码/重置链接用服务器 SMTP（腾讯云服务器可直接发，或免费档 Resend/阿里云邮件推送——国内直连优先选**阿里云邮件推送免费档**或腾讯云 SES；MVP 可先做「注册即用 + 改密邮箱验证」，验证邮件为非阻塞项）。
- **Sign in with Apple**：服务端校验 Apple identityToken（JWKS 公钥本地验证），绑定 `external_identity` 表；iOS 上架合规（若未来加微信登录则 SiwA 从「建议」变「强制」，现在就做是对的）。
- **会话**：JWT 双 Token——Access 15min + Refresh 30d（旋转 + 复用检测），Refresh 落库可吊销（登出/注销/踢设备）。
- **手机号/微信扩展位**：`external_identity` 表 `provider` 枚举预留 `wechat`/`phone`；微信登录需企业主体，M2 后再议。

---

## 9. 本地开发、真机联调与云构建工作流

### 9.1 本机一次性环境准备（低摩擦清单）

```bash
# 1. Node 版本管理（锁定 22 LTS 与 EAS 对齐）
nvm install 22 && nvm use 22

# 2. 本地 PostgreSQL（无需 Docker）
brew install postgresql@16 && brew services start postgresql@16
createdb eatzy_dev

# 3. 项目依赖（国内镜像一次性配置）
pnpm config set registry https://registry.npmmirror.com
```

不需要安装：Xcode、CocoaPods、Android Studio、Docker、Flutter。

### 9.2 日常开发 / 真机联调

| 场景 | 做法 |
|---|---|
| 后端联调 | `pnpm dev` 起 NestJS（本机 :3000）+ 本机 PG；手机与 Mac 同一家庭 Wi-Fi |
| 安卓真机 | 装 **Expo Go**（应用宝/官网 APK 可装）→ 扫终端二维码（LAN 模式，国内直连秒连）→ 改代码热重载 |
| iOS 真机 | 同上装 Expo Go（App Store）；无 Xcode 也能跑 JS 层——**但原生模块变更需走 EAS development build（云构建）** |
| iOS 模拟器 | 本机无 Xcode，**放弃**；用真机 + 云构建替代 |
| API 调试 | 手机指向 `http://<Mac局域网IP>:3000`（开发态明文，仅局域网）；或经 Tailscale 指向 Mac 的 100.x 地址，出门也能联调家里 Mac |

### 9.3 双端云构建（EAS Build）

| 端 | 产物 | 流程 | 费用 |
|---|---|---|---|
| Android | **APK**（内测直发）/ AAB（未来上架） | `eas build -p android --profile apk` → 二维码/链接下载 APK 分发家庭群 | Expo 免费档（构建额度以官方当前定价为准，免费档额度对家庭内测足够） |
| iOS | IPA → **TestFlight** | `eas build -p ios` → EAS 自动管理证书/描述文件 → `eas submit` 上传 App Store Connect → TestFlight 邀请家人 | 需要 Apple Developer $99/年（iOS 分发绕不开的一次性支出）；构建本身免费档 |

> **内测期 iOS 分发的现实结论**：无付费开发者账号时，iOS 没有合规的分发通道（免费证书 7 天过期且需 Xcode）。家庭内测若要覆盖 iPhone，$99/年 是**唯一务实支出**；若先只发 Android（家人多为安卓）则内测期 ¥0。

### 9.4 国内网络坑点与规避（重要）

| 坑 | 规避 |
|---|---|
| npm/pnpm 拉包慢/失败 | 全局切 `registry.npmmirror.com`（§9.1 一次性配置）；CI 内 EAS 云端构建不受影响（服务器在海外） |
| Expo 更新/EAS 上传慢 | EAS 上传的是 tar 包（几 MB~几十 MB），国内直连可用；如遇慢，低峰构建 |
| EAS iOS 构建排队/额度 | 锁定 `eas.json` profile、缓存依赖；构建集中在里程碑节点而非每次提交 |
| 腾讯云安全组 | 记得同时放行 8443/443 的 TCP；安全组与 ufw 两层都要配 |
| 服务器国内拉 Docker 镜像慢 | 已规避——全程不用 Docker |
| `apt` 源 | 腾讯云内网镜像源默认已配好，无需处理 |

### 9.5 部署流程（利用 Tailscale）

```bash
# Mac 上一键部署（经 Tailscale，无需公网 SSH）
ssh ubuntu@100.x.x.x "cd /opt/eatzy && git pull && pnpm i --prod && pnpm -F server migrate && systemctl restart eatzy"
```

备份：每日 `pg_dump` cron 落 `/data/backups` + 保留 14 天；每月手动快照（腾讯云控制台）。图片目录随快照覆盖。

---

## 10. 为 V2 / 开放注册预留的演进空间

| V2 特性 | 当前预留 |
|---|---|
| AI 菜谱解析 | `dish.source_type` 字段 + 服务端 Task 抽象位；届时接国内大模型 API（直连友好） |
| 常备调料库/冰箱 | `dish_ingredient.is_pantry_staple` 已在 MVP Schema 中 |
| 投票/转正/美食日记 | `order_item` 支持 per-item 投票扩展表；`dish.status` 状态机含 `PROMOTED` 迁移位 |
| 多家庭开放注册 | 注册/家庭隔离从第一天就是通用形态（03 文档），开放时只需放开注册开关 + 加验证码/限流 |
| 微信/手机号登录 | `external_identity.provider` 预留；短信届时再购签名（非 MVP） |
| 图片带宽瓶颈 | StorageService 接口 → 腾讯云 COS |

---

## 11. 架构风险清单与缓解

| # | 风险 | 概率 | 影响 | 缓解措施 |
|---|---|---|---|---|
| R1 | 单机故障导致全家吃不上饭（数据丢失） | 低 | 高 | 每日 pg_dump + 14 天轮转 + 腾讯云快照；恢复演练一次 |
| R2 | 域名未备案被拦截，以为服务挂了 | 高（若忽略 §6） | 中 | 内测期固定走 8443；备案与开发并行；部署文档显式写端口策略 |
| R3 | Android 推送迟到，大厨没看到新订单 | 中 | 中 | L1 WS + 审批页红点轮询兜底；引导设置自启动；M2 接厂商通道 |
| R4 | EAS 免费额度耗尽 | 中 | 低 | 构建按里程碑批量发；Android 备用路线：GitHub Actions 打 APK（公开仓免费） |
| R5 | NestJS 单进程内存泄漏拖垮 4G 机器 | 低 | 中 | systemd `MemoryMax=600M` 自动重启；pm2/healthy check；sharp 用后释放 |
| R6 | 家庭照片增多撑爆磁盘 | 低 | 低 | 容量估算 1-2GB/年；Nginx 日志轮转；告警磁盘 >80% |
| R7 | Expo SDK 大版本升级 breaking | 中 | 中 | 锁 SDK 版本，升级仅在里程碑间进行，不随小版本追新 |
| R8 | 账号注销后数据误删/法律留存冲突 | 低 | 高 | 30 天软删除宽限期 + PII 脱敏（03 文档 §7） |
| R9 | 并发点单/审批竞态 | 中 | 中 | PG 行级锁 + 状态机 CAS 更新（03 文档 §5），不靠应用层自觉 |

---

## 12. 分阶段成本明细表

### 家庭内测期（Milestone 1）

| 项目 | 费用 | 说明 |
|---|---|---|
| 腾讯云 4G 服务器 | **¥0** | 已有 |
| Tailscale | **¥0** | 免费档（3 用户/100 设备内） |
| PostgreSQL / NestJS / Nginx / Let's Encrypt | **¥0** | 全开源 |
| 域名 | **¥0（复用现有 CF 托管域名）** | 内测期灰云直连 + 8443 + CF DNS-01 签证书 |
| ICP 备案 | **¥0** | 正式上架国区前办理（个人主体免费） |
| Expo EAS 构建免费档 | **¥0** | 额度内 |
| 短信/推送 | **¥0** | 邮箱+SiwA，APNs 免费 |
| 图片存储 | **¥0** | 服务器磁盘 |
| Apple Developer（**可选**） | **$99/年 ≈ ¥688** | 仅当内测需覆盖 iPhone 独立装包时必需（自家 Wi-Fi 预览可用免费 Expo Go） |
| **合计** | **¥0（先安卓 APK + Expo Go 内测）/ ≈¥688/年（含 iOS TestFlight）** | |

### 正式上架期（Milestone 2）

| 项目 | 费用 | 说明 |
|---|---|---|
| Apple Developer Program | **$99/年 ≈ ¥688** | 必须 |
| 域名续费 | ¥10~80/年 | 必须 |
| ICP 备案 / App 备案 | **¥0** | 免费但耗时，提前办 |
| 软著（安卓商店门槛，个人主体） | **¥0（自申，约 3-6 个月）/ ¥300~800（代办加急）** | 华为/小米等上架需要 |
| 国内安卓商店开发者账号 | 个人主体多数免费（部分类目限企业） | 预留企业主体演进 |
| 腾讯云 COS（可选） | ¥1~10/月 | 图片迁云时才产生 |
| 厂商推送 / 聚合 SDK 免费档 | **¥0** | 超量后按量 |
| **合计（个人主体）** | **≈ ¥700~1,500/年** | |

---

*本文档由 Claude（🧠 架构师）产出，交 Antigravity（指挥官）初审后呈用户拍板。*
