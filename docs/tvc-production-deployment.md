# TVC Fork 生产部署文档

本文档记录 TVC 版本（`tvc-v*` 镜像）在生产服务器的完整部署方式。文档中的 `<SERVER_IP>`、`<DB_HOST>`、`<GHCR_OWNER>` 等为占位符，实际值只保存在服务器 `.env` 中，不提交到仓库。

## 1. 部署架构

```text
本机 git push tvc-v* 标签
        │
        ▼
GitHub Actions（.github/workflows/fork-release.yml）
  ├─ 构建镜像：Dockerfile（含 migrate / tickets-migrate / server）
  └─ 构建镜像：Dockerfile.web（Next.js standalone）
        │
        ▼
GHCR（GitHub Container Registry）
  ├─ ghcr.io/<GHCR_OWNER>/tvc-multica-backend:<tag>
  └─ ghcr.io/<GHCR_OWNER>/tvc-multica-web:<tag>
        │
        ▼
生产 Ubuntu 服务器
  ├─ Docker Compose 拉取镜像
  ├─ backend 容器启动时自动执行：
  │    1) ./migrate up
  │    2) ./tickets-migrate up
  │    3) ./server
  ├─ 外部 PostgreSQL 数据库（独立数据库 prod_multica）
  └─ frontend 容器对外提供 Web 页面
```

生产服务器不需要源码、Go 或 Node 环境，只需要 Docker / Docker Compose 以及两个 Compose 文件和 `.env`。

## 2. 仓库内相关文件

| 文件 | 作用 |
| --- | --- |
| `Dockerfile` | 构建后端镜像，包含 `server`、`migrate`、`tickets-migrate` 等二进制 |
| `Dockerfile.web` | 构建 Next.js 前端独立运行镜像 |
| `docker/entrypoint.sh` | 容器入口，依次执行核心迁移、工单迁移，然后启动后端 |
| `docker-compose.selfhost.yml` | 官方 self-host 编排文件，已补充钉钉与工单相关环境变量透传 |
| `docker-compose.override.yml` | 生产（或测试环境）部署覆盖：使用外部数据库、关闭本地 postgres、对外暴露端口（该文件在服务器上维护） |
| `.github/workflows/fork-release.yml` | Fork 专用发布工作流，推送 `tvc-v*` 标签时构建并推送两个镜像到 GHCR |
| `.env.example` | 环境变量模板，已包含 `DINGTALK_SURVEY_ROBOT_CODE`、`TICKET_SURVEY_BASE_URL`、`MULTICA_TICKETS_BOOTSTRAP_ADMIN_EMAIL` 等说明 |

## 3. 生产前置条件

- 服务器：Ubuntu 24.04 x86_64，已安装 Docker 28+ 和 Docker Compose v2
- 能访问 `ghcr.io`（必要时配置 GitHub PAT）
- 外部 PostgreSQL 可达（例如 `postgres://postgres:<DB_PASSWORD>@<DB_HOST>:5432/prod_multica?sslmode=disable`）
- 生产域名/IP 与钉钉登录回调地址、问卷链接地址一致
- 防火墙按需开放对外端口（直接暴露端口方式适合内网测试；正式公网建议走 HTTPS 反向代理）

## 4. 发布镜像

### 4.1 打标签并推送

```bash
git tag -a tvc-v1.0.0 -m "TVC Multica 1.0.0, upstream <upstream-commit>"
git push origin tvc-v1.0.0
```

推送后 GitHub Actions 会自动在 `ubuntu-latest` 上构建 `linux/amd64` 镜像并推送到 GHCR：

```text
ghcr.io/<GHCR_OWNER>/tvc-multica-backend:tvc-v1.0.0
ghcr.io/<GHCR_OWNER>/tvc-multica-backend:sha-<commit>

ghcr.io/<GHCR_OWNER>/tvc-multica-web:tvc-v1.0.0
ghcr.io/<GHCR_OWNER>/tvc-multica-web:sha-<commit>
```

### 4.2 查看构建状态

```bash
gh run list
gh run view <run-id>
gh run watch <run-id>
```

## 5. 准备数据库

如果是全新数据库，需要先创建：

