# 工单系统数据库设计（V1）

日期：2026-12-23
状态：设计稿（已吸收数据库评审与后续确认项，尚未生成迁移文件）
关联：`docs/ticket-backend-design.md`、`docs/ticket-system-design-review.md`

## 0. 已确认设计结论摘要

1. **同库独立 schema**：工单表统一放在现有 PostgreSQL 数据库的 `tk` schema 下（如 `tk.ticket_member`、`tk.ticket`），核心 Multica 表保留在 `public`；独立迁移目录 `server/internal/tickets/migrations/`、独立迁移 ledger `tk.ticket_schema_migrations`、独立 sqlc 包，不修改上游迁移和核心表。
2. **成员身份**：`tk.ticket_member` 是 Multica `user` 的工单侧扩展表，`user_id` 唯一对应 `public."user".id`；不保存登录凭据，不重复存储 `name/email/avatar`，展示信息由 `MemberDirectory` 从核心 `user` 表解析。
3. **部门、角色、权限在工单内独立设计**：
   - 部门表 `tk.ticket_department`，支持 `parent_id` 部门树与 `manager_member_id` 负责人；
   - 工单角色为 `owner / admin / product / developer / business_lead / business / viewer`，以 `tk.ticket_member.role` 为唯一事实来源；
   - 权限由 `tk.ticket_role_permission`（全局矩阵）与 `tk.ticket_project_role_permission`（项目覆盖）维护；
   - **不读取、不映射 Multica `member.role` / `project_member`**，也不自动同步 Multica 工作空间成员；工单角色不反向影响 Multica 权限。
4. **初始化暂缓**：`tk.ticket_member` / `tk.ticket_department` 后续通过钉钉通讯录同步初始化；同步的外部 ID 映射与未注册用户策略在做同步时确定。同步接入前可临时通过 env/CLI 指定初始 owner，不在请求中自动提升第一个用户。
5. **工单编号**：`ticket_number` 格式为 `TKT-<seq>`，全局序列 `tk.ticket_number_seq` 起始 `101`，不按项目/来源加前缀；存量 mock 编号如需保留另行导入。
6. **工单与项目解耦**：`tk.ticket` 无 `project_id` / `workspace_id`；`ticket_task` 通过 `ticket_project_id` 关联工单项目，通过 `workspace_id + issue_id` 关联外部 Multica Issue；`ticket_project.external_project_id` 不强制绑定，填写时严格校验。
7. **数据库约束与迁移规则**：不使用数据库外键/级联；主键按 migrations 327–334 约定用 concurrent unique index + attach 落地；二级索引均为单独迁移文件的 `CREATE [UNIQUE] INDEX CONCURRENTLY`；迁移 SQL 显式限定 `tk.` 与 `public.`，不依赖 `search_path`。
8. **与 Multica 的交互边界**：只复用 Multica 登录身份（`X-User-ID`）与 Issue Bridge 外部权限校验；工单表不直接读写核心 `public` 表，Issue Bridge 通过现有 `IssueService`/只读查询访问核心数据。

## 1. 设计原则

1. **同库独立 schema**：工单表全部建在同一个 PostgreSQL 数据库的独立 schema `tk` 下（物理表名如 `tk.ticket_member`、`tk.ticket`；本文档表格中省略 `tk.` 前缀），使用独立迁移目录 `server/internal/tickets/migrations/` 和独立 ledger `tk.ticket_schema_migrations`，不修改上游 `server/migrations/` 与 `public` schema 中的核心表。
   - `tickets-migrate` 启动时先执行 `CREATE SCHEMA IF NOT EXISTS tk`，所有迁移 SQL、索引、序列、sqlc 查询都显式写 `tk.` 限定（跨 schema 访问核心表时显式写 `public."user"` 等），不依赖会话 `search_path`。
   - 应用数据库角色需要 `USAGE ON SCHEMA tk` 及 `tk` 下对象/序列权限；若迁移角色与应用角色不同，由部署配置授予权限。
   - 工单与 `public` 核心表之间只做逻辑引用（如 `tk.ticket_member.user_id → public."user".id`），不建数据库外键；同一数据库内跨 schema 事务仍然原子。
2. **不使用外键与级联**：按仓库规则，表之间不建立数据库 `FOREIGN KEY` / `ON DELETE CASCADE`；关联存在性、归属和清理在 Service 事务中完成。
3. **索引规则**：业务 `UNIQUE` 约束与 `CHECK` 写在 `CREATE TABLE` 内；所有二级索引使用 `CREATE [UNIQUE] INDEX CONCURRENTLY`，每个索引单独一个迁移文件；单列 `id` 主键按第 8 条的 concurrent unique index + attach 方式落地。
4. **真实时间**：日期字段用 `DATE`，事件/审计/消息用 `TIMESTAMPTZ`；不再保存 `12/18 12:30` 这类展示字符串。
5. **工单全局、与项目解耦**：
   - `ticket` 表**没有** `project_id` / `workspace_id`；工单本身不绑定项目。
   - 工单下的子项统一为**任务**（`ticket_task`），不再使用"需求 Requirement"作为独立实体；任务通过 `ticket_task.ticket_project_id` 关联工单项目，通过 `ticket_task.workspace_id` + `ticket_task.issue_id` 关联外部 Multica 工作空间中的项目 Issue。
   - 文档中后续统一使用 `ticket_task`；旧的 `ticket_requirement` / `ticket_requirement_issue` 方案已废弃。
   - `ticket_project.workspace_slug` 显式绑定外部 Multica 工作空间，仅用于 Issue Bridge。
6. **服务端可校验的不变量尽量加 DB CHECK 兜底**：例如 `launched` 必须有上线日期，`deferred` 必须有受理反馈。
7. **审计与活动结构化**：`payload` 存 JSONB 结构化字段，而不是只存拼好的展示文案；UI 文案由前端按 key 和 i18n 渲染。
8. **新表主键按仓库最新迁移约定（migrations 327–334）**：`id` 不在 `CREATE TABLE` 中内联声明 `PRIMARY KEY`；先建表，再用单独的单语句 `CREATE UNIQUE INDEX CONCURRENTLY ..._pkey_uidx`，最后用 `ALTER TABLE ... ADD CONSTRAINT ... PRIMARY KEY USING INDEX ...` 附加主键。下面的 DDL 为了可读性保留了 `id` 列定义，正式迁移文件按该拆法落地。

## 2. ER 关系概览

```text
ticket_department ──< ticket_member (department_id)
ticket_member ──< ticket_member_project >── ticket_project
      │                                           │
      │                                           ├──< ticket_plan ──< ticket_plan_item >──┐
      │                                           │        └──< ticket_plan_key_result     │
      │                                           ├──< ticket_version ──< ticket_version_ticket >──┤
      │                                           │        └──< ticket_release               │
      │                                           └──< ticket_task (ticket_project_id) >── ticket
      │                                                    │   │
      │                                                    │   └──(workspace_id, issue_id)──▶ 外部 Multica issue（逻辑引用）
      │                                                    └──(只保存 UI 常用字段快照)
      │
      ├──< ticket (assignee / reporter / created_by / updated_by 逻辑引用)
      │       ├──< ticket_message ──< ticket_message_reaction
      │       ├──< ticket_activity
      │       └──< ticket_attachment
      └──< ticket_admin_audit（成员/权限/项目/规划/版本/发布变更）

ticket_role_permission（全局角色权限矩阵）
ticket_project_role_permission（项目级覆盖）
ticket_idempotency（创建类接口幂等记录）
```

