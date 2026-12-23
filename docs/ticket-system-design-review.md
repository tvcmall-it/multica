# 工单系统设计评审

日期：2026-12-23
分支：`feature/ticket-ui`（`D:\project-list\go\multica`）
评审对象：`packages/views/tickets/**`、`apps/web/app/tickets/**`、`packages/views/layout/{app-rail,v1-sidebar,rail-workspaces}*`
参考：`docs/ticket-system-technical-plan.html`、`docs/theming.md`、`apps/docs/content/docs/developers/conventions.zh.mdx`、`AGENTS.md`

## 1. 结论摘要

工单系统的**业务方向基本合理**：以工单（Ticket）承接业务需求，向下拆分为需求（Requirement）并关联 Multica Issue，
再通过规划（Plan）和版本/发布（Version/Release）组织交付，配合权限角色控制流转。页面结构完整，
UI token、焦点轮廓、动效、主题锚点检查均已通过。

但当前实现仍处于**可交互的前端原型（Mock 数据层）阶段**，离可上线的业务系统还有明显差距，主要结论：

1. **数据不持久化、无后端**：所有工单、需求、规划、版本、发布、消息、权限都保存在浏览器模块内存的 `Map` 中，
   刷新页面即丢失，多标签页数据互相独立，没有任何并发控制和审计落库。
2. **权限模型没有接入业务**：权限矩阵、成员角色、数据范围、项目绑定只存在于权限页面和单元测试中，
   其余页面没有任何权限校验，`canMemberViewTicket` 在业务代码中零调用。
3. **状态机缺失**：状态变更只有零散的两个守卫（标记上线需上线日期、延期需受理反馈），
   页面选择器和看板拖拽都允许任意状态互跳，且状态与字段之间的一致性没有约束。
4. **跨实体流程没有闭环**：版本发布成功不会推进工单状态或回填上线日期，
   Issue 状态变化不会同步工单状态，需求创建后的 Issue 没有真正的同步链路，删除需求也不影响 Issue。
5. **创建工单流程缺少关键字段与校验**：截止日期、故事点、附件没有入口或只读；
   可以绕过受理直接创建为 accepted/scheduled/in_progress；创建弹窗存在跨项目错绑版本的实际缺陷。
6. **时间与审计数据是假数据**：新工单、状态变更、评论、消息全部使用固定字符串日期（`12/18 12:30`、`刚刚`），
   导致列表排序、时间线排序和截止/逾期计算都会出现错误。
7. **若干局部逻辑缺陷**：`mine` 筛选对所有用户都包含"林可"的工单；
   优先级/负责人/描述等字段修改没有活动记录；取消issue 的场景会让需求进度卡住；看板与列表排序不稳定等。

**建议定位**：当前版本适合作为内部交互评审和业务确认原型，不建议直接进入真实业务使用；
在接入后端与权限之前，应先补齐状态机、领域校验和流程闭环。

---

## 2. 现状架构

```text
apps/web/app/tickets/** (Next.js App Router, 仅客户端 RequireTicketAuth)
        │
        ▼
packages/views/tickets/**
  ├─ 页面：workbench / detail / dashboard / planning / versions / permissions
  ├─ 组件：board / list / table / swimlane / dialogs / comment-card
  ├─ mock-data.ts          ← 模块级 Map（tickets/requirements/issues/plans/versions/releases）
  ├─ permissions-data.ts   ← 模块级 Map（members/roles/project overrides，页面未消费）
  ├─ workspace-issues.ts   ← 真实 Multica Issue 映射与工作空间解析
  └─ components/ticket-editor-upload.ts ← 本地 blob URL 模拟上传
        │
        ├─ 真实请求（仅需求弹窗）：listIssues(limit 100) / listMembers / listAgents / createIssue
        └─ 其余全部读写本地内存 Map
```

后端 `server/internal/tickets/**`、对应的数据库表与迁移目前均不存在；
技术方案中的 `/support/**` 外部提报页面也未实现（语言包已有 `support_*` 文案，但 `apps/web/app/` 下没有对应目录）。
桌面端路由未接入工单页面，移动端也未接入。

---

## 3. 主流程评审

### 3.1 创建工单流程

**当前路径**：工作台 `/tickets` 或 `/tickets?new=1` / 看板列新建 → `CreateTicketDialog`
（手动或 Agent 模式）→ `addTicket()` 写入 `ticketStore` → `assignTicketVersion()`（可选）
→ 回调刷新工单列表并 toast。线上修复入口在已上线工单详情页，复用同一弹窗并预设 `type=bug`、`status=accepted`、
`relatedTicketId`。

**发现的问题**