```sql
CREATE DATABASE prod_multica;
```

后端容器首次启动时会自动执行所有迁移：

- 核心迁移：`public.schema_migrations`
- 工单迁移：`tk.ticket_schema_migrations`

确认服务器能够访问数据库端口（例如）：

```bash
timeout 5 bash -c 'cat < /dev/null > /dev/tcp/<DB_HOST>/5432' && echo ok
```

## 6. 准备服务器部署目录

以下操作均在服务器执行（用户为普通具备 `docker` 组权限的用户）。

```bash
mkdir -p ~/multica
cd ~/multica
```

只需要把仓库里的 `docker-compose.selfhost.yml` 复制到该目录，不需要完整源码：

```bash
# 在本机执行
scp docker-compose.selfhost.yml <user>@<SERVER_IP>:~/multica/
```

## 7. 配置外部数据库覆盖文件

官方 `docker-compose.selfhost.yml` 默认会启动一个本地 `postgres` 容器，并把 `DATABASE_URL` 指向它。使用外部数据库时必须通过覆盖文件重置：

`~/multica/docker-compose.override.yml`：

```yaml
services:
  postgres:
    profiles: ["local-db"]
  backend:
    depends_on: !reset {}
    environment:
      DATABASE_URL: ${DATABASE_URL:?DATABASE_URL must be set}
    ports: !override
      - "0.0.0.0:${BACKEND_PORT:-8080}:8080"
  frontend:
    ports: !override
      - "0.0.0.0:${FRONTEND_PORT:-3000}:3000"
```

说明：

- `postgres` 通过 `profiles: ["local-db"]` 默认不启动
- `depends_on: !reset {}` 取消对本地 postgres 的依赖
- `DATABASE_URL` 改为读取 `.env`
- `ports: !override` 把端口绑定到所有网卡，方便局域网访问；如果使用 Caddy/Nginx 反向代理，建议改回 `127.0.0.1`

## 8. 编写服务器 `.env`

服务器 `.env` 可以由本机开发 `.env` 复制后修改，但以下项必须改成生产环境值（**不要提交到仓库**）：

```dotenv
# 镜像
MULTICA_BACKEND_IMAGE=ghcr.io/<GHCR_OWNER>/tvc-multica-backend
MULTICA_WEB_IMAGE=ghcr.io/<GHCR_OWNER>/tvc-multica-web
MULTICA_IMAGE_TAG=tvc-v1.0.0

# 基础环境
APP_ENV=production

# 外部数据库
DATABASE_URL=postgres://postgres:<DB_PASSWORD>@<DB_HOST>:5432/prod_multica?sslmode=disable

# 访问地址（以服务器实际访问地址为准）
PORT=18211
BACKEND_PORT=18211
FRONTEND_PORT=13131
FRONTEND_ORIGIN=http://<SERVER_IP>:13131
MULTICA_APP_URL=http://<SERVER_IP>:13131
MULTICA_PUBLIC_URL=http://<SERVER_IP>:13131
CORS_ALLOWED_ORIGINS=http://<SERVER_IP>:13131
LOCAL_UPLOAD_BASE_URL=http://<SERVER_IP>:18211

# 同源代理配置：浏览器走相对路径，前端容器代理到 backend
NEXT_PUBLIC_API_URL=
NEXT_PUBLIC_WS_URL=
REMOTE_API_URL=http://backend:8080

# 钉钉登录与问卷机器人
DINGTALK_LOGIN_CLIENT_ID=<dingtalk-client-id>
DINGTALK_LOGIN_CLIENT_SECRET=<dingtalk-client-secret>
DINGTALK_LOGIN_CORP_ID=<dingtalk-corp-id>
DINGTALK_LOGIN_REDIRECT_URI=http://<SERVER_IP>:13131/auth/callback
DINGTALK_SURVEY_ROBOT_CODE=<survey-robot-code>
TICKET_SURVEY_BASE_URL=http://<SERVER_IP>:13131

# 工单模块所有者（该邮箱对应的 Multica 用户必须已经存在）
MULTICA_TICKETS_BOOTSTRAP_ADMIN_EMAIL=<owner-email>

# 生产环境不要设置固定验证码
MULTICA_DEV_VERIFICATION_CODE=
```

