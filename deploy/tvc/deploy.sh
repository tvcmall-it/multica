#!/usr/bin/env bash
set -euo pipefail

# TVC Multica 一键部署/更新脚本。
# 依赖同目录下的 docker-compose.selfhost.yml、docker-compose.override.yml 和 .env。
# 用法:
#   ./deploy.sh                    使用 .env 中的 MULTICA_IMAGE_TAG 部署/更新
#   ./deploy.sh tvc-v1.0.1         更新 .env 中的 MULTICA_IMAGE_TAG 并部署
#   ./deploy.sh restart            重启服务
#   ./deploy.sh status             查看容器状态和健康检查
#   ./deploy.sh logs [service]     查看日志（默认 backend）
#   ./deploy.sh down               停止服务

BASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$BASE_DIR"

COMPOSE_FILES=(-f docker-compose.selfhost.yml -f docker-compose.override.yml)
BACKUP_DIR="$BASE_DIR/backups"
ENV_FILE="$BASE_DIR/.env"

env_get() {
  local key="$1"
  if [ -f "$ENV_FILE" ]; then
    grep -E "^${key}=" "$ENV_FILE" | head -1 | cut -d= -f2- || true
  fi
}

env_set() {
  local key="$1" value="$2"
  python3 - "$ENV_FILE" "$key" "$value" <<'PY'
import sys
from pathlib import Path
path = Path(sys.argv[1])
key, value = sys.argv[2], sys.argv[3]
lines = path.read_text().splitlines() if path.exists() else []
out = []
found = False
for line in lines:
    if line.startswith(key + "="):
        if not found:
            out.append(f"{key}={value}")
            found = True
    else:
        out.append(line)
if not found:
    out.append(f"{key}={value}")
path.write_text("\n".join(out) + "\n")
PY
}

compose() {
  docker compose "${COMPOSE_FILES[@]}" "$@"
}

require_files() {
  local missing=0
  for f in docker-compose.selfhost.yml docker-compose.override.yml .env; do
    if [ ! -f "$BASE_DIR/$f" ]; then
      echo "错误: 缺少部署文件 $BASE_DIR/$f" >&2
      missing=1
    fi
  done
  [ "$missing" -eq 0 ]
}

health_url() {
  local port="${BACKEND_PORT:-$(env_get PORT)}"
  port="${port:-8080}"
  echo "http://127.0.0.1:${port}/readyz"
}

wait_healthy() {
  local url
  url="$(health_url)"
  echo "等待健康检查: $url"
  for _ in $(seq 1 60); do
    if curl -fsS "$url" >/dev/null 2>&1; then
      echo "健康检查通过: $(curl -fsS "$url")"
      return 0
    fi
    sleep 2
  done
  echo "健康检查超时: $url" >&2
  return 1
}

backup_db() {
  local db_url="$1"
  if [ -z "$db_url" ]; then
    echo "警告: .env 未配置 DATABASE_URL，跳过数据库备份" >&2
    return 0
  fi
  mkdir -p "$BACKUP_DIR"
  local file="$BACKUP_DIR/db-$(date +%F-%H%M%S).sql.gz"
  echo "备份数据库到: $file"
  if docker run --rm postgres:17-alpine pg_dump "$db_url" | gzip > "$file"; then
    echo "数据库备份完成"
    return 0
  fi
  rm -f "$file"
  echo "警告: 数据库备份失败，继续部署" >&2
  return 0
}

deploy() {
  local target_tag="${1:-}"
  require_files

  local prev_tag current_tag
  prev_tag="$(env_get MULTICA_IMAGE_TAG)"
  if [ -n "$target_tag" ]; then
    if [[ ! "$target_tag" =~ ^tvc-v[A-Za-z0-9._-]+$ ]]; then
      echo "错误: 镜像标签必须以 tvc-v 开头且只包含字母、数字、. _ -: $target_tag" >&2
      exit 1
    fi
    current_tag="$target_tag"
  else
    current_tag="$prev_tag"
  fi
  if [ -z "$current_tag" ]; then
    echo "错误: 未指定镜像标签，且 .env 中没有 MULTICA_IMAGE_TAG" >&2
    exit 1
  fi

  echo "当前版本: ${prev_tag:-无} -> 目标版本: $current_tag"

  # 已有服务运行时，先备份数据库。
  if [ -n "$(compose ps -q backend 2>/dev/null || true)" ]; then
    backup_db "$(env_get DATABASE_URL)"
  fi

  if [ -n "$target_tag" ]; then
    env_set MULTICA_IMAGE_TAG "$target_tag"
    chmod 600 "$ENV_FILE" 2>/dev/null || true
  fi

  echo "拉取镜像..."
  compose pull

  echo "启动/更新服务..."
  compose up -d --remove-orphans

  if ! wait_healthy; then
    echo "部署失败，最近日志：" >&2
    compose logs --tail=80 backend >&2 || true
    if [ -n "$prev_tag" ] && [ "$prev_tag" != "$current_tag" ]; then
      echo "尝试回滚到 $prev_tag ..." >&2
      env_set MULTICA_IMAGE_TAG "$prev_tag"
      compose pull || true
      compose up -d --remove-orphans || true
      wait_healthy || true
    fi
    exit 1
  fi

  echo "部署成功: $current_tag"
  compose ps
}

case "${1:-deploy}" in
  deploy|up)
    deploy "${2:-}"
    ;;
  restart)
    require_files
    compose restart
    wait_healthy
    ;;
  status)
    require_files
    compose ps
    url="$(health_url)"
    curl -fsS "$url" && echo
    ;;
  logs)
    require_files
    compose logs --tail=200 "${2:-backend}"
    ;;
  down)
    require_files
    compose down
    ;;
  -h|--help|help)
    sed -n '3,10p' "$0"
    ;;
  tvc-v*)
    deploy "$1"
    ;;
  *)
    echo "未知参数: $1" >&2
    sed -n '3,10p' "$0" >&2
    exit 1
    ;;
esac