| 编号 | 严重度 | 问题 | 证据与影响 | 优化建议 |
| --- | --- | --- | --- | --- |
| C-01 | P1 | 缺少截止日期、故事点、附件字段 | `CreateTicketDialog` 没有 `dueDate`/`estimatedPoints` 输入；`addTicket()` 默认 `dueDate: "2026-12-31"`、`estimatedPoints: 0`、`attachments: []`；详情页 `due_date`/`points` 也是 `interactive={false}`。结果是新工单永远无法设置截止日期，而仪表盘的逾期 KPI 与风险列表都依赖 `dueDate`。 | 创建与详情都补齐 `dueDate`、`estimatedPoints` 的可编辑控件；服务端校验日期与点数范围；明确截止日期时区。 |
| C-02 | P0 | 可绕过受理直接选择任意初始状态 | 手动创建的状态选项是 `pending/accepted/scheduled/in_progress`，直接调用 `addTicket({ status })`，没有权限或流转校验；`pending` 的受理/延期语义被绕过。 | 新建只允许 `pending`（或显式授权角色才能直接建 accepted）；状态由统一状态机服务校验。 |
| C-03 | P1 | 切换项目不会重置版本选择，可能把工单绑到其他项目的版本 | `CreateTicketDialog` 的项目 `PropertyPill` 直接 `onChange={setProjectId}`；`versionId` 只在打开弹窗时初始化，项目变化后不清空。用户先选项目 A 和版本 A1，再切到项目 B 提交，仍会调用 `assignTicketVersion(created.id, versionId)` 把项目 B 的工单加入项目 A 的版本（`assignTicketVersion` 不校验项目归属）。 | 项目变化时重置 `versionId`；`assignTicketVersion` 与后端接口校验 `ticket.projectId === version.projectId`。 |
| C-04 | P1 | 允许无项目创建，但项目创建后不可修改 | 创建弹窗可选"No project"；详情页项目属性只读；无项目的工单无法添加需求、规划、版本。 | 明确业务规则：要么创建时强制项目，要么允许详情页变更项目并处理需求/版本归属校验与提示。 |
| C-05 | P1 | 新工单时间和排序失真 | `addTicket()` 固定 `createdAt/updatedAt = "12/18 12:30"`，活动固定 `12/18 12:30`；新工单按 `updated` 排序时可能排到 12/19–12/22 的种子工单之后；活动类型用 `created_ticket`，种子工单用 `submitted`。 | 统一使用真实时间戳（ISO / 服务端 `timestamptz`）；明确创建活动统一为 `created_ticket` 还是 `submitted`。 |
| C-06 | P1 | Agent 创建模式只是本地假数据 | `MOCK_AGENTS` 写死在弹窗里；不查询工作空间真实 Agent，不创建真实 Issue/任务，也不触发运行；`submitAgent` 只写本地工单，受理状态取 `defaults?.status ?? "pending"`，忽略用户在状态选择器里选的值。 | 明确产品契约：Agent 模式是"创建带 Agent 负责人的工单"还是"立即创建 Issue 并派发运行"；接真实 Agent API，统一来源状态。 |
| C-07 | P2 | 富文本上传使用 `URL.createObjectURL` | `uploadTicketEditorFile` 返回 `blob:` URL 写入描述/评论 markdown；刷新或分享后图片失效，且没有服务端附件元数据。`Ticket.attachments` 实际上没有写入路径。 | 使用现有文件上传接口（参考 `use-file-upload` / Multica storage），附件元数据落库并校验类型/大小。 |
| C-08 | P1 | 缺少权限校验 | 任何已登录用户都可创建工单；没有校验 `submit_ticket` 权限、成员状态（`suspended`）、项目/工作空间访问范围。 | 服务端按成员角色、项目绑定、数据范围强制校验；前端只做隐藏/禁用与错误提示。 |
| C-09 | P2 | 表单校验与批量创建体验不足 | 只校验标题非空；没有标题长度、描述约束、重复检测；`keepOpen` 创建后不重置 `versionId/assignee/priority/type`；新工单若被当前筛选条件过滤，用户只看到 toast，列表里"消失"。 | 增加表单内联校验、错误提示、重复提示；明确 `keepOpen` 保留哪些字段；创建后如被筛选隐藏，提示原因或自动清除冲突筛选。 |

### 3.2 状态变更流程

**当前状态**：`pending`（待受理）→ `accepted`（已受理）→ `scheduled`（已排期）→
`in_progress`（进行中）→ `launched`（已上线）；另有 `deferred`（暂缓/不受理，活动记为 `rejected`）。
状态描述文案（`tickets.json` 的 `status_desc`）定义得比较清楚，但代码没有把它变成可执行的规则。

**实际代码路径**：
- 详情页侧栏状态选择器：`STATUS_ORDER` 全部选项，任何用户可调用 `changeStatus(next)`；
- 详情页侧栏快捷按钮：按当前状态显示 受理 / 暂缓 / 排期 / 开始交付 / 上线 / 重新受理 / 创建线上修复；
- 工作台看板：`onDrop` 直接调用 `handleMoveTicket(ticketId, status)`；
- 详情页 `acceptTicket()` 是单独的实现，不经过 `changeStatus`；
- `createWorkspaceIssueForTicket`/`attachWorkspaceIssueRequirement` 里有未在 UI 使用的 `startDev` 选项，
  会把 `pending/accepted/scheduled` 改为 `in_progress`，但不写活动事件。

**发现的问题**

| 编号 | 严重度 | 问题 | 证据与影响 | 优化建议 |
| --- | --- | --- | --- | --- |
| S-01 | P0 | 没有统一的状态机，任意状态可互跳 | `changeStatus` 只校验两点：目标 `launched` 必须有 `actualLaunchedAt`；目标 `deferred` 必须有非空 `acceptanceFeedback`。详情下拉和看板拖拽可让 `pending → in_progress`、`launched → pending`、`deferred → launched`（如果残留日期）等。 | 抽出共享状态机（如 `packages/views/tickets/state-machine.ts` 或更底层的领域包），定义 `allowedTransitions`、每个转换的 guard、所需权限、副作用；前端与后端共用规则。 |
| S-02 | P0 | 状态与字段不变量可被破坏 | 详情页 `DateOnlyPicker` 在 `launched` 状态下仍可清空或修改 `actualLaunchedAt`，清空后出现"已上线但无上线日期"，`surveyDue` 消失；`acceptanceFeedback` 也随时可清空，`deferred` 状态可无原因。日期选择器也没有限制未来日期/非法格式。 | 把不变量放在领域层校验：`launched ⇒ actualLaunchedAt != null`、`deferred ⇒ acceptanceFeedback non-empty`；已上线后修改上线日期走显式变更接口并记审计；日期范围校验（不得晚于当前日期等按业务确认）。 |
| S-03 | P1 | 状态变更与副作用非原子 | `changeStatus` 依次调用 `updateTicket`、`appendTicketEvent`、`addTicketMessage`，任一步失败/后端请求失败会出现半更新；`acceptTicket` 又是另一套写入顺序。上线消息和活动日期固定为 `12/18 12:30`。 | 后端提供原子状态变更接口（事务 + 审计事件），前端只提交一次意图；乐观更新需快照 + 回滚 + settle invalidation（符合 AGENTS.md 的 mutation 约束）。 |
| S-04 | P1 | 活动模型与 UI 不一致，未使用的动作过多 | `TicketActivity.action` 定义了 `submitted / triaged / needs_info / mark_duplicate / planned / scheduled / issue_done / version_released / accepted_by_reporter` 等，但代码只产生少数几类；`deferred` 记为 `rejected`，`acceptTicket` 的 `accepted` 详情写的是 `ticketNumber`，`changeStatus` 的 `status_changed` 详情写的是状态标签。 | 统一活动事件枚举、详情格式和展示文案；删除不会使用的动作或补齐对应流程；事件记录 `from/to` 等结构化字段而不只是拼好的字符串。 |
| S-05 | P1 | 大量字段修改没有审计记录 | 详情页只有标题 `onBlur` 记录了 `field_changed`；描述（每次防抖 `patchTicket`）、负责人、优先级、类型、版本、核心需求开关、受理反馈、实际上线日期、加入/移出计划、评论编辑/回复/置顶/解决/反应等都没有活动或消息记录。 | 明确哪些字段需要审计；后端统一写审计日志；描述类自动保存按 debounce 合并成事件，避免刷屏。 |
| S-06 | P1 | 时间戳全部失真，时间线排序错误 | `updateTicket` 固定 `updatedAt = "12/18 12:30"`；新评论/活动固定 `12/18 12:30`；回复使用 `at: "刚刚"`；`parseTimelineTime` 只匹配 `MM/DD HH:mm` 并硬编码 2026 年，`"刚刚"` 解析为 0，新活动排在 12/19 之前，时间线顺序错乱。 | 存储和传输使用带时区的真实时间戳，展示层再本地化；排序直接按时间戳；替换所有 `12/18`、`刚刚` 等假时间。 |
| S-07 | P0 | 跨实体流程不闭环 | 版本发布成功只更新 `release` 和 `version.status = released`，不会把关联工单推进到 `launched` 或回填 `actualLaunchedAt`；Issue 状态变为 done 不会推进需求/工单；`startDev` 从未传入；工单状态改变也不会同步计划/版本状态。 | 先明确业务规则（例如"版本发布成功只通知，不自动上线"还是"自动建议进入待上线"），再以后端事件/事务实现；避免前端仅展示静态状态。 |
| S-08 | P2 | 快捷按钮与状态下拉的行为不一致 | `pending` 有单独的 `acceptTicket()`；`deferred` 的快捷按钮"重新受理"调用 `changeStatus("accepted")`，会记 `status_changed` 而不是 `accepted` 事件；`showReviewBar` 只在 `pending` 显示；`deferred` 的反馈原因只能去侧栏"受理反馈"里先填写，点击暂缓时只弹 toast 报错，没有就地引导。 | 所有操作走同一转换函数；点击"暂缓"时直接打开原因输入/弹窗；明确重新受理事件的语义和是否需要清空原反馈。 |

