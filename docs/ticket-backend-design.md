# 工单系统后端设计文档（最小侵入 Multica 后端）

日期：2026-12-23
适用代码：`D:\project-list\go\multica`（`feature/ticket-ui` 分支）
关联文档：`docs/ticket-system-technical-plan.html`、`docs/ticket-system-design-review.md`

## 1. 目标与原则

在现有 Go Server 内新增一个**自包含的 Ticket 模块**，不拆独立服务、不改核心 Issue 表与核心 Handler/Service：

- 复用现有：进程、PostgreSQL、`middleware.Auth`（JWT/PAT）、`pgx`、`sqlc`、`service.IssueService`、`storage`、`events.Bus`（可选）。
- 新增：`server/internal/tickets/**`，只暴露 `/api/tickets/v1/*`。
- 独立数据：同库独立 schema `tk` 下的 `tk.ticket_*` 新表 + 独立迁移目录 + 独立迁移版本表 `tk.ticket_schema_migrations`；不占用上游 `server/migrations/` 编号，不修改 `public` 核心表。
- 数据边界：不建数据库 foreign key，不使用级联删除/更新；跨模块引用只保存外部 ID / `workspace_slug` + `issue_id`。
- 核心原则：
  1. 工单模块负责自己的数据、状态机、权限与审计。
  2. 需要 Multica Issue 时通过 Issue Bridge 调用现有 `IssueService` / 查询，不直接写 `issue` 表。
  3. 权限、状态不变量、事务与审计在后端强制执行，前端只负责展示与交互。
  4. 所有时间使用数据库/服务端真实时间（`timestamptz` / `date`），不再使用 mock 日期字符串。

### 与当前产品口径的对应

- 工单前端是全局 Overlay（`/tickets`，不绑定 Multica Workspace）；工单模块数据是**全局**的，不按 `workspace_id` 隔离。
- 按最新口径，**工单本身不与项目绑定**：`ticket` 表没有 `project_id`；任务（`ticket_task`）归属项目并通过 `ticket_project_id` 关联工单项目；规划/版本仍以项目为组织单位。
- 项目的 `workspace_slug` 显式绑定外部 Multica 工作空间，用于 Issue Bridge；不再做模糊匹配或默认回退。

## 2. 现有代码复用与最小改动清单

### 复用且不修改

| 现有能力 | 位置 | 用法 |
| --- | --- | --- |
| 登录/鉴权 | `server/internal/middleware/auth.go` | 复用 `middleware.Auth`，依赖它注入的 `X-User-ID` / `X-User-Email` / `X-Actor-Source` |
| 数据库与事务 | `pgxpool`、`pgx.Tx` | Ticket Service 自己开启事务，不包装/修改核心事务逻辑 |
| Issue 查询/创建 | `service.IssueService`、`db.Queries` | 通过 `IssueBridge` adapter 调用 `IssueService.Create`、`GetIssueInWorkspace`、`ListIssues`、`GetIssueByOrigin` 等 |
| 权限基础数据 | `db.Queries.GetMemberByUserAndWorkspace`、`projectaccess` | Issue Bridge 校验调用者在外部工作空间的成员/项目访问权限 |
| 文件存储 | `storage` / 现有上传接口 | 附件设计见第 5 节，优先复用现有附件记录与 URL 能力 |

### 必须触碰的现有文件（目标总计不超过 3 个）

1. **`server/cmd/server/router.go`**（少量新增，不改现有路由逻辑）
   - 新增 import `"github.com/multica-ai/multica/server/internal/tickets"`。
   - 构造 `ticketsHandler := tickets.NewHandler(tickets.Deps{...})`，传入 `pool`、`h.IssueService`、`h.Queries`、可选 `h.Bus`。
   - 在已应用 `middleware.Auth` 的 group 中、**不在** `middleware.RequireWorkspaceMember` 的 group 中，新增路由注册与事件订阅（约 2 行）：
     ```go
     tickets.RegisterRoutes(r, ticketsHandler)
     tickets.RegisterEventListeners(h.Bus, ticketsHandler)
     ```
   - 原因：工单是全局 Overlay，请求只需要登录态，不要求当前选中 Multica 工作空间。
2. **`server/sqlc.yaml`**（追加一个独立 sql config 块）
   - 只让 ticket 模块生成自己的 `ticketdb`，不修改 `server/pkg/db/generated`。
3. **`Makefile`**（可选，2–3 行）
   - 新增 `tickets-migrate` target；在 fork 的 `setup` / `start` 中在现有 `cmd/migrate up` 之后追加执行 `cmd/tickets-migrate up`。
   - 如果不希望改 Makefile，也可以单独执行 `cd server && go run ./cmd/tickets-migrate up`。

### 明确不修改

- `server/internal/handler/**`（除新增模块外的现有 Handler）
- `server/internal/service/**`（IssueService 等）
- `server/pkg/db/queries/**` 与 `server/pkg/db/generated/**`
- `server/migrations/**`（上游迁移编号与内容保持不变）
- 核心 `issue`、`workspace`、`member`、`agent` 等表结构
- `server/ee`、`packages/ee`

## 3. 模块目录与代码结构

```text
server/
├── cmd/
│   └── tickets-migrate/
│       └── main.go               # 新命令：独立 ticket 迁移执行器
└── internal/
    └── tickets/
        ├── handler.go            # HTTP 入口：解析/校验/响应
        ├── routes.go             # RegisterRoutes，挂载 /api/tickets/v1
        ├── dto.go                # 请求/响应 DTO（snake_case JSON）
        ├── service.go            # 业务服务：事务、用例编排
        ├── state.go              # 状态机、转换表、guard（纯函数优先）
        ├── authz.go              # 权限点、数据范围、Authorizer 实现
        ├── progress.go           # 任务/规划/版本进度计算（纯函数）
        ├── bridge.go             # IssueBridge 接口 + 现有 IssueService 适配器
        ├── event_sync.go         # 订阅 issue 事件、队列/worker、ticket_task 快照更新与活动
        ├── stream.go             # /api/tickets/v1/events SSE Hub（可选 Redis 跨副本 fanout）
        ├── sweeper.go            # 定时对账 + on-read 刷新兜底
        ├── errors.go             # 领域错误与 HTTP code 映射
        ├── migrate.go            # 内嵌 SQL、独立 ledger 迁移逻辑
        ├── queries/
        │   └── tickets.sql       # sqlc 查询（可拆多个 .sql 文件）
        ├── migrations/
        │   ├── 0001_ticket_init.up.sql
        │   ├── 0001_ticket_init.down.sql
        │   └── ...
        ├── ticketdb/             # sqlc 生成代码（package ticketdb，不手改）
        └── *_test.go
```

依赖方向：

```text
cmd/server/router.go
        │ 注入
        ▼
internal/tickets (Handler → Service)
        ├── ticketdb (sqlc 生成，只访问 ticket_* 表)
        ├── IssueBridge (adapter) ──▶ 现有 service.IssueService / db.Queries
        ├── MemberDirectory ──▶ 现有 db.Queries（用户展示名解析，可选）
        ├── event_sync.go
        │     ├── events.Bus 订阅 ◀── 现有 core 发布的 issue:updated / issue:deleted
        │     ├── 定期对账 sweeper ──▶ IssueBridge.GetIssue
        │     └── SSE Hub (stream.go) ──▶ ticket 前端 /api/tickets/v1/events
        └── Redis（可选）──▶ 多副本 ticket 事件 pub/sub fanout
```

约束：

- `internal/tickets` **不 import** `server/internal/handler`，避免与现有大 Handler 包耦合或循环依赖。
- Handler 不直接写 SQL；Service 不依赖 `http.Request`；Bridge 不写核心表。
- 测试时通过 `Deps` 注入 fake `IssueBridge`、`MemberDirectory`、`Now`。

### 核心类型骨架

```go
type Deps struct {
    Pool        *pgxpool.Pool
    IssueBridge IssueBridge
    Directory   MemberDirectory
    Events      *events.Bus           // 订阅 issue:updated / issue:deleted；可为 nil（关闭事件同步）
    Redis       redis.UniversalClient // 可选：多副本 SSE fanout
    Now         func() time.Time
}

type Handler struct {
    svc *Service
}

func NewHandler(deps Deps) *Handler
func RegisterRoutes(r chi.Router, h *Handler)

type Service struct {
    pool  *pgxpool.Pool
    q     *ticketdb.Queries
    bridge IssueBridge
    authz Authorizer
    dir   MemberDirectory
    now   func() time.Time
}
```

## 4. 路由与认证