注意事项：

- 数据库密码、JWT 密钥、钉钉密钥等只保存在服务器 `.env`，权限设为 `600`
- 如果暂时没有配置邮件服务（`RESEND_API_KEY` / `SMTP_*` 为空），邮箱登录验证码会打印在后端日志里
- `MULTICA_PUBLIC_URL`、`MULTICA_APP_URL`、`FRONTEND_ORIGIN` 使用同一个对外访问地址，避免 Cookie / WebSocket 跨域问题
- `NEXT_PUBLIC_API_URL`、`NEXT_PUBLIC_WS_URL` 留空，避免浏览器访问 `localhost` 地址
- 钉钉开放平台「TVC交付中台」应用需要把 `/auth/callback` 对应地址加入回调地址白名单

## 9. 登录 GHCR 并拉取镜像

如果 GHCR 镜像是私有的，需要 GitHub Classic PAT，权限勾选 `read:packages`：

```bash
echo "<GITHUB_PAT>" | docker login ghcr.io -u <GITHUB_USERNAME> --password-stdin
```

拉取并校验：

```bash
cd ~/multica

docker compose -f docker-compose.selfhost.yml -f docker-compose.override.yml config --services
# 预期只输出 backend、frontend，不应包含 postgres

docker compose -f docker-compose.selfhost.yml -f docker-compose.override.yml pull
```

## 10. 启动服务

```bash
cd ~/multica
docker compose -f docker-compose.selfhost.yml -f docker-compose.override.yml up -d
```

**务必检查运行的镜像**：

```bash
docker compose -f docker-compose.selfhost.yml -f docker-compose.override.yml ps
```

应显示：

```text
multica-backend-1   ghcr.io/<GHCR_OWNER>/tvc-multica-backend:tvc-v1.0.0
multica-frontend-1  ghcr.io/<GHCR_OWNER>/tvc-multica-web:tvc-v1.0.0
```

如果显示的是官方 `ghcr.io/multica-ai/...` 镜像，说明 `.env` 缺少 `MULTICA_BACKEND_IMAGE` / `MULTICA_WEB_IMAGE` / `MULTICA_IMAGE_TAG`，补全后执行：

```bash
docker compose -f docker-compose.selfhost.yml -f docker-compose.override.yml pull
docker compose -f docker-compose.selfhost.yml -f docker-compose.override.yml up -d --force-recreate
```

## 11. 验证部署

### 11.1 容器状态与日志

```bash
docker compose -f docker-compose.selfhost.yml -f docker-compose.override.yml ps

docker compose -f docker-compose.selfhost.yml -f docker-compose.override.yml logs --tail=100 backend
```

日志中应依次出现：

```text
Running database migrations...
...
Running ticket migrations...
ticket migrations up complete
Starting server...
```

### 11.2 健康检查

```bash
curl -fsS http://127.0.0.1:18211/readyz
```

预期：

```json
{"status":"ok","checks":{"db":"ok","migrations":"ok"}}
```

从局域网其他机器检查：

```bash
curl -fsS http://<SERVER_IP>:18211/readyz
curl -I http://<SERVER_IP>:13131
```

### 11.3 数据库迁移确认

```bash
# 核心迁移版本（使用数值比较最大值）
psql "postgres://postgres:<DB_PASSWORD>@<DB_HOST>:5432/prod_multica?sslmode=disable" \
  -c "SELECT max(version) FROM public.schema_migrations;"

# 工单迁移版本，预期包含 0084_survey_activity_backfill
psql "postgres://postgres:<DB_PASSWORD>@<DB_HOST>:5432/prod_multica?sslmode=disable" \
  -c "SELECT max(version) FROM tk.ticket_schema_migrations;"
```

## 12. 首次登录与工单所有者初始化

1. 浏览器访问 `http://<SERVER_IP>:13131`
2. 使用钉钉登录，或使用邮箱验证码登录（未配置邮件服务时，验证码在后端日志中：
   `docker compose ... logs backend | grep -i "verification code"`）
