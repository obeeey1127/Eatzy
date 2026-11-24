# Eatzy（易吃）Phase 3 终审 Code Review

> **任务单**：T-009
> **审查人**：Claude（架构师 · 终审把关）
> **审查基线**：`main @ 9426320`（Phase 2 MVP 全量提交）
> **审查日期**：2026-11-24
> **审查对象**：移动端真接口/WS 接线、4GB 腾讯云部署套件、合规静态页（即非 Claude 编写的三大产出）
> **审查方式**：只读静态审查 + 跨文件契约交叉比对；未改动任何代码、未改动 `docs/status.md`、未执行 `git commit`
> **最终结论**：**有条件通过（修完 P0/P1 即放行）**

---

## 0. 结论摘要

| 级别 | 数量 | 说明 |
|---|---|---|
| **P0**（阻塞上线/运行必报错） | **4** | 上传地址配置、注销批处理未调度、部署脚本两处权限死锁 |
| **P1**（重要，建议现在修） | **9** | 食客头像 403、Apple 用户无法注销、合规文案与实现不一致、找回密码空壳、WS 静默失效、上架物料占位符 |
| **P2**（可延后优化） | **17** | 体验、性能、加固、文案细节 |

**一句话结论**：跨端 REST/WS 契约本身是干净的——42 条后端路由的路径、方法、请求体与响应 Zod 全部对得上，没有发现运行期契约错配；真正的风险集中在四类「非契约」问题：**配置变量名写错、批处理没有调度入口、部署脚本执行身份与文件属主冲突、合规文案承诺了实现没做的事**。

**放行条件**：P0 全部修复并复验通过；P1 全部修复（其中 P1-8 属于上架物料，可在提审前完成，但必须进发布检查单）。P2 不阻塞放行。

---

## 1. 审查范围与方法

1. **REST 契约**：逐条比对 `apps/server/src/**/*.controller.ts` 暴露的全部 **42 条路由**（任务单提到的 34 条业务 REST 已全部覆盖，另含认证 A8–A10、设备 X1、`healthz`/`version`），核对路径、HTTP 方法、请求体 Zod、响应 Zod 与移动端 `remote.ts` / `api-client.ts` 的调用是否一致。
2. **WS 契约**：比对 `apps/mobile/src/services/realtime.ts` 与 `apps/server/src/realtime/realtime.gateway.ts` / `realtime.service.ts` 的 path、AUTH 握手、事件名、payload 字段。
3. **部署套件**：以「Ubuntu 22.04/24.04 + 非 root 用户 `ubuntu` + Tailscale SSH」为假设，静态推演 `setup-tencent-4g.sh` → `deploy-via-tailscale.sh` → systemd → Nginx 的实际执行链。
4. **合规页**：逐句把 `legal/privacy-policy.html` / `legal/terms-of-service.html` 的承诺映射到后端实现与部署脚本。
5. **范围外**：未重新执行 `pnpm test` / `expo export`（指挥官已提供 189/189 单测与 Android 1281 / iOS 1282 模块打包绿）；本报告不重复验证构建，只验证「构建绿但运行会错」的接缝。

---

## 2. P0（阻塞上线 / 运行必报错）

### P0-1 上传公共地址的变量名与取值都不对：菜品封面/缩略图真机全部裂图，头像保存必 400

**位置**
- `apps/server/src/uploads/storage.service.ts:44-52`（尤其 `:50`）
- `apps/server/.env.example:18-19`
- `deploy/README.md:45-46`、`:111`
- `apps/mobile/src/services/remote.ts:248-286`（`:282-283` 原样回传）
- `apps/mobile/app/dish/[dishId].tsx:156`
- `apps/mobile/app/(tabs)/profile.tsx:76`、`apps/mobile/app/settings/profile.tsx:59-64`、`:110`
- `packages/shared/src/schemas/auth.ts:95`（`avatarUrl: z.string().url()`）

**原因（两个独立错误叠加）**
1. **变量名不匹配**：服务端只读 `UPLOAD_PUBLIC_BASE_URL`（`storage.service.ts:50`），而 `.env.example:19` 与 `deploy/README.md:46` 写的是 `PUBLIC_BASE_URL`。运维按文档配置后，服务端读不到，`publicBaseUrl` 回落为 `'/uploads'`。
2. **取值缺 `/uploads` 前缀**：即便有人猜到正确变量名，`deploy/README.md:46` 给的 `https://api.你的域名:8443` 也不含 `/uploads`，拼出的 URL 是 `https://api:8443/families/...`，而 Nginx 只在 `location /uploads/` 下做 `alias`（`deploy/nginx/eatzy-beta-8443.conf:42-47`），必然 404。

**后果**
- `publicUrl()` 返回相对地址 `/uploads/families/...`；`DishSummary.coverUrl` 的 schema 是 `z.string().nullable()`（`packages/shared/src/schemas/dish.ts:58`），**Zod 不会报错**，但 React Native 的 `<Image source={{ uri: '/uploads/...' }}>` 无法解析相对路径 → 菜品列表/详情封面、头像全部裂图，且没有任何错误提示。
- 头像走的是 `UpdateProfileRequestSchema.avatarUrl: z.string().url()`（`auth.ts:95`）。上传接口返回的 `thumbUrl` 是相对地址，`profile.tsx:64` 原样写进 PATCH，服务端 Zod 直接 400 → **用户永远改不了头像**。

**最小修复**
1. 统一变量名为 `UPLOAD_PUBLIC_BASE_URL`，取值必须带 `/uploads`：
   - `.env.example:19` → `UPLOAD_PUBLIC_BASE_URL=http://127.0.0.1:3000/uploads`
   - `deploy/README.md:46` → `UPLOAD_PUBLIC_BASE_URL=https://api.你的域名:8443/uploads`
   - `deploy/README.md:111` 同步改成 `UPLOAD_PUBLIC_BASE_URL`。