### 挂载位置

现有 `server/cmd/server/router.go` 已经有两层：

- 外层 `Auth` group：已登录即可访问（如 `/api/me`、`/api/workspaces`）。
- 内层 `RequireWorkspaceMember` group：需要 `X-Workspace-Slug` / `X-Workspace-ID` 且校验成员。

Ticket 路由放在 **Auth group 内、workspace group 外**：

```go
// server/cmd/server/router.go（示意）
r.Group(func(r chi.Router) {
    r.Use(apiRateLimiter.AuthFailures)
    r.Use(middleware.Auth(queries, patCache, cfSigner))
    r.Use(apiRateLimiter.Middleware)
    // ... 现有 user-scoped routes ...

    ticketsHandler := tickets.NewHandler(tickets.Deps{
        Pool:        pool,
        IssueBridge: tickets.NewIssueBridge(h.IssueService, queries),
        Directory:   tickets.NewMemberDirectory(queries),
        Events:      h.Bus,
        Redis:       rdb, // 可选；多副本 SSE 广播用
        Now:         time.Now,
    })
    tickets.RegisterRoutes(r, ticketsHandler)
    tickets.RegisterEventListeners(h.Bus, ticketsHandler) // 订阅 issue:updated / issue:deleted

    // ... 现有 workspace-scoped group 保持不变 ...
})
```

### 认证与身份

- `middleware.Auth` 验证 JWT / PAT / task token 后设置 `X-User-ID`、`X-User-Email`、`X-Actor-Source`。
- Ticket 模块自己解析 `X-User-ID`（校验 UUID，空则 401 `unauthenticated`），再查 `ticket_member`：
  - 非成员返回 403 `ticket_member_required`；
  - `status != 'active'` 返回 403 `ticket_member_suspended`；
  - 默认拒绝机器凭证（`X-Actor-Source` 为 `task_token` / `mcp` 时返回 403）；如未来需要 Agent 调工单 API，再单独开放并写入审计 actor_type。
- 不依赖 `middleware.RequireWorkspaceMember`，因为工单模块是全局的。