3. 首次登录后，确认 `public."user"` 中已存在目标邮箱账号
4. 确保服务器 `.env` 中配置了：
   ```dotenv
   MULTICA_TICKETS_BOOTSTRAP_ADMIN_EMAIL=<owner-email>
   ```
5. 重启 backend 容器，让入口脚本重新执行 `tickets-migrate up`：
   ```bash
   docker compose -f docker-compose.selfhost.yml -f docker-compose.override.yml up -d --force-recreate backend
   ```
6. 验证工单所有者：
   ```sql
   SELECT tm.role, tm.status, u.email, u.name
   FROM tk.ticket_member tm
   JOIN public."user" u ON u.id = tm.user_id;
   ```
   预期目标邮箱对应记录为 `role = owner`、`status = active`。

> 注意：`tickets-migrate up` 在设置了 `MULTICA_TICKETS_BOOTSTRAP_ADMIN_EMAIL` 时会查找已存在的 Multica 用户，如果该邮箱尚未登录创建过用户，启动会失败并反复重启。因此必须先完成一次登录，再设置该项并重启。

## 13. 在服务器上配置 Multica CLI（可选）

服务器安装 CLI 后（通常在 `~/.local/bin/multica`），由于浏览器在另一台电脑上，推荐使用 `--remote` 方式登录：

```bash
export PATH="$HOME/.local/bin:$PATH"

multica setup self-host \
  --server-url http://<SERVER_IP>:18211 \
  --app-url http://<SERVER_IP>:13131 \
  --remote
```

- `--server-url` 必须指向**后端**端口（如 `18211`），CLI 会探测 `/health`、调用 API 并连接 `/ws`
- `--app-url` 指向**前端**页面端口（如 `13131`）
- `--remote` 会打印登录 URL，在任意浏览器打开登录后，把验证码粘贴回终端

不要使用 `--server-url http://<SERVER_IP>:13131`，因为前端端口不负责 CLI daemon 所需的 WebSocket 连接。

查看配置：

```bash
multica config show
```

## 14. 日常升级与回滚

### 升级

1. 本机推送新的 `tvc-v*` 标签，等待 GitHub Actions 构建成功
2. 服务器执行一键部署脚本（自动备份数据库、更新 tag、拉取镜像、重启并做健康检查）：
   ```bash
   cd ~/multica
   ./deploy.sh tvc-v1.0.1
   ```
3. 检查输出和 `/readyz`；失败时脚本会自动回滚到上一个 tag

### 回滚

修改 `.env` 回上一个 `MULTICA_IMAGE_TAG`，再执行 `./deploy.sh`；或者直接执行 `./deploy.sh <上一个 tag>`。数据库迁移通常只前向修复，回滚镜像前需确认已执行迁移与新版本兼容。

### 备份

当前部署使用外部 PostgreSQL，不启动本地 postgres 容器，直接按 `.env` 中的 `DATABASE_URL` 备份：

```bash
cd ~/multica
mkdir -p backups

DB_URL=$(grep -E '^DATABASE_URL=' .env | cut -d= -f2-)

docker run --rm postgres:17-alpine \
  pg_dump "$DB_URL" | gzip > "backups/db-$(date +%F-%H%M%S).sql.gz"

# 同时备份本地上传附件卷
docker run --rm \
  -v multica_backend_uploads:/data:ro \
  -v "$PWD/backups:/backup" \
  alpine tar czf "/backup/uploads-$(date +%F-%H%M%S).tar.gz" -C /data .
```

## 15. 常见问题排查