2. 在 `storage.service.ts:50` 增加兜底与自检：`const base = env.UPLOAD_PUBLIC_BASE_URL ?? env.PUBLIC_BASE_URL`；若 `NODE_ENV=production` 且 `base` 以 `/` 开头，启动时 `logger.error` 并 `throw`（宁可起不来，也不要静默裂图）。
3. 客户端加一层防御 `resolveImageUrl(url)`：相对地址自动拼 `EXPO_PUBLIC_API_URL`，在 `dish/[dishId].tsx:156`、`(tabs)/profile.tsx:76`、`settings/profile.tsx:110` 使用。这样即使运维再配错，App 也不会裂图。
4. 头像上传的 400 在完成 1–2 后自然消失；若保留相对地址兜底，`profile.tsx` 在写回 `avatarUrl` 前必须先 `resolveImageUrl`。

**复验**：`curl -s "$API/v1/families/$FID/dishes" -H "Authorization: Bearer $T" | jq '.items[].coverUrl'`，所有值必须以 `https://` 开头且包含 `/uploads/`；用食客账号改头像返回 200。

---

### P0-2 注销批处理从未被调度：30 天冷静期届满不会执行匿名化

**位置**
- `apps/server/src/auth/account-purge.service.ts:48-67`（`findDueCandidates` / `purgeDueAccounts`）
- `apps/server/src/auth/auth.module.ts:23-25`、`:37`（只 `providers`/`exports`，无调度）
- `apps/server/package.json`（无 `@nestjs/schedule`）
- `deploy/scripts/setup-tencent-4g.sh:66-78`（只有 pg_dump 备份 cron，无 purge cron）

**原因**
`AccountPurgeService.purgeDueAccounts()` 是一个纯方法，仓库内**没有任何调用方**：没有 `@nestjs/schedule`、没有 `ScheduleModule.forRoot()`、没有 systemd timer、没有 cron。唯一调用它的是测试 harness。生产环境里 `delete_requested_at` 过期的账号会永远停在「待删除」状态。

**后果**
- 隐私政策第 9 条明确承诺「冷静期届满系统自动执行删除与匿名化，无需你再操作」（`legal/privacy-policy.html:497`）、附录 B 承诺「账号与家庭信息：注销冷静期届满后删除或匿名化」（`:585`）。实现不执行 = **对用户的删除权承诺落空**，属于 PIPL 与 Apple 5.1.1(v) 的实质违规，不是文案瑕疵。
- `account.tsx` 的注销向导会告诉用户「30 天后自动匿名化」，但 30 天后什么都没有发生。

**最小修复（二选一，推荐 A）**
- **A. 进程内调度**：`pnpm --filter @eatzy/server add @nestjs/schedule`；在 `app.module.ts` 加 `ScheduleModule.forRoot()`；在 `AccountPurgeService` 上加 `@Cron('30 3 * * *')`（每日 03:30，避开备份窗口）调用 `purgeDueAccounts()`，并用 `PURGE_ENABLED` 环境变量开关（测试环境默认关）。
- **B. 系统级 cron**：新增 `apps/server/src/scripts/purge-accounts.ts` 作为独立入口，在 `setup-tencent-4g.sh` 里加 `/etc/cron.d/eatzy-purge`（每日一次，`sudo -u eatzy` 执行，需能读 `/etc/eatzy/server.env`）。

无论哪种，都要补一条「调度已注册」的测试，并在 `deploy/README.md` 写明验证方法（插入一条 `delete_requested_at = now() - 31 days` 的测试账号，跑一次任务后检查 `status='deleted'`、`delete_requested_at IS NULL`、`credentials` 为空）。

---

### P0-3 部署脚本以 `ubuntu` 身份写 root 属主的 `/opt/eatzy`：首次发布必失败

**位置**
- `deploy/scripts/setup-tencent-4g.sh:27-29`
- `deploy/scripts/deploy-via-tailscale.sh:23-30`
- `deploy/README.md`（全文以 `ubuntu` 用户 + Tailscale SSH 为运维模型）

**原因**
`setup-tencent-4g.sh:28` 用 root 执行 `mkdir -p /opt/eatzy`，随后只 `chown -R eatzy:eatzy /data/eatzy/uploads`（`:29`），**没有**改 `/opt/eatzy` 的属主。`deploy-via-tailscale.sh:23-30` 以 `${SSH_USER}`（文档默认 `ubuntu`）执行 `rsync ... ubuntu@host:/opt/eatzy/`，紧接着在远端以 `ubuntu` 执行 `pnpm install` / `pnpm build`（`:33-38`）。`/opt/eatzy` 是 `root:root 755`，`ubuntu` 无写权限 → rsync 报 `Permission denied`，或 rsync 侥幸成功（若目录曾被手工改权）后 `pnpm install` 报 `EACCES`。

**后果**：按 README 从零部署，第 2 步就失败；用户会以为是 Tailscale/SSH 问题，实际是文件属主。

**最小修复（保持「部署用户拥有代码目录、运行用户只读」的清晰边界）**
在 `setup-tencent-4g.sh:28` 之后加：
```bash
chown -R "${SUDO_USER:-ubuntu}:${SUDO_USER:-ubuntu}" /opt/eatzy
chmod -R a+rX /opt/eatzy
```
并在 README 注明：`/opt/eatzy` 归部署用户（`ubuntu`）所有，`/data/eatzy/uploads` 归运行用户 `eatzy` 所有；systemd 以 `eatzy` 只读 `/opt/eatzy`、只写 `/data/eatzy/uploads`（与 `eatzy.service:12`、`:28-29` 一致）。若坚持 `/opt/eatzy` 归 `eatzy`，则 rsync 必须用 `--rsync-path="sudo rsync"` 且后续 `pnpm` 全部 `sudo -u eatzy`，改动面更大，不推荐。

**复验**：全新 Ubuntu 24.04，`sudo bash setup-tencent-4g.sh` → `bash deploy-via-tailscale.sh` 全程无 `Permission denied`；`systemctl status eatzy` 为 `active (running)`。

---

### P0-4 部署脚本以 `ubuntu` 身份 `source` 600/`eatzy` 属主的 `server.env`：`set -e` 下直接中止