### API 一览（前缀 `/api/tickets/v1`）

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/me` | 登录 + active 成员 | 当前成员、角色、数据范围、能力/可用操作 |
| GET | `/projects` | 成员（按 scope 过滤） | 项目列表 + 统计计数；项目含 `workspace_slug` |
| POST/PATCH | `/projects` / `/projects/{id}` | `manage_members` 或管理员 | 项目 CRUD、显式绑定外部工作空间 |
| GET | `/tickets` | 成员（按数据范围过滤） | 列表；支持 `scope=all|mine|submitted`、`project_id`、`status`、`priority`、`source`、`q`、`sort`、`dir`、`cursor`、`limit` |
| POST | `/tickets` | `submit_ticket` | 创建工单；`Idempotency-Key`；初始状态仅 `pending` |
| GET | `/tickets/{ticketRef}` | 成员 + 数据范围 | `ticketRef` 支持 UUID 或 `TKT-101`；返回详情、任务、可用转换 `available_transitions`、`revision` |
| PATCH | `/tickets/{ticketRef}` | 字段权限 + 数据范围 | 普通字段更新（标题/描述/类型/优先级/负责人/截止日期/点数/核心标记等）；要求 `revision` / `If-Match` |
| POST | `/tickets/{ticketRef}/transitions` | 按目标转换校验 | 唯一状态变更入口；提交 `to` 及 guard 所需字段（反馈、上线日期等） |
| GET | `/tickets/{ticketRef}/timeline` | 成员 + 数据范围 | 按 `kind=all|comments|activity` 分页获取消息与活动 |
| POST | `/tickets/{ticketRef}/messages` | 评论权限 | 创建评论/回复 |
| PATCH/DELETE | `/messages/{id}` | 作者/管理员等 | 编辑/删除评论；写审计 |
| POST/DELETE | `/messages/{id}/reactions` | 成员 | 添加/移除表情反应（按成员记录） |
| POST | `/messages/{id}/pin` `/resolve` | 评论权限 | 置顶/标记解决，及对应 DELETE 取消 |
| GET | `/tickets/{ticketRef}/tasks` | 成员 + 数据范围 | 任务列表（含关联 Issue 快照） |
| POST | `/tickets/{ticketRef}/tasks/from-issues` | `split_requirement` / `link_issue` | 关联已有 workspace Issue 为工单任务（写入 `ticket_task` 快照） |
| POST | `/tickets/{ticketRef}/tasks/from-new-issue` | `split_requirement` + `link_issue` | 通过 Issue Bridge 新建 Issue 并写入 `ticket_task`；`Idempotency-Key` |
| DELETE | `/tasks/{id}` | `split_requirement` | 删除任务记录（仅删除 `ticket_task`，默认不删除外部 Issue） |
| GET/POST | `/plans` | 成员 / `manage_plan` | 规划列表（可按项目）/ 创建 |
| GET/PATCH | `/plans/{id}` | 成员 / `manage_plan` | 规划详情/编辑 |
| POST | `/plans/{id}/transitions` | `manage_plan` | 规划状态流转（服务端校验） |
| POST/PATCH/DELETE | `/plans/{id}/items...` | `manage_plan` | 添加/移除/改承诺/批量排序 |
| GET/POST | `/versions`、`/projects/{projectId}/versions` | 成员 / `manage_version` | 版本列表/创建（补全当前缺失的 CRUD） |
| PATCH | `/versions/{id}`、`/versions/{id}/tickets` | `manage_version` | 更新版本、批量替换版本工单（事务） |
| POST | `/versions/{id}/transitions` | `manage_version` | 版本状态流转与一致性约束 |
| POST | `/versions/{id}/releases` | `manage_version` | 创建发布记录 |
| POST | `/releases/{id}/transitions` | `manage_version` | 发布状态流转（succeeded/failed/rolled_back 等） |
| GET/POST/PATCH/DELETE | `/departments`、`/departments/{id}` | 成员 / `manage_members` | 工单部门（独立于 Multica）的列表、创建、编辑、归档；校验部门树不成环 |
| GET | `/members`、`POST/PATCH/DELETE /members...` | 成员 / `manage_members` | 成员管理、工单角色、部门归属、项目绑定、暂停、删除；保护最后一个 owner |
| GET/PUT | `/permissions/matrix?project_id=` | 成员 / `manage_permissions` | 全局/项目覆盖权限矩阵读写；`POST /permissions/reset` |
| GET | `/dashboard` | 成员 | 服务端聚合 KPI、pipeline、风险、当前规划/版本/发布 |
| GET | `/activity` | `view_audit`（或成员按范围） | 审计查询（后续页面） |
| GET | `/events` | 成员 | SSE 事件流：`ticket_task:updated`、`ticket_task:issue_deleted`；连接按成员与数据范围过滤 |

所有响应遵循仓库约定：网络层 `snake_case`，状态/枚举未知值提供默认值；错误返回 `{"error": "...", "code": "..."}`，前端按 `code` 做 i18n 与交互提示。

## 5. 数据模型（`ticket_*` 表）

### 通用规则

- 主键统一 `uuid`（`gen_random_uuid()` 或 Go `dbid.NewV7()`，与现有 Issue 习惯一致）；对外 URL 可继续用 `ticket_number`。
- 时间统一 `timestamptz`（审计/活动）与 `date`（截止日期、上线日期、规划/版本起止）；不再保存展示字符串。
- 无数据库 foreign key / 级联；删除与关联合法性由 Service 事务保证。
- 每张业务表带 `revision bigint not null default 1`（需要并发编辑的表），更新时 `revision = revision + 1`。
- 二级索引全部使用 `CREATE INDEX CONCURRENTLY` / `CREATE UNIQUE INDEX CONCURRENTLY`，每个索引单独一个迁移文件。
- 文本清理复用 `util.SanitizeTextForPostgres`，长度限制使用现有 `fieldlimit` 或模块内常量。

### 表清单

> 下表所有表名均在 schema `tk` 下，实际对象为 `tk.<表名>`（例如 `tk.ticket_member`）；核心 `public` 表不在此列。

| 表 | 关键字段 | 约束/索引要点 |
| --- | --- | --- |
| `ticket_project` | `id`, `key`, `name`, `description`, `status(active/paused/archived)`, `owner_member_id`, `workspace_slug`, `workspace_name`, `revision`, `created_at`, `updated_at` | `key` 唯一；`workspace_slug` 非空并在保存时通过 Bridge 校验存在；不再允许模糊匹配/回退 |
| `ticket_department` | `id`, `name`, `parent_id`, `manager_member_id`, `sort_order`, `status(active/archived)`, `revision`, `created_at`, `updated_at` | 工单自有部门表，独立于 Multica；部门树/归档规则由 Service 校验 |
| `ticket_member` | `id`, `user_id`, `role`, `department_id`, `manager_member_id`, `status(active/suspended)`, `last_active_at`, `joined_at`, `revision`, `created_at`, `updated_at` | Multica `user` 的工单扩展表：`user_id` 唯一；不重复存 name/email；工单角色独立维护，不映射 Multica `member.role`；展示信息由 `MemberDirectory` 从核心 `user` 解析 |
| `ticket_member_project` | `member_id`, `project_id`, `created_at` | 主键 `(member_id, project_id)`；索引 `project_id` |
| `ticket_role_permission` | `role`, `permission`, `enabled`, `updated_at` | 主键 `(role, permission)`；迁移时写入当前默认矩阵；`owner` 不可修改（Service 强制） |
| `ticket_project_role_permission` | `project_id`, `role`, `permission`, `enabled`, `updated_at` | 主键 `(project_id, role, permission)`；只存相对全局覆盖的值，读取时合并 |
| `ticket` | `id`, `ticket_number`, `title`, `description`, `type`, `priority`, `status`, `source`, `business_impact`, `expected_outcome`, `is_core`, `acceptance_feedback`, `actual_launched_at`, `assignee_type`, `assignee_member_id`, `assignee_external_ref`, `assignee_name`, `reporter_member_id`, `reporter_name`, `reporter_email`, `due_date`, `estimated_points`, `related_ticket_id`, `created_by`, `updated_by`, `revision`, `created_at`, `updated_at` | `ticket_number` 唯一；无 `project_id`；`CHECK (status <> 'launched' OR actual_launched_at IS NOT NULL)`；`CHECK (status <> 'deferred' OR btrim(acceptance_feedback) <> '')`；状态/优先级/类型/来源枚举 CHECK |
| `ticket_task` | `id`, `ticket_id`, `ticket_project_id`, `workspace_id`, `workspace_slug`, `workspace_name`, `issue_id`, `issue_identifier`, 以及 UI 常用 Issue 字段：`title/description/status/status_category/status_name/priority/assignee_type/assignee_id/assignee_name/project_id/due_date/created_at/updated_at`，与 `run_status/PR/CI` 快照、`sync_status/last_synced_at/linked_by_member_id/linked_at` | 详细字段与约束见 `docs/ticket-database-design.md`；不做全量 issue 字段镜像；`UNIQUE (workspace_id, issue_id)` 一外部 Issue 对应一条任务；外部 Issue 是执行字段事实来源，`ticket_task` 为其常用字段快照 + 工单关联 |
| `ticket_message` | `id`, `ticket_id`, `parent_id`, `author_type(customer/member)`, `author_member_id`, `author_name`, `author_email`, `body`, `pinned`, `resolved`, `edited_at`, `deleted_at`, `created_at`, `updated_at` | 索引 `(ticket_id, created_at, id)`；父消息必须属于同一 ticket（Service 校验）；删除可软删保留审计 |
| `ticket_message_reaction` | `message_id`, `emoji`, `member_id`, `created_at` | 主键 `(message_id, emoji, member_id)`；按成员记录 `reacted` |
| `ticket_activity` | `id`, `ticket_id`, `actor_user_id`, `actor_member_id`, `actor_name`, `action`, `payload jsonb`, `created_at` | 追加写，Service 不提供 UPDATE/DELETE；索引 `(ticket_id, created_at DESC, id)`；`payload` 存结构化 `from/to/field/old/new/reason` 等 |
| `ticket_plan` | `id`, `project_id`, `name`, `plan_type(monthly/quarterly)`, `start_date`, `end_date`, `objective`, `status`, `owner_member_id`, `revision`, `created_at`, `updated_at` | `CHECK (start_date <= end_date)`；状态/类型 CHECK |
| `ticket_plan_key_result` | `id`, `plan_id`, `title`, `target`, `current`, `unit`, `position` | 按 `plan_id` 索引；支持 UI 编辑或后续扩展 |
| `ticket_plan_item` | `plan_id`, `ticket_id`, `commitment`, `priority_order`, `note`, `added_by`, `added_at` | 主键 `(plan_id, ticket_id)`；`UNIQUE (plan_id, priority_order)`（重排需事务内先清/延迟约束处理，或使用浮点/数组位置，设计中建议重排用事务内两阶段更新）；索引 `ticket_id` |
| `ticket_version` | `id`, `project_id`, `version_number`, `name`, `description`, `start_date`, `target_date`, `released_at`, `status`, `owner_member_id`, `release_notes`, `revision`, `created_at`, `updated_at` | `UNIQUE (project_id, version_number)`；状态 CHECK；`target_date >= start_date` |
| `ticket_version_ticket` | `version_id`, `ticket_id`, `added_by`, `added_at` | 主键 `(version_id, ticket_id)`；`UNIQUE (ticket_id)` 保留当前“一张工单归属一个版本”的 UI 语义（可再议）；索引 `version_id` |
| `ticket_release` | `id`, `version_id`, `project_id`, `release_number`, `environment(staging/production)`, `status(draft/pending/deploying/succeeded/failed/rolled_back)`, `release_notes`, `approved_by`, `deployed_by`, `deployed_at`, `deployment_url`, `result_summary`, `created_by`, `revision`, `created_at`, `updated_at` | `UNIQUE (project_id, release_number)`；发布状态流转由 Service 校验；操作人/时间为真实服务端值 |
| `ticket_attachment` | `id`, `ticket_id`, `message_id`, `storage_ref` / `attachment_id`, `workspace_slug`, `name`, `size_bytes`, `content_type`, `created_by`, `created_at` | 若复用现有附件系统则保存外部 `attachment_id` 引用；否则由模块内存储适配器管理，文件清理需登记清理任务 |
| `ticket_idempotency` | `key`, `user_id`, `endpoint`, `request_hash`, `resource_type`, `resource_id`, `response_status`, `response_body jsonb`, `created_at`, `expires_at` | 主键 `(user_id, key)` 或 `(key)` + `user_id` 校验；过期清理任务；用于创建工单、任务+Issue、发布等 |

### `ticket` 核心约束示意

```sql
CREATE TABLE ticket (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_number text NOT NULL UNIQUE,
    title text NOT NULL,
    description text NOT NULL DEFAULT '',
    type text NOT NULL CHECK (type IN ('feature','bug','improvement','tech_debt','research','task')),
    priority text NOT NULL CHECK (priority IN ('p0','p1','p2','p3')),
    status text NOT NULL CHECK (status IN ('pending','accepted','scheduled','in_progress','launched','deferred')),
    source text NOT NULL CHECK (source IN ('business','product','developer','customer','system')),
    business_impact text NOT NULL DEFAULT '',
    expected_outcome text NOT NULL DEFAULT '',
    is_core boolean NOT NULL DEFAULT false,
    acceptance_feedback text NOT NULL DEFAULT '',
    actual_launched_at date,
    assignee_type text NOT NULL DEFAULT 'none' CHECK (assignee_type IN ('member','agent','squad','none')),
    assignee_member_id uuid,
    assignee_external_ref text,
    assignee_name text NOT NULL DEFAULT '',
    reporter_member_id uuid,
    reporter_name text NOT NULL DEFAULT '',
    reporter_email text,
    due_date date,
    estimated_points integer NOT NULL DEFAULT 0 CHECK (estimated_points >= 0),
    related_ticket_id uuid,
    created_by uuid NOT NULL,
    updated_by uuid NOT NULL,
    revision bigint NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (status <> 'launched' OR actual_launched_at IS NOT NULL),
    CHECK (status <> 'deferred' OR btrim(acceptance_feedback) <> '')
);
```

## 6. 独立迁移方案

### 目录与执行器

- 数据库使用同库独立 schema `tk`：执行器先确保 `CREATE SCHEMA IF NOT EXISTS tk`，再维护 `tk.ticket_schema_migrations`；所有迁移 DDL、sqlc 查询显式限定 `tk.`，跨 schema 读取核心 `user` 时显式写 `public."user"`，不依赖 `search_path`。
- 连接池与核心共用同一个 `DATABASE_URL`；应用角色需要 `USAGE ON SCHEMA tk` 与对象/序列权限（迁移角色与应用角色不同时由部署授权）。

- 迁移文件：`server/internal/tickets/migrations/`，命名 `NNNN_descriptive_name.up.sql` / `down.sql`。
- 使用独立 ledger：`tk.ticket_schema_migrations(version text primary key, applied_at timestamptz not null default now())`（schema `tk` 不存在时由执行器先创建）。
- 执行器：`server/cmd/tickets-migrate/main.go`，核心逻辑放在 `internal/tickets/migrate.go`：
  - `//go:embed migrations/*.sql` 将 SQL 打进二进制，运行时不依赖源码目录。
  - 按数字前缀排序；`up` 按序，`down` 逆序。
  - 使用独立 advisory lock key（不要复用上游 `migrationAdvisoryLockKey`）。
  - 普通 DDL 在事务内执行；`CREATE [UNIQUE] INDEX CONCURRENTLY` 文件必须**单条语句**并在事务外执行（执行前校验只包含一条 concurrent index 语句，模仿现有 migrate 的安全规则）。
  - 失败不写入 ledger。