说明：

- 图中所有连线均为**逻辑引用**，没有数据库外键。
- `ticket_task` 是工单下的**任务表**：一条任务 = 本工单下的一个任务 + 对应工作空间中一个真实 Multica Issue 的字段快照与引用。一个工单可以有多个任务；任务通过 `ticket_project_id` 关联工单项目（项目再绑定 `workspace_slug`），通过 `workspace_id` + `issue_id` 关联外部 Issue。
- 工单的"项目"由 `ticket_task.ticket_project_id` 推导（去重）；工单本身无 `project_id`。
- 规划、版本仍以项目为组织单位；规划条目和版本工单通过关联表维护，不依赖 `ticket.project_id`。

## 3. 表结构详细设计

以下 DDL 为单个初始化迁移的主体（索引与 seed 拆分到后续迁移文件）。字段类型、默认值和约束可直接作为 V1 实现基础。

> 为便于阅读，表格和示例 DDL 省略了 schema 前缀；实际对象全部位于 `tk` schema，迁移 SQL 和 sqlc 查询必须写成 `tk.ticket_*` / `tk.ticket_number_seq` / `tk.ticket_schema_migrations`；跨 schema 读取核心用户时显式写 `public."user"`。

### 3.1 `ticket_department` — 工单部门

工单系统的部门由工单模块独立维护，与 Multica 工作空间/团队组织无关。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | UUID PK | 工单部门 ID |
| `name` | TEXT NOT NULL | 部门名称 |
| `parent_id` | UUID | 上级部门（逻辑引用 `ticket_department.id`，可空） |
| `manager_member_id` | UUID | 部门负责人（逻辑引用 `ticket_member.id`，可空） |
| `sort_order` | INTEGER NOT NULL DEFAULT 0 | 排序值 |
| `status` | TEXT NOT NULL DEFAULT 'active' | `active / archived` |
| `revision` | BIGINT NOT NULL DEFAULT 1 | 乐观锁 |
| `created_at` / `updated_at` | TIMESTAMPTZ NOT NULL DEFAULT now() | 时间戳 |

```sql
CREATE TABLE ticket_department (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL CHECK (btrim(name) <> ''),
    parent_id UUID,
    manager_member_id UUID,
    sort_order INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
    revision BIGINT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (parent_id IS NULL OR parent_id <> id),
    CHECK (manager_member_id IS NULL OR manager_member_id <> id)
);
```

- 当前一个成员归属一个部门（`ticket_member.department_id`）；如后续需要多部门，再新增 `ticket_member_department`。
- 部门树不能形成环、归档部门不可继续绑定新成员，由 Service 事务校验。

### 3.2 `ticket_member` — 工单成员扩展表（Multica user 扩展）

`ticket_member` 是 Multica `user` 的工单侧扩展表，不是独立账号体系：不保存登录凭据，不重复存储 `name` / `email` / `avatar`，展示信息由 `MemberDirectory` 从核心 `user` 表解析。

部门、角色、权限矩阵、数据范围全部由工单模块独立设计，**不读取、不映射 Multica 的 `member.role`**；与 Multica 唯一的关联是 `user_id → user.id`（供登录身份与展示信息使用）。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | UUID PK | 工单内部成员键；其他表的 member 引用使用它 |
| `user_id` | UUID NOT NULL UNIQUE | 对应 Multica `user.id`（来自 Auth 的 `X-User-ID`） |
| `role` | TEXT NOT NULL | 工单角色：`owner / admin / product / developer / business_lead / business / viewer` |
| `department_id` | UUID | 所属工单部门（逻辑引用 `ticket_department.id`，可空） |
| `manager_member_id` | UUID | 业务成员的上级（`team_tickets` 数据范围） |
| `status` | TEXT NOT NULL DEFAULT 'active' | `active / suspended` |
| `last_active_at` | TIMESTAMPTZ | 最近活跃时间 |
| `joined_at` | TIMESTAMPTZ NOT NULL DEFAULT now() | 加入时间 |
| `revision` | BIGINT NOT NULL DEFAULT 1 | 乐观锁 |
| `created_at` / `updated_at` | TIMESTAMPTZ NOT NULL DEFAULT now() | 时间戳 |

```sql
CREATE TABLE ticket_member (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL UNIQUE,
    role TEXT NOT NULL CHECK (role IN ('owner','admin','product','developer','business_lead','business','viewer')),
    department_id UUID,
    manager_member_id UUID,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
    last_active_at TIMESTAMPTZ,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    revision BIGINT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (manager_member_id IS NULL OR manager_member_id <> id)
);
```

- 与 Multica `member.role` 无自动映射：Multica 的 owner/admin/member/guest 不决定工单角色，工单角色变更也不影响 Multica 权限。
- `ticket_member.user_id` 的初始化/bootstrap 策略见第 8 节问题 Q-01：后续接入钉钉通讯录同步来初始化工单成员和部门，当前暂不冻结；同步接入前可用 env/CLI 指定初始 owner，不会在请求中自动提升第一个用户为 owner。
- 工单侧通过 `MemberDirectory` 关联核心 `user` 表获取显示名、邮箱、头像；工单表里的 `reporter_name` / `assignee_name` / `author_name` 等仅是历史快照。

### 3.3 `ticket_project` — 工单项目

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | UUID PK | 项目 ID |
| `key` | TEXT NOT NULL UNIQUE | 大写项目 key，如 `TKT`、`WEB` |
| `name` | TEXT NOT NULL | 项目名称 |
| `description` | TEXT NOT NULL DEFAULT '' | 描述 |
| `status` | TEXT NOT NULL DEFAULT 'active' | `active / paused / archived` |
| `owner_member_id` | UUID NOT NULL | 项目负责人（ticket_member.id） |
| `workspace_id` | UUID NOT NULL | 外部 Multica 工作空间 ID；保存时通过 Issue Bridge 解析并校验 |
| `workspace_slug` | TEXT NOT NULL | 外部 Multica 工作空间 slug；保存时通过 Issue Bridge 校验存在 |
| `workspace_name` | TEXT NOT NULL DEFAULT '' | 工作空间展示名快照 |
| `external_project_id` | UUID | 外部 Multica 项目 ID（可选）。配置后，任务 Issue 必须属于该项目，新建 Issue 时传入该 `project_id` |
| `revision` | BIGINT NOT NULL DEFAULT 1 | 乐观锁 |
| `created_at` / `updated_at` | TIMESTAMPTZ NOT NULL DEFAULT now() | 时间戳 |