| 现象 | 原因与处理 |
| --- | --- |
| 启动后镜像是 `ghcr.io/multica-ai/...` | `.env` 未设置 `MULTICA_BACKEND_IMAGE` / `MULTICA_WEB_IMAGE` / `MULTICA_IMAGE_TAG`，补齐后 `pull` + `up -d --force-recreate` |
| `docker login ghcr.io` 报 `denied: denied` | 确认使用 Classic PAT 且勾选 `read:packages`；使用 `--password-stdin` 避免粘贴问题；组织启用 SSO 时需 Authorize |
| 健康检查失败，日志提示数据库连接失败 | 检查数据库地址、端口、账号密码；确认服务器能访问 `<DB_HOST>:5432` |
| 日志没有 `Running ticket migrations...` | 使用了官方镜像或未包含新入口脚本的旧镜像，确认使用 `tvc-multica-backend:tvc-v*` 并重新拉取 |
| 设置 `MULTICA_TICKETS_BOOTSTRAP_ADMIN_EMAIL` 后后端反复重启 | 该邮箱在 `public."user"` 中尚不存在；先登录一次创建用户，再重启 |
| 钉钉登录回调失败 | 钉钉应用回调地址需要包含 `http://<SERVER_IP>:13131/auth/callback`（或生产域名地址） |
| 页面能打开但接口/实时更新失败 | 确认 `NEXT_PUBLIC_API_URL` 和 `NEXT_PUBLIC_WS_URL` 为空；确认 `CORS_ALLOWED_ORIGINS`、`FRONTEND_ORIGIN` 与实际访问地址一致 |
| 邮箱登录收不到邮件 | 配置 `RESEND_API_KEY` 或 `SMTP_*`；未配置时验证码打印在后端日志中 |
| 附件上传后无法打开 | 确认 `LOCAL_UPLOAD_BASE_URL` 指向浏览器可访问的后端地址，或配置 S3 存储 |

## 16. 安全注意事项

- 不要将 `.env`、数据库密码、GitHub PAT、钉钉密钥提交到 Git
- 服务器 `.env` 权限设置为 `600`
- GitHub PAT 仅授予 `read:packages`，部署完成后建议轮换；服务器 `~/.docker/config.json` 中会保存登录凭证，注意主机访问权限
- 当前测试部署通过 `0.0.0.0` 暴露了 `13131` / `18211`，仅适合内网；公网部署建议改回 `127.0.0.1` 并通过 Caddy/Nginx 提供 HTTPS，同时把 `FRONTEND_ORIGIN`、`MULTICA_APP_URL`、`TICKET_SURVEY_BASE_URL` 等改为 HTTPS 域名
- 生产环境不要设置 `MULTICA_DEV_VERIFICATION_CODE`

## 17. 一键部署脚本

仓库中提供脚本：`deploy/tvc/deploy.sh`。首次部署时把它复制到服务器部署目录：

```bash
scp deploy/tvc/deploy.sh <user>@<SERVER_IP>:~/multica/deploy.sh

# 在服务器上
cd ~/multica
chmod +x deploy.sh
```

脚本会使用同目录下的：

- `docker-compose.selfhost.yml`
- `docker-compose.override.yml`
- `.env`

### 常用命令

```bash
# 使用 .env 当前 MULTICA_IMAGE_TAG 重新拉取镜像并部署
./deploy.sh

# 指定新版本部署；脚本会自动更新 .env 中的 MULTICA_IMAGE_TAG
./deploy.sh tvc-v1.0.1

# 查看容器状态 + /readyz 健康检查
./deploy.sh status

# 查看日志（默认 backend）
./deploy.sh logs
./deploy.sh logs frontend

# 重启 / 停止
./deploy.sh restart
./deploy.sh down
```

### 脚本自动执行流程

1. 校验目标镜像 tag 必须以 `tvc-v` 开头且只包含合法字符
2. 如果已有 backend 容器在运行，使用 `postgres:17-alpine` 的 `pg_dump` 连接 `.env` 中的 `DATABASE_URL` 备份数据库到 `~/multica/backups/`
3. 如传入了新 tag，更新 `.env` 中的 `MULTICA_IMAGE_TAG`（权限保持 `600`）
4. 执行 `docker compose pull`
5. 执行 `docker compose up -d --remove-orphans`
6. 轮询 `http://127.0.0.1:<BACKEND_PORT>/readyz` 最多约 120 秒
7. 健康检查失败时打印最近后端日志，并尝试回滚到上一个 tag；若上一个 tag 不存在或回滚也失败则返回非零退出码

### 后续自动化部署衔接

GitHub Actions 的 `Fork Release` 工作流构建成功后，可以直接通过 SSH 在服务器执行：

```bash
cd ~/multica && ./deploy.sh <tag>
```

即可复用同一套备份、发布、健康检查和回滚逻辑，无需重复维护部署命令。