- `down` 必须可用；测试校验每个 up 都有 down，且 concurrent index 文件只含一条语句。
- 接入：
  - `Makefile` 增加目标：
    ```make
    tickets-migrate: ## Apply ticket module migrations
    	cd server && go run ./cmd/tickets-migrate up
    ```
  - fork 的 `setup` / `start` 可在现有 `cmd/migrate up` 之后追加执行；上游同步时该 diff 仅位于 Makefile 少量行。

### sqlc 配置（追加到 `server/sqlc.yaml`）

```yaml
  - engine: "postgresql"
    queries: "internal/tickets/queries/"
    schema:
      - "internal/tickets/migrations/[0-9][0-9][0-9][0-9]_*.up.sql"
    gen:
      go:
        package: "ticketdb"
        out: "internal/tickets/ticketdb"
        sql_package: "pgx/v5"
        emit_json_tags: true
        emit_empty_slices: true
```

这样：

- ticket 模块 schema 自包含，不依赖上游几百个迁移文件；
- 不触碰 `server/pkg/db/generated`，`make sqlc` 只新增 `internal/tickets/ticketdb` 文件；
- 上游新增迁移不会影响 ticket sqlc 生成。

## 7. 权限与身份设计

### 成员与工单权限（独立于 Multica）

Ticket 模块全局运行，仅复用 Multica 的登录身份；工单成员、部门、角色、权限由工单模块独立设计：

- `ticket_member.user_id` 唯一对应现有 `user.id`（来自 `X-User-ID`），是 Multica `user` 的工单扩展表；不保存登录凭据，不重复存 `name/email/avatar`，由 `MemberDirectory` 关联核心 `user` 表解析展示信息。
- 工单角色独立为：`owner / admin / product / developer / business_lead / business / viewer`；`ticket_member.role` 是工单角色的唯一事实来源，**不读取、不映射 Multica `member.role` / `project_member`**，也不随 Multica 工作空间角色变化自动同步。
- 工单部门由 `ticket_department` 独立维护，成员通过 `ticket_member.department_id` 归属一个部门；部门、成员、角色均由 owner/admin 在工单权限页维护（权限点 `manage_members` / `manage_permissions`）。
- 角色默认权限与服务代码中的默认矩阵初始化到 `ticket_role_permission`，项目覆盖存 `ticket_project_role_permission`。
- 数据范围规则放服务端 `Authorizer`：
  - `all_projects`：owner/admin/product 可看全部；
  - `assigned_projects`：仅成员 `ticket_member_project` 绑定项目下的工单（工单本身无 project，按任务/筛选口径判定，见 Q-02）；
  - `own_tickets`：仅自己提交的工单；
  - `team_tickets`：自己 + `manager_member_id` 指向自己的下级业务成员提交的工单。
- 每个接口在 Service 入口检查功能权限 + 数据范围；列表查询把 scope 条件写进 SQL，而不是查完再过滤。
- 暂停成员直接拒绝；`owner` 始终拥有全部权限且不可修改；删除/降级最后一个 owner 在事务内检查并拒绝。
- 所有成员/部门/权限变更写 `ticket_activity`（或独立权限审计表，见 Q-10）。

### Bootstrap（Q-01，待钉钉同步方案确定）

初始化方式暂缓：后续接入钉钉通讯录同步来初始化 `ticket_department` 与 `ticket_member`；钉钉侧外部 ID 映射字段和未注册 Multica 用户的处理策略在同步设计中确定。

同步接入前可临时使用环境变量 `MULTICA_TICKETS_BOOTSTRAP_ADMIN_EMAIL` 或 `tickets-migrate seed --owner-email` 指定初始 owner 方便本地开发；不要把请求路径自动把第一个访问者提升为 owner，也不要自动从 Multica workspace 同步成员。

### 外部工作空间权限（Issue Bridge）

Ticket 成员不一定等于 Multica 工作空间成员。调用 Bridge 读写项目对应外部工作空间的 Issue 前：

- 使用现有 `db.Queries.GetMemberByUserAndWorkspace`（或 `projectaccess` 规则）校验调用者具备该工作空间成员/项目可见权限；
- 不满足返回 403 `external_workspace_forbidden`，不静默使用系统身份或以其他人的名义创建 Issue；
- 前端任务弹窗仍可继续调用现有 `/api/workspaces/*`、`/api/agents`、`/api/issues` 列表接口（已有权限与分页能力），但**新建 Issue + 创建任务**统一走 Ticket API 的 `from-new-issue` 流程（见 8.2）。

## 8. Issue Bridge 设计

### 8.1 接口

```go
type IssueBridge interface {
    ResolveWorkspace(ctx context.Context, slug string) (WorkspaceRef, error)
    CheckWorkspaceAccess(ctx context.Context, userID, workspaceID string) error

    ListWorkspaceIssues(ctx context.Context, workspaceID string, in ListIssuesInput) ([]IssueSnapshot, string, error)
    GetIssue(ctx context.Context, workspaceID, issueID string) (IssueSnapshot, error)
    GetIssueByOrigin(ctx context.Context, workspaceID, originType, originID string) (IssueSnapshot, error)
    ListWorkspaceMembers(ctx context.Context, workspaceID string) ([]MemberSnapshot, error)
    ListWorkspaceAgents(ctx context.Context, workspaceID string) ([]AgentSnapshot, error)

    CreateIssue(ctx context.Context, workspaceID string, in CreateIssueInput) (IssueSnapshot, error)
}
```

实现 `issueBridge` 持有 `*service.IssueService` 与现有 `*db.Queries`：

- `ResolveWorkspace`：`GetWorkspaceBySlug`；
- `CheckWorkspaceAccess`：读取调用者的 workspace member 并复用 `projectaccess`/guest 规则；
- `ListWorkspaceIssues` / `GetIssue` / `GetIssueByOrigin`：调用现有 sqlc 查询（只读核心表，不修改核心代码），返回统一的 `IssueSnapshot`；
- `ListWorkspaceMembers` / `ListWorkspaceAgents`：现有查询；
- `CreateIssue`：构造 `service.IssueCreateParams` 调用 `IssueService.Create`：
  - `WorkspaceID`、`Title`、`Description`、`Status`、`Priority`、`AssigneeType/ID`；
  - `CreatorType: "member"`、`CreatorID` = 调用者 user UUID；
  - `OriginType: "ticket_task"`、`OriginID` = 任务/幂等资源 UUID；
  - 若 `ticket_project.external_project_id` 已配置，传 `ProjectID`；未配置则按 workspace 级创建（见 Q-02）；
  - 使用 `IssueCreateOpts{ActorID: userID, Platform: "web"}`。
- 注意：`IssueService.classifyOrigin` 对未知 origin_type 会记一条 warning 并归类为 manual analytics。可接受；若需消除日志，可在后续以极小改动在 `classifyOrigin` 增加 `ticket_task` 分支，或由 ticket 模块单独上报业务指标。不要在 ticket 模块修改 IssueService 内部逻辑。

### 8.2 新建 Issue + 创建任务（幂等 Saga）

因为 `IssueService.Create` 自己开启事务，Ticket 模块不能在同一个数据库事务里包住它，因此采用"意图记录 + origin 去重"：

1. 校验权限、项目存在且 `workspace_slug` 已绑定、调用者有外部工作空间访问权限；
2. 生成/读取幂等记录（`Idempotency-Key` 或服务端 uuid），写入 `ticket_idempotency`（或直接以该 uuid 作为 `origin_id`）；
3. 调用 `IssueBridge.CreateIssue(..., OriginType="ticket_task", OriginID=idempotencyID)`；
4. 在 ticket 数据库事务中插入 `ticket_task`（含关联的工单/项目/外部 Issue 快照）与 `ticket_activity`，并记录幂等响应；
5. 如果第 3 步成功但第 4 步失败（例如进程崩溃）：重试同一 `Idempotency-Key` 时，先调用 `GetIssueByOrigin(workspaceID, "ticket_task", idempotencyID)` 找到已创建的 Issue，再补写任务，不重复创建 Issue；
6. 任一步校验失败返回明确 `code`，不返回半成功状态。