**位置**
- `deploy/scripts/deploy-via-tailscale.sh:40-46`
- `deploy/README.md:34`（`chmod 600` + `chown eatzy:eatzy`）
- `deploy/systemd/eatzy.service:15`（`EnvironmentFile=/etc/eatzy/server.env`）

**原因**
README 要求 `server.env` 为 `600` 且属主 `eatzy:eatzy`。`deploy-via-tailscale.sh:40-46` 在远端以 `ubuntu` 执行：
```bash
if [[ -f /etc/eatzy/server.env ]]; then
  set -a
  source /etc/eatzy/server.env   # ubuntu 读不了 600/eatzy 的文件
  set +a
  psql "${DATABASE_URL}" ...
fi
```
`source` 返回非 0，`set -euo pipefail` 立即退出 → SQL 迁移与 `systemctl restart` 都不会执行，发布「看起来跑了」但服务仍是旧版本。

**后果**：首次部署或每次 schema 变更时静默失败；更糟的是 `systemctl restart` 没执行，运维以为已更新。

**最小修复**
不要让 `ubuntu` 读 `eatzy` 的密钥文件。把迁移步骤改为以 `eatzy` 身份执行（它本来就拥有该文件）：
```bash
sudo -u eatzy bash -c '
  set -euo pipefail
  set -a; source /etc/eatzy/server.env; set +a
  psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 -f /opt/eatzy/apps/server/drizzle/0000_init.sql
'
```
同时确认部署用户对 `sudo -u eatzy` 与 `sudo systemctl restart eatzy` 具备 **NOPASSWD**（`ssh host bash -s` 是非交互的，没有 TTY，sudo 若要密码会直接失败）。在 README 的「前置条件」里明确写出这条 sudoers 规则；否则请改用 `ssh root@host` 执行远端块。

**复验**：`sudo -u ubuntu bash deploy-via-tailscale.sh` 全程无 `Permission denied`；`journalctl -u eatzy --since "2 min ago"` 显示新版本启动；`psql` 迁移无报错。

---

## 3. P1（重要，建议现在修）

### P1-1 食客上传头像命中「大厨专属」D7，必然 403

**位置**：`apps/mobile/app/settings/profile.tsx:59`、`apps/mobile/src/services/remote.ts:248-286`、`apps/server/src/uploads/uploads.controller.ts:38-40`

**原因**：头像复用菜品上传 `POST /v1/families/:fid/uploads`，而该路由挂了 `@UseGuards(ChefGuard)`。家庭里的 `DINER` 改头像 → 403；`uploadDishImageRemote` 把所有非 2xx 统一转成「图片上传失败」，用户只看到一句模糊提示。App Store 审核账号若恰好是食客，改头像会直接失败。

**最小修复**：新增一个所有已认证成员可用的头像上传路由（例如 `POST /v1/auth/me/avatar`，只允许 `image/*`、限制 5MB、落盘到 `avatars/<userId>/`），移动端 `profile.tsx` 改调它；`uploadDishImageRemote` 保持 chef-only 语义不变。若不想加路由，至少让 D7 对 `avatar` 用途放行（不推荐，会破坏「菜品照片只有大厨能传」的产品约束）。

---

### P1-2 Apple 登录用户被密码输入框卡死，无法完成注销（5.1.1(v) 风险）

**位置**：`apps/mobile/app/settings/account.tsx:241`、`:244`、`:259`、`:136`；服务端 `apps/server/src/auth/auth.service.ts:373-389`

**原因**：服务端的设计是「有密码才校验密码」（`requestDeletion` 仅在 `credentials` 存在时要求密码），Apple-only 账号本可以不带密码注销。但客户端把密码输入框写成必填：`:259` `disabled={password.trim().length === 0}`，`:241` 还提示「用 Sign in with Apple 注册的账号，也请填写 App 内的登录密码」——Apple 注册用户根本没有 App 内密码。结果：**Apple 用户永远点不亮注销按钮**。Apple 5.1.1(v) 要求「提供账号删除入口」，入口存在但对该类用户不可用，审核可判违规。

**最小修复**：客户端允许密码为空提交（`disabled` 只取决于二次确认勾选），文案改为「邮箱注册用户需输入密码；Sign in with Apple 用户可留空」。服务端已有「无凭证则跳过校验」的逻辑，无需改动。若要更严谨，在 `AuthUser` 增加 `hasPassword: boolean`，前端据此显示/隐藏密码框。

---

### P1-3 隐私政策第 9 条自相矛盾：「账号无法再登录」与「冷静期内可登录撤回」相邻冲突

**位置**：`legal/privacy-policy.html:495` 与 `:496`

**原因**：
- `:495`：「提交后立即生效于登录态——所有设备上的登录全部失效，**账号无法再登录**。」
- `:496`：「30 天冷静期……期间**可用原账号与密码登录**，并点击『撤回注销』。」

实现是后者：`auth.service.ts:499-507` 的 `assertNotPastCoolingOff` 只在超过 30 天后才拒绝登录；`requestDeletion` 只吊销 refresh token。两句话直接矛盾，用户会理解为「提交后立刻登不进去」，与真实行为不符；监管/审核看到也会质疑条款严谨性。

**最小修复**：把 `:495` 改为「提交后，其他设备上的会话会在令牌过期后失效；**冷静期内你仍可用原账号密码重新登录**，并随时撤回注销。」保留 `:496` 不动。

---

### P1-4 附录 B 承诺「注销后菜品照片一并删除」，实现从不删除任何图片文件

**位置**：`legal/privacy-policy.html:587`（附录 B「菜品照片 / 注销后随账号一并删除」）；`apps/server/src/auth/account-purge.service.ts:70-126`；`apps/server/src/uploads/storage.service.ts:29-36`

**原因**：`purgeAccount()` 只删数据库行与匿名化 `users`，**没有任何文件系统操作**；`StorageService` 接口甚至没有 `delete` 方法（只有 `save` / `process` / `publicUrl`）。D5 软删除菜品（`dishes.service.ts`）同样不删图片。结果是：账号注销后，该用户上传的菜品照片仍可通过原 URL 永久访问，且磁盘只增不减。