### 3.3 需求与关联 Issue 流程

**当前路径**：工单详情 → "添加需求" → `AddRequirementDialog`：
1. 选择项目，解析项目对应的工作空间（`resolveTicketWorkspace`）；
2. 拉取工作空间 `listIssues(limit: 100)`、成员、Agent；
3. 选择已有 Issue 或新建/Agent 创建 Issue（真实 API 路径为 `client.createIssue`，
   然后 `attachWorkspaceIssueRequirement` 写入本地需求）；
4. 若工作空间列表不可用，则回退到本地 Mock Issue 列表和 `createWorkspaceIssueForTicket`。

**发现的问题**

| 编号 | 严重度 | 问题 | 证据与影响 | 优化建议 |
| --- | --- | --- | --- | --- |
| R-01 | P0 | 项目-工作空间解析靠模糊匹配并自动兜底，可能把 Issue 创建到错误工作空间 | `resolveProjectWorkspace` 用 `slug/name/key` 去分隔符后匹配，匹配不到时 `defaultTicketWorkspace` 回退到名为 `T` 的工作空间或第一个可用工作空间（单元测试也固定了这个行为）。`AddRequirementDialog` 直接使用 `activeWorkspace.slug` 调 `createIssue`。项目未绑定或匹配失败时会在用户不知情的情况下把真实 Issue 建到其他工作空间。 | 项目表增加明确的 `workspace_id` 绑定，写操作禁止静默兜底；解析失败/未绑定时阻止创建并提示管理员绑定；确需兜底时让用户显式确认目标工作空间。 |
| R-02 | P0 | 远端请求失败会静默回退到 Mock 数据 | 工作空间查询失败或未匹配时 `activeWorkspace` 为空，`workspaceIssues` 变为 `mockWorkspaceIssues`，随后提交走本地 `createWorkspaceIssueForTicket`；界面虽有 `workspace_mock_fallback` 文案，但用户可能以为创建了真实 Issue。`listAgents(...).catch(() => [])` 也吞掉错误，让 Agent 列表为空。 | 生产环境禁止 Mock 回退：区分 loading / error / empty 状态，展示可重试错误；仅 Mock 演示模式显式开启。 |
| R-03 | P1 | 需求关联 Issue 与新建 Issue 没有事务/补偿 | 真实路径先 `createIssue` 再 `attachWorkspaceIssueRequirement`；若 attach 返回 `undefined`（工单不存在、重复等）直接 `return`，真实 Issue 已创建但需求未关联且无提示；创建后仅 `refetch` 单页列表。 | 服务端做"创建/关联 Issue + 建需求"的幂等流程（使用请求幂等键）；失败时提示并保留已创建的 Issue 供重试关联。 |
| R-04 | P1 | 远端 Issue 只拉取前 100 条 | `client.listIssues({ workspace_id, limit: 100 })` 没有分页/搜索参数；工作空间 Issue 超过 100 条时搜索不到，且 `staleTime` 10 秒内不刷新。 | 使用服务端搜索/分页接口，滚动加载；与工单详情使用同一 Issue 查询缓存 key 工厂并合理失效。 |
| R-05 | P1 | 取消 Issue 的进度语义自相矛盾 | `getRequirementStatus`：全部 done → `done`，全部 cancelled → `cancelled`，但只要"存在 done 或进行中"就返回 `in_progress`，因此 `done + cancelled` 会永远停在 `in_progress`。`getIssueProgress` 把 cancelled 计入 `total` 但不计入 `done`，测试明确断言 done+cancelled 是 50% 且不会到 100%；`getVersionProgress` 同样把 cancelled 计入 `issueTotal`。 | 产品确认 cancelled 是否计入分母；通常建议 cancelled 从完成度分母中剔除（或单独统计），并在需求/版本/看板口径保持一致。 |
| R-06 | P1 | 需求与 Issue 是多对多还是 1:1 不明确 | 类型 `Requirement.linkedIssues: LinkedIssue[]` 支持多个 Issue，但 `buildRequirement` 和已有 Issue 选择流程都按"每个 Issue 生成一个需求"实现；状态聚合逻辑又按多 Issue 计算。 | 明确领域模型：如果需求可包含多个 Issue，UI 需要支持给同一需求追加 Issue；否则把模型收敛为 1:1，避免后续迁移歧义。 |
| R-07 | P1 | 移除需求只删本地关联，不处理远端 Issue | `removeRequirement()` 只删除 `requirementStore` 记录并追加活动；真实 Multica Issue 仍保留，需求删除也没有确认/撤销；`removeRequirementWithEvent` 一次只能删一个，批量删除逐个写。 | 产品明确"移除需求"语义（仅解除关联，还是取消/关闭 Issue）；如仅解除关联要在 UI 说明；批量删除走单次接口并保持原子。 |
| R-08 | P2 | 远端字段映射不完整、展示泛化 | `mapWorkspaceIssue` 对 agent/squad 负责人只显示 `"Agent"` / `"Squad"`，丢失 Agent/组名称；不映射 `run`、`pullRequest`、`role`、`isPrimary`（固定 development/true）；`syncStatus` 固定 `synced`。 | 补全负责人名称解析和运行/PR 映射；把同步状态做成真实状态；这些是后续工单展示执行进度的基础。 |
| R-09 | P2 | 需求弹窗的创建失败反馈不完整 | `submitExisting` 在全部重复/无有效项时直接返回，无 toast；`submitNew` 的 attach 失败静默返回；`keepOpen` 只对新建流程生效，选择已有 Issue 路径仍关闭弹窗。 | 统一错误/成功反馈；`keepOpen` 行为在两种模式保持一致。 |