同时保留 `from-issues` 批量关联接口：先通过 `GetIssue` 校验每个 Issue 属于所选项目的外部 workspace 且调用者可读，再在单事务中插入任务与活动。

### 8.3 快照同步总览（三层）

`ticket_task` 是外部 Multica Issue 的快照，不是执行字段的事实来源；外部 Issue（以及核心 `issue` 表）始终是 title/status/priority/assignee 等的唯一事实来源。同步采用三层，兼顾实时性、可靠性和一致性：

1. **事件驱动主通道（近实时，V1）**：订阅核心事件总线 `issue:updated` / `issue:deleted`，更新 `ticket_task` 快照并通过 Ticket SSE 通知前端。详见 8.4。
2. **读取时对账（兜底，V1）**：打开工单详情或列表时，对 `last_synced_at` 超过 TTL 的任务按 workspace 分组批量调 `IssueBridge.GetIssue` 刷新快照。
3. **定时 sweeper（最终一致性兜底，V1）**：后台定期扫描落后快照并批量刷新，修复事件丢失、服务重启、多副本未配置 Redis、脚本直接改库等情况。

同步只覆盖 `docs/ticket-database-design.md` 中保留的 UI 常用字段（`title/description/status/status_category/status_name/priority/assignee_type/assignee_id/assignee_name/project_id/due_date/updated_at` 以及 `run_status/PR/CI` 等派生快照）；其他低频 Issue 字段不存快照，需要时通过 `issue_id` 回查。映射逻辑用 Go 实现并与前端 `workspace-issues.ts` 规则保持一致（状态 category 回退、优先级映射、agent/squad 名称解析）；补表驱动测试。

### 8.4 事件驱动实时同步设计（V1）

**目标**：workspace 中 Issue 状态/优先级/负责人等变化后，工单页面在秒级（正常 < 1s）内自动更新，无需刷新页面。当前前端 mock 数据层没有该能力，接入 Ticket API 后生效。

#### 8.4.1 事件源与订阅

复用现有核心事件发布，不修改核心 Handler/Service 的发布逻辑：

- `protocol.EventIssueUpdated`：核心 `UpdateIssue`、`BatchUpdateIssues`、delete 引起的引用更新等已经通过 `events.Bus` 发布。典型 payload 为 map：
  ```json
  {
    "issue": {
      "id": "uuid",
      "workspace_id": "uuid",
      "title": "...",
      "description": "...",
      "status": "in_progress",
      "status_category": "started",
      "status_name": "",
      "priority": "high",
      "assignee_type": "member",
      "assignee_id": "uuid",
      "project_id": "uuid",
      "due_date": "2026-12-31",
      "updated_at": "2026-12-23T...",
      "revision": 12
    },
    "status_changed": true,
    "priority_changed": false,
    "assignee_changed": false,
    "title_changed": false,
    "description_changed": false,
    "due_date_changed": false,
    "project_changed": false,
    "prev_status": "todo"
  }
  ```
  不同发布路径的 payload 可能是 `handler.IssueResponse`、`map[string]any` 或仅含 `issue_id` 的变化事件；Ticket 模块**不 import `server/internal/handler`**，而是把 `e.Payload` 经 `json.Marshal` 再解析到模块内最小结构体，兼容两种形态；缺少必要字段时记录 warning 并跳过，由读取对账/sweeper 兜底。
- `protocol.EventIssueDeleted`：payload 含 `issue_id`、`project_id`；用于把对应任务的 `sync_status` 标为 `failed`（不自动删除任务/工单）。
- 订阅注册：在 `server/cmd/server/router.go` 构造 Ticket Handler 后调用一次 `tickets.RegisterEventListeners(h.Bus, ticketsHandler)`，内部执行 `bus.Subscribe(protocol.EventIssueUpdated, ...)` 和 `bus.Subscribe(protocol.EventIssueDeleted, ...)`。不改 `server/cmd/server/listeners.go` 或其他核心监听器。
- V1 只订阅 Issue 生命周期事件；`task:running/completed/failed/cancelled`（run 状态）与 `issue_status:changed`（自定义状态目录变化）作为后续扩展，当前继续通过读取对账/sweeper 刷新 `run_status`、`status_name`。
- 变更过滤：只处理快照保留字段对应的变更；如果事件上所有 `*_changed` 标志均为 false 且没有相关字段差异（例如仅 labels/properties/附件变化），直接跳过。description 自动保存会产生高频事件，依赖队列合并与防抖。

#### 8.4.2 监听器与队列（不阻塞核心请求）

`events.Bus.Publish` 在发布请求的 goroutine 中**同步**依次调用监听器；监听器绝不能在这里做 DB 写或网络查询，否则会拖慢核心 Issue 更新接口。

- 回调只做：类型/字段校验 → 解析出 `(workspace_id, issue_id, updated_at, payload)` → 非阻塞写入有界队列（例如容量 4096 的 buffered channel）。队列满时丢弃并记录 `ticket_event_dropped_total` 日志/指标，由读取对账和 sweeper 补偿。
- Worker：启动 2–4 个 worker 消费队列；按 `hash(workspace_id + ":" + issue_id)` 分片保证同一 Issue 顺序处理。
- 合并（coalescing）：worker 维护 `map[issueKey]pendingEvent`，对同一 Issue 在 100–300ms 窗口内合并为最新事件（保留最新的 `updated_at`、合并 changed 标记、丢弃被覆盖的旧事件），吸收自动保存和批量更新突发。
- 生命周期：由 Handler 持有 worker context，`Close()`/服务关闭时停止接收并把剩余事件尽量处理完或留给 sweeper；测试可注入 fake 时钟和同步 worker（`SyncOnEvent` 选项仅测试用）。
- 只有 DB 写、SSE 推送在 worker 中执行；监听回调 panic 由现有 `events.Bus` recover 保护，模块内也记录错误计数。

#### 8.4.3 快照更新与活动（Worker 事务）

Worker 对合并后的每个事件执行：

1. 在事务中按唯一索引查询并锁定关联任务：
   ```sql
   SELECT id, ticket_id, status, status_category, updated_at
   FROM ticket_task
   WHERE workspace_id = $1 AND issue_id = $2
   FOR UPDATE;
   ```
   没有行说明该 Issue 未被任何工单关联，直接跳过（绝大多数 workspace Issue 事件会在这里被过滤，不产生写操作）。
2. 乱序保护：比较事件的 `issue.updated_at` 与任务快照 `updated_at`；事件更旧则跳过；重复事件值相同且状态未变时只更新 `last_synced_at` 或不写。
3. 解析负责人展示名 `assignee_name`：按 `assignee_type/assignee_id` 通过 `MemberDirectory` / IssueBridge 查询成员/Agent/Squad 名称（可带短缓存）；解析失败时保留旧名称并把本次更新视为成功但可记录 warn，不阻塞状态同步。
4. 计算哪些保留字段实际变化；无变化则只更新 `last_synced_at`、`sync_status='synced'`（或跳过 UPDATE）。
5. 有变化则在同事务内更新快照字段：
   `title, description, status, status_category, status_name, priority, assignee_type, assignee_id, assignee_name, project_id, due_date, created_at, updated_at, last_synced_at=now(), sync_status='synced'`；
   可用 `WHERE updated_at <= $event_updated_at` 或步骤 1 的行锁保证顺序。
6. 状态变化（`old.status <> new.status` 或 `old.status_category <> new.status_category`）时写一条 `ticket_activity`：
   - `actor_type='system'`（payload 内保留原事件 actor 信息）；
   - `action='task_status_changed'`；
   - `payload`：`{task_id, issue_id, issue_identifier, workspace_slug, from_status, to_status, from_category, to_category}`。
   - 同一事件重复投递时因状态已相同不会重复写活动（幂等）。
7. 提交事务后调用 Ticket SSE Hub 广播 `ticket_task:updated`；若是状态变化同时携带 `activity_created=true`。

锁顺序与边界：

