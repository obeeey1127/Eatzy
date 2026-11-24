#!/usr/bin/env bash
# 从本机 Mac 经 Tailscale 私网一键同步代码、执行迁移并滚动重启 Eatzy 服务
# 用法：
#   bash deploy/scripts/deploy-via-tailscale.sh 100.x.x.x [ssh用户, 默认 ubuntu]

set -euo pipefail

TARGET_IP="${1:-}"
SSH_USER="${2:-ubuntu}"
REMOTE_DIR="/opt/eatzy"

if [[ -z "${TARGET_IP}" ]]; then
  echo "用法: bash deploy/scripts/deploy-via-tailscale.sh <Tailscale_IP> [ssh_user]" >&2
  exit 1
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

echo "==> 1/4 本地构建校验 (@eatzy/shared & @eatzy/server)"
(cd "${ROOT_DIR}" && pnpm build:shared && pnpm build:server)

echo "==> 2/4 通过 Tailscale (${SSH_USER}@${TARGET_IP}) 同步代码与静态合规页"
rsync -az --delete \
  --exclude '.git' \
  --exclude '.pi' \
  --exclude 'node_modules' \
  --exclude 'apps/mobile' \
  --exclude '.env' \
  --exclude '.env.*' \
  "${ROOT_DIR}/" "${SSH_USER}@${TARGET_IP}:${REMOTE_DIR}/"

echo "==> 3/4 远端安装依赖、构建并执行 SQL 迁移"
ssh "${SSH_USER}@${TARGET_IP}" bash -s <<'REMOTE'
set -euo pipefail
cd /opt/eatzy
pnpm install --frozen-lockfile --filter @eatzy/shared --filter @eatzy/server
pnpm --filter @eatzy/shared build
pnpm --filter @eatzy/server build

if sudo -n test -f /etc/eatzy/server.env; then
  sudo -n -u eatzy bash -c '
    set -euo pipefail
    set -a
    source /etc/eatzy/server.env
    set +a
    for sql_file in /opt/eatzy/apps/server/drizzle/*.sql; do
      echo "  -> 执行迁移: $(basename "${sql_file}")"
      psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 -f "${sql_file}"
    done
  '
fi

sudo -n systemctl restart eatzy
sleep 2
curl -fsS http://127.0.0.1:3000/v1/healthz
echo ""
REMOTE

echo "==> 4/4 部署完成！服务健康检查通过。"