**后果**：直接违反隐私政策附录 B 的书面承诺；注销用户的菜品照片属于可识别内容（家庭餐桌照），留存即合规风险；长期运行还会撑爆 4GB 机器的磁盘。

**最小修复**：
1. `StorageService` 增加 `delete(relativePath: string): Promise<void>`（`fs.unlink`，忽略 `ENOENT`）。
2. `purgeAccount()` 在匿名化前，查出该用户创建的 `dishes.coverUrl/thumbUrl`（以及 `users.avatarUrl`），转成相对路径后逐个删除；失败的记日志但不阻断注销（与现有 `forceLeave` 的容错风格一致）。
3. D5 删除菜品时同样删除对应文件（软删除场景可延后到 purge，但要在文档里写清楚）。
4. 若本期不做文件删除，则必须把附录 B 改成与实现一致（「菜品照片保留至家庭解散或你手动删除」），不能继续承诺「随账号一并删除」。

---

### P1-5 隐私政策承诺「备份加密、保留 7 天」，部署脚本是明文 gzip、保留 14 天

**位置**：`legal/privacy-policy.html:371`、`:590`；`deploy/scripts/setup-tencent-4g.sh:66-78`

**原因**：
- 政策：`每日自动备份，备份文件**加密**存放于境内服务器，保留 **7 天**`（`:371`）；附录 B「加密备份 / 7 天」（`:590`）。
- 实现：`pg_dump eatzy | gzip -9 > ...sql.gz`（**明文 gzip，无加密**），`find ... -mtime +14 -delete`（**保留 14 天**）。

**后果**：数据库备份里含全部用户邮箱、昵称、家庭关系，明文落盘且多留 7 天，与对用户的书面承诺不符；一旦服务器被入侵，备份是最容易被整包拖走的目标。

**最小修复（二选一）**
- **改实现**：备份改为 `pg_dump | gzip | openssl enc -aes-256-cbc -pbkdf2 -pass file:/etc/eatzy/backup.key`，`-mtime +7`；密钥单独存放并纳入恢复演练文档。
- **改文案**：若本期不做加密，把 `:371`/`:590` 改成「每日自动备份，存放于境内服务器，保留 14 天，仅运维账号可读」，并删除「加密」二字。**不能两头都不改。**

---

### P1-6 忘记密码只有「请求」没有「确认」，邮件只写日志，前端却提示「已发送」

**位置**：`apps/server/src/auth/auth.controller.ts:148`（只有 `POST /v1/auth/password-reset`）；`apps/server/src/auth/auth.service.ts:44-56`（`LoggingMailerService` 仅 `logger.log`）；`apps/mobile/src/store/useAppStore.ts:824-829`

**原因**：A10 只生成 token 并写进服务端日志，没有真实邮件通道，也**没有「用 token 重置密码」的确认路由**。移动端 `:829` 却返回「重置邮件已经发到 xxx，10 分钟内有效」。用户点「忘记密码」→ 看到成功提示 → 永远收不到邮件，也没有任何页面能完成重置。

**后果**：核心账号恢复路径是空壳；用户一旦忘记密码，只能重新注册（且邮箱已被占用），属于上线即可被触发的功能缺陷。日志里还明文打印了重置 token（`:53`），生产日志若被读取等于账号接管。

**最小修复（MVP 最省事）**：在上架前**隐藏**登录页的「忘记密码」入口（`apps/mobile/app/auth/login.tsx:255`），避免承诺无法兑现；服务端 A10 保留但不对客户端暴露。若要保留功能，则必须补：真实 SMTP/邮件服务 + `POST /v1/auth/password-reset/confirm { token, newPassword }` + 前端重置页，且日志不再打印 token。

---

### P1-7 WS 鉴权失败后本会话内无法恢复，15 分钟后实时提醒静默失效

**位置**：`apps/mobile/src/services/realtime.ts:59-62`、`:98-102`；`apps/mobile/src/store/useAppStore.ts:2463-2471`

**原因**
- access token 只有 15 分钟（`JWT_ACCESS_TTL_SECONDS=900`）。socket 重连时 `connect` 回调再次 `getAccessToken()`（`realtime.ts:84-91`），拿到的仍是**未被主动刷新**的旧 token → 服务端回 `AUTH_ERROR`。
- `AUTH_ERROR` 处理里只 `setStatus('rejected')` + `socket.disconnect()`（`:98-102`），**没有把 `this.socket` 置空**。而 `connect()` 开头 `if (this.socket) return;`（`:59-62`）→ 之后 store 再调 `connectRealtime()` 全部空转。
- store 侧也没有在 `rejected` 时触发 `refreshTokens()` 后重连。

**后果**：App 前台挂机约 15 分钟后，WS 静默断开且**整个会话内不再恢复**；用户以为「实时提醒开着」，实际新点单、审批、开火提醒全部收不到，直到杀掉 App 重进或重新登录。这与产品「前台 WebSocket 毫秒级提醒」的核心承诺直接冲突。

**最小修复**
1. `realtime.ts:98-102`：`AUTH_ERROR` 时改为调用 `this.disconnect()`（内部会把 `socket` 置空），或在 `disconnect()` 后显式 `this.socket = null`。
2. store 的 `onStatusChange` 收到 `rejected` 时：`await refreshTokens()` → 成功则 `connectRealtime()`，失败则提示重新登录。
3. 更稳的做法：在 `getAccessToken` 前判断过期时间，过期先刷新再 `emit AUTH`；并给 socket 加一个「AUTH 超时 5s 未收到 AUTH_OK 就重连」的兜底（服务端本身有 5s AUTH 超时，客户端应对称处理）。

---

### P1-8 上架物料里隐私政策/用户协议 URL 与审核演示账号仍是占位符

**位置**：`assets/store-copy.json:62-63`、`:67-69`；`apps/mobile/src/content/onboarding.ts:53-54`；`legal/privacy-policy.html:550`、`:555`；`legal/terms-of-service.html:410`、`:415`