### 3.4 规划流程

**当前路径**：规划页 `/tickets/planning` → `CreatePlanDialog`（名称、项目、月/季度、状态、负责人、
起止日期、目标）→ `createPlan()`；计划详情可改状态、添加同项目工单、切换承诺项、上下移动、移除、加入/移出计划
（详情页规划区块也可操作）。

**发现的问题**

| 编号 | 严重度 | 问题 | 证据与影响 | 优化建议 |
| --- | --- | --- | --- | --- |
| P-01 | P1 | 计划状态没有流转规则 | `CreatePlanDialog` 可直接创建 `draft/approved/active`；详情页状态下拉包含 `draft/approved/active/completed/cancelled`，任意互跳；`completed/cancelled` 计划仍能添加/移除工单、切换承诺、调整顺序。 | 统一计划状态机：completed/cancelled 为只读或需显式重新打开；状态转换校验权限 `manage_plan` 并记审计。 |
| P-02 | P1 | 计划创建没有日期范围校验 | `CreatePlanDialog` 的提交只检查名称和项目非空；`startDate`/`endDate` 可任意反向或为空；切类型会重置默认日期但可再修改。 | 校验起止日期合法、`start <= end`、与计划周期一致；服务端再次校验。 |
| P-03 | P1 | 计划操作全部无审计、无权限 | 添加/移除/改承诺/排序/改状态直接写 `planStore` 和 `ticket.planIds`，没有活动记录，也没有 `manage_plan` 权限校验；`moveItem` 两次 `updatePlanItem` 非原子，异常或并发下可能产生重复 `priorityOrder`。 | 计划变更走服务端事务接口；记录计划变更历史；排序使用单次批量更新或显式 position 约束。 |
| P-04 | P2 | 计划列表与工单双向字段冗余 | `plan.items` 与 `ticket.planIds` 双写；`addPlanItem`/`removePlanItem` 分别维护两边，候选过滤依赖 `plan.items`，详情页和列表依赖 `ticket.planIds`，任何一边被单独修改都会漂移。 | 以数据库关联表为唯一事实来源，读取时派生；或在同一事务中强制同步两边。 |
| P-05 | P2 | Key Result 只展示不可编辑 | 计划介绍区渲染 `plan.keyResults`，但没有修改 current/target 的入口，也没有无 KR 时的新增入口，数据只能来自种子。 | 明确 Key Result 是否属于当前范围；如需要则补充编辑/权限/校验，否则移除死 UI。 |
| P-06 | P2 | 规划页 URL/筛选状态不足 | `projectParam` 仅来自 URL，页面内没有项目切换或把选择写回 URL；`selectedPlanId` 为本地状态，刷新/分享后丢失；`PlanDetail` 内部直接用 `findMockTicket(item.ticketId)` 而非父级传入的 `tickets`，数据源不一致。 | 与工单工作台统一项目筛选 URL 契约；统一从 props/store 拿数据；支持深链接计划。 |

### 3.5 版本与发布流程

**当前路径**：版本页 `/tickets/versions` → 选择项目和版本（版本数据仅有种子，没有创建版本入口/函数）→
可切换版本状态、移除版本内工单、创建发布记录（发布号、环境、说明）、将 pending/deploying 发布标记为成功/失败；
发布成功会把版本状态改为 `released` 并写死 `releasedAt = "2026-12-18"`。

**发现的问题**

| 编号 | 严重度 | 问题 | 证据与影响 | 优化建议 |
| --- | --- | --- | --- | --- |
| V-01 | P1 | 没有创建/编辑/删除版本的入口 | `mock-data.ts` 中没有 `createVersion`，`tickets-versions-page.tsx` 没有新建版本按钮和弹窗，只能使用种子里的版本。用户只能通过工单详情或创建工单把工单放进已有版本，无法为新项目/新版本建立发布计划。 | 补齐版本 CRUD（版本号唯一、项目归属、起止日期、负责人、状态），并加校验/权限/审计。 |
| V-02 | P1 | 版本和发布状态都没有状态机 | 版本状态下拉可任意切换（如 released → planning，保留旧 `releasedAt`）；`deploying`/`rolled_back` 等发布状态在代码里没有任何入口（`deploying` 只出现在类型/文案/条件判断）；`pending` 可直接成功或失败；没有审批步骤（`approvedBy` 只来自种子）。 | 定义版本和发布的状态机与权限：planning → active → ready → released / cancelled；发布 draft/pending → deploying → succeeded/failed → rolled_back；未通过审批不能发布；已发布版本禁止改动或需显式回滚。 |
| V-03 | P1 | 发布成功与工单状态脱节 | `release.status = succeeded` 只更新 release，并把 version 置为 released；不会更新该版本工单的 `status`/`actualLaunchedAt`，工单仍可能停在 `in_progress`；反过来版本可以被手动设为 released 而没有任何成功发布记录。 | 明确业务规则：发布成功是否要求逐张工单确认上线日期（满意度 14 天窗口依赖 `actualLaunchedAt`）；若自动推进需要一个原子流程，不能只靠前端展示状态；增加版本状态与发布记录的一致性约束。 |
| V-04 | P1 | 发布操作人与时间为硬编码 | 标记成功/失败时 `deployedBy: "周远"`、`deployedAt: "2026-12-18 12:30"` 写死；版本手动设为 released 时 `releasedAt` 写死；结果说明是固定文案。审计上无法知道谁在何时发布。 | 使用当前登录成员、服务端时间；记录真实发布结果和操作日志；发布成功/失败通知相关人。 |
| V-05 | P2 | 发布号与发布记录缺少校验 | `releaseNumber` 只要求非空，默认预填 `version.versionNumber` 可重复创建；未校验格式、唯一性；可以向 `cancelled` 或已发布版本继续创建发布；可以随时移除已发布版本中的工单。 | 发布号唯一约束/校验；校验版本状态；已发布版本锁定工单集合；失败/回滚路径补全。 |
| V-06 | P2 | 版本归属双写且与 Issue 版本不一致 | 工单 `ticket.versionId` 与 `version.ticketIds` 双写；`assignTicketVersion`/`updateVersionTickets` 维护两边；`LinkedIssue.versionId` 又是第三份数据，`getVersionProgress` 还会按 `issue.versionId` 过滤，容易出现版本进度漏算/算错。 | 以 `version_id` 单一事实来源（或关联表）；明确 Issue 版本是独立字段还是继承工单版本；统一进度口径并校验。 |

