# 易吃（Eatzy）4GB 腾讯云部署与真机打包手册

本手册面向 **个人开发者 · 已有 4GB 腾讯云主机 + Tailscale 组网 + Cloudflare 托管域名**，内测期 **¥0 新增成本**即可让国内家人无梯子直连使用。

---

## 一、腾讯云 4GB 服务器首次初始化（约 5 分钟）

### 1. 登录服务器并运行初始化脚本
通过你的 Tailscale 内网 IP（`100.x.x.x`）登录腾讯云主机：

```bash
ssh ubuntu@100.x.x.x
# 首次把本仓库 deploy 目录同步上去后执行：
sudo bash /opt/eatzy/deploy/scripts/setup-tencent-4g.sh
```

脚本会自动完成：
- 配置 **2GB Swap**（`vm.swappiness=10`）防突发 OOM；
- 原生安装 **Node 22 LTS + pnpm + PostgreSQL 16 + Nginx**（零 Docker 内存开销）；
- 调优 PostgreSQL（`shared_buffers=256MB`，仅监听 `127.0.0.1`）；
- 配置每日凌晨 3:30 自动 `pg_dump` 备份（保留 14 天）；
- 配置 UFW 防火墙：仅公网放行 `8443` / `443`，SSH 仅走 `tailscale0` 私网网卡。

> ⚠️ 请同时在**腾讯云控制台 → 防火墙/安全组**放行 TCP `8443`（内测）和 `443`（正式）。

### 2. 创建数据库与环境变量
```bash
sudo -u postgres psql -c "CREATE USER eatzy WITH PASSWORD '请替换为32位强密码';"
sudo -u postgres psql -c "CREATE DATABASE eatzy OWNER eatzy;"
sudo -u postgres psql -d eatzy -c "CREATE EXTENSION IF NOT EXISTS citext;"
```

创建 `/etc/eatzy/server.env`（`sudo chmod 600 /etc/eatzy/server.env && sudo chown eatzy:eatzy /etc/eatzy/server.env`）：
```env
NODE_ENV=production
HOST=127.0.0.1
PORT=3000
DATABASE_URL=postgresql://eatzy:请替换为32位强密码@127.0.0.1:5432/eatzy
JWT_ACCESS_SECRET=<openssl rand -hex 32 生成>
JWT_REFRESH_SECRET=<openssl rand -hex 32 生成>
JWT_ACCESS_TTL_SECONDS=900
JWT_REFRESH_TTL_DAYS=30
APPLE_BUNDLE_ID=com.eatzy.app
UPLOAD_DIR=/data/eatzy/uploads
UPLOAD_PUBLIC_BASE_URL=https://api.你的域名:8443/uploads
PURGE_SCHEDULER_ENABLED=true
APP_LATEST_VERSION=0.1.0
APP_MIN_SUPPORTED_VERSION=0.1.0
APP_ANDROID_APK_URL=
```

### 3. Cloudflare 灰云直连 + DNS-01 免费签发 HTTPS 证书（绕开未备案 80/443 拦截）
1. 在 Cloudflare 控制台添加一条 A 记录：`api.你的域名` → 你的腾讯云公网 IP，**务必关闭橙云代理（显示 ☁️ 灰云 DNS Only）**！
2. 在 Cloudflare 创建一张最小权限 API Token（`Zone:DNS:Edit`），在服务器用 `acme.sh` 签发并自动续期 Let's Encrypt 证书（完全不需要 80 端口）：

```bash
curl https://get.acme.sh | sh -s email=你的邮箱@example.com
export CF_Token="你的Cloudflare_DNS_Edit_Token"
~/.acme.sh/acme.sh --issue --dns dns_cf -d api.你的域名 --server letsencrypt
sudo ~/.acme.sh/acme.sh --install-cert -d api.你的域名 \
  --fullchain-file /etc/eatzy/certs/fullchain.pem \
  --key-file       /etc/eatzy/certs/privkey.pem \
  --reloadcmd      "systemctl reload nginx"
```

### 4. 启用 Nginx（内测 8443）与 systemd
```bash
sudo cp /opt/eatzy/deploy/nginx/eatzy-beta-8443.conf /etc/nginx/sites-available/eatzy.conf
sudo sed -i 's/api\.YOUR_DOMAIN\.com/api.你的域名/g' /etc/nginx/sites-available/eatzy.conf
sudo ln -sf /etc/nginx/sites-available/eatzy.conf /etc/nginx/sites-enabled/eatzy.conf
sudo nginx -t && sudo systemctl reload nginx

sudo cp /opt/eatzy/deploy/systemd/eatzy.service /etc/systemd/system/eatzy.service
sudo systemctl daemon-reload && sudo systemctl enable --now eatzy
```

---

## 二、日常一键发布（在你的 Mac 上执行）