**原因**：
- `privacyPolicyUrl: "https://<你的域名>/legal/privacy-policy.html"`、`termsOfServiceUrl` 同理。引导页/登录页的 ConsentRow 直接用这个字符串 `Linking.openURL` → 真机上打开一个含 `<` `>` 的非法 URL，必然失败。App 内「隐私政策」点不开，Apple 5.1.1 直接拒。
- `demoAccount.email: "<demo-email@example.com>"`、`password: "<demo-account-password>"` → 审核员无法登录，2.1 拒。
- 两个合规页正文的「个人信息保护负责人邮箱」仍是 `support@example.com`（页面自己也标注了「发布前必须替换」）。

**最小修复**：这是发布检查单，不是代码缺陷，但必须在提审前逐项替换：
1. 用最终域名（含 `:8443` 或 443）替换 `store-copy.json:62-63`，并确认 `GET https://<域名>/legal/privacy-policy.html` 返回 200。
2. 在正式环境注册一个审核专用账号（含示例家庭、2–3 道菜、一条历史订单），填入 `demoAccount`；`reviewNotes` 同步。
3. 替换两个 HTML 里的 `support@example.com`，并与 App「我的 → 关于」展示的邮箱保持一致；删除页面内的「替换处说明」提示框。
4. 建议在 `deploy/README.md` 增加一节「上架前 10 项替换清单」，把上述内容固化。

---

### P1-9 注销后「向全体成员发送通知」未实现，与隐私政策 `:524` 不一致

**位置**：`legal/privacy-policy.html:524`；`apps/server/src/auth/account-purge.service.ts:70-126`；`apps/server/src/family/chef-continuity.service.ts:171-214`

**原因**：政策写「家庭创建者注销时，管理权会自动移交给最早加入的活跃大厨（或最早加入的成员），无需手动操作，**并向全体成员发送通知**」。`forceLeave` 确实会自动提升继任者，但它是 `ChefContinuityService` 内部的事务方法，**不调用 `RealtimeService`**；`AccountPurgeService` 也没有任何 `emit`。对比 `family.service.ts:114/192/206/220` 的主动退出/改角色都会 `familyMemberChanged`，唯独「注销触发的强制退出」不发。

**后果**：家庭成员在 30 天后突然发现某人消失、自己莫名变成大厨，没有任何系统通知；与政策承诺不符。

**最小修复**：在 `purgeAccount()` 的 `forceLeave` 成功后，调用 `realtime.familyMemberChanged(familyId, { type: 'leave', userName: ANONYMIZED_NICKNAME, ... })`（注意：此时用户尚未匿名化，可用原昵称或统一「已注销用户」，二者选一并在政策里写明）。若本期不做，则把 `:524` 的「并向全体成员发送通知」删掉。

---

## 4. P2（可延后优化）

| 编号 | 位置 | 问题 | 最小修复 |
|---|---|---|---|
| P2-1 | `apps/mobile/app/settings/profile.tsx:51-55` | 上传失败/无家庭时回退 `file://` 并持久化，重装/换机后头像裂图 | 仅允许持久化 http(s) URL；`file://` 只做本地预览 |
| P2-2 | `apps/mobile/app/dish/edit.tsx:264-267`、`packages/shared/src/schemas/dish.ts:21`、`:105-106` | 食材 `amount` 允许 0、链接/食材数量不前置校验 → 服务端 400 才报错 | 客户端 `amount > 0`、食材 ≤ 60、链接 ≤ 10，超限即禁用保存并提示 |
| P2-3 | `apps/mobile/src/store/useAppStore.ts:2127-2172` | 「一键买齐」串行 N 次 PATCH，每次触发 WS → N 次 `loadShoppingList` + 一次全量刷新 | 服务端加批量接口，或客户端 `Promise.all` 后只刷新一次 |
| P2-4 | `apps/mobile/src/store/useAppStore.ts:2541-2553` | `DISH_CREATED/UPDATED` 只弹 toast，不刷新 `dishDetails`；正在看详情页时内容不更新 | `refreshWorkspace` 后按需重拉当前 `dishId` 的 detail |
| P2-5 | `apps/mobile/src/services/remote.ts:263-276` | 上传用裸 `fetch`，不走 `request()` 的 401 静默刷新；token 过期时上传直接失败 | 抽 `authorizedFetch`，401 时刷新一次再重试 |
| P2-6 | `apps/mobile/app/settings/notifications.tsx:51`、`:88`、`:155-162` | 「大厨端后台轮询」开关只写 AsyncStorage，无任何轮询逻辑 | 删除开关，或实现 `expo-background-fetch` 并说明 Android 限制 |
| P2-7 | `deploy/nginx/eatzy-beta-8443.conf:33-40`、`:42-47`、`:75-78`；prod 同构 | `location` 内出现 `add_header` 会**取消继承** server 级安全头；`location = /` 用 `add_header Content-Type` 是误用（`return` 阶段不生效） | 把安全头抽成 `include snippets/eatzy-security.conf` 在每个 location 重复引入；`location = /` 改 `default_type application/json; return 200 ...;` |
| P2-8 | `deploy/nginx/eatzy-beta-8443.conf:14-31` | 内测 8443 未下发 HSTS，与隐私政策 `:367`「服务端启用 HSTS」不一致 | 内测也加 `add_header Strict-Transport-Security "max-age=31536000" always;`（灰云直连，风险可控） |
| P2-9 | `apps/server/.env.example:18` | `UPLOAD_DIR=/tmp/eatzy-uploads` 与 `ProtectSystem=strict`（`eatzy.service:28`）冲突：`/tmp` 在 strict 下只读 | 示例改为 `./uploads`，并注明生产必须用 `ReadWritePaths` 内的目录 |
| P2-10 | `deploy/systemd/eatzy.service:22-23` | `MemoryHigh=450M` / `MemoryMax=600M`，sharp 处理大图时峰值可能触顶被 OOM kill | 观察一次真实上传的 RSS；必要时 `MemoryMax=800M` 并保留 swap |
| P2-11 | `apps/mobile/app/family/invite.tsx:34-40` | 真机模式首次进入不自动生成邀请码，显示「——」；没有 `GET invite-code` 路由 | 进入页面自动调一次 `createInviteCode`，或服务端补查询接口 |
| P2-12 | `apps/mobile/src/services/remote.ts:209-215` | 菜库固定 `pageSize: 100`（契约上限），超过 100 道菜静默截断 | 加「加载更多」或服务端 cursor 分页 |
| P2-13 | `apps/mobile/src/store/useAppStore.ts:436-456` | refresh token 存 AsyncStorage（明文），已安装的 `expo-secure-store` 未使用 | 把 tokens 迁到 `SecureStore`（Web 平台回退 AsyncStorage） |
| P2-14 | `assets/store-copy.json:8` vs `apps/mobile/app.json:17`、`:26` | store-copy 的 `bundleId` 是 `com.<你的域名>.eatzy`，实际是 `com.eatzy.app` | 统一为 `com.eatzy.app`，避免提审信息与包名不符 |
| P2-15 | `apps/mobile/app.json:9`、`:19`、`:26` | 图标/自适应图标用 `brand-logo.jpeg`（JPEG 2048²，1MB），Expo 要求 1024×1024 PNG（Android 前景还需透明通道） | 导出 1024×1024 PNG 替换，再跑一次 `expo prebuild` 验证 |
| P2-16 | `apps/mobile/src/services/remote.ts:62-74` | `requestVoid` 靠错误文案 `'服务端没有返回内容'` 判断 204，文案一改就全炸 | 在 `ApiError` 上加 `status` 字段，按 `status === 204` 判断 |
| P2-17 | `deploy/nginx/eatzy-prod-443.conf:9-13` | 80 端口无条件 301，若将来改用 HTTP-01 签证书会失败（当前 DNS-01 不受影响） | 为 `/.well-known/acme-challenge/` 加 `location` 放行 |