### 3.6 权限、数据范围与认证

**现状**：`permissions-data.ts` 定义了 7 个角色、10 个权限点、4 种数据范围、项目级覆盖矩阵，
并有 `canMemberViewTicket` 纯函数和单元测试；`tickets-permissions-page.tsx` 可修改成员角色/项目绑定/成员状态/删除成员、
保存和重置权限矩阵；`workbench-shell.tsx` 只使用 `listMembers().length` 展示成员数量。

**发现的问题**

| 编号 | 严重度 | 问题 | 证据与影响 | 优化建议 |
| --- | --- | --- | --- | --- |
| A-01 | P0 | 权限系统完全未接入业务 | `grep` 显示 `canMemberViewTicket`、角色权限矩阵在业务页面/组件中零调用；工单列表不按 `ROLE_DATA_SCOPE` 过滤，按钮不按权限禁用，任何登录用户都能创建工单、改状态、删需求、改版本、管理权限、改成员角色。 | 后端在每个读写接口做最终授权；前端用统一的 `can(permission, scope)` 隐藏/禁用操作并解释原因；补充越权测试。 |
| A-02 | P0 | 认证仅客户端守卫，缺少服务端与工作空间校验 | `apps/web/app/tickets/layout.tsx` 只是客户端 `RequireTicketAuth`；没有服务端 session 校验、速率限制或 CSRF 语义；工单项目跨多个 `workspaceSlug`，页面不校验当前用户是否属于对应工作空间。 | 服务端中间件/路由守卫鉴权；所有 ticket 查询带 `workspace_id` 或成员项目范围过滤；明确工单是账号级还是工作空间级数据。 |
| A-03 | P1 | 权限数据同样只存内存 | `memberStore`、`rolePermissions`、`projectRolePermissions` 都是模块内变量；刷新恢复种子，成员改动、权限矩阵改动全部丢失；`updateMemberRole` 等函数也没有调用者权限校验。 | 权限数据入后端数据库，支持审计、并发版本和项目级覆盖合并。 |
| A-04 | P1 | 权限定义存在语义冲突 | `business` 角色的种子矩阵里 `view_all_tickets: true`，但它的数据范围是 `own_tickets`；`view_all_tickets` 和 `view_tickets` 的边界、业务角色是否能看所有工单并不清楚；权限文案/角色（如 ITBP 受理人对应哪个角色）未与业务对齐。 | 重新梳理权限点命名与数据范围的关系：功能权限只决定"能做"，数据范围决定"能看"，避免 `view_all_tickets` 与 own/team scope 并存造成歧义；明确 ITBP 对应的角色/权限。 |
| A-05 | P1 | 成员标识使用不统一 | 工单筛选/当前用户展示用 `user.name || user.email` 字符串，`mine` 过滤又特殊 OR 了 `MOCK_CURRENT_USER`；成员表使用 `id`/`name`/`email`，`canMemberViewTicket` 用 `reporterId` 或 `reporterName` 兜底匹配；重名或改用户名会导致数据范围错乱。 | 统一使用稳定 `member_id` 关联 reporter/assignee/actor；展示名只做展示；迁移种子字段。 |
| A-06 | P2 | 暂停/删除成员与最后所有者保护仅在 UI 层 | 权限页对最后 owner 做了按钮禁用/确认弹窗（前端层），但后端和 store 函数没有对应约束；`listMembers` 仍返回 suspended 成员，`workbench-shell` 的成员数也包含 suspended。 | 所有约束落到服务端；明确 suspended 成员是否计入活跃成员统计，并增加对应测试。 |

### 3.7 工作台筛选、排序与交互

| 编号 | 严重度 | 问题 | 证据与影响 | 优化建议 |
| --- | --- | --- | --- | --- |
| W-01 | P1 | "待我处理"筛选错误包含"林可"的工单 | `tickets-workbench-page.tsx` 的 `scopedTickets` 条件为 `ticket.assignee !== currentUserName && ticket.assignee !== MOCK_CURRENT_USER`，无条件把 `MOCK_CURRENT_USER`（"林可"）当成当前用户。任何其他登录用户选"待我处理"都会看到分配给林可的种子工单。 | 仅在用户为空时回退 `MOCK_CURRENT_USER`；真实登录用户只按稳定 member id 匹配；补充多用户筛选测试。 |
| W-02 | P1 | 项目筛选不同步 URL，刷新/返回状态不一致 | 项目筛选只 `setProjectFilter`，只有初始值读取 `projectParam`；刷新或复制链接丢失筛选，`resetFilters` 清本地状态但 URL 仍保留参数。 | 与 scope 一样把 project 筛选写入 URL（`replace/push`），或统一由 URL 派生所有筛选状态。 |
| W-03 | P1 | 排序时间字段是假日期且更新时间全部相同 | `sortTicketList` 依赖 `updated` 等字段的 `parseTicketTime`，而新工单/被编辑工单的 `updatedAt` 固定为 `12/18 12:30`；编辑任何字段后排序不变、新工单排到旧工单之后。 | 使用真实标准化时间戳；排序使用稳定排序和明确 tie-breaker（如 ticketNumber）。 |
| W-04 | P2 | 看板拖拽缺少键盘/无障碍替代 | 看板列只监听 HTML5 drag/drop，`:draggable` 的卡片没有键盘移动方式；移动端/键盘用户只能进详情或表格改状态。 | 提供卡片菜单"移动到状态"操作或键盘快捷键；拖拽时提供无障碍提示与撤销。 |
| W-05 | P2 | 搜索范围有限、页面状态不持久化 | 搜索只覆盖编号/标题/报告人/项目名，不含描述、负责人、标签；视图/排序/分组/隐藏列不写 URL 或 store，刷新即恢复默认。 | 明确搜索字段并支持服务端搜索；把 durable view 偏好持久化（注意仅存偏好，不存服务端数据）。 |