- 只锁 `ticket_task` 行；**不锁 `ticket` 行**（避免外部 Issue 事件与工单状态变更互相阻塞）。
- 不写核心 `issue` / `issue_status` 表；不修改 `ticket.status`（Issue 状态不会自动推进工单状态，按 Q-01 产品决策；若后续要自动推进，再通过 Service 状态机执行并单独设计）。
- 单事件失败只回滚本事务、记录日志并计数，后续事件或 sweeper 会再次对齐；不阻塞队列中其他 Issue。

`EventIssueDeleted` 处理：

- 按 `(workspace_id, issue_id)` 找 `ticket_task`；找到则更新 `sync_status='failed'`、`last_synced_at=now()`，可选写 `ticket_activity(action='task_issue_deleted')`，广播 `ticket_task:issue_deleted`，**不删除**任务与工单（由产品决定是否手动移除/归档）。

#### 8.4.4 前端实时通道：Ticket SSE

为什么不用现有 workspace WebSocket：

- 现有 `WSClient` 绑定单个 Multica workspace（连接参数带 `workspace_slug`，消息按 workspace room 广播）；工单是全局 Overlay，一个工单的任务可能来自多个外部 workspace，且 `/tickets` 路由不保证与某个 workspace 的 RealtimeProvider 连接绑定。
- 为避免修改核心 realtime hub/授权范围，Ticket 模块自带一个轻量 SSE 通道，认证与会话复用现有 `middleware.Auth`，只做服务端到前端的单向推送。

设计：

- 端点：`GET /api/tickets/v1/events`（与其它 Ticket API 同一个 Auth group，校验 ticket_member active）。
- 响应头：`Content-Type: text/event-stream`、`Cache-Control: no-cache`、`Connection: keep-alive`、`X-Accel-Buffering: no`；每 15s 发送注释心跳 `: ping`；请求 context 结束后清理连接。
- 事件格式：
  ```text
  event: ticket_task:updated
  data: {"ticket_id":"...","task_id":"...","issue_id":"...","workspace_id":"...","workspace_slug":"...","changed":["status","priority"],"activity_created":true,"task":{...UI 常用字段快照...},"emitted_at":"..."}

  event: ticket_task:issue_deleted
  data: {"ticket_id":"...","task_id":"...","issue_id":"...","workspace_id":"..."}
  ```
  另发送 `event: connected` 用于客户端确认连接并触发一次主动对账。
- 权限过滤：连接记录 member/user 与数据范围；每个事件发送前调用 `Authorizer.CanViewTicket(member, ticket_id)`，无权限的连接不收到该事件（防止跨业务角色泄露）。同一连接缓存近期权限判断。
- 慢客户端：每个连接独立 buffered channel（例如 64），写超时/队列满时关闭该 SSE 连接（客户端重连后会重新拉取最新数据），不影响其他订阅者。
- 多副本扩展：本地 SSE Hub 只推送连接到当前进程的客户端。配置了 Redis（`Deps.Redis`）时，worker 更新成功后把事件 publish 到独立 Redis channel（如 `multica:ticket_events`），每个副本订阅该 channel 并分发给本地 SSE 连接；未配置 Redis 的单副本/local dev 直接本地分发即可；多副本未配置 Redis 时 SSE 可能漏事件，由前端轮询兜底与读取对账保证最终一致。Ticket 事件不 publish 到核心 `events.Bus`，避免被现有 workspace fanout 规则误广播到无关工作空间。

前端消费：

- 在 `packages/views/tickets/api.ts` 封装 SSE 连接（cookie 模式用 `EventSource`；legacy token 模式用 `fetch` + `ReadableStream` 或降级轮询），页面挂载时连接，卸载时关闭。
- 收到 `ticket_task:updated`：
  - 合并短时间内同工单事件（约 100ms）；
  - 若当前详情/列表缓存包含该任务，直接 patch 任务快照字段并更新进度；状态变化时失效/刷新时间线查询；
  - 或保守地 invalidate 对应 TanStack Query keys（工单详情、工作台列表/看板、版本列表、仪表盘）。
- 收到 `ticket_task:issue_deleted`：将该任务标记为同步失败/Issue 已删除提示，提示用户处理。
- 连接断开/重连：重连成功后主动 invalidate 当前工单相关查询；SSE 不可用（环境不支持、代理不支持长连接）时自动降级为 `refetchInterval: 15_000–30_000` + `refetchOnWindowFocus`。

#### 8.4.5 读取对账与 sweeper（兜底）

- 读取对账：工单详情、任务列表接口读取时，若存在 `last_synced_at` 早于 `TICKET_SNAPSHOT_TTL`（默认例如 30s）的任务，则按 workspace 分组批量调 `IssueBridge.GetIssue` 刷新快照（只刷新当前工单涉及的任务，限制单次批量数）；列表接口可先返回当前快照并触发异步刷新；变更同样走 8.4.3 的更新/活动/广播逻辑（保证幂等）。
- sweeper：Ticket 模块内启动独立 goroutine（例如每 2–5 分钟），分页扫描活跃工单中 `last_synced_at` 落后的 `ticket_task`，按 workspace 批量拉取最新 Issue 并刷新；记录指标；可配置关闭。无需接入核心 scheduler，也不修改核心表。
- 这层保证：事件丢失、队列满、服务重启、多副本无 Redis、外部脚本改库等场景最终会收敛；事件通道负责低延迟，对账/sweeper 负责正确性。

#### 8.4.6 配置、观测与关闭

- 环境变量/常量：
  - `MULTICA_TICKETS_EVENT_SYNC_ENABLED`（默认开；关闭时只走读取对账 + sweeper/polling）；
  - `MULTICA_TICKETS_SSE_ENABLED`（默认开）；
  - 队列容量、worker 数、合并窗口、快照 TTL、sweeper 间隔使用模块常量/可选 env；不新增核心 feature flag。
- 指标/日志（不以个人数据为标签）：received / enqueued / dropped_queue_full / coalesced / skipped_unlinked / skipped_stale / updated / activity_created / sse_clients / sse_send_failures / sweeper_fixed；解析失败、DB 错误记录 warn/error。
- 优雅关闭：Handler 提供 `Close()` 停止监听 worker 与 SSE；router/main 在 shutdown 时调用（或在注册时绑定 context）。
- 性能预期：未关联工单的 Issue 事件只做一次唯一索引查询即跳过；关联任务写入仅在快照字段实际变化时发生；description 自动保存被合并窗口吸收；单事件延迟在毫秒级，端到端（事件 → DB → SSE → 前端刷新区）通常 < 1s。

#### 8.4.7 验收标准与测试

- 在 workspace 修改一个已关联任务的 Issue 状态 → 1s 内工单详情/列表对应任务状态更新，时间线出现 `task_status_changed` 活动（如页面已打开）。
- 快速连续修改状态/优先级/描述 → 合并后最终快照为最后状态，无旧值覆盖新值（updated_at 守卫/顺序分片）。
- Issue 未关联任何工单时更新 → 不产生 ticket 表写入。
- Issue 删除 → 任务标注 `sync_status='failed'` 并向 SSE 客户端推送。
- 权限：无该工单数据范围的 ticket 成员连接 SSE 收不到事件。
- 断线/队列满/重启 → 读取对账或 sweeper 后快照恢复一致。
- 测试：
  - 事件解析单测（覆盖 `handler.IssueResponse` 形态与 `map[string]any` 形态、缺字段、无关字段事件）；
  - 合并/分片/顺序/队列满丢弃单测；
  - DB 集成测试：fixture 工单 + 任务，发布 `EventIssueUpdated` 到真实 `events.Bus`，断言 `ticket_task` 更新、`ticket_activity` 只在状态变化时新增、重复事件幂等、旧 updated_at 被忽略；使用 `t.Context()`、只断言自己 fixture 的行；
  - SSE handler 测试：鉴权、心跳、权限过滤、慢客户端断开；
  - 前端测试：SSE 事件触发 cache patch/invalidate、断线重连刷新、SSE 不可用降级轮询。

## 9. 核心流程与事务边界

### 9.1 状态机（Service 层唯一实现）

```go
var ticketTransitions = map[TicketStatus]map[TicketStatus]TransitionRule{
    StatusPending: {
        StatusAccepted: {Permission: PermReviewTicket},
        StatusDeferred: {Permission: PermReviewTicket, RequireFeedback: true},
    },
    StatusAccepted: {
        StatusScheduled: {Permission: PermReviewTicket},
        StatusDeferred:  {Permission: PermReviewTicket, RequireFeedback: true},
    },
    StatusScheduled: {
        StatusInProgress: {Permission: PermReviewTicket},
        StatusDeferred:   {Permission: PermReviewTicket, RequireFeedback: true},
    },
    StatusInProgress: {
        StatusLaunched: {Permission: PermReviewTicket, RequireLaunchDate: true},
        StatusDeferred: {Permission: PermReviewTicket, RequireFeedback: true},
    },
    StatusDeferred: {
        StatusAccepted: {Permission: PermReviewTicket},
    },
    // launched 不允许直接转换；返工通过线上修复创建关联工单或显式 reopen（待产品确认）
}
```