---

## 5. 跨端契约核对矩阵

> 说明：`✓` 表示路径、方法、请求体 Zod、响应 Zod 与客户端解析全部一致；未列出的辅助路由（`GET /v1/version`）移动端未使用，无契约风险。

### 5.1 认证（A1–A10）

| # | 路由 | 方法 | 移动端调用 | 响应 schema | 结果 |
|---|---|---|---|---|---|
| A1 | `/v1/auth/register` | POST | `authApi.register` | `AuthSessionResponseSchema` | ✓ |
| A2 | `/v1/auth/login` | POST | `authApi.login` | `AuthSessionResponseSchema` | ✓ |
| A3 | `/v1/auth/login/apple` | POST | `authApi.loginWithApple` | `AuthSessionResponseSchema` | ✓ |
| A4 | `/v1/auth/refresh` | POST | `refreshRemote` | `TokenPairSchema` | ✓ |
| A5 | `/v1/auth/logout` | POST | `authApi.logout` | 204/空体 | ✓ |
| A6 | `/v1/auth/me` | GET | `authApi.me` | `MeResponseSchema` | ✓ |
| A7 | `/v1/auth/me` | PATCH | `updateProfileRemote` | `z.unknown` → `user` 再校验 | ✓ |
| A8 | `/v1/auth/me/delete-request` | POST | `requestAccountDeletionRemote` | `DeleteAccountResponseSchema` | ✓ |
| A9 | `/v1/auth/me/cancel-delete` | POST | `cancelAccountDeletionRemote` | 空体 | ✓ |
| A10 | `/v1/auth/password-reset` | POST | `passwordResetRemote` | 202/空体 | ✓（功能空壳，见 P1-6） |

### 5.2 家庭（F1–F8）

| # | 路由 | 方法 | 移动端调用 | 响应 schema | 结果 |
|---|---|---|---|---|---|
| F1 | `/v1/families` | POST | `familyApi.create` | `FamilySchema` | ✓ |
| F2 | `/v1/families` | GET | `listFamiliesRemote` | `FamilyListResponseSchema` | ✓ |
| F3 | `/v1/families/join` | POST | `joinFamilyRemote` | `JoinFamilyResponseSchema` | ✓ |
| F4 | `/v1/families/:fid/invite-code` | POST | `familyApi.createInviteCode` | `InviteCodeResponseSchema` | ✓ |
| F5 | `/v1/families/:fid/members` | GET | `listMembersRemote` | `FamilyMembersResponseSchema` | ✓ |
| F6 | `/v1/families/:fid/members/:uid` | PATCH | `updateMemberRoleRemote` | `FamilyMemberSchema` | ✓ |
| F7 | `/v1/families/:fid/members/:uid` | DELETE | `removeMemberRemote` | 空体 | ✓ |
| F8 | `/v1/families/:fid/leave` | POST | `leaveFamilyRemote` | `LeaveFamilyResponseSchema` | ✓ |

### 5.3 菜品（D1–D7）

| # | 路由 | 方法 | 移动端调用 | 响应 schema | 结果 |
|---|---|---|---|---|---|
| D1 | `/v1/families/:fid/dishes` | GET | `listDishesRemote` | `DishListResponseSchema` | ✓ |
| D2 | `/v1/families/:fid/dishes` | POST | `createDishRemote` | `DishDetailSchema` | ✓ |
| D3 | `/v1/families/:fid/dishes/:did` | GET | `dishDetailRemote` | `DishDetailSchema` | ✓ |
| D4 | `/v1/families/:fid/dishes/:did` | PATCH | `updateDishRemote` | `DishDetailSchema` | ✓ |
| D5 | `/v1/families/:fid/dishes/:did` | DELETE | `deleteDishRemote` | 空体 | ✓ |
| D6 | `/v1/families/:fid/dishes/:did/reviews` | GET | 未调用（详情已内嵌） | — | ✓（无风险） |
| D7 | `/v1/families/:fid/uploads` | POST | `uploadDishImageRemote` | `UploadImageResponseSchema` | ✓（URL 取值见 P0-1；头像误用见 P1-1） |

### 5.4 点单 / 审批 / 买菜（O1–O14）