### 3.8 导航、入口与外部提报

| 编号 | 严重度 | 问题 | 证据与影响 | 优化建议 |
| --- | --- | --- | --- | --- |
| N-01 | P1 | `/support` 外部提报流程缺失 | 语言包里存在 `support_home`、`support_new`、`support_ticket` 全部文案，技术方案也列出了 `apps/web/app/support/**`，但 `apps/web/app/` 下没有 `support` 目录，也没有相关页面组件；工单工作台左侧"提交需求"按钮实际跳 `/tickets?new=1`（内部创建弹窗）。 | 确认外部客户提报是否在当前范围：若在，补齐 `/support` 公开页面、匿名/邮箱验证、来源 `customer/system` 防伪、限流与内容安全；若不在，清理未使用的文案与入口预期。 |
| N-02 | P2 | 工作台入口无权限/功能开关 | `app-rail.tsx` 与 `v1-sidebar.tsx` 对所有工作空间登录用户始终显示工单入口；没有 feature flag 或角色/工作空间判断。 | 若工单是灰度业务，增加 feature flag/权限控制入口显示；统一从 `paths`/route helpers 生成链接。 |
| N-03 | P2 | "进入任务"回退路径可能无效 | `workbench-shell.tsx` 从 cookie 读 `last_workspace_slug`，读不到时用 `"/issues"`；工作区任务路由是 `/{slug}/issues`，`/issues` 是否重定向依赖未确认。 | 使用当前工作空间上下文或 `paths` 统一生成；读不到时跳工作区选择页/收件箱而不是猜测路径。 |
| N-04 | P2 | 窄屏无工作台导航 | `TicketWorkbenchShell` 的导航 rail 和侧栏都是 `hidden md:flex`，没有移动端替代导航；窄屏只能通过直接 URL 访问其他工单子页面。 | 补充移动端顶部导航/抽屉，或明确工单工作台仅桌面 Web 使用。 |

---

## 4. 数据模型、持久化与工程实践问题

| 编号 | 严重度 | 问题 | 说明与建议 |
| --- | --- | --- | --- |
| D-01 | P0 | 模块级内存存储，没有后端与数据库 | `mock-data.ts`、`permissions-data.ts` 的 `ticketStore/requirementStore/workspaceIssueStore/planStore/versionStore/releaseStore/memberStore` 均为页面模块内 `Map`。硬刷新丢失所有改动；多标签页/多用户互不可见；SSR 与 CSR 各有一份；没有并发控制、幂等、事务和恢复。建议按 `docs/ticket-system-technical-plan.html` 落地 `server/internal/tickets/**` 与独立迁移，表结构以项目规则（无外键/级联，应用层校验，`CONCURRENTLY` 索引）实现。 | `server/internal/tickets` 目前不存在，`server/migrations` 无 ticket 迁移。 |
| D-02 | P1 | 日期/时间格式混乱 | 同一个模型里混用 `"12/18 12:30"`、`"2026-12-22"`、`"刚刚"`、`"2026-12-18 12:30"`、ISO；`MOCK_TODAY`、`parseTimelineTime`（硬编码 2026）、`addDaysIso`、`isTicketOverdue`（字符串比较）各自处理。跨时区、夏令时或真实年份变化会出错。 | 定义统一时间类型：日期字段 `YYYY-MM-DD`（date）、事件/消息 `timestamptz` 或带时区 ISO；所有排序、逾期、问卷窗口计算走共享纯函数；前端只做格式化。 |
| D-03 | P1 | 关系冗余与双写 | 已发现多组：`ticket.planIds` ↔ `plan.items`；`ticket.versionId` ↔ `version.ticketIds`；`Requirement.linkedIssues` ↔ `workspaceIssueStore`；`ticket.activities/messages` 内嵌在 ticket 中。当前没有数据库约束（项目规则也不建外键），如果应用层不统一维护会产生孤儿/漂移。 | 选一个方向的唯一事实来源；后端写入用事务和领域服务维护关联；删除/改归属时统一级联校验；为跨实体不变量补测试。 |
| D-04 | P1 | 派生计算存在边界缺陷 | `getRequirementStatus` 的 done+cancelled 问题；`getIssueProgress`/`getVersionProgress` 对 cancelled 的统计口径；`isTicketOverdue` 对 deferred 的豁免；`getPlanProgress` 对 deferred 同时计入 committed 和 deferred 的口径需要确认。 | 把统计口径写成文档和参数化纯函数；对 cancelled/deferred/未关联/无项目等边界逐条补测试并和业务确认。 |
| D-05 | P2 | 仪表盘指标选择依赖 Map 插入顺序 | `tickets-dashboard-page.tsx` 中 `currentVersion` 按 status 优先级取第一个（不看日期），`latestRelease = releases.find(succeeded) ?? releases[0]`，`activePlan = plans.find(active) ?? plans[0]`；种子数据顺序变化就换卡片内容。 | 在查询层明确排序规则（按日期/版本号/状态权重）并返回唯一投影；指标定义与口径写入文档并测试。 |
| D-06 | P2 | 种子数据、ID 与测试隔离 | `addTicket`/`createPlan` 等使用 `Date.now()` + 长度生成 id，真实多实例并发下会碰撞；测试共享模块级可变 store，页面测试会修改数据，后续新增测试时容易相互影响。 | 后端使用数据库 id/uuid/序列号；前端 mock 提供 `resetStore()` 或每个测试使用独立 store/快照；ID 生成与业务编号解耦。 |
| D-07 | P2 | 错误处理与静默失败 | 多处 `if (!result) return` 无 toast（需求 attach 失败、创建返回 undefined 等）；`listAgents` 吞错；`uploadTicketEditorFile`/本地操作没有失败路径；`patchTicket` 在 `updateTicket` 失败时只静默不更新（当前内存 store 不会失败，接 API 后会暴露）。 | 统一 mutation 错误处理：toast + 可重试 + 表单保留；接 API 时遵守 snapshot/rollback/settle invalidation，卸载安全 mutation 用 `useMutation` 回调而非组件内回调。 |
| D-08 | P2 | 注释规范与 i18n 债务 | 注释已按规范处理为英文；但 `zh-Hant/ja/ko/fr/es/ru/pt-BR` 的 `tickets.json` 仍是英文占位文案，未按 conventions 术语表本地化。 | 交付前补齐 7 个 locale，至少走术语表审校；补充 i18n key 完整度校验测试（已有 key 数量对齐，但值仍是英文）。 |