```sql
CREATE TABLE ticket_project (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    key TEXT NOT NULL CHECK (key ~ '^[A-Z0-9]+$'),
    name TEXT NOT NULL CHECK (btrim(name) <> ''),
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','archived')),
    owner_member_id UUID NOT NULL,
    workspace_id UUID NOT NULL,
    workspace_slug TEXT NOT NULL CHECK (btrim(workspace_slug) <> ''),
    workspace_name TEXT NOT NULL DEFAULT '',
    external_project_id UUID,
    revision BIGINT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

- `workspace_id` / `workspace_slug` / `external_project_id` 均为外部 Multica 引用，不是数据库外键；保存/修改项目时由 Service 调用 Issue Bridge 校验工作空间（以及外部项目）存在。
- 若配置了 `external_project_id`：任务只能关联该项目下的 Issue，新建任务时调用 `IssueService.Create` 传入 `ProjectID`；未配置时任务可关联该工作空间下任意项目的 Issue，或由业务选择（见 Q-02）。

### 3.4 成员项目绑定与权限矩阵

工单角色与权限独立设计，与 Multica 工作空间成员角色完全分离；`ticket_member.role`、`ticket_role_permission`、`ticket_project_role_permission` 均由工单模块维护。

```sql
CREATE TABLE ticket_member_project (
    member_id UUID NOT NULL,
    project_id UUID NOT NULL,
    created_by_member_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (member_id, project_id)
);

CREATE TABLE ticket_role_permission (
    role TEXT NOT NULL CHECK (role IN ('owner','admin','product','developer','business_lead','business','viewer')),
    permission TEXT NOT NULL CHECK (permission IN (
        'view_all_tickets','submit_ticket','review_ticket','split_requirement','link_issue',
        'manage_plan','manage_version','manage_members','manage_permissions','view_audit'
    )),
    enabled BOOLEAN NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (role, permission)
);