| # | 路由 | 方法 | 移动端调用 | 响应 schema | 结果 |
|---|---|---|---|---|---|
| O1 | `/v1/families/:fid/orders` | GET | `listOrdersRemote` | `OrderListResponseSchema` | ✓ |
| O2 | `/v1/families/:fid/orders` | POST | `createOrderRemote` | `CreateOrAppendOrderResponseSchema` | ✓ |
| O3 | `/v1/families/:fid/orders/:oid` | GET | `orderDetailRemote` | `MealOrderSchema` | ✓ |
| O4 | `.../orders/:oid/items/:iid` | PATCH | `updateOrderItemRemote` | 空体（忽略 `OrderItem`） | ✓ |
| O5 | `.../orders/:oid/items/:iid` | DELETE | `withdrawOrderItemRemote` | 空体 | ✓ |
| O6 | `.../items/:iid/decision` | POST | `decideItemRemote` | `OrderItemSchema` → 再拉 detail | ✓ |
| O7 | `.../orders/:oid/lock` | POST | `lockOrderRemote` | `MealOrderSchema` | ✓ |
| O8 | `.../orders/:oid/approve` | POST | `approveOrderRemote` | `ApproveOrderResponseSchema` | ✓ |
| O9 | `.../orders/:oid/unlock` | POST | `unlockOrderRemote` | `MealOrderSchema` | ✓ |
| O10 | `.../orders/:oid/complete` | POST | `completeOrderRemote` | `MealOrderSchema` | ✓ |
| O11 | `.../orders/:oid/shopping-list` | GET | `shoppingListRemote` | `ShoppingListResponseSchema` | ✓ |
| O12 | `.../shopping-list/items/:iid` | PATCH | `toggleShoppingItemRemote` | `ShoppingListItemSchema` | ✓ |
| O13 | `.../shopping-list/items` | POST | `addManualShoppingItemRemote` | `ShoppingListItemSchema` | ✓ |
| O14 | `.../orders/:oid/reviews` | POST | `createReviewRemote` | 空体 | ✓ |

### 5.5 设备与系统

| # | 路由 | 方法 | 移动端调用 | 结果 |
|---|---|---|---|---|
| X1 | `/v1/devices/push-token` | POST | **未调用**（推送按计划延后） | ✓（无契约风险，但见 P2-6/状态说明） |
| — | `/v1/healthz` | GET | `systemApi.healthz` | ✓ |
| — | `/v1/version` | GET | 未调用 | ✓ |

### 5.6 WS（10 个业务事件）

`ORDER_SUBMITTED`、`ORDER_ITEM_DECIDED`、`ORDER_LOCKED`、`ORDER_UNLOCKED`、`ORDER_APPROVED`、`ORDER_COMPLETED`、`SHOPPING_ITEM_BOUGHT`、`DISH_CREATED`、`DISH_UPDATED`、`FAMILY_MEMBER_CHANGED`：事件名取自 `WS_EVENTS` 常量，payload 由 `realtime.service.emitToFamily` 统一补 `familyId`，客户端逐条 `safeParse` —— **全部一致**。`AUTH` / `AUTH_OK` / `AUTH_ERROR` 握手与 5s 超时也一致。唯一问题是断线恢复（P1-7）。

---

## 6. 合规页专项结论（Pi 的两个关注点）

### 6.1 「注销后匿名化保留历史订单」是否站得住

**结论：方向站得住，但需要修 4 处，否则「匿名化」名不副实。**

站得住的部分：
- 订单是多人共同产生的记录，整条删除会让其他家人的买菜清单与历史出现缺口，这个理由在 `:515` 写得清楚，符合「最小必要 + 不影响他人权益」的合规逻辑。
- 实现确实做了实质匿名化：`users.anonymize` 把邮箱替换为 `deleted+<id>@invalid`、昵称改为「已注销用户」、`avatarUrl` 置空、`deleteRequestedAt` 清空（`drizzle-repositories.ts:324-336`）；`credentials`、`external_identities`、`refresh_tokens`、`device_push_tokens` 全部物理删除（`account-purge.service.ts:100-110`）。留下的 `requester_id` / `created_by` 只是指向已匿名化行的 UUID，属于假名化标识，不再是「可识别到自然人」的信息。

必须修的部分：
1. **批处理没跑**（P0-2）：再完美的匿名化逻辑，不执行等于零。这是本项最大的合规漏洞。
2. **照片没删**（P1-4）：附录 B 白纸黑字写「注销后随账号一并删除」，实现没删。照片是最具可识别性的内容，这一条不改，整个「匿名化」叙事会被审核质疑。
3. **文案自相矛盾**（P1-3）：`:495` 与 `:496` 必须二选一，按实现改成「冷静期内仍可登录撤回」。
4. **备份没加密且多留 7 天**（P1-5）：备份里是未匿名的原始数据，承诺「加密、7 天」而实际「明文、14 天」，属于对留存期限与安全措施的不实陈述。

另外建议在 `:515` 补一句「保留的是不含你个人信息的订单条目，创建者统一显示为『已注销用户』」，把「匿名化」的定义说透，避免用户理解为「我的订单还在，只是换个名字」。

### 6.2 「免费个人工具、无 SLA」的免责边界是否足够

**结论：基本足够，属于个人开发者 MVP 的合理水平；补 2 条更稳。**

已到位的部分：
- `terms-of-service.html:351` 明确「个人开发者运营的免费家庭工具，不承诺 7×24 无中断，也不提供商业级 SLA」，并提示「勿作为唯一菜谱/采购记录载体，重要内容自行另存」——这是免责条款的核心，写得直接、可执行。
- `:381-383` 的不可抗力、间接损失免责，以及「不排除依法不能排除的责任（故意/重大过失、人身损害）」的 carve-out，符合《民法典》合同编与消保法的强制性规定边界，没有写成「一切责任全免」的无效条款。
- 食品安全场景有单独提示（ToS 第 10 条 callout），没有把「做菜翻车」的责任兜到自己身上。