---

## 5. 代码与测试覆盖

当前测试共 32 条左右：

- `tickets-pages.test.tsx`（16 条）：页面可渲染、打开弹窗、切换视图/模式、部分筛选与评论菜单；基本不提交表单、不验证状态流转。
- `progress.test.ts`（6 条）、`permissions-data.test.ts`（5 条）、`workspace-issues.test.ts`（4 条）、`mock-data.test.ts`（1 条）：覆盖纯函数和种子数量。

**测试缺口（建议优先级 P1）**：
1. 状态机与不变量测试：所有合法/非法转换、launched/deferred 守卫、日期清空、权限校验。
2. 创建工单提交流程：手动/Agent、项目切换后版本重置、keepOpen、无项目、字段校验。
3. 需求流程：远端成功/失败/部分失败、重复关联、工作空间绑定失败、取消 Issue 的进度。
4. 版本/发布/规划：状态流转、已发布版本锁定、发布成功对工单的影响、排序与日期校验。
5. 数据持久化与多标签/刷新行为（接后端后改为 API/数据库集成测试）。
6. 权限矩阵与数据范围在页面和接口上的真实生效测试（含 suspended、越权访问）。
7. 时间与排序：真实时间戳、时间线顺序、`updated` 排序、逾期边界和时区。

---

## 6. 建议的目标设计

### 6.1 状态机

建议把状态流转集中成显式表（前端和后端共用同一份规则定义，后端最终兜底）：

```text
pending ──accept──▶ accepted ──schedule──▶ scheduled ──start──▶ in_progress ──launch──▶ launched
   │                    │                      │                    │
   └─defer/decline─▶ deferred ◀──defer───────┘                    └─(online fix)──▶ 新工单(relatedTicketId)
                        │
                        └─reopen──▶ pending 或 accepted（产品确认）

launched 不允许直接回退为其它状态；需要返工时通过"线上修复"创建关联工单，或新增显式 reopen 动作（要求原因 + 权限 + 审计）。
```

每个转换定义：`from`、`to`、所需权限、前置条件（guard）、副作用（审计、消息、通知）、是否幂等。
关键不变量：
- `status == launched` 必须同时有合法 `actualLaunchedAt`；反向，修改/清空上线日期必须经过专门动作且记录原因；
- `status == deferred` 必须有非空 `acceptanceFeedback`；重新受理是否需要清空旧反馈由产品确认；
- 状态变更、活动、消息、通知在同一个服务端事务中提交；
- 所有时间用服务端时间生成，不接受客户端传入的审计时间。

### 6.2 权限与数据范围

- 后端为所有 ticket 接口统一做鉴权：先解析 workspace 成员身份，再按 `PermissionId` 校验动作，
  按 `ROLE_DATA_SCOPE` + 项目绑定过滤查询；暂停成员和已移除成员直接拒绝。
- 前端提供统一的 `useTicketPermissions()`，仅负责隐藏/禁用与 aria 解释；不要把权限逻辑分散到页面里。
- 修复权限语义：明确 `view_all_tickets` 与 `own_tickets/team_tickets/assigned_projects` 的关系；
  确认 ITBP 对应的角色；权限矩阵保存为全局 + 项目覆盖两层，所有变更写审计。
- 工单/reporter/assignee/actor 统一使用 `member_id`，展示名单独存储或联表查询。

### 6.3 后端与数据模型建议

按技术方案的最小侵入原则新增独立模块，例如 `server/internal/tickets` 与独立迁移（遵守无外键/级联、
`CREATE INDEX CONCURRENTLY`、`gofmt` 等规则）：

- 核心表：`ticket`、`ticket_requirement`、`ticket_requirement_issue`、`ticket_message`、`ticket_activity`、
  `ticket_plan`、`ticket_plan_item`、`ticket_version`、`ticket_version_ticket`（或仅 `ticket.version_id`）、
  `ticket_release`、`ticket_member` / `ticket_role_permission` / `ticket_project_permission`、`ticket_attachment`。
- 关系只保留一个事实来源；跨表修改放在事务里；工单状态、活动、消息、通知一次提交。
- 版本/发布增加完整 CRUD 与状态机；发布成功与工单上线的关系先在业务上定性，再实现事务/异步消息。
- 项目与工作空间使用明确 `workspace_id`/`project_id` 绑定；写操作禁止模糊兜底。
- API 边界用 zod schema + `parseWithFallback`，字段缺失/未知枚举有默认值；返回真实时间戳与稳定 ID。
- 所有写接口幂等键（至少创建工单、创建 Issue、状态变更），防止重复提交和重试造成脏数据。

### 6.4 流程优化建议

1. **创建工单**：补齐截止日期、点数、附件；项目必选（或允许变更并做归属校验）；只允许通过受理流程进入
   accepted 之后状态；Agent 模式明确是否创建 Issue 并派发任务；创建后若被当前筛选隐藏要提示/自动清除。
2. **状态变更**：统一状态机入口（详情按钮、状态下拉、看板拖拽共用）；暂缓时弹窗就地填写原因；
   上线前校验上线日期；对已上线工单锁定日期或走变更审计；跨实体事件（Issue done、版本发布）按明确规则自动推进或提示。
3. **需求流程**：项目-工作空间强绑定；错误显示重试，不静默用 Mock；远端分页搜索；
   创建 Issue + 关联需求做成可重试的幂等流程；明确移除需求的语义；统一 cancelled 统计口径；补全远端负责人/运行/PR 映射。