- `TransitionTicket` 单事务：
  1. 校验权限 `review_ticket`（或按转换映射的权限）；
  2. `SELECT ... FROM ticket WHERE id = $1 FOR UPDATE`（并校验数据范围）；
  3. 校验转换表与 guard：目标 `launched` 要求 `actual_launched_at` 在请求中提供或已存在合法值；目标 `deferred` 要求 `acceptance_feedback` 非空；
  4. 更新 `ticket.status`、`revision = revision + 1`、`updated_at = now()`；DB CHECK 作为第二道防线；
  5. 写 `ticket_activity`（结构化 `from_status` / `to_status` / `reason`）；
  6. 如需上线消息，在同一事务写 `ticket_message`；
  7. 返回更新后的 ticket + `available_transitions`。
- `PATCH /tickets/{id}` 里任何试图直接修改 `status` 的请求拒绝；状态只能走 `/transitions`。
- 修改 `actual_launched_at` / `acceptance_feedback` 时在同一事务校验当前状态不变量；已上线清空上线日期返回 422 `launch_date_required`；延期清空反馈返回 422 `feedback_required`。
- 前端详情按钮、下拉选择器、看板拖拽统一调用该转换接口；可用转换由后端 `available_transitions` 返回，减少前端规则漂移。

### 9.2 创建工单

- `submit_ticket` 权限 + 成员 active 校验。
- 只允许初始状态 `pending`（需要直接创建 `accepted` 属于特殊流程，用独立权限/参数，默认禁止）。
- 由于工单与项目解耦，创建入参不再接受 `project_id`（如果产品后续恢复，再在 schema 增加可选字段）；`version_id` 也不在创建时绑定，改由版本管理流程单独关联。
- 校验：标题非空且长度限制、任务类型/优先级/来源枚举、截止日期合法日期且可选、点数 >= 0、`related_ticket_id` 存在且源工单为 `launched`（线上修复）。
- `ticket_number` 由数据库序列生成（已确认）：`tk.ticket_number_seq` 起始 101，事务内 `nextval` 格式化为 `TKT-<seq>`，全局唯一，不按项目/来源加前缀。
- 同事务写 `ticket`、初始 `created_ticket`/`submitted` 活动；创建人在 `reporter_member_id`（外部提报时允许无 member，使用快照姓名/邮箱）。
- `Idempotency-Key` 必填或推荐；重复请求返回同一工单。
- 创建 `related_ticket_id` 的线上修复工单时，同时给源工单写 `online_fix_created` 活动（同一事务）。

### 9.3 任务、规划、版本、发布

- **任务（`ticket_task`）**：
  - `from-issues`：校验工单/工单项目/工作空间绑定、外部 Issue 归属与访问、唯一性，事务写入 `ticket_task` 快照与活动；
  - `from-new-issue`：按 8.2 幂等 Saga；如果项目配置了 `external_project_id`，创建 Issue 时传入 `ProjectID`；
  - 删除任务只删除 `ticket_task` 记录，不取消/删除外部 Issue；UI 需文案说明；若未来支持取消 Issue，作为独立显式动作并记录外部操作。
- **规划**：
  - 创建校验 `start_date <= end_date`、名称、项目；
  - 状态流转集中定义（`draft → approved → active → completed/cancelled` 等，待产品确认完整表）；
  - 添加/移除/排序/承诺变更走 `manage_plan` 权限 + 单事务；批量重排一次事务更新；completed/cancelled 状态禁止修改（或走显式 reopen 接口）；
  - 候选工单归属规则见 Q-02（工单无项目后，推荐按"工单的任一任务所属 `ticket_project_id` 属于该规划项目"校验，或允许显式加入并提示）。
- **版本/发布**：
  - 新增版本 CRUD（当前 UI 缺失）；
  - 版本状态流转 + 工单集合替换在事务内完成，已发布/已取消版本锁定（或显式 reopen）；
  - 发布记录唯一号约束、真实操作人/时间；
  - 发布状态流转：`pending → deploying → succeeded/failed`，`succeeded → rolled_back`（或按产品简化）；
  - `succeeded` 是否自动推进关联工单到 `launched` 及如何取得 `actual_launched_at` 见 Q-05；无论规则如何，都在同一业务用例中通过 Service 调用状态机，不直接改字段。
- **计划/版本与工单关系**：全部用 `ticket_plan_item` / `ticket_version_ticket` 关联表维护，不再双写 `ticket` 内嵌字段。

### 9.4 锁顺序与一致性

- 单工单变更：先锁 `ticket` 行（`FOR UPDATE`），再写子表/关联；
- 计划/版本批量变更：先锁 `ticket_plan` / `ticket_version` 行，再按 `ticket.id` 升序锁涉及的 ticket 行（避免多工单批量操作死锁）；
- 不跨模块持有核心表锁；调用 IssueService 时不在外层事务中持有 ticket 行锁（通过幂等/意图记录处理一致性问题）；
- 关键写操作全部单事务；状态、审计、消息、关联合并提交；
- 并发编辑使用 `revision` 乐观锁，冲突返回 409 `revision_conflict`（与现有 `writeRevisionConflict` 风格一致）。

## 10. 前端接入方式（替换 Mock）

当前 `packages/views/tickets/mock-data.ts` / `permissions-data.ts` 的函数按领域替换为 Ticket API 调用：

| 当前 Mock 入口 | 后端 API |
| --- | --- |
| `listProjects` / `findProject` | `GET /api/tickets/v1/projects`（局部缓存或随详情返回） |
| `listTickets` / `findMockTicket` | `GET /api/tickets/v1/tickets`、`GET /api/tickets/v1/tickets/{ref}` |
| `addTicket` / `updateTicket` | `POST /tickets`、`PATCH /tickets/{id}`；状态变更统一 `POST /tickets/{id}/transitions` |
| 任务读写、`createWorkspaceIssueForTicket` | 第 4 节 `/tickets/{ref}/tasks` 端点 + `from-new-issue` |
| 规划/版本/发布/权限 | 第 4 节对应端点 |
| 仪表盘聚合 | `GET /api/tickets/v1/dashboard` |
| `appendTicketEvent` / `addTicketMessage` | 由后端自动写活动；评论走 messages 端点 |

前端约定：

- 新增 `packages/views/tickets/api.ts`（或 core 中的 ticket client）统一处理请求、zod 解析（`parseWithFallback`）、错误 code 映射；
- TanStack Query 管理服务端状态；`progress.ts`、状态展示文案可保留纯计算用于乐观展示，但最终以服务端返回为准；
- 删除 `workspace-issues.ts` 中模糊匹配与默认回退逻辑（或仅保留纯映射工具），工作空间列表/Issue 列表可继续走现有 Multica API，Issue 创建与任务关联走 Ticket API；
- 现有 UI 测试逐步改为 mock Ticket API client，移除对 `mock-data` 可变 Map 的依赖。

## 11. 测试与验证计划

### 后端测试

- **状态机/纯函数单测**：所有允许/禁止转换、launch/deferred guard、DB CHECK 对照、进度计算（cancelled/deferred/空任务边界）。
- **权限测试**：角色矩阵、项目覆盖、数据范围（own/team/assigned/all）、暂停成员、最后 owner 保护、越权访问返回 403/404。
- **Bridge 测试**：fake `IssueService`/queries 或 DB 集成；workspace 绑定、访问校验、Issue origin 去重、重试恢复、映射字段。
- **Handler/DB 测试**：使用现有 `testutil` 模式；DB 测试注意共享数据库并发安全（只断言自己 fixture 的 ID/行，不依赖全局总量；使用 `t.Context()`，不要加很短的 wall-clock deadline；触发器/数据限定在 fixture 范围）。
- **迁移测试**：独立 schema 下 up/down 可逆；每个 concurrent index 迁移文件只有一条语句；无 FK 声明检查；gofmt/go vet。
- **幂等/并发**：同一 `Idempotency-Key` 并发创建工单/Issue 只产生一份资源；乐观锁 revision 冲突；批量排序/版本替换并发。
- **事件驱动同步**：发布 `EventIssueUpdated` / `EventIssueDeleted` 到测试事件总线，校验 `ticket_task` 快照更新、`ticket_activity` 状态变更幂等、旧事件丢弃、无关联 Issue 跳过、SSE 权限过滤与慢客户端断开、队列满降级由对账/sweeper 修复（详见 8.4.7）。