建议补强（P2，不阻塞）：
1. 在 `:351` 后加一句「我们可能在不另行通知的情况下调整、暂停或终止服务；重大变更会提前在 App 内公告」——免费工具必须有单方变更/终止权，否则用户可主张「永久免费」。
2. 在 `:382` 的「数据损失」后补「建议你定期自行导出重要内容」，与 `:351` 的「自行另存」呼应，强化用户减损义务。
3. 若未来接入任何付费（哪怕打赏/订阅），`免费` 与「无 SLA」的表述需要同步复核，避免被认定为虚假宣传。

**关于「免费」与 App Store 的关系**：免费 + 无内购不影响审核；但 `assets/store-copy.json` 的 `demoAccount` 与合规 URL 必须先落地（P1-8），否则 2.1/5.1.1 会先卡住，轮不到看免责条款。

---

## 7. 明确通过项（避免误伤 / 返工）

以下是我重点怀疑后**确认没有问题**的点，修复时不要动：

1. **socket.io path `/ws` 与 Nginx `location /ws/` 匹配**：`engine.io-client` 默认 `addTrailingSlash: true`，会把 `/ws` 规范成 `/ws/`，不会 404。
2. **`requesterName` 不是恒为「已注销用户」**：`drizzle-repositories.ts:1119-1131` 的 `orderItems.listForOrder` 确实 join 了 `users`，正常用户能拿到昵称。
3. **`mealDate` 的 `date` 列返回 string**：与 `CalendarDateSchema` 一致，没有 Date 对象序列化问题。
4. **Apple identityToken 校验**：`apple-token-verifier.ts` 做了 RS256 + JWKS + `iss`/`aud`/`exp` 完整校验，不是「解 payload 就信」的假校验。
5. **SQL 迁移幂等**：`0000_init.sql` 使用 `IF NOT EXISTS` / `DO $$` 守卫，重复执行不会炸。
6. **厨房模式防误触/常亮**：`cook/[orderId].tsx` 有 `useKeepAwake`、`gestureEnabled: false`、`BackHandler` 二次确认、大触控区，符合「湿手/戴手套」场景，无需改。
7. **Nginx WebSocket upgrade**：`proxy_http_version 1.1` + `Upgrade`/`Connection $connection_upgrade` + `map` 都在，长连接配置正确。
8. **Nginx 上传体积**：`client_max_body_size 8m` 与移动端压缩后的 WebP 体积匹配，不会 413。
9. **systemd 沙箱**：`ProtectSystem=strict` + `ReadWritePaths=/data/eatzy/uploads` + `User=eatzy` 的组合是自洽的（前提是 P0-3 修好属主）。
10. **ToS 责任限制的 carve-out**：没有写成无效的「全免责」，保留了对故意/重大过失与人身损害的责任，边界正确。

---

## 8. 放行建议与修复顺序

**建议顺序（按「改一行就能验证」优先）**

1. **P0-1**（配置 + 客户端兜底）→ 立刻能通过「真机看封面/改头像」验证。
2. **P0-2**（加调度）→ 用一条过期测试账号跑一次 purge 验证。
3. **P0-3 / P0-4**（部署脚本）→ 在全新 VM 上完整跑一遍 setup + deploy。
4. **P1-1 / P1-2**（头像权限 + Apple 注销）→ 用食客账号与 Apple 账号各走一遍。
5. **P1-3 / P1-4 / P1-5 / P1-9**（合规文案与实现对齐）→ 改文案或改实现，二选一，不能两头空。
6. **P1-6 / P1-7**（找回密码空壳、WS 恢复）→ 隐藏入口或补实现；WS 用「等 16 分钟再点单」验证。
7. **P1-8**（上架物料）→ 提审前逐项替换，进发布检查单。
8. P2 按迭代排期，不阻塞本次放行。

**修复后必须复验的 7 条**

| # | 场景 | 通过标准 |
|---|---|---|
| 1 | 大厨上传菜品照片 → 列表/详情 | 封面正常显示；接口返回的 `coverUrl` 以 `https://` 开头且含 `/uploads/` |
| 2 | 食客改头像 | 返回 200，重启 App 后头像仍在 |
| 3 | Apple-only 账号注销 | 不输入密码也能提交；30 天内可登录撤回 |
| 4 | 过期账号 purge | `users.status='deleted'`、`delete_requested_at IS NULL`、凭证为空、菜品图片文件已删除 |
| 5 | 全新 Ubuntu 24.04 部署 | setup + deploy 全程无 `Permission denied`；`systemctl is-active eatzy` = `active`；`curl /v1/healthz` = 200 |
| 6 | Nginx 合规页 | `curl -I https://api:8443/legal/privacy-policy.html` 含 HSTS/nosniff/X-Frame-Options/Referrer-Policy |
| 7 | WS 断线恢复 | 挂机 16 分钟后点单，另一端仍能收到 toast；状态从 `rejected` 自动回到 `online` |

---

## 9. 最终结论

# 有条件通过（修完 P0/P1 即放行）

- **跨端契约层**：干净。42 条 REST 路由 + 10 个 WS 事件的路径、方法、请求体、响应 Zod 全部对齐，未发现运行期契约错配；无需返工 `remote.ts` / `api-client.ts` 的契约映射。
- **真正阻塞上线的是 4 个 P0**：上传地址配置（裂图 + 头像 400）、注销批处理未调度（删除权承诺落空）、部署脚本两处权限死锁（首次发布失败）。这 4 条不修，MVP 不能交付。
- **9 个 P1 是「上线即可被触发」的功能/合规缺口**：食客头像 403、Apple 用户注销被卡、找回密码空壳、WS 15 分钟后静默失效、合规文案与实现不一致、上架物料占位符。建议与 P0 同批修复。
- **17 个 P2 可延后**，不阻塞放行，但建议把 P2-13（token 存储）、P2-7/P2-8（Nginx 安全头）、P2-15（图标格式）排进第一次迭代。

修完 P0 + P1 后，建议由指挥官按第 8 节的 7 条复验清单逐条打勾，再正式交付 MVP v1.0。

---

*本报告为只读审查产出，未修改任何代码文件、未修改 `docs/status.md`、未执行 `git commit`。*