4. **规划/版本**：补版本 CRUD；计划和版本状态机；已完成/已发布锁定编辑；发布审批/部署/回滚状态落地或删掉死状态；
   操作人/时间用真实值；版本进度与 Issue 版本口径统一。
5. **审计与时间**：所有事件使用真实时间戳；字段变更、评论编辑/删除、计划/版本/权限操作都写审计（含操作者与前后值）；
   时间线按真实时间排序。
6. **交互与可访问性**：看板拖拽提供键盘/菜单替代；移除类操作加确认或撤销；补齐加载/失败/空状态；
   窄屏导航；URL 同步筛选；保留可持久化的视图偏好（仅 UI 偏好，不存服务端数据）。
7. **范围收尾**：明确 `/support` 外部提报、桌面端/移动端是否在范围内；补齐 7 个 locale 翻译；
   清理未使用活动类型/字段，或按业务流程补齐。

---

## 7. 待确认问题清单

| # | 问题 | 需要谁确认 | 影响 |
| --- | --- | --- | --- |
| Q-01 | 工单状态与关联 Issue 状态的关系：Issue 全部 done/取消时，是否自动推进工单？`startDev` 是否应生效？ | 产品/研发 | 状态机、自动化、进度计算 |
| Q-02 | 版本发布成功是否自动把工单标记为 `launched`？若自动，`actualLaunchedAt` 从哪里取（发布日期还是用户确认日期）？ | 产品/业务 | 发布流程、满意度 14 天窗口 |
| Q-03 | 工单是否允许回退/重开？已上线后除"线上修复"外是否允许回退？ | 产品/业务 | 状态机、审计、数据修复 |
| Q-04 | "移除需求"是仅解除关联，还是关闭/取消 Multica Issue？ | 产品/研发 | 需求流程、Issue 集成 |
| Q-05 | 需求与 Issue 是一对一还是一对多？多 Issue 需求如何创建和展示？ | 产品 | 数据模型、弹窗体验 |
| Q-06 | cancelled Issue 是否计入需求/版本完成度分母？deferred 工单是否计入承诺完成度？ | 产品 | 所有进度/KPI 口径 |
| Q-07 | 权限 `view_all_tickets` 与数据范围 `own_tickets/team_tickets/assigned_projects` 的准确关系；ITBP 对应哪个角色？ | 产品/运营 | 权限矩阵、页面可见性 |
| Q-08 | 工单数据是账号级全局，还是按工作空间隔离？项目未匹配工作空间时是否允许创建 Issue（当前会回退到 T/第一个工作空间）？ | 产品/架构 | 路由、后端 `workspace_id`、权限与隔离 |
| Q-09 | Agent 创建工单模式的产品定义：只登记工单，还是立即在 Multica 创建 Issue 并派发运行？ | 产品/研发 | 创建流程、Agent 集成 |
| Q-10 | `/support` 外部提报是否在当前版本范围？谁来提报、如何认证/验证邮箱/防刷？ | 产品 | 路由范围、安全 |
| Q-11 | 版本/发布是否需要审批流、部署状态和回滚？谁有权限标记成功/失败？ | 产品/运维 | 发布状态机、权限 |
| Q-12 | 截止日期、故事点、附件在创建/详情中的业务规则与必填性；问卷 14 天窗口按哪个时区计算？ | 产品/业务 | 表单、逾期 KPI、时间处理 |
| Q-13 | 桌面端与移动端是否要接入工单页面？窄屏是否需要完整导航？ | 产品 | 交付范围、UI 适配 |
| Q-14 | 审计日志的可见范围与保留期限（`view_audit` 权限目前无页面）？ | 安全/运营 | 权限、后端表设计 |
| Q-15 | 未使用的活动类型（triaged/needs_info/mark_duplicate/planned/issue_done/version_released/accepted_by_reporter）是后续功能还是应删除？ | 产品/研发 | 事件模型、文案清理 |

---

## 8. 优化路线图

### P0（进入内部试点前必须完成）
1. 落地工单后端模块与数据库迁移，替换 `mock-data.ts`/`permissions-data.ts` 内存存储；接入登录态与工作空间成员校验。
2. 实现权限与数据范围的服务端强制校验、前端权限 hook 与操作禁用；修复 `mine` 筛选 bug（W-01）。
3. 实现统一状态机、不变量与原子审计（S-01～S-03），统一真实时间戳与时间线排序（S-06、D-02）。
4. 修复项目-工作空间绑定与写操作静默兜底（R-01、R-02）；修复创建弹窗项目切换版本错绑（C-03）。
5. 明确并修正需求/版本/计划进度口径中的 cancelled/deferred 边界（R-05、D-04）。

### P1（试点期间补齐）
1. 创建/详情补齐 `dueDate`、`estimatedPoints`、附件与校验（C-01、C-09、C-04）。
2. 版本 CRUD、版本/发布状态机、发布成功与工单上线规则、真实操作人/时间（V-01～V-04）。
3. 计划状态机、日期校验、权限与审计；统一数据源/去除双写或事务维护（P-01～P-04、D-03）。
4. 需求远端集成加固：分页搜索、错误重试、创建+关联幂等、远端字段完整映射、移除需求语义（R-03、R-04、R-06、R-07、R-08）。
5. 按文档规范输出状态机/权限/统计口径测试与关键流程集成测试；修复仪表盘选择逻辑（D-05）。
6. 明确并实现 `/support` 范围或清理相关文案/入口；补齐 7 个 locale 翻译。

### P2（上线前打磨）
1. 看板键盘/菜单移动、确认/撤销、加载与失败状态、窄屏导航、筛选 URL 同步（W-02～W-05、N-04）。
2. 仪表盘与视图偏好持久化、搜索范围与体验优化。
3. 附件/富文本上传接入真实存储，清理未使用活动类型/字段/Key Result UI。
4. 通知/实时更新、桌面端/移动端接入（如确认在范围内）。

---

## 9. 值得保留的现有设计

- 页面信息架构清晰：工作台、详情、仪表盘、规划、版本、权限分工明确，详情侧栏可定制并可扩展。
- 纯函数抽离（`progress.ts`、`workspace-issues.ts`、`view-config.ts`）方向正确，已有单测覆盖基础边界。
- 交互细节较完整：快捷键、展开表单、保留弹窗、主题锚点、键盘焦点轮廓、动效与 token 已按规范校准。
- Mock 数据与真实 Issue 桥接的边界已初步建立，后续替换为后端接口的路径清晰。