> **前置权限配置（一次性，防非交互 SSH 报 sudo 密码错误）**：
> 代码目录 `/opt/eatzy` 归部署用户（默认 `ubuntu`）所有，`/data/eatzy/uploads` 与 `/etc/eatzy/server.env`（600）归运行用户 `eatzy` 所有。请在服务器上运行 `sudo visudo -f /etc/sudoers.d/eatzy-deploy` 添加：
> ```text
> ubuntu ALL=(eatzy) NOPASSWD: /usr/bin/bash
> ubuntu ALL=(root) NOPASSWD: /usr/bin/systemctl restart eatzy, /usr/bin/test -f /etc/eatzy/server.env
> ```

```bash
bash deploy/scripts/deploy-via-tailscale.sh 100.x.x.x ubuntu
```

完成后验证外网直连：
```bash
curl https://api.你的域名:8443/v1/healthz
```

---

## 三、移动端预览与双端打包（免本地 Xcode / Android Studio）

### 方式 A：在家 Wi-Fi 下手机秒预览（¥0，iOS + Android 均可）
1. 手机安装免费的 **Expo Go** App。
2. 复制 `apps/mobile/.env.example` 为 `apps/mobile/.env`：
   - **离线演示模式（不连服务器直接体验全流程）**：`EXPO_PUBLIC_USE_MOCK=true`
   - **真机联调你的腾讯云服务器**：`EXPO_PUBLIC_USE_MOCK=false` + `EXPO_PUBLIC_API_URL=https://api.你的域名:8443`
3. 在 Mac 终端运行 `pnpm dev:mobile`，用手机扫码即可热重载体验！

### 方式 B：云端打出可直发家人的安卓 APK（¥0，EAS Build 免费档）
```bash
npx eas-cli login
cd apps/mobile
EXPO_PUBLIC_USE_MOCK=false EXPO_PUBLIC_API_URL=https://api.你的域名:8443 npx eas-cli build -p android --profile apk
```
构建完成后会生成 APK 下载链接/二维码，直接发到家庭群即可安装（请务必妥善备份 EAS 托管的 Android Keystore）。

### 方式 C：正式上架切换 443（ICP + App 备案通过后）
1. 将 `/etc/nginx/sites-available/eatzy.conf` 换为 `deploy/nginx/eatzy-prod-443.conf` 并 `nginx -t && systemctl reload nginx`。
2. 更新 `/etc/eatzy/server.env` 中的 `UPLOAD_PUBLIC_BASE_URL` 去掉 `:8443`（如 `https://api.你的域名/uploads`）并重启 `sudo systemctl restart eatzy`。
3. 购买 Apple Developer Program（$99/年）后执行 `npx eas-cli build -p ios --profile production` 与 `eas submit` 推送 TestFlight / App Store。

---

## 四、正式提交 App Store 上架前 10 项必检替换清单

1. **真实客服邮箱**：将 `legal/privacy-policy.html`、`legal/terms-of-service.html` 及 `apps/mobile/app/settings/about.tsx` 中的 `support@example.com` 替换为真实长期可用邮箱，并删除 HTML 页内的「替换处说明」提示框。
2. **正式合规页 URL**：将 `assets/store-copy.json` 与 `apps/mobile/src/content/onboarding.ts` 中的 `privacyPolicyUrl`、`termsOfServiceUrl` 替换为真实域名并验证 `curl -I https://api.你的域名/legal/privacy-policy.html` 返回 200 且含 HSTS/安全头。
3. **ICP + 工信部 App 备案号**：回填至 `legal/` 页脚及 App Store Connect「China mainland」字段。
4. **审核专用 Demo 账号**：在生产库创建审核家庭（含 3~8 道菜与 2 条点单），把真实账号密码填入 `assets/store-copy.json → demoAccount` 及 App Store Connect Review Notes。
5. **1024×1024 PNG 图标**：将 `apps/mobile/assets/brand-logo.jpeg` 导出为 1024×1024 PNG（无透明通道供 iOS 商店图标，另备前景透明 PNG 供 Android Adaptive Icon）并更新 `apps/mobile/app.json`。
6. **生产环境变量核对**：确认 `UPLOAD_PUBLIC_BASE_URL` 为 `https://.../uploads`、`JWT_*_SECRET` 为随机 64 位 hex、`PURGE_SCHEDULER_ENABLED=true`。
7. **注销清理验证**：测试账号执行 `sudo -u eatzy /usr/local/bin/eatzy-purge-accounts.sh` 验证冷静期届满账号匿名化与头像文件删除。
8. **真机权限实测**：验证大厨传菜品图、食客改头像（`POST /v1/auth/me/avatar`）、Apple 登录用户留空密码注销均返回 200。
9. **Android Keystore 离线备份**：下载并妥善保管 EAS 托管的签名密钥。
10. **数据备份恢复演练**：抽查 `/data/backups/postgres/eatzy-*.sql.gz` 权限为 `600` 并演练一次恢复。