### 前端与全仓

- 现有 `pnpm --filter @multica/views typecheck`、`eslint`、`vitest`；
- 工单页面测试改为 mock API client，覆盖创建、状态转换、任务关联、权限禁用、错误提示；
- 全仓 `pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm check:ui-*`；
- Go：`gofmt`、`go vet`、`make test` 或对应包测试；迁移编号独立，不触发上游编号冲突检查。

## 12. 实施顺序（建议）

1. **Phase 0 — 模块骨架 + 迁移**
   - 新增 `internal/tickets` 迁移/runner/`cmd/tickets-migrate`、sqlc 配置、`router.go` 挂载空路由（特征开关可先关闭）。
   - 建表、默认权限矩阵 seed、bootstrap owner。
2. **Phase 1 — 工单核心**
   - 工单 CRUD、状态机转换、评论/时间线/审计、字段更新。
   - 前端工作台与详情接入 API，替换 mock。
3. **Phase 2 — 权限闭环**
   - `Authorizer` 接入全部接口、项目/成员/权限矩阵接口；所有操作鉴权、数据范围过滤、权限页联调。
4. **Phase 3 — 任务与 Issue Bridge、事件驱动同步、规划、版本/发布、仪表盘**
   - 实现 `from-issues` / `from-new-issue` 幂等流程；
   - 实现 8.4 的事件驱动实时同步：订阅 `issue:updated` / `issue:deleted` → 队列/合并 → `ticket_task` 快照与活动 → Ticket SSE `/events`；同时落地读取对账与 sweeper 兜底；
   - 前端接入 Ticket SSE（含断线重连与轮询降级）；
   - 规划/版本/发布 CRUD 与状态机；
   - Dashboard 聚合查询；替换 mock-data/permissions-data。
5. **Phase 4 — 增强**
   - 审计页、附件真实上传、通知中心、Support 外部提报、桌面/移动接入、跨副本 Redis SSE fanout 压测与告警（按范围确认）。

## 13. 待确认问题（后端相关）

| # | 问题 | 影响 | 建议 |
| --- | --- | --- | --- |
| Q-01 | `ticket_member` / `ticket_department` 如何初始化？ | 权限、bootstrap、部署流程 | **暂缓**：后续接入钉钉通讯录同步初始化部门/成员；同步前可用 env/CLI 指定初始 owner；`ticket_member` 仍仅为 Multica `user` 的工单扩展表，不映射/同步 Multica workspace 成员 |
| Q-02 | 工单与项目解耦后：规划/版本如何选择工单？项目是否对应一个新的 `ticket_project` 表，还是复用上游 `project`？`ticket_project.workspace_slug` 如何维护？ | 规划/版本候选规则、任务项目校验、Issue Bridge | 用 `ticket_project` 显式绑定 workspace；规划/版本候选按"工单存在该项目任务"校验，或允许手动加入并提示 |
| Q-03 | 工单模块全局数据权限是否符合安全要求？是否需要按 Multica 工作空间隔离？ | Auth、表设计、API | 按当前 Overlay 设计保持全局 + ticket 自身权限；若需要隔离，为所有 `ticket_*` 加 `workspace_id` 并挂 workspace middleware |
| Q-04 | 新建 Issue 的 `origin_type` 选择（核心 `issue_origin_type_check` 不接受 `ticket_task`） | 核心文件改动 vs 幂等反查 | 不改核心约束：使用允许的 `origin_type=agent_create` + 命名空间 UUID `origin_id`（`ticket_task` 语义由 `tk.ticket_idempotency` 承载），通过 `(workspace_id, origin_type, origin_id)` 幂等反查，见 `internal/tickets/bridge.go` |
| Q-05 | 版本发布 `succeeded` 是否自动将工单推到 `launched`？`actual_launched_at` 取发布日还是需要人工确认？ | 发布流程、状态机 | 需产品确认；若自动，同一事务/流程内调用状态机并记录来源 |
| Q-06 | 任务与外部 Issue 的对应关系？删除任务是否仅删除 `ticket_task`？cancelled Issue 是否计入进度分母？ | 表结构唯一约束、删除行为、进度口径 | 当前 `ticket_task` 一条任务对应一个外部 Issue，且同一 workspace 的 Issue 全局唯一对应一条任务；删除任务仅删本地记录，取消 Issue 作为显式动作 |
| Q-07 | 附件是否复用现有 `attachment` 表（属于 workspace）还是 ticket 独立存储？外部 `/support` 附件如何隔离？ | 上传接口、存储配额、权限 | 优先复用现有 storage 适配器并保存外部 attachment 引用；确认是否允许用户在 ticket 全局上传 |
| Q-08 | 工单编号格式？ | URL、唯一约束、数据迁移 | **已确认**：全局唯一 `TKT-<seq>`，`tk.ticket_number_seq` 起始 101，不按项目/来源加前缀；存量 mock ID 如需保留另行导入 |
| Q-09 | 版本与工单是否限制一张工单只能属于一个版本？规划是否允许多个项目/跨项目工单？ | 关联表唯一约束、UI | 默认一工单最多一个当前版本；规划项校验按 Q-02 规则 |
| Q-10 | 审计与权限变更是否共用 `ticket_activity` 还是单独 `ticket_permission_activity`？保留期限/可见范围？ | 表设计、清理任务、`view_audit` 页面 | 建议 ticket 内活动用 `ticket_activity`，成员/权限变更同表加高权限 action 或独立表；先按永久保留设计，后续加归档策略 |
| Q-11 | Issue 状态变化的实时同步方案？ | core event bus 订阅、SSE 通道、前端缓存更新 | **已确定（V1）**：事件驱动为主（`issue:updated`/`issue:deleted` → 快照 → Ticket SSE `/events`），读取对账与 sweeper 兜底，SSE 断开时前端轮询降级；不改核心事件流（详见 8.4）。仍待确认：多副本部署是否需要 V1 就启用 Redis fanout |
| Q-15 | Ticket SSE 在认证上统一使用现有 cookie/JWT（legacy token 模式用 fetch 流），是否需要单独限制 SSE 并发连接数/速率？ | 网关长连接、代理超时配置 | 默认单用户少量连接 + 心跳 15s；生产可加每用户连接上限和代理超时配置，避免无限连接 |
| Q-12 | `support` 外部提报的认证方式（匿名？邮箱验证码？公开链接签名？）与防刷策略？ | 公开路由、验证码、限流、附件 | 需要单独安全评审；公开路由放在 Auth group 外，使用现有限流/验证码基础设施 |
| Q-13 | 工单是否允许删除/归档？用户/外部工作空间被删除时，`ticket_*` 数据如何清理？ | 清理任务、账户删除钩子、数据保留 | 建议工单仅归档/软删除，不物理删除；成员用 user_id 无 FK，用户删除后保留历史展示名；确认是否需要接入账户删除流程 |
| Q-14 | 迁移执行方式：由部署脚本显式执行 `cmd/tickets-migrate`，还是 fork 的 `make start/setup` 自动执行？是否默认关闭 Ticket 路由直到迁移完成？ | 部署与本地启动体验 | 建议启动前执行迁移；未迁移时 Ticket API 返回明确错误或由环境变量关闭 |

## 14. 总结

- **最小侵入的关键**：把工单做成 `server/internal/tickets` 自包含包，只通过 `IssueBridge` 调用现有 `IssueService` 和只读查询；现有后端文件只改 `router.go` 一处挂载、`sqlc.yaml` 一个生成块和可选 Makefile 迁移目标。
- **独立迁移**：独立 schema `tk` + 独立目录 + `tk.ticket_schema_migrations`，不使用上游迁移编号，不触碰 `public` 核心表结构。
- **后端职责**：状态机、不变量、权限、事务、审计、真实时间戳、幂等全部放在服务端；前端只消费 `/api/tickets/v1`。
- **实时反馈**：V1 采用"核心 `issue:updated` 事件 → ticket_task 快照更新 → Ticket SSE → TanStack Query 更新/失效"的事件驱动链路，并配合读取对账与 sweeper 兜底，不改核心 Issue 事件发布逻辑。
- **优先实现顺序**：骨架与迁移 → 工单核心与状态机 → 权限闭环 → Issue Bridge/任务/事件驱动同步/规划/版本/发布 → 增强能力。
