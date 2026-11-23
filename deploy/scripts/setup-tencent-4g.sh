#!/usr/bin/env bash
# 易吃（Eatzy）腾讯云 4GB Ubuntu 22.04/24.04 原生环境初始化脚本（无 Docker）
# 用法（通过 Tailscale 登录服务器后执行）：
#   sudo bash /opt/eatzy/deploy/scripts/setup-tencent-4g.sh
#
# 本脚本是幂等设计，已安装的组件不会重复破坏。

set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "请使用 sudo 运行本脚本" >&2
  exit 1
fi

echo "==> 1/7 配置 2GB Swap（防 4GB 突发 OOM）"
if ! swapon --show | grep -q '/swapfile'; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
sysctl -w vm.swappiness=10 >/dev/null
echo 'vm.swappiness=10' > /etc/sysctl.d/99-eatzy-swap.conf

echo "==> 2/7 创建业务系统用户与数据目录"
id -u eatzy >/dev/null 2>&1 || useradd --system --home-dir /opt/eatzy --shell /usr/sbin/nologin eatzy
mkdir -p /opt/eatzy /etc/eatzy/certs /data/eatzy/uploads /data/backups/postgres
chown -R eatzy:eatzy /data/eatzy/uploads

echo "==> 3/7 安装基础工具、Nginx 与 PostgreSQL 16"
apt-get update -y
apt-get install -y curl ca-certificates gnupg lsb-release nginx ufw jq rsync

if ! command -v node >/dev/null 2>&1 || ! node -v | grep -q '^v22\.'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

corepack enable || npm install -g pnpm@11.6.0 --registry=https://registry.npmmirror.com

if ! dpkg -l | grep -q postgresql-16; then
  install -d /usr/share/postgresql-common/pgdg
  curl -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc --fail \
    https://www.postgresql.org/media/keys/ACCC4CF8.asc
  echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $(lsb_release -cs)-pgdg main" \
    > /etc/apt/sources.list.d/pgdg.list
  apt-get update -y
  apt-get install -y postgresql-16
fi

echo "==> 4/7 调优 PostgreSQL 16（适配 4GB 内存，仅监听 127.0.0.1）"
PG_CONF_DIR="/etc/postgresql/16/main/conf.d"
mkdir -p "${PG_CONF_DIR}"
cat > "${PG_CONF_DIR}/99-eatzy-4g.conf" <<'EOF'
listen_addresses = '127.0.0.1'
shared_buffers = 256MB
effective_cache_size = 1GB
work_mem = 4MB
maintenance_work_mem = 64MB
max_connections = 50
EOF
systemctl enable --now postgresql
systemctl reload postgresql

echo "==> 5/7 安装每日 pg_dump 备份任务（保留 14 天）"
cat > /usr/local/bin/eatzy-pg-backup.sh <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="/data/backups/postgres/eatzy-${STAMP}.sql.gz"
sudo -u postgres pg_dump eatzy | gzip -9 > "${OUT}"
find /data/backups/postgres -name 'eatzy-*.sql.gz' -mtime +14 -delete
EOF
chmod +x /usr/local/bin/eatzy-pg-backup.sh
cat > /etc/cron.d/eatzy-pg-backup <<'EOF'
30 3 * * * root /usr/local/bin/eatzy-pg-backup.sh >/var/log/eatzy-pg-backup.log 2>&1
EOF

echo "==> 6/7 配置 UFW 防火墙（公网仅开 8443/443，运维 SSH 仅走 Tailscale 网卡）"
if ip link show tailscale0 >/dev/null 2>&1; then
  ufw allow in on tailscale0 to any port 22 proto tcp comment 'SSH via Tailscale only'
else
  echo "⚠️  未检测到 tailscale0，暂保留 22 端口防锁死；接入 Tailscale 后请手工删除公网 22 规则"
  ufw allow 22/tcp
fi
ufw allow 8443/tcp comment 'Eatzy Beta HTTPS'
ufw allow 443/tcp comment 'Eatzy Prod HTTPS'
ufw --force enable

echo "==> 7/7 基础环境初始化完成！"
cat <<'NEXT'

接下来只需 4 步即可上线：
1. 创建数据库与账号（请替换强密码）：
   sudo -u postgres psql -c "CREATE USER eatzy WITH PASSWORD '请替换为强密码';"
   sudo -u postgres psql -c "CREATE DATABASE eatzy OWNER eatzy;"
   sudo -u postgres psql -d eatzy -c "CREATE EXTENSION IF NOT EXISTS citext;"

2. 填写环境变量 /etc/eatzy/server.env（可复制 apps/server/.env.example，设置权限 chmod 600）。

3. 用 acme.sh + Cloudflare DNS-01 免费签证书（无需 80 端口，见 deploy/README.md）。

4. 在本机 Mac 执行：
   bash deploy/scripts/deploy-via-tailscale.sh <服务器Tailscale_IP>
NEXT