CREATE TABLE ticket_project_role_permission (
    project_id UUID NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('owner','admin','product','developer','business_lead','business','viewer')),
    permission TEXT NOT NULL CHECK (permission IN (
        'view_all_tickets','submit_ticket','review_ticket','split_requirement','link_issue',
        'manage_plan','manage_version','manage_members','manage_permissions','view_audit'
    )),
    enabled BOOLEAN NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, role, permission)
);
```

- 全局矩阵默认值由 seed 迁移写入（取值来自 `packages/views/tickets/permissions-data.ts` 的 `seedRolePermissions`）；`owner` 永远视为全权限，Service 拒绝修改。
- `ticket_project_role_permission` 只存与全局默认不同的覆盖值；清除项目覆盖即删除对应行。

### 3.5 `ticket` — 工单主表

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | UUID PK | 工单主键 |
| `ticket_number` | TEXT NOT NULL UNIQUE | 人类可读编号，格式 `TKT-<seq>`，全局序列 `tk.ticket_number_seq` 起始 101（已确认） |
| `title` | TEXT NOT NULL | 标题 |
| `description` | TEXT NOT NULL DEFAULT '' | 描述（Markdown/富文本存储） |
| `type` | TEXT NOT NULL | `feature / bug / improvement / tech_debt / research / task` |
| `priority` | TEXT NOT NULL | `p0 / p1 / p2 / p3` |
| `status` | TEXT NOT NULL DEFAULT 'pending' | `pending / accepted / scheduled / in_progress / launched / deferred` |
| `source` | TEXT NOT NULL DEFAULT 'product' | `business / product / developer / customer / system` |
| `business_impact` | TEXT NOT NULL DEFAULT '' | 业务影响 |
| `expected_outcome` | TEXT NOT NULL DEFAULT '' | 预期结果 |
| `is_core` | BOOLEAN NOT NULL DEFAULT false | 是否核心需求 |
| `acceptance_feedback` | TEXT NOT NULL DEFAULT '' | 受理/延期反馈 |
| `actual_launched_at` | DATE | 实际上线日期（满意度 14 天窗口起算） |
| `assignee_type` | TEXT NOT NULL DEFAULT 'none' | `member / agent / squad / none` |
| `assignee_member_id` | UUID | 内部成员负责人（ticket_member.id） |
| `assignee_external_workspace_slug` | TEXT | 外部 Agent/Squad 所在工作空间 |
| `assignee_external_id` | UUID | 外部 Agent/Squad ID |
| `assignee_name` | TEXT NOT NULL DEFAULT '' | 负责人展示名快照（兼容未映射成员/外部） |
| `reporter_member_id` | UUID | 提交人成员 ID（外部提报可为空） |
| `reporter_name` | TEXT NOT NULL DEFAULT '' | 提交人展示名 |
| `reporter_email` | TEXT | 提交人邮箱 |
| `due_date` | DATE | 截止日期（可为空） |
| `estimated_points` | INTEGER NOT NULL DEFAULT 0 | 故事点，>= 0 |
| `related_ticket_id` | UUID | 线上修复工单的源工单 |
| `created_by_member_id` | UUID NOT NULL | 创建人 |
| `updated_by_member_id` | UUID NOT NULL | 最后修改人 |
| `revision` | BIGINT NOT NULL DEFAULT 1 | 乐观锁（`If-Match`/请求 revision） |
| `created_at` / `updated_at` | TIMESTAMPTZ NOT NULL DEFAULT now() | 时间戳 |

```sql
CREATE TABLE ticket (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_number TEXT NOT NULL UNIQUE CHECK (btrim(ticket_number) <> ''),
    title TEXT NOT NULL CHECK (btrim(title) <> ''),
    description TEXT NOT NULL DEFAULT '',
    type TEXT NOT NULL CHECK (type IN ('feature','bug','improvement','tech_debt','research','task')),
    priority TEXT NOT NULL CHECK (priority IN ('p0','p1','p2','p3')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','scheduled','in_progress','launched','deferred')),
    source TEXT NOT NULL DEFAULT 'product' CHECK (source IN ('business','product','developer','customer','system')),
    business_impact TEXT NOT NULL DEFAULT '',
    expected_outcome TEXT NOT NULL DEFAULT '',
    is_core BOOLEAN NOT NULL DEFAULT false,
    acceptance_feedback TEXT NOT NULL DEFAULT '',
    actual_launched_at DATE,
    assignee_type TEXT NOT NULL DEFAULT 'none' CHECK (assignee_type IN ('member','agent','squad','none')),
    assignee_member_id UUID,
    assignee_external_workspace_slug TEXT,
    assignee_external_id UUID,
    assignee_name TEXT NOT NULL DEFAULT '',
    reporter_member_id UUID,
    reporter_name TEXT NOT NULL DEFAULT '',
    reporter_email TEXT,
    due_date DATE,
    estimated_points INTEGER NOT NULL DEFAULT 0 CHECK (estimated_points >= 0),
    related_ticket_id UUID,
    created_by_member_id UUID NOT NULL,
    updated_by_member_id UUID NOT NULL,
    revision BIGINT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (status <> 'launched' OR actual_launched_at IS NOT NULL),
    CHECK (status <> 'deferred' OR btrim(acceptance_feedback) <> ''),
    CHECK (related_ticket_id IS NULL OR related_ticket_id <> id)
);
```

编号生成（已确认）：`CREATE SEQUENCE tk.ticket_number_seq START WITH 101;`，Service 在事务中 `nextval` 后格式化为 `TKT-<number>` 写入 `ticket_number`；全局唯一，不按项目/来源加前缀。

说明：
- 按最新产品口径，`ticket` **没有 `project_id`**；列表/详情里的"项目"从 `ticket_task.ticket_project_id` 推导。
- `version_id` / `plan_ids` 不内嵌在 `ticket`，统一走关联表，避免双写漂移。

### 3.6 `ticket_task` — 工单任务表（替代旧的 `ticket_requirement`）

**语义**：一条 `ticket_task` = 某个工单下的一个任务；它关联一个外部 Multica Issue，并保存在该工作空间/项目中的字段快照。字段命名和类型尽量与 `issue` 表一致，便于直接映射、筛选和后续同步；额外的列只用于"属于哪个工单/项目/工作空间"和同步状态。

设计要点：

- 不再使用"需求 Requirement"中间实体：旧的 `ticket_requirement` + `ticket_requirement_issue` 两张表合并为本表；只保留 UI 常用字段，不做全量 `issue` 字段镜像。
- 一条任务必须绑定一个外部 Issue（`workspace_id + issue_id`），并记录 `ticket_id` 与工单项目 `ticket_project_id`。
- 执行字段（title/description/status/priority/assignee/...）的事实来源是外部 Multica Issue；`ticket_task` 保存快照，工单侧通过 Issue Bridge 发起修改后再刷新快照。

#### A. 工单归属与外部引用字段（Ticket 模块自有）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | UUID NOT NULL | 任务行主键（按仓库新表约定，主键索引在单独 concurrent 迁移中创建并 attach） |
| `ticket_id` | UUID NOT NULL | 所属工单 |
| `ticket_project_id` | UUID NOT NULL | 所属工单项目（决定对应的 Multica 工作空间） |
| `workspace_id` | UUID NOT NULL | 外部 Multica 工作空间 ID（与 `issue.workspace_id` 一致） |
| `workspace_slug` | TEXT NOT NULL | 工作空间 slug 快照（用于 Bridge 解析/展示） |
| `workspace_name` | TEXT NOT NULL DEFAULT '' | 工作空间展示名快照 |
| `issue_id` | UUID NOT NULL | 外部 Multica Issue ID（与 `issue.id` 一致） |
| `issue_identifier` | TEXT NOT NULL DEFAULT '' | 外部 Issue 可读编号快照，如 `MUL-118`（`issue_prefix` + `number`） |
| `sync_status` | TEXT NOT NULL DEFAULT 'synced' | `synced / pending / failed` |
| `last_synced_at` | TIMESTAMPTZ | 最近一次从外部 Issue 刷新快照的时间 |
| `linked_by_member_id` | UUID NOT NULL | 将任务添加到工单的成员 |
| `linked_at` | TIMESTAMPTZ NOT NULL DEFAULT now() | 关联到工单的时间 |

#### B. 保留的 Issue 常用字段（与 `issue` 同名同类型）

按 UI 实际使用场景精简，不再全量镜像 `issue` 表；低频字段（`metadata`、`properties`、`stage`、`acceptance_criteria`、`context_refs`、`origin_*`、`triage_state`、`duplicate_of_issue_id`、`revision`、`description_revision`、`first_executed_at`、`last_activity_at`、`parent_issue_id`、`requester_user_id`、`number`、`start_date`、`creator_type/creator_id` 等）不存快照，需要时通过 `issue_id` 回查外部 Issue。

| `issue` 字段 | `ticket_task` 字段 | 类型 | 说明 |
| --- | --- | --- | --- |
| `title` | `title` | TEXT NOT NULL | 标题 |
| `description` | `description` | TEXT | 描述（可空，与 issue 一致） |
| `status` | `status` | TEXT NOT NULL DEFAULT 'backlog' | Issue status key；格式约束 `^[a-z0-9][a-z0-9_]{0,31}$`，支持工作空间自定义状态 |
| （API 派生） | `status_category` | TEXT | 生命周期分类快照：`unstarted / started / done / closed`，用于工单进度统计 |
| （API 派生） | `status_name` | TEXT NOT NULL DEFAULT '' | 自定义状态展示名快照（内置状态为空） |
| `priority` | `priority` | TEXT NOT NULL DEFAULT 'none' | `urgent / high / medium / low / none`（与 issue 一致；UI 的 p0–p3 在 API/展示层映射） |
| `assignee_type` | `assignee_type` | TEXT | `member / agent / squad`（可空） |
| `assignee_id` | `assignee_id` | UUID | 负责人 ID（外部工作空间成员/Agent/Squad ID） |
| （API 派生） | `assignee_name` | TEXT NOT NULL DEFAULT '' | 负责人展示名快照（成员名、Agent 名或 Squad 名） |
| `project_id` | `project_id` | UUID | 外部 Multica 项目 ID（可空，与 `ticket_project_id` 区分） |
| `due_date` | `due_date` | DATE | 截止日期 |
| `created_at` | `created_at` | TIMESTAMPTZ NOT NULL DEFAULT now() | Issue 创建时间快照 |
| `updated_at` | `updated_at` | TIMESTAMPTZ NOT NULL DEFAULT now() | Issue 更新时间快照 |

#### C. UI 派生/工单侧快照字段

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `run_status` | TEXT | `queued / running / succeeded / failed`，来自任务运行状态 |
| `pull_request_number` | INTEGER | 关联 PR 编号 |
| `pull_request_state` | TEXT | `open / merged / closed` |
| `ci_status` | TEXT | `pending / success / failure` |
| `sync_status` | TEXT NOT NULL DEFAULT 'synced' | `synced / pending / failed` |
| `last_synced_at` | TIMESTAMPTZ | 最近一次从外部 Issue 刷新快照的时间 |
| `linked_by_member_id` | UUID NOT NULL | 将任务添加到工单的成员 |
| `linked_at` | TIMESTAMPTZ NOT NULL DEFAULT now() | 关联到工单的时间 |

```sql
-- 注意：按仓库新表约定（migrations 327-334），id 不在此处内联 PRIMARY KEY；
-- 正式迁移会先 CREATE UNIQUE INDEX CONCURRENTLY ..._pkey_uidx，再
-- ALTER TABLE ticket_task ADD CONSTRAINT ticket_task_pkey PRIMARY KEY USING INDEX ..._pkey_uidx。
CREATE TABLE ticket_task (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    ticket_id UUID NOT NULL,
    ticket_project_id UUID NOT NULL,

    workspace_id UUID NOT NULL,
    workspace_slug TEXT NOT NULL CHECK (btrim(workspace_slug) <> ''),
    workspace_name TEXT NOT NULL DEFAULT '',
    issue_id UUID NOT NULL,
    issue_identifier TEXT NOT NULL DEFAULT '',

    project_id UUID,
    title TEXT NOT NULL CHECK (btrim(title) <> ''),
    description TEXT,
    status TEXT NOT NULL DEFAULT 'backlog' CHECK (status ~ '^[a-z0-9][a-z0-9_]{0,31}$'),
    status_category TEXT CHECK (status_category IN ('unstarted','started','done','closed')),
    status_name TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT 'none' CHECK (priority IN ('urgent','high','medium','low','none')),
    assignee_type TEXT CHECK (assignee_type IN ('member','agent','squad')),
    assignee_id UUID,
    assignee_name TEXT NOT NULL DEFAULT '',
    due_date DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    run_status TEXT CHECK (run_status IN ('queued','running','succeeded','failed')),
    pull_request_number INTEGER,
    pull_request_state TEXT CHECK (pull_request_state IN ('open','merged','closed')),
    ci_status TEXT CHECK (ci_status IN ('pending','success','failure')),

    sync_status TEXT NOT NULL DEFAULT 'synced' CHECK (sync_status IN ('synced','pending','failed')),
    last_synced_at TIMESTAMPTZ,
    linked_by_member_id UUID NOT NULL,
    linked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

设计说明与约束：

- **唯一关联**：`CREATE UNIQUE INDEX CONCURRENTLY ticket_task_workspace_issue_uidx ON ticket_task (workspace_id, issue_id);`
  表示一个工作空间里的一个外部 Issue 只对应一条任务（一个任务只属于一个工单）。如果后续产品允许同一个 Issue 复用到多个工单，可改为 `UNIQUE (ticket_id, workspace_id, issue_id)`（见 Q-04）。
- **工单归属**：`ticket_id` 必须存在；`ticket_project_id` 对应项目的 `workspace_id` / `workspace_slug` 必须与任务的 `workspace_id` / `workspace_slug` 一致；外部 Issue 的 `workspace_id` 必须与任务一致；若项目配置了 `external_project_id`，则外部 Issue 的 `project_id` 必须等于它（新建 Issue 时也传入该 `project_id`）；未配置时允许该 workspace 下任意项目的 Issue（见 Q-02）。
- **同步规则**：
  - 从"关联已有 Issue"创建任务：通过 Issue Bridge 调 `GetIssue(workspaceID, issueID)` 校验 Issue 存在且归属正确，再把 issue 当前字段写入快照，并写 `linked_by_member_id` / `linked_at`。
  - 从"新建任务"创建：Ticket Service 调 Issue Bridge → `IssueService.Create` 在外部工作空间创建真实 Issue（`origin_type='ticket_task'`、`origin_id=<幂等/任务意图 UUID>`；若项目配置了 `external_project_id`，同时传 `ProjectID`），再把返回的 Issue 字段写入 `ticket_task`；重试通过 `GetIssueByOrigin` 恢复，不重复建 Issue。
  - 外部 Issue 被 Multica 侧修改后：按需批量刷新（按 workspace 分组查询）或后台同步；更新保留的常用字段（`title/description/status/status_category/status_name/priority/assignee_type/assignee_id/assignee_name/project_id/due_date/run_status/PR/CI`）、`last_synced_at`、`sync_status`。外部 Issue 是执行字段的唯一事实来源，`ticket_task` 不反向覆盖外部 Issue。
- `status_category`、`status_name` 是 API 派生字段的快照，使工单列表/进度计算无需跨模块访问 `issue_status` 目录。
- `project_id` 是外部 Multica 项目 ID（镜像 `issue.project_id`）；`ticket_project_id` 才是工单业务项目（`ticket_project.id`），两者语义不同，命名上保持区分。

### 3.7 `ticket_message`、`ticket_message_reaction`

```sql
CREATE TABLE ticket_message (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id UUID NOT NULL,
    parent_id UUID,
    author_type TEXT NOT NULL DEFAULT 'member' CHECK (author_type IN ('customer','member')),
    author_member_id UUID,
    author_name TEXT NOT NULL DEFAULT '',
    author_email TEXT,
    body TEXT NOT NULL CHECK (btrim(body) <> ''),
    pinned BOOLEAN NOT NULL DEFAULT false,
    resolved BOOLEAN NOT NULL DEFAULT false,
    edited_at TIMESTAMPTZ,
    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (parent_id IS NULL OR parent_id <> id)
);

CREATE TABLE ticket_message_reaction (
    message_id UUID NOT NULL,
    member_id UUID NOT NULL,
    emoji TEXT NOT NULL CHECK (char_length(emoji) BETWEEN 1 AND 32),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (message_id, emoji, member_id)
);
```

- 回复层级限制为一级（`parent_id` 必须指向同 ticket 的顶层消息），由 Service 校验。
- 删除默认软删（`deleted_at`），保留审计；内容展示为空或"已删除"由前端处理。
- 反应按成员记录，聚合 `count` 与当前用户 `reacted` 在查询中计算。

### 3.8 `ticket_activity` 与 `ticket_admin_audit`

```sql
CREATE TABLE ticket_activity (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id UUID NOT NULL,
    actor_type TEXT NOT NULL DEFAULT 'member' CHECK (actor_type IN ('member','agent','system','customer')),
    actor_user_id UUID,
    actor_member_id UUID,
    actor_name TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL CHECK (btrim(action) <> ''),
    payload JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE ticket_admin_audit (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_user_id UUID,
    actor_member_id UUID,
    actor_name TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL CHECK (btrim(action) <> ''),
    target_type TEXT NOT NULL CHECK (target_type IN ('project','member','permission','plan','version','release')),
    target_id UUID,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

- `ticket_activity` 用于工单时间线/工单级审计：`created_ticket`、`status_changed`、`field_changed`、`comment`、`task_created`、`task_linked`、`task_removed`、`online_fix_created`、`plan_linked` 等；`payload` 存放 `from/to`、字段名、旧值/新值、原因等结构化数据。`action` 不加封闭 CHECK，避免每加一种事件都要迁移；由 Service 常量约束。
- `ticket_admin_audit` 只用于非工单主实体的管理操作（成员/角色/权限/项目/规划/版本/发布），避免污染工单时间线；如后续希望统一审计视图，可在查询层合并两张表。

### 3.9 规划：`ticket_plan`、`ticket_plan_key_result`、`ticket_plan_item`

```sql
CREATE TABLE ticket_plan (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL,
    name TEXT NOT NULL CHECK (btrim(name) <> ''),
    plan_type TEXT NOT NULL CHECK (plan_type IN ('monthly','quarterly')),
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    objective TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','active','completed','cancelled')),
    owner_member_id UUID NOT NULL,
    created_by_member_id UUID NOT NULL,
    revision BIGINT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (start_date <= end_date)
);

CREATE TABLE ticket_plan_key_result (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    plan_id UUID NOT NULL,
    title TEXT NOT NULL CHECK (btrim(title) <> ''),
    target NUMERIC(14,2) NOT NULL DEFAULT 0,
    current NUMERIC(14,2) NOT NULL DEFAULT 0,
    unit TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE ticket_plan_item (
    plan_id UUID NOT NULL,
    ticket_id UUID NOT NULL,
    commitment BOOLEAN NOT NULL DEFAULT false,
    priority_order INTEGER NOT NULL DEFAULT 0,
    note TEXT NOT NULL DEFAULT '',
    added_by_member_id UUID,
    added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (plan_id, ticket_id)
);
```

- `priority_order` 不建唯一约束，Service 在事务内批量重排；避免交换顺序时的唯一约束冲突（如采用连续重编号，可后续再加约束）。
- 规划条目与工单的关联不依赖 `ticket.project_id`；候选校验见 Q-02。

### 3.10 版本与发布：`ticket_version`、`ticket_version_ticket`、`ticket_release`

```sql
CREATE TABLE ticket_version (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL,
    version_number TEXT NOT NULL CHECK (btrim(version_number) <> ''),
    name TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    start_date DATE NOT NULL,
    target_date DATE NOT NULL,
    released_at DATE,
    status TEXT NOT NULL DEFAULT 'planning' CHECK (status IN ('planning','active','ready','released','cancelled')),
    owner_member_id UUID NOT NULL,
    release_notes TEXT NOT NULL DEFAULT '',
    created_by_member_id UUID NOT NULL,
    revision BIGINT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (project_id, version_number),
    CHECK (start_date <= target_date)
);

CREATE TABLE ticket_version_ticket (
    version_id UUID NOT NULL,
    ticket_id UUID NOT NULL,
    added_by_member_id UUID,
    added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (version_id, ticket_id),
    UNIQUE (ticket_id)
);

CREATE TABLE ticket_release (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL,
    version_id UUID NOT NULL,
    release_number TEXT NOT NULL CHECK (btrim(release_number) <> ''),
    environment TEXT NOT NULL CHECK (environment IN ('staging','production')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('draft','pending','deploying','succeeded','failed','rolled_back')),
    release_notes TEXT NOT NULL DEFAULT '',
    approved_by_member_id UUID,
    deployed_by_member_id UUID,
    deployed_at TIMESTAMPTZ,
    deployment_url TEXT NOT NULL DEFAULT '',
    result_summary TEXT NOT NULL DEFAULT '',
    created_by_member_id UUID NOT NULL,
    revision BIGINT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (version_id, release_number, environment)
);
```

- `UNIQUE (ticket_id)` 规定一张工单当前只能属于一个版本（与现有 `ticket.versionId` 单值语义一致）；若产品需要一工单多版本，需去掉该约束并调整 UI/查询（Q-09）。
- 发布号唯一性按 `(version_id, release_number, environment)` 约定；如果业务要求跨环境同号不同记录，这已满足；如果要求全局唯一可改为 `(project_id, release_number)`。

### 3.11 `ticket_attachment`

```sql
CREATE TABLE ticket_attachment (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id UUID,
    message_id UUID,
    file_name TEXT NOT NULL CHECK (btrim(file_name) <> ''),
    content_type TEXT NOT NULL DEFAULT '',
    size_bytes BIGINT NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
    storage_key TEXT NOT NULL DEFAULT '',
    external_attachment_id UUID,
    workspace_slug TEXT,
    url TEXT NOT NULL DEFAULT '',
    uploaded_by_member_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (ticket_id IS NOT NULL OR message_id IS NOT NULL)
);
```

- 最终存储方案待确认（Q-07）：优先复用现有 storage 适配器/上传接口，把外部 `attachment_id` + `workspace_slug` 存到引用列；若使用独立存储桶则用 `storage_key`/`url`。

### 3.12 `ticket_idempotency`

```sql
CREATE TABLE ticket_idempotency (
    key TEXT NOT NULL CHECK (char_length(key) BETWEEN 1 AND 128),
    user_id UUID NOT NULL,
    endpoint TEXT NOT NULL,
    request_hash TEXT NOT NULL DEFAULT '',
    resource_type TEXT NOT NULL DEFAULT '',
    resource_id UUID,
    response_status INTEGER,
    response_body JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (user_id, key)
);
```

- 用于 `POST /tickets`、`POST /tickets/{id}/tasks/from-new-issue`、发布创建等；创建 Issue 的幂等同时依赖核心 `issue.origin_type='ticket_task'` + `origin_id`，重试通过现有 `GetIssueByOrigin` 恢复。

### 3.13 独立迁移 ledger

```sql
CREATE TABLE IF NOT EXISTS tk.ticket_schema_migrations (
    version TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

由 `cmd/tickets-migrate` 在运行 embedded migrations 前先执行 `CREATE SCHEMA IF NOT EXISTS tk`，再创建 `tk.ticket_schema_migrations`，不放在普通 up migration 中；使用独立迁移锁，不读写 `public.schema_migrations`。

## 4. 索引设计（每个索引单独一个 concurrent 迁移文件）

| 索引名 | 表 | 定义 / 目的 |
| --- | --- | --- |
| `idx_ticket_status_updated` | `ticket` | `(status, updated_at DESC, id)`：看板/表格按状态和更新时间分页 |
| `idx_ticket_assignee_member` | `ticket` | `(assignee_member_id) WHERE assignee_member_id IS NOT NULL`：待我处理/负责人筛选 |
| `idx_ticket_reporter_member` | `ticket` | `(reporter_member_id, created_at DESC) WHERE reporter_member_id IS NOT NULL`：我提交的 |
| `idx_ticket_due_date` | `ticket` | `(due_date) WHERE due_date IS NOT NULL AND status NOT IN ('launched','deferred')`：逾期 KPI |
| `idx_ticket_related_ticket` | `ticket` | `(related_ticket_id) WHERE related_ticket_id IS NOT NULL`：线上修复工单列表 |
| `idx_project_workspace_slug` | `ticket_project` | `(workspace_slug)`：工作空间绑定查找 |
| `idx_department_parent` | `ticket_department` | `(parent_id) WHERE parent_id IS NOT NULL`：部门树下级查询 |
| `idx_member_department` | `ticket_member` | `(department_id) WHERE department_id IS NOT NULL`：按工单部门筛选成员 |
| `idx_member_manager` | `ticket_member` | `(manager_member_id) WHERE manager_member_id IS NOT NULL`：team_tickets 数据范围 |
| `idx_member_project_project` | `ticket_member_project` | `(project_id, member_id)`：按项目查成员 |
| `idx_task_ticket_linked` | `ticket_task` | `(ticket_id, linked_at, id)`：工单任务列表 |
| `idx_task_ticket_status` | `ticket_task` | `(ticket_id, status_category) WHERE status_category IS NOT NULL`：进度统计 |
| `idx_task_ticket_project` | `ticket_task` | `(ticket_project_id, ticket_id)`：按项目筛选工单/项目计数 |
| `idx_task_issue` | `ticket_task` | `(issue_id, workspace_id)`：外部 Issue 反查 |
| `idx_message_ticket_created` | `ticket_message` | `(ticket_id, created_at, id)`：时间线分页 |
| `idx_message_parent` | `ticket_message` | `(parent_id, created_at) WHERE parent_id IS NOT NULL`：回复列表 |
| `idx_activity_ticket_created` | `ticket_activity` | `(ticket_id, created_at DESC, id)`：活动时间线 |
| `idx_admin_audit_target` | `ticket_admin_audit` | `(target_type, target_id, created_at DESC)`：对象审计 |
| `idx_plan_project_status` | `ticket_plan` | `(project_id, status, start_date DESC)`：规划列表 |
| `idx_plan_kr_plan_position` | `ticket_plan_key_result` | `(plan_id, position)` |
| `idx_plan_item_ticket` | `ticket_plan_item` | `(ticket_id)`：工单反查所属规划 |
| `idx_plan_item_order` | `ticket_plan_item` | `(plan_id, priority_order, added_at)`：规划内排序 |
| `idx_version_project_status` | `ticket_version` | `(project_id, status, target_date DESC)` |
| `idx_release_version_created` | `ticket_release` | `(version_id, created_at DESC)`：版本发布历史 |
| `idx_attachment_ticket` | `ticket_attachment` | `(ticket_id, created_at DESC) WHERE ticket_id IS NOT NULL` |
| `idx_attachment_message` | `ticket_attachment` | `(message_id) WHERE message_id IS NOT NULL` |
| `idx_idempotency_expires` | `ticket_idempotency` | `(expires_at)`：过期清理 |

主键与业务唯一索引都按 concurrent 规则创建（每个单独迁移文件）：

- 每张表的 `*_pkey_uidx`：`CREATE UNIQUE INDEX CONCURRENTLY ... ON <table> (id);`，随后 `ALTER TABLE <table> ADD CONSTRAINT <table>_pkey PRIMARY KEY USING INDEX ...`（遵循 migrations 327–334 约定）。
- 业务唯一索引：
  - `ticket_task_workspace_issue_uidx`：`ticket_task (workspace_id, issue_id)`（一外部 Issue 对应一条任务）；
  - `ticket_ticket_number_uidx`：`ticket (ticket_number)`；
  - `ticket_member_user_uidx`：`ticket_member (user_id)`；
  - `ticket_project_key_uidx`：`ticket_project (key)`；
  - `ticket_version_project_number_uidx`：`ticket_version (project_id, version_number)`；
  - `ticket_version_ticket_ticket_uidx`：`ticket_version_ticket (ticket_id)`（一工单一个版本）；
  - `ticket_release_version_number_env_uidx`：`ticket_release (version_id, release_number, environment)`；
  - 以上组合主键约束（如 `ticket_member_project`、`ticket_plan_item`、`ticket_version_ticket(version_id, ticket_id)`、`ticket_message_reaction`）的 backing index 同样先 concurrent unique index 再 attach，或在建表后按同一规则创建。

## 5. 项目筛选与工单归属（工单无 `project_id` 后的查询口径）

由于 `ticket` 不再保存 `project_id`：

- **按项目筛选工单**：
  ```sql
  EXISTS (
      SELECT 1 FROM ticket_task task
      WHERE task.ticket_id = t.id AND task.ticket_project_id = $project_id
  )
  ```
- **无项目筛选**：`NOT EXISTS (SELECT 1 FROM ticket_task task WHERE task.ticket_id = t.id)`。
- **左侧项目计数**：按 `ticket_task.ticket_project_id` 分组统计 `DISTINCT ticket_id`。
- **工单列表的项目列**：返回该工单关联任务的工单项目列表（去重）；无任务时显示"无项目"。
- **看板/表格**是否需要按"一个工单只显示一个项目"由前端决定；数据库返回 derived projects 数组，避免信息丢失。

这项口径需要产品确认（见 Q-02）：如果产品希望未添加任务的工单也能归属项目，需要恢复 `ticket.project_id` 或增加 `ticket_project_link` 关联表。

## 6. 迁移文件拆分建议

```text
server/internal/tickets/migrations/
├── 0001_ticket_init.up.sql                  # CREATE SCHEMA tk、tk.ticket_* 表、tk.ticket_number_seq、CHECK（不含 inline PRIMARY KEY / 二级索引）
├── 0001_ticket_init.down.sql
├── 0002_ticket_permission_defaults.up.sql   # 角色权限矩阵 seed
├── 0002_ticket_permission_defaults.down.sql
├── 0003_ticket_pkey_uidx.up.sql             # CREATE UNIQUE INDEX CONCURRENTLY ticket_pkey_uidx ON ticket(id)
├── 0003_ticket_pkey_uidx.down.sql
├── 0004_ticket_primary_key.up.sql           # ALTER TABLE ticket ADD CONSTRAINT ticket_pkey PRIMARY KEY USING INDEX ...
├── 0004_ticket_primary_key.down.sql
├── ...
├── 00NN_ticket_task_pkey_uidx.up.sql        # 每张表同理：先 concurrent unique index，再 attach
├── 00NN_ticket_status_updated_idx.up.sql    # 单条 CREATE INDEX CONCURRENTLY
├── ...
```

- 所有表名必须写成 `tk.ticket_*`，索引/约束名位于 `tk` schema（不会与 `public` 中同名索引冲突）；每个 concurrent index 文件只包含一条 `CREATE [UNIQUE] INDEX CONCURRENTLY IF NOT EXISTS ... ON tk.ticket_*`（down 为 `DROP INDEX CONCURRENTLY IF EXISTS tk.<index>`），符合仓库迁移 lint 规则。
- 每个新表都按 migrations 327–334 约定，不写 inline `PRIMARY KEY`；主键由 `*_pkey_uidx` + `ADD CONSTRAINT ... PRIMARY KEY USING INDEX` 两个迁移完成。
- `tk.ticket_task` 的唯一约束 `ticket_task_workspace_issue_uidx`、`ticket_number`、`ticket_member.user_id` 等业务唯一索引也使用 `CREATE UNIQUE INDEX CONCURRENTLY ON tk.ticket_*` 单独迁移。
- 所有表都没有 `FOREIGN KEY` / `REFERENCES` / `ON DELETE CASCADE`。
- `tk.ticket_number_seq` 是普通 `CREATE SEQUENCE tk.ticket_number_seq START WITH 101`，属于 DDL；写在 `0001`（`CREATE SCHEMA IF NOT EXISTS tk` 之后）。
- 独立 ledger 放在 `tk` schema：`tk.ticket_schema_migrations`；`tickets-migrate` 在建 ledger 前先确保 schema 存在，并使用独立的迁移锁（避免与上游 `cmd/migrate` 互相阻塞或影响 `public.schema_migrations`）。
- seed 权限矩阵可直接用 `INSERT ... ON CONFLICT DO NOTHING`，避免重复执行覆盖人工修改（只作为首次初始化；若需重置由权限接口执行）。

## 7. 关系校验与清理责任（应用层）

由于没有外键，Service 需要在写事务中做存在性与归属校验：

| 关系 | 校验时机 | 规则 |
| --- | --- | --- |
| `ticket.related_ticket_id` | 创建/更新 | 源工单必须存在且为 `launched`；禁止自引用（DB CHECK 兜底） |
| `ticket.assignee_member_id` / `reporter_member_id` / `created_by_member_id` | 写 ticket | 成员必须存在且 active（历史成员可保留用于展示） |
| `ticket_task.ticket_id/ticket_project_id` | 创建任务 | 工单和工单项目必须存在；项目必须绑定 `workspace_id` / `workspace_slug`；任务 workspace 必须与项目一致 |
| `ticket_task.workspace_id/issue_id` | 关联已有 Issue | 通过 Issue Bridge 确认外部 Issue 存在、属于该 workspace；若项目配置了 `external_project_id`，Issue.project_id 必须匹配 |
| `ticket_task` 唯一关联 | 创建任务 | `(workspace_id, issue_id)` 唯一；重复关联返回 conflict；删除任务只删本表行，不删除外部 Issue |
| `ticket_task` 快照同步 | 刷新/新建 | 以外部 Issue 为执行字段事实来源；快照更新不修改外部 Issue；`sync_status` 记录失败/待同步 |
| `ticket_message.parent_id` | 创建回复 | 父消息属于同一 ticket 且为顶层消息 |
| `ticket_plan.project_id`、`ticket_plan_item.plan_id/ticket_id` | 写规划 | 项目/工单存在；规划状态是否允许编辑由状态机校验 |
| `ticket_version.project_id`、`ticket_version_ticket.version_id/ticket_id` | 写版本 | 项目和工单存在；版本的工单替换在单事务中完成；版本状态限制 |
| `ticket_release.version_id/project_id` | 写发布 | 版本存在且属于同一项目；发布号唯一；状态流转合法 |
| 删除清理 | 删除/移除 | 删除任务时只删除 `ticket_task` 行（不删除外部 Multica Issue，也不改外部 Issue 状态）；删除规划时删除 items/KRs；删除版本时先拦截有发布记录的版本或按规则清理；所有清理在单事务中完成 |

## 8. 待确认问题（数据库口径）

| # | 问题 | 当前草案选择 | 备选/影响 |
| --- | --- | --- | --- |
| Q-01 | `ticket_member` / `ticket_department` 如何初始化？ | **暂缓**：后续接入钉钉通讯录同步来初始化部门与成员；`ticket_member` 仍是 Multica `user` 的工单扩展表，按邮箱/用户关联 `user.id`；同步接入前可临时通过 env/CLI 指定初始 owner | 不自动同步 Multica workspace 成员；钉钉同步的映射字段（如 `dingtalk_dept_id`、钉钉 userid/unionid 或独立映射表）和成员自动创建策略在设计钉钉同步时再确定 |
| Q-02 | 工单无 `project_id` 后，项目筛选按任务 `ticket_project_id` 推导是否符合预期？`ticket_project.external_project_id` 是否强绑定？ | 项目筛选/计数通过 `ticket_task.ticket_project_id` 推导；**已确认 `external_project_id` 不必绑定**，允许为空；填写时严格校验任务 Issue 的项目归属，未填时允许该 workspace 下任意 Issue | 保留可选绑定能力，后续按需让某个项目限定到具体 Multica project；不强制 NOT NULL |
| Q-03 | `ticket_number` 规则？ | **已确认**：全局 `TKT-<seq>`，`tk.ticket_number_seq` 起始 101，不按项目/来源加前缀 | 存量 mock ID 如需保留另行导入，不参与序列初始化 |
| Q-04 | 任务与外部 Issue 是一对一？同一个外部 Issue 能否被多个工单引用？ | `ticket_task` 一行对应一个外部 Issue；`UNIQUE (workspace_id, issue_id)` 保证一个 Issue 只属于一条任务/一个工单 | 若产品允许复用同一 Issue 到多个工单，改为 `UNIQUE (ticket_id, workspace_id, issue_id)` |
| Q-04b | `ticket_task` 仅保留 UI 常用字段是否符合预期？后续需要其他 Issue 字段时如何处理？ | 已按确认精简：只保留 A/B/C 三组字段（标题、描述、状态、优先级、负责人、项目、截止日期、运行/PR/CI 快照等），低频字段通过 `issue_id` 回查外部 Issue | 后续若新增需要持久化筛选的字段，再通过迁移增加列或扩展快照 |
| Q-05 | 负责人如何建模？内部成员、外部 Agent/Squad 是否需要并存？ | `assignee_type + assignee_member_id + external workspace/id + name 快照` | 如果 Agent/Squad 只来自外部 workspace，是否需要保存其快照展示名并同步 |
| Q-06 | 一张工单能否属于多个版本？ | `ticket_version_ticket.ticket_id` 唯一（一工单一个版本） | 去掉唯一约束需同步调整 UI（当前 `ticket.versionId` 单值）与版本进度查询 |
| Q-07 | 附件复用现有 `attachment` 表（带 workspace 归属）还是 ticket 独立存储？ | 表保留 `external_attachment_id/workspace_slug` 与 `storage_key/url` 两套字段 | 需确认上传权限、配额、清理任务与 `/support` 公开附件策略 |
| Q-08 | 软删除/归档范围？消息软删（`deleted_at`），工单/规划/版本是否删除或仅归档？ | 消息软删；工单无删除字段；规划/版本暂不物理删除 | 如支持删除需增加 `archived_at/deleted_at` 并定义清理与审计保留 |
| Q-09 | `ticket_admin_audit` 与 `ticket_activity` 是否合并？ | 分开：工单时间线 vs 管理审计 | 若希望统一审计检索可合并为通用 `ticket_audit_log` |
| Q-10 | `actual_launched_at`、`due_date` 的时区/未来日期规则？ | `DATE` 无时区，业务日期按产品时区解释；由 Service 校验合理范围 | 如需跨时区展示，需明确基准时区（如 `Asia/Shanghai`） |
| Q-11 | 权限矩阵 seed 是否写入迁移，后续变更走接口还是新迁移？ | 迁移写入默认矩阵；后续通过权限接口修改，项目覆盖单独存 | 若权限点经常新增，可减少 CHECK 约束改为应用白名单 |
| Q-12 | 幂等记录保留时长与清理策略？ | `expires_at`（例如 24h/7d，代码常量），定期清理过期行 | 需确认保留窗口和清理任务 SLA |

## 9. 下一步

1. 评审上述表结构与 Q-01～Q-12 决策；
2. 确认后按第 6 节拆成 `server/internal/tickets/migrations/` 的 up/down 文件；
3. 配置 `server/sqlc.yaml` 独立生成 `internal/tickets/ticketdb`；
4. 编写 `cmd/tickets-migrate` 与迁移 lint 测试（无 FK、concurrent single statement、up/down 可逆）。
